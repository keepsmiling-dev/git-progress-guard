import { Router, type Response } from 'express'
import { db } from '../db'

/* 里程碑状态白名单，三档。
   需求文档只在计划与完成率那节给「任务」定了五档（未开始/进行中/受阻/已完成/取消），
   里程碑没有单独定义过值域；而 blocked / cancelled 是任务语义——
   任务被阻塞不代表这个阶段被阻塞，里程碑也不该被「取消」掉。
   和 tasks.ts 同一个道理：列是 TEXT，数据库不拦错值，写成 'doing' 也能存进去，
   要等前端拿它去映射中文时才暴露，所以在入口拦掉，报 400 */
const MILESTONE_STATUSES = ['not_started', 'in_progress', 'done'] as const

type MilestoneStatus = (typeof MILESTONE_STATUSES)[number]

function isMilestoneStatus(value: string): value is MilestoneStatus {
  return (MILESTONE_STATUSES as readonly string[]).includes(value)
}

/* 接口命名约定（CLAUDE.md 第八节）：响应体一律 snake_case，和数据库列名一致，
   行读出来直接发，中间不隔一层翻译。请求体收 camelCase，
   只在入口那几处转成列名，出口不转。

   所以这个 interface 同时是返回类型：它就是 milestones 表的一行 */
interface Milestone {
  id: number
  project_id: number
  title: string
  due_date: string | null
  status: MilestoneStatus
  done_criteria: string | null
  created_at: string
  updated_at: string
}

/* 路径参数和请求体里的 id 都是字符串，转成数字再用。
   正整数以外（非数字、0、负数、小数）一律 null：id 是自增主键、从 1 开始，
   其余值不可能对应任何一行，与其拿去查一次库，不如直接当「不存在」 */
function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* 选填文本字段：null、空串、只有空白一律当「没填」，存 NULL。
   非字符串（数字、对象…）也当没填，不报 400——
   这几个字段既不参与计算也不参与判断，为一个写错类型的花括号
   打断整次保存不值得 */
function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/* 400 一律带 field，指名是哪个字段有问题（同 tasks.ts / projects.ts）。
   前端靠它把错误钉到对应的输入框下面，不去猜中文文案 */
function badRequest(res: Response, message: string, field: string): void {
  res.status(400).json({ error: message, field })
}

const router = Router()

const selectByProject = db.prepare(
  'SELECT * FROM milestones WHERE project_id = ? ORDER BY id ASC',
)
const selectMilestoneById = db.prepare('SELECT * FROM milestones WHERE id = ?')
const selectProjectById = db.prepare('SELECT id FROM projects WHERE id = ?')
const insertMilestone = db.prepare(`
  INSERT INTO milestones (project_id, title, due_date, status, done_criteria)
  VALUES (@projectId, @title, @dueDate, @status, @doneCriteria)
`)
const deleteMilestone = db.prepare('DELETE FROM milestones WHERE id = ?')

// GET /api/projects/:projectId/milestones
router.get('/projects/:projectId/milestones', (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 项目不存在时回 404，不回空数组：空数组看着像「这个项目还没建里程碑」，
     和「projectId 传错了」长得一模一样，前端分不出哪个是哪个 */
  if (projectId === null || !selectProjectById.get(projectId)) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  try {
    const rows = selectByProject.all(projectId) as Milestone[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/milestones failed:', err)
    res.status(500).json({ error: '查询里程碑列表失败' })
  }
})

// POST /api/projects/:projectId/milestones
router.post('/projects/:projectId/milestones', (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 显式查一次项目，不让外键约束去抛错：FK 违例在 better-sqlite3 里
     是个普通异常，落到下面的 catch 会变成 500，
     把「项目 id 传错了」报成「服务器出错」，排查方向就歪了 */
  if (projectId === null || !selectProjectById.get(projectId)) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) {
    badRequest(res, 'title 为必填项', 'title')
    return
  }

  /* 选填的 status 没传就补数据库的默认值 not_started，
     另外两个存 NULL——「没填」和「填了空串」在库里是两回事 */
  let status: MilestoneStatus = 'not_started'
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !isMilestoneStatus(body.status)) {
      badRequest(res, `status 只能是 ${MILESTONE_STATUSES.join(' / ')}`, 'status')
      return
    }
    status = body.status
  }

  try {
    const info = insertMilestone.run({
      projectId,
      title,
      dueDate: toNullableText(body.dueDate),
      status,
      doneCriteria: toNullableText(body.doneCriteria),
    })
    const created = selectMilestoneById.get(
      Number(info.lastInsertRowid),
    ) as Milestone
    res.status(201).json(created)
  } catch (err) {
    console.error('POST /api/projects/:projectId/milestones failed:', err)
    res.status(500).json({ error: '创建里程碑失败' })
  }
})

