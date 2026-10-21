import { Router } from 'express'
import { db } from '../db'
import { parseId, requireProject } from '../utils/http'
import type { SnapshotRow } from '../utils/response'

const router = Router()

/* 最近两条成功快照。只比成功快照 */
const selectRecentSuccess = db.prepare(`
  SELECT * FROM snapshots
  WHERE project_id = ? AND status = 'success'
  ORDER BY created_at DESC, id DESC
  LIMIT 2
`)

/* 两次快照之间完成的任务。判据是 updated_at 落在区间内且当前状态为 done：
   M1 没有 task_history，拿不到「当时」的状态，只能用更新时刻近似。
   已知的偏差：一条早就完成的任务如果在区间内又改了标题，会被再算一次完成；
   完成之后又被改回别的状态，则不会出现在这里。要精确处理得等 M2 的
   task_history。区间取左开右闭：上一次快照那一刻的状态已经在上一轮里，
   这一轮只数那之后到这次快照为止发生的事 */
const selectCompletedTasks = db.prepare(`
  SELECT id, title FROM tasks
  WHERE project_id = ?
    AND status = 'done'
    AND updated_at > ?
    AND updated_at <= ?
  ORDER BY updated_at ASC, id ASC
`)

/* 两次快照之间新建的任务。同样左开右闭 */
const countAddedTasks = db.prepare(`
  SELECT COUNT(*) AS count FROM tasks
  WHERE project_id = ?
    AND created_at > ?
    AND created_at <= ?
`)

/* 解析 json 成 js 数组 */
function parseJsonArray(raw: string | null): string[] {
  if (raw === null) return []
  return JSON.parse(raw) as string[]
}

/* 提交行的比对键。git log --oneline 一行是「短 hash + 空格 + 标题」，
   同一条提交的内容固定，但 hash 的缩写长度不是固定的（git 遇到前缀
   歧义会自己加长），所以不整行比，只取前 7 位——那是 hash 前缀，
   同一条提交怎么缩写都落在同一段 */
function commitKey(line: string): string {
  return line.slice(0, 7)
}

/* 在 current 里、但不在 previous 里的项。 */
function addedIn(
  current: string[],
  previous: string[],
  key: (item: string) => string
): string[] {
  const seen = new Set(previous.map(key))
  return current.filter((item) => !seen.has(key(item)))
}

// GET /api/projects/:projectId/diffs
router.get('/:projectId/diffs', (req, res) => {
  /* 项目不存在回 404，和 stats / snapshots 一致：
     空结果看起来像「这个项目还没审查过」，和 projectId 传错分不开 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    /* 倒序，所以 [0] 是最新（current）、[1] 是上一次（previous）。
       「上一次」比较新，保证 is_baseline 只出现在真正只有一条成功快照时 */
    const rows = selectRecentSuccess.all(project.id) as SnapshotRow[]
    const current = rows[0]
    const previous = rows[1]

    /* 没有成功快照不是错误：项目刚建、还没审查过是正常状态，
       回 200 + status 让前端按状态渲染，不用把 404 当业务分支处理 */
    if (!current) {
      res.json({ status: 'no_records' })
      return
    }

    /* 只有一条成功快照时没有可比对象，标成基线  */
    if (!previous) {
      res.json({
        status: 'baseline',
        is_baseline: true,
        current_snapshot_id: current.id,
      })
      return
    }

    const currentCommits = parseJsonArray(current.recent_commits)
    const previousCommits = parseJsonArray(previous.recent_commits)
    const currentFiles = parseJsonArray(current.changed_files)
    const previousFiles = parseJsonArray(previous.changed_files)

    /* 任务变化同样只看这两条快照之间的窗口。时间在库里是
       "YYYY-MM-DD HH:MM:SS" 的 UTC 文本，同一格式下字典序即时间序 */
    /* 带上 id：M3 的 Evidence Pack 要拿 `task:<id>` 做证据引用，
       只有标题的话重名任务分不清，也没法进白名单（docs/Agent设计规范.md 2.4） */
    const completedTasks = selectCompletedTasks.all(
      project.id,
      previous.created_at,
      current.created_at
    ) as { id: number; title: string }[]
    const addedTasks = countAddedTasks.get(
      project.id,
      previous.created_at,
      current.created_at
    ) as { count: number }

    res.json({
      status: 'diff',
      is_baseline: false,
      current_snapshot_id: current.id,
      previous_snapshot_id: previous.id,
      commits_added: addedIn(currentCommits, previousCommits, commitKey),
      /* 变更文件用整行比：porcelain 行里带着状态码，同一个文件从
         「已修改」变成「已暂存」会算成一进一出，这正是两次快照之间
         实际发生的变化，不该被路径抹平 */
      changed_files_added: addedIn(currentFiles, previousFiles, (item) => item),
      changed_files_removed: addedIn(previousFiles, currentFiles, (item) => item),
      branch_changed: current.branch !== previous.branch,
      old_branch: previous.branch,
      new_branch: current.branch,
      /* 是列表不是计数：界面要交代「具体是哪几个任务」，M3 还要按 id 引用。
         计数用 length 就够，不再单发一个和它对不上号的任务数 */
      tasks_completed: completedTasks.map((task) => ({
        id: task.id,
        title: task.title,
      })),
      tasks_added: addedTasks.count,
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/diffs failed:', err)
    res.status(500).json({ error: '计算快照差异失败' })
  }
})

export default router
