import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
export interface StoreIo { exists(path: string): boolean; read(path: string): string; write(path: string, content: string): void }
export const diskIo: StoreIo = { exists: (path) => existsSync(path), read: (path) => readFileSync(path, "utf8"), write: (path, content) => {
		mkdirSync(dirname(path), { recursive: true });
		const temp = `${path}.${process.pid}.tmp`;
		writeFileSync(temp, content, { encoding: "utf8", mode: 0o600 });
		renameSync(temp, path);
	}, };
/**
 * peer → 会话文件的映射，落一个 JSON 文件。
 * 写入合并磁盘上已有条目（先读盘再写），多实例顺序写不会互相覆盖对方的映射。
 * 读取走内存缓存：同一状态目录只有一个写入者（ProcessLock 保证），缓存不会与磁盘分叉；
 * set/delete 都先读盘合并再更新缓存。损坏的文件解析失败时不入缓存，下次调用仍抛错。
 */
export class MappingStore { private cache: Record<string, string> | undefined;
	constructor(readonly path: string, private readonly io: StoreIo = diskIo) {}
	get(key: string): string | undefined { return this.load()[key]; }
	set(key: string, value: string): void { const entries = this.load();
		if (entries[key] === value) return;
		entries[key] = value;
		this.io.write(this.path, JSON.stringify(entries, null, "\t"));
	}
	delete(key: string): void { const entries = this.load();
		if (!(key in entries)) return;
		delete entries[key];
		this.io.write(this.path, JSON.stringify(entries, null, "\t"));
	}
	private load(): Record<string, string> { if (this.cache) return this.cache;
		const entries: Record<string, string> = {};
		const raw = this.io.exists(this.path) ? this.io.read(this.path) : "";
		if (raw.trim() !== "") { const parsed: unknown = JSON.parse(raw);
			if (typeof parsed !== "object" || parsed === null) throw new Error(`映射文件内容不是对象：${this.path}`);
			for (const [key, value] of Object.entries(parsed)) {
				if (typeof value !== "string") throw new Error(`映射文件条目不是字符串：${key}`);
				entries[key] = value;
			}
		}
		this.cache = entries;
		return entries;
	}
}
