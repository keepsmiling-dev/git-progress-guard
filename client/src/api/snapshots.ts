/* 快照接口的前端调用层：只负责发请求，不碰数据库。
   后端实现在 server/src/routes/snapshots.ts（读）和 routes/reviews.ts（写），
   字段以它们实际返回的为准，两边改一处要一起改。M1 后端没配代理，先写死地址 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 两条路径都挂在项目下（/api/projects/:projectId/snapshots 和 /:projectId/review），
   一个前缀就够，基准地址写到 /api/projects */
const BASE_URL = `${API_ORIGIN}/api/projects`

/* 与快照接口返回的 JSON 一一对应，响应体是 snake_case（CLAUDE.md 第八节）。
   不在这里转成 camelCase：数据库、后端 SQL、JSON 已经是这一套名字，
   前端再转一层就多一处「对不上」的地方。

   recent_commits / changed_files 这两列在**库里**是 JSON 字符串，
   但后端出库前已经解成数组了——server/src/routes/snapshots.ts 的
   toSnapshotResponse 会 JSON.parse，GET 列表和 POST 返回都套了它。
   所以这里拿到的是数组，不要再 parse 一遍：对数组调 JSON.parse 会
   先把数组隐式转成字符串再解析，直接抛 SyntaxError。
   前端也不留 RawSnapshot 那种中间类型——那不是「少一层翻译」，
   是照着库里的形状又抄了一份，库改列名时它不会跟着报错 */
/* 一个变更文件的增删行数（git diff --numstat）。path 和 changed_files
   里同一口径：相对仓库根；重命名是 "旧 -> 新" */
export interface ChangedFileStat {
  path: string
  insertions: number
  deletions: number
}

/* ---------- 外部平台快照（FR-13） ---------- */

/* 一条拉取到的 PR。时间字段是平台 API 原样的 UTC ISO 8601
   （'2026-11-16T08:00:00.000Z'），不是库里其余表的 'YYYY-MM-DD HH:mm:ss' */
export interface StoredPullRequest {
  number: number
  title: string
  url: string
  /* open / merged / closed。merged 只说明 PR 被合并，不代表任务完成 */
  status: string
  author: string
  /* 本次没有采集检查状态时是 'none'，不是通过 */
  ci_status: string
  created_at: string
  updated_at: string
  merged_at: string | null
}

/* snapshots.external_data 的形状。只有外部平台项目的成功快照有值；
   本地快照与失败快照为 null */
export interface ExternalSnapshotData {
  platform: string
  /* owner/repo */
  repo: string
  fetched_at: string
  pull_requests: StoredPullRequest[]
}

export interface Snapshot {
  id: number
  project_id: number
  /* 值域由后端保证（collector.ts 的 GitSnapshotResult），前端不做运行时校验，
     所以写 string 而不是 'success' | 'failed'——写成联合类型等于替后端做保证，
     后端加一种状态时前端不会报错，只会静默对不上（同 Task.status）。
     但调用方要分支时必须按这两个字面量判：runReview 是否成功采集，
     只能看这个字段，看 Promise 有没有 reject 是判不出来的 */
  status: string
  branch: string | null
  head: string | null
  recent_commits: string[] | null
  changed_files: string[] | null
  /* changed_files 的行数统计，按路径对应。老快照没有采集过这一列，
     或采集时 numstat 读失败，都是 null，界面显示「—」 */
  changed_files_stats: ChangedFileStat[] | null
  untracked_count: number | null
  error_message: string | null
  /* 外部平台本次拉到的 PR 列表；本地快照和失败快照为 null */
  external_data: ExternalSnapshotData | null
  created_at: string
}

/* 取某个项目的快照列表，按时间倒序（最新的在前）。
   limit 不传时后端用默认值 20；后端只接受 1 到 100 的整数，
   其余（0、负数、小数、超 100）回 400，带 field="limit"。
   这里不抄一份上下限来做前置校验：两处都写，改后端那处时前端不会报错，
   只会拦下本来合法的值。真传错了也会拿到 400 和 field，钉到输入框上就行。

   项目不存在时后端回 404（不是空数组），request 会抛出 ApiError */
