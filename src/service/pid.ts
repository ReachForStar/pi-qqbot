import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
export interface ProcessIdentity { pid: number; startedAt: string; command: string }
export interface PidRecord extends ProcessIdentity { entry: string }
export function processIdentity(pid: number): ProcessIdentity | undefined { if (!Number.isInteger(pid) || pid <= 0) return undefined;
	try { const output = execFileSync("ps", ["-p", String(pid), "-o", "lstart=", "-o", "command="], {  // 固定 TZ 与语区：launchd 与用户 shell 的时区不同会把同一进程判成不同
			encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C", LANG: "C" }, }).trim();
		const match = /^(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(output);
		if (!match) return output === "" ? undefined : { pid, startedAt: "", command: output };
		const startedAt = new Date(`${match[1]} UTC`).toISOString();
		return { pid, startedAt: Number.isNaN(Date.parse(startedAt)) ? "" : startedAt, command: match[2] };
	} catch { return undefined; }
}
export function writePidRecord(path: string, record: PidRecord): void {
	writeFileSync(path, `${JSON.stringify(record, null, "\t")}\n`, { encoding: "utf8", mode: 0o600 });
}
export function parsePidRecord(raw: string, path: string, label: string): PidRecord | undefined { const text = raw.trim();
	if (text === "") return undefined;
	let parsed: unknown;
	try { parsed = JSON.parse(text); } catch { throw new Error(`${label}损坏，请人工确认后删除：${path}`); }
	if (typeof parsed !== "object" || parsed === null) throw new Error(`${label}损坏，请人工确认后删除：${path}`);
	const record = parsed as Record<string, unknown>;
	if (typeof record.pid !== "number" || typeof record.startedAt !== "string" || typeof record.command !== "string") throw new Error(`${label}缺少字段：${path}`);
	return { pid: record.pid, startedAt: record.startedAt, command: record.command, entry: String(record.entry ?? "") };
}
export function readPidRecord(path: string): PidRecord | undefined {
	return existsSync(path) ? parsePidRecord(readFileSync(path, "utf8"), path, "PID 文件") : undefined;
}
export function removePidRecord(path: string): void { if (existsSync(path)) unlinkSync(path); }
export function isRecordedProcessAlive(record: PidRecord): boolean { const current = processIdentity(record.pid);
	if (!current) return false;
	if (!record.command) return true;
	const tail = (command: string): string => command.split(/\s+/).slice(-2).join(" ");
	return tail(record.command) === tail(current.command);
}
export function createExclusive(path: string): boolean { try { closeSync(openSync(path, "wx", 0o600)); return true; } catch { return false; }
}
