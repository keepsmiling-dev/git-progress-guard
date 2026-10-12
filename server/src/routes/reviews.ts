import { Router } from 'express'
import { db } from '../db'
import { collectSnapshot } from '../git/collector'
/* 快照的对外形状（SnapshotRow / SnapshotResponse / toSnapshotResponse）
   定义在 snapshots.ts，那边是读快照的接口，这边是写快照的。
   两边共用同一份序列化，POST 和 GET 返回的字段才不会各长一样 */
import { toSnapshotResponse, type SnapshotRow } from './snapshots'

/* 路径参数是字符串，转成数字再用。正整数以外（非数字、0、负数、小数）一律 null：
   id 是自增主键、从 1 开始，其余值不可能对应任何一行（同 tasks.ts / milestones.ts） */
function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

const router = Router()

/* 只取 repo_path，不 SELECT *：这条 SQL 的用途就是采集要的路径，
   多取的列没人读，改表时还得跟着看 */
const selectProjectById = db.prepare(
  'SELECT id, repo_path FROM projects WHERE id = ?'
)

/* 一条 INSERT 新增一条，不做任何「先删旧的」或 UPSERT：
   每次审查都要留下独立快照，改写成 upsert 就等于把历史抹了。
   采集失败时除 error_message 外全是 null——失败快照只交代失败，
   不夹带上一次的残留数据，否则界面上分不清哪份是这次的结果 */
const insertSnapshot = db.prepare(`
  INSERT INTO snapshots (
    project_id, status, branch, head, recent_commits,
    changed_files, untracked_count, error_message
  )
  VALUES (
    @projectId, @status, @branch, @head, @recentCommits,
    @changedFiles, @untrackedCount, @errorMessage
  )
`)

/* 回读刚插入的那一行，而不是把入参拼一份返回：
   id 和 created_at 由数据库生成（默认 datetime('now')），
   自己拼的话这两个字段要么缺、要么和服务端时钟对不上 */
const selectSnapshotById = db.prepare('SELECT * FROM snapshots WHERE id = ?')

/* 查「上次成功快照」的语句长这样：

   SELECT * FROM snapshots
   WHERE project_id = ? AND status = 'success'
   ORDER BY created_at DESC, id DESC
   LIMIT 1

   末尾那个 id DESC 不能省。created_at 是 datetime('now')，精度到秒，
   同一秒内连点两次手动审查会得到两条 created_at 完全相同的快照，
   只按时间排序时返回哪条由查询计划决定，不保证是最新那条——
   而「上次成功快照永远能查到」是 docs/数据模型.md 的硬性要求。
   见 CLAUDE.md 第八节。 */


/* JSON 列入参可能是 null。不能直接 JSON.stringify：
   JSON.stringify(null) 得到字符串 "null"，落库后是个有值的字符串，
   和「这列没数据」差得很远——快照表的这几列本来就用 NULL 表示没有 */
function toJsonColumn(value: string[] | null): string | null {
  return value === null ? null : JSON.stringify(value)
}

/* 读回来的那两列交给 toSnapshotResponse 还原成数组，本文件只管写入一侧 */

// POST /api/projects/:projectId/review
router.post('/:projectId/review', async (req, res) => {
  const projectId = parseId(req.params.projectId)
  const project =
    projectId === null
      ? undefined
      : (selectProjectById.get(projectId) as
          | { id: number; repo_path: string }
          | undefined)

  /* 项目不存在回 404，不假装采集成了一条失败快照：
     project_id 有外键（db.ts），拿一个不存在的 id 去插会直接抛约束错误，
     变成 500——那看着像服务端出了故障，而实际只是 projectId 传错了 */
  if (projectId === null || !project) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  try {
    /* collectSnapshot 不抛异常（见 collector.ts 顶部说明），
       任何失败都通过返回值的 status 报出来，所以这里只有一种情况：
       下面统一按「入库一条快照」处理，成功失败都走同一条路径 */
    const result = await collectSnapshot(project.repo_path)

    const info = insertSnapshot.run({
      projectId,
      status: result.status,
      branch: result.branch,
      head: result.head,
      recentCommits: toJsonColumn(result.recentCommits),
      changedFiles: toJsonColumn(result.changedFiles),
      untrackedCount: result.untrackedCount,
      errorMessage: result.errorMessage,
    })

    const snapshot = selectSnapshotById.get(
      Number(info.lastInsertRowid)
    ) as SnapshotRow

    /* 采集失败也回 201 而不是 500：这次请求确实成功地新增了一条快照，
       只是这条快照记录的是「采集失败」。前端靠 body 里的 status 区分，
       两者都拿得到 id 和 created_at，也能照常进历史列表 */
    res.status(201).json(toSnapshotResponse(snapshot))
  } catch (err) {
    console.error('POST /api/projects/:projectId/review failed:', err)
    res.status(500).json({ error: '审查失败' })
  }
})

export default router
