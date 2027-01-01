import type { ReplyTarget } from "@tencent-connect/qqbot-nodejs";
import { chunkMarkdown } from "./chunker.ts";
import type { ReplyBudget } from "./reply-budget.ts";
import type { Sticker } from "./stickers.ts";
import type { Sink } from "./types.ts";
export const TEXT_LIMIT = 4500; // QQ 单条纯文本消息的实际上限，留出余量避免被平台拒绝
export const STREAM_THROTTLE_MS = 300; // QQ 流式消息允许的最小刷新间隔
export interface BotLike { sendText(target: ReplyTarget, text: string): Promise<unknown>;
	sendMarkdown(target: ReplyTarget, text: string): Promise<unknown>;
	sendImage(target: ReplyTarget, source: { localPath: string }): Promise<unknown>;
	openStream(options: { target: ReplyTarget; throttleMs?: number }): StreamLike;
}
export interface StreamLike { update(text: string): Promise<void>; complete(): Promise<unknown> }
export interface SinkOptions { streaming: boolean; // 私聊走流式；群聊与关掉流式时按上限切分
	markdown: boolean; // 用 Markdown 发送（需要平台权限）
	paragraph?: boolean; paragraphLimit?: number; limit?: number;
	budget?: ReplyBudget; // 被动回复额度，缺省不限制
	onFallback?: () => void; // 额度用尽、降级为主动发送时回调，供日志诊断
	stickers?: readonly Sticker[];
}
export function createSink(bot: BotLike, target: ReplyTarget, options: SinkOptions): Sink {
	return options.streaming ? new StreamSink(bot, target) : new TextSink(bot, target, options);
}
class StreamSink implements Sink { private readonly stream: StreamLike;
	constructor(private readonly bot: BotLike, private readonly target: ReplyTarget) {
		this.stream = bot.openStream({ target, throttleMs: STREAM_THROTTLE_MS });
	}
	update(text: string): void { void this.stream.update(text).catch(() => undefined); }  // 流式刷新失败不能变成未处理拒绝（Node 默认会让进程退出），最终内容由 finish 兜底
	async finish(text: string): Promise<void> { if (text.trim()) await this.stream.update(text).catch(() => undefined);
		await this.stream.complete().catch(() => undefined);
	}
	async notice(text: string): Promise<void> { await this.bot.sendText(this.target, text); }
	async sticker(): Promise<void> {} // 流式消息只承载文本，表情由调用方另行发送
}
class TextSink implements Sink { private readonly limit: number;
	constructor(private readonly bot: BotLike, private readonly target: ReplyTarget, private readonly options: SinkOptions) {
		this.limit = options.limit ?? TEXT_LIMIT;
	}
	update(): void {}
	async finish(text: string): Promise<void> { if (!text.trim()) return this.notice("（本轮没有输出）");
		for (const chunk of this.split(text)) await this.send(chunk);
	}
	async notice(text: string): Promise<void> { for (const chunk of chunkMarkdown(text, this.limit)) await this.bot.sendText(this.reserve(), chunk);
	}
	async sticker(name: string): Promise<void> { const sticker = (this.options.stickers ?? []).find((candidate) => candidate.name === name);
		if (sticker) await this.bot.sendImage(this.reserve(), { localPath: sticker.path });
	}
	private split(text: string): string[] { if (!this.options.paragraph) return chunkMarkdown(text, this.limit);
		const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length > 0);
		if (paragraphs.length <= 1) return chunkMarkdown(text, this.limit);
		const limit = this.options.paragraphLimit ?? 3;
		const parts = [...paragraphs.slice(0, limit - 1), paragraphs.slice(limit - 1).join("\n\n")];
		return parts.filter((part) => part.length > 0).flatMap((part) => chunkMarkdown(part, this.limit));
	}
	private async send(chunk: string): Promise<void> { const target = this.reserve();
		if (this.options.markdown) await this.bot.sendMarkdown(target, chunk);
		else await this.bot.sendText(target, chunk);
	}
	private reserve(): ReplyTarget { if (!this.options.budget) return this.target;
		const reserved = this.options.budget.reserve(this.target);
		if (this.target.msgId && !reserved.msgId) this.options.onFallback?.();
		return reserved;
	}
}
