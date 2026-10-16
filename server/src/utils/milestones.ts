import { db } from '../db'

/* 下一个里程碑：未完成的里头 due_date 最早的那个。
   统计接口要用，项目总览接口也要用，所以放 utils 让两处共用一份 SQL。 */

/* `due_date IS NULL` 必须排在最前面：due_date 是选填列（db.ts 里没有
   NOT NULL），不管它的话 SQLite 按 ASC 会把 NULL 排在所有日期之前，
   于是一个没填日期的里程碑会盖过全部有日期的，成为「最近的」——
   没日期这件事谈不上最近。所以有日期的优先，全都没日期时才轮到它们。

   id ASC 兜底，不能省（CLAUDE.md 第八节）：同一天的两个里程碑只按
   due_date 排序时返回哪条由查询计划决定 */
const selectNextMilestone = db.prepare(`
  SELECT title, due_date FROM milestones
  WHERE project_id = ? AND status <> 'done'
  ORDER BY due_date IS NULL, due_date ASC, id ASC
  LIMIT 1
`)

/* 返回整个对象而不是挨个给字段开参数：以后还要带上别的列时，
   改的只是这条 SQL 和下面的接口，两处调用点都不用跟着动。

   due_date 是可空列（db.ts 里没有 NOT NULL），所以可能是 null——
   上面那条 ORDER BY 让有日期的排在前面，但没有日期并非不可能，
   真取到一个没填日期的里程碑时它是 null，调用方按「没有日期」处理。

   状态条件写 `<> 'done'` 而不是把 not_started / in_progress 枚举出来：
   白名单是写入端的事（milestones.ts 的 MILESTONE_STATUSES），
   这里问的是「还没完成的」，用排除法写才和意图一致——
   枚举写法会在白名单加值（比如以后加一个 deferred）时静默漏掉新状态。

   没有未完成的里程碑时返回 null，调用方自己决定显示「—」还是别的 */
interface NextMilestone {
  title: string
  due_date: string | null
}

export function getNextMilestone(projectId: number): NextMilestone | null {
  const row = selectNextMilestone.get(projectId) as NextMilestone | undefined

  return row ?? null
}
