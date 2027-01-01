# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.2.1] - 2027-01-01

### 修复

- **围栏代码块分片超限**：围栏内预留闭合围栏的 4 个字符，每片长度不再超过上限；围栏行本身放不下时按普通行处理。
- **会话重置期间的入站消息**：`/new`、`/resume` 切换在途时到达的消息，统一等待切换完成，不再拿到随后被销毁的会话实例。
- **中止轮的文本**：中止回复同样剥离 `[表情:名字]` 标记，标记不再原样发给用户，中止轮也不发表情。
- **被动回复额度过期计数**：窗口过期后 `usedFor` 归零，不再沿用旧窗口计数。
- **网关 turn 回收**：旧 turn 收尾只回收自己那条记录，不会误删同一会话新建的 turn。
- **重启脚本入口**：`scripts/restart.sh` 指向真实入口 `src/cli.ts`。

### 性能

- **消息热路径提速**：`Members` 维护活跃成员索引（`isMember` 从 O(n) 降到 O(1)），`MappingStore` 增加内存缓存（多实例写入仍先读盘合并）。`npm run bench` 实测：组合热路径 148 µs → 0.86 µs（约 172x），`isMember`（5000 成员）39.7 µs → 0.024 µs，`MappingStore.get`（500 条）108.4 µs → 0.019 µs。
- **边界**：缓存假设同一状态目录只有一个写入者，由 `ProcessLock` 保证；该假设登记在 `docs/wiki/queries/invariants-2027-01-01.md`。

### 内部

- `src/**` 从 3039 行精简到 1360 行（−55.2%），公开导出名不变；`members.ts` 复用 `store.ts` 的磁盘读写，`lock.ts` 复用 `pid.ts` 的 PID 记录解析。
- 新增 `tests/properties.test.ts`（fast-check 属性测试 31 项）与 `tests/invariants.test.ts`（有界穷举模型检查 9 项），当前共 21 个测试文件 187 项；新增 `npm run bench` 基准脚本 `scripts/bench-hotpath.ts`。

## [0.2.0] - 2026-12-03

### 新增

- **群聊图片入站**：引用图片消息再 @ 机器人，图片进入模型（启用 SDK `quoteRef`）。直发图片仍受 @ 门控约束。
- **群聊即时回执**：@ 后先回「已收到，正在处理」；忙时沿用「已排队 / 已插入」提示；私聊不发（已有「正在输入」）。
- **直发附件提示**：群聊直发图片/文件被门控丢弃时，回复操作提示，不再静默。
- **下载失败反馈**：图片下载失败或超限时，向发送者报告原因与重试方式。

### 修复

- **被动回复额度**：额度用尽、降级为主动发送时记录日志；非图片附件提示与下载失败提示改为消耗额度，避免漏计被平台拒绝。
- **群聊授权说明**：README 明确授权按发送者 openid，群 openid 只用于会话隔离。

### 安全

- 新建状态目录使用 `0o700`；`members.json`、`sessions.json`、PID、锁与日志使用 `0o600`。

### 内部

- `vitest.config.ts` 纳入 `tsconfig` 检查；`formatToolResult` 去掉嵌套三元；测试替身返回值改中性哨兵，命令测试断言透传。
- 新增 `CONTRIBUTING.md`、`SECURITY.md`、GitHub issue/PR 模板与 `.editorconfig`；README 测试数量与实测同步。

## [0.1.4] - 2026-11-27

### 修复

- **首次配置走不通**：未授权提示里的 openid 被脱敏（`A1B2C3…8F90`），管理员无法据此加白名单，新装用户没有可用路径进入对话。现在私聊回完整「你的 openid」、群聊回完整「本群的 openid」。

### 新增

- `/members` 名单里的 openid 脱敏（群里执行不暴露彼此完整标识），并支持 `/revoke <序号>` 按序号移除；完整 openid 依然可用。
- 快速开始重写：先决条件（pi 本机可用、开放平台沙箱/上线）、分步命令与预期输出、凭据错误示例、群聊接入步骤、日常操作清单。

## [0.1.3] - 2026-11-27

