import { Router } from 'express'
import { db } from '../db'

/* 路径参数是字符串，转成数字再用。正整数以外（非数字、0、负数、小数）一律 null：
   id 是自增主键、从 1 开始，其余值不可能对应任何一行（同 tasks.ts / milestones.ts） */
function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* snapshots 表的一行。recent_commits / changed_files 在库里是 JSON 字符串，
   类型写成 string 而不是数组，就是为了让「忘了 parse」在类型上过不去 */
export interface SnapshotRow {
  id: number
  project_id: number
  status: 'success' | 'failed'
  branch: string | null
  head: string | null
  recent_commits: string | null
  changed_files: string | null
  untracked_count: number | null
  error_message: string | null
  created_at: string
}

/* 对外的快照。JSON 列在这里是数组——CLAUDE.md 第五节：JSON 字段
   写入前 stringify、读取后 parse，所以出库之前先还原 */
export interface SnapshotResponse
  extends Omit<SnapshotRow, 'recent_commits' | 'changed_files'> {
  recent_commits: string[] | null
  changed_files: string[] | null
}

/* 没有 try/catch 兜 JSON.parse：这两列只由 reviews.ts 的 toJsonColumn 写入，
   要么是 NULL 要么是 stringify 出来的合法 JSON。真解析不了说明库被外部改过，
   那种情况该让 500 暴露出来，而不是静默还一个空数组、
   把坏数据伪装成「没有变更」 */
function parseJsonColumn(raw: string | null): string[] | null {
  return raw === null ? null : (JSON.parse(raw) as string[])
}

/* 快照的对外形状定在这里，写入方（routes/reviews.ts）import 这个函数复用。

   两处各写一份的话（采集那边一份、列表这边一份），改字段时很容易只改一处，
   同一张表的 POST 和 GET 就会返回两种 shape——比如 POST 回来的 recent_commits
   是数组、GET 列表里的是 JSON 字符串。接口本来就要求「和 POST 返回一致」，
   保证一致最省事的做法是同一段序列化代码，不是两份看着一样的代码 */
export function toSnapshotResponse(row: SnapshotRow): SnapshotResponse {
  return {
    ...row,
    recent_commits: parseJsonColumn(row.recent_commits),
    changed_files: parseJsonColumn(row.changed_files),
  }
}

const router = Router()

/* 只取 id，不 SELECT *：这里只问「项目在不在」，
   多取的列没人读，改表时还得跟着看（同 stats.ts） */
const selectProjectById = db.prepare('SELECT id FROM projects WHERE id = ?')

const DEFAULT_LIMIT = 20

/* limit 上限。M2 起每个项目会按定时任务持续采集，留存期 90 天，
   单个项目攒到几千条是正常的，每条还带着最多 20 条提交的 JSON。
   没有上限的话一个 ?limit=999999 就能把整张表拉进内存再序列化一遍，
   前端一次也渲染不了那么多 */
const MAX_LIMIT = 100

/* limit 取值：不传用默认，非法或超上限回 null 由调用方回 400。

   非法值不静默退回 20：前端写了 ?limit=abc 却收到 20 条，
   看起来跟正常工作一模一样，这个 bug 会一直藏着。
   超上限也不截断成 100：调用方以为拿到了全部、界面显示「共 100 条」，
   而实际有一千条——宁可报错说清上限是多少 */
function parseLimit(value: unknown): number | null {
  if (value === undefined || value === '') return DEFAULT_LIMIT
  if (typeof value !== 'string') return null
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return null
  return n
}

/* 倒序取最新的一批，末尾的 id DESC 不能省（CLAUDE.md 第八节）：
   created_at 是 datetime('now')，精度到秒，同一秒内落的两条快照
   时间完全相同，只按 created_at 排序时谁在前由查询计划决定 */
const selectByProject = db.prepare(`
  SELECT * FROM snapshots
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT ?
`)

// GET /api/projects/:projectId/snapshots
router.get('/:projectId/snapshots', (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 项目不存在回 404，不回空数组：
     空数组看着像「这个项目还没审查过」，和「projectId 传错了」长得一样，
     前端分不出哪个是哪个（同 stats.ts / reviews.ts） */
  if (projectId === null || !selectProjectById.get(projectId)) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  const limit = parseLimit(req.query.limit)
  if (limit === null) {
    res.status(400).json({
      error: `limit 必须是 1 到 ${MAX_LIMIT} 之间的整数`,
      field: 'limit',
    })
    return
  }

  try {
    const rows = selectByProject.all(projectId, limit) as SnapshotRow[]
    res.json(rows.map(toSnapshotResponse))
  } catch (err) {
    console.error('GET /api/projects/:projectId/snapshots failed:', err)
    res.status(500).json({ error: '查询快照列表失败' })
  }
})

export default router
