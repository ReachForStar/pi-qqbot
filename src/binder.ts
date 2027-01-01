import { formatToolLine, formatToolResult } from "./format.ts";
import { extractStickers, type Sticker } from "./stickers.ts";
import type { AgentEvent, Sink } from "./types.ts";
export const TOOL_DISPLAY_MODES = ["summary", "live", "off"] as const;
export type ToolDisplay = (typeof TOOL_DISPLAY_MODES)[number];
export interface BinderOptions { toolDisplay: ToolDisplay;
	flushMs?: number; // live 模式下合并窗口（毫秒）
	stickers?: readonly Sticker[];
	stickerMax?: number;
	noReplyToken?: string; // 模型输出该标记时本轮不回复
}
export interface Binder { onEvent(event: AgentEvent): Promise<void>;
	readonly toolCalls: number;
	readonly text: string; // 当前累积的文本，/stop 后用于把已生成内容发出去
}
const DEFAULT_FLUSH_MS = 2500; // 一次任务动辄十几次工具调用，逐条发会把对话冲掉
const MAX_LINES_PER_NOTICE = 6; // 一条提示里最多列几条工具行，超出的折成计数
// 把 agent 事件流翻译成渠道输出。工具调用默认只在轮末汇总一次；失败始终立即提示。 结束判定用 settled：一轮之后仍可能有重试、压缩或排队消息。 不变量：每次 settled 都会清空累积文本并调用一次 sink.finish（NO_REPLY 静默除外）。
export function createBinder(sink: Sink, options: BinderOptions): Binder { let text = "";
	const flushMs = options.flushMs ?? DEFAULT_FLUSH_MS;
	let calls = 0, durationMs = 0;
	const byName = new Map<string, number>();
	let pendingLines: string[] = [];
	let timer: NodeJS.Timeout | undefined;
	const flushPending = async (): Promise<void> => { if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
		if (pendingLines.length === 0) return;
		const lines = pendingLines.slice(0, MAX_LINES_PER_NOTICE);
		const rest = pendingLines.length - lines.length;
		pendingLines = [];
		await sink.notice(rest > 0 ? [...lines, `… 另有 ${rest} 行`].join("\n") : lines.join("\n"));
	};
	const scheduleFlush = (): void => { if (timer !== undefined) return;
		timer = setTimeout(() => { timer = undefined; flushPending().catch(() => undefined); }, flushMs);
		timer.unref();
	};
	return { get text() { return text; }, get toolCalls() { return calls; }, async onEvent(event: AgentEvent): Promise<void> { switch (event.type) {
				case "text_delta": text += event.delta; sink.update(text); return;
				case "tool_start": if (options.toolDisplay !== "live") return;
					pendingLines.push(formatToolLine(event.name, event.args));
					scheduleFlush();
					return;
				case "tool_end": { calls += 1;
					durationMs += event.durationMs ?? 0;
					byName.set(event.name, (byName.get(event.name) ?? 0) + 1);
					if (event.isError) { await flushPending(); await sink.notice(formatToolResult(event)); return; }
					if (options.toolDisplay !== "live") return;
					pendingLines.push(formatToolResult(event));
					scheduleFlush();
					return;
				}
				case "retry":
					await sink.notice(`⟳ 第 ${event.attempt}/${event.maxAttempts} 次重试（${event.delayMs}ms 后）${event.reason ? `：${event.reason}` : ""}`);
					return;
				case "compaction": await sink.notice(event.phase === "start" ? "⏳ 正在压缩上下文" : "✅ 压缩完成"); return;
				case "timeout": await sink.notice("⏱ 处理超时，已中止本轮"); return;
				case "settled": { await flushPending();
					const summary = toolSummary(calls, durationMs, byName, options.toolDisplay);
					if (summary) await sink.notice(summary);
					const parsed = extractStickers(text, options.stickers ?? [], options.stickerMax ?? 1);  // 标记一律从文本里剥掉（中止时也剥），避免原样发给用户；中止轮不发表情
					const finalText = event.aborted ? `${parsed.text}\n\n（已中止）` : parsed.text;
					text = "";
					if (!event.aborted && options.noReplyToken && finalText.trim() === options.noReplyToken) return;
					await sink.finish(finalText);
					if (!event.aborted) for (const name of parsed.names) await sink.sticker(name);
					return;
				}
			}
		}, };
}
function toolSummary(calls: number, durationMs: number, byName: Map<string, number>, display: ToolDisplay): string | undefined {
	if (display !== "summary" || calls === 0) return undefined;
	const breakdown = [...byName.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join("、");
	const seconds = durationMs >= 1000 ? `，耗时 ${(Math.round(durationMs / 100) / 10).toFixed(1)}s` : "";
	return `🛠 工具调用 ${calls} 次：${breakdown}${seconds}`;
}
