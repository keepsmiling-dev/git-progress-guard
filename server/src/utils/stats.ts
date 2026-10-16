import { db } from '../db'

/* 完成率（CLAUDE.md 铁律 4）：已完成任务的权重之和 ÷ 有效任务的权重之和。
   取消的任务不进分母，也不进分子。

   放在 utils/ 而不是留在 routes/stats.ts：总览页和详情页都要这个数，
   项目总览接口马上也要用。两处各算一遍的话，改规则时容易只改一处，
   同一个项目在两个页面上显示不同的完成率——那看起来不是「有个页面算错了」，
   而是「这个系统在瞎报」，比单纯的数字错更伤信任。 */

/* 分子分母从同一条 SQL 出，不拆成两条：分开查的话两条之间任务可能被改，
   分子来自改动前、分母来自改动后，算出来的完成率哪一边都不对应。
   SQLite 单条语句跑在一个隐式事务里，这两个值取自同一时刻。

   取消的任务用 CASE 从两边一起排掉，而不是写成
   WHERE status <> 'cancelled' 再 SUM(weight)：后者依赖「cancelled
   不可能是 done」这个前提去省一个条件，而那个前提是写入端的白名单
   保证的（tasks.ts 的 TASK_STATUSES），读的时候不该再假设一遍。

   COALESCE 兜住空集：一条任务都没有时 SUM 返回 NULL 而不是 0 */
const selectTaskWeights = db.prepare(`
  SELECT
    COALESCE(SUM(CASE WHEN status = 'done' THEN weight END), 0) AS done_weight,
    COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN weight END), 0) AS valid_weight
  FROM tasks
  WHERE project_id = ?
`)

interface TaskWeightAggregate {
  done_weight: number
  valid_weight: number
}

/* 分母不为正时回 0，不做除法。走到这儿有三种情况：一个任务都没有、
   任务全被取消（分母是空集），以及 weight 加起来是 0 或负数——
   tasks.ts 只校验 weight「是不是数字」，没拦 0 和负数，
   负权重的除法同样没有意义，一并归到 0。

   不在这里校验项目存不存在：调用方都是先过 requireProject 才走到这，
   项目不存在时 404 已经发出去了，这里再判断一次没人读得到 */
export function calcCompletionRate(projectId: number): number {
  const agg = selectTaskWeights.get(projectId) as TaskWeightAggregate

  return agg.valid_weight > 0
    ? Math.round((agg.done_weight / agg.valid_weight) * 100)
    : 0
}
