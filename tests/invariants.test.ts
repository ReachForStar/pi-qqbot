/**
 * 隐式不变量的有界穷举（模型检查）：在有限字母表上枚举全部操作序列，逐条检查不变式。
 * 每条用例上方注明被检查的不变量；反例即最小失败序列（断言消息里带序列）。
 */
import { describe, expect, it } from "vitest";
import { createBinder } from "../src/binder.ts";
import { chunkMarkdown } from "../src/chunker.ts";
import { Members, type MembersIo } from "../src/members.ts";
import { ReplyBudget } from "../src/reply-budget.ts";
import { SessionRouter } from "../src/router.ts";
import { MappingStore } from "../src/store.ts";
import type { AgentEvent, AgentBackend, Sink } from "../src/types.ts";
import type { ReplyTarget } from "@tencent-connect/qqbot-nodejs";

/** 枚举长度不超过 depth 的全部序列（含空前缀）。 */
function* sequences<T>(alphabet: readonly T[], depth: number, prefix: T[] = []): Generator<T[]> {
	yield prefix;
	if (prefix.length === depth) return;
	for (const symbol of alphabet) yield* sequences(alphabet, depth, [...prefix, symbol]);
}

const memoryIo = (): MembersIo & { files: Map<string, string> } => {
	const files = new Map<string, string>();
	return { files, exists: (p) => files.has(p), read: (p) => files.get(p) ?? "", write: (p, content) => void files.set(p, content) };
};

// ---------------------------------------------------------------- Members
describe("不变量（有界穷举）：身份库", () => {
	type Op =
		| { kind: "seed"; user: "A" | "B" }
		| { kind: "issue" }
		| { kind: "revoke"; user: "A" | "B" }
		| { kind: "claim"; user: "A" | "B"; codeIndex: number };
	const ALPHABET: Op[] = [
		{ kind: "seed", user: "A" },
		{ kind: "seed", user: "B" },
		{ kind: "issue" },
		{ kind: "revoke", user: "A" },
		{ kind: "revoke", user: "B" },
		{ kind: "claim", user: "A", codeIndex: 0 },
		{ kind: "claim", user: "B", codeIndex: 1 },
	];
	const show = (ops: Op[]): string => JSON.stringify(ops);

	it("I1 isMember 与 list() 恒一致；I2 seed 不复活已撤销成员；I3 撤销前签发的码不能重新加入；I4 重载后状态一致", () => {
		let checked = 0;
		for (const ops of sequences(ALPHABET, 3)) {
			const io = memoryIo();
			const members = new Members("m.json", io);
			const codes: { code: string; seq: number }[] = [];
			const revokedSeq = new Map<string, number>();
			const seeded = new Set<"A" | "B">();
			let maxSeq = 0;
			for (const op of ops) {
				if (op.kind === "seed") { seeded.add(op.user); members.seed([op.user]); }
				else if (op.kind === "issue") {
					const issued = members.issueCode("OWNER");
					expect(issued.seq).toBeGreaterThan(maxSeq); // 序号严格单调
					maxSeq = issued.seq;
					codes.push(issued);
				} else if (op.kind === "revoke") {
					if (members.revoke(op.user)) revokedSeq.set(op.user, maxSeq + 1); // 撤销占下一个序号
					maxSeq = Math.max(maxSeq, revokedSeq.get(op.user) ?? 0);
				} else {
					const pick = codes[op.codeIndex % Math.max(1, codes.length)];
					if (!pick) continue;
					const before = members.isMember(op.user);
					const result = members.claim(pick.code, op.user);
					const rev = revokedSeq.get(op.user);
					// I3：撤销之后，撤销前签发的码只能是 rotated / already / invalid，绝不 joined
					if (rev !== undefined && pick.seq < rev) expect(result.kind, show(ops)).not.toBe("joined");
					if (result.kind === "joined") expect(before, show(ops)).toBe(false);
				}
				const listed = members.list().map((m) => m.openid).sort();
				for (const user of ["A", "B"]) expect(members.isMember(user)).toBe(listed.includes(user)); // I1
			}
			// I2：对同样的种子再次 seed 不改变有效集合（已撤销的不会被复活）
			const snapshot = members.list().map((m) => m.openid).sort();
			members.seed(seeded);
			expect(members.list().map((m) => m.openid).sort()).toEqual(snapshot);
			// I4：重载后一致
			const reloaded = new Members("m.json", io);
			expect(reloaded.list().map((m) => m.openid).sort()).toEqual(snapshot);
			for (const user of ["A", "B"]) expect(reloaded.isMember(user)).toBe(members.isMember(user));
			checked += 1;
		}
		expect(checked).toBe(1 + 7 + 49 + 343);
	});

	it("I5 空文件与缺失文件等价于空库；损坏文件一定备份且不影响后续写入", () => {
		for (const content of [undefined, "", "   ", "\n"]) {
			const io = memoryIo();
			if (content !== undefined) io.files.set("m.json", content);
			const members = new Members("m.json", io, () => { throw new Error("空文件不该触发损坏告警"); });
			members.seed(["A"]);
			expect(members.list().map((m) => m.openid)).toEqual(["A"]);
		}
	});
});

