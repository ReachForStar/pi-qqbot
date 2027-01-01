import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { maskOpenid } from "./format.ts";
import { DEFAULT_CODE_TTL_MS, type Members } from "./members.ts";
import type { SessionSummary } from "./router.ts";
import type { AgentBackend, Peer } from "./types.ts";
export interface CommandContext { backend: AgentBackend; openid: string; peer: Peer; members: Members; isOwner: boolean;
	reset(): Promise<AgentBackend>;
	receivedAt: number; // 网关收到消息的时刻（毫秒），用于 /ping 拆解延迟
	eventTime?: number; // QQ 事件时间（毫秒），拿不到时为 undefined
	lastTurn(): { text: string; tools: number } | undefined;
	sessions(): Promise<SessionSummary[]>;
	resume(index: number): Promise<string>; // 按 /sessions 的序号切换会话
	persona(text?: string): string; // 读取或设置本会话的人设补充；不传表示读取
}
export type CommandCategory = "agent" | "qqbot";
interface CommandSpec {
	name: string; aliases?: readonly string[]; category: CommandCategory; description: string; run(ctx: CommandContext, args: string): Promise<string>;
}
type Run = CommandSpec["run"];
const COMMANDS: CommandSpec[] = [];
const def = (name: string, category: CommandCategory, description: string, run: Run, aliases?: string[]): void => {
	COMMANDS.push({ name, category, description, run, ...(aliases ? { aliases } : {}) });
};
const MAX_CODE_TTL_MS = 24 * 60 * 60 * 1000; // 配对码有效期上限：再长就等于长期后门

def("new", "agent", "开始新会话（清空上下文）", async (ctx) => { await ctx.reset(); return "已开始新会话，上下文已清空"; }, ["reset"]);  // agent：模型能力
def("compact", "agent", "压缩会话历史，保留要点", (ctx) => ctx.backend.compact());
def("model", "agent", "查看或切换模型：/model [名称]", (ctx, args) => ctx.backend.model(args || undefined));
def("stop", "agent", "中止当前任务", async (ctx) => { await ctx.backend.abort(); return "已中止当前任务"; });
def("retry", "agent", "重发上一条消息（用过一个以上工具时需 /retry force）", async (ctx, args) => { const last = ctx.lastTurn();
	if (!last) return "还没有可重发的内容";
	if (last.tools > 0 && args.trim() !== "force") return `⚠️ 上一轮调用过 ${last.tools} 次工具，重发可能重复产生外部操作。\n确认后请用 /retry force`;
	if (ctx.backend.isRunning) return "当前任务进行中，先 /stop 再重发";
	await ctx.backend.send(last.text, [], "queue");
	return "已重发上一条消息";
});
def("sessions", "qqbot", "列出历史会话（最多 5 条）", async (ctx) => {  // qqbot：通道自身能力（与 dsh-qqbot 的 /help 分组一致）
	const list = await ctx.sessions();
	if (list.length === 0) return "没有历史会话";
	const lines = list.map((s, i) => { const stamp = s.modified.toISOString().slice(0, 16).replace("T", " ");
		return `${i + 1}. ${s.id.slice(0, 8)}｜${stamp}｜${s.firstMessage.replace(/\s+/g, " ").slice(0, 24) || "（空会话）"}`;
	});
	return ["历史会话（/resume <序号> 切换）：", ...lines].join("\n");
});
def("resume", "qqbot", "切换到历史会话：/resume <序号>", async (ctx, args) => { const index = Number(args.trim());
	return Number.isInteger(index) && index > 0 ? ctx.resume(index) : "用法：/resume <序号>（序号来自 /sessions）";
});
def("persona", "qqbot", "查看或设置本会话的人设补充：/persona [文本|clear]", async (ctx, args) => ctx.persona(args.trim() === "" ? undefined : args.trim()));
def("status", "qqbot", "查看会话状态", async (ctx) => { const scene = ctx.peer.scope === "c2c" ? "私聊" : "群聊";
	return [`场景：${scene}`, `对端：${ctx.peer.peerId}`, await ctx.backend.status()].join("\n");
}, ["bot-status"]);
def("ping", "qqbot", "测试与 QQ 的往返与处理耗时", async (ctx) => { const pluginMs = Date.now() - ctx.receivedAt;
	if (ctx.eventTime === undefined) return `✅ pong！\n插件处理：${pluginMs}ms`;
	const network = Math.max(0, ctx.receivedAt - ctx.eventTime);  // 事件时间到网关接收之间是平台与网络耗时；本机时钟偏斜时钳到 0，不显示负数
	return ["✅ pong！", `延迟：${network + pluginMs}ms`, `  ├ 网络传输：${network}ms`, `  └ 插件处理：${pluginMs}ms`].join("\n");
}, ["bot-ping"]);
def("version", "qqbot", "查看版本信息", async () => `pi-qqbot v${pluginVersion()}（Node ${process.version}）`, ["bot-version"]);
def("me", "qqbot", "查看本对话的 openid", async (ctx) => `openid：${ctx.openid}\n会话：${ctx.peer.scope}:${ctx.peer.peerId}`, ["whoami", "bot-me"]);
def("help", "qqbot", "查看所有指令", async () => helpText(), ["bot-help"]);
def("pair", "qqbot", "生成配对码（管理员）：/pair [有效分钟数]", async (ctx, args) => { if (!ctx.isOwner) return "仅管理员可以签发配对码";
	const minutes = Number(args);
	const requested = Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : DEFAULT_CODE_TTL_MS;
	const code = ctx.members.issueCode(ctx.openid, Math.min(requested, MAX_CODE_TTL_MS));
	return [`配对码：${code.code}`, `有效期至 ${new Date(code.expiresAt).toLocaleString("zh-CN")}（上限 24 小时）`,
		"让对方在私聊或群里直接发送这串码即可加入，同一个码可以连续加多人。"].join("\n");
});
def("members", "qqbot", "查看身份库成员（管理员）", async (ctx) => { if (!ctx.isOwner) return "仅管理员可以查看成员名单";
	const list = ctx.members.list();
	if (list.length === 0) return "身份库为空";
	// 群里执行也能用，所以名单里的 openid 脱敏；移除按序号即可
	const lines = list.map((m, i) => `${i + 1}. ${maskOpenid(m.openid)}（${m.source === "seed" ? "初始" : "配对"}，${m.addedAt.slice(0, 10)}）`);
	return [`成员 ${list.length} 人（/revoke <序号> 移除）：`, ...lines].join("\n");
});
def("revoke", "qqbot", "移除成员（管理员）：/revoke <序号|openid>", async (ctx, args) => { if (!ctx.isOwner) return "仅管理员可以移除成员";
	const argument = args.trim();
	if (!argument) return "用法：/revoke <序号>（序号来自 /members）或 /revoke <openid>";
	const index = Number(argument);
	const openid = Number.isInteger(index) && index >= 1 ? ctx.members.list()[index - 1]?.openid : argument;
	if (!openid) return `名单里没有第 ${index} 人`;
	if (openid === ctx.openid) return "不能移除自己；请让另一位管理员操作"; // 撤掉自己会同时失去成员与签发资格
	return ctx.members.revoke(openid) ? `已移除 ${maskOpenid(openid)}（可用 /pair 重新签发配对码加入）` : `名单里没有 ${openid}`;
});
def("reload", "qqbot", "重新扫描技能与资源（上下文保留）", (ctx) => ctx.backend.reload());

