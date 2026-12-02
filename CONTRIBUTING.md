# 参与贡献

pi-qqbot 是一个把 pi agent 接入 QQ 私聊与群聊的桥接服务。欢迎报缺陷、提功能与改进文档。

## 环境

- Node.js ≥ 22（vitest 5 依赖 Node 22 起才有的 `Map.groupBy`）。
- 一个 QQ 开放平台机器人（本地调试用）。

## 常用命令

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm test            # 单元测试
npm run build       # tsc → dist/
npm run verify      # typecheck + test + build，提交前跑这个
```

真实链路脚本（需要本机 pi 模型可用）：

```bash
node --import tsx tests/integration-agent.ts
node --import tsx tests/integration-reload.ts
```

## 约定

- 只改任务涉及的代码，不夹带无关重构。
- 新增行为先写会失败的测试；测试从使用方可见的接口调用，不复制业务逻辑。
- 配置唯一来源是当前工作目录的 `pi-qqbot.json`；示例见 `pi-qqbot.example.json`。真实配置、凭据与 `stateDir` 不入库。
- 临时文件放项目根 `tmp/`，不要写系统临时目录。
- 提交信息用 conventional commits：`feat|fix|docs|chore|refactor|test(scope): 中文摘要`；知识库变更用 `docs(wiki): …`。
- 每次改动后同步维护 `docs/wiki/`（模块页、决策页、log 与索引），保持页面与实现一致。

## 发布

版本号写在 `package.json`，变更记录写 `CHANGELOG.md`。推送 `v<版本>` 标签触发 `.github/workflows/release.yml`：校验版本一致 → `npm run verify` → 包内容白名单 → `npm publish --provenance` → 创建 GitHub Release。

## 安全

涉及安全的问题请按 [SECURITY.md](./SECURITY.md) 私下报告，不要开公开 issue。
