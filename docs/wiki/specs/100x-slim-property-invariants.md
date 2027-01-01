---
title: 提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量
type: spec
tags: [性能, 瘦身, 属性测试, 不变量, 形式化]
created: 2027-01-01
updated: 2027-01-01
status: active
---

# 提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量

## 问题陈述

四项激进目标，需要可量化、可复现的证据，而不是形容词：

1. **热点路径提速 100 倍**：`gateway.ts` 每条入站消息在调用模型之前的 CPU 路径（`resolvePeer` → `Members.isMember` → 人设 `MappingStore.get` → 时间戳 → `parseCommand`）。当前有三处随规模线性或随磁盘放大的开销：
   - `Members.isMember` 每次调用 `list()` 过滤全部成员并分配数组，O(n)；5000 成员时实测 39.7 µs/次。
   - `MappingStore.get` 每次调用同步读文件并 `JSON.parse`，500 条映射时实测 108.4 µs/次；`personas.get(key)` 每条消息都走它。
   - 这些叠加后每消息热路径约 148 µs。
2. **删掉一半代码库且不破坏功能**：`src/**` 基线 3039 行（26 个文件；代码 2426、注释 313、空行 300）。有重复的文件 IO 实现（`store.ts` 与 `members.ts`）、重复的 PID 记录解析（`pid.ts` 与 `lock.ts`）、大量可合并的冗余控制流与非必要注释；另有一处失效引用（`scripts/restart.sh` 指向不存在的 `src/service-cli.ts`）。
3. **把历史上修过的每个缺陷变成属性测试**：git 历史、CHANGELOG 与 wiki 里记录过的修复散落在单元测试里，多数只测一个固定输入；需要一条「缺陷 → 属性」矩阵，每项用 fast-check 属性（任意输入成立）或穷举模型检查覆盖，不能属性化的写明原因。
4. **找出所有隐式不变量，形式化证明或给出反例**：每个模块的隐含前提（切片长度上限、凭证撤销不可回滚、被动回复窗口、路由单实例、事件机收尾……）逐条列出：能证明的给出不变式论证 + 有界模型检查/属性测试；证不出的给出最小反例，并修复或登记。

## 验收标准

### A. 性能（100 倍）

- A1 每个消息热路径基准 `scripts/bench-hotpath.ts`：基线 ≥100 µs/条，优化后 ≤1.5 µs/条（≥100x）。
  - 成功示例：基线 148 µs → 优化后 0.9 µs，比值 160x，`npm run bench` 输出 PASS。
  - 失败示例：只有 Single micro-benchmark 变快，但组合路径仍 >5 µs（<30x）；或为了变快改变语义（成员结果不一致、多实例写入互相覆盖）。
- A2 `Members.isMember`（5000 成员）：39.7 µs → O(1)（≥100x）。失败：仍构造 `list()` 数组。
- A3 `MappingStore.get`（500 条、磁盘文件）：108 µs → ≤0.5 µs（≥200x）。失败：每次仍 `readFileSync` + `JSON.parse`。
  - 语义约束：`set`/`delete` 写前仍合并磁盘已有条目（多实例顺序写不互相覆盖）；文件损坏仍抛错；写后同实例 `get` 立刻可见。
- A4 `npm run verify`（typecheck + test + build）全绿，行为与基线一致（既有 147 项测试全部通过）。

### B. 瘦身（删一半）

- B1 `src/**` 总行数 ≤ 1519 行（基线 3039 的 50%），文件数不增加。
  - 成功示例：`wc -l src/*.ts src/service/*.ts` 合计 ≤1519，`npm run verify` 通过。
  - 失败示例：删掉功能/测试让行数下降；或用一行塞数百字符的压缩代码通过（单行 > 160 字符视为未达标）。
- B2 重复实现合并：`members.ts` 与 `store.ts` 共用同一份原子写 IO；`lock.ts` 与 `pid.ts` 共用同一份记录解析。
- B3 无死代码：未在 `src/**` 或 `tests/**` 引用的导出函数/常量被删或合并；`scripts/restart.sh` 指向真实入口。
- B4 保留必要注释（只解释意图、边界与外部约束）；不得删除公开导出名（测试依赖的 API 保持原名）。

