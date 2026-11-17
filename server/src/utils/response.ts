/* 快照的对外形状。原先是写在 routes/snapshots.ts 里的，
   但写入方是 routes/reviews.ts（POST /review 也要回一条快照），
   于是 reviews.ts 得反向 import 一个兄弟路由文件——加载 reviews
   会连带跑 snapshots 的 router 构建和 prepare 语句，两个路由之间
   多了一条谁都不想要的依赖。挪到这里，两边都往下依赖。
   见 docs/决策记录.md「2026-10-16 抽公共模块」。 */

import type { ExternalSnapshotData } from '../external/types'
import type { ChangedFileStat } from '../git/collector'

/* snapshots 表的一行。recent_commits / changed_files / changed_files_stats
   在库里是 JSON 字符串，类型写成 string 而不是数组，
   就是为了让「忘了 parse」在类型上过不去 */
export interface SnapshotRow {
  id: number
  project_id: number
  status: 'success' | 'failed'
  branch: string | null
  head: string | null
  recent_commits: string | null
  changed_files: string | null
  /* JSON，ChangedFileStat[]。失败快照和老库里的历史快照为 NULL */
  changed_files_stats: string | null
  untracked_count: number | null
  error_message: string | null
  /* 采集那一刻的计划完成率（0-100）。失败快照和老库里的历史快照为 NULL */
  completion_rate: number | null
  /* 外部平台快照的 PR 数据，JSON 字符串。本地快照与失败快照为 NULL */
  external_data: string | null
  created_at: string
}

/* 对外的快照。JSON 列在这里是数组——CLAUDE.md 第五节：JSON 字段
   写入前 stringify、读取后 parse，所以出库之前先还原 */
export interface SnapshotResponse
  extends Omit<
    SnapshotRow,
    'recent_commits' | 'changed_files' | 'changed_files_stats' | 'external_data'
  > {
  recent_commits: string[] | null
  changed_files: string[] | null
  changed_files_stats: ChangedFileStat[] | null
  external_data: ExternalSnapshotData | null
}

/* 没有 try/catch 兜 JSON.parse：这三列只由 reviews.ts 的 toJsonColumn 写入，
   要么是 NULL 要么是 stringify 出来的合法 JSON。真解析不了说明库被外部改过，
   那种情况该让 500 暴露出来，而不是静默还一个空数组、
   把坏数据伪装成「没有变更」 */
function parseJsonColumn<T>(raw: string | null): T | null {
  return raw === null ? null : (JSON.parse(raw) as T)
}

/* 快照的对外形状只有这一处定义，写入方（routes/reviews.ts）
   和读取方（routes/snapshots.ts）都 import 这个函数。

   两处各写一份的话（采集那边一份、列表这边一份），改字段时很容易只改一处，
   同一张表的 POST 和 GET 就会返回两种 shape——比如 POST 回来的 recent_commits
   是数组、GET 列表里的是 JSON 字符串。接口本来就要求「和 POST 返回一致」，
   保证一致最省事的做法是同一段序列化代码，不是两份看着一样的代码 */
export function toSnapshotResponse(row: SnapshotRow): SnapshotResponse {
  return {
    ...row,
    recent_commits: parseJsonColumn<string[]>(row.recent_commits),
    changed_files: parseJsonColumn<string[]>(row.changed_files),
    changed_files_stats: parseJsonColumn<ChangedFileStat[]>(
      row.changed_files_stats
    ),
    external_data: parseJsonColumn<ExternalSnapshotData>(row.external_data),
  }
}
