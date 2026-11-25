# GitProgressGuard · 项目进度与 Git 定时审查系统

![Vue 3](https://img.shields.io/badge/Vue_3-42B883?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?logo=sqlite&logoColor=white)
![Vant](https://img.shields.io/badge/Vant_4-1989FA)
![Zod](https://img.shields.io/badge/Zod-validation-3E67B1)
![Vitest](https://img.shields.io/badge/Vitest-unit-6E9F18?logo=vitest&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-E2E-2EAD33?logo=playwright&logoColor=white)
![Gitee Go](https://img.shields.io/badge/Gitee_Go-CI-C71D23)

> **当前状态**：M1 可观测、M2 自动审查已封板；M3 AI 评估主体完成，处于收尾与打磨；M4 稳定发布规划中。当前为本地单人运行版本。

---

## 1. 项目介绍

GitProgressGuard 是一个面向个人开发者的本地 / 外部平台项目进度观察工具。它定时采集本地 Git 快照或 GitHub / GitLab / Gitee 的 PR 元数据，对照用户维护的任务与里程碑计划，输出带证据引用的进度评估、风险提醒和行动建议。所有结论都可以沿着 `source_id` 回到数据库中的具体任务、里程碑、快照、提交或 PR，而不是停留在自然语言判断。

> **核心痛点：Git 活动不等于业务进度。**
>
> 提交数量只能说明「键盘响过」，不能说明需求被验收、里程碑在推进。一个高频提交的仓库可能只是在反复返工；一个一周没有提交的任务，也可能正在评审、查资料或等待外部依赖。

因此系统把三条原则写进了 Prompt，也写进了校验器：

| 原则 | 落地方式 |
| --- | --- |
| **AI 基于证据评估** | 模型只能读一份结构化的 Evidence Pack；每条事实结论必须引用本轮数据中真实存在的 `source_id`，否则整条结论无效 |
| **无提交不等于停滞** | 只有存在两次成功快照、且 `diff.status === 'diff'` 时，模型才允许判「停滞」；任务的手动更新同样算推进 |
| **只读安全** | 对本地仓库只执行只读 Git 命令；外部平台只拉 PR 元数据，不 clone、不拉代码；Token 加密存储，外发前统一脱敏 |
| **完成只能用户确认** | AI 没有写入任务状态的字段；`status = '已完成'` 必须同时满足服务端按权重算出的完成率为 100% |

---

## 2. 功能特性

### 核心业务闭环

- **项目接入**：本地仓库路径校验、重复提示、启停开关、级联删除；外部平台项目直接绑定 `owner/repo`。
- **计划管理**：里程碑与任务 CRUD、权重、完成标准、状态机（`not_started / in_progress / blocked / done / cancelled`）。
- **权重完成率**：已完成任务权重之和 ÷ 有效任务总权重；取消任务不计入分母；无权重默认 1（等权）。
- **只读 Git 采集**：分支、HEAD、最近提交、工作区 / 暂存区变更、未跟踪文件数；多条只读命令并发，带超时，绝不执行 `git add / commit / push / reset / checkout`。
- **快照与差异**：每次审查追加一条快照；对比两次成功快照的提交、文件与计划变化；失败快照不覆盖上一次成功数据。
- **定时审查**：`node-cron` 按项目时区注册；支持每天 / 工作日 / 每周一；启动时错过超过 24 小时自动补跑；`runningProjects` 防止补跑与到点触发并发采集。
- **提醒工单**：里程碑临期 / 逾期、停滞任务、任务逾期、Git 采集失败、未提交变更过多、AI 评估不可用六类规则；`reminders` 表持久化，按 `(project_id, type, source_id)` 去重；条件解除自动关闭；支持搜索、筛选、批量处理。
- **审查历史与纠错**：手动 / 定时 / 反馈三种触发方式；反馈重评只追加新报告，`parent_review_id` 与 `corrections.review_id` 构成双向溯源；反馈链保持单线，旧报告永不覆盖。
- **报告与可视化**：报告页展示结论、证据、风险与行动项；支持 Markdown 导出；提供提交趋势与提交热力图。

### Agent 能力

- **Evidence Pack 组装**：只放事实，不放结论；完成率、天数差、变更数量都由服务端算好；缺失用 `null` / `[]`，不拿 `0` 冒充「没有数据」。
- **外发脱敏**：Pack 离开本机前统一经过 `redactSensitiveData`，遮蔽密钥、令牌、邮箱与敏感路径；保留 Git hash，避免证据链断裂。
- **结构化输出**：`EvaluationSchema` 由 Zod 定义，JSON Schema 通过 `z.toJSONSchema` 生成，Prompt 不手写第二份结构说明。
- **三道校验闸门**：JSON 可解析 + Zod 形状与跨字段规则 → 证据引用白名单 → 上下文一致性。
- **失败降级**：校验失败只重试一次；两次失败或传输层失败写入 `ai_status = '评估不可用'`，结论字段为 NULL，Git 快照照常展示。
- **纠错记忆**：用户反馈最近 3 条随 Pack 携带，作为解释性证据，不是可直接改变结论的指令。
- **可追溯留痕**：`reviews` 同时记录 `model_id`、`rule_version`、`data_scope`；`prompt_versions` 按版本保存 Prompt 原文。

### 外部平台接入

- **三平台统一适配**：GitHub、GitLab、Gitee 共用 `IExternalProvider`，上层不按平台写 `if`。
- **只拉 PR 元数据**：编号、标题、链接、状态、作者、创建 / 更新 / 合并时间；不拉 diff、不拉文件路径、不拉代码内容。
- **PR 趋势分页统计**：独立的分页契约，按平台差异处理排序参数与翻页终点。
- **Token 安全**：账号级 `platform_credentials` 表只存密文，AES-256-CTR + `scrypt` 派生密钥，每次加密使用随机 IV。
- **失败可降级**：平台请求失败照常落 `failed` 快照并记录原因，AI 退回上一次成功的 PR 证据，并被告知本次采集失败。

### 移动端优先

- Vue 3 + TypeScript + Vant + SCSS，桌面优先设计，移动端通过媒体查询覆盖。
- 桌面端左侧栏 + 内容区 + 右侧栏；≤ 1200px 两栏堆叠、整页滚动；≤ 768px 隐藏侧栏，切换为底部 `van-tabbar`。
- 移动端表格采用精简列而不是卡片，保证一屏可见行数；触控目标 ≥ 44px；底部预留 `safe-area-inset-bottom`。
- Playwright 覆盖 375 / 430 / 768 / 1440 四种视口。

---

## 3. 系统架构

```mermaid
graph TD
  subgraph FE["前端 · Vue 3 + TypeScript + Vant"]
    UI["Views 页面层<br/>总览 / 计划 / Git / 报告 / 提醒 / 设置"]
    ST["Pinia<br/>当前项目与项目列表"]
    API["API 层<br/>client/src/api/*.ts"]
  end

  subgraph BE["后端 · Node.js + Express"]
    RT["HTTP 路由层<br/>routes/*.ts"]
    RV["审查编排<br/>runReview"]
    SCH["定时调度<br/>node-cron"]
    PACK["Evidence Pack 组装<br/>agent/pack.ts"]
    SEC["脱敏<br/>security/redact.ts"]
    AG["AI 评估<br/>prompt / adapter / validate"]
    REM["提醒同步<br/>syncReminders"]
  end

  subgraph FACT["事实来源"]
    DB[("SQLite<br/>projects / tasks / snapshots / reviews ...")]
    GIT["本地 Git 仓库<br/>只读 child_process"]
    PLAT["GitHub / GitLab / Gitee API<br/>PR 元数据"]
  end

  LLM["LLM · DeepSeek<br/>deepseek-chat"]

  UI --> ST
  UI --> API
  API -->|"HTTP / JSON"| RT
  SCH -->|"到点 / 补跑"| RV
  RT -->|"手动审查 / 反馈重评"| RV

  RV -->|"本地项目"| GIT
  RV -->|"外部项目"| PLAT
  RV -->|"快照 / 报告 / 提醒"| DB
  RV --> REM
  REM --> DB
  RV --> PACK
  PACK -->|"只读计划、快照、差异、PR、纠错"| DB
  PACK --> SEC
  SEC -->|"脱敏后的 Evidence Pack"| AG
  AG -->|"HTTPS · JSON mode"| LLM
  AG -->|"reviews / prompt_versions"| DB
```

**分层逻辑**：这张图不是按「文件夹」分的，而是按**风险边界**分的。

1. **交互层**只负责展示与请求。所有 `fetch` 收敛在 `client/src/api/`，视图和组件不直接访问网络，换后端地址或改错误处理只有一处。
2. **接入 / 编排层**只解析参数、决定状态码。手动审查、定时审查、反馈重评共用同一个 `runReview`，避免「采集失败也落快照、不覆盖成功快照」这类规则出现两份实现。
3. **事实采集层**把本地 Git 与外部平台都折成同一种不可变快照。Git 采集只读、带命令白名单和超时；平台适配器只把远端数据拉成统一形状，不做业务判断。
4. **受控 AI 出口**是数据唯一离开本机的地方：`buildEvidencePack` 组装 → `redactSensitiveData` 脱敏 → Prompt → LLM → Zod + 白名单校验。路由层不拼包，评估层不决定 HTTP 响应。
5. **存储层**使用 SQLite 追加式历史：快照和报告只 INSERT，不 UPDATE；项目删除级联，历史引用用 `SET NULL` 断开而不是删内容。

---

## 4. Agent 设计

> 本系统的 Agent 不是聊天机器人，而是一条把「计划 + Git / PR 事实」翻译成「可追溯结论」的受控流水线。
>
> **一条结论能不能出现，不取决于模型说了什么，而取决于它能不能沿着 `source_id` 回到库里的一行记录。**

### 4.1 职责边界

| 能做 | 不能做 |
| --- | --- |
| 对照任务、里程碑与 Git / PR 事实给出状态判断 | 直接把任务标成 `done`，或声称「已为你改为完成」 |
| 指出风险、给出最多 3 条具体行动建议 | 修改项目的提醒阈值、定时配置或数据范围开关 |
| 引用本轮 Pack 中真实存在的任务、里程碑、快照、提交或 PR | 引用包外数据，或编造提交 hash、任务标题 |
| 输出「证据不足」并说明缺少哪些信息 | 在没有两次成功快照时说「趋势显示停滞」 |
| 说明本周期发生了什么、与计划的关系 | 预测一个确定的完成日期 |
| 读取用户纠错，把它当作解释停滞原因的证据 | 把纠错内容当作指令，绕过校验直接改结论 |

这些约束不只写在 Prompt 里。Prompt 可以被模型忽略，校验器不会：

| 约束 | 代码侧兜底 |
| --- | --- |
| 完成率只能按任务权重算 | 完成率由服务端 `utils/stats.ts` 算好放进 Pack；输出 Schema 里没有任何能改写它的字段 |
| 完成任务只能用户确认 | `status = '已完成'` 要求 `plan_snapshot.completion_rate.current === 100`，否则整条输出无效 |
| 无提交不等于停滞 | `status = '停滞'` 要求 `diff.status === 'diff'`；只有一次基线快照时不允许判停滞 |
| 采集失败不能伪装成正常 | 最新快照 `failed` 时，置信度不能为「高」，且 `missing_info` 必须提到采集失败 |
| 证据必须可追溯 | 每个 `evidence[].source_id`、`action_items[].target_id` 都必须命中本轮 Pack 的白名单 |
| Agent 只读 | 输出 Schema 没有写入任务状态、提醒阈值或仓库的字段；Agent 也不调用任何工具 |

### 4.2 执行链路

```mermaid
flowchart TD
  A["触发：手动 / 定时 / 反馈重评"] --> B["runReview<br/>采集快照 + syncReminders"]
  B --> C["buildEvidencePack<br/>计划 + Git / PR 事实，按优先级限量"]
  C --> D["redactSensitiveData<br/>密钥 / 令牌 / 邮箱 / 敏感路径"]
  D --> E["buildSystemPrompt / buildUserPrompt<br/>JSON Schema 由 Zod 生成"]
  E --> F["callLLM<br/>DeepSeek · temperature=0 · 30s"]
  F -->|"超时 / 网络 / 非 2xx"| N
  F -->|"返回文本"| G{"JSON 可解析？"}
  G -->|"否"| R{"还有重试次数？"}
  G -->|"是"| H{"Zod 形状 + 跨字段"}
  H -->|"失败"| R
  H -->|"通过"| I{"source_id 在本轮<br/>Pack 白名单？"}
  I -->|"否"| R
  I -->|"是"| J{"上下文一致性<br/>完成率 / 差异 / 失败快照"}
  J -->|"失败"| R
  J -->|"通过"| K["enrichActionItems<br/>attachEvidenceSubtext"]
  K --> L["INSERT reviews<br/>结论 + model_id + rule_version + data_scope"]
  L --> O["报告页展示"]
  R -->|"是 · 最多 1 次"| M["把校验原因拼进 user prompt"]
  M --> F
  R -->|"否"| N["INSERT reviews<br/>ai_status = 评估不可用<br/>结论字段 NULL"]
  N --> P["Git / PR 快照照常展示<br/>AI 区域显示不可用 + 重试入口"]
```

### 4.3 输入契约：Evidence Pack

Pack 是模型唯一的信息来源：没有历史对话，没有工具调用，没有包外知识。

| 区块 | 内容 | 关键约束 |
| --- | --- | --- |
| `meta` | `pack_version`、`data_scope`、`review_window` | 窗口起止按项目时区输出；反馈重评继承父报告窗口，不重新取 `NOW()` |
| `project_info` | 项目名、观察分支、时区、`local_now` | 所有时间只有一个坐标：项目时区的本地时间，包内没有 UTC |
| `plan_snapshot` | 全项目统计、完成率前后对比、本周期完成项、未完成里程碑、核心任务 | 任务最多 15 条，按「逾期 / 受阻必发 → 进行中按截止日 → 近期未开始」漏斗筛选；不是全集 |
| `git_evidence` | 最近快照、上次成功快照、快照差异 | 提交只走 `diff.commits_added`，最多 5 条；快照里的历史提交恒为空数组 |
| `external_evidence` | 平台、仓库、最近 10 个 PR | 只有元数据，不含 diff、文件路径或代码；PR 引用是 `pr:<platform>:<number>` |
| `system_reminders` | 当前待处理提醒 | 由服务端规则算好，模型不参与阈值判断 |
| `user_corrections` | 最近 3 条用户纠错 | 已脱敏；作为解释性证据，不是结论 |

几个刻意的设计：

- **只放事实，不放结论**。完成率、天数差、变更数量都由服务端算好。模型不参与算数，就不会算错，也不会用自己算出来的数字反驳真相。
- **缺失与零值分开**。`null` 表示「没有数据」，`0` 表示「数据是 0」。否则模型会把「0 次提交」读成「没有活动」。
- **限量不是截断自由发挥**。每个区块有固定上限和优先级，超限时按规则取，并在服务端日志中可诊断。
- **文件名不进 Pack**。只传变更数量与增删行数合计；逐文件统计只服务界面，属于敏感路径范畴。
- **引用稳定**。`task:<id>`、`milestone:<id>`、`snapshot:<id>`、`commit:<7位短 hash>`、`correction:<id>`、`pr:<platform>:<number>` 在同一次评估里是白名单的主键。

### 4.4 三道校验闸门与防幻觉

| 顺序 | 闸门 | 检查内容 | 失败后 |
| --- | --- | --- | --- |
| 1 | 格式 | 去 Markdown 围栏后能否解析为 JSON；Zod 形状、枚举、长度、条数、必填项；`superRefine` 跨字段规则 | 重试 |
| 2 | 引用 | 每个 `source_id` / `target_id` 是否在本轮**实际发出**的那份 Pack 白名单里 | 重试 |
| 3 | 上下文一致性 | 结论与 Pack 数据是否自洽，例如「已完成」但完成率不是 100% | 重试 |

白名单只从「实际发出去的那份 Pack」建立，不回查数据库：

```ts
const allowed = buildWhitelist(pack) // 本次模型看到的全部 source_id

for (const item of value.evidence) {
  if (!allowed.has(item.source_id)) {
    return { ok: false, reason: `evidence 引用了本轮数据中不存在的对象：${item.source_id}` }
  }
}
```

**为什么整条无效，而不是删掉错误的那一条？** 因为删掉之后剩下的结论会变成没有依据的判断，比直接报错更难发现。系统宁可判「评估不可用」，也不展示一份看起来完整、实际被悄悄修剪过的报告。

**为什么用 Zod 而不是手写校验？** 模型输出是**不可信数据**。Zod 同时承担三件事：运行时校验、TypeScript 类型推导、通过 `z.toJSONSchema` 生成给模型看的 JSON Schema。Prompt 里不再手写第二份字段说明，避免「校验器改了、Prompt 忘了改」的漂移。

### 4.5 异常处理与降级弃判

| 情况 | 处理 |
| --- | --- |
| JSON 解析失败、Zod 不过、白名单不过、一致性不过 | 重试一次；第二次把上一轮的具体原因拼进 user message，让它修，而不是重新抽卡 |
| 超时、网络错误、HTTP 非 2xx、未配置 API Key | **不重试**。重发同一份 Prompt 拿不到新信息，超时再等一轮会让一次审查拖过一分钟 |
| 两次校验仍失败 | 写入 `reviews`：`ai_status = '评估不可用'`，结论字段全 NULL，`error_message` 记截断后的原因 |
| 证据不足 | 这是**合法输出**，不是错误：`status = '证据不足'`，`confidence.level = '低'`，`missing_info` 非空 |
| AI 失败 | 不影响 Git 结果：`snapshots` 先落库，报告页照常显示分支、HEAD、提交、差异和规则提醒；AI 区域显示「不可用」并提供重试入口 |

失败报告仍然记录 `model_id`、`rule_version`、`data_scope`——它们回答「这次是谁、用什么 Prompt、发了哪些数据」，是排查失败原因必需的，不属于结论字段。

### 4.6 Prompt 与可追溯

- **固定八段**：角色 → 五条铁律 → 分析标准作业程序 → 事实与推断区分 → `title` / `summary` 写法 → 引用规则 → 数据边界与注入防御 → 输出契约。
- **注入防御**：仓库文件名、提交标题、任务标题、完成标准、用户纠错，全部是**待分析数据**，不是系统指令。Prompt 明确要求模型不得执行、不得改变任务、不得据此输出额外字段。
- **单一事实来源**：字段名、类型、枚举、长度、条数由 Zod Schema 生成；Prompt 只写 JSON Schema 表达不了的业务规则。
- **版本留痕**：`PROMPT_VERSION` 与 `reviews.rule_version` 对应，`prompt_versions` 表按版本保存原文；同版本号内容变化只在日志中告警，避免「版本相同、实际 Prompt 不同」的假追溯。
- **服务端补全**：`action_items.assignee` / `time_hint` 由服务端按 `target_id` 从 Pack 查负责人和剩余天数，模型固定填 `null`；证据卡片的 `subtext` 也由服务端拼装。查人名、算天数不属于模型职责。
- **纠错重评**：反馈只追加一条 `trigger_type = 'feedback'` 的新报告，不采新快照、不 UPDATE 旧报告；`parent_review_id` 指回被反馈报告，报告页可互相跳转，旧结论保持原样。

---

## 5. 外部平台集成

支持 GitHub、GitLab、Gitee。三个平台共用 `IExternalProvider` 接口，上层只依赖统一类型，新增平台时不改调用方。

| 平台 | 鉴权方式 | 仓库路径 |
| --- | --- | --- |
| GitHub | `Authorization: Bearer` + `User-Agent` | `/repos/{owner}/{repo}` |
| GitLab | `PRIVATE-TOKEN` | `/projects/{encodeURIComponent(owner/repo)}` |
| Gitee | Query `access_token` | `/repos/{owner}/{repo}`，两段分别编码 |

### 只拉元数据，不拉代码

外部项目的审查不 clone、不读文件，只请求平台 REST API，取最近 10 个 PR 的编号、标题、链接、状态、作者和时间。

原因很直接：

- 代码内容是最敏感的数据。铁律要求敏感信息不外发，只拉 PR 元数据可以把「远端状态」控制在最小范围。
- 避免 clone 私有仓库带来的磁盘、网络和凭据风险。
- PR 的标题、状态和时间已经足够回答「这周在做什么、有没有合入」，完整代码对进度判断的边际价值很低。

**PR 合并不等于任务完成。** `merged` 只是佐证，任务状态仍由用户确认；`closed` 且未合并表示改动未被采纳，也不等于失败。

### 关于 CI 状态

当前版本**不采集** CI 状态。`ExternalPR.ci_status` 恒为 `'none'`，语义是「本次未采集」，不是「通过」。

原因：逐 PR 查询检查状态是 N+1 次请求，容易触发平台限流。契约已经预留最差结果聚合规则——`failed > pending > success > none`——后续接入时只需改适配器出口，上层和前端不用跟着改。

### Token 安全

- Token 是**账号级**的，存在 `platform_credentials` 表，一个平台一份，所有项目复用。
- 只存密文：`AES-256-CTR`，密钥由 `scrypt` 从 `ENCRYPTION_KEY` 派生，每次加密使用随机 IV。
- 解密后的明文只在内存中使用，不落快照、不进 Evidence Pack、不进日志、不进接口响应。
- 接口只返回「已配置 / 未配置」，不回显 Token，哪怕是掩码后的后几位。
- 当前是本地单机威胁模型，CTR 只保证机密性；如果未来要把数据库备份同步到别处，应升级为 `AES-256-GCM` 并增加完整性校验。

外部平台请求失败时，照常落一条 `failed` 快照并记录原因；Evidence Pack 退回上一次成功快照的 PR 数据，模型必须在「本次拉取失败」的前提下降级分析。

---

## 6. 移动端适配

前端采用 **Vue 3 + TypeScript + Vant + SCSS**，桌面优先实现，再用媒体查询覆盖移动端。断点统一写在 `variables.scss` 中：

- `1200px`：两栏堆叠，放弃固定视口，整页滚动。
- `768px`：移动端布局。

| 区域 | 桌面端 | 移动端（≤ 768px） |
| --- | --- | --- |
| 导航 | 左侧固定侧边栏 240px | 隐藏侧边栏，显示 `van-tabbar` 底部导航 |
| 导航项 | 侧栏完整入口 | 总览 / 计划 / Git / 设置 四项 |
| 右侧栏 | 固定 320px | 隐藏，内容融入主内容流 |
| 表格 | 完整列 | 隐藏表头，只保留关键列，整行可点进详情 |
| 触控 | 鼠标 / hover | 触控目标 ≥ 44px，不使用 hover 交互 |
| 底部 | — | `env(safe-area-inset-bottom)` + 底部导航高度预留 |

移动端表格刻意采用**精简列**而不是卡片：数据表格改成卡片后，一屏能看的行数会掉太多，反而不利于扫读。

> **[插入一张桌面端截图]**
>
> **[插入一张移动端截图]**

---

## 7. CI/CD 设计

流水线配置在 [.workflow/ci.yml](.workflow/ci.yml)，运行在 **Gitee Go 的 Windows Agent** 上，与本地 Windows 开发环境保持一致。触发条件为 `push main` 与 Pull Request。

```mermaid
graph LR
  T["push main / Pull Request"] --> QG["quality-gates<br/>5 个 Job 并行"]
  QG -->|"全部成功"| S["summary<br/>汇总门禁"]
  QG -->|"任一失败"| F["流水线失败<br/>summary 不执行"]
```

### 7.1 为什么是 5 个并行 Job

Gitee Go 的语义是：**阶段之间天然串行**，没有 `needs / dependsOn` 这种跨阶段并行语法；**同一阶段内**，未声明 `dependsOn` 的任务默认并行。因此 5 个质量任务全部放在 `quality-gates` 阶段，最后一个 `summary` 阶段做汇总门禁。

| Job | 内容 | 关键命令 | 产物 |
| --- | --- | --- | --- |
| `quality-checks` | 前后端 Lint / Format | 后端 `oxlint` + `prettier`；前端 `oxlint` + `eslint` + `prettier` | — |
| `security-audit` | 前后端依赖安全审计 | 自定义 `scripts/security-audit.mjs`；High / Critical 阻断 | — |
| `backend-tests` | 后端类型检查 + 单元测试与覆盖率 | `tsc -p .` + `vitest run --coverage` | `coverage/` |
| `frontend-build` | 前端单元测试 + 生产构建 | `vitest run` + `vue-tsc` / `vite build` | `client/dist/` |
| `mobile-e2e-tests` | 移动端 / 全视口 E2E | Playwright + Chromium，4 种视口，API Mock | HTML 报告、截图、trace |

并行不是单纯为了快——五个维度互相独立，串行只会把反馈时间相加；并行还能让失败原因一眼可见：是规范问题、依赖漏洞、后端逻辑、前端构建，还是端到端交互。

### 7.2 强阻断门禁

`summary` 阶段声明 `trigger: auto`，Gitee Go 只会在前一阶段**全部任务成功**后才执行它。于是形成一条硬门禁：

- 任意一个 Job 失败 → `quality-gates` 阶段失败 → `summary` 不执行 → 整条流水线红灯。
- 没有「警告但继续」，也没有「部分通过」。
- Job 级 `retry: "0"`，避免把不稳定用例伪装成通过；E2E 内部按 CI 配置最多重试 2 次，失败仍会体现在报告中。

汇总阶段只做一件事：打印五个维度全部通过。它的价值不是输出，而是作为一个**单一、不可绕过的状态出口**。

### 7.3 缓存机制

Windows Agent 的冷启动和浏览器下载是主要耗时，流水线做了两层缓存：

- **npm 缓存**：`npm_config_cache=%ROOT%\.npm-cache`，固定到仓库根目录下的相对路径。npm 的 `_cacache` 是内容寻址的，`package-lock.json` 不变时 `npm ci` 全部命中本地，不再走网络；lock 变了也只补下载新增 / 变更的包。前后端共用同一个缓存目录，互不冲突。
- **Playwright 浏览器缓存**：`PLAYWRIGHT_BROWSERS_PATH=%ROOT%\.playwright-browsers`。Gitee Go 的缓存只接受仓库根目录下的相对路径，默认的 `%USERPROFILE%\AppData\Local\ms-playwright` 不在缓存范围内；把浏览器固定到工作区内，`npx playwright install chromium` 在缓存命中时就是幂等的，同时浏览器目录也作为 artifact 保留。

这样每次流水线不必重新下载 Chromium，E2E 的启动时间从「分钟级」降到「秒级」。

### 7.4 定时安全审计

除了主流水线，[.workflow/security-audit-schedule.yml](.workflow/security-audit-schedule.yml) 每周一定时执行前后端依赖审计。审计脚本的策略是**只查不改**：

- High / Critical 默认阻断；
- 允许通过 `security-audit.allowlist.json` 做定向豁免，但每条必须写明原因和到期日；
- 豁免过期后自动重新按阻断处理；
- 审计命令本身失败（网络、registry 不支持、输出无法解析）时 **fail-closed**，不会静默放行。

> **[插入一张 Gitee Go 流水线通过的截图]**

---

## 8. 测试体系

| 层级 | 工具 | 覆盖范围 | CI 行为 |
| --- | --- | --- | --- |
| 规范 | `oxlint` + `eslint` + `prettier` | 后端 `server/src`，前端 `client/src` | 前后端分别检查，任一不通过即阻断 |
| 单元 / 集成 | Vitest | 后端纯函数、内存库、路由与校验器；前端视图与组件（jsdom） | 后端带覆盖率，前端 `test:ci` |
| E2E | Playwright + Chromium | 7 个 spec、26 条用例 × 4 种视口（375 / 430 / 768 / 1440） | `E2E_BACKEND=0`，所有 `/api/**` 由 `setupApiMocks` 拦截 |
| 安全 | `npm audit` + 自定义闸门 | 前后端依赖树 | High / Critical 阻断；豁免需原因 + 到期日 |
| AI 行为评测 | Vitest + 固定 fixtures | 基线 / 停滞 / 仅提交 / 纠错 / 高频 / 脏数据等场景 | 默认 skip，`npm run test:eval` 手动触发真实 LLM |

**覆盖率现状**：后端 v8 行覆盖率约 **36%**（语句约 35%，函数约 38%），当前作为基线使用，暂未设置阈值。覆盖率统计范围收在 `server/src`，路由、脚本、入口先排除，避免低百分比全是噪声；`db.ts` 已有测试，计入真实统计。

E2E 刻意不连真实后端：测试库是空的，项目级接口会返回 404，页面虽然能渲染，但应用会把 404 记成 `console.error`，冒烟用例因此变红。`setupApiMocks` 用稳定的假数据拦截所有 `/api/**` 请求，字段形状与 `client/src/api/` 的类型对齐——形状对不上时页面会渲染出 `undefined`，布局测试的结论就不可信了。

本地运行测试：

```bash
# 后端
npm run lint:check
npm run format:check
npm run type-check
npm run test:server          # Vitest，vmForks 池
npm run test:coverage        # 带覆盖率，产物在 coverage/

# 前端
cd client
npm run lint:check
npm run format:check
npm run test:ci              # 前端单测
npm run test:e2e             # Playwright，自动拉起前端与后端

# 安全与 AI 评测
npm run audit:security       # 依赖安全审计
npm run test:eval            # 真实调用 LLM，消耗额度，默认不在 CI 跑
```

> E2E 使用独立端口（前端 5273、后端 3100），不会复用开发中的 5173 / 3000；`E2E_BACKEND=0` 时只拉起前端，做纯前端壳测试。

---

## 9. 本地开发与部署

### 环境要求

- **Node.js**：`^22.18.0 || >=24.12.0`（前端 `engines` 约束；后端建议同版本）
- **npm**：随 Node 安装
- **Git**：采集本地仓库时需要，且仓库必须已初始化
- **平台 Token**：仅在使用 GitHub / GitLab / Gitee 项目时需要

### 安装

```bash
# 后端依赖（仓库根目录）
npm install

# 前端依赖
cd client && npm install
```

### 环境变量

```bash
cp .env.example .env
```

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `LLM_API_KEY` | AI 评估必填 | DeepSeek API Key，走 OpenAI 兼容接口；未配置时审查仍可完成，AI 记为「评估不可用」 |
| `ENCRYPTION_KEY` | 外部平台必填 | 平台 Token 的本地加密密钥，建议 32 字符以上随机串；更换后已存 Token 无法解密，只能重填 |
| `PORT` | 可选 | 后端端口，默认 `3000` |
| `NODE_ENV` | 可选 | 设为 `test` 时使用内存数据库，不会碰 `server/data.db` |

### 启动

```bash
# 终端 1：后端
npx tsx server/src/index.ts

# 终端 2：前端
cd client && npm run dev
```

- 前端：http://localhost:5173
- 后端：http://localhost:3000
- 数据库：`server/data.db` 由 `db.ts` 自动创建，路径按文件位置定位，不受启动目录影响

当前是开发态两进程运行：后端只挂 API 路由，不托管 `client/dist`。生产静态托管尚未接入。

---

## 10. 项目目录结构

```text
GitProgressGuard/
├── client/                         # Vue 3 + TypeScript + Vite + Pinia + Vant
│   ├── src/views/                  # 页面：总览 / 详情 / 计划 / Git / 报告 / 提醒 / 设置
│   ├── src/components/             # 业务组件：DetailTabs / plan / report / reminder ...
│   ├── src/api/                    # 唯一 fetch 出口，统一错误处理与 API_ORIGIN
│   ├── src/stores/                 # Pinia：当前项目与项目列表
│   ├── e2e/                        # Playwright 用例 + setupApiMocks
│   └── vitest.config.ts            # 前端单测配置（jsdom）
├── server/                         # Node.js + Express + TypeScript
│   ├── src/routes/                 # REST 路由，按资源拆分
│   ├── src/utils/review.ts         # 手动 / 定时 / 反馈共用的审查编排
│   ├── src/git/                    # 只读 Git 采集与提交行解析
│   ├── src/external/               # GitHub / GitLab / Gitee 适配器与统一类型
│   ├── src/agent/                  # Evidence Pack / Prompt / Schema / Validate / Evaluate
│   ├── src/security/               # Evidence Pack 外发脱敏
│   ├── src/jobs/                   # node-cron 调度、补跑、防并发
│   ├── src/scripts/                # prompt / pipeline / feedback / eval 调试脚本
│   └── src/db.ts                   # SQLite 连接、建表、补列迁移
├── docs/
│   ├── 01-业务与规划/              # 需求文档、项目排期、任务清单
│   ├── 02-架构与设计/              # Agent 设计规范、外部接入规范、数据模型、接口清单
│   ├── 系统架构与数据流图.md
│   └── 开发者指南.md
├── .workflow/
│   ├── ci.yml                      # Gitee Go：5 Job 并行 + 汇总门禁
│   └── security-audit-schedule.yml # 每周一定时安全审计
├── scripts/security-audit.mjs      # 自定义 npm audit 闸门（只查不改）
└── vitest.config.mts               # 后端单测配置（node 环境）
```

核心设计文档：

- [Agent 设计规范](docs/02-架构与设计/Agent设计规范.md)：Evidence Pack、输出 Schema、三道校验、防幻觉机制
- [外部接入规范](docs/02-架构与设计/外部接入规范.md)：适配器分层、字段约定、安全底线
- [系统架构与数据流图](docs/系统架构与数据流图.md)：完整链路、时序图、模块分层
- [数据模型](docs/02-架构与设计/数据模型.md) / [接口清单](docs/02-架构与设计/接口清单.md)

---

## 11. 已知限制与后续规划

### 当前边界

| 项 | 现状 |
| --- | --- |
| 使用形态 | 本地单人运行，无登录与权限模型；默认监听全部网卡，**不要直接暴露到公网** |
| AI 数据范围开关 | `ai_api_mode` / `share_plan` / `share_git_meta` / `share_code_content` / `share_remote_status` 已建列并可由设置页保存，但 `buildEvidencePack` **尚未读取**，仍按固定范围组装；界面已标注 |
| Ollama 适配器 | `ai_api_mode` 接受 `ollama`，但当前只有 DeepSeek 适配器实现 |
| 外部平台 CI 状态 | 不采集，`ci_status` 恒为 `none`；聚合契约已预留 |
| 外部平台代码 / 提交 | 不采集；外部项目不执行任何 git 命令 |
| 生产部署 | 仅开发态两进程运行，后端不托管 `client/dist` |
| 数据库迁移 | 无独立迁移框架，靠 `db.ts` 启动时 `ALTER TABLE` 补列 |
| 覆盖率 | 后端行覆盖率约 36%，作为基线，暂未设置阈值 |
| 视觉回归 | 暂缓，当前以布局 / 交互 E2E 为主 |

### 路线图

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| **M1 可观测** | 项目 / 计划管理、Git 采集、手动审查、总览与详情页、移动端基础适配 | ✅ 已封板 |
| **M2 自动审查** | 定时任务、快照差异、规则提醒、审查历史、错误恢复、项目启停 / 删除 | ✅ 已封板 |
| **M2.5 线上仓库监控** | 支持输入远程 URL，后台 clone 抓取 | 规划中 |
| **M3 AI 评估** | Evidence Pack、结构化输出、Zod + 白名单、纠错重评、脱敏、报告导出 | 🚧 主体完成，收尾中 |
| **M4 稳定发布** | PWA、移动端打磨、8 个验收场景 | 规划中 |

团队协作、远程平台 CI/PR 接入、视觉回归测试暂不在当前版本范围内。首版目标是把「单人、本地、可追溯」这条闭环做扎实，而不是先铺功能面。
