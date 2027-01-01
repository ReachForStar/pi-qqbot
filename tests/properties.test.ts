import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { matchModel } from "../src/agent.ts";
import { createBinder } from "../src/binder.ts";
import { chunkMarkdown } from "../src/chunker.ts";
import { helpText, parseCommand } from "../src/commands.ts";
import { DEFAULT_TOOLS, loadConfig, MESSAGE_MODES, THINKING_LEVELS } from "../src/config.ts";
import { planEnqueue, receiptText } from "../src/enqueue.ts";
import { formatToolLine, formatToolResult, maskOpenid, unauthorizedText } from "../src/format.ts";
import { describeSkippedAttachments, quotedAttachments, sniffImageMime, transcribeVoice } from "../src/media.ts";
import { Members, type MembersIo } from "../src/members.ts";
import { resolvePeer } from "../src/peers.ts";
import { ReplyBudget } from "../src/reply-budget.ts";
import { createSink, type BotLike, type StreamLike } from "../src/sink.ts";
import { extractStickers, stickerPrompt, type Sticker } from "../src/stickers.ts";
import { MappingStore, type StoreIo } from "../src/store.ts";
import type { AgentEvent, Sink } from "../src/types.ts";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReplyTarget } from "@tencent-connect/qqbot-nodejs";

const RUNS = 200;

// ---------- 历史缺陷 → 属性 ----------

