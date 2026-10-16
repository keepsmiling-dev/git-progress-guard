import { db } from '../db'
import type { SnapshotRow } from './response'

/* 项目最新的一条快照，成功失败都算——采集成没成功是这一行自己的字段
   （status / error_message），不在这里筛掉。

   和「上次成功快照」不是一回事：那条要 WHERE status = 'success'
   （见 routes/reviews.ts 顶上那段注释，M2 做趋势对比时会用上），
   筛选条件不同，别拿这个函数去替。 */

/* 和 routes/snapshots.ts 的列表查询不复用：那边是「取最新的一批」，
   带 limit 参数和 1..100 的取值校验，这里只问「最新的一条是什么」。
   把 limit 塞进公共函数，会让只想要一条的调用方被迫传个 1。

   末尾的 id DESC 不能省（CLAUDE.md 第八节）：created_at 是 datetime('now')，
   精度到秒，同一秒内落的两条快照时间完全相同，只按 created_at 排序时
   谁在前由查询计划决定，不保证返回的是最新那条 */
const selectLatestByProject = db.prepare(`
  SELECT * FROM snapshots
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

/* 返回原始行（SnapshotRow），不顺手 toSnapshotResponse。
   JSON 列还原成数组是给接口响应用的（utils/response.ts 那段注释），
   而这里的调用方是总览的聚合计算，读的是 status / head / created_at
   这几个标量，把 recent_commits 解析成数组再让调用方丢掉是白做功。
   要发响应的地方自己调 toSnapshotResponse，两个动作各归各位 */
export function getLatestSnapshot(projectId: number): SnapshotRow | null {
  const row = selectLatestByProject.get(projectId) as SnapshotRow | undefined

  return row ?? null
}
