import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecordedProcessAlive, processIdentity, readPidRecord, removePidRecord, type PidRecord } from "./pid.ts";
import { rotateLog } from "./rotate.ts";
export interface ServicePaths { stateDir: string; pidFile: string; lockFile: string; logFile: string }
export function servicePaths(stateDir: string): ServicePaths {
	return { stateDir, pidFile: join(stateDir, "bot.pid"), lockFile: join(stateDir, "bot.lock"), logFile: join(stateDir, "bot.log") };
}
export interface StartOptions { paths: ServicePaths; cwd: string; command: string; args: string[];
	readyMarker: string; // 日志里出现该文本即视为就绪
	readyTimeoutMs?: number; maxLogBytes?: number;
}
export interface StartResult { pid: number; ready: boolean; rotated: boolean; tail?: string } // tail：未就绪时的日志尾部
export async function startService(options: StartOptions): Promise<StartResult> { const existing = statusService(options.paths);
	if (existing.running) throw new Error(`已有实例在运行（PID ${existing.pid}），先执行 stop`);
	const rotated = rotateLog(options.paths.logFile, options.maxLogBytes ?? 0);
	const logFd = openSync(options.paths.logFile, "a", 0o600);  // 子进程直接写日志文件：继承父进程的管道会让调用方的 `| tail` 等不到 EOF
	const child = spawn(options.command, options.args, { cwd: options.cwd, detached: true, stdio: ["ignore", logFd, logFd], env: process.env });
	child.once("exit", () => closeSync(logFd));
	child.once("error", () => closeSync(logFd));
	child.unref();
	const pid = child.pid;
	if (pid === undefined) throw new Error("派生进程失败：拿不到 PID");
	const deadline = Date.now() + (options.readyTimeoutMs ?? 20_000);
	let ready = false;
	while (Date.now() < deadline) { await delay(300);
		if (safeReadPidRecord(options.paths.pidFile)?.pid === pid) ready = true;
		if (ready && tailText(options.paths.logFile).includes(options.readyMarker)) break;
		if (!processIdentity(pid)) break;
	}
	const tail = tailText(options.paths.logFile);
	return { pid, ready: ready && tail.includes(options.readyMarker) && processIdentity(pid) !== undefined, rotated, tail };
}
export type StopOutcome = "stopped" | "not-running" | "unverified" | "forced";
export async function stopService(paths: ServicePaths, graceMs = 8_000): Promise<StopOutcome> { const record = safeReadPidRecord(paths.pidFile);
	if (!record) return "not-running";
	if (!isRecordedProcessAlive(record)) { removePidRecord(paths.pidFile); return "not-running"; }
	for (const [signal, waitMs, outcome] of [["SIGTERM", graceMs, "stopped"], ["SIGKILL", 3_000, "forced"]] as const) { process.kill(record.pid, signal);
		const deadline = Date.now() + waitMs;
		while (Date.now() < deadline && isRecordedProcessAlive(record)) await delay(200);
		if (!isRecordedProcessAlive(record)) { removePidRecord(paths.pidFile); return outcome; }
	}
	return "unverified"; // 仍查不到退出：保留 PID 文件，让运维看得见异常
}
export interface ServiceStatus { running: boolean; pid?: number; startedAt?: string; detail?: string }
export function statusService(paths: ServicePaths): ServiceStatus { const record = safeReadPidRecord(paths.pidFile);
	if (!record) return { running: false, detail: "没有 PID 记录" };
	if (!isRecordedProcessAlive(record)) return { running: false, pid: record.pid, detail: "记录里的进程已不存在" };
	return { running: true, pid: record.pid, startedAt: record.startedAt, detail: processIdentity(record.pid)?.command };
}
export function tailText(path: string, limit = 2_000): string { if (!existsSync(path)) return "";
	const content = readFileSync(path, "utf8");
	return content.length <= limit ? content : content.slice(-limit);
}
export function tailLog(paths: ServicePaths, lines = 30): string { return tailText(paths.logFile, 200_000).split("\n").slice(-lines).join("\n");
}
function safeReadPidRecord(path: string): PidRecord | undefined { try { return readPidRecord(path); } catch { return undefined; }
}
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
