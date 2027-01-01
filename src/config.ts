import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { TOOL_DISPLAY_MODES, type ToolDisplay } from "./binder.ts";
export const MESSAGE_MODES = ["queue", "steer"] as const;
export type MessageMode = (typeof MESSAGE_MODES)[number];
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export const DEFAULT_TOOLS = ["read", "ls", "grep", "find", "edit", "write", "bash"];
export const CONFIG_FILE_NAME = "pi-qqbot.json";

export interface Config { appId: string; appSecret: string;
	allow: Set<string>;
	owner: Set<string>;
	cwd: string; // agent 工作目录，所有 peer 共用
	tools: string[];
	requireMention: boolean; // 群聊是否必须 @ 机器人才响应
	streaming: boolean; // 私聊是否流式输出；QQ 流式消息仅支持私聊
	model?: string; thinking?: ThinkingLevel;
	idleMs: number; // 会话闲置多久后回收（仅释放内存，历史留在会话文件里）
	stateDir: string; toolDisplay: ToolDisplay; typing: boolean;
	markdown: boolean; // 用 Markdown 发送回复（需要平台开通 Markdown 权限）
	mode: MessageMode;
	ratePerMinute: number; // 单用户每分钟消息上限，0 表示不限
	timeoutMs: number; // 单轮处理超时（毫秒），0 表示不设超时
	replyLimit: number; // 同一条触发消息最多发几条被动回复，0 表示不限
	replyTtlMs: number; // 被动回复窗口（毫秒），超窗口改走主动发送
	chunkMode: "chunk" | "paragraph"; paragraphLimit: number; // paragraph 模式下每轮最多的气泡数
	stickerDir?: string; stickerMax: number; ignoreBots: boolean;
	groupReplyChance: number; // 群聊无人 @ 时的接话概率，0 关闭
	injectTimestamp: boolean; noReplyToken: string; // 模型输出该标记时本轮不回复
	persona?: string; debug: boolean; // persona：全局人设补充，拼在每轮消息之前
}
export type ConfigFile = Partial<Omit<Config, "allow" | "owner">> & { allow?: string[]; owner?: string[] };
export interface LoadConfigOptions { configPath?: string; env?: NodeJS.ProcessEnv }

const DEFAULTS = { requireMention: true, streaming: true, idleMs: 30 * 60 * 1000, toolDisplay: "summary" as ToolDisplay, typing: true, markdown: false,
	mode: "queue" as MessageMode, ratePerMinute: 20, timeoutMs: 30 * 60 * 1000, replyLimit: 5, replyTtlMs: 5 * 60 * 1000,
	chunkMode: "chunk" as const, stickerMax: 1, ignoreBots: true, groupReplyChance: 0, injectTimestamp: true, noReplyToken: "NO_REPLY", debug: false, };