const LOOKUP = new Map<string, CommandSpec>();
for (const command of COMMANDS) { LOOKUP.set(command.name, command);
	for (const alias of command.aliases ?? []) LOOKUP.set(alias, command);
}
export function parseCommand(text: string): { name: string; args: string } | undefined { if (!text.startsWith("/")) return undefined;
	const [head, ...rest] = text.slice(1).trim().split(/\s+/);
	const name = head?.toLowerCase();
	if (!name || !LOOKUP.has(name)) return undefined;
	return { name, args: rest.join(" ") };
}
export async function runCommand(text: string, ctx: CommandContext): Promise<string | undefined> { const parsed = parseCommand(text);
	const command = parsed && LOOKUP.get(parsed.name);
	return command ? command.run(ctx, parsed.args) : undefined;
}
export function helpText(): string { const render = (category: CommandCategory): string[] => COMMANDS.filter((c) => c.category === category).map((c) => {
		const aliases = c.aliases?.length ? `（别名 ${c.aliases.map((a) => `/${a}`).join(" ")}）` : "";
		return `/${c.name} —— ${c.description}${aliases}`;
	});
	return ["通用能力：", ...render("agent"), "", "机器人能力：", ...render("qqbot"), "", `pi-qqbot v${pluginVersion()}`].join("\n");
}
let cachedVersion: string | undefined;
function pluginVersion(): string { if (cachedVersion) return cachedVersion;
	const packagePath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
	const parsed: unknown = JSON.parse(readFileSync(packagePath, "utf8"));
	const version = typeof parsed === "object" && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
	if (typeof version !== "string") throw new Error(`package.json 缺少 version：${packagePath}`);
	return (cachedVersion = version);
}
