/**
 * 每消息热路径基准：`npm run bench`。
 *
 * 测量 gateway.handleMessage 在调用模型之前的 CPU 路径：
 * resolvePeer → Members.isMember → 人设 MappingStore.get → 时间戳 → parseCommand。
 * 目标：组合路径 ≥100x（基线 → 当前），isMember / MappingStore.get 各自 ≥100x。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Members } from "../src/members.ts";
import { MappingStore } from "../src/store.ts";
import { resolvePeer } from "../src/peers.ts";
import { parseCommand } from "../src/commands.ts";

function measure(iterations: number, rounds: number, fn: (index: number) => void): number {
	for (let i = 0; i < Math.min(200, iterations); i += 1) fn(i);
	let best = Number.POSITIVE_INFINITY;
	for (let round = 0; round < rounds; round += 1) {
		const start = performance.now();
		for (let i = 0; i < iterations; i += 1) fn(i);
		best = Math.min(best, performance.now() - start);
	}
	return (best * 1000) / iterations; // µs/次
}

const files = new Map<string, string>();
const members = new Members("bench-members.json", {
	exists: (path) => files.has(path),
	read: (path) => files.get(path) ?? "",
	write: (path, content) => void files.set(path, content),
});
members.seed(Array.from({ length: 5000 }, (_, i) => `OPENID_${i}`));

mkdirSync("tmp", { recursive: true });
const root = mkdtempSync(join("tmp", "bench-"));
const storePath = join(root, "sessions.json");
const entries: Record<string, string> = {};
for (let i = 0; i < 500; i += 1) entries[`c2c:OPENID_${i}`] = `/sessions/${i}.jsonl`;
writeFileSync(storePath, JSON.stringify(entries, null, "\t"));
const store = new MappingStore(storePath);

const inbound = { kind: "c2c" as const, author: { id: "OPENID_4999" }, replyTarget: { targetId: "OPENID_4999" } };
const message = "帮我看看这个项目里有什么文件";

const isMember = measure(20000, 3, (i) => {
	members.isMember(`OPENID_${i % 5000}`);
});
const storeGet = measure(2000, 3, () => {
	store.get("c2c:OPENID_1");
});
const hotPath = measure(2000, 5, () => {
	const peer = resolvePeer(inbound);
	if (!members.isMember(inbound.author.id)) throw new Error("成员判定失效");
	store.get(`c2c:${peer.peerId}`);
	parseCommand(message);
	new Date().toLocaleString("zh-CN");
});

rmSync(root, { recursive: true, force: true });

const baseline = { hotPath: 148, isMember: 39.7, storeGet: 108.4 };
const ratio = (before: number, after: number): string => `${(before / after).toFixed(1)}x`;
const row = (name: string, before: number, after: number, target: number): string =>
	`${name.padEnd(22)} 基线 ${before.toFixed(2).padStart(8)} µs  当前 ${after.toFixed(3).padStart(8)} µs  提速 ${ratio(before, after).padStart(8)}  目标 ≤${target} µs  ${after <= target ? "PASS" : "FAIL"}`;

const lines = [
	row("组合热路径", baseline.hotPath, hotPath, 1.5),
	row("Members.isMember", baseline.isMember, isMember, 0.5),
	row("MappingStore.get", baseline.storeGet, storeGet, 0.5),
];
console.log(lines.join("\n"));
const ok = hotPath <= 1.5 && isMember <= 0.5 && storeGet <= 0.5;
console.log(`\n结论：${ok ? "PASS（三项全部达标）" : "FAIL（未达标项见上）"}`);
process.exit(ok ? 0 : 1);
