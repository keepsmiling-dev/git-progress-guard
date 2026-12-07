import { Router } from 'express'
import { db } from '../db'
import { recordAuditLogs } from '../utils/audit'
import { parseCompletionMeta, parseOperator } from '../utils/completion'
import { badRequest, parseId, requireProject, toNullableText, toRequiredText } from '../utils/http'

/* 任务状态白名单，值取自 CLAUDE.md 铁律 10 和 db.ts 的列默认值。
   列是 TEXT，数据库不会拦错值：写成 'doing' 也能存进去，
   要等前端拿它去映射中文时才暴露。所以在入口拦掉，
   报 400 让调用方知道是自己传错了，而不是等出了怪现象再回头查库 */
const TASK_STATUSES = ['not_started', 'in_progress', 'blocked', 'done', 'cancelled'] as const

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
  /* 选填的负责人名字。存文本而不是用户表：首版单人使用，
     名字只是个标签，不需要外键、也不参与任何计算 */
  assignee: string | null
  /* 改成 done 的时刻（UTC）。只有「not done → done」这一次状态迁移会写它，
     撤回完成时清回 NULL；其余字段的修改都不碰这一列。
     M3 的 Evidence Pack 靠它精确取「本周期完成了哪些任务」 */
  completed_at: string | null
  /* 谁把这行标成 done 的、从哪个入口标的（'ui' 界面 / 'system' 自动）。
     和 completed_at 同生共死：只在 not done → done 时写，撤回完成时一起清 NULL。
     老库里已经 done 的任务是 NULL——当时没记过，不回填。
     给证据卡片的副文本用（「张三 · 界面操作」这类），不参与任何计算 */
  completed_by: string | null
  completion_source: string | null
  created_at: string
  updated_at: string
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

const router = Router()

const selectByProject = db.prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY id ASC')
const selectTaskById = db.prepare('SELECT * FROM tasks WHERE id = ?')
const selectMilestoneById = db.prepare('SELECT project_id FROM milestones WHERE id = ?')
/* 一建出来就是 done 的任务，完成时刻就是这一刻：不写 completed_at 的话，
   它永远不会出现在 Evidence Pack 的「本周期完成」里，而它明明刚被标成 done。
   在 SQL 里写 CASE 而不是在 JS 里算，是为了和 PUT 用同一个时间源
   （datetime('now')，库里其余时间列的同一口径）。

   completed_by / completion_source 走同一套 CASE：直接建成 done 也是一次
   「完成」，只写完成时刻不写操作人，会让这三列的「要么都有、要么都没有」
   约定在 POST 这条路上破掉 */
