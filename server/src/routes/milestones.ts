import { Router } from 'express'
import { db } from '../db'
import { recordAuditLogs } from '../utils/audit'
import { parseCompletionMeta, parseOperator } from '../utils/completion'
import { badRequest, parseId, requireProject, toNullableText, toRequiredText } from '../utils/http'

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
  /* 改成 done 的时刻（UTC），口径同 tasks.completed_at：
     只有「not done → done」这一次状态迁移会写它，撤回完成时清回 NULL。
     M3 的 Evidence Pack 靠它精确取「本周期完成了哪些里程碑」 */
  completed_at: string | null
  /* 谁把这行标成 done 的、从哪个入口标的（'ui' / 'system'），
     口径和生命周期同 tasks 的两列：只在 not done → done 时写，
     撤回完成时一起清 NULL。老库里已经 done 的里程碑读出来是 NULL */
  completed_by: string | null
  completion_source: string | null
  created_at: string
  updated_at: string
}

const router = Router()

const selectByProject = db.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY id ASC')
const selectMilestoneById = db.prepare('SELECT * FROM milestones WHERE id = ?')
/* 一建出来就是 done 的里程碑，完成时刻就是这一刻，和 tasks 的写法一致：
   不写 completed_at 的话，它永远不会出现在 Evidence Pack 的「本周期完成」
   里，而它明明刚被标成 done。用 SQL 的 CASE 而不是在 JS 里算，
   是为了和 PUT 用同一个时间源（datetime('now')）。completed_by /
   completion_source 走同一套 CASE：直接建成 done 也是一次完成，
   三列必须一起有值，不能只在 PUT 那条路上记操作人 */
const insertMilestone = db.prepare(`
  INSERT INTO milestones (project_id, title, due_date, status, done_criteria, completed_at, completed_by, completion_source)
  VALUES (@projectId, @title, @dueDate, @status, @doneCriteria,
          CASE WHEN @status = 'done' THEN datetime('now') ELSE NULL END,
          CASE WHEN @status = 'done' THEN @completedBy ELSE NULL END,
          CASE WHEN @status = 'done' THEN @completionSource ELSE NULL END)
`)
const deleteMilestone = db.prepare('DELETE FROM milestones WHERE id = ?')

// GET /api/projects/:projectId/milestones
router.get('/projects/:projectId/milestones', (req, res) => {
  /* 项目不存在时回 404，不回空数组：空数组看着像「这个项目还没建里程碑」，
     和「projectId 传错了」长得一模一样，前端分不出哪个是哪个 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const rows = selectByProject.all(project.id) as Milestone[]
    res.json(rows)
  } catch (err) {
    console.error('GET /api/projects/:projectId/milestones failed:', err)
    res.status(500).json({ error: '查询里程碑列表失败' })
  }
})

// POST /api/projects/:projectId/milestones
router.post('/projects/:projectId/milestones', (req, res) => {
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

  /* 无论是不是建成 done 都解析一次，由 SQL 里的 CASE 决定写不写 */
  const completion = parseCompletionMeta(body)

  try {
    const info = insertMilestone.run({
      projectId: project.id,
      title,
      dueDate: toNullableText(body.dueDate),
      status,
      doneCriteria: toNullableText(body.doneCriteria),
      completedBy: completion.completed_by,
      completionSource: completion.completion_source,
    })
    const created = selectMilestoneById.get(Number(info.lastInsertRowid)) as Milestone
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
    const title = toRequiredText(body.title)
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

  /* completed_at 跟着 status 的迁移走，两件事必须在同一条 UPDATE 里：
     分两次写的话，中间崩了就会留下「done 但没有完成时刻」（那次完成
     永远查不到）或者「不是 done 却还留着完成时刻」（下次改回 done 时
     被当成旧值）两种自相矛盾的行。

     只认「状态真的变了」这一种判定：done → done 是 no-op，不会每保存
     一次就刷新完成时间。completed_at 不是用户能直接填的字段，
     所以不经过 patch，由下面拼 SQL 时单独带上 */
  const becameDone = patch.status === 'done' && existing.status !== 'done'
  const leftDone =
    patch.status !== undefined && patch.status !== 'done' && existing.status === 'done'

  /* 操作人 / 来源只在真的完成时取：它们不经过 patch，
     只有 becameDone 的那条 UPDATE 会读。默认值和任务那边共用一份
     （utils/completion.ts），免得同一个动作在两处记成不同的值 */
  const completion = becameDone ? parseCompletionMeta(body) : null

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

  /* 和库里值真的不一样的字段。tasks 那边用同一套过滤决定要不要写库；
     里程碑这里暂不改变 UPDATE 的范围（沿用原来的行为），
     过滤只用于修改记录：用户点开编辑框没动直接保存，不应留下空日志 */
  const changedColumns = columns.filter(
    (column) => patch[column] !== existing[column as keyof Milestone],
  )

  /* patch 的键都是上面硬编码的列名，不含请求体里的任何原文，
     所以拼进 SQL 是安全的，带不进注入。

     updated_at 必须在 SET 里显式写：建表时的 DEFAULT (datetime('now'))
     只在 INSERT 时生效，UPDATE 不碰它——不赋值的话它会一直停在创建时间 */
  /* 完成时刻、操作人、来源都不经过 patch，单独拼进来：
     它们不是用户能直接填的字段。前两组的 SQL 片段不含外部输入，
     拼进 SET 是安全的；操作人和来源走命名参数，值本身来自请求体。

     三列必须同一条 UPDATE 一起写 / 一起清：分开写中间崩了会留下
     「done 但没有操作人」或者「不是 done 却还留着旧操作人」的残行 */
  const assignments = [
    ...columns.map((column) => `${column} = @${column}`),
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

  const params: Record<string, unknown> = { ...patch, id }
  if (completion) Object.assign(params, completion)

  /* 修改记录（FR-02）：只记真正变了的字段，和 UPDATE 同一个事务。
     旧值来自 UPDATE 前读出的 existing，新值来自 patch，
     日志和实际写入保持同一份数据 */
  const operator = parseOperator(body)

  const applyUpdate = db.transaction(() => {
    db.prepare(`UPDATE milestones SET ${assignments} WHERE id = @id`).run(params)
    recordAuditLogs({
      projectId: existing.project_id,
      entityType: 'milestone',
      entityId: id,
      operator,
      changes: changedColumns.map((column) => ({
        field: column,
        oldValue: existing[column as keyof Milestone],
        newValue: patch[column],
      })),
    })
  })

  try {
    applyUpdate()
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