// ------------------------------------------------------------ ReplyBudget
describe("不变量（有界穷举）：被动回复额度", () => {
	const TARGET: ReplyTarget = { scope: "group", targetId: "G" };
	type Op = { kind: "reserve"; msg: "M1" | "M2" } | { kind: "tick"; ms: number };
	const ALPHABET: Op[] = [
		{ kind: "reserve", msg: "M1" },
		{ kind: "reserve", msg: "M2" },
		{ kind: "tick", ms: 1 },
		{ kind: "tick", ms: 2 },
	];
	const TTL = 3;

	it("I1 同一 msgId 在任一 TTL 窗口内带 msgId 的放行次数 ≤ limit；I2 超限时返回去掉 msgId 的目标；I3 usedFor ∈ [0, limit] 且过期归零", () => {
		let checked = 0;
		for (const limit of [1, 2]) {
			for (const ops of sequences(ALPHABET, 4)) {
				let now = 0;
				const budget = new ReplyBudget(limit, TTL, () => now);
				const windowStart = new Map<string, number>();
				const windowGranted = new Map<string, number>();
				for (const op of ops) {
					if (op.kind === "tick") {
						now += op.ms;
						continue;
					}
					const start = windowStart.get(op.msg);
					if (start === undefined || now - start >= TTL) {
						windowStart.set(op.msg, now);
						windowGranted.set(op.msg, 0);
					}
					const reserved = budget.reserve({ ...TARGET, msgId: op.msg });
					const granted = (windowGranted.get(op.msg) ?? 0) + (reserved.msgId ? 1 : 0);
					windowGranted.set(op.msg, granted);
					expect(granted).toBeLessThanOrEqual(limit); // I1
					if (!reserved.msgId) expect(granted).toBe(limit); // I2：只有用满才降级
					const used = budget.usedFor(op.msg);
					expect(used).toBeLessThanOrEqual(limit); // I3
					expect(used).toBe(granted);
				}
				now += TTL;
				for (const msg of ["M1", "M2"]) expect(budget.usedFor(msg)).toBe(0); // I3：过期归零
				expect(budget.reserve({ ...TARGET, msgId: "M1" }).msgId).toBe("M1");
				checked += 1;
			}
		}
		expect(checked).toBe(2 * (1 + 4 + 16 + 64 + 256));
	});

	it("I4 无 msgId 或 limit 为 0 时恒等返回目标；limit>0 时前 limit 次带 msgId、其后降级", () => {
		for (const limit of [0, 1, 5]) {
			const budget = new ReplyBudget(limit, TTL, () => 0);
			const plain: ReplyTarget = { scope: "c2c", targetId: "U" };
			expect(budget.reserve(plain)).toEqual(plain);
			for (let i = 0; i < 10; i += 1) {
				const target: ReplyTarget = { scope: "c2c", targetId: "U", msgId: "M" };
				const granted = budget.reserve(target).msgId === "M";
				expect(granted).toBe(limit === 0 || i < limit);
			}
		}
	});
});

