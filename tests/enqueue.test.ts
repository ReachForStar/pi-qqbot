import { describe, expect, it } from "vitest";
import { planEnqueue, receiptText } from "../src/enqueue.ts";

describe("planEnqueue", () => {
	it("空闲时不提示，按配置方式入队", () => {
		expect(planEnqueue(false, "queue", 0)).toEqual({ mode: "queue" });
		expect(planEnqueue(false, "steer", 0)).toEqual({ mode: "steer" });
	});

	it("忙时排队给出队位", () => {
		expect(planEnqueue(true, "queue", 2)).toEqual({ mode: "queue", notice: "已排队（前面还有 3 条）" });
	});

	it("忙时插话提示已插入", () => {
		expect(planEnqueue(true, "steer", 1)).toEqual({ mode: "steer", notice: "已插入当前任务" });
	});
});

describe("receiptText", () => {
	it("忙时沿用排队/插话提示", () => {
		expect(receiptText(true, "已排队（前面还有 2 条）")).toBe("已排队（前面还有 2 条）");
		expect(receiptText(false, "已插入当前任务")).toBe("已插入当前任务");
	});

	it("空闲时群聊给确认，私聊不给", () => {
		expect(receiptText(true, undefined)).toBe("已收到，正在处理");
		expect(receiptText(false, undefined)).toBeUndefined();
	});
});