export function getSnapshots(projectId: number, limit?: number): Promise<Snapshot[]> {
  /* limit 是 number，直接拼进 query 不需要 encodeURIComponent；
     不传时连 ? 都不带，让后端用自己的默认值，
     而不是前端也写一个 20——两处默认值迟早会不一样 */
  const query = limit === undefined ? '' : `?limit=${limit}`
  return request<Snapshot[]>(`${BASE_URL}/${projectId}/snapshots${query}`)
}

/* 单条快照接口的行：在列表形状上多一个项目时区。
   弹窗里的采集时间 / 提交时间要按项目时区展示（铁律 9），
   快照自己只存 UTC，没法凭空换算。老库里的项目可能没有时区，为 null */
export interface SnapshotDetail extends Snapshot {
  project_timezone: string | null
}

/* 按快照 id 取单条记录（报告页「原始快照」弹窗用）。
   地址不带项目：报告页只有快照 id，和 GET /api/snapshots/:id/review 同一个理由。
   快照不存在回 404，request 会抛 ApiError */
export function getSnapshot(snapshotId: number): Promise<SnapshotDetail> {
  return request<SnapshotDetail>(`${API_ORIGIN}/api/snapshots/${snapshotId}`)
}

/* 手动触发一次审查：后端采一遍仓库、落一条新快照、把这条快照返回。
   每次都新增一条，不会覆盖旧快照——历史列表要留痕。

   注意这不是「审查有没有成功：成功 resolve / 失败 reject」：
   采集失败（路径不在、git 没装、超时）后端照样回 201，body 里
   status='failed'、error_message 是原因、其余字段是 null。
   只有项目不存在（404，抛 ApiError）和后端自己出错（500）才走 reject。
   调用方必须判 body.status，光看 Promise 没抛错会把失败当成成功 */
export function runReview(projectId: number): Promise<Snapshot> {
  return request<Snapshot>(`${BASE_URL}/${projectId}/review`, { method: 'POST' })
}

/* ---------- 快照差异 ---------- */

/* 三种结果共用同一个 200 响应，靠这个字段区分。
   「没有审查记录」是正常状态，不是错误：后端不再为它回 404，
   前端也就不该把 404 当成业务分支去猜 */
export type DiffStatus = 'no_records' | 'baseline' | 'diff'

/* 与 GET /api/projects/:projectId/diffs 的响应一一对应。
   no_records / baseline 只带部分字段，所以差异相关的几项是选填；
   取用前都要按 status 收窄，不能假定数组一定存在 */
export interface DiffResult {
  status: DiffStatus
  is_baseline: boolean
  current_snapshot_id: number | null
  previous_snapshot_id?: number | null
  commits_added?: string[]
  changed_files_added?: string[]
  changed_files_removed?: string[]
  branch_changed?: boolean
  old_branch?: string | null
  new_branch?: string | null
  /* 两次成功快照之间，状态变为 done 的任务。带 id：M3 的 Evidence Pack
     要按 `task:<id>` 引用，光有标题重名时分不清是哪条。
     界面要用计数时取 length，不再单发一个和列表对不上号的数 */
  tasks_completed?: Array<{ id: number; title: string }>
  /* 两次成功快照之间全部任务状态变化（含进行中 → 受阻、取消等），
     已与 tasks_completed 的 done 去重；删除的任务标题退回 #id */
  task_status_changes?: Array<{
    task_id: number
    title: string
    old_status: string
    new_status: string
  }>
  /* 两次成功快照之间新建的任务数 */
  tasks_added?: number
}

/* 最近两次成功审查之间的差异。项目还没有成功快照时返回 status='no_records'，
   只有一条时返回 'baseline'，两条及以上才是 'diff'。
   项目不存在仍然回 404，request 会抛 ApiError */
export function getDiff(projectId: number): Promise<DiffResult> {
  return request<DiffResult>(`${BASE_URL}/${projectId}/diffs`)
}