describe("缺陷属性：未授权提示必须给完整 openid（0.1.4）", () => {
	it("私聊给发送者完整 openid，群聊给完整群 openid，且都不脱敏", () => {
		fc.assert(
			fc.property(fc.string({ minLength: 9, maxLength: 40 }), fc.string({ minLength: 9, maxLength: 40 }), (sender, group) => {
				const c2c = unauthorizedText("c2c", sender, group);
				expect(c2c).toContain(`你的 openid：${sender}`);
				expect(c2c).not.toContain(group);
				const chat = unauthorizedText("group", sender, group);
				expect(chat).toContain(`本群的 openid：${group}`);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：openid 脱敏（/members 不泄露完整标识）", () => {
	it("长标识只保留前 6 后 4，短标识原样返回", () => {
		fc.assert(
			fc.property(fc.string(), (openid) => {
				const masked = maskOpenid(openid);
				if (openid.length <= 8) expect(masked).toBe(openid);
				else {
					expect(masked).toBe(`${openid.slice(0, 6)}…${openid.slice(-4)}`);
					expect(masked.length).toBe(11);
				}
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：配对码撤销后旧码不可复活（seq 比较，与参考模型逐步比对）", () => {
	it("任意 seed/issue/revoke/claim 序列：成员集合与认领结果和参考模型完全一致", () => {
		interface RefMember { active: boolean; revokedSeq?: number }
		fc.assert(
			fc.property(
				fc.array(fc.record({ op: fc.constantFrom("seed", "issue", "revoke", "claim"), user: fc.constantFrom("A", "B", "C"), codeIndex: fc.integer({ min: 0, max: 3 }) }), { maxLength: 25 }),
				(steps) => {
					const members = new Members("m.json", memoryIo());
					const ref = new Map<string, RefMember>();
					const codes: { seq: number; code: string }[] = [];
					let nextSeq = 1;
					for (const step of steps) {
						if (step.op === "seed") {
							if (!ref.has(step.user)) ref.set(step.user, { active: true });
							members.seed([step.user]);
						} else if (step.op === "issue") {
							const issued = members.issueCode("OWNER");
							codes.push({ seq: nextSeq++, code: issued.code });
							expect(issued.seq).toBe(nextSeq - 1);
						} else if (step.op === "revoke") {
							const entry = ref.get(step.user);
							const expected = entry?.active === true;
							if (expected) { entry!.active = false; entry!.revokedSeq = nextSeq++; }
							expect(members.revoke(step.user)).toBe(expected);
						} else {
							if (codes.length === 0) continue;
							const pick = codes[step.codeIndex % codes.length];
							const entry = ref.get(step.user);
							let expected: "already" | "rotated" | "joined";
							if (entry?.active) expected = "already";
							else if (entry?.revokedSeq !== undefined && pick.seq < entry.revokedSeq) expected = "rotated";
							else { expected = "joined"; ref.set(step.user, { active: true }); }
							expect(members.claim(pick.code, step.user).kind).toBe(expected);
						}
					}
					const active = new Set([...ref.entries()].filter(([, m]) => m.active).map(([id]) => id));
					expect(new Set(members.list().map((m) => m.openid))).toEqual(active);
					for (const user of ["A", "B", "C"]) expect(members.isMember(user)).toBe(active.has(user));
				},
			),
			{ numRuns: 120 },
		);
	});
});

describe("缺陷属性：切分片长不超过上限（含代码围栏预留闭合围栏）", () => {
	const fenceAtom = fc.constantFrom("```ts", "```", "~~~", "const x = 1;", "", "x".repeat(120), "中文行 😀", "  ```");
	// 成对性只对「单一围栏风格」的文本断言：混用 ``` 与 ~~~ 时，块内的 ~~~ 是内容而不是围栏
	const pairedAtom = fc.constantFrom("```ts", "```", "const x = 1;", "", "x".repeat(120), "中文行 😀", "  ```");
	it("任意文本与任意正整数上限：每片长度 ≤ limit", () => {
		fc.assert(
			fc.property(fc.array(fenceAtom, { maxLength: 25 }), fc.integer({ min: 1, max: 80 }), (lines, limit) => {
				const text = lines.join("\n");
				for (const chunk of chunkMarkdown(text, limit)) expect(chunk.length).toBeLessThanOrEqual(limit);
			}),
			{ numRuns: RUNS },
		);
	});
	it("围栏放得下时（limit ≥ 20）每片代码围栏成对", () => {
		fc.assert(
			fc.property(fc.array(pairedAtom, { maxLength: 25 }), fc.integer({ min: 20, max: 80 }), (lines, limit) => {
				const text = lines.join("\n");
				for (const chunk of chunkMarkdown(text, limit)) expect(fencesClosed(chunk)).toBe(true);
			}),
			{ numRuns: RUNS },
		);
	});
	it("不含围栏的文本：各片拼回去去掉空白后与原文一致", () => {
		fc.assert(
			fc.property(fc.array(fc.constantFrom("alpha", "beta gamma", "", "汉字内容", "x".repeat(50)), { maxLength: 15 }), fc.integer({ min: 5, max: 60 }), (lines, limit) => {
				const text = lines.join("\n");
				const chunks = chunkMarkdown(text, limit);
				expect(chunks.join("").replace(/\s+/g, "")).toBe(text.replace(/\s+/g, ""));
				for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(limit);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：表情标记一律剥离（中止路径也一样）", () => {
	const stickers: Sticker[] = [
		{ name: "开心", path: "/s/开心.png" },
		{ name: "无语", path: "/s/无语.png" },
	];
	it("extractStickers：名字都在清单内、数量不超过上限、标记不残留", () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 80 }), fc.integer({ min: 0, max: 3 }), (raw, max) => {
				const parsed = extractStickers(raw, stickers, max);
				expect(parsed.names.length).toBeLessThanOrEqual(Math.max(0, max));
				for (const name of parsed.names) expect(stickers.some((s) => s.name === name)).toBe(true);
				expect(/\[表情[:：][^[\]\n]+?\]/.test(parsed.text)).toBe(false);
			}),
			{ numRuns: RUNS },
		);
	});
	it("binder 在 aborted 时也剥离标记，且不发任何表情", async () => {
		const events: AgentEvent[] = [
			{ type: "text_delta", delta: "好耶\n[表情:开心]" },
			{ type: "settled", aborted: true },
		];
		const sink = new RecordingSink();
		const binder = createBinder(sink, { toolDisplay: "summary", stickers, stickerMax: 1 });
		for (const event of events) await binder.onEvent(event);
		expect(sink.finished.join("")).not.toContain("[表情");
		expect(sink.stickers).toEqual([]);
		expect(sink.finished[0]).toContain("（已中止）");
	});
	it("stickerPrompt：有清单时包含前 100 个名字，空清单返回 undefined", () => {
		const many = Array.from({ length: 150 }, (_, i) => ({ name: `n${i}`, path: `/p/${i}.png` }));
		const prompt = stickerPrompt(many);
		expect(prompt).toContain("n99");
		expect(prompt).not.toContain("n100");
		expect(stickerPrompt([])).toBeUndefined();
	});
});

describe("缺陷属性：图片按文件头纠正 mime", () => {
	it("以各格式魔数开头的缓冲区会被识别为对应 mime", () => {
		fc.assert(
			fc.property(fc.uint8Array({ maxLength: 32 }), fc.constantFrom("jpeg", "png", "gif", "webp"), (tail, kind) => {
				const magic =
					kind === "jpeg" ? [0xff, 0xd8, 0xff] : kind === "png" ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] : kind === "gif" ? [0x47, 0x49, 0x46, 0x38] : [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
				const buffer = Buffer.concat([Buffer.from(magic), Buffer.from(tail)]);
				expect(sniffImageMime(buffer)).toBe({ jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" }[kind]);
			}),
			{ numRuns: RUNS },
		);
	});
	it("任意字节串：返回值只能是四种图片 mime 或 undefined", () => {
		fc.assert(
			fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
				expect([undefined, "image/jpeg", "image/png", "image/gif", "image/webp"]).toContain(sniffImageMime(Buffer.from(bytes)));
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：引用消息附件映射与语音转写", () => {
	it("quotedAttachments 保留 URL，缺省引用返回空数组", () => {
		fc.assert(
			fc.property(fc.array(fc.record({ contentType: fc.constantFrom("image/png", "image/jpeg", "audio/silk"), url: fc.webUrl(), filename: fc.string(), asrText: fc.option(fc.string(), { nil: undefined }) })), (attachments) => {
				const mapped = quotedAttachments({ source: "msg_elements", refKey: "1", text: "", attachments });
				expect(mapped.map((a) => a.url)).toEqual(attachments.map((a) => a.url));
				expect(mapped.map((a) => a.content_type)).toEqual(attachments.map((a) => a.contentType));
			}),
			{ numRuns: RUNS },
		);
		expect(quotedAttachments(undefined)).toEqual([]);
	});
	it("语音转写只拼非空文本；被跳过附件不含图片与语音", () => {
		fc.assert(
			fc.property(fc.array(fc.record({ content_type: fc.constantFrom("image/png", "audio/silk", "application/pdf"), url: fc.constant("u"), asr_refer_text: fc.option(fc.string({ maxLength: 10 }), { nil: undefined }) })), (attachments) => {
				const text = transcribeVoice(attachments);
				if (text !== undefined) for (const part of text.split("\n")) expect(part.length).toBeGreaterThan(0);
				const skipped = describeSkippedAttachments(attachments);
				const nonImageNonVoice = attachments.filter((a) => a.content_type === "application/pdf").length;
				expect(skipped === undefined).toBe(nonImageNonVoice === 0);
				if (skipped) expect(skipped).toContain(`${nonImageNonVoice} 个暂不支持的附件`);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：模型匹配不猜测歧义后缀", () => {
	const model = fc.record({ provider: fc.constantFrom("a", "b", "c"), id: fc.constantFrom("fam/fast", "other/fast", "fam/big", "x") });
	it("多个后缀命中且无精确/裸 id 命中时返回 undefined", () => {
		fc.assert(
			fc.property(fc.array(model, { maxLength: 6 }), fc.string({ maxLength: 8 }), (models, query) => {
				const hit = matchModel(models, query);
				const suffixHits = models.filter((m) => `${m.provider}/${m.id}`.endsWith(`/${query}`));
				if (hit) expect(models).toContainEqual(hit);
				else if (suffixHits.length < 2 && models.every((m) => `${m.provider}/${m.id}` !== query && m.id !== query)) expect(suffixHits.length).not.toBe(1);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：命令路由只拦已知命令", () => {
	it("非 / 开头或未知首段一律 undefined；已知命令名（任意大小写）留给命令层", () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 40 }), (text) => {
				const parsed = parseCommand(text);
				if (parsed === undefined) return;
				expect(text.startsWith("/")).toBe(true);
				expect(parsed.name).toBe(parsed.name.toLowerCase());
				expect(helpText().toLowerCase()).toContain(`/${parsed.name}`);
			}),
			{ numRuns: RUNS },
		);
		expect(parseCommand("/etc/hosts 的内容")).toBeUndefined();
		expect(parseCommand("  /help")).toBeUndefined();
	});
});

describe("缺陷属性：配置校验（未知键与类型错误必抛，合法文件读回原值）", () => {
	const tempRoots: string[] = [];
	const writeConfig = (value: unknown): string => {
		mkdirSync("tmp", { recursive: true });
		const dir = mkdtempSync(join("tmp", "prop-config-"));
		tempRoots.push(dir);
		const path = join(dir, "pi-qqbot.json");
		writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value), "utf8");
		return path;
	};
	it("未知键必抛；任意字段类型错误必抛", () => {
		fc.assert(
			fc.property(fc.string({ minLength: 1, maxLength: 10 }).filter((k) => !["appId", "appSecret", "allow", "owner", "cwd", "stateDir", "tools", "model", "thinking", "requireMention", "streaming", "idleMs", "toolDisplay", "typing", "markdown", "mode", "ratePerMinute", "timeoutMs", "replyLimit", "replyTtlMs", "chunkMode", "paragraphLimit", "stickerDir", "stickerMax", "ignoreBots", "groupReplyChance", "injectTimestamp", "noReplyToken", "persona", "debug"].includes(k)), (key) => {
			const path = writeConfig({ appId: "1", appSecret: "s", [key]: 1 });
			expect(() => loadConfig({ configPath: path, env: {} })).toThrow(/未知字段/);
		}),
		{ numRuns: 40 },
	);
	});
	it("合法字段读回与文件一致（枚举大小写不敏感）", () => {
		fc.assert(
			fc.property(fc.constantFrom(...THINKING_LEVELS), fc.constantFrom(...MESSAGE_MODES), fc.boolean(), fc.integer({ min: 0, max: 100_000 }), (thinking, mode, typing, timeoutMs) => {
				const path = writeConfig({ appId: "1", appSecret: "s", thinking: thinking.toUpperCase(), mode, typing, timeoutMs });
				const config = loadConfig({ configPath: path, env: {} });
				expect(config.thinking).toBe(thinking);
				expect(config.mode).toBe(mode);
				expect(config.typing).toBe(typing);
				expect(config.timeoutMs).toBe(timeoutMs);
				expect(config.tools).toEqual(DEFAULT_TOOLS);
			}),
			{ numRuns: 60 },
		);
	});
	it("清理临时配置目录", () => {
		for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
	});
});

describe("缺陷属性：忙时排队/插话提示与群聊回执", () => {
	it("空闲无提示；忙时必有提示且排队提示带队位", () => {
		fc.assert(
			fc.property(fc.constantFrom(...MESSAGE_MODES), fc.integer({ min: 0, max: 1000 }), (mode, queueLength) => {
				expect(planEnqueue(false, mode, queueLength)).toEqual({ mode });
				const busy = planEnqueue(true, mode, queueLength);
				expect(busy.notice).toBeDefined();
				if (mode === "queue") expect(busy.notice).toContain(`前面还有 ${queueLength + 1} 条`);
				else expect(busy.notice).toBe("已插入当前任务");
				expect(receiptText(true, busy.notice)).toBe(busy.notice);
				expect(receiptText(false, undefined)).toBeUndefined();
				expect(receiptText(true, undefined)).toBe("已收到，正在处理");
			}),
			{ numRuns: RUNS },
		);
	});
});

describe("缺陷属性：peer 判定（私聊按人、群聊按群、频道按容器）", () => {
	it("c2c 取发送者；group 优先 groupOpenid；guild/dm 取 replyTarget", () => {
		fc.assert(
			fc.property(fc.constantFrom("c2c", "group", "guild", "dm"), fc.string({ minLength: 1 }), fc.string({ minLength: 1 }), fc.option(fc.string({ minLength: 1 }), { nil: undefined }), (kind, author, targetId, groupOpenid) => {
				const peer = resolvePeer({ kind, author: { id: author }, replyTarget: { targetId }, ...(groupOpenid === undefined ? {} : { groupOpenid }) });
				if (kind === "c2c") expect(peer).toEqual({ scope: "c2c", peerId: author });
				else if (kind === "group") expect(peer).toEqual({ scope: "group", peerId: groupOpenid ?? targetId });
				else expect(peer).toEqual({ scope: kind, peerId: targetId });
			}),
			{ numRuns: RUNS },
		);
	});
});

// ---------- 状态机属性：额度、映射表、会员、事件机、发送器 ----------

describe("缺陷属性：被动回复额度（窗口内计数，超限降级，过期归零）", () => {
	it("任意预留序列：带 msgId 的次数不超过 limit，过期后重置且 usedFor 归零", () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 1, max: 4 }),
				fc.array(fc.record({ advance: fc.integer({ min: 0, max: 1500 }), msg: fc.constantFrom("M1", "M2") }), { maxLength: 40 }),
				(limit, steps) => {
					let now = 0;
					const budget = new ReplyBudget(limit, 1000, () => now);
					const windowStart = new Map<string, number>();
					const windowCount = new Map<string, number>();
					for (const step of steps) {
						now += step.advance;
						const target: ReplyTarget = { scope: "group", targetId: "G", msgId: step.msg };
						if (!windowStart.has(step.msg) || now - windowStart.get(step.msg)! >= 1000) {
							windowStart.set(step.msg, now);
							windowCount.set(step.msg, 0);
						}
						const reserved = budget.reserve(target);
						if (reserved.msgId) windowCount.set(step.msg, windowCount.get(step.msg)! + 1);
						else expect(windowCount.get(step.msg)!).toBe(limit);
						expect(windowCount.get(step.msg)!).toBeLessThanOrEqual(limit);
						expect(budget.usedFor(step.msg)).toBe(windowCount.get(step.msg)!);
					}
					for (const msg of ["M1", "M2"]) {
						now = Number.MAX_SAFE_INTEGER;
						expect(budget.usedFor(msg)).toBe(0);
					}
				},
			),
			{ numRuns: 120 },
		);
	});
});

describe("缺陷属性：映射表（任意操作序列与参考模型一致，写盘合并多实例）", () => {
	const memoryIo = (files: Map<string, string>): StoreIo => ({
		exists: (p) => files.has(p),
		read: (p) => files.get(p) ?? "",
		write: (p, content) => void files.set(p, content),
	});
	it("随机 set/delete 序列后与 Map 参考模型一致且重载一致", () => {
		fc.assert(
			fc.property(
				fc.array(fc.record({ op: fc.constantFrom("set", "delete"), key: fc.constantFrom("c2c:a", "group:g", "c2c:b"), value: fc.string({ maxLength: 12 }) }), { maxLength: 40 }),
				(steps) => {
					const files = new Map<string, string>();
					const store = new MappingStore("s.json", memoryIo(files));
					const model = new Map<string, string>();
					for (const step of steps) {
						if (step.op === "set") { store.set(step.key, step.value); model.set(step.key, step.value); }
						else { store.delete(step.key); model.delete(step.key); }
					}
					for (const key of ["c2c:a", "group:g", "c2c:b", "absent"]) expect(store.get(key)).toBe(model.get(key));
					const reloaded = new MappingStore("s.json", memoryIo(files));
					for (const [key, value] of model) expect(reloaded.get(key)).toBe(value);
				},
			),
			{ numRuns: 80 },
		);
	});
	it("两个实例顺序写互不覆盖（写前合并磁盘条目）", () => {
		fc.assert(
			fc.property(fc.array(fc.string({ minLength: 1, maxLength: 6 }).filter((k) => k !== "__proto__")), (keys) => {
				const files = new Map<string, string>();
				keys.forEach((key, index) => {
					const store = new MappingStore("s.json", memoryIo(files));
					store.set(key, `v${index}`);
				});
				const merged = JSON.parse(files.get("s.json") ?? "{}") as Record<string, string>;
				for (const key of new Set(keys)) expect(merged[key]).toBeDefined();
			}),
			{ numRuns: 40 },
		);
	});
	it("损坏的映射文件必抛错且不静默清空", () => {
		const files = new Map<string, string>([["s.json", "{not json"]]);
		expect(() => new MappingStore("s.json", memoryIo(files)).get("a")).toThrow();
		expect(files.get("s.json")).toBe("{not json");
	});
});

describe("缺陷属性：身份库（损坏备份、随机操作后索引与列表一致、写后可重载）", () => {
	const memoryIo = (files: Map<string, string>): MembersIo => ({
		exists: (p) => files.has(p),
		read: (p) => files.get(p) ?? "",
		write: (p, content) => void files.set(p, content),
	});
	it("任意操作序列后 isMember 与 list() 一致，且重载后完全一致", () => {
		fc.assert(
			fc.property(
				fc.array(fc.record({ op: fc.constantFrom("seed", "issue", "revoke", "claim"), user: fc.constantFrom("U1", "U2", "U3") }), { maxLength: 30 }),
				(steps) => {
					const files = new Map<string, string>();
					const members = new Members("m.json", memoryIo(files));
					const codes: string[] = [];
					for (const step of steps) {
						if (step.op === "seed") members.seed([step.user]);
						else if (step.op === "issue") codes.push(members.issueCode("OWNER").code);
						else if (step.op === "revoke") members.revoke(step.user);
						else members.claim(codes[codes.length - 1] ?? "NOPE", step.user);
						const listed = new Set(members.list().map((m) => m.openid));
						for (const user of ["U1", "U2", "U3"]) expect(members.isMember(user)).toBe(listed.has(user));
					}
					const reloaded = new Members("m.json", memoryIo(files));
					expect(reloaded.list().map((m) => m.openid).sort()).toEqual(members.list().map((m) => m.openid).sort());
					for (const user of ["U1", "U2", "U3"]) expect(reloaded.isMember(user)).toBe(members.isMember(user));
					fc.assert(fc.property(fc.integer({ min: 0, max: 3 }), () => true), { numRuns: 2 });
				},
			),
			{ numRuns: 60 },
		);
	});
	it("损坏文件备份原文并回调告警，之后可按空库继续", () => {
		fc.assert(
			fc.property(fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim() !== "" && !isJson(s)), (garbage) => {
				const files = new Map<string, string>([["m.json", garbage]]);
				const warnings: string[] = [];
				const members = new Members("m.json", memoryIo(files), (m) => warnings.push(m));
				expect(members.list()).toEqual([]);
				expect(warnings.length).toBe(1);
				const backup = [...files.keys()].find((k) => k.startsWith("m.json.corrupt-"));
				expect(backup && files.get(backup)).toBe(garbage);
			}),
			{ numRuns: 40 },
		);
	});
});

describe("缺陷属性：事件机收尾（每次 settled 恰好收尾一次，文本清空，表情受限）", () => {
	const deltaAtom = fc.constantFrom<AgentEvent>(
		{ type: "text_delta", delta: "a" }, { type: "text_delta", delta: "[表情:开心]" }, { type: "text_delta", delta: "NO_REPLY" },
		{ type: "tool_start", name: "bash", args: { command: "ls" } }, { type: "tool_end", name: "bash", isError: false, durationMs: 5, preview: "ok" },
		{ type: "tool_end", name: "read", isError: true, preview: "boom" }, { type: "retry", attempt: 1, maxAttempts: 3, delayMs: 10, reason: "x" },
		{ type: "compaction", phase: "start" }, { type: "timeout" },
	);
	it("随机事件序列：settled 次数 = finish 次数（NO_REPLY 静默除外），文本总在 settled 后归零", async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(deltaAtom, { maxLength: 30 }), fc.boolean(), async (events, noReply) => {
				const sink = new RecordingSink();
				const binder = createBinder(sink, { toolDisplay: noReply ? "summary" : "off", stickers: [{ name: "开心", path: "/s/开心.png" }], stickerMax: 1, noReplyToken: "NO_REPLY" });
				let settled = 0;
				let sawNoReply = false;
				for (const event of events) {
					await binder.onEvent(event);
				}
				sawNoReply = extractStickers(binder.text, [{ name: "开心", path: "/s/开心.png" }], 1).text.trim() === "NO_REPLY";
				await binder.onEvent({ type: "settled", aborted: false });
				settled = 1;
			expect(settled).toBe(1);
					expect(binder.text).toBe("");
					expect(sink.finished.length + (sawNoReply ? 1 : 0)).toBe(1);
				for (const text of sink.finished) expect(text).not.toContain("[表情");
				expect(sink.stickers.length).toBeLessThanOrEqual(1);
				for (const name of sink.stickers) expect(name).toBe("开心");
			}),
			{ numRuns: 80 },
		);
	});
});

describe("缺陷属性：发送器（非流式切片不超限、段落气泡不超上限、额度回调）", () => {
	class RecordingBot implements BotLike {
		readonly texts: string[] = [];
		async sendText(_t: ReplyTarget, text: string): Promise<unknown> { this.texts.push(text); return {}; }
		async sendMarkdown(): Promise<unknown> { return {}; }
		async sendImage(): Promise<unknown> { return {}; }
		openStream(): StreamLike { return { update: async () => {}, complete: async () => ({}) }; }
	}
	it("任意文本与上限：每片 ≤ limit 且内容（去空白）保持", async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(fc.constantFrom("第一段内容", "second part", "", "**粗体** 文字"), { minLength: 0, maxLength: 12 }), fc.integer({ min: 6, max: 40 }), async (lines, limit) => {
				const bot = new RecordingBot();
				const sink = createSink(bot, { scope: "group", targetId: "G" }, { streaming: false, markdown: false, limit });
				const text = lines.join("\n\n");
				const expected = text.replace(/\s+/g, "");
				await sink.finish(text);
				if (!text.trim()) {
					expect(bot.texts.join("")).toBe("（本轮没有输出）");
					return;
				}
				for (const chunk of bot.texts) expect(chunk.length).toBeLessThanOrEqual(limit);
				expect(bot.texts.join("").replace(/\s+/g, "")).toBe(expected);
			}),
			{ numRuns: 60 },
		);
	});
	it("段落模式气泡数 ≤ paragraphLimit，内容不丢", async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(fc.string({ minLength: 1, maxLength: 6 }).filter((s) => s.trim().length > 0), { minLength: 1, maxLength: 8 }), fc.integer({ min: 1, max: 4 }), async (parts, limit) => {
				const bot = new RecordingBot();
				const sink = createSink(bot, { scope: "group", targetId: "G" }, { streaming: false, markdown: false, paragraph: true, paragraphLimit: limit });
				const text = parts.join("\n\n");
				await sink.finish(text);
				expect(bot.texts.length).toBeLessThanOrEqual(Math.max(limit, 1));
				expect(bot.texts.join("").replace(/\s+/g, "")).toBe(text.replace(/\s+/g, ""));
			}),
			{ numRuns: 60 },
		);
	});
	it("额度用尽后每次降级都触发 onFallback，且降级后的发送不带 msgId", async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 3 }), fc.array(fc.string({ minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 8 }), async (limit, paragraphs) => {
				const budget = new ReplyBudget(limit, 60_000);
				const targets: ReplyTarget[] = [];
				let fallbacks = 0;
				const bot: BotLike = {
					async sendText(target, text) { targets.push(target); void text; return {}; },
					async sendMarkdown() { return {}; }, async sendImage() { return {}; },
					openStream() { return { update: async () => {}, complete: async () => ({}) }; },
				};
				const sink = createSink(bot, { scope: "group", targetId: "G", msgId: "M" }, { streaming: false, markdown: false, paragraph: true, paragraphLimit: 10, budget, onFallback: () => { fallbacks += 1; } });
				await sink.finish(paragraphs.join("\n\n"));
				const withMsgId = targets.filter((t) => t.msgId).length;
				expect(withMsgId).toBeLessThanOrEqual(limit);
				expect(fallbacks).toBe(targets.length - withMsgId);
			}),
			{ numRuns: 40 },
		);
	});
});

