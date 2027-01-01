import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type AgentSession, DefaultResourceLoader, SessionManager, SettingsManager, createAgentSession, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { Config } from "./config.ts";
import type { AgentBackend, AgentEvent, ImageAttachment } from "./types.ts";
import { createWatchdog, type Watchdog } from "./watchdog.ts";
export type Logger = (message: string) => void;
type SessionEvent = Parameters<Parameters<AgentSession["subscribe"]>[0]>[0];
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const label = (model: { provider: string; id: string }): string => `${model.provider}/${model.id}`;
export function createAgentFactory(config: Config, log: Logger) { const sessionDir = join(config.stateDir, "sessions");
	mkdirSync(sessionDir, { recursive: true });
	return async (_key: string, sessionFile: string | undefined): Promise<AgentBackend> => { const settingsManager = SettingsManager.create(config.cwd);
		// noExtensions：宿主目录里给终端界面写的扩展在无界面进程里会报 ctx 失效，只跑本项目的内联扩展
		const resourceLoader = new DefaultResourceLoader({ cwd: config.cwd, agentDir: getAgentDir(), settingsManager, noExtensions: true });
		await resourceLoader.reload();  // 自己传 resourceLoader 时 createAgentSession 不会替你加载资源；不显式 reload 会导致技能、提示模板为空
		const sessionManager = sessionFile ? SessionManager.open(sessionFile) : SessionManager.create(config.cwd, sessionDir);
		const { session } = await createAgentSession({ cwd: config.cwd, tools: config.tools, sessionManager, settingsManager, resourceLoader });
		if (config.thinking) session.setThinkingLevel(config.thinking);
		if (config.model) { const match = matchModel(await session.modelRuntime.getAvailable(), config.model);
			if (!match) throw new Error(`模型不存在：${config.model}`);
			await session.setModel(match);
		}
		const skills = resourceLoader.getSkills().skills.map((skill) => skill.name);
		const model = session.model ? label(session.model) : "未选择";
		log(`会话已就绪：${session.sessionId}（${sessionFile ? "恢复" : "新建"}，模型 ${model}，思考 ${session.thinkingLevel}，技能 ${skills.length} 个）`);
		return new PiBackend(session, skills, config.cwd, config.timeoutMs, log);
	};
}
class PiBackend implements AgentBackend { private readonly listeners = new Set<(event: AgentEvent) => void>();
	private readonly unsubscribeAgent: () => void;
	private chain: Promise<void> = Promise.resolve(); // send 串行化：running 由异步事件置位，相邻消息可能同时看到 false
	private running = false;
	private queue = 0;
	private skills: readonly string[];
	private readonly watchdog: Watchdog;
	constructor( private readonly session: AgentSession, skills: readonly string[], private readonly cwd: string,
		timeoutMs: number, private readonly log: Logger, ) { this.skills = skills;
		this.watchdog = createWatchdog(timeoutMs);
		this.unsubscribeAgent = session.subscribe((event) => this.translate(event));
	}
	private translate(event: SessionEvent): void { switch (event.type) { case "agent_start": this.running = true; return;
			case "auto_retry_start":
				return this.emit({ type: "retry", attempt: event.attempt, maxAttempts: event.maxAttempts, delayMs: event.delayMs, reason: event.errorMessage });
			case "compaction_start": return this.emit({ type: "compaction", phase: "start" });
			case "compaction_end": return this.emit({ type: "compaction", phase: "end" });
			case "queue_update": this.queue = event.steering.length + event.followUp.length; return;
			case "agent_settled": this.running = false; this.watchdog.disarm(); return this.emit({ type: "settled", aborted: event.aborted });
			case "message_update":
				if (event.assistantMessageEvent.type === "text_delta") this.emit({ type: "text_delta", delta: event.assistantMessageEvent.delta });
				return;
			case "tool_execution_start": return this.emit({ type: "tool_start", name: event.toolName, args: event.args });
			case "tool_execution_end": { const preview = previewToolResult(event.result);
				const extra = { ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }), ...(preview === undefined ? {} : { preview }) };
				return this.emit({ type: "tool_end", name: event.toolName, isError: event.isError, ...extra });
			}
			default: return;
		}
	}
	get skillNames(): readonly string[] { return this.skills; }
	get sessionFile(): string | undefined { return this.session.sessionFile; }
	get isRunning(): boolean { return this.running; }
	get queueLength(): number { return this.queue; }
	subscribe(listener: (event: AgentEvent) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
	async abort(): Promise<void> { await this.session.abort(); }
	dispose(): void { this.watchdog.disarm(); this.unsubscribeAgent(); this.listeners.clear(); this.session.dispose(); }
	async send(text: string, images: ImageAttachment[], mode: "queue" | "steer"): Promise<void> {
		const content = images.map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType }));
		const run = this.chain.then(async () => {  // 排队调用很快返回，但串行化能保证「忙判断」与「提交」不被并发穿透；运行中的 prompt 必须显式声明排队方式
			if (this.running) return void (mode === "steer" ? await this.session.steer(text, content) : await this.session.followUp(text, content));
			this.watchdog.arm(() => { this.emit({ type: "timeout" });
				void this.session.abort().catch((error: unknown) => this.log(`超时中止失败：${errorText(error)}`));
			});
			try { await this.session.prompt(text, { images: content }); }
			catch (error) { this.watchdog.disarm(); throw error; } // prompt 抛错时不会有 agent_settled，必须自己解除看门狗
		});
		this.chain = run.catch(() => undefined);
		return run;
	}
	async compact(): Promise<string> { try { await this.session.compact(); return "已压缩会话历史"; }
		catch (error) { if (errorText(error).includes("Nothing to compact")) return "当前会话太短，无需压缩";  // pi 对没到阈值的会话直接抛错，这不是故障，别把原始异常甩给用户
			throw error;
		}
	}
	async reload(): Promise<string> { if (this.running) throw new Error("当前任务进行中，先 /stop 再 /reload");  // 运行中重建扩展会拆掉正在使用的工具与事件订阅
		await this.session.reload();
		this.skills = this.session.resourceLoader.getSkills().skills.map((skill) => skill.name);
		return `已重新扫描技能与资源，上下文保留\n${await this.status()}`;
	}
	async status(): Promise<string> { const stats = this.session.getSessionStats();
		const context = stats.contextUsage;
		const model = this.session.model;
		const usage = context ? `${context.tokens ?? "?"} / ${context.contextWindow}${context.percent === null ? "" : `（${context.percent.toFixed(1)}%）`}` : "未知";
		const skills = `${this.skills.length} 个${this.skills.length > 0 ? `（${this.skills.join(", ")}）` : ""}`;
		return [
			`模型：${model ? label(model) : "未选择"}`, `思考级别：${this.session.thinkingLevel}`,
			`消息：用户 ${stats.userMessages} / 助手 ${stats.assistantMessages} / 工具调用 ${stats.toolCalls}`,
			`token：输入 ${stats.tokens.input} / 输出 ${stats.tokens.output} / 缓存读 ${stats.tokens.cacheRead}`, `上下文占用：${usage}`,
			`工具：${this.session.getActiveToolNames().join(", ") || "无"}`, `工作目录：${this.cwd}`, `运行中：${this.running ? "是" : "否"}`,
			`技能：${skills}`, `会话：${this.session.sessionId}`,
		].join("\n");
	}
	async model(query?: string): Promise<string> { const available = await this.session.modelRuntime.getAvailable();
		if (!query) { const current = this.session.model;
			return [`当前模型：${current ? label(current) : "未选择"}`, `可用模型：${available.map(label).join(", ") || "无"}`].join("\n");
		}
		const hit = matchModel(available, query);
		if (!hit) return `未找到模型：${query}`;
		await this.session.setModel(hit);
		return `已切换到 ${label(hit)}`;
	}
	private emit(event: AgentEvent): void {
		// 渲染失败不能打断 agent 运行，只记录
		for (const listener of this.listeners) void Promise.resolve(listener(event)).catch((error: unknown) => this.log(`渲染事件失败：${errorText(error)}`));
	}
}
function previewToolResult(result: unknown): string | undefined {
	const content = typeof result === "object" && result !== null ? (result as { content?: unknown }).content : undefined;
	if (!Array.isArray(content)) return undefined;
	const isText = (b: unknown): b is { type: "text"; text: string } =>
		typeof b === "object" && b !== null && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string";
	const text = content.filter(isText).map((block) => block.text).join(" ").replace(/\s+/g, " ").trim();
	return text === "" ? undefined : text;
}
export function matchModel<T extends { provider: string; id: string }>(models: readonly T[], query: string): T | undefined {
	const exact = models.find((candidate) => label(candidate) === query) ?? models.find((candidate) => candidate.id === query);
	if (exact) return exact;
	const bySuffix = models.filter((candidate) => label(candidate).endsWith(`/${query}`));
	return bySuffix.length === 1 ? bySuffix[0] : undefined;
}
