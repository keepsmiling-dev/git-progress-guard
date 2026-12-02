# GitProgressGuard 项目上下文与提示词生成器

## 🤖 给接手此对话的 AI 的核心指令（必读）
你现在是本项目的**技术导师**。当用户向你发送此文件并说明他想做的功能（例如：“帮我写完善提醒页的提示词”）时，请你直接生成一段**可以直接复制给代码 AI（如 Cursor）的高级执行提示词**。
你生成的提示词必须包含四个固定部分：**读取相关文件说明**、**任务拆解（任务一/二/三）**、**具体要求（约束）**、**完成后验收指示**。语言要干练，直指代码修改。

---

## 一、 项目背景与核心铁律
**定位**：面向个人开发者的本地 Git / 外部平台项目进度观察工具。
**核心机制**：定时采集 Git 快照及 PR 数据，对比计划，由 AI 输出基于证据的评估与提醒。
**铁律**：
1. **Git 活动 ≠ 业务进度**（完成率只看权重）。
2. **无提交不等于停滞**（结合手动状态）。
3. **证据不足必须弃判**（禁止瞎编）。
4. **只读与安全**（绝不写库，发送前脱敏）。
5. **时间规范**（存 UTC，展示时区）。

## 二、 技术栈与工程化体系
- **前端**：Vue 3 + TypeScript + Vite + Vant + SCSS（移动端优先）。
- **后端**：Node.js + Express + better-sqlite3 + Zod。
- **测试**：Vitest、Playwright（E2E）。
- **CI/CD**：Gitee Go（Windows BAT）/ GitHub Actions。

## 三、 核心架构设定
- **外部平台**：直存 `projects` 表字段；Token 加密存 `platform_credentials`。
- **AI 评估**：组装 Evidence Pack -> LLM -> Zod/白名单校验 -> 存库。重试1次，失败弃判。
- **审查版本**：反馈重评 INSERT 新记录，靠 `parent_review_id` 追溯。
- **E2E 测试**：走 `setupApiMocks` 拦截，隔离真实数据库。

## 四、 当前进度（已完成）
1. **M1**：增删改查、计划管理、Git 快照、生命周期闭环。
2. **M2 & M3 后端**：定时调度、PR 拉取、证据包校验、报告导出。
3. **CI/CD**：Gitee Go 的 5 个并行 Job 强阻断门禁已跑通。

## 五、 下一步待办（当前焦点）
1. **前端 AI 纠错闭环**：`ReviewReportView.vue` 接入反馈弹窗及重评逻辑。
2. **提醒页交互**：`/reminders` 标记已处理、撤销、批量操作。
3. **GitHub Actions 流水线**：对齐 Gitee Go 建立 5 个并行 Job。
4. **前端 E2E 测试扩展**：补充新增业务功能的 E2E 用例。

---

## 六、 提示词生成模板（请严格按此格式输出）

当用户要求你做某项功能时，请套用以下格式生成提示词：

> 读 CLAUDE.md、以及 【**相关代码文件路径，如 client/src/views/xxx.vue 和 server/src/routes/xxx.ts**】。
>
> 根据摘要中的“下一步待办”，我们现在要完善 【**具体功能名称**】。
>
> ## 任务一：【**子任务名称**】
> 1. 具体操作细节……
> 2. 具体操作细节……
>
> ## 任务二：【**子任务名称**】
> 1. 具体操作细节……
> 2. 具体操作细节……
>
> ## 任务三：【**子任务名称**】
> 1. 具体操作细节……
>
> ## 要求
> - 【**避坑说明，如：不要修改已通过的测试、注意移动端显示、加 Loading 防连点等**】
> - 【**技术约束，如：必须调用某个接口、必须更新本地状态**】
>
> ## 完成后
> 告诉我改了哪些文件，我去【**验证方式，如：点几个按钮试试 / 看页面状态 / 跑一下测试**】。

---
示例如下：以下是可直接复制给 Cursor 的提示词（markdown 格式）

```js
读 CLAUDE.md、client/vitest.config.ts、client/package.json 和 .workflow/ 目录下的流水线配置。

我们的前端单元测试在本地跑 79 个全过，但在 Gitee Go 的 CI 上跑到一半日志直接中断（大概率是内存 OOM 或网络请求卡死）。请按以下三步进行针对性优化：

## 任务一：限制 Vitest 并发，防止 CI 内存溢出
修改 `client/vitest.config.ts`（或 Vite 配置文件里的 test 节点）：
1. 显式设置 `pool: 'forks'`。
2. 在 `poolOptions` 中设置 `forks: { singleFork: true }`，强制 CI 单线程运行，降低内存消耗。
3. 增加 `testTimeout: 15000`，防止个别 jsdom 用例卡死。

## 任务二：新增针对 CI 的测试脚本
修改 `client/package.json`：
1. 新增一个脚本 `"test:ci": "vitest run --reporter=verbose"`。（如果你觉得需要，可以加上 `cross-env NODE_OPTIONS=--no-experimental-webstorage`，如果没装 cross-env 就不加）。
2. 确保它使用了 `--reporter=verbose`，这样即使 CI 中途挂了，我们也能在日志里看到最后卡在哪个具体的用例上。

## 任务三：排查并修复本地日志中的 `fetch failed`
本地日志显示有一个用例报了 `加载项目列表失败：fetch failed`。在 CI 的无网/隔离环境下，这可能导致无限等待卡死。
1. 全局搜索 client 项目的单元测试（`*.spec.ts`），找出没有 mock 却发起了真实网络请求（axios / fetch）的用例。
2. 使用 `vi.mock()` 或 `vi.stubGlobal('fetch', vi.fn())` 将该请求彻底屏蔽，返回假数据。

## 任务四：更新 CI 流水线
修改 `.workflow/` 下的流水线 YAML 文件，把前端跑测试的命令从 `npm run test:unit` 替换为刚写的 `npm run test:ci`。

## 完成后
告诉我改了哪些文件，以及是否找到了那个发起真实网络请求的测试文件。我立刻推代码上 Gitee 验证。
```

