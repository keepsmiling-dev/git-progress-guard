# GitProgressGuard

项目进度与 Git 定时审查系统。本地单人使用，采集本地 Git 快照，
对照任务与里程碑，生成有证据的进度评估与风险提醒。

> 状态：M1 已完成，M2 自动审查收尾中（只剩错误恢复）。

## 已完成

- 项目接入、任务管理、里程碑管理
- 完成率统计
- Git 采集（分支、HEAD、提交、工作区状态）
- 手动审查、快照留存
- 总览页、详情页、Git 审查页、设置页、添加项目页
- 移动端适配

## 开发中

- M2 自动审查：定时任务、快照差异、规则提醒、审查历史已完成；错误恢复待做

## 规划中

- M3 AI 评估：Evidence Pack、结构化输出、Zod 校验、纠错、脱敏
- M4 稳定发布：PWA、移动端打磨、8 个验收场景

## 技术栈

- 前端：Vue 3 + TypeScript + Vite + Pinia + Vant + SCSS
- 后端：Node + Express + TypeScript + SQLite

## 快速开始

后端：

    npx tsx server/src/index.ts

前端：

    cd client && npm run dev

## 文档

见 [CLAUDE.md](../CLAUDE.md) 第十二节的文档索引。