// PUT /api/milestones/:id
router.put('/milestones/:id', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '里程碑不存在' })
    return
  }

  const existing = selectMilestoneById.get(id) as Milestone | undefined
  if (!existing) {
    res.status(404).json({ error: '里程碑不存在' })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  /* 列名 → 新值的补丁，只有请求里真的出现的字段才放进来，最后按这些键拼 SET。
     写死成一条覆盖所有列的 UPDATE 的话，没传的字段会被 undefined 灌成 NULL，
     出现「只想改 title，结果 due_date 被清空」 */
  const patch: Record<string, string | number | null> = {}

  if (body.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) {
      badRequest(res, 'title 不能为空', 'title')
      return
    }
    patch.title = title
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !isMilestoneStatus(body.status)) {
      badRequest(res, `status 只能是 ${MILESTONE_STATUSES.join(' / ')}`, 'status')
      return
    }
    patch.status = body.status
  }

  /* 判断一律用 !== undefined，不能写成 if (body.dueDate)：
     后者会把 null 和空串也当成「没传」，用户想清空日期就会没反应。
     传了空串 / null 就是要清空，toNullableText 存 NULL */
  if (body.dueDate !== undefined) {
    patch.due_date = toNullableText(body.dueDate)
  }

  if (body.doneCriteria !== undefined) {
    patch.done_criteria = toNullableText(body.doneCriteria)
  }

  /* project_id 不在可改字段里，请求体里传了也读不到、不会进 patch，静默忽略。
     里程碑不能换项目：它的 project_id 是 tasks.milestone_id 判断归属的基准，
     挪走之后原项目里挂着它的任务就变成「A 项目的任务指向 B 项目的里程碑」，
     而外键只看 milestones 表里有没有这一行、不看它归谁，拦不住——
     这种串项目只有等按里程碑汇总任务时才看得出来 */

  const columns = Object.keys(patch)
  if (columns.length === 0) {
    /* 一个字段都没传：直接回当前行，不白跑一次 UPDATE。
       也不能不返回——调用方拿不到东西，就分不清是「没改动」还是「请求失败了」 */
    res.json(existing)
    return
  }

  /* patch 的键都是上面硬编码的列名，不含请求体里的任何原文，
     所以拼进 SQL 是安全的，带不进注入。

     updated_at 必须在 SET 里显式写：建表时的 DEFAULT (datetime('now'))
     只在 INSERT 时生效，UPDATE 不碰它——不赋值的话它会一直停在创建时间 */
  const assignments = [
    ...columns.map((column) => `${column} = @${column}`),
    "updated_at = datetime('now')",
  ].join(', ')

  try {
    db.prepare(`UPDATE milestones SET ${assignments} WHERE id = @id`).run({
      ...patch,
      id,
    })
    const updated = selectMilestoneById.get(id) as Milestone
    res.json(updated)
  } catch (err) {
    console.error('PUT /api/milestones/:id failed:', err)
    res.status(500).json({ error: '更新里程碑失败' })
  }
})

// DELETE /api/milestones/:id
router.delete('/milestones/:id', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '里程碑不存在' })
    return
  }

  try {
    /* 用 changes 判断删没删到，不先 SELECT 一次：少一次查询，
       也少一个「刚查到、删的时候没了」的窗口。

       挂在这个里程碑上的任务由外键 ON DELETE SET NULL（db.ts）自动把
       milestone_id 置空，任务本身保留，这里不用额外处理 */
    const info = deleteMilestone.run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: '里程碑不存在' })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    console.error('DELETE /api/milestones/:id failed:', err)
    res.status(500).json({ error: '删除里程碑失败' })
  }
})

export default router
