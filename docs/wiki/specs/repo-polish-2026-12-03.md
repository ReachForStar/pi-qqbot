---
title: 仓库完善（文档一致性、代码质量遗留、治理文件）
type: spec
tags: [仓库, 完善, 文档, 代码质量, 治理]
created: 2026-12-03
updated: 2027-01-01
status: active
---

# 仓库完善（文档一致性、代码质量遗留、治理文件）

## 问题陈述

只读体检（`git status` 干净、`npm run typecheck` 通过、`npm test` 19 文件 141 项通过）发现三类可完善项：

1. **文档与实现不一致**：`README.md` 的测试数量写成 138，实测 141；`ci.yml` 把打包日志写到系统临时目录 `/tmp/pack.log`，与项目「临时文件只放项目内」的约定冲突；`task_todo/` 两个清单残留已过期「等待」项（npm 已发布 0.1.4、fork 功能已落地）。
2. **代码质量遗留**（`queries/code-review-2026-11-27.md` 的未修 low 项，部分仍存在）：`vitest.config.ts` 未纳入 `tsconfig` 检查；`src/format.ts` 存在嵌套三元；状态目录与敏感文件沿用默认 umask；测试替身返回值与真实文案一致，断言自证。
3. **仓库治理文件缺失**：没有 `CONTRIBUTING.md`、`SECURITY.md`、GitHub issue/PR 模板与 `.editorconfig`。

范围只含上述三类。D 类（需真实 QQ 凭据或方向决策的功能验证）已拆出到 [QQ 入站验证](./qq-inbound-verification.md)。

## 验收标准

### A. 文档与 CI 一致性

- A1：`README.md` 开发小节的测试数量与 `npm test` 实测一致。
  - 成功：实测 19 文件 141 项时，README 写 141。
  - 失败：README 仍写 138，或实测数字变化后 README 未同步。
- A2：`ci.yml` 不向系统临时目录写文件。
  - 成功：`npm pack --dry-run` 的日志落到仓库工作区内的相对路径，与 `release.yml` 一致。
  - 失败：出现 `/tmp`、`/var/tmp`、`$TMPDIR` 等系统临时路径。
- A3：`task_todo/` 两个清单的过期「等待」项已按实际结果更新。
  - 成功：fork 调研清单的等待项反映功能已落地；npm 发布清单的等待项反映 0.1.4 已发布。
  - 失败：清单仍写「等待用户选定/确认」，与已发布、已落地的事实矛盾。

### B. 代码质量

- B1：`vitest.config.ts` 纳入 `tsconfig` 检查范围。
  - 成功：`npm run typecheck` 覆盖该文件且无错误。
  - 失败：该文件类型错误时 typecheck 不报错。
- B2：`src/format.ts` 无嵌套三元。
  - 成功：`formatToolResult` 的文案分支改为提前返回的小函数，行为不变（有 preview 用 preview；无 preview 且失败用「失败」；其余为空）。
  - 失败：预览、失败、成功三种输入的输出与改动前不同。
- B3：新建状态目录与敏感文件权限收紧。
  - 成功：`stateDir`/`cwd` 新建为 `0o700`；`members.json`、`sessions.json`、PID、锁、日志新建为 `0o600`。
  - 失败：上述文件仍以默认 umask（通常 `0o644`）创建。
- B4：测试替身不再复述真实文案。
  - 成功：`FakeBackend` 的 `compact`/`reload`/`model`/`status` 返回中性哨兵值，命令层测试断言透传而非复述真实文案。
  - 失败：断言仍等于真实实现的文案，文案巧合时测试照旧通过。

### C. 仓库治理

- C1：`CONTRIBUTING.md` 说明开发流程（安装、`npm run verify`、提交信息规范、wiki 维护）。
  - 成功：文件存在且命令与 `package.json` 一致。
  - 失败：写出不存在的脚本或过时的验证命令。
- C2：`SECURITY.md` 说明支持版本与私下报告渠道。
  - 成功：文件存在，支持范围与发布版本一致，报告渠道指向 GitHub Security Advisories。
  - 失败：编造邮箱或报告地址。
- C3：`.github/ISSUE_TEMPLATE/` 有缺陷报告与功能请求模板。
  - 成功：两个 YAML 模板可被 GitHub 解析，字段含复现步骤/环境/期望与实际。
  - 失败：YAML 语法错误或必填字段缺失。
- C4：`.github/PULL_REQUEST_TEMPLATE.md` 有检查清单。
  - 成功：含验证、变更范围、关联 issue 等条目。
  - 失败：空模板或无实质条目。
- C5：`.editorconfig` 存在且与仓库缩进风格一致。
  - 成功：`indent_style = tab`、LF、UTF-8、去行尾空格、末尾换行；与源码实际缩进一致。
  - 失败：与源码风格冲突（如写成空格）。

## 设计决策

- 发布与打包边界的既有决策见 [ADR-002 以编译产物发行到 npm](../decisions/adr-002-npm-distribution.md)，本次不改动其结论。
- 代码审查的范围与复核见 [代码审查记录（ocr / 2026-11-27）](../queries/code-review-2026-11-27.md)。
- 权限收紧只作用于本项目新建目录与文件，不主动改写既有用户数据；不引入新的抽象层。
- 测试替身返回值改为中性哨兵，属于让断言验证「透传」而非「文案巧合」，不改变命令层行为。

## 验证方式

- `npm run typecheck`、`npm test`、`npm run verify` 全量通过。
- 对 B3：在 `tmp/` 下用真实文件写入路径验证权限位（Windows 除外）。
- 对 C3/C4：用仓库内 `yaml` 包解析校验 issue 模板；人工核对 PR 模板条目。
- 对 A1：读取 `npm test` 输出与 README 文本比对。
- 对 A2：`grep` 检查 `ci.yml` 无系统临时路径。

## 复核（2027-01-01）

- 2027-01-01 的瘦身重构（`0ec310b`）后仍成立：`vitest.config.ts` 在 `tsconfig.json` 的 `include` 中（B1）；`stateDir`/`cwd` 仍以 `0o700` 新建，`store.ts` 原子写、`pid.ts`/`lock.ts` 记录与 `daemon.ts` 日志仍为 `0o600`（B3）；`tests/fake-backend.ts` 仍返回中性哨兵（B4）。
- B2 的写法不再成立：`src/format.ts#formatToolResult` 在瘦身时合并回嵌套三元（`preview ? … : event.isError ? " 失败" : ""`），输出行为不变，属性测试 I-F1 覆盖。本页保留原验收记录；若恢复「无嵌套三元」需另开改动。
- A/C 项结论不变；README 测试数现有 21 个文件 187 项（含属性测试与不变量穷举），与 `npm test` 一致。

## 关联

- 任务清单：`task_todo/task-repo-polish.md`
- 代码：`README.md`、`.github/workflows/ci.yml`、`src/config.ts`、`src/format.ts`、`src/members.ts`、`src/store.ts`、`src/service/{pid,lock,daemon}.ts`、`tests/fake-backend.ts`、`tests/commands.test.ts`、`tsconfig.json`
- 相关页面：[pi-qqbot（本项目实现现状）](../entities/pi-qqbot.md)、[隐私扫描记录（2026-11-27）](../queries/privacy-audit-2026-11-27.md)
