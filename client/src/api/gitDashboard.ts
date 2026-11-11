/* 详情页「Git 状态」Tab 的聚合接口：分支、仓库状态、近期活动一次拿全。
   后端实现在 server/src/routes/projects.ts 的 GET .../git-dashboard，
   字段以它实际返回的为准，两边改一处要一起改 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 分支列表里的一项。last_commit_time 是 UTC 文本
   'YYYY-MM-DD HH:mm:ss'（铁律 9），没有提交时为 null */
export interface GitBranchSummary {
  name: string
  /* 当前分支。detached HEAD 时全部为 false——那时没有当前分支 */
  is_current: boolean
  last_commit_time: string | null
}

export interface GitActivitySummary {
  hash: string
  author: string
  /* 同分支时间，UTC 文本；解析不了时为 null */
  time: string | null
  message: string
}

export interface GitDashboard {
  branches: GitBranchSummary[]
  status: {
    /* 最新快照里的未提交变更数（工作区 + 暂存区 + 未跟踪文件）。
       项目还没审查过、或最新快照采集失败时为 null——那时没读到数据，
       不能当 0 用（0 表示工作区是干净的） */
    uncommitted: number | null
    /* 没配远程 / 上游时后端按 0 计，它区分不了「真的没有差异」
       和「没有上游可对比」 */
    unpushed: number
    unpulled: number
  }
  recent_activities: GitActivitySummary[]
}

/* 项目不存在回 404；仓库读不了回 500，request 都会抛出 ApiError */
export function getGitDashboard(projectId: number): Promise<GitDashboard> {
  return request<GitDashboard>(
    `${API_ORIGIN}/api/projects/${projectId}/git-dashboard`,
  )
}
