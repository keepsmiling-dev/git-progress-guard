# GitProgressGuard · 项目进度与 Git 定时审查系统

![Vue 3](https://img.shields.io/badge/Vue_3-42B883?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-unit-6E9F18?logo=vitest&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-E2E-2EAD33?logo=playwright&logoColor=white)

> **当前状态**：M1–M3 主体功能已完成，进入 M4 交付收尾（2026-12-04）。
> 当前是本地单人运行版本。详细进度与待办只维护在 [任务清单](docs/01-业务与规划/任务清单.md)。

---

## 1. 这是什么

GitProgressGuard 是一个面向个人开发者的项目进度观察工具。它定时采集本地 Git 快照，或 GitHub / GitLab / Gitee 的 PR 元数据，对照你手工维护的任务与里程碑，输出一份**带证据引用**的进度评估、风险提醒和行动建议。

每条结论都能沿着 `source_id` 回到库里的具体任务、里程碑、快照、提交或 PR，而不是停留在自然语言判断。

> **核心痛点：Git 活动不等于业务进度。**
>
> 提交数量只能说明「键盘响过」，不能说明需求被验收、里程碑在推进。一个高频提交的仓库可能只是在反复返工；一个一周没有提交的任务，也可能正在评审、查资料或等待外部依赖。

因此下面四条原则同时写进了 Prompt 和校验器：

| 原则 | 落地方式 |
| --- | --- |
| AI 基于证据 | 模型只能读一份结构化 Evidence Pack；事实结论引用的 `source_id` 必须在本轮数据里真实存在，否则整条结论无效 |
| 无提交不等于停滞 | 只有存在两次成功快照、且差异状态为 `diff` 时，模型才允许判「停滞」；任务的手动更新同样算推进 |
| 只读安全 | 本地仓库只执行只读 Git 命令；外部平台只拉 PR 元数据；Token 加密存储，外发前统一脱敏 |
| 完成只能用户确认 | AI 没有写入任务状态的字段；`已完成` 必须同时满足服务端按任务权重算出的完成率 100% |

---

## 2. 能做什么

- **项目与计划**：本地仓库 / 外部平台项目接入，启停、级联删除；里程碑与任务 CRUD、权重、完成标准、状态机。
- **只读采集**：分支、HEAD、最近提交、工作区与暂存区变更、未跟踪文件数；多条只读命令并发，带超时。
- **快照与差异**：每次审查追加一条快照；对比两次成功快照的提交、文件与计划变化；失败快照不覆盖上次成功数据。
- **定时审查**：按项目时区注册，支持每天 / 工作日 / 每周一；错过超过 24 小时自动补跑；防止补跑与到点触发并发。
- **AI 评估**：Evidence Pack → 脱敏 → LLM → Zod + 证据白名单 + 上下文一致性三道闸门；失败降级为「评估不可用」，Git 快照照常展示。
- **提醒工单**：里程碑临期 / 逾期、停滞任务、任务逾期、采集失败、未提交变更过多、AI 不可用六类规则；持久化、可搜索、可批量处理。
- **历史与纠错**：手动 / 定时 / 反馈三种触发；反馈重评只追加新报告，旧报告永不覆盖，可双向溯源。
- **报告与可视化**：结论、证据、风险、行动项；Markdown 导出；提交趋势与热力图。
- **移动端**：同一套组件，≤ 768px 切换底部导航与精简列表，触控目标 ≥ 44px。


---

## 3. 快速开始

环境要求：Node.js `^22.18.0 || >=24.12.0`，本地项目需要已初始化的 Git 仓库。

```bash
# 1. 安装依赖
npm install
cd client && npm install && cd ..

# 2. 配置环境变量
cp .env.example .env
# 至少填 LLM_API_KEY（AI 评估）和 ENCRYPTION_KEY（外部平台 Token）
# 注意：ENCRYPTION_KEY 一旦更换，已保存的平台 Token 密文将无法解密，
# 需要到「设置 → 平台集成」重新保存 Token；备份数据库时务必同时保留 .env

# 3. 启动后端（终端 1）
npx tsx server/src/index.ts

# 4. 启动前端（终端 2）
cd client && npm run dev

# 或者：生产方式单进程启动（先构建前端，再由后端托管 client/dist）
npm run start
# 启动完成后自动打开 http://localhost:3000
# 不想自动打开时：OPEN_BROWSER=0 npm run start（Windows cmd 用 set OPEN_BROWSER=0）
```

- 开发态前端：http://localhost:5173
- 开发态后端：http://localhost:3000
- 生产态入口：http://localhost:3000（前端与 API 同源，支持深层路由刷新，启动后自动打开浏览器）
- 数据库：`server/data.db`，由 `db.ts` 首次启动自动创建

Windows 下也可以双击根目录的 `start.bat`：自动检查 Node、按需安装依赖、
构建前端并启动服务。

> 如果 `npx tsx` 在当前 Windows shell 下不可用，直接用
> `node node_modules/tsx/dist/cli.mjs server/src/index.ts`。
> 完整环境说明、数据库位置、E2E 与 CI 操作见 [开发者指南](docs/开发者指南.md)。

---

## 4. 当前状态

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| **M1 可观测** | 项目 / 计划管理、Git 采集、手动审查、总览与详情、移动端基础 | ✅ 已封板 |
| **M2 自动审查** | 定时任务、快照差异、规则提醒、审查历史、错误恢复、项目启停 / 删除 | ✅ 已封板 |
| **M3 AI 评估** | Evidence Pack、结构化输出、Zod + 白名单、纠错重评、脱敏、外部平台、报告导出 | ✅ 主体完成 |
| **M4 交付收尾** | 8 个验收场景、一键启动、数据备份说明、文档对齐 | 🚧 进行中 |
| M2.5 远程 clone | 支持输入远程 URL 后台抓取 | ❌ 已取消，由外部平台接入取代 |

具体待办、验收清单和已完成的细项以 [任务清单](docs/01-业务与规划/任务清单.md) 为准。本 README 不再重复记录进度。

---

## 5. 已知限制

| 项 | 现状 |
| --- | --- |
| 使用形态 | 本地单人运行，无登录与权限；默认监听全部网卡，**不要直接暴露到公网** |
| AI 数据范围 | 本期不采集代码内容与远端状态，FR-10 仅覆盖计划与 Git 元数据：`share_plan` / `share_git_meta` 已真正裁剪（含外部 PR）；`share_code_content` / `share_remote_status` / Ollama 未接入，界面禁用并保存归一化；两个都关时跳过 AI 评估 |
| 历史保留 | 项目级 `retention_days`：0 永久保留，新建项目默认 90 天；老项目升级后为 0，需在设置页主动开启。每日及启动时清理超期快照，最新快照与最新成功快照始终保留（2026-12-08 决策） |
| 修改记录 | 只保留最后更新时间和完成来源，没有逐次修改审计（2026-12-07 决策） |
| Ollama | 仅预留枚举，未实现；界面禁用，保存时归一化为 API Key |
| 外部平台 | 只拉 PR 元数据；不采集 CI 状态、代码与提交，外部项目不执行 git。`ENCRYPTION_KEY` 变更后已有 Token 密文不可解密，会标记「凭据已失效，请重新保存」，需到设置页重新授权 |
| 交付形态 | 开发态两进程；交付态由后端单进程托管 `client/dist`，前端与 API 同源，无 PWA |
| 测试 | 后端行覆盖率约 36%；真实调用模型的 AI 评测默认 skip，需手动开启 |

更完整的技术边界见 [系统架构与数据流图](docs/系统架构与数据流图.md) 第 6 节。

---

## 6. 技术栈与结构

**前端** Vue 3 + TypeScript + Vite + Vue Router + Pinia + Vant + SCSS  
**后端** Node.js + Express + TypeScript + better-sqlite3 + Zod + node-cron  
**测试** Vitest（单测）+ Playwright（E2E）　**CI** Gitee Go（5 Job 并行 + 汇总门禁）

```text
GitProgressGuard/
├── client/                 # Vue 前端：views / components / api / stores / e2e
├── server/                 # Express 后端：routes / git / external / agent / jobs / security
├── docs/                   # 业务规划、架构设计、开发指南、决策记录
├── .workflow/              # Gitee Go 流水线
├── scripts/                # 依赖安全审计
├── CLAUDE.md               # 给 AI 的项目上下文
└── README.md               # 本文件
```

---

## 7. 测试与 CI

```bash
npm run type-check          # 后端类型检查
npm run test:server         # 后端单测
npm run test:coverage       # 后端单测 + 覆盖率

cd client
npm run type-check          # 前端类型检查
npm run test:ci             # 前端单测
npm run test:e2e            # Playwright（自动拉起前后端）
```

- 流水线：`.workflow/ci.yml`，质量检查、安全审计、后端测试、前端构建、移动端 E2E 五个并行 Job，任一项失败即整条红灯。
- 依赖审计：`npm run audit:security`，High / Critical 阻断，豁免需写明原因和到期日。
- AI 行为评测：`RUN_AI_EVAL=true npm run test:eval`，真实调用模型，默认不在 CI 跑。

---

## 8. 文档地图

| 文档 | 负责什么 | 状态 |
| --- | --- | --- |
| [需求文档](docs/01-业务与规划/需求文档.md) | 功能范围、验收标准 | 🔒 冻结，验收依据 |
| [任务清单](docs/01-业务与规划/任务清单.md) | **项目进度的唯一真相源** | 现行 |
| [数据模型](docs/02-架构与设计/数据模型.md) | 表结构、字段约束、迁移规则 | 现行 |
| [接口清单](docs/02-架构与设计/接口清单.md) | 所有 REST 接口与状态 | 现行 |
| [Agent 设计规范](docs/02-架构与设计/Agent设计规范.md) | Evidence Pack、输出 Schema、校验与防幻觉 | 现行 |
| [外部接入规范](docs/02-架构与设计/外部接入规范.md) | 平台适配器、字段约定、安全底线 | 现行 |
| [开发者指南](docs/开发者指南.md) | 安装、启动、数据库、E2E、CI 排障 | 现行 |
| [系统架构与数据流图](docs/系统架构与数据流图.md) | 整体链路、时序图、模块分层、技术边界 | 现行（参考资料） |
| [决策记录](docs/决策记录.md) | 技术选型与变更原因 | 只追加 |
| [项目排期文档](docs/archive/项目排期文档.md) | 2026-10 的历史排期 | 📦 历史，仅作复盘 |

**维护约定**：进度只改任务清单；表结构只改数据模型；接口只改接口清单；决策只追加决策记录。同一件事不写第二遍。
