import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { MappingStore } from "./store.ts";
import type { AgentBackend } from "./types.ts";
export interface SessionRouterOptions { create(key: string, sessionFile: string | undefined): Promise<AgentBackend>;
	store: MappingStore;
	idleMs: number;
	now?: () => number;
	sessionDir?: string; // 会话目录与工作目录，用于列出历史会话（/sessions）
	cwd?: string;
}
export interface SessionSummary { id: string; path: string; firstMessage: string; modified: Date; messageCount: number }
interface Entry { backend: AgentBackend; lastUsed: number }
// peer → agent 会话的路由与生命周期。两层状态：内存里的运行中会话、磁盘上的映射；回收只释放内存。 同一 peer 同一时刻只有一个进行中的操作：`pending` 里排着创建、重置或切换， 期间到达的 acquire 共享它的结果（不会拿到随后被 dispose 的旧后端）。
export class SessionRouter { private readonly entries = new Map<string, Entry>();
	private readonly pending = new Map<string, Promise<AgentBackend>>();
	private readonly now: () => number;
	constructor(private readonly options: SessionRouterOptions) { this.now = options.now ?? Date.now; }
	async acquire(key: string): Promise<AgentBackend> { const entry = this.entries.get(key);
		if (entry) { entry.lastUsed = this.now(); return entry.backend; }
		return this.pending.get(key) ?? this.enqueue(key, () => this.open(key));
	}
	reset(key: string): Promise<AgentBackend> { return this.enqueue(key, () => { this.options.store.delete(key); return this.open(key); });
	}
	switchTo(key: string, sessionPath: string): Promise<AgentBackend> {
		return this.enqueue(key, () => { this.options.store.set(key, sessionPath); return this.open(key); });
	}
	async listSessions(limit = 5): Promise<SessionSummary[]> { const { sessionDir, cwd } = this.options;
		if (!sessionDir || !cwd) return [];
		const sessions = await SessionManager.list(cwd, sessionDir);
		return sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, limit).map((s) => ({
			id: s.id, path: s.path, firstMessage: s.firstMessage, modified: s.modified, messageCount: s.messageCount, }));
	}
	sweep(): string[] { const evicted: string[] = [];
		for (const [key, entry] of this.entries) { if (entry.backend.isRunning || this.now() - entry.lastUsed < this.options.idleMs) continue;
			this.disposeEntry(key);
			evicted.push(key);
		}
		return evicted;
	}
	shutdown(): void { for (const key of [...this.entries.keys()]) this.disposeEntry(key); }
	private enqueue(key: string, run: () => Promise<AgentBackend>): Promise<AgentBackend> { const previous = this.pending.get(key);
		this.disposeEntry(key);
		const task = (async () => { if (previous) await previous.catch(() => undefined);
			this.disposeEntry(key); // 在途创建落地时可能又写入了 entries，再摘一次
			return run();
		})().finally(() => { if (this.pending.get(key) === task) this.pending.delete(key); });
		this.pending.set(key, task);
		return task;
	}
	private async open(key: string): Promise<AgentBackend> { const backend = await this.options.create(key, this.options.store.get(key));
		if (backend.sessionFile) this.options.store.set(key, backend.sessionFile);
		this.entries.set(key, { backend, lastUsed: this.now() });
		return backend;
	}
	private disposeEntry(key: string): void { const entry = this.entries.get(key);
		if (!entry) return;
		entry.backend.dispose();
		this.entries.delete(key);
	}
}
