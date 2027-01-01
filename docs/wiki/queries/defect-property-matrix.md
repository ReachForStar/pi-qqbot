---
title: 历史缺陷 → 属性测试矩阵
type: query
tags: [属性测试, 缺陷回归, fast-check, 模型检查]
created: 2027-01-01
updated: 2027-01-01
status: active
---

# 历史缺陷 → 属性测试矩阵

来源：`CHANGELOG.md`（0.1.1–0.2.0）、`git log` 的 `fix:`/功能修复提交、`docs/wiki/log.md` 与 `entities/pi-qqbot.md` 的踩坑记录。
约定：**属性测试** = `tests/properties.test.ts`（fast-check，任意输入）；**模型检查** = `tests/invariants.test.ts`（有限字母表有界穷举）；**非属性化** = 无法属性化，写明原因与现有覆盖。
属性失败时 fast-check 打印最小反例与随机种子，可按种子复现。

| # | 历史缺陷（来源） | 修复要点 | 属性 / 模型检查 | 位置 |
| --- | --- | --- | --- | --- |
| 1 | 未授权提示 openid 被脱敏，首次配置无路可走（0.1.4 / `6ca15db`） | 未授权提示给完整 openid | 属性：任意长 openid 私聊含发送者完整标识、群聊含群完整标识且不串 | `properties.test.ts` 未授权提示 |
| 2 | `/members` 群内暴露完整 openid，`/revoke` 只能按完整值（0.1.4） | 名单脱敏 + 按序号移除 | 属性：`maskOpenid` 长度 ≤8 原样、>8 恒为 6…4；命令层 `commands.test.ts` 覆盖序号移除 | `properties.test.ts` openid 脱敏；`tests/commands.test.ts` |
| 3 | 配对码撤销后被旧码复活：首版用 `issuedAt <= revokedAt` 在同一毫秒误判（wiki 身份库） | 签发/撤销共用单调序号 `nextSeq` | 属性：与参考模型逐步比对（seed/issue/revoke/claim 随机序列）；模型检查：400 条序列穷举，撤销前签发的码绝不 `joined` | `properties.test.ts` 配对码撤销；`invariants.test.ts` Members |
| 4 | 被动回复额度用尽降级无日志、提示漏计额度（0.2.0 / `8b16acd`） | `TextSink.onFallback` + 提示走 `budget.reserve` | 属性：降级次数 == `onFallback` 次数；带 msgId 放行 ≤ limit；`usedFor` 过期归零 | `properties.test.ts` 额度/发送器；`invariants.test.ts` ReplyBudget |
| 5 | 群聊引用图片附件字段 camelCase→snake_case 映射（0.2.0 / `f1aa2fd`） | `quotedAttachments` | 属性：任意附件数组映射后 URL/类型逐项一致；缺省引用为空 | `properties.test.ts` 引用消息附件 |
| 6 | 群聊 @ 后无即时回执、直发附件被门控静默丢弃（0.2.0 / `6bb868c`） | `receiptText`；`mentionGate.onSkip` 提示 | 属性：忙时必有提示、排队提示带队位、群聊空闲回「已收到」、私聊不发；`onSkip` 链路**非属性化**（SDK 中间件） | `properties.test.ts` 排队/回执；真机记录见 `log.md` |
| 7 | 图片被 QQ 统一标成 `image/png`，读图工具解码失败（0.1.1） | `sniffImageMime` 按文件头纠正 | 属性：四类魔数 → 对应 mime；任意字节串只返回四种 mime 或 undefined | `properties.test.ts` 图片 mime |
| 8 | 语音消息被当不支持附件（fork 能力 `asr_refer_text`） | `transcribeVoice` 直接取平台转写 | 属性：转写只拼非空文本；被跳过附件数 == 非图非语音数 | `properties.test.ts` 引用/语音 |
| 9 | 代码块被拦腰截断、超长单行被平台拒绝（0.1.1） | `chunkMarkdown` 围栏重开 + 硬切 | 属性：任意文本/任意 limit 每片 ≤ limit、无围栏文本内容保持、围栏闭合；模型检查 400 文本 × 5 limit；反例 1 回归（41>40） | `properties.test.ts` 切分；`invariants.test.ts` chunker |
| 10 | 超长单行硬切后仍超限 / 围栏行被当普通行（本次反例 1） | 围栏内预留闭合围栏宽度 | 同上 + `tests/chunker.test.ts` | 同上 |
| 11 | 表情标记 `[表情:名字]` 被原样发（fork 能力）；中止路径漏剥离（本次反例 3） | `extractStickers`；中止也剥离且不发表情 | 属性：名字 ⊆ 清单、数量 ≤ max、文本无残留；模型检查：事件序列穷举 after settled 文本无 `[表情:` | `properties.test.ts` 表情/事件机；`invariants.test.ts` binder |
| 12 | 模型后缀匹配歧义时误选（0.1.1 / `matchModel`） | 精确 → 裸 id → 唯一后缀 | 属性：多后缀命中无精确命中返回 undefined | `properties.test.ts` 模型匹配 |
| 13 | 配置未知字段被静默忽略、非法类型不报错（后台服务） | 逐字段校验表 | 属性：随机未知键必抛；合法字段读回一致；枚举大小写不敏感 | `properties.test.ts` 配置校验 |
| 14 | 身份库损坏导致机器人起不来（后台服务） | 备份原文 + 回告警 + 按空库启动 | 属性：任意非空非 JSON 必产生 `.corrupt-*` 备份与一次告警；空/空白等价空库 | `properties.test.ts` 身份库；`invariants.test.ts` I5 |
| 15 | 映射表多实例互相覆盖、半截 JSON（后台服务） | 原子写 + 写前读盘合并 | 属性：随机 set/delete 与 Map 参考模型一致、重载一致、顺序多实例不丢键；损坏必抛且不清空 | `properties.test.ts` 映射表 |
| 16 | 会话并发创建重复、`/new` 竞态、在途创建未回收（wiki 路由） | `pending` 合并 + 串行链 | 模型检查：10 脚本 × 3 交错穷举，含 disposed 与最新实例不变量；既有 `tests/router.test.ts` | `invariants.test.ts` 会话路由 |
| 17 | 会话忙时消息丢失/无回执（0.1.1） | `planEnqueue` + 提示 | 属性：空闲无提示；忙时有提示且队位 == queueLength+1 | `properties.test.ts` 排队/回执 |
| 18 | 私聊/群/频道会话串上下文（0.1.1） | `resolvePeer` 按容器划分 | 属性：c2c 取发送者、group 优先群 openid、guild/dm 取容器 id | `properties.test.ts` peer 判定 |
| 19 | `NO_REPLY` 静默失效 / 中止轮误发表情（fork 能力 + 本次反例 3） | binder settled 分支 | 模型检查：事件穷举下 `NO_REPLY` 静默时 finish=0；中止轮 stickers=0 | `invariants.test.ts` binder |
| 20 | 超时看门狗不触发或不解除（过程提示） | `createWatchdog` | **非属性化**（真实计时器时序）；等价类用例：到点/解除/重置/关闭 | `tests/watchdog.test.ts` |
| 21 | 技能数为 0：自定义 `resourceLoader` 未显式 `reload()`（wiki 踩坑） | 工厂内 `await resourceLoader.reload()` | **非属性化**（真实 pi 资源目录）；真实链路脚本 | `tests/integration-reload.ts`、`tests/integration-agent.ts` |
| 22 | `/reload` 运行中拆掉运行中轮次（技能重载） | `running` 时抛错 | **非属性化**（真实会话）；代码分支 + 集成脚本 | `tests/integration-reload.ts` |
| 23 | `/compact` 小会话抛 `Nothing to compact` 甩给用户（过程提示） | 文案翻译 | **非属性化**（依赖 pi 实际报错文案）；`tests/commands.test.ts` 透传 | `src/agent.ts#compact` |
| 24 | 被动回复窗口边界（额度用尽降级） | 同 #4 | 属性 + 模型检查（#4） | 同 #4 |
| 25 | 图片下载失败/超大/空内容阻断整轮（0.1.1 / 0.2.0） | 单附件跳过 + `onSkip` 原因 | **部分非属性化**：真实 HTTP 下载由本地测试服务器覆盖（`tests/media.test.ts`）；`describeSkippedAttachments` 用属性测试 | `tests/media.test.ts`、`properties.test.ts` |
| 26 | PID 复用误杀无关进程（后台服务） | `processIdentity` + 命令行尾部比对 + 启动时刻 | **非属性化**（依赖 `ps`）；边界用例：命令行不一致判死、锁损坏报错 | `tests/service-pid.test.ts` |
| 27 | 后台启动 `stdio: inherit` 让 `| tail` 卡住（wiki 踩坑） | 子进程直写日志 fd | **非属性化**（真实子进程）；daemon 测试覆盖启动就绪/停止 | `tests/service-daemon.test.ts` |
| 28 | README 徽标 0.x 橙色 / npm 许可证端点缓存 `package not found`；CI 发布幂等与可见性回查（0.1.2/0.1.3） | 静态徽标 + 校验脚本 + 发布步骤幂等 | **非属性化**（CI 脚本/外部 registry）；`scripts/check-package-meta.sh` + 发布规格 | `docs/wiki/specs/release-0.2.0.md` |
| 29 | 首次启动未授权提示帮助新用户拿到 openid（0.1.4 回归） | 同 #1 | 同 #1 | 同 #1 |
| 30 | `gateway` turn 回收误删新 turn（本次反例 5） | `turns.get(key) === turn` 才删 | **非属性化**（需 QQ 网关替身）；代码审核 | `src/gateway.ts#acquireTurn` |

## 统计

- 属性测试 31 项（`tests/properties.test.ts`），模型检查 9 项（`tests/invariants.test.ts`，含 Members 400 序列、ReplyBudget 341×2 序列、chunker 400×5 组合、binder 全穷举、SessionRouter 30 组交错）。
- 矩阵 30 行：属性/模型检查 20 行，非属性化（含部分）10 行，均在表内给出原因与现有覆盖。
- 全量测试：21 个文件 187 项（含既有 147 项）全绿；`npm run verify` 通过。

## 关联

- [隐式不变量、证明与反例](invariants-2027-01-01.md)
- [规格：提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量](../specs/100x-slim-property-invariants.md)
- [pi-qqbot 实现现状](../entities/pi-qqbot.md)
