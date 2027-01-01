import type { MessageMode } from "./config.ts";
export interface EnqueuePlan { mode: MessageMode; notice?: string } // notice：需要回复给用户的提示，空闲时无需提示
export function planEnqueue(isRunning: boolean, mode: MessageMode, queueLength: number): EnqueuePlan { if (!isRunning) return { mode };
	return { mode, notice: mode === "steer" ? "已插入当前任务" : `已排队（前面还有 ${queueLength + 1} 条）` };
}
export function receiptText(isGroup: boolean, planNotice: string | undefined): string | undefined {
	return planNotice ?? (isGroup ? "已收到，正在处理" : undefined);
}
