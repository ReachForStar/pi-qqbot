---
title: 知识库索引
type: index
tags: [索引]
created: 2026-11-27
updated: 2027-01-01
status: active
---

# 知识库索引

项目 `pi-qqbot` 的知识沉淀。查询优先用 `qmd search` / `qmd query`，索引见本页。

## entities

- [pi-qqbot（本项目实现现状）](entities/pi-qqbot.md) —— 模块划分、配置面、已验证与未验证事项、设计取舍
- [dsh-qqbot](entities/dsh-qqbot.md) —— QQ Bot 接入 DeepSeek Harness 的官方插件：仓库事实、模块划分、会话模型、配置面、版本轨迹
- [tencent-connect 组织](entities/tencent-connect-org.md) —— 13 个仓库全景、三代技术线、与 openclaw-qqbot 的对比
- [pi（@earendil-works/pi-coding-agent）接入面](entities/pi-coding-agent.md) —— SDK / RPC / 扩展三种边界、会话事件、创建选项、审批机制、实机探测结果

## concepts

- [QQ Bot 渠道插件模式](concepts/qqbot-channel-plugin.md) —— 入站翻译 / 会话映射 / 出站订阅 / 能力映射 / 凭据绑定 / 宿主漂移收口

## sources

- [dsh-qqbot README 总结](sources/dsh-qqbot-readme.md)
- [tencent-connect 组织仓库快照](sources/tencent-connect-org-snapshot.md)
- [dsh-qqbot 活跃 fork 调研](sources/dsh-qqbot-forks-survey.md) —— 17 个活跃 fork 的主题分布、13 条可借鉴功能与落点排序

## decisions

- [ADR-001 pi agent 接入 QQ Bot 的桥接方案](decisions/adr-001-pi-qqbot-channel-bridge.md) —— 选定进程内 SDK 桥接，扩展只做工具与权限门；含模块划分、关键 API 与风险
- [ADR-002 以编译产物发行到 npm](decisions/adr-002-npm-distribution.md) —— `tsc` 构建到 `dist/`、`bin` 薄封装、`files` 白名单、配置跟 cwd

## specs

- [提速 100 倍、瘦身一半、历史缺陷属性化与隐式不变量](specs/100x-slim-property-invariants.md) —— 性能基准与索引缓存、src 行数减半、缺陷属性矩阵、不变量与反例；含实施结果
- [发布 0.2.1（npm 与 GitHub Release）](specs/release-0.2.1.md) —— 版本号取 0.2.1、四处版本一致、CHANGELOG 分类与远端验证方式；含发布结果
- [发布 0.2.0（npm 与 GitHub Release）](specs/release-0.2.0.md) —— 版本一致性、npm 可见性、Release 说明与包内容白名单
- [QQ 入站验证（图片入站、群聊门控、被动回复窗口）](specs/qq-inbound-verification.md) —— 群聊图片直发被门控丢弃与引用取证验证
- [仓库完善（文档一致性、代码质量遗留、治理文件）](specs/repo-polish-2026-12-03.md) —— A 文档/CI 一致性、B 代码质量 low 项、C 治理文件的验收与验证

## queries

- [隐式不变量、证明与反例（2027-01-01）](queries/invariants-2027-01-01.md) —— 26 个模块的不变量清单、4+2 个修复反例、模型检查与属性测试位置
- [历史缺陷 → 属性测试矩阵](queries/defect-property-matrix.md) —— 30 条历史缺陷的修复要点、属性/模型检查或非属性化原因
- [代码审查记录（ocr / 2026-11-27）](queries/code-review-2026-11-27.md) —— 37 条意见的复核结果、需修问题排序、判定有误的条目
- [群聊图片入站根因与引用取图解法](queries/qq-image-inbound.md) —— 纯图片消息被 mentionGate 丢弃；quote-ref 引用取图；含 debug 排查
- [隐私扫描记录（2026-11-27）](queries/privacy-audit-2026-11-27.md) —— 公开仓库的凭据/openid/本机痕迹扫描结果与未处理项
