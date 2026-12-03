---
title: 群聊图片入站根因与引用取图解法
type: query
tags: [QQ, 图片, 群聊, 引用, mentionGate, quote-ref]
created: 2026-12-03
updated: 2026-12-03
status: active
---

# 群聊图片入站根因与引用取图解法

## 问题

群聊里直接发图片，机器人收不到图：本地会话记录只有纯 `text`，没有 `image` content，工作区也没有图片文件。

## 根因

QQ 群里「发图片」和「@机器人」是**两条独立消息**：

- 图片那条 `content` 为空、无 `mentions`，SDK 的 `mentionGate` 按 `no_mention` 直接丢弃，从未进入 `handleMessage`（`dist/middleware/mention-gate.js` 的门控只看 `GROUP_AT_MESSAGE_CREATE`、`mentions[].is_you`、正文含 `<@appId>` 三个信号）。
- 带 @ 的那条没有附件。

所以既不是平台不下发 `attachments`（原始事件里确实有），也不是下载失败（下载逻辑尚未执行）。

## 解法

采用 SDK 现成的 `quoteRef` 中间件（`bot.use(quoteRef())`）：

- 用户在 QQ 里**引用**那条图片消息，再 @ 机器人；引用消息的 `msg_elements[0]` 带附件。
- `quoteRef` 解析后写入 `ctx.state.quote`，`src/gateway.ts` 用 `isResolvedQuote` 守卫取出，`src/media.ts#quotedAttachments` 把 camelCase 的 `{contentType,url,filename,asrText}` 映射成项目的 `{content_type,url,filename,asr_refer_text}`，与当前消息附件合并后交给 `downloadImages`。
- 未采用「带附件就放行」的备选方案：那会让群成员发的任何图片/文件消息都触发一轮模型调用，扩大触发面。

可观测性：`src/gateway.ts` 在 `debug` 打开时打印「收到消息：scope=… 附件 N 个（类型/大小）」与「图片下载：保留 X/Y 个」，用来区分「附件 0 个」和「有附件但保留 0」。

## 验证（2026-12-03 真机）

日志序列（时间 UTC，已脱敏）：

```
GROUP_MESSAGE_CREATE attachments=[image/jpeg 3072x4096 6160622 字节]
[mention-gate] skip group message (no_mention)      ← 纯图片消息仍被丢弃
GROUP_MESSAGE_CREATE content=" <@…> 帮我看一下这个问题"
[quote-ref] fallback refKey=REFIDX_…                ← 从被引用消息取回附件
收到消息：scope=group 文本 45 字，附件 1 个（image/jpeg/?）
图片下载：保留 1/1 个
```

模型回复描述了图片内容（户外长椅上的虎斑猫），并用工具核对了链路与代码，确认图片进入输入。

## 涉及模块

- `src/gateway.ts`：挂载 `quoteRef`、传递 `ctx.state.quote`、合并附件、debug 日志
- `src/media.ts`：`quotedAttachments` 映射
- `tests/media.test.ts`：引用附件映射用例

## 复发预防

- QQ 群图片消息必须「引用 + @」才会进入模型；纯图片直发被门控丢弃是预期行为。
- 私聊图片消息带 `attachments`，不受此限。
- 排障时先开 `debug: true` 看「收到消息」与「图片下载」两行，可立即区分平台未下发与下载失败。

## 完善（2026-12-03）

- **群聊即时回执**：群聊 @ 后先回「已收到，正在处理」；忙时用「已排队/已插入」提示；私聊不发（已有「正在输入」）。实现：`src/enqueue.ts#receiptText`。
- **直发附件提示**：群聊直发图片/文件（无 @）被 `mentionGate` 丢弃时，回「请引用该消息再 @ 我」。实现：`src/gateway.ts` 的 `mentionGate.onSkip`。
- **下载失败可观测**：`downloadImages` 新增 `onSkip` 回调，报告「超过声明大小上限 / 下载失败 / 内容为空 / 实际超限」；gateway 在 debug 时写日志，并向发送者回失败原因与重试方式。
- **被动回复额度降级可观测**：`TextSink` 在额度用尽、改主动发送时回调 `onFallback`，gateway 记日志「被动回复额度用尽，改主动发送」；`skipped`/下载失败提示也改为消耗额度。
