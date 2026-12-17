/* 项目接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/projects.ts，字段以它实际返回的为准，
   两边改一处要一起改。M1 后端没配代理，先写死地址 */

/* ApiError 和 request 在 error.ts，和任务接口共用。
   要 catch 错误、按 err.field 分派的调用方从那边 import */
import { API_ORIGIN } from './config'
import { request } from './error'

const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与 projects 表列名一一对应。这里刻意不转成 camelCase——
   数据库、后端 SQL、JSON 已经是这一套名字，前端再转一层，
   就多了一处「对不上」的机会，出错时很难判断是哪边的问题。

   这就是本项目的接口约定（CLAUDE.md 第八节）：
   API 响应体统一用 snake_case，请求体可以 camelCase，
   前端组件字段与响应体一致，直接用下划线字段。

   下面 CreateProjectInput 是请求体，所以它是 camelCase（repoPath），
   和上面的 Project 不是一套名字——这不是笔误 */
export interface Project {
  id: number
  name: string
  repo_path: string
  branch: string
  timezone: string
  description: string | null
  enabled: number
  /* 定时审查配置。SQLite 没有布尔类型，开关是 0 / 1 的整数；
     cron_expression 在库里是 TEXT，允许 NULL（调度器读到时回退默认值） */
  auto_review_enabled: number
  cron_expression: string | null
  /* 上一次定时执行的时间，UTC；从来没定时跑过是 null */
  last_scheduled_at: string | null
  /* 错过补跑开关（FR-05，2026-12-14 加）：1 = 启动时按计划频率补跑一次，
     0 = 关闭。默认 1；自定义 cron 计划不自动补跑 */
  catch_up_enabled: number
  /* 提醒阈值（FR-07 / FR-12）。两个天数是正整数、建表默认 7 / 5，
     采集失败开关是 0 / 1。规则提醒每次请求时现读这三个值
     （server/src/routes/reminders.ts），这里改完下一次刷新总览就生效 */
  milestone_reminder_days: number
  task_stale_days: number
  review_failed_reminder_enabled: number
  /* 提醒规则单项开关（FR-07，2026-12-11 加）：0 / 1，默认 1。
     里程碑临期 / 逾期共用一个开关；其余四类各自一个 */
  reminder_milestone_deadline_enabled: number
  reminder_stale_task_enabled: number
  reminder_overdue_task_enabled: number
  reminder_many_changes_enabled: number
  reminder_ai_failed_enabled: number
  /* 历史保留天数（2026-12-08 加）。0 = 永久保留、不自动清理；
     新建项目默认 90。老项目升级后是 0，需要用户在设置页主动开启 */
  retention_days: number
  /* AI 数据范围配置（FR-10，2026-11-19 加）。api_mode 是英文枚举
     （api_key / ollama），四个 share_* 是 0 / 1。目前只保存配置，
     Agent 还没按它们裁剪 Evidence Pack */
  ai_api_mode: string
  share_plan: number
  share_git_meta: number
  share_code_content: number
  share_remote_status: number
  /* 外部托管平台绑定（FR-13）。本地仓库三个都是 null；
     外部项目三个一起有值。判断接入方式只看 external_platform */
  external_platform: string | null
  repo_owner: string | null
  repo_name: string | null
  created_at: string
  updated_at: string
}

/* name 和 repoPath 必填。branch / timezone 省略时后端补默认值。

   外部托管平台多带三个字段，后端据此在同一行里写入绑定：
   platform + repoOwner + repoName 必须一起给。这时 repoPath 由后端按
   平台生成完整仓库链接（https://github.com/owner/repo 等），前端传的
   repoPath 不参与落库；本地项目的 repoPath 由后端规范化为绝对路径并校验 */
export interface CreateProjectInput {
  name: string
  repoPath: string
  branch?: string
  timezone?: string
  description?: string
  platform?: string
  repoOwner?: string
  repoName?: string
}