const insertTask = db.prepare(`
  INSERT INTO tasks (project_id, milestone_id, title, status, weight, due_date, done_criteria, assignee, completed_at, completed_by, completion_source)
  VALUES (@projectId, @milestoneId, @title, @status, @weight, @dueDate, @doneCriteria, @assignee,
          CASE WHEN @status = 'done' THEN datetime('now') ELSE NULL END,
          CASE WHEN @status = 'done' THEN @completedBy ELSE NULL END,
          CASE WHEN @status = 'done' THEN @completionSource ELSE NULL END)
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

  const milestone = selectMilestoneById.get(id) as { project_id: number } | undefined
  if (!milestone) return { error: '里程碑不存在' }
  if (milestone.project_id !== projectId) return { error: '里程碑不属于该项目' }

  return { id }
}

// GET /api/projects/:projectId/tasks
router.get('/projects/:projectId/tasks', (req, res) => {
  /* 项目不存在时回 404，不回空数组：空数组看着像「这个项目还没建任务」，
     和「projectId 传错了」长得一模一样，前端分不出哪个是哪个，
     错了也不会有人发现 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const rows = selectByProject.all(project.id) as Task[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/tasks failed:', err)
    res.status(500).json({ error: '查询任务列表失败' })
  }
})

// POST /api/projects/:projectId/tasks
router.post('/projects/:projectId/tasks', (req, res) => {
  /* 显式查一次项目，不让外键约束去抛错：FK 违例在 better-sqlite3 里
     是个普通异常，落到下面的 catch 会变成 500，
     把「项目 id 传错了」报成「服务器出错」，排查方向就歪了 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  const body = (req.body ?? {}) as Record<string, unknown>

  const title = toRequiredText(body.title)
  if (!title) {
    badRequest(res, 'title 为必填项', 'title')
    return
  }

  /* 选填字段没传时给什么：status 补数据库的默认值 not_started、
     weight 补 1（同 projects.ts 给 branch 补 'main' 的写法），
     其余四个存 NULL——「没填」和「填了空串」在库里是两回事 */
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

  const milestone = resolveMilestone(body.milestoneId, project.id)
  if ('error' in milestone) {
    badRequest(res, milestone.error, 'milestoneId')
    return
  }

  /* 无论是不是建成 done 都解析一次，由 SQL 里的 CASE 决定写不写：
     在这里判 status 会多一条分支，而且和上面那条 SQL 里的条件重复，
     以后改判定口径就得改两处 */
  const completion = parseCompletionMeta(body)

  try {
    const info = insertTask.run({
      projectId: project.id,
      milestoneId: milestone.id,
      title,
      status,
      weight,
      dueDate: toNullableText(body.dueDate),
      doneCriteria: toNullableText(body.doneCriteria),
      assignee: toNullableText(body.assignee),
      completedBy: completion.completed_by,
      completionSource: completion.completion_source,
    })
    const created = selectTaskById.get(Number(info.lastInsertRowid)) as Task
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
     灌成 NULL，出现「只想改 title，结果 weight 被清空」。

     类型收窄到 Task 里可改的这几列：下面要拿 patch 的每个值和
     existing 的同名列比一遍，宽成 string 索引的话比出来的是
     「未知类型和未知类型」，编译器帮不上忙，改错列名也不报错 */
  const patch: Partial<
    Pick<
      Task,
      'title' | 'status' | 'weight' | 'due_date' | 'done_criteria' | 'assignee' | 'milestone_id'
    >
  > = {}

  if (body.title !== undefined) {
    const title = toRequiredText(body.title)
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

  /* 传空串就是清空负责人，和 dueDate / doneCriteria 同一种处理：
     PUT 只改传进来的字段，想把负责人删掉只能显式传空 */
  if (body.assignee !== undefined) {
    patch.assignee = toNullableText(body.assignee)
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

  const columns = Object.keys(patch) as (keyof typeof patch)[]

  /* 只保留值和库里真的不一样的列。两种「没得改」都落到这里：
     1. 一个字段都没传；
     2. 传了，但和库里一模一样（用户打开编辑框没动，直接点保存）。

     第 2 种必须跳过，不是为了省一次写：下面的 SET 永远带
     updated_at = datetime('now')，一旦执行就一定会刷新它。
     而 rules/reminders.ts 的停滞判断看的正是 updated_at——
     停滞了 10 天的任务，用户点一次「保存」就变回「今天更新过」，
     提醒被平白推迟 5 天。改成「值没变就不写」之后，updated_at
     只反映真实改动。

     比对用严格相等：patch 里的值都来自请求解析、类型和 existing
     的列是同一套（weight 是 number，文本列是 string | null），
     不会出现 '1' !== 1 这种类型不同但值相等的情况 */
  const changedColumns = columns.filter((column) => patch[column] !== existing[column])

  /* completed_at 跟着 status 的迁移走，两件事必须在同一条 UPDATE 里：
     分两次写的话，中间崩了就会留下「done 但没有完成时刻」（那次完成
     永远查不到）或者「不是 done 却还留着完成时刻」（下次改回 done 时
     被当成旧值）两种自相矛盾的行。

     只认「没变过」这一种判定：done → done 是 no-op（被上面那层过滤掉，
     根本走不到这里），所以不会每保存一次就刷新完成时间 */
  const becameDone = patch.status === 'done' && existing.status !== 'done'
  const leftDone =
    patch.status !== undefined && patch.status !== 'done' && existing.status === 'done'

  /* 操作人 / 来源只在真的完成时取，其余分支连解析都不做：
     它们不是能直接写库的用户字段，只有 becameDone 那一行 UPDATE 会读。
     operator 没传默认「当前用户」，source 没传默认 'ui'（见 utils/completion.ts） */
  const completion = becameDone ? parseCompletionMeta(body) : null

  /* 没改动直接回当前行，不白跑一次 UPDATE。
     也不能不返回——调用方拿不到东西，就分不清是「没改动」
     还是「请求失败了」 */
  if (changedColumns.length === 0) {
    res.json(existing)
    return
  }

  /* patch 的键都是上面硬编码的列名，不含请求体里的任何原文，
     所以拼进 SQL 是安全的，带不进注入。

     updated_at 必须在 SET 里显式写：建表时的 DEFAULT (datetime('now'))
     只在 INSERT 时生效，UPDATE 不碰它——不赋值的话它会一直停在创建时间 */
  /* 完成时刻、操作人、来源都不经过 patch（它们不是用户能直接填的字段），
     所以单独拼进来。这几句都不含外部输入，拼进 SQL 是安全的；
     操作人和来源走命名参数，值本身来自请求体，不能拼进 SQL。

     三列必须同一条 UPDATE 一起写 / 一起清：分两次的话，中间崩了就会留下
     「done 但没有操作人」或者「不是 done 却还留着上一个操作人」的残行 ——
     下次再改回 done 时，残留的旧操作人会被当成这次的操作人 */
  const assignments = [
    ...changedColumns.map((column) => `${column} = @${column}`),
    ...(becameDone
      ? [
          "completed_at = datetime('now')",
          'completed_by = @completed_by',
          'completion_source = @completion_source',
        ]
      : []),
    ...(leftDone ? ['completed_at = NULL', 'completed_by = NULL', 'completion_source = NULL'] : []),
    "updated_at = datetime('now')",
  ].join(', ')

  /* completion 只在 becameDone 时非 null，也只在那一条分支里拼进 SET。
     这里跟着它一起决定传不传：better-sqlite3 现在对多余的命名参数不报错，
     但让参数和 SQL 说的是同一件事，改 SET 时不用再去猜哪个值在起作用 */
  const params: Record<string, unknown> = { ...patch, id }
  if (completion) Object.assign(params, completion)

  /* 修改记录（FR-02）：changedColumns 已经是「和库里不一样」的字段，
     一个字段落一行。旧值取 UPDATE 之前读出的 existing，新值取 patch——
     两者和上面那条 UPDATE 用的是同一份数据，日志不会和实际写入错开。

     和 UPDATE 放同一个事务里：业务列改了、日志没写（或反过来）都会让
     「这行是怎么变成现在这样的」出现断点。日志写失败时整次修改回滚，
     宁可这次保存失败，也不留一条查不到来源的状态变化 */
  const operator = parseOperator(body)

  const applyUpdate = db.transaction(() => {
    db.prepare(`UPDATE tasks SET ${assignments} WHERE id = @id`).run(params)
    recordAuditLogs({
      projectId: existing.project_id,
      entityType: 'task',
      entityId: id,
      operator,
      changes: changedColumns.map((column) => ({
        field: column,
        oldValue: existing[column],
        newValue: patch[column],
      })),
    })
  })

  try {
    applyUpdate()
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
