import { Router } from 'express'
import { getDetailedCommitLog } from '../git/collector'
import { parseId, requireProject } from '../utils/http'
import { toSnapshotResponse, type SnapshotRow } from '../utils/response'
import { getLatestSnapshot } from '../utils/snapshots'

const router = Router()

/* 「变更记录」页的数据：最近 10 条提交的明细（现采）
   + 最新快照里的未提交变更（读库）。

   提交明细不读快照：快照只在审查时落，两次审查之间仓库可能已经动了很多。
   未提交变更反过来只读最新快照：它要跑 git status 才能现算，
   审查时已经采过一次，再跑一遍既慢又可能和快照对不上
   （和 GET /:projectId/git-dashboard 同一套取舍）。 */

interface UncommittedFile {
  path: string
  /* git 的单字母状态码，和提交里的 files[].status 同一口径 */
  status: string
  /* 老快照没有 changed_files_stats，或采集时 numstat 读失败时为 null，
     界面显示「—」。不按 0 算——0 是在陈述「没有增删行」 */
  insertions: number | null
  deletions: number | null
}

interface UncommittedSummary {
  total: number
  modified: number
  added: number
  deleted: number
  renamed: number
  /* 冲突、类型变更等认不出具体动作的，单独计数，保证 total 能对上 */
  changed: number
  files: UncommittedFile[]
}

/* 两位 porcelain 状态码 → 单字母变更类型。判定顺序和 GitView 的
   fileStatus 一致：重命名 / 复制先判，它们的第二位也可能是 M */
function statusLetter(code: string): string {
  const upper = code.toUpperCase()
  for (const letter of ['R', 'C', 'D', 'A', 'M', 'T', 'U']) {
    if (upper.includes(letter)) return letter
  }
  return upper.trim().charAt(0) || '?'
}

/* 一条 porcelain 记录 → 路径。前两位是状态码，紧随其后是一个分隔空格。
   只去掉一个空格、不 trimStart：文件名本身允许以空格开头。
   重命名 / 复制那条已经是 "R  旧 -> 新"（collector.ts 的 parsePorcelain），
   和 changed_files_stats 的路径口径一致，直接拿去对行数 */
function parseChangedFileEntry(entry: string): { code: string; path: string } {
  const rest = entry.slice(2)
  return {
    code: entry.slice(0, 2),
    path: rest.startsWith(' ') ? rest.slice(1) : rest,
  }
}

/* 最新快照里的未提交变更。没有快照、最近一次采集失败、
   或快照里没有 changed_files（老数据异常）时返回 null：
   这三种情况都是「没观测到」，不能组装成一份 0 变更的干净工作区（铁律 7） */
function uncommittedSummary(projectId: number): UncommittedSummary | null {
  const snapshot = getLatestSnapshot(projectId) as SnapshotRow | null
  if (snapshot === null || snapshot.status !== 'success') return null

  const parsed = toSnapshotResponse(snapshot)
  if (parsed.changed_files === null) return null

  /* 行数按路径挂。老快照没有这一列，整列为 null，每个文件都显示「—」 */
  const stats = new Map(
    (parsed.changed_files_stats ?? []).map((item) => [item.path, item])
  )

  const summary: UncommittedSummary = {
    total: 0,
    modified: 0,
    added: 0,
    deleted: 0,
    renamed: 0,
    changed: 0,
    files: [],
  }

  for (const entry of parsed.changed_files) {
    const { code, path } = parseChangedFileEntry(entry)
    const status = statusLetter(code)
    const stat = stats.get(path)

    summary.files.push({
      path,
      status,
      insertions: stat?.insertions ?? null,
      deletions: stat?.deletions ?? null,
    })

    /* 计数按界面的展示分类走：R 和 C 都归「重命名」，
       M 和 T（类型变更）都归「修改」，其余进兜底的「变更」 */
    if (status === 'R' || status === 'C') summary.renamed += 1
    else if (status === 'D') summary.deleted += 1
    else if (status === 'A') summary.added += 1
    else if (status === 'M' || status === 'T') summary.modified += 1
    else summary.changed += 1
  }

  summary.total = summary.files.length
  return summary
}

// GET /api/projects/:projectId/commit-log
router.get('/:projectId/commit-log', async (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const log = await getDetailedCommitLog(project.repo_path)

    /* 仓库读不了回 500，不拿空数组冒充「这个仓库没有提交」。
       具体原因只进日志：git 的报错里可能带用户的绝对路径和设备名，
       不往浏览器发（同 git-dashboard） */
    if (!log.ok) {
      console.error(
        `GET /api/projects/${project.id}/commit-log failed:`,
        log.error ?? '未知错误'
      )
      res.status(500).json({ error: '读取提交记录失败' })
      return
    }

    res.json({
      uncommitted: uncommittedSummary(project.id),
      commits: log.commits,
    })
  } catch (err) {
    console.error(`GET /api/projects/${project.id}/commit-log failed:`, err)
    res.status(500).json({ error: '读取提交记录失败' })
  }
})

export default router