export function getProjects(): Promise<Project[]> {
  return request<Project[]>(BASE_URL)
}

/* 总览页项目表格的一行：projects 表的六个字段 + 三个算出来的数。
   后端实现在 server/src/routes/overview.ts。
   字段名同样保持 snake_case（第八节），completion_rate 这类名字直接用在模板里

   为什么不复用上面的 Project：这不是 projects 表的行，多出来三个字段，
   而 Project 上的 description / created_at / updated_at 总览又用不上。
   写成 Project 再把多的三个设成可选的话，模板里读到的每个字段都得先怀疑
   一下「它到底有没有值」 */
export interface OverviewItem {
  id: number
  name: string
  repo_path: string
  branch: string
  /* 右栏的「审查记录」时间列和「本周节点」的周范围要按它换算（铁律 9：
     存 UTC，界面按项目时区展示）。带上它才不用为了一个时区再调一次
     getProjects */
  timezone: string
  /* 「判断」列用：这个仓库有没有被监控。SQLite 没有布尔类型，
     所以是 0 / 1 的整数（同 Project.enabled） */
  enabled: number
  /* 整数百分比，已按任务权重算好（铁律 4），前端不参与计算 */
  completion_rate: number
  /* 未完成里程碑里 due_date 最早的那个的标题，没有则 null */
  next_milestone: string | null
  /* 上面那个里程碑的目标日期，'YYYY-MM-DD'，形如 "2026-10-25"。
     没填日期时是 null（有里程碑但没日期是正常的，见数据模型：
     due_date 是选填列），这时只显示标题。
     它是「哪一天」而不是「哪一刻」，所以不走 parseUtc，直接切字符串
     ——按 UTC 解析再按本地时区取年月日，西半球会差一天（见 OverviewView
     的 formatDueDate，那边是本页已有一份同样的做法） */
  next_milestone_due_date: string | null
  /* 最新一条快照的时间，UTC、形如 "2026-10-16 08:13:50"，
     所以要用 parseUtc 解析、按项目时区展示；从来没有审查过时是 null */
  last_review_at: string | null
  /* 最新那条快照记下的 HEAD，完整的 40 位 sha；没有快照时是 null。
     截短是显示的事，放在组件里做（见 OverviewView 的 shortHead）：
     接口发的是库里存的原值 */
  latest_head: string | null
  /* 这个项目一共审查过几次（数的是快照，见 server/src/routes/overview.ts）。
     前端只在副标题用它判「还是不是首次审查」，不参与完成率（铁律 1：
     审查次数是活动记录，不是业务进度） */
  review_count: number
  /* 上一次定时审查触发的时间，UTC；从来没定时跑过是 null。
     副标题「最近一次定时审查」取所有启用项目里最新的那一条，
     按那个项目自己的时区展示 */
  last_scheduled_at: string | null
  /* 最新一条快照的采集结果：success / failed；没有快照是 null */
  latest_snapshot_status: string | null
  /* 最新一条报告的 AI 结论；没评估过是 null。
     「判断」列的五档判定用它 */
  latest_ai_status: string | null
  /* 当前待处理提醒数，挂在「判断」列下方显示 */
  pending_reminder_count: number
}

/* 「审查记录」卡片的一行：全部项目里最新的一份报告。
   后端实现在 server/src/routes/overview.ts，和 GET /api/projects/:id/reviews
   同源（reviews 行），只是不带项目限定、固定取最近 3 条 */
