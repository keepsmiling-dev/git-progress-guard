import { Router } from 'express'
import { parseId, requireProject } from '../utils/http'
import { computeSnapshotDiff } from '../utils/diffs'

const router = Router()

/* 差异的计算在 utils/diffs.ts：M3 的 Evidence Pack 要用同一份结果。
   这个文件只负责把结构化结果映射成接口响应，口径（比哪两条快照、
   哪些算新增）全在那一边，不在这里写第二遍。 */

// GET /api/projects/:projectId/diffs
router.get('/:projectId/diffs', (req, res) => {
  /* 项目不存在回 404，和 stats / snapshots 一致：
     空结果看起来像「这个项目还没审查过」，和 projectId 传错分不开 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const diff = computeSnapshotDiff(project.id)

    /* 没有成功快照不是错误：项目刚建、还没审查过是正常状态，
       回 200 + status 让前端按状态渲染，不用把 404 当业务分支处理 */
    if (diff.status === 'no_records') {
      res.json({ status: 'no_records' })
      return
    }

    /* 只有一条成功快照时没有可比对象，标成基线  */
    if (diff.status === 'baseline') {
      res.json({
        status: 'baseline',
        is_baseline: true,
        current_snapshot_id: diff.current.id,
      })
      return
    }

    res.json({
      status: 'diff',
      is_baseline: false,
      current_snapshot_id: diff.current.id,
      previous_snapshot_id: diff.previous.id,
      commits_added: diff.commits_added,
      changed_files_added: diff.changed_files_added,
      changed_files_removed: diff.changed_files_removed,
      branch_changed: diff.branch_changed,
      old_branch: diff.previous.branch,
      new_branch: diff.current.branch,
      /* 是列表不是计数：界面要交代「具体是哪几个任务」，M3 还要按 id 引用。
         计数用 length 就够，不再单发一个和它对不上号的任务数 */
      tasks_completed: diff.tasks_completed.map((task) => ({
        id: task.id,
        title: task.title,
      })),
      task_status_changes: diff.task_status_changes,
      tasks_added: diff.tasks_added_count,
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/diffs failed:', err)
    res.status(500).json({ error: '计算快照差异失败' })
  }
})

export default router