### C. 历史缺陷 → 属性测试

- C1 矩阵页（`queries/defect-property-matrix.md`）列出每个已修缺陷（来自 CHANGELOG 0.1.1–0.2.0、git `fix:` 提交、wiki 踩坑记录），每行给出测试位置与属性/模型检查。
  - 成功示例：配对码撤销后旧码不可复活——对任意签发/撤销/认领序列与冻结时钟（含同一毫秒）成立。
  - 失败示例：只在某个固定时间戳的例子里通过；换一个操作顺序就破。
- C2 至少覆盖：未授权提示完整 openid、配对码撤销防复活、被动回复额度降级回调、群聊引用附件映射、群聊回执与附件提示、切分围栏与超长行、表情标记剥离、图片文件头纠正、模型匹配后缀歧义、映射表合并与损坏、身份库损坏备份、看门狗、路由并发、事件机收尾、配置校验、切分/段落上限、语音转写。
- C3 每项是属性测试（fast-check，任意输入）或穷举模型检查；确实无法属性化的（徽章/CI 脚本、依赖真实 QQ 平台的链路、资源重载）在矩阵里标 `非属性化` 并写原因与现有覆盖。
- C4 `npm test` 含属性测试全绿；属性测试有固定随机种子或可复现失败（使用 fast-check 计数器示例）。

### D. 隐式不变量：证明或反例