export interface RecentReview {
  /* reviews 主键。是「报告」的 id，不是快照 id——反馈重评会在同一快照上
     再插一条报告，两者不能混用 */
  review_id: number
  project_id: number
  /* 项目名由后端 JOIN 带出，前端不再为这一列查一次项目列表 */
  project_name: string
  /* 报告挂的快照 id。点「报告」跳 /report/:id 用的就是它（地址里是快照 id） */
  snapshot_id: number
  /* manual / scheduled / feedback，界面映射成 手动 / 定时 / 反馈 */
  trigger_type: string
  /* 推进中 / 存在风险 / 停滞 / 已完成 / 证据不足 / 评估不可用；
     老库里的行可能是 null，界面显示破折号 */
  ai_status: string | null
  /* 那一轮采集的结果：success / failed。失败时操作列是「原因」 */
  snapshot_status: string
  /* 采集失败的原因（优先）或评估失败的原因，点「原因」时弹出来 */
  error_message: string | null
  /* 报告的生成时间，UTC，形如 "2026-11-12 03:20:00"；
     按每行自己项目的时区展示，不是快照时间 */
  created_at: string
}

/* GET /api/projects/overview 的响应：项目表格 + 审查记录卡片一次拿全。
   原先两件事是两个请求（项目列表 + 当前项目的快照列表），
   而审查记录现在列的是全部项目的最新报告，本来就和项目表格同源 */
export interface OverviewResult {
  projects: OverviewItem[]
  recent_reviews: RecentReview[]
}

/* 总览页要的那一份数据。比 getProjects 多几个统计字段，
   一个请求换掉原先「项目列表 + 每行再拉一次统计」的写法 */
export function getProjectsOverview(): Promise<OverviewResult> {
  return request<OverviewResult>(`${BASE_URL}/overview`)
}

/* PR 活跃度趋势（GET /api/projects/:id/pr-trends）。

   days 是项目时区下按自然日切出来的 'YYYY-MM-DD'，最早在前、今天在最后；
   counts 与它逐项对应。不要在前端拿 days 去 new Date() 再按浏览器本地
   时区取日期——那是把已经切好的「项目时区日期」又按另一个时区解释一遍，
   会整体偏一天。展示时直接拆字符串重排格式即可。

   is_truncated：后端最多翻 3 页（300 条 PR），这个标记为 true 表示
   窗口内可能还有没统计到的 PR，图上要提示「仅统计最近 300 条」 */
export interface PrTrendsResult {
  days: string[]
  counts: number[]
  is_truncated: boolean
}

/* 15 秒。后端会并发拉 3 页外部平台 API，单次请求后端自己限时 10 秒；
   在最坏情况下（第 3 页也要拉）给前端留足余量，避免连接还活着就被
   提前掐断。用 AbortController 而不是 AbortSignal.timeout：
   后者在部分浏览器版本里没有，AbortController 到处都有 */
const PR_TRENDS_TIMEOUT_MS = 15_000

export async function getProjectPrTrends(projectId: number): Promise<PrTrendsResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PR_TRENDS_TIMEOUT_MS)

  try {
    return await request<PrTrendsResult>(`${BASE_URL}/${projectId}/pr-trends`, {
      signal: controller.signal,
    })
  } finally {
    /* 成功、失败、超时都要清：不清的话这个定时器会拖住测试进程，
       也会让已经完成的请求多一次无意义的 abort 调用 */
    clearTimeout(timer)
  }
}

