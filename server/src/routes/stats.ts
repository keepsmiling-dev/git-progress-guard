import { Router } from 'express'
import { db } from '../db'
import { parseId, requireProject } from '../utils/http'
/* 完成率和 next_milestone 的算法都不在这个文件里：总览接口也要用同样的数，
   两处各写一份 SQL，改规则时容易只改一处，两个页面对同一个项目报出
   不同的完成率。见 utils/stats.ts 和 utils/milestones.ts */
import { calcCompletionRate } from '../utils/stats'
import { getNextMilestone } from '../utils/milestones'

/* 聚合结果。列名和下面 SQL 的别名一一对应，接口自己用，不对外暴露 */
interface TaskAggregate {
  done_count: number
  in_progress_count: number
}

const router = Router()

/* 两个计数从同一条 SQL 出，不拆成两条：分开查的话两次查询之间任务可能被改，
   一个数来自改动前、另一个来自改动后，界面上就会出现「3 个已完成、
   0 个进行中」这种对不上的组合。SQLite 单条语句跑在一个隐式事务里，
   这两个数取自同一时刻。

   完成率不在这条 SQL 里了。它按权重算（CLAUDE.md 铁律 4），
   规则和查询都在 utils/stats.ts，总览接口共用同一份；
   于是这个接口的完成率和上面两个计数来自两条语句。这没有引入新问题：
   better-sqlite3 是同步 API，两条之间没有 await，同一进程里没有别的
   代码能挤进来改任务——原先「一条 SQL 出四个数」防的正是这件事 */
const selectTaskStats = db.prepare(`
  SELECT
    COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done_count,
    COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count
  FROM tasks
  WHERE project_id = ?
`)

// GET /api/projects/:projectId/stats
router.get('/:projectId/stats', (req, res) => {
  /* 项目不存在回 404，不回一份全 0 的统计：
     全 0 看着像「这个项目还没建任务」，和「projectId 传错了」长得一样，
     前端分不出哪个是哪个（同 milestones.ts 列表接口） */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const agg = selectTaskStats.get(project.id) as TaskAggregate

    res.json({
      completion_rate: calcCompletionRate(project.id),
      done_count: agg.done_count,
      in_progress_count: agg.in_progress_count,
      /* 取 title：接口这个字段是字符串（没有未完成的里程碑时 null），
         而函数返回整个对象，将来带上 due_date 时这里不用改 */
      next_milestone: getNextMilestone(project.id)?.title ?? null,
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/stats failed:', err)
    res.status(500).json({ error: '查询项目统计失败' })
  }
})

export default router