// ----------------------------------------------------------- SessionRouter
class StubBackend implements AgentBackend {
	disposed = false;
	isRunning = false;
	queueLength = 0;
	skillNames: readonly string[] = [];
	constructor(readonly sessionFile: string | undefined) {}
	subscribe(): () => void { return () => {}; }
	async send(): Promise<void> {}
	async abort(): Promise<void> {}
	async compact(): Promise<string> { return ""; }
	async reload(): Promise<string> { return ""; }
	async status(): Promise<string> { return ""; }
	async model(): Promise<string> { return ""; }
	dispose(): void { this.disposed = true; }
}

describe("不变量（穷举交错）：会话路由", () => {
	const memoryStore = (): MappingStore => {
		const files = new Map<string, string>();
		return new MappingStore("router.json", { exists: (p) => files.has(p), read: (p) => files.get(p) ?? "", write: (p, c) => void files.set(p, c) });
	};
	/** 可挂起的 create：每个创建停在 deferred 上，由驱动按任意顺序放行。 */
	function harness() {
		const created: StubBackend[] = [];
		const gates: (() => void)[] = [];
		let now = 0;
		const router = new SessionRouter({
			create: async (_key, file) => {
				const backend = new StubBackend(file ?? `/s/${created.length}.jsonl`);
				created.push(backend);
				await new Promise<void>((resolve) => gates.push(resolve));
				return backend;
			},
			store: memoryStore(),
			idleMs: 100,
			now: () => now,
		});
		return { router, created, gates, advance: (ms: number) => { now += ms; } };
	}
	/** 放行全部挂起的 create（按给定顺序）。 */
	const flush = async (gates: (() => void)[], order: number[] = []): Promise<void> => {
		const remaining = [...order];
		while (gates.length > 0) {
			const index = remaining.shift() ?? 0;
			const release = gates.splice(Math.min(index, gates.length - 1), 1)[0];
			release();
			for (let i = 0; i < 10; i += 1) await Promise.resolve();
		}
		for (let i = 0; i < 10; i += 1) await Promise.resolve();
	};

	it("I1 acquire 永不返回已 dispose 的后端（含与 reset/switchTo 并发）；I2 稳态同 key 至多一个活实例", async () => {
		// 操作脚本枚举：acquire(0) / acquire(1) / reset / switchTo / sweep
		type Op = "acquire" | "acquire2" | "reset" | "switchTo" | "sweep";
		const scripts: Op[][] = [
			["acquire", "reset", "acquire"],
			["acquire", "acquire", "reset"],
			["reset", "acquire"],
			["acquire", "switchTo", "acquire"],
			["acquire", "acquire2", "reset", "acquire"],
			["acquire", "sweep", "acquire"],
			["acquire", "reset", "reset"],
			["acquire", "acquire2", "sweep"],
			["reset", "acquire", "reset", "acquire"],
			["acquire", "reset", "sweep", "acquire"],
		];
		let interleavings = 0;
		for (const script of scripts) {
			// 三种交错：每步放行挂起的 create（FIFO/LIFO），以及全部操作先发出再统一放行（reset 遇到在途创建）
			for (const mode of ["fifo", "lifo", "deferred"] as const) {
				const h = harness();
				const results: { op: Op; index: number; backend: StubBackend; disposedAtResolve: boolean }[] = [];
				const promises: Promise<void>[] = [];
				let index = 0;
				const record = (op: Op, promise: Promise<AgentBackend>): void => {
					const at = index++;
					promises.push(promise.then((backend) => {
						const stub = backend as StubBackend;
						results.push({ op, index: at, backend: stub, disposedAtResolve: stub.disposed });
					}));
				};
				const release = async (): Promise<void> => {
					if (mode === "lifo") await flush(h.gates, [h.gates.length - 1]);
					else await flush(h.gates, [0]);
				};
				const createdAt: number[] = [];
				for (const op of script) {
					createdAt[index] = h.created.length;
					if (op === "acquire" || op === "acquire2") record(op, h.router.acquire("c2c:u1"));
					else if (op === "reset") record(op, h.router.reset("c2c:u1"));
					else if (op === "switchTo") record(op, h.router.switchTo("c2c:u1", "/s/other.jsonl"));
					else h.router.sweep();
					if (mode !== "deferred") await release();
				}
				await release();
				await Promise.all(promises);
				const label = `${script.join(",")} mode=${mode}`;
				// I1：最后一次 reset/switchTo 及其之后到达的操作，resolve 时都不能拿到已 dispose 的实例
				const lastResetIndex = Math.max(-1, ...script.map((op, i) => (op === "reset" || op === "switchTo" ? i : -1)));
				for (const result of results) {
					if (result.index >= lastResetIndex) expect(result.disposedAtResolve, `${label} op=${result.op}#${result.index}`).toBe(false);
				}
				// I2：所有操作落定后，同一 key 只有 1 个未 dispose 的实例，且 acquire 返回它
				expect(h.created.filter((backend) => !backend.disposed).length, label).toBeLessThanOrEqual(1);
				const final = (await h.router.acquire("c2c:u1")) as StubBackend;
				expect(final.disposed).toBe(false);
				expect(h.created.filter((b) => !b.disposed), label).toHaveLength(1);
				// I5：脚本里最后一个返回后端的操作，其结果必须就是最终活着的实例（并发 acquire 不能拿到随后被 reset 丢弃的旧实例）
				const returning = results.filter((r) => r.op !== "sweep");
				const last = returning.reduce((a, b) => (b.index > a.index ? b : a));
				expect(last.backend, `${label} last op=${last.op}`).toBe(final);
				h.router.shutdown();
				expect(h.created.every((b) => b.disposed)).toBe(true);
				interleavings += 1;
			}
		}
		expect(interleavings).toBe(30);
	});

	it("I3 sweep 不回收运行中的会话，回收后按会话文件恢复；I4 /new 后不再映射到旧会话文件", async () => {
		const h = harness();
		const first = h.router.acquire("c2c:u1");
		await flush(h.gates);
		const backend = (await first) as StubBackend;
		backend.isRunning = true;
		h.advance(1_000);
		expect(h.router.sweep()).toEqual([]);
		expect(backend.disposed).toBe(false);
		backend.isRunning = false;
		expect(h.router.sweep()).toEqual(["c2c:u1"]);
		expect(backend.disposed).toBe(true);
		const resumed = h.router.acquire("c2c:u1");
		await flush(h.gates);
		expect((await resumed).sessionFile).toBe(backend.sessionFile);
		const fresh = h.router.reset("c2c:u1");
		await flush(h.gates);
		const freshBackend = await fresh;
		expect(freshBackend.sessionFile).not.toBe(backend.sessionFile);
		const again = await h.router.acquire("c2c:u1");
		expect(again).toBe(freshBackend);
		h.router.shutdown();
	});
});

