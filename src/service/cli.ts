import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultConfigPath, loadConfig } from "../config.ts";
import { servicePaths, startService, statusService, stopService, tailLog } from "./daemon.ts";
import { launchdPlist, systemdUnit, type UnitContext } from "./units.ts";
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = (text: string): void => { process.stderr.write(text); };
const fail = (text: string, code: number): void => { process.stderr.write(text); process.exitCode = code; };
interface Settings { stateDir: string; maxLogBytes: number; stopGraceMs: number; configPath: string }
function resolveEntry(): { command: string; args: string[] } { const distEntry = join(projectRoot, "dist", "main.js");
	if (existsSync(distEntry)) return { command: process.execPath, args: [distEntry] };
	return { command: process.execPath, args: ["--import", "tsx", join(projectRoot, "src", "main.ts")] };
}
export async function runServiceCli(argv: string[]): Promise<void> { const command = argv[0] ?? "status";
	try { const settings = readSettings();
		const actions: Record<string, () => void | Promise<void>> = { start: () => start(settings), stop: () => stop(settings),
			restart: async () => { await stop(settings); await start(settings); }, status: () => status(settings), logs: () => logs(settings, argv[1]),
			install: () => install(settings), uninstall: () => uninstall(), };
		await actions[command]?.();
		if (!actions[command]) fail(`未知命令：${command}\n用法：start|stop|restart|status|logs|install|uninstall\n`, 2);
	} catch (error) { fail(`✖ ${error instanceof Error ? error.message : String(error)}\n`, 2); }
}
function readSettings(): Settings { const config = loadConfig();
	return { stateDir: config.stateDir, configPath: resolve(process.env.PI_QQBOT_CONFIG ?? defaultConfigPath()),
		maxLogBytes: Number(process.env.PI_QQBOT_LOG_MAX_MB ?? 5) * 1024 * 1024, stopGraceMs: Number(process.env.PI_QQBOT_STOP_GRACE_MS ?? 8_000), };
}
function pathsOf(settings: Settings) { mkdirSync(settings.stateDir, { recursive: true });
	return servicePaths(settings.stateDir);
}
async function start(settings: Settings): Promise<void> { const paths = pathsOf(settings);
	const entry = resolveEntry();
	const result = await startService({ paths, cwd: process.cwd(), command: entry.command, args: entry.args,
		readyMarker: "已连接 QQ 开放平台", maxLogBytes: settings.maxLogBytes, });
	if (result.rotated) out(`日志已轮转到 ${paths.logFile}.1\n`);
	if (!result.ready) return fail(`启动未就绪（PID ${result.pid}），日志尾部：\n${result.tail ?? "(空)"}\n`, 1);
	out(`已启动并就绪（PID ${result.pid}），日志 ${paths.logFile}\n`);
}
async function stop(settings: Settings): Promise<void> { const outcome = await stopService(pathsOf(settings), settings.stopGraceMs);
	const text: Record<typeof outcome, string> = { "not-running": "没有在运行的实例\n", stopped: "已停止\n",
		forced: "宽限期结束仍未退出，已强制结束\n", unverified: "进程未能停止，PID 记录已保留，请人工检查\n", };
	if (outcome === "unverified") return fail(text[outcome], 1);
	out(text[outcome]);
}
function status(settings: Settings): void { const current = statusService(pathsOf(settings));
	if (!current.running) return fail(`未运行（${current.detail ?? "未知原因"}）\n`, 3);
	const uptime = current.startedAt ? formatUptime(Date.now() - Date.parse(current.startedAt)) : "未知";
	out(`运行中 PID ${current.pid}，已运行 ${uptime}\n${current.detail ?? ""}\n`);
}
function logs(settings: Settings, raw: string | undefined): void { const lines = Number(raw ?? 30);
	process.stdout.write(`${tailLog(pathsOf(settings), Number.isFinite(lines) ? lines : 30)}\n`);
}
const autostart = (): { path: string; render: (context: UnitContext) => string } | undefined =>
	process.platform === "linux" ? { path: join(homedir(), ".config/systemd/user/pi-qqbot.service"), render: systemdUnit }
	: process.platform === "darwin" ? { path: join(homedir(), "Library/LaunchAgents/eu.pi-qqbot.plist"), render: launchdPlist }
	: undefined;
function install(settings: Settings): void { const target = autostart();
	const entry = resolveEntry();
	if (!target) return fail(`当前平台（${process.platform}）暂不支持自动安装；可交给任务计划程序：\n${process.execPath} ${entry.args.join(" ")}\n`, 1);
	const context: UnitContext = { nodePath: process.execPath, cwd: process.cwd(), entry: entry.args.at(-1) ?? join(projectRoot, "src", "main.ts"),
		stateDir: settings.stateDir, configPath: settings.configPath, };
	mkdirSync(dirname(target.path), { recursive: true });
	writeFileSync(target.path, target.render(context), "utf8");
	const hint = process.platform === "linux"
		? "启用：systemctl --user daemon-reload && systemctl --user enable --now pi-qqbot"
		: `启用：launchctl load -w ${target.path}`;
	out(`已写入 ${target.path}\n${hint}\n`);
}
function uninstall(): void { const target = autostart();
	if (!target) return out(`当前平台（${process.platform}）没有可卸载的自启定义\n`);
	if (existsSync(target.path)) { rmSync(target.path); out(`已删除 ${target.path}\n`); }
	out(process.platform === "linux" ? "记得执行 systemctl --user daemon-reload\n" : "记得执行 launchctl unload 对应 plist\n");
}
function formatUptime(ms: number): string { if (!Number.isFinite(ms) || ms < 0) return "未知";
	const minutes = Math.floor(ms / 60_000);
	return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}
