---
title: 发布 0.2.1（npm 与 GitHub Release）
type: spec
tags: [发布, npm, release, 0.2.1]
created: 2027-01-01
updated: 2027-01-01
status: active
---

# 发布 0.2.1（npm 与 GitHub Release）

## 问题陈述

v0.2.0 之后合并了一批用户可见改动与内部重构（`0ec310b` 提速百倍并精简源码、`7214456` 属性测试与不变量穷举、`81f84ee` / `2b9f878` 文档），版本号仍是 0.2.0，npm 与 GitHub Release 均停在 0.2.0。需要发布为新版本并同步 npm 与 GitHub Release。

## 验收标准

- 版本号：`package.json`、`package-lock.json` 根版本、README 快速开始示例、CHANGELOG 新增条目四者一致为 `0.2.1`。
  - 成功：四处均为 0.2.1；失败：任一遗漏仍写 0.2.0。
  - 边界：CHANGELOG 的对比链接区补 `[0.2.0]`、`[0.2.1]` 引用定义。
- npm：`pi-qqbot@0.2.1` 在 registry 可见、`dist-tags.latest` 指向 0.2.1；干净目录 `npm install pi-qqbot@0.2.1` 后 `pi-qqbot version` 返回 `pi-qqbot v0.2.1`。
  - 失败：npm 被 2FA 暂存（registry 不可见）；版本号不可复用。
- GitHub Release：`v0.2.1` 存在，说明取自 CHANGELOG 的 0.2.1 段落，tag 与 `package.json` 一致。
- CI：推 `v0.2.1` 标签触发的 Release 工作流成功（含 npm publish 与 GitHub Release 两步）。
- 包内容：`npm pack --dry-run` 含 `dist/cli.js`、`bin/pi-qqbot.js`、`LICENSE`、`CHANGELOG.md`，不含 `src/`、`tests/`、真实 `pi-qqbot.json`。
- 本地：`npm run verify`、`npm run bench`、`scripts/check-package-meta.sh` 全绿。

## 设计决策

- 版本号取 `0.2.1`：0.2.0 之后无新增功能，只有缺陷修复、性能提升与内部重构，按仓库既有惯例（0.1.1→0.1.4 均为修复补丁）递增 patch。
- 复用既有 `.github/workflows/release.yml`：推 `v*` 标签触发，自动校验版本一致、`npm run verify`、包内容白名单、元数据校验、从 CHANGELOG 抽段落、`npm publish --provenance`、回查可见性、创建 Release。本机 `npm whoami` 返回 401，不本地上传。
- CHANGELOG 采用 Keep a Changelog，按 新增 / 修复 / 性能 / 内部 分类；用户可见的修复优先，性能与测试数据来自规格页实施结果。

## 变更范围（0.2.0..HEAD）

- 修复：围栏代码块分片超限、会话重置期间到达的消息拿到已销毁后端、中止轮把 `[表情:名字]` 标记原样发给用户、被动回复额度窗口过期后计数不归零、网关旧 turn 收尾误删新 turn、`scripts/restart.sh` 指向不存在入口。
- 性能：`Members.isMember` O(1)、`MappingStore.get` 内存缓存、消息热路径 148 µs → 0.86 µs。
- 内部：`src/**` 3039 → 1360 行；新增 fast-check 属性测试与有界穷举模型检查；`npm run bench`。

## 验证方式

- 本地：`npm run verify`；`npm run bench`；`npm pack --dry-run`；`bash scripts/check-package-meta.sh`。
- 远端：`gh run list` 看 Release 工作流；`npm view pi-qqbot@0.2.1 version` 与 `npm view pi-qqbot dist-tags`；`gh release view v0.2.1`；`tmp/` 干净目录安装实测。

## 发布结果（2027-01-01）

- 提交与标签：`7ca0625`（chore 发布 0.2.1：package.json、package-lock.json、README、CHANGELOG）、`0956ec1`（wiki 发布规格，tag `v0.2.1`）。
- 本地：`npm run verify` 通过（21 文件 187 项 + build）；`npm run bench` PASS（组合热路径 148 → 0.854 µs，173.3x；`isMember` 0.027 µs；`MappingStore.get` 0.018 µs）；`npm pack --dry-run --json` 58 个文件，无 `src/`、`tests/`、真实 `pi-qqbot.json`，也无旧构建残留（先删 `dist/` 重建）；`scripts/check-package-meta.sh` 通过；`node dist/cli.js version` 输出 `pi-qqbot v0.2.1`。
- CI：Release 工作流 53161906349（`v0.2.1`）3m00s 全部步骤 success；main 上 `0956ec1` 的 CI 成功（前一个 `7ca0625` 的 CI 被后续 push 的 concurrency 取消，非失败）。
- npm：`npm view pi-qqbot@0.2.1 version` → `0.2.1`；`dist-tags.latest` → `0.2.1`。
- GitHub Release：`v0.2.1` 为 Latest，说明取自 CHANGELOG 的 0.2.1 段（修复 / 性能 / 内部）。
- 干净目录安装：`tmp/release-0.2.1-install` 安装 `pi-qqbot@0.2.1` 后 `pi-qqbot version` → `pi-qqbot v0.2.1`；包内只有 `bin`、`dist`、`CHANGELOG.md`、`LICENSE`、`package.json`、`pi-qqbot.example.json`、`README.md`，`dist` 无旧 `service-cli` 残留。

## 关联

- 任务清单：`task_todo/task-release-0.2.1.md`
- 相关页面：[发布 0.2.0](release-0.2.0.md)、[提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量](100x-slim-property-invariants.md)、[ADR-002 以编译产物发行到 npm](../decisions/adr-002-npm-distribution.md)、[pi-qqbot（本项目实现现状）](../entities/pi-qqbot.md)