// 读配置：JSON 文件是唯一权威来源，逐字段校验、未知字段报错。 环境变量只留三个口子：`PI_QQBOT_CONFIG` 指到别的配置文件，`QQBOT_APPID`/`QQBOT_SECRET` 供服务单元注入凭据， `PI_QQBOT_STATE_DIR` 覆盖状态目录。
export function loadConfig(options: LoadConfigOptions = {}): Config { const env = options.env ?? process.env;
	const configPath = resolve(options.configPath ?? env.PI_QQBOT_CONFIG ?? defaultConfigPath());
	const file = existsSync(configPath) ? parseConfigFile(configPath) : {};
	const appId = env.QQBOT_APPID ?? file.appId;
	const appSecret = env.QQBOT_SECRET ?? file.appSecret;
	if (!appId) throw new Error(`缺少 appId：在 ${configPath} 里配置，或设置环境变量 QQBOT_APPID`);
	if (!appSecret) throw new Error(`缺少 appSecret：在 ${configPath} 里配置，或设置环境变量 QQBOT_SECRET`);
	const stateDir = resolve(expandHome(env.PI_QQBOT_STATE_DIR ?? file.stateDir ?? join(homedir(), ".pi-qqbot")));
	const cwd = resolve(expandHome(file.cwd ?? join(stateDir, "workspace")));
	mkdirSync(stateDir, { recursive: true, mode: 0o700 });
	mkdirSync(cwd, { recursive: true, mode: 0o700 });
	const { allow, owner, tools, model, thinking, stickerDir, persona, paragraphLimit, ...rest } = file;
	const modelText = optionalText(model), personaText = optionalText(persona), stickerPath = optionalPath(stickerDir);
	return { ...DEFAULTS, ...rest, appId, appSecret, cwd, stateDir,
		allow: new Set(allow ?? []), owner: new Set(owner ?? []), tools: tools?.length ? tools : DEFAULT_TOOLS,
		...(modelText === undefined ? {} : { model: modelText }), ...(thinking === undefined ? {} : { thinking }),
		...(stickerPath === undefined ? {} : { stickerDir: stickerPath }), ...(personaText === undefined ? {} : { persona: personaText }),
		paragraphLimit: Math.max(1, paragraphLimit ?? 3), };
}
function expandHome(path: string): string { return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}
const optionalText = (value: string | undefined): string | undefined => (value?.trim() ? value.trim() : undefined);
const optionalPath = (value: string | undefined): string | undefined => { const text = optionalText(value);
	return text === undefined ? undefined : resolve(expandHome(text));
};
export function defaultConfigPath(): string { return join(process.cwd(), CONFIG_FILE_NAME); }

const ENUMS: Record<string, readonly string[]> = {
	thinking: THINKING_LEVELS, toolDisplay: TOOL_DISPLAY_MODES, mode: MESSAGE_MODES, chunkMode: ["chunk", "paragraph"], };
const TEXT_KEYS = ["appId", "appSecret", "cwd", "stateDir", "model", "stickerDir", "noReplyToken", "persona"];
const LIST_KEYS = ["allow", "owner", "tools"];
const FLAG_KEYS = ["requireMention", "streaming", "typing", "markdown", "ignoreBots", "injectTimestamp", "debug"];
const NUMBER_KEYS = ["idleMs", "ratePerMinute", "timeoutMs", "replyLimit", "replyTtlMs", "paragraphLimit", "stickerMax"];
const KNOWN_KEYS = new Set([...TEXT_KEYS, ...LIST_KEYS, ...FLAG_KEYS, ...NUMBER_KEYS, ...Object.keys(ENUMS), "groupReplyChance"]);

function parseConfigFile(path: string): ConfigFile { let parsed: unknown;
	try { parsed = JSON.parse(readFileSync(path, "utf8")); }
	catch (error) { throw new Error(`配置文件不是合法 JSON：${path}（${error instanceof Error ? error.message : String(error)}）`); }
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`配置文件必须是对象：${path}`);
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (!KNOWN_KEYS.has(key)) throw new Error(`配置文件里有未知字段：${key}（${path}）`);
		if (value !== undefined && value !== null) result[key] = validate(key, value);
	}
	return result as ConfigFile;
}
function validate(key: string, value: unknown): unknown {
	if (TEXT_KEYS.includes(key)) { if (typeof value !== "string") throw new Error(`配置项 ${key} 必须是字符串`); return value; }
	if (LIST_KEYS.includes(key)) {
		if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new Error(`配置项 ${key} 必须是字符串数组`);
		return value;
	}
	if (FLAG_KEYS.includes(key)) { if (typeof value !== "boolean") throw new Error(`配置项 ${key} 必须是布尔值`); return value; }
	if (NUMBER_KEYS.includes(key) || key === "groupReplyChance") {
		if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error(`配置项 ${key} 必须是非负数字`);
		if (key === "groupReplyChance" && value > 1) throw new Error(`配置项 ${key} 必须在 0–1 之间：${value}`);
		return value;
	}
	const allowed = ENUMS[key];
	const match = typeof value === "string" ? allowed.find((item) => item === value.toLowerCase()) : undefined;
	if (!match) throw new Error(`配置项 ${key} 只能是 ${allowed.join(" / ")}：${String(value)}`);
	return match;
}
