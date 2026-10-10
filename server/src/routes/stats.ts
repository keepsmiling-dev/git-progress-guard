import { Router } from 'express'
import { db } from '../db'

/* 路径参数是字符串，转成数字再用。正整数以外（非数字、0、负数、小数）一律 null：
   id 是自增主键、从 1 开始，其余值不可能对应任何一行（同 tasks.ts / milestones.ts） */
function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* 聚合结果。列名和下面 SQL 的别名一一对应，接口自己用，不对外暴露 */
interface TaskAggregate {
  done_weight: number
  valid_weight: number
  done_count: number
  in_progress_count: number
}

const router = Router()

const selectProjectById = db.prepare('SELECT id FROM projects WHERE id = ?')

/* 一条 SQL 出四个数，不拆成三条查询拼结果：
   分开查的话两次查询之间任务可能被改，分子来自旧的、分母来自新的，
   完成率和计数会互相打架。SQLite 单条语句跑在一个隐式事务里，
   这几个数取自同一时刻。

   完成率只按任务权重算（CLAUDE.md 铁律 4），不看提交数、不看任务条数，
   也不看里程碑状态——里程碑只用来出 next_milestone 那一个字段 */
const selectTaskStats = db.prepare(`
  SELECT
    -- 已完成任务的权重之和，完成率的分子
    COALESCE(SUM(CASE WHEN status = 'done' THEN weight END), 0) AS done_weight,
    -- 有效任务的权重之和，完成率的分母；取消的任务不进分母（铁律 4）
    COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN weight END), 0) AS valid_weight,
    COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done_count,
    COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count
  FROM tasks
  WHERE project_id = ?
`)

/* 下一个里程碑：未完成的里头 due_date 最早的那个。

   `due_date IS NULL` 必须排在最前面：due_date 是选填列（db.ts 里没有 NOT NULL），
   不管它的话 SQLite 按 ASC 会把 NULL 排在所有日期之前，
   于是一个没填日期的里程碑会盖过全部有日期的，成为「最近的」——
   没日期这件事谈不上最近。所以有日期的优先，全都没日期时才轮到它们。

   id ASC 只是让同一天的两个里程碑有个稳定顺序，不然同分时返回哪条看查询计划 */
const selectNextMilestone = db.prepare(`
  SELECT title FROM milestones
  WHERE project_id = ? AND status <> 'done'
  ORDER BY due_date IS NULL, due_date ASC, id ASC
  LIMIT 1
`)

// GET /api/projects/:projectId/stats
router.get('/:projectId/stats', (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 项目不存在回 404，不回一份全 0 的统计：
     全 0 看着像「这个项目还没建任务」，和「projectId 传错了」长得一样，
     前端分不出哪个是哪个（同 milestones.ts 列表接口） */
  if (projectId === null || !selectProjectById.get(projectId)) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  try {
    const agg = selectTaskStats.get(projectId) as TaskAggregate
    const next = selectNextMilestone.get(projectId) as
      | { title: string }
      | undefined

    /* 分母不为正时回 0，不算除法。走到这里有三种情况：
       一个任务都没有、任务全被取消（分母空集），
       以及 weight 加起来是 0 或负数——tasks.ts 只校验 weight「是不是数字」，
       没拦 0 和负数，负权重的除法同样没有意义，一并归到 0 */
    const completionRate =
      agg.valid_weight > 0
        ? Math.round((agg.done_weight / agg.valid_weight) * 100)
        : 0

    res.json({
      completion_rate: completionRate,
      done_count: agg.done_count,
      in_progress_count: agg.in_progress_count,
      next_milestone: next ? next.title : null,
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/stats failed:', err)
    res.status(500).json({ error: '查询项目统计失败' })
  }
})

export default router
