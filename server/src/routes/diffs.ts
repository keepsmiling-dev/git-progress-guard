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
    })
  } catch (err) {
    console.error('GET /api/projects/:projectId/diffs failed:', err)
    res.status(500).json({ error: '计算快照差异失败' })
  }
})

export default router
