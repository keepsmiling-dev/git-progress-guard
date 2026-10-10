import { Router, type Response } from 'express'
import { db } from '../db'

/* 任务状态白名单，值取自 CLAUDE.md 铁律 10 和 db.ts 的列默认值。
   列是 TEXT，数据库不会拦错值：写成 'doing' 也能存进去，
   要等前端拿它去映射中文时才暴露。所以在入口拦掉，
   报 400 让调用方知道是自己传错了，而不是等出了怪现象再回头查库 */
const TASK_STATUSES = [
  'not_started',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
] as const

type TaskStatus = (typeof TASK_STATUSES)[number]

function isTaskStatus(value: string): value is TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(value)
}

/* 接口命名约定（CLAUDE.md 第八节）：
   响应体一律 snake_case，和数据库列名一致——行读出来直接发，
   中间不隔一层翻译，也就不存在「翻译写错了」这种错。
   请求体收 camelCase（前端习惯），只在入口那几处转成列名，
   出口不转。

   所以这个 interface 同时是返回类型：它就是 tasks 表的一行，
   没有第二个「对外字段名」的版本要对齐 */
interface Task {
  id: number
  project_id: number
  milestone_id: number | null
  title: string
  status: TaskStatus
  weight: number
  due_date: string | null
  done_criteria: string | null
  created_at: string
  updated_at: string
}

/* 路径参数和请求体里的 id 都是字符串，转成数字再用。
   正整数以外（非数字、0、负数、小数）一律 null：
   id 是自增主键、从 1 开始，其余值不可能对应任何一行，
   与其拿去查一次库，不如直接当「不存在」 */
function parseId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* weight 是 REAL，允许小数（0.5 这类）。
   「有没有传」由调用方判断，这里只回答「给了值，值是不是数字」 */
function parseNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !value.trim()) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/* weight 的校验加转换，POST 和 PUT 共用（同 resolveMilestone 的写法：
   返回 { error } 而不是直接发响应，由调用方决定怎么回）。
   两处各写一遍的话，改规则时容易只改一处，同一种输入在新建和编辑上给出不同结果。

   非负这条必须在入口拦，数据库拦不住：tasks.weight 是 REAL、建表时没写
   CHECK 约束，-5 照样能存进去，之后 completion_rate 会算出负数
   （stats 接口只能兜住不发 NaN，兜不住「算出来是负的」这种错值）。

   0 是合法的：等权说的是「没填时补 1」，不是「不许填 0」，
   把权重填成 0 表示这个任务不占权重，是个有意义的输入 */
function parseWeight(value: unknown): { value: number } | { error: string } {
  const parsed = parseNumber(value)
  /* 两条文案不合并成一条：输入 "abc" 时回「不能为负数」是错的方向，
     前端要把这条钉在 weight 输入框下面（第八节），
     文案指错方向比不提示更坏 */
  if (parsed === null) return { error: 'weight 必须是数字' }
  if (parsed < 0) return { error: 'weight 不能为负数' }
  return { value: parsed }
}

/* 选填文本字段：null、空串、只有空白一律当「没填」，存 NULL。
   非字符串（数字、对象…）也当没填，不报 400——
   这几个字段既不参与计算也不参与判断，为一个写错类型的花括号
   打断整次保存不值得 */
function toNullableText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/* 400 一律带 field，指名是哪个字段有问题（同 projects.ts）。
   前端靠它把错误钉到对应的输入框下面，不去猜中文文案——
   文案改一个字，猜法就静默失效了。
   500 不带：那是服务端自己的问题，改哪个输入框都没用 */
function badRequest(res: Response, message: string, field: string): void {
  res.status(400).json({ error: message, field })
}

const router = Router()

const selectByProject = db.prepare(
  'SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC',
)
const selectTaskById = db.prepare('SELECT * FROM tasks WHERE id = ?')
const selectProjectById = db.prepare('SELECT id FROM projects WHERE id = ?')
const selectMilestoneById = db.prepare(
  'SELECT project_id FROM milestones WHERE id = ?',
)
const insertTask = db.prepare(`
  INSERT INTO tasks (project_id, milestone_id, title, status, weight, due_date, done_criteria)
  VALUES (@projectId, @milestoneId, @title, @status, @weight, @dueDate, @doneCriteria)
`)
const deleteTask = db.prepare('DELETE FROM tasks WHERE id = ?')

/* 里程碑要存在，而且得属于同一个项目。
   只查存在性不够：a 项目的任务挂到 b 项目的里程碑上，外键是拦不住的
   （外键只看 milestones 表里有没有这一行，不看它归谁），
   要等按里程碑汇总任务时才看得出两个项目串了。

   返回 { error } 而不是直接发响应：这个函数在 POST 和 PUT 里用法一样，
   但两处「项目」的来源不同（POST 来自路径，PUT 来自这条任务自己），
   所以由调用方传进来 */
function resolveMilestone(
  value: unknown,
  projectId: number,
): { id: number | null } | { error: string } {
  if (value === undefined || value === null || value === '') return { id: null }

  const id = parseId(value)
  if (id === null) return { error: 'milestoneId 必须是正整数' }

  const milestone = selectMilestoneById.get(id) as
    | { project_id: number }
    | undefined
  if (!milestone) return { error: '里程碑不存在' }
  if (milestone.project_id !== projectId) return { error: '里程碑不属于该项目' }

  return { id }
}

