import { Router } from 'express'
import { db } from '../db'
import { badRequest, parseId, requireProject } from '../utils/http'
import { toSnapshotResponse, type SnapshotRow } from '../utils/response'

const router = Router()

const DEFAULT_LIMIT = 20

/* limit 上限。M2 起每个项目会按定时任务持续采集，留存期 90 天，
   单个项目攒到几千条是正常的，每条还带着最多 20 条提交的 JSON。*/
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

/* ---------- 按快照 id 直接取一条 ---------- */

/* 报告页的「原始快照」弹窗用。和报告接口（/api/snapshots/:snapshotId/review）
   同一个理由：地址里只有快照 id，直接粘链接时前端不知道它属于哪个项目。
   也不走项目下的列表接口——那条最多 100 条（MAX_LIMIT），
   报告比这更老时按 id 去找必然落空，而这里要的是一条确定的记录。

   顺带 JOIN 出项目时区：弹窗里的采集时间和提交时间都要按项目时区展示
   （铁律 9），而快照自己的 created_at 是 UTC，没有时区没法换算。
   只有这条单条接口带 project_timezone；列表 / POST 的响应形状不变，
   那些页面不需要这一列 */
interface SnapshotDetailRow extends SnapshotRow {
  /* 老库里的项目可能为 NULL，前端退回浏览器本地时区 */
  project_timezone: string | null
}

const selectById = db.prepare(`
  SELECT s.*, p.timezone AS project_timezone
  FROM snapshots s
  JOIN projects p ON p.id = s.project_id
  WHERE s.id = ?
`)

export const snapshotDetailRouter = Router()

// GET /api/snapshots/:snapshotId
snapshotDetailRouter.get('/:snapshotId', (req, res) => {
  const snapshotId = parseId(req.params.snapshotId)

  /* 非正整数和查不到走同一个 404：自增主键不可能对应 0 / 负数 / 小数，
     对用户来说都是「这条快照不存在」 */
  if (snapshotId === null) {
    res.status(404).json({ error: '快照不存在' })
    return
  }

  try {
    const row = selectById.get(snapshotId) as SnapshotDetailRow | undefined

    if (row === undefined) {
      res.status(404).json({ error: '快照不存在' })
      return
    }

    /* project_timezone 只在单条接口上追加，不并进 toSnapshotResponse：
       那个函数列表和 POST 也在用，加一列会让三处的响应形状一起变 */
    res.json({ ...toSnapshotResponse(row), project_timezone: row.project_timezone })
  } catch (err) {
    console.error('GET /api/snapshots/:snapshotId failed:', err)
    res.status(500).json({ error: '查询快照失败' })
  }
})

// GET /api/projects/:projectId/snapshots
router.get('/:projectId/snapshots', (req, res) => {
  /* 项目不存在回 404，不回空数组（同 stats.ts / reviews.ts）。
     守卫排在 limit 校验前面是有意的：两个参数都错时先报项目，
     理由和改动前一致——原先也是先查项目再解析 limit */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const limit = parseLimit(req.query.limit)
  if (limit === null) {
    badRequest(res, `limit 必须是 1 到 ${MAX_LIMIT} 之间的整数`, 'limit')
    return
  }

  try {
    const rows = selectByProject.all(project.id, limit) as SnapshotRow[]
    res.json(rows.map(toSnapshotResponse))
  } catch (err) {
    console.error('GET /api/projects/:projectId/snapshots failed:', err)
    res.status(500).json({ error: '查询快照列表失败' })
  }
})

export default router
