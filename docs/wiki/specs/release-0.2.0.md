---
title: 发布 0.2.0（npm 与 GitHub Release）
type: spec
tags: [发布, npm, release, 0.2.0]
created: 2026-12-03
updated: 2026-12-03
status: active
---

# 发布 0.2.0（npm 与 GitHub Release）

## 问题陈述

v0.1.4 之后累计了多项用户可见改动（群聊图片入站、群聊即时回执、附件提示、下载失败反馈、被动回复额度降级可观测、权限收紧），需要发布为新版本并同步 npm 与 GitHub Release。

## 验收标准

- 版本号：`package.json`、README 快速开始示例、CHANGELOG 三者一致为 `0.2.0`。
  - 成功：三处均为 0.2.0；失败：任一遗漏仍写 0.1.4。
- npm：`pi-qqbot@0.2.0` 在 registry 可见、`latest` 指向 0.2.0，干净目录安装后 `pi-qqbot version` 返回 `pi-qqbot v0.2.0`。
  - 失败：npm 被 2FA 暂存（registry 不可见）；版本号不可复用。
- GitHub Release：`v0.2.0` 存在，说明取自 CHANGELOG 的 0.2.0 段落，tag 与 `package.json` 一致。
- CI：推 tag 触发的 Release 工作流成功。
- 包内容：不含 `src/`、`tests/`、真实 `pi-qqbot.json`。

## 设计决策

- 版本号取 `0.2.0`：含新增功能（群聊图片入站、即时回执），按语义化版本递增 minor。
- 复用既有 `.github/workflows/release.yml`：推 `v*` 标签触发，自动校验版本一致、`npm run verify`、包内容白名单、`npm publish --provenance`、回查可见性、创建 Release。
- CHANGELOG 采用 Keep a Changelog，按 新增 / 修复 / 安全 / 内部 分类。

## 验证方式

- 本地：`npm run verify`；`npm pack --dry-run` 核对包内容。
- 远端：`npm view pi-qqbot@0.2.0 version`；`gh release view v0.2.0`；干净目录安装实测。

## 发布结果（2026-12-03）

- npm：`pi-qqbot@0.2.0` 可见，`latest` 指向 0.2.0；干净目录安装后 `pi-qqbot version` 返回 `pi-qqbot v0.2.0`。
- GitHub Release：`v0.2.0` 为 Latest，说明取自 CHANGELOG 的 0.2.0 段落。
- CI：Release 工作流 2m19s 成功（npm publish + 可见性回查 + Release）。

## 关联

- 任务清单：`task_todo/task-release-0.2.0.md`
- 相关页面：[ADR-002 以编译产物发行到 npm](../decisions/adr-002-npm-distribution.md)、[pi-qqbot（本项目实现现状）](../entities/pi-qqbot.md)
