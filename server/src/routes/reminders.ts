import { Router } from 'express'
import { db } from '../db'
import { parseId, requireProject } from '../utils/http'

/* 提醒是实时算出来的，不落表：FR-07 要求的是「对当前计划状态给出提醒」，
   提醒本身没有生命周期（读过、忽略、已处理），存下来只会多一份会过期的数据。
   等 M3 要做「提醒已处理 / 按项目关闭单项提醒」（FR-07 后半句）时，
   才需要一张表记用户的选择，那时再建。

   四条规则，前两条看计划（不依赖首次审查），后两条看最近一次采集：
   1. 逾期里程碑：到期日已过、状态还不是 done。
   2. 停滞任务：进行中的任务超过 5 天没有更新。
   3. 审查失败：最近一条快照是 failed。
   4. 未提交变更过多：最近一条成功快照的 changed_files 超过 10 个。 */

// 长时间未更新天数
const STALE_DAYS = 5
// 触发「未提交变更较多」的文件数阈值（严格大于才触发）
const MANY_UNCOMMITTED_CHANGES = 10

type ReminderType =
  | 'overdue_milestone'
  | 'stale_task'
  | 'review_failed'
  | 'many_uncommitted_changes'
type ReminderLevel = 'danger' | 'warning'

// 规则提醒
interface Reminder {
  type: ReminderType
  level: ReminderLevel
  title: string
  message: string
}

interface OverdueMilestone {
  title: string
  due_date: string
}

interface StaleTask {
  title: string
}

interface LatestSnapshot {
  status: string
  error_message: string | null
  changed_files: string | null
}

const router = Router()

/* due_date 是 'YYYY-MM-DD'，同格式下字典序即日期序，直接和今天的
   'YYYY-MM-DD' 比字符串就行，不用转日期再比——转过去反而要面对
   「哪天的零点、哪个时区」这些本来不存在的问题。
   due_date 可能是 NULL（里程碑允许不填日期），NULL 参与比较恒为假，
   这里显式排除，让 SQL 的意图和注释一致 */
const selectOverdueMilestones = db.prepare(`
  SELECT title, due_date FROM milestones
  WHERE project_id = ?
    AND status != 'done'
    AND due_date IS NOT NULL
    AND due_date < ?
  ORDER BY due_date ASC, id ASC
`)

/* 停滞判断放在 SQL 里做，不在 JS 里减时间戳。
   updated_at 是 datetime('now') 写进去的「YYYY-MM-DD HH:MM:SS」UTC 文本，
   datetime('now', ...) 算出来的也是同一种 UTC 文本，同格式下字典序即时间序，
   字符串比较就是准确的时间比较。
   在 JS 里算的话得先 new Date(updated_at.replace(' ', 'T') + 'Z') 补上 Z，
   漏了 Z 就按本地时区解析，结果整体偏 8 小时——这条规则会算错，
   而且错得不明显（刚好卡在 5 天边界附近时才看得出来）。
   不走 JS 就没有这个坑。

   只算 in_progress：not_started 的任务放再久也不是停滞，是没轮到；
   把它们算进来，远期任务一建出来就开始响，提醒很快就会被无视 */
const selectStaleTasks = db.prepare(`
  SELECT title FROM tasks
  WHERE project_id = ?
    AND status = 'in_progress'
    AND updated_at < datetime('now', '-${STALE_DAYS} days')
  ORDER BY updated_at ASC, id ASC
`)

/* 最近一条快照，成功失败都算。created_at 只到秒，同一秒里的两条靠 id DESC 兜底
   （CLAUDE.md 第八节）。规则三要的就是这条记录本身的 status 和出错原因 */
const selectLatestSnapshot = db.prepare(`
  SELECT status, error_message, changed_files FROM snapshots
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

/* 最近一条**成功**的快照。规则四不拿上面那条再判 status，直接按 success 过滤：
   最近几次都失败时，上面那条是 failed、changed_files 为 NULL，
   按它判断等于「一失败就不再提醒未提交变更」——而这时候工作区往往更乱。
   取最近一条成功快照，报的是「上一次成功采集时看到的样子」，可能已经旧了，
   但比因为几次采集失败就整条规则哑掉要好 */
const selectLatestSuccessSnapshot = db.prepare(`
  SELECT changed_files FROM snapshots
  WHERE project_id = ? AND status = 'success'
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

/* changed_files 在库里是 JSON 字符串（CLAUDE.md 第三节）。
   解析失败不当致命错误：采集端格式对不上时，宁可这条提醒不报，
   也不该让「逾期里程碑」这些跟快照无关的提醒跟着一起 500 */
function parseChangedFiles(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as string[]) : []
  } catch {
    return []
  }
}

