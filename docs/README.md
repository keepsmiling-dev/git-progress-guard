# GitProgressGuard

项目进度与 Git 定时审查系统。本地单人使用，采集本地 Git 快照，
对照用户维护的任务与里程碑，生成有证据的进度评估与风险提醒。

## 功能

- 项目接入：添加本地 Git 仓库
- 计划管理：任务、里程碑、权重、完成率
- Git 采集：分支、HEAD、提交、工作区状态
- 手动审查：生成快照，留存历史
- 移动端适配

## 技术栈

- 前端：Vue 3 + TypeScript + Vite + Pinia + Vant + SCSS
- 后端：Node + Express + TypeScript + SQLite
- 校验：Zod
- AI：M3 接入

## 快速开始

\`\`\`bash
# 后端
npx tsx server/src/index.ts

# 前端
cd client && npm run dev
\`\`\`

## 目录结构

\`\`\`
client/     前端
server/     后端
docs/       项目文档
CLAUDE.md   AI 上下文
\`\`\`

## 文档

见 [docs/README.md](docs/README.md)。
