import { Router } from 'express'
import { db } from '../db'
import { parseId, requireProject } from '../utils/http'

/* 提醒是实时算出来的，不落表：FR-07 要求的是「对当前计划状态给出提醒」，
   提醒本身没有生命周期（读过、忽略、已处理），存下来只会多一份会过期的数据。
   按项目设阈值、关掉单项提醒（FR-07 / FR-12）也不需要额外的表——
   阈值就存在 projects 表的三个字段里，每次请求现读。

   四条规则，前两条看计划（不依赖首次审查），后两条看最近一次采集：
   1. 里程碑临期：未完成且到期日距离今天不超过 milestone_reminder_days 天
      （已逾期的也算，差值为负同样 <= 阈值）。
   2. 停滞任务：进行中的任务超过 task_stale_days 天没有更新。
   3. 审查失败：review_failed_reminder_enabled 为 1 且最近一条快照是 failed。
   4. 未提交变更过多：最近一条成功快照的 changed_files 超过 10 个。 */

// 触发「未提交变更较多」的文件数阈值（严格大于才触发）。
// 这一条没有做成可配置：FR-07 只要求「超过一定数量」，
// 而设置页上给出的三项分别是里程碑、停滞任务、采集失败
const MANY_UNCOMMITTED_CHANGES = 10

type ReminderType =
  | 'overdue_milestone'
  | 'milestone_due_soon'
  | 'stale_task'
  | 'review_failed'
  | 'many_uncommitted_changes'
type ReminderLevel = 'danger' | 'warning'

/* 触发这条提醒的记录。提醒本身不落表、没有主键，source_id 指向能解释它的
   那条任务 / 里程碑 / 快照——形状与 docs/Agent设计规范.md 2.4 的 SourceId 一致，
   M3 的 Evidence Pack 和证据白名单直接拿它做引用。
   前缀不能省：任务和里程碑的 id 各自独立自增，光凭数字分不清指的是哪个表 */
type ReminderSourceId =
  | `task:${number}`
  | `milestone:${number}`
  | `snapshot:${number}`

// 规则提醒
interface Reminder {
  source_id: ReminderSourceId
  type: ReminderType
  level: ReminderLevel
  title: string
  message: string
}

interface PendingMilestone {
  id: number
  title: string
  due_date: string
}

/* 项目配置。时区用于算「今天」，三个阈值决定前三条规则的触发条件 */
interface ProjectReminderConfig {
  timezone: string | null
  milestone_reminder_days: number
  task_stale_days: number
  review_failed_reminder_enabled: number
}

interface StaleTask {
  id: number
  title: string
}

interface LatestSnapshot {
  id: number
  status: string
  error_message: string | null
  changed_files: string | null
}

const router = Router()

/* due_date 是 'YYYY-MM-DD'。阈值是「距离今天还剩几天」，
   不是固定的「已过期」，所以差值在 JS 里算（见 daysUntil），
   SQL 只负责筛出未完成、填了日期的里程碑。
   due_date 可以是 NULL（里程碑允许不填日期），显式排除，
   否则 NULL 会一路传到差值计算里 */
const selectPendingMilestones = db.prepare(`
  SELECT id, title, due_date FROM milestones
  WHERE project_id = ?
    AND status != 'done'
    AND due_date IS NOT NULL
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
   把它们算进来，远期任务一建出来就开始响，提醒很快就会被无视

   天数走参数而不是拼进 SQL 字符串：这是每个项目自己的配置，
   拼字符串等于每次请求都要重新 prepare，还多一处注入面。
   '-' || ? || ' days' 拼出来就是 '-5 days' 这种 SQLite 认的修饰符 */
const selectStaleTasks = db.prepare(`
  SELECT id, title FROM tasks
  WHERE project_id = ?
    AND status = 'in_progress'
    AND updated_at < datetime('now', '-' || ? || ' days')
  ORDER BY updated_at ASC, id ASC
`)

/* 最近一条快照，成功失败都算。created_at 只到秒，同一秒里的两条靠 id DESC 兜底
   （CLAUDE.md 第八节）。规则三要的就是这条记录本身的 status 和出错原因 */
const selectLatestSnapshot = db.prepare(`
  SELECT id, status, error_message, changed_files FROM snapshots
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
  SELECT id, changed_files FROM snapshots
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

/* requireProject 只回 id 和 repo_path，算「今天」要项目时区，
   三条规则要三个阈值。一次查齐，不在下面分几次读同一行 */
const selectProjectConfig = db.prepare(`
  SELECT timezone, milestone_reminder_days, task_stale_days,
         review_failed_reminder_enabled
  FROM projects WHERE id = ?
`)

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

/* 到期日距「今天」还有几天：正数是还没到，0 是今天到期，负数是已逾期。
   两个都是 'YYYY-MM-DD'，用 Date.UTC 组装成 UTC 零点的毫秒数再相减——
   两边用的是同一个时区（UTC），差值是完整的天数，不会因为本地时区偏几个小时。
   不用 new Date('YYYY-MM-DD') 解析：那是按 UTC 解析的，在这条路径上碰巧也对，
   但这种「碰巧」正是上一段注释里那类坑，显式拆字段更直白。

   格式不对（老数据手改过库）时返回 null，调用方跳过这条，
   不让一条记录把整个接口打成 500 */
function daysUntil(today: string, dueDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueDate)
  if (!match) return null
  const [, year = '', month = '', day = ''] = match
  const due = Date.UTC(Number(year), Number(month) - 1, Number(day))
  const now = Date.UTC(
    Number(today.slice(0, 4)),
    Number(today.slice(5, 7)) - 1,
    Number(today.slice(8, 10))
  )
  return Math.round((due - now) / 86_400_000)
}

