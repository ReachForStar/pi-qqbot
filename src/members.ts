import { randomInt } from "node:crypto";
import { diskIo, type StoreIo } from "./store.ts";
export type MemberSource = "seed" | "pair";
export interface Member { openid: string; addedAt: string; source: MemberSource;
	revokedAt?: string; // 被移除的时间；移除前签发的配对码不能把人加回来
	revokedSeq?: number; // 撤销序号，用于判断配对码是否早于撤销（同一毫秒内也能区分）
}
export interface PairCode { code: string; issuedAt: number; expiresAt: number; issuedBy: string; seq: number }
export const DEFAULT_CODE_TTL_MS = 10 * 60 * 1000; // 默认配对码有效期
export type ClaimResult = { kind: "joined" } | { kind: "already" } | { kind: "invalid" } | { kind: "rotated"; revokedAt: string };
export type MembersIo = StoreIo; // 文件读写的最小集合；测试可替换
interface StoreShape { members: Member[]; codes: PairCode[]; nextSeq: number } // nextSeq：签发与撤销共用的单调序号
// 身份库：取代「改配置再重启」的白名单管理，落一个 JSON 文件（原子写）。 初始白名单只作种子导入，之后以本文件为准。有效成员集合 `active` 是查询索引， 与 data.members 在同一处写入点同步维护，所以 isMember 为 O(1)。
export class Members { private data: StoreShape;
	private active = new Set<string>();
	constructor(readonly path: string, private readonly io: MembersIo = diskIo, private readonly onCorrupt: (message: string) => void = () => {}) {
		this.data = this.load();
		this.active = new Set(this.list().map((member) => member.openid));
	}
	seed(openids: Iterable<string>): void { let changed = false;
		const known = new Set(this.data.members.map((member) => member.openid));
		for (const openid of openids) { if (known.has(openid)) continue;
			known.add(openid);
			this.data.members.push({ openid, addedAt: new Date().toISOString(), source: "seed" });
			this.active.add(openid);
			changed = true;
		}
		if (changed) this.save();
	}
	list(): Member[] { return this.data.members.filter((member) => member.revokedAt === undefined); }
	isMember(openid: string): boolean { return this.active.has(openid); }
	revoke(openid: string): boolean { const member = this.data.members.find((entry) => entry.openid === openid && entry.revokedAt === undefined);
		if (!member) return false;
		member.revokedAt = new Date().toISOString();
		member.revokedSeq = this.data.nextSeq++;
		this.active.delete(openid);
		this.save();
		return true;
	}
	issueCode(issuedBy: string, ttlMs: number = DEFAULT_CODE_TTL_MS): PairCode { const now = Date.now();
		this.data.codes = this.data.codes.filter((code) => code.expiresAt > now);
		const code: PairCode = { code: randomCode(), issuedAt: now, expiresAt: now + ttlMs, issuedBy, seq: this.data.nextSeq++ };
		this.data.codes.push(code);
		this.save();
		return code;
	}
	claim(code: string, openid: string): ClaimResult { const now = Date.now();
		const match = this.data.codes.find((entry) => entry.code === code.trim().toUpperCase() && entry.expiresAt > now);
		if (!match) return { kind: "invalid" };
		const existing = this.data.members.find((member) => member.openid === openid);
		if (existing && existing.revokedAt === undefined) return { kind: "already" };
		if (existing?.revokedAt !== undefined) {
			// 旧码不能把人加回来：撤销之后必须由管理员签发新码
			if (existing.revokedSeq !== undefined && match.seq < existing.revokedSeq) return { kind: "rotated", revokedAt: existing.revokedAt };
			existing.revokedAt = undefined;
			existing.revokedSeq = undefined;
			existing.addedAt = new Date(now).toISOString();
			existing.source = "pair";
		} else this.data.members.push({ openid, addedAt: new Date(now).toISOString(), source: "pair" });
		this.active.add(openid);
		this.save();
		return { kind: "joined" };
	}
	private load(): StoreShape { const empty: StoreShape = { members: [], codes: [], nextSeq: 1 };
		if (!this.io.exists(this.path)) return empty;
		const raw = this.io.read(this.path);
		if (raw.trim() === "") return empty;
		try { const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null) throw new Error("内容不是对象");
			const record = parsed as { members?: unknown; codes?: unknown; nextSeq?: unknown };
			const members = Array.isArray(record.members) ? record.members.map(readMember) : [];
			const codes = Array.isArray(record.codes) ? record.codes.map(readCode) : [];
			const highest = Math.max(0, ...members.map((m) => m.revokedSeq ?? 0), ...codes.map((c) => c.seq));  // 老文件没有序号时按现有记录推一个起点，保证序号继续单调
			return { members, codes, nextSeq: typeof record.nextSeq === "number" && record.nextSeq > highest ? record.nextSeq : highest + 1 };
		} catch (error) {
			const backup = `${this.path}.corrupt-${Date.now()}`;  // 身份库损坏不该让机器人起不来：备份原文件后按空库启动，管理员可手工恢复
			this.io.write(backup, raw);
			this.onCorrupt(`身份库无法解析（${error instanceof Error ? error.message : String(error)}），原文件已备份到 ${backup}，本次按空库启动`);
			return empty;
		}
	}
	private save(): void { this.io.write(this.path, JSON.stringify(this.data, null, "\t")); }
}
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomCode(): string { let code = "";
	for (let index = 0; index < 8; index += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
	return code;
}
function readMember(value: unknown): Member { const record = expectObject(value, "身份库成员不是对象");
	if (typeof record.openid !== "string" || typeof record.addedAt !== "string") throw new Error("身份库成员缺少字段");
	if (record.source !== "seed" && record.source !== "pair") throw new Error("身份库成员来源非法");
	return { openid: record.openid, addedAt: record.addedAt, source: record.source,
		...(typeof record.revokedAt === "string" ? { revokedAt: record.revokedAt } : {}),
		...(typeof record.revokedSeq === "number" ? { revokedSeq: record.revokedSeq } : {}), };
}
function readCode(value: unknown): PairCode { const { code, issuedAt, expiresAt, issuedBy, seq } = expectObject(value, "身份库配对码不是对象");
	if (typeof code !== "string" || typeof issuedAt !== "number" || typeof expiresAt !== "number" || typeof issuedBy !== "string") throw new Error("身份库配对码缺少字段");
	return { code, issuedAt, expiresAt, issuedBy, seq: typeof seq === "number" ? seq : 0 };
}
function expectObject(value: unknown, message: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null) throw new Error(message);
	return value as Record<string, unknown>;
}