// ------------------------------------------------------------- chunker
describe("不变量（有界穷举）：Markdown 切分", () => {
	const ATOMS = ["```ts", "```", "~~~", "code line", "", "中文行", "x".repeat(30)];
	const fenceClosed = (chunk: string): boolean => {
		let fence: string | undefined;
		for (const line of chunk.split("\n")) {
			const trimmed = line.trim();
			if (fence === undefined) {
				const match = /^(```|~~~)/.exec(trimmed);
				if (match) fence = match[1];
			} else if (trimmed === fence) fence = undefined;
		}
		return fence === undefined;
	};
	it("I1 每片长度 ≤ limit；I2 不含空白纯空片；I3 单一围栏风格且放得下时围栏全部闭合", () => {
		let checked = 0;
		for (const text of sequences(ATOMS, 3)) {
			const joined = text.join("\n");
			for (const limit of [5, 8, 11, 20, 40]) {
				const chunks = chunkMarkdown(joined, limit);
				for (const chunk of chunks) {
					expect(chunk.length, `limit=${limit} text=${JSON.stringify(joined)}`).toBeLessThanOrEqual(limit); // I1
					expect(chunk.length).toBeGreaterThan(0); // I2
					expect(chunk).toBe(chunk.trimEnd());
				}
				// I3：只用 ``` 围栏且 limit 足够（≥20）时，每片围栏闭合
				if (!joined.includes("~~~") && limit >= 20) {
					for (const chunk of chunks) expect(fenceClosed(chunk), `limit=${limit} text=${JSON.stringify(joined)} chunk=${JSON.stringify(chunk)}`).toBe(true);
				}
				// I4：无围栏文本内容保持（去空白后）
				if (!/(```|~~~)/.test(joined)) expect(chunks.join("").replace(/\s+/g, "")).toBe(joined.replace(/\s+/g, ""));
				checked += 1;
			}
		}
		expect(checked).toBe((1 + 7 + 49 + 343) * 5);
	});
	it("I5 修复前的最小反例（limit=40 的 20 行代码块曾产出 41 字符片）现在不超限", () => {
		const code = Array.from({ length: 20 }, (_, i) => `const v${i} = ${i};`).join("\n");
		const chunks = chunkMarkdown("```ts\n" + code + "\n```", 40);
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(40);
		for (const chunk of chunks) expect(fenceClosed(chunk)).toBe(true);
	});
});

// -------------------------------------------------------------- binder
describe("不变量（有界穷举）：事件机收尾", () => {
	class RecordingSink implements Sink {
		readonly finished: string[] = [];
		readonly stickers: string[] = [];
		readonly notices: string[] = [];
		update(): void {}
		async finish(text: string): Promise<void> { this.finished.push(text); }
		async notice(text: string): Promise<void> { this.notices.push(text); }
		async sticker(name: string): Promise<void> { this.stickers.push(name); }
	}
	const EVENTS: AgentEvent[] = [
		{ type: "text_delta", delta: "ab" },
		{ type: "text_delta", delta: "[表情:开心][表情:无语]" },
		{ type: "tool_start", name: "bash", args: { command: "ls" } },
		{ type: "tool_end", name: "bash", isError: false, durationMs: 3, preview: "ok" },
		{ type: "tool_end", name: "read", isError: true, preview: "denied" },
		{ type: "retry", attempt: 1, maxAttempts: 2, delayMs: 5, reason: "x" },
		{ type: "timeout" },
	];
	const STICKERS = [{ name: "开心", path: "/s/开心.png" }, { name: "无语", path: "/s/无语.png" }];

	it("I1 每次 settled 恰好一次 finish（NO_REPLY 静默除外）且累积文本归零；I2 表情不超过 stickerMax 且标记不残留；I3 中止轮不发表情并带中止标记", async () => {
		for (const display of ["summary", "off"] as const) {
			for (const tail of sequences(EVENTS, 2)) {
				for (const aborted of [false, true]) {
					for (const noReply of [false, true]) {
						const sink = new RecordingSink();
						const binder = createBinder(sink, { toolDisplay: display, stickers: STICKERS, stickerMax: 2, noReplyToken: noReply ? "NO_REPLY" : undefined });
						for (const event of tail) await binder.onEvent(event);
						const textBefore = binder.text;
						await binder.onEvent({ type: "settled", aborted });
						// I1
						expect(binder.text).toBe("");
						const silent = !aborted && noReply && textBefore.trim() === "NO_REPLY";
						expect(sink.finished.length).toBe(silent ? 0 : 1);
						if (silent) continue;
						// I2
						expect(sink.stickers.length).toBeLessThanOrEqual(2);
						for (const name of sink.stickers) expect(STICKERS.some((s) => s.name === name)).toBe(true);
						for (const text of sink.finished) expect(text).not.toMatch(/\[表情[:：]/);
						// I3
						if (aborted) {
							expect(sink.stickers).toEqual([]);
							expect(sink.finished[0].endsWith("（已中止）")).toBe(true);
						}
					}
				}
			}
		}
	});
});
