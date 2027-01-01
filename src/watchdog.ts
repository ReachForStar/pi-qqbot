export interface Watchdog {  // 单轮超时看门狗：长任务卡在模型或工具上时，超时后中止本轮并给一句说明。 `timeoutMs <= 0` 表示不设超时；定时器 unref，不拖住进程退出。
	arm(onTimeout: () => void): void; // 开始计时；重复调用会重置计时
	disarm(): void;
	readonly armed: boolean;
}
export function createWatchdog(timeoutMs: number): Watchdog { let timer: NodeJS.Timeout | undefined;
	const disarm = (): void => { if (timer === undefined) return;
		clearTimeout(timer);
		timer = undefined;
	};
	return { arm(onTimeout) { if (timeoutMs <= 0) return;
			disarm();
			timer = setTimeout(() => { timer = undefined; onTimeout(); }, timeoutMs);
			timer.unref();
		}, disarm, get armed() { return timer !== undefined; }, };
}
