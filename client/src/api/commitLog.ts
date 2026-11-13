/* 「变更记录」Tab 的数据：最近 10 条提交的明细 + 最新快照里的未提交变更。
   后端实现在 server/src/routes/commitLog.ts，字段以它实际返回的为准，
   两边改一处要一起改。

   响应体保持 snake_case / 后端的原始形状（CLAUDE.md 第八节）：
   提交里的 files[].status 是 git 的单字母码（M / A / D / R / C / T ...），
   到界面上才映射成中文，不在这一层翻译。 */

import { API_ORIGIN } from './config'
import { request } from './error'

/* 一条提交里的一个文件。insertions / deletions 和后端一样永远是数字：
   二进制文件由后端按 0 计，不会出现 NaN */
export interface CommitLogFile {
  /* 相对仓库根；重命名取新路径 */
  path: string
  /* git 单字母状态码 */
  status: string
  insertions: number
  deletions: number
}

export interface CommitLogCommit {
  /* 完整 40 位 hash */
  hash: string
  author: string
  /* UTC 文本 'YYYY-MM-DD HH:mm:ss'，解析不了时为 null */
  date: string | null
  message: string
  files: CommitLogFile[]
}

/* 未提交变更里的文件。老快照没有 changed_files_stats、或采集时
   numstat 读失败时，行数是 null——界面显示「—」，不能当 0 用 */
export interface CommitLogUncommittedFile {
  path: string
  /* git 单字母状态码 */
  status: string
  insertions: number | null
  deletions: number | null
}

export interface CommitLogUncommitted {
  total: number
  modified: number
  added: number
  deleted: number
  renamed: number
  /* 冲突、类型变更等认不出具体动作的，单独计数 */
  changed: number
  files: CommitLogUncommittedFile[]
}

export interface CommitLog {
  /* null = 还没有快照 / 最近一次采集失败 / 快照里没有 changed_files。
     这三种都是「没观测到」，不能当成工作区干净（铁律 7） */
  uncommitted: CommitLogUncommitted | null
  commits: CommitLogCommit[]
}

/* 项目不存在回 404；仓库读不了回 500，request 都会抛出 ApiError。
   空仓库是正常状态，返回 commits: [] */
export function getCommitLog(projectId: number): Promise<CommitLog> {
  return request<CommitLog>(
    `${API_ORIGIN}/api/projects/${projectId}/commit-log`,
  )
}
