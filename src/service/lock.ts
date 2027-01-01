import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createExclusive, isRecordedProcessAlive, parsePidRecord, type PidRecord } from "./pid.ts";
export class ProcessLock {  // 单实例锁：一个状态目录只允许一个进程持有。 残留锁只有在能确认持有者已不存在时才回收；锁文件损坏时明确报错，不自动删除看不懂的东西。
	private held = false;
	constructor(readonly path: string) {}
	acquire(record: PidRecord): void { if (!createExclusive(this.path)) { const holder = this.readHolder();
			if (holder && isRecordedProcessAlive(holder)) throw new Error(`已有实例在运行（PID ${holder.pid}），先停止它再启动`);
		}
		writeFileSync(this.path, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });  // 新建成功或回收残留锁：写入本次持有者
		this.held = true;
	}
	release(): void { if (!this.held) return;
		if (existsSync(this.path)) unlinkSync(this.path);
		this.held = false;
	}
	readHolder(): PidRecord | undefined { return existsSync(this.path) ? parsePidRecord(readFileSync(this.path, "utf8"), this.path, "锁文件") : undefined;
	}
}
