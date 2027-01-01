---
title: 隐式不变量、证明与反例（2027-01-01）
type: query
tags: [不变量, 形式化, 模型检查, 属性测试, 反例]
created: 2027-01-01
updated: 2027-01-01
status: active
---

# 隐式不变量、证明与反例（2027-01-01）

范围：`src/**` 全部 26 个模块。每条给出陈述、论证或反例、自动化位置。
形式化边界：不引入外部定理证明器；「证明」= 显式陈述 + 归纳/不变式论证；状态机用有限字母表上的有界穷举（模型检查，`tests/invariants.test.ts`），无限输入空间用 fast-check 属性测试（`tests/properties.test.ts`）搜索反例。
依赖：[规格页](../specs/100x-slim-property-invariants.md)、[缺陷属性矩阵](defect-property-matrix.md)。

## 一、已发现并修复的反例（修复前 → 修复后）

| # | 模块 | 反例（最小复现） | 违反的不变量 | 处置 |
| --- | --- | --- | --- | --- |
| 1 | `chunker.ts` | `chunkMarkdown("```ts\n" + 20 行 "const vI = I;" + "\n```", 40)` 产出 41 字符的片 | 每片长度 ≤ limit | 围栏内预留闭合围栏 `\n``` ` 4 字符，内容行按剩余宽度再切；围栏行放不下（长度+6>limit）按普通行处理。回归：`tests/chunker.test.ts`、`tests/invariants.test.ts` I5、`tests/properties.test.ts` |
| 2 | `router.ts` | 先在途 `acquire`（create 未落地）→ `reset(key)` → 重置等待期间再来 `acquire(key)`：拿到随后被 `dispose()` 的旧后端（修复前探针输出 `during disposed? true`） | 重置期间到达的 `acquire` 必须得到重置后的新实例，不得到已 dispose 实例 | `reset/switchTo/acquire` 统一进 `pending` 串行链：入口同步摘除旧实例，等在途落地后再摘一次，期间 `acquire` 共享本任务结果；`finally` 只清自己的 pending 项。回归：`tests/invariants.test.ts`「会话路由」30 组交错（10 脚本 × fifo/lifo/deferred） |
| 3 | `binder.ts` | `text_delta = "好耶\n[表情:开心]"` → `settled{aborted:true}`：修复前把 `[表情:开心]` 原样发出去 | 表情标记一律剥离；中止轮不发表情 | 中止路径同样 `extractStickers` 剥离、不发送表情。回归：`tests/properties.test.ts`、`tests/invariants.test.ts` 事件机穷举 |
| 4 | `reply-budget.ts` | `reserve(M)` 用满后时钟前进 ≥ ttl：修复前 `usedFor("M")` 仍返回旧计数 | 过期窗口计数视为 0 | `usedFor` 读取时判断窗口。回归：`tests/properties.test.ts`、`tests/invariants.test.ts` 额度穷举 |
| 5 | `gateway.ts` | 旧 `finally` 无条件 `turns.delete(key)`：旧 turn 收尾时若 peer 已建新 turn，会把新 turn 从表里删掉留下无主订阅 | turn 表只回收自己的条目；稳态每 peer 至多一个 turn | 改为 `if (turns.get(key) === turn) turns.delete(key)`。无自动测试（需 QQ 网关替身），见「四、未自动化」 |
| 6 | `scripts/restart.sh` | 指向不存在的 `src/service-cli.ts` | 脚本入口必须存在 | 改为 `src/cli.ts` |

## 二、不变量清单：证明或反例

### 切分（`chunker.ts`）

- **I-C1 每片长度 ≤ limit（limit 为正整数）**。论证：对行循环做归纳，维护 `size = 当前 buffer 拼接长度`。
  - 非围栏：入 buffer 前若 `size+1+len > limit` 则 flush；首行无此检查但 `len ≤ limit`（超限行已 `cutTo(limit)`）。
  - 围栏内：进入围栏的前提是 `开围栏行长度+6 ≤ limit`，故剩余宽度 `room = limit - 围栏行长度 - 5 ≥ 1`；入 buffer 前检查 `size+1+piece+4 ≤ limit`，于是 `size ≤ limit-4`；flush 追加 `\n``` `（4 字符）后片长 ≤ limit。重开围栏行自身长度 ≤ `limit-6`。
  - 围栏内长行按 `room` 切段，每段同样过入 buffer 检查。
  - 自动化：属性测试（任意行序列 × limit 1..80）+ 穷举 400 文本 × 5 个 limit。