export function createProject(data: CreateProjectInput): Promise<Project> {
  return request<Project>(BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 更新项目，只改传入的字段。

   参数类型是 Partial<Project>（响应体的形状），不是 CreateProjectInput：
   调用方手里拿到的就是响应体，省掉一层改名。
   后端（server/src/routes/projects.ts 的 PUT）收的也是这套字段名。
   `enabled`（0 / 1）也在这里改：后端改完会立刻重载调度器，
   停用的项目不再被定时审查。 */
export function updateProject(id: number, data: Partial<Project>): Promise<Project> {
  return request<Project>(`${BASE_URL}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 删除项目（DELETE /api/projects/:id）。

   后端只删 projects 一行，关联数据由 SQLite 外键级联带走
   （任务、里程碑、快照、报告、纠错、提醒），所以这里不需要先逐个删。
   项目不存在回 404，正在定时审查中回 409，其余失败回 500——
   调用方按 ApiError 的 status 区分即可，成功只回 { ok: true } */
export function deleteProject(id: number): Promise<{ ok: true }> {
  return request<{ ok: true }>(`${BASE_URL}/${id}`, { method: 'DELETE' })
}

/* 连接检查的请求体。branch 也是必填（后端对空值回 400），
   不像 CreateProjectInput 那样可选 */
export interface CheckRepoInput {
  repoPath: string
  branch: string
}

/* 这一个响应体是 camelCase，上面那条「响应体不转 camelCase」的规矩
   在它身上不适用：它不是 projects 表的行，后端返回的就是和请求体
   一一对应的这四个字段（说明见 server/src/routes/check.ts 顶部）。
   前端照抄，同样不转名字 */
export interface CheckRepoResult {
  /* 后端规范化后的本地路径（path.resolve 结果），便于前端识别同一路径；
     老 Mock / 兼容场景可能没有这个字段 */
  normalizedPath?: string
  pathAccessible: boolean
  isGitRepo: boolean
  branchExists: boolean
  /* 每项为什么没通过。界面上的短句看不懂时靠它定位，
     目前只在提示框里做兜底用
     （见 components/AddProject/Step1Connect.vue 的 applyCheckResult） */
  errors: string[]
  /* 仓库真实本地分支（refs/heads/），添加项目页下拉只展示这些 */
  branches: string[]
  /* 当前 HEAD 指向的分支；detached HEAD 或空仓库时为 null */
  currentBranch: string | null
}

/* 建项目之前先问一句「这个路径和分支能不能用」。它不落库、不改任何记录，
   所以失败了也不会留下痕迹，可以随便重试 */
export function checkProjectRepo(data: CheckRepoInput): Promise<CheckRepoResult> {
  return request<CheckRepoResult>(`${BASE_URL}/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* 远端仓库检测（外部托管平台）。请求体用 snake_case，和后端
   server/src/routes/projects.ts 的 /check-remote 对齐；后端也接受
   repoOwner / repoName，这里按接口文档的写法来，不依赖别名 */
export interface CheckRemoteInput {
  platform: string
  repo_owner: string
  repo_name: string
}

/* 成功时后端返回仓库基本信息；失败时 HTTP 仍是 200，带 ok: false。
   写成可辨识联合而不是一堆可选字段：调用方判完 result.ok 就能直接读
   default_branch，不用在每个字段前再怀疑一次「它到底有没有值」。
   注意：401 / 404 都被后端归并成「仓库不存在或 Token 无效」，
   前端原样展示，不自己再猜一遍原因 */
export interface CheckRemoteSuccess {
  ok: true
  full_name: string
  html_url: string
  default_branch: string
  recent_push: string | null
  private: boolean
  /* 远端真实分支列表（至少包含默认分支），添加外部项目时下拉用 */
  branches: string[]
}

export interface CheckRemoteFailure {
  ok: false
  error: string
  /* 远端明确回 401 / 403 时为 true，前端据此引导重新授权 */
  auth_failed?: boolean
}

export type CheckRemoteResult = CheckRemoteSuccess | CheckRemoteFailure

/* 不落库的只读检测：用设置页保存的账号级 Token 请求 GitHub。
   失败不是异常，调用方要判 result.ok，不能只看 Promise 有没有 reject */
export function checkRemoteRepo(data: CheckRemoteInput): Promise<CheckRemoteResult> {
  return request<CheckRemoteResult>(`${BASE_URL}/check-remote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

/* GET /api/projects/:id/branches 的响应。本地项目 current_branch 是
   当前签出分支（detached HEAD 为 null），外部项目固定为 null。
   读取失败时后端回 400 + field: branch，调用方用 ApiError.message 展示并允许重试 */
export interface ProjectBranchesResult {
  branches: string[]
  current_branch: string | null
}

export function getProjectBranches(projectId: number): Promise<ProjectBranchesResult> {
  return request<ProjectBranchesResult>(`${BASE_URL}/${projectId}/branches`)
}