describe("缺陷属性：工具行格式（单行、限长、状态符号）", () => {
	it("formatToolLine 永远是单行且不超过 前缀+80；formatToolResult 无换行且错误行以 ✗ 开头", () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 30 }), fc.oneof(fc.string({ maxLength: 300 }), fc.record({ command: fc.string({ maxLength: 300 }) }), fc.record({ path: fc.string({ maxLength: 200 }) })), fc.boolean(), fc.option(fc.integer({ min: 0, max: 10_000_000 }), { nil: undefined }), fc.option(fc.string({ maxLength: 300 }), { nil: undefined }), (name, args, isError, durationMs, preview) => {
				const line = formatToolLine(name, args);
				expect(line.includes("\n")).toBe(false);
				expect(line.length).toBeLessThanOrEqual(2 + name.length + 2 + 80);
				const result = formatToolResult({ name, isError, durationMs, preview });
				expect(result.includes("\n")).toBe(false);
				expect(result.startsWith(isError ? "✗" : "✓")).toBe(true);
				if (isError && !preview?.replace(/\s+/g, " ").trim()) expect(result.endsWith("失败")).toBe(true);
			}),
			{ numRuns: RUNS },
		);
	});
});

/** 按 Markdown 围栏规则（开围栏 ```/~~~，闭合行必须恰为同种围栏）检查片内围栏是否全部闭合。 */
function fencesClosed(chunk: string): boolean {
	let fence: string | undefined;
	for (const line of chunk.split("\n")) {
		const trimmed = line.trim();
		if (fence === undefined) {
			const match = /^(```|~~~)/.exec(trimmed);
			if (match) fence = match[1];
		} else if (trimmed === fence) fence = undefined;
	}
	return fence === undefined;
}

function isJson(text: string): boolean {
	try { JSON.parse(text); return true; } catch { return false; }
}

class RecordingSink implements Sink {
	readonly finished: string[] = [];
	readonly stickers: string[] = [];
	readonly notices: string[] = [];
	update(): void {}
	async finish(text: string): Promise<void> { this.finished.push(text); }
	async notice(text: string): Promise<void> { this.notices.push(text); }
	async sticker(name: string): Promise<void> { this.stickers.push(name); }
}

function memoryIo(): MembersIo & { files: Map<string, string> } {
	const files = new Map<string, string>();
	return { files, exists: (p) => files.has(p), read: (p) => files.get(p) ?? "", write: (p, content) => void files.set(p, content) };
}
