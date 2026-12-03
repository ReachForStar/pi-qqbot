---
title: QQ 入站验证（图片入站、群聊门控、被动回复窗口）
type: spec
tags: [QQ, 入站, 图片, 群聊, 验证]
created: 2026-12-03
updated: 2026-12-03
status: active
---

# QQ 入站验证（图片入站、群聊门控、被动回复窗口）

## 问题陈述

真机群聊测试中，用户连续发送三条消息（含图片），本地会话记录里三条都是纯 `text`，没有 `image` content；工作区仍为空。链路代码各环节都在（`src/media.ts` 下载、`src/agent.ts` 传 image content、SDK 透传 `attachments`），但现有日志无法区分两个断点：

1. 平台事件里 `attachments` 为空数组；
2. `attachments` 有图片但下载失败，被 `src/media.ts` 静默丢弃（`.catch(() => undefined)`、空内容 `continue`，均无日志）。

另外两项 D 类验证尚未做：群聊 @ 门控与群 openid 白名单、被动回复窗口超限后的降级行为。

## 验收标准

### V1 断点定位

- 成功：`debug` 日志打印每条入站消息的附件数量、`content_type` 与大小，并能打印「保留图片数/附件数」。
  - 边界：附件 0 个 → 平台未下发；附件 >0 但保留 0 → 下载或筛选失败。
- 失败：日志仍只有 SDK 常规输出，无法判断附件是否到达。

### V2 图片进入模型

- 成功：群聊发一张图片，模型回复描述出图片内容；会话记录出现 `image` content。
- 失败：回复只说收到文字，或会话记录仍只有 `text`。
- 结果（2026-12-03）：方案 2 验证通过。直发图片仍被门控丢弃；引用图片消息再 @ 后，日志 `quote-ref fallback` → 附件 1 → 保留 1/1，模型回复描述了图片内容。

### V3 群聊门控与白名单

- 成功：群内不 @ 机器人时不响应（`requireMention: true`）；@ 后响应；不在 `allow` 的群收到「本群的 openid」提示。
- 失败：不 @ 也响应，或已配置群被拒。

### V4 被动回复窗口

- 成功：同一条触发消息的回复超过 `replyLimit`/窗口后，日志或行为显示降级（改主动发送或提示），不出现发送失败无提示。
- 失败：超限后直接丢弃且无任何提示。

## 设计决策

- 采用 debug 日志路径（用户所列 B）：在 `src/gateway.ts` 打印附件摘要与保留数量，而不是只依赖 SDK logger，确保断点可区分。
- 先定位再修：本轮只加可观测性，不改变 `downloadImages` 的筛选与降级策略；确认断点后再决定是否补下载失败原因日志或用户提示。
- 不改真实配置与重启对外实例前先取得用户确认（会影响正在运行的会话）。

## 验证方式

- 代码：`npm run verify`；新增日志不改变非 debug 行为。
- 真机：修改 `pi-qqbot.json` 加 `"debug": true` → 重启实例 → 用户重发图片与群消息 → 读 `.pi-qqbot/bot.log` 与本地会话 `.jsonl`。
- 群聊门控：不 @ / @ 各发一条；新群不发 @ 观察未授权提示。
- 被动回复窗口：制造长回复触发多条发送，观察超限降级。

## 关联

- 任务清单：`task_todo/task-qq-inbound-verification.md`
- 代码：`src/gateway.ts`、`src/media.ts`、`src/agent.ts`
- 相关页面：[pi-qqbot（本项目实现现状）](../entities/pi-qqbot.md)、[仓库完善](./repo-polish-2026-12-03.md)
