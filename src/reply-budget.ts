import type { ReplyTarget } from "@tencent-connect/qqbot-nodejs";
export class ReplyBudget {  // QQ 的被动回复额度：同一条触发消息有时间窗口与次数上限，超了平台会拒绝。 按触发消息的 msg_id 计；用完或过期后返回去掉 msgId 的目标，由调用方改走主动发送。
	private readonly used = new Map<string, { count: number; since: number }>();
	constructor(private readonly limit: number, private readonly ttlMs: number, private readonly now: () => number = Date.now) {}
	reserve(target: ReplyTarget): ReplyTarget { if (!target.msgId || this.limit <= 0) return target;
		const now = this.now();
		const entry = this.used.get(target.msgId);
		if (!entry || now - entry.since >= this.ttlMs) { this.used.set(target.msgId, { count: 1, since: now });
			if (this.used.size >= 64) for (const [msgId, item] of this.used) if (now - item.since >= this.ttlMs) this.used.delete(msgId);
			return target;
		}
		if (entry.count >= this.limit) { const { msgId: _dropped, ...rest } = target; return rest; }
		entry.count += 1;
		return target;
	}
	usedFor(msgId: string): number { const entry = this.used.get(msgId);
		return !entry || this.now() - entry.since >= this.ttlMs ? 0 : entry.count;
	}
}
