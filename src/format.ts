const MAX_ARGS_LENGTH = 80;
const TOOL_ARG_KEYS = ["command", "path", "file_path", "pattern", "query", "url", "prompt"];
export function formatToolLine(name: string, args: unknown): string { const summary = summarize(args);
	return summary ? `▸ ${name}: ${summary}` : `▸ ${name}`;
}
export function formatToolResult(event: { name: string; isError: boolean; durationMs?: number; preview?: string }): string {
	const status = event.isError ? "✗" : "✓";
	const elapsed = event.durationMs === undefined ? "" : `（${formatDuration(event.durationMs)}）`;
	const preview = event.preview ? truncate(flatten(event.preview)) : "";
	return `${status} ${event.name}${elapsed}${preview ? `: ${preview}` : event.isError ? " 失败" : ""}`;
}
// 未授权时的加入指引。必须给完整 openid：首次配置的管理员没有别的途径拿到自己的标识， 群聊也要靠群 openid 才能加白名单，脱敏会把入门流程堵死。
export function unauthorizedText(scope: "c2c" | "group", senderId: string, groupOpenid: string): string { return [
		"未授权，两种加入方式：", "1）管理员发 /pair 生成配对码，把这串码发给我即可加入（同一个码可加多人）；", "2）把下面的 openid 交给管理员，填进 pi-qqbot.json 的 allow 或 owner，然后重启服务。", "",
		scope === "group" ? `本群的 openid：${groupOpenid}` : `你的 openid：${senderId}`,
	].join("\n");
}
export function maskOpenid(openid: string): string {
	return openid.length <= 8 ? openid : `${openid.slice(0, 6)}…${openid.slice(-4)}`;
}
const flatten = (value: string): string => value.replace(/\s+/g, " ").trim();
const formatDuration = (ms: number): string => (ms < 1000 ? `${Math.round(ms)}ms` : `${(Math.round(ms / 100) / 10).toFixed(1)}s`);
const truncate = (text: string): string => (text.length <= MAX_ARGS_LENGTH ? text : `${text.slice(0, MAX_ARGS_LENGTH - 1)}…`);
function summarize(args: unknown): string { if (args === undefined || args === null) return "";
	if (typeof args === "string") return truncate(flatten(args));
	if (typeof args !== "object") return truncate(String(args));
	const record = args as Record<string, unknown>;
	const hit = TOOL_ARG_KEYS.find((key) => typeof record[key] === "string" && (record[key] as string).trim());
	if (hit) return truncate(flatten(record[hit] as string));
	const json = JSON.stringify(record);
	return json === "{}" ? "" : truncate(json);
}
