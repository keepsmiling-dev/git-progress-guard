# GitProgressGuard

项目进度与 Git 定时审查系统。本地单人使用，采集本地 Git 快照，
对照任务与里程碑，生成有证据的进度评估与风险提醒。

> 状态：开发中。当前处于 M1 可观测阶段，项目接入与计划管理已完成。

## 已完成

- 项目接入：添加本地 Git 仓库、连接检查
- 计划管理：任务与里程碑的增删改查、按权重算完成率
- Git 采集：分支、HEAD、提交、工作区状态
- 手动审查：生成快照，留存历史
- 总览、详情、Git 审查、设置页面

## 开发中

- 移动端适配
- 添加项目的后续步骤

## 规划中

- M2 自动审查：定时任务、快照差异、规则提醒
- M3 AI 评估：Evidence Pack、结构化输出、纠错
- M4 稳定发布：PWA、性能、验收

## 技术栈

- 前端：Vue 3 + TypeScript + Vite + Pinia + Vant + SCSS
- 后端：Node + Express + TypeScript + SQLite

## 快速开始

后端：

    npx tsx server/src/index.ts

前端：

    cd client && npm run dev

## 文档

见 [docs/README.md](docs/README.md)。