// GET /api/projects/:projectId/reminders
router.get('/:projectId/reminders', (req, res) => {
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const config = selectProjectConfig.get(project.id) as
      | ProjectReminderConfig
      | undefined
    /* 配置行读不到时用建表默认值兜底（requireProject 刚查过这一行，
       正常情况下不会走到）。宁可按默认阈值提醒，也不让整个接口 500：
       提醒算不出来，比阈值用错更糟 */
    const reminderDays = config?.milestone_reminder_days ?? 7
    const staleDays = config?.task_stale_days ?? 5
    const failedEnabled = config?.review_failed_reminder_enabled ?? 1

    const today = todayIn(config?.timezone ?? null)

    const pending = selectPendingMilestones.all(project.id) as PendingMilestone[]
    const stale = selectStaleTasks.all(project.id, staleDays) as StaleTask[]
    const latest = selectLatestSnapshot.get(project.id) as
      | LatestSnapshot
      | undefined
    const latestSuccess = selectLatestSuccessSnapshot.get(project.id) as
      | { id: number; changed_files: string | null }
      | undefined

    const changedFiles = parseChangedFiles(latestSuccess?.changed_files ?? null)

    /* 规则一在 JS 里按差值筛：SQL 里比日期字符串只能表达「早于 / 晚于」，
       而这里要的是「距今不超过 N 天」，N 又是每个项目自己的配置。
       已逾期的差值是负数，同样 <= 阈值，所以照样报出来，只是降级前的
       那一档颜色和文案分开写（逾期是 danger，临期是 warning） */
    const dueMilestones: Reminder[] = []
    for (const milestone of pending) {
      const days = daysUntil(today, milestone.due_date)
      if (days === null || days > reminderDays) continue

      if (days < 0) {
        dueMilestones.push({
          source_id: `milestone:${milestone.id}`,
          type: 'overdue_milestone',
          level: 'danger',
          title: '里程碑逾期',
          message: `「${milestone.title}」已逾期 ${-days} 天，目标日期 ${milestone.due_date}。`,
        })
      } else if (days === 0) {
        dueMilestones.push({
          source_id: `milestone:${milestone.id}`,
          type: 'milestone_due_soon',
          level: 'danger',
          title: '里程碑临期',
          message: `「${milestone.title}」今天到期。`,
        })
      } else {
        dueMilestones.push({
          source_id: `milestone:${milestone.id}`,
          type: 'milestone_due_soon',
          level: 'warning',
          title: '里程碑临期',
          message: `「${milestone.title}」还有 ${days} 天到期（目标日期 ${milestone.due_date}）。`,
        })
      }
    }

    /* 每条规则自己产出一个最多一条的数组，再摊平拼接：
       规则三、规则四依赖快照，项目刚建（还没审查过）时 latest 是 undefined，
       这时两条都不触发，不是错误。
       规则三还要看开关：用户在设置页关掉「审查失败提醒」后，
       采集失败只是安静地记在快照里，不再出现在「需要处理」里 */
    const failedReview: Reminder[] =
      failedEnabled === 1 && latest?.status === 'failed'
        ? [
            {
              /* 这条规则说的是「最近一次采集失败」，触发它的就是那条失败快照 */
              source_id: `snapshot:${latest.id}` as const,
              type: 'review_failed',
              level: 'danger',
              title: '仓库采集失败',
              message: `最近一次审查失败，原因：${latest.error_message || '未知错误'}`,
            },
          ]
        : []

    const manyChanges: Reminder[] =
      latestSuccess && changedFiles.length > MANY_UNCOMMITTED_CHANGES
        ? [
            {
              /* 变更数是照着最近一次成功快照算的，引用那条快照而不是「当前」 */
              source_id: `snapshot:${latestSuccess.id}` as const,
              type: 'many_uncommitted_changes',
              level: 'warning',
              title: '未提交变更较多',
              message: `当前工作区有 ${changedFiles.length} 处未提交变更，建议及时整理。`,
            },
          ]
        : []

    /* danger 排前面：采集失败和逾期都是「现在就得处理」的。
       同类之间的顺序由 selectPendingMilestones / selectStaleTasks 的
       ORDER BY 决定——里程碑按到期日从早到晚（拖得最久的先看），
       停滞按 updated_at 从早到晚（停得最久的先看） */
    const reminders: Reminder[] = [
      ...dueMilestones,
      ...failedReview,
      ...stale.map((task) => ({
        source_id: `task:${task.id}` as const,
        type: 'stale_task' as const,
        level: 'warning' as const,
        title: '任务停滞',
        message: `「${task.title}」已超过 ${staleDays} 天未推进。`,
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