- **I-C2 围栏闭合**：满足 `开围栏行长度+6 ≤ limit` 且文本只用一种围栏符（```）时，每片内 Markdown 围栏成对闭合。论证：flush 在围栏内追加闭合围栏并在新片重开；末尾 flush 闭合未闭合围栏。
  - 反例注记：属性测试曾报 `"```ts\n```ts"`（limit 20）「计数为奇」——该行在 Markdown 里是围栏块内容而非分隔符（闭合围栏必须恰为同种围栏、无 info string）；把计数规则改成 Markdown 语义（`fencesClosed`）后成立，不是实现缺陷。
- **I-C3 无围栏文本内容保持**：各片去空白拼接等于原文去空白（属性测试）。

### 身份库（`members.ts`）

- **I-M1 `isMember(x) ⟺ x ∈ list()`**。论证：`active` Set 只在四处写：构造（由 `list()` 建）、`seed`（新推入时加入）、`revoke`（成功时删除）、`claim`（加入/重激活时加入）；无其他写入点，故与 `data.members` 的有效子集同步。
- **I-M2 撤销不可被旧码复活**。论证：签发与撤销共用一个单调序号 `nextSeq`（`issueCode` 记 `seq=nextSeq++`，`revoke` 记 `revokedSeq=nextSeq++`）。撤销前签发的码 `seq < revokedSeq`，`claim` 判 `rotated` 不加入；撤销后新码 `seq > revokedSeq` 才可重激活。模型检查：400 条序列逐步对照参考模型。
- **I-M3 `seed` 幂等且不复活已撤销成员**：`seed` 对已存在 openid（含已撤销）直接跳过；穷举验证重复 `seed` 不改变有效集合。
- **I-M4 序号持久化单调**：加载时 `nextSeq = max(文件值, 历史最高+1)`，老文件无序号也能续增。
- **I-M5 损坏文件必先备份再按空库启动**，空文件/空白等价空库（属性测试过滤了纯空白输入）。

### 映射表（`store.ts`）

- **I-S1 单写者下缓存与磁盘不分叉**：`cache` 只在 `load()` 建立，`set/delete` 先 `load()` 合并再写盘再返回；读路径不产生副作用。假设：同一状态目录只有一个写入者 —— 由 `main.ts` 启动即持有 `ProcessLock` 保证；`MappingStore` 单独被多进程并发写而不持锁时，另一进程的旧缓存不会主动失效（**已登记的边界**）。
- **I-S2 多实例顺序写不互相覆盖**：每次新建实例第一次写先读盘合并（属性测试：任意键序列顺序写后全部键存在）。
- **I-S3 损坏文件必抛错且不静默清空**：`load()` 解析失败先抛，不写缓存、不写盘。

### 被动回复额度（`reply-budget.ts`）

- **I-B1 任一 TTL 窗口内，同一 msgId 返回带 msgId 的次数 ≤ limit**。论证：首次或过期时建 `{count:1}`；未过期时 `count ≥ limit` 返回去掉 msgId 的目标，否则 `count+1`。
- **I-B2 只有用满才降级**、**I-B3 `usedFor` ∈ [0,limit] 且过期归零**（修复反例 4 后）。模型检查：limit∈{1,2} × 序列长度 ≤4（含时钟推进）共 2×341 组。
- **I-B4 无 msgId 或 limit≤0 恒等返回目标**。

### 会话路由（`router.ts`）

- **I-R1 每 key 稳态至多一个未 dispose 实例；`pending` 非空时 `acquire` 共享该任务**。
- **I-R2 最后一次 `reset/switchTo` 及其后的操作不会拿到已 dispose 实例；重置之后到达的 `acquire` 得到重置时或之后新建的实例**（修复反例 2）。
- **I-R3 `sweep` 不回收 `isRunning` 的会话；回收保留映射，下次按会话文件恢复**。
- **I-R4 `/new` 删除映射并打开新会话，旧会话文件不删除**。
- 自动化：10 个操作脚本 × 3 种交错（fifo / lifo / 全部先发起再放行）穷举，含 `disposedAtResolve` 与「最后返回者 === 最终存活实例」断言。

### 事件机（`binder.ts`）

- **I-E1 每次 `settled` 恰好一次 `sink.finish`（`NO_REPLY` 静默除外），且 `settled` 后 `text === ""`**：`settled` 分支是唯一调用 `finish` 与清空 `text` 的路径。
- **I-E2 表情数 ≤ `stickerMax` 且标记不残留**；**I-E3 中止轮不发表情、文本以「（已中止）」结尾**（修复反例 3）。
- 自动化：7 类事件 × 长度 ≤2 的全部前缀 × 2 展示模式 × aborted × noReply 穷举。

### 发送器（`sink.ts`）

- **I-K1 非流式：每片 ≤ limit、去空白内容保持；空文本发「（本轮没有输出）」**（属性测试）。
- **I-K2 段落模式气泡数 ≤ paragraphLimit，内容不丢**（属性测试）。
- **I-K3 额度降级次数 == `onFallback` 回调次数**（属性测试）。
- **I-K4 提示行始终纯文本**（既有 `tests/sink.test.ts`）。

### 其他

- **I-F1 `formatToolLine`/`formatToolResult` 恒为单行**，摘要 ≤80 字符，失败行以 ✗ 开头（属性测试）。
- **I-F2 `maskOpenid`**：长度 ≤8 原样返回，>8 恒为 6+1+4=11 字符；`unauthorizedText` 必含完整 openid（反例 0.1.4 回归）。
- **I-F3 `sniffImageMime`** 只返回四种 mime 或 `undefined`，魔数命中必为对应格式（属性测试）。
- **I-F4 `matchModel`**：精确 → 裸 id → 唯一后缀；多后缀命中不猜测（属性测试）。
- **I-F5 `parseCommand`**：仅首段为已知命令或别名（大小写不敏感）时命中；`/etc/hosts` 等放行（属性测试）。
- **I-F6 配置**：未知字段抛错；类型/枚举/范围错误抛错；合法值读回一致；缺省填默认（属性测试）。
- **I-F7 `extractStickers`**：名字 ⊆ 可用清单、数量 ≤ max、文本无残留标记（属性测试）。
- **I-F8 语音/附件**：语音转写只拼非空文本；被跳过附件计数恰为非图非语音数量（属性测试）。
- **I-F9 看门狗**：到点触发一次并自动解除；重复 arm 重置计时；`timeoutMs ≤ 0` 不设时（`tests/watchdog.test.ts`）。
- **I-P1 PID/锁**：损坏锁文件抛错不删除；持有者活着拒绝启动；持有者已死回收；按命令行尾部识别 PID 复用（`tests/service-pid.test.ts`）。
- **I-W1 网关身份**：授权判定来自成员集合或管理员集合；未授权回复含完整 openid；群聊回执只在群聊发；turn 表只回收自己的条目（反例 5）。
- **I-W2 单实例**：`main.ts` 先取 `ProcessLock` 再装配 `SessionRouter`（`I-S1` 的运行时前提）。

## 三、未覆盖 / 非属性化

| 项 | 原因 | 现有覆盖 |
| --- | --- | --- |
| `gateway.ts` 中间件链（quoteRef / mentionGate / rateLimiter） | 依赖 QQ SDK 运行时与真实网关事件 | `tests/media.test.ts` 覆盖引用附件映射；真机实测记录在 [群聊图片入站](qq-image-inbound.md) |
| `agent.ts` 事件翻译、`/reload` 资源重载 | 依赖真实 pi 会话与资源目录 | `tests/integration-agent.ts`、`tests/integration-reload.ts`（手动脚本） |
| `service/daemon.ts` 启动/停止 | 依赖真实子进程与 `ps` | `tests/service-daemon.test.ts`（真实子进程） |
| `service/units.ts` 模板内容 | 仅字符串渲染 | `tests/service-units.test.ts` |
| `cli.ts` 帮助与版本 | 纯输出 | 人工核对 |
| `AgentBackend` 真实实现（`PiBackend`）的 `chain` 串行化 | 依赖 SDK `prompt/steer/followUp` | 代码不变式 + 注释；无独立测试 |

## 关联

- 规格：[提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量](../specs/100x-slim-property-invariants.md)
- 矩阵：[缺陷属性矩阵](defect-property-matrix.md)
- 代码：`src/chunker.ts`、`src/router.ts`、`src/binder.ts`、`src/reply-budget.ts`、`src/members.ts`、`src/store.ts`、`src/sink.ts`、`src/gateway.ts`、`tests/properties.test.ts`、`tests/invariants.test.ts`