/* requireProject 只回 id 和 repo_path，算「今天」要项目时区 */
const selectProjectTimezone = db.prepare(
  'SELECT timezone FROM projects WHERE id = ?'
)

/* 项目时区里的「今天」，'YYYY-MM-DD'。
   必须按项目时区算，不能直接取 UTC 的日期：'Asia/Shanghai' 比 UTC 早 8 小时，
   UTC 还是 10-19 晚上时上海已经是 10-20 早上，这个窗口里用 UTC 日期，
   昨天到期的里程碑要再等 8 小时才会被报出来。
   界面上的日期也是按项目时区展示的（铁律 9），两处口径必须一致。

   时区字段理论上都被 projects.ts 的 PUT 用 Intl 校验过，但老数据或者
   直接改库都可能留下非法值，Intl 遇到非法时区抛 RangeError。
   这里兜成 UTC，而不是让整个接口 500——一条提醒算不出来，
   不该连另外那些能算的也一起没了 */
function todayIn(timezone: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date())
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

// GET /api/projects/:projectId/reminders
router.get('/:projectId/reminders', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const timezone = selectProjectTimezone.get(project.id) as
      | { timezone: string | null }
      | undefined
    const today = todayIn(timezone?.timezone ?? null)

    const overdue = selectOverdueMilestones.all(project.id, today) as
      OverdueMilestone[]
    const stale = selectStaleTasks.all(project.id) as StaleTask[]
    const latest = selectLatestSnapshot.get(project.id) as
      | LatestSnapshot
      | undefined
    const latestSuccess = selectLatestSuccessSnapshot.get(project.id) as
      | { changed_files: string | null }
      | undefined

    const changedFiles = parseChangedFiles(latestSuccess?.changed_files ?? null)

    /* 每条规则自己产出一个最多一条的数组，再摊平拼接：
       规则三、规则四依赖快照，项目刚建（还没审查过）时 latest 是 undefined，
       这时两条都不触发，不是错误 */
    const failedReview: Reminder[] =
      latest?.status === 'failed'
        ? [
            {
              type: 'review_failed',
              level: 'danger',
              title: '仓库采集失败',
              message: `最近一次审查失败，原因：${latest.error_message || '未知错误'}`,
            },
          ]
        : []

    const manyChanges: Reminder[] =
      changedFiles.length > MANY_UNCOMMITTED_CHANGES
        ? [
            {
              type: 'many_uncommitted_changes',
              level: 'warning',
              title: '未提交变更较多',
              message: `当前工作区有 ${changedFiles.length} 处未提交变更，建议及时整理。`,
            },
          ]
        : []

    /* danger 排前面：采集失败和逾期都是「现在就得处理」的。
       同类之间的顺序由 SQL 的 ORDER BY 决定——逾期按到期日从早到晚
       （拖得最久的先看），停滞按 updated_at 从早到晚（停得最久的先看） */
    const reminders: Reminder[] = [
      ...overdue.map((milestone) => ({
        type: 'overdue_milestone' as const,
        level: 'danger' as const,
        title: '里程碑逾期',
        message: `「${milestone.title}」已逾期，目标日期 ${milestone.due_date}。`,
      })),
      ...failedReview,
      ...stale.map((task) => ({
        type: 'stale_task' as const,
        level: 'warning' as const,
        title: '任务停滞',
        message: `「${task.title}」已超过 ${STALE_DAYS} 天未推进。`,
      })),
      ...manyChanges,
    ]

    res.json(reminders)
  } catch (err) {
    console.error('GET /api/projects/:projectId/reminders failed:', err)
    res.status(500).json({ error: '生成提醒失败' })
  }
})

export default router