- D1 不变量页（`queries/invariants-2027-01-01.md`）逐条列出不变量：陈述、证明（归纳/不变式论证/穷举模型检查）或反例（复现输入 + 处置：修复或登记）。
  - 成功示例：「`chunkMarkdown(text, limit)` 的每一片长度 ≤ limit，且每片代码围栏成对」——先给出反例 `limit=40` 的 ` ```ts ` 代码块产出 41 字符的片，修复后用属性测试与穷举检查成立。
  - 失败示例：只写「应该成立」既没有论证也没有测试。
- D2 已知反例必须至少发现并处置（修复 + 回归测试，或写明不修原因）：
  - `chunkMarkdown` 带围栏分片超过 `limit`（+4 字符闭合围栏）。
  - `SessionRouter.reset`/`switchTo` 等待在途创建期间到达的 `acquire` 拿到随后被 `dispose()` 的后端。
  - `binder` 中止路径把 `[表情:名字]` 标记原样发给用户（与注释矛盾）。
  - `ReplyBudget.usedFor` 在窗口过期后仍返回旧计数。
- D3 状态机类不变量用**有界穷举模型检查**（测试中枚举小字母表上的全部操作序列）：`Members`（seed/issue/revoke/claim/过期/重载）、`ReplyBudget`（limit/ttl/时钟推进）、`SessionRouter`（acquire/reset/switchTo/sweep 的顺序与交错）。
- D4 纯函数类不变量用属性测试覆盖：`chunkMarkdown`、`extractStickers`、`sniffImageMime`、`matchModel`、`maskOpenid`/`formatTool*`、`parseCommand`、`planEnqueue`/`receiptText`、`sniffImageMime`、`TextSink` 切分、`rotateLog`、`quotedAttachments`/`transcribeVoice`。

### E. 知识库与交付

- E1 新增规格（本页）、任务清单、缺陷属性矩阵页、不变量页；更新 `index.md`、`log.md` 与 `entities/pi-qqbot.md`（模块行数/性能/写法变更）。
- E2 修复 wiki 体检发现：孤儿页 `specs/release-0.2.0.md` 从 `index.md` 与相关页面链接进入。
- E3 本次 `tmp/` 新增文件清理完毕（基准脚本放 `scripts/`，交付物不放 `tmp/`）。
- E4 提交分主题：代码改动（perf/slim/fix）与文档（docs(wiki)）分开。

## 设计决策

- **性能：索引 + 缓存，不改变契约**。
  - `Members` 维护 `active: Set<string>` 查询索引；唯一写入点（load/seed/claim/revoke）同步更新，`list()` 语义不变。
  - `MappingStore` 增加内存缓存：`get` 命中缓存 O(1)；`set`/`delete` 先读盘合并再写并同步缓存。缓存假设单写者，由 `ProcessLock` 保证（`main.ts` 启动时持锁）。外部多进程乱序写不再严格可见，这是为 100x 做的明确取舍，写进模块注释。
- **瘦身：不改行为、不改导出名**。合并重复 IO/解析助手；用表驱动替代重复分支；删除非必要注释与空行；保持既有测试通过（测试只允许更新 import 路径，若必需）。不删功能、不删测试断言。
- **属性测试用 fast-check**（成熟 PBT 库），放 `tests/properties.test.ts`；模型检查放 `tests/invariants.test.ts`；基准放 `scripts/bench-hotpath.ts`，`npm run bench` 运行。
- **反例处置优先修复**：`chunkMarkdown` 在围栏内预留闭合围栏长度（含重开围栏行），围栏行本身超限时降级为普通行；`SessionRouter.reset/switchTo` 把整个重置过程挂进 `pending`，期间的 `acquire` 共享重置结果；`binder` 中止路径也剥离标记（不发送表情）；`ReplyBudget.usedFor` 过期返回 0。
- **形式化边界**：不引入外部定理证明器；「形式化」= 显式陈述 + 归纳论证 + 对有限状态空间的有界穷举（模型检查）；无限输入空间用属性测试作为反例搜索。

## 验证方式

- `npm run bench`：输出基线与当前每个热点以及比值，≥100x 为 PASS。
- `npm run verify`：`tsc --noEmit` + `vitest run` + `tsc -p tsconfig.build.json`。
- `wc -l src/*.ts src/service/*.ts` 与基线 3039 对比；`grep` 检查 MAX 行宽 ≤160。
- `npm run build` 后 `node dist/cli.js version`、`npm pack --dry-run`。
- 属性测试失败时 fast-check 打印最小反例（shrunk counterexample），可复现。

## 关联

- 任务清单：`task_todo/task-100x-slim-property-invariants.md`
- 相关页面：[pi-qqbot（本项目实现现状）](../entities/pi-qqbot.md)、[发布 0.2.0](release-0.2.0.md)、[仓库完善](repo-polish-2026-12-03.md)
- 结果页：[缺陷属性矩阵](../queries/defect-property-matrix.md)、[隐式不变量与反例](../queries/invariants-2027-01-01.md)

## 实施结果（2027-01-01）

- **性能（A1–A3）通过**：`npm run bench` 输出
  - 组合热路径 148 µs → 0.86 µs（约 172x，目标 ≤1.5 µs）
  - `Members.isMember`（5000 成员）39.7 µs → 0.024 µs（约 1675x）
  - `MappingStore.get`（500 条、磁盘）108.4 µs → 0.019 µs（约 5600x）
  - 手段：`Members` 维护 `active` Set 索引（O(1)）；`MappingStore` 内存缓存（唯一写者由 `ProcessLock` 保证，写仍先读盘合并）；`persona` 读取从每消息读盘 JSON 变为 O(1)。
- **瘦身（B1–B4）通过**：`src/**` 26 个文件 3039 行 → **1360 行**（−55.2%，≤1519 目标）；最长行 ≤160 字符；无新增文件、无删除功能、公开导出名不变；`members.ts` 复用 `store.ts` 的 `diskIo`，`lock.ts` 复用 `pid.ts` 的 `parsePidRecord`；`scripts/restart.sh` 改指真实入口 `src/cli.ts`。
- **属性测试（C1–C4）通过**：`tests/properties.test.ts` 31 项（fast-check）、`tests/invariants.test.ts` 9 项（有界穷举）；矩阵见 [缺陷属性矩阵](../queries/defect-property-matrix.md)。
- **不变量（D1–D4）**：4 个历史反例全部修复并有回归测试（见 [隐式不变量与反例](../queries/invariants-2027-01-01.md)），另发现并修复 `gateway` turn 回收误删新 turn 的问题；状态机类不变量用有界穷举验证。
- **方案取舍**：行数达标依靠删除重复实现、合并冗余分支、注释内联（不再复述签名）；合并后个别行如 `export class Members { private data: StoreShape;` 形态偏紧，可读性低于原始排版。
- **全量验证**：`npm run verify` 通过（typecheck + 21 个测试文件 187 项 + build）；`npm run bench` PASS。