### 修复

- README 徽标与 pi-weixin-bridge 对齐：版本徽标固定为蓝色（shields.io 按语义化版本上色，0.x 默认是橙色，1.0.0 起才会自动变蓝）、许可证徽标黄色、新增 Node >=22 徽标。

### 内部

- `scripts/check-license.sh` 改为 `scripts/check-package-meta.sh`：除许可证外，还校验 `engines.node` 与 README 里的三枚徽标写法，防止徽标与实际配置漂移。

## [0.1.2] - 2026-11-27

### 修复

- README 的许可证徽标改为静态样式：原来的 `img.shields.io/npm/l/...` 在 0.1.1 被 npm 暂存期间取不到包，渲染成 `package not found`；该端点的错误结果有 4 小时缓存，即使 registry 恢复也不会立刻更新。

### 新增

- CI 与发布流程增加许可证校验：`package.json` 的 `license` 必须是 MIT、`LICENSE` 必须含 MIT 全文，否则构建失败。静态徽标因此不会与实际授权漂移。

## [0.1.1] - 2026-11-27

首个发布到 npm 的版本：把 pi agent 接到 QQ 私聊与群聊。

> 版本号从 0.1.0 起跳：npm 上 `pi-qqbot@0.1.0` 曾被他人发布后撤回，该版本号不可复用，因此首个发布版本为 0.1.1。

### 新增

- **会话桥接**：QQ 消息驱动 pi 会话，回复与工具活动回送 QQ；私聊按用户、群聊按群（频道按子频道）各一份独立会话，历史落盘、重启续接。
- **工具链**：默认 `read,ls,grep,find,edit,write,bash`，模型能改文件、跑命令。
- **流式与切分**：私聊实时刷新同一条消息（QQ 仅私聊支持 `stream_messages`）；群聊按 4500 字符切分，代码块不截断；`chunkMode: paragraph` 可把长回复拆成多条气泡。
- **过程提示**：工具调用轮末汇总（`🛠 工具调用 N 次：bash ×5、read`）、模型重试、上下文压缩、单轮超时；失败始终单独提示。
- **消息理解**：图片送进模型并按文件头纠正 QQ 误标的 `image/png`；语音直接用平台转写文本（`asr_refer_text`）；其它附件给出明确提示。
- **表情包**：配置 `stickerDir` 后模型可写 `[表情:名字]` 发图，受 `stickerMax` 约束。
- **忙时策略**：`mode: queue|steer` 排队或插话并回执队位；`ratePerMinute` 限流；`timeoutMs` 超时看门狗。
- **身份库**：成员存 `<stateDir>/members.json`，`/pair` 配对码加人（同一码可连续加多人、24 小时上限）、`/members` 查名单、`/revoke` 移除且旧码失效。
- **命令**：`/new` `/compact` `/model` `/stop` `/retry` `/sessions` `/resume` `/status` `/ping` `/version` `/me` `/persona` `/reload` `/help`（兼容 `bot-` 前缀别名）。
- **技能**：启动扫描 pi 的技能目录；`/reload` 重新扫描且保留上下文。
- **后台服务**：`pi-qqbot start|stop|restart|status|logs|install|uninstall`，PID 身份校验、单实例锁、日志轮转、systemd / launchd 自启定义。
- **配置**：单一 `pi-qqbot.json`（当前工作目录），逐字段校验、未知字段报错、`~/` 展开；凭据可由 `QQBOT_APPID` / `QQBOT_SECRET` 注入。
- **被动回复额度**：按触发消息计次与窗口，超限自动降级为主动发送。

### 说明

- 要求 Node.js ≥ 22；跑在本机的 pi 环境之上，模型与凭据由 pi 侧提供。
- pi 不内置工具审批，本项目以「白名单 + 独立工作目录 + 工具集收窄」控制风险。

[0.2.1]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.2.1
[0.2.0]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.2.0
[0.1.4]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.1.4
[0.1.3]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.1.3
[0.1.2]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.1.2
[0.1.1]: https://github.com/ReachForStar/pi-qqbot/releases/tag/v0.1.1