// GET /api/projects/:projectId/tasks
router.get('/projects/:projectId/tasks', (req, res) => {
  const projectId = parseId(req.params.projectId)

  /* 项目不存在时回 404，不回空数组：空数组看着像「这个项目还没建任务」，
     和「projectId 传错了」长得一模一样，前端分不出哪个是哪个，
     错了也不会有人发现 */
  if (projectId === null || !selectProjectById.get(projectId)) {
    res.status(404).json({ error: '项目不存在' })
    return
  }

  try {
    const rows = selectByProject.all(projectId) as Task[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/tasks failed:', err)
    res.status(500).json({ error: '查询任务列表失败' })
  }
})

// POST /api/projects/:projectId/tasks
router.post('/projects/:projectId/tasks', (req, res) => {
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

  /* 选填字段没传时给什么：status 补数据库的默认值 not_started、
     weight 补 1（同 projects.ts 给 branch 补 'main' 的写法），
     其余三个存 NULL——「没填」和「填了空串」在库里是两回事 */
  let status: TaskStatus = 'not_started'
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !isTaskStatus(body.status)) {
      badRequest(res, `status 只能是 ${TASK_STATUSES.join(' / ')}`, 'status')
      return
    }
    status = body.status
  }

  let weight = 1
  if (body.weight !== undefined && body.weight !== null) {
    const parsed = parseWeight(body.weight)
    if ('error' in parsed) {
      badRequest(res, parsed.error, 'weight')
      return
    }
    weight = parsed.value
  }

  const milestone = resolveMilestone(body.milestoneId, projectId)
  if ('error' in milestone) {
    badRequest(res, milestone.error, 'milestoneId')
    return
  }

  try {
    const info = insertTask.run({
      projectId,
      milestoneId: milestone.id,
      title,
      status,
      weight,
      dueDate: toNullableText(body.dueDate),
      doneCriteria: toNullableText(body.doneCriteria),
    })
    const created = selectTaskById.get(
      Number(info.lastInsertRowid),
    ) as Task
    res.status(201).json(created)
  } catch (err) {
    console.error('POST /api/projects/:projectId/tasks failed:', err)
    res.status(500).json({ error: '创建任务失败' })
  }
})

// PUT /api/tasks/:id
router.put('/tasks/:id', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '任务不存在' })
    return
  }

  const existing = selectTaskById.get(id) as Task | undefined
  if (!existing) {
    res.status(404).json({ error: '任务不存在' })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>

  /* 列名 → 新值的补丁，只有请求里真的出现的字段才放进来，
     最后按这些键拼 SET。
     写死成一条覆盖所有列的 UPDATE 的话，没传的字段会被 undefined
     灌成 NULL，出现「只想改 title，结果 weight 被清空」 */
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
    if (typeof body.status !== 'string' || !isTaskStatus(body.status)) {
      badRequest(res, `status 只能是 ${TASK_STATUSES.join(' / ')}`, 'status')
      return
    }
    patch.status = body.status
  }

  if (body.weight !== undefined) {
    const parsed = parseWeight(body.weight)
    if ('error' in parsed) {
      badRequest(res, parsed.error, 'weight')
      return
    }
    patch.weight = parsed.value
  }

  if (body.dueDate !== undefined) {
    patch.due_date = toNullableText(body.dueDate)
  }

  if (body.doneCriteria !== undefined) {
    patch.done_criteria = toNullableText(body.doneCriteria)
  }

  if (body.milestoneId !== undefined) {
    /* 用这条任务自己的 project_id，不用请求体里的：
       任务不能换项目（project_id 不在可改字段里），
       所以「同一个项目」的基准只能是它已经在的那个 */
    const milestone = resolveMilestone(body.milestoneId, existing.project_id)
    if ('error' in milestone) {
      badRequest(res, milestone.error, 'milestoneId')
      return
    }
    patch.milestone_id = milestone.id
  }

  const columns = Object.keys(patch)
  if (columns.length === 0) {
    /* 一个字段都没传：直接回当前行，不白跑一次 UPDATE。
       也不能不返回——调用方拿不到东西，就分不清是「没改动」
       还是「请求失败了」 */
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
    db.prepare(`UPDATE tasks SET ${assignments} WHERE id = @id`).run({
      ...patch,
      id,
    })
    const updated = selectTaskById.get(id) as Task
    res.json(updated)
  } catch (err) {
    console.error('PUT /api/tasks/:id failed:', err)
    res.status(500).json({ error: '更新任务失败' })
  }
})

// DELETE /api/tasks/:id
router.delete('/tasks/:id', (req, res) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(404).json({ error: '任务不存在' })
    return
  }

  try {
    /* 用 changes 判断删没删到，不先 SELECT 一次：
       少一次查询，也少一个「刚查到、删的时候没了」的窗口 */
    const info = deleteTask.run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: '任务不存在' })
      return
    }
    res.json({ ok: true })
  } catch (err) {
    console.error('DELETE /api/tasks/:id failed:', err)
    res.status(500).json({ error: '删除任务失败' })
  }
})

export default router
