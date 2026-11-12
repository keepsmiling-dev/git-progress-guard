import { db } from '../db'
import { daysUntil, todayIn } from './time'

/* 规则提醒的计算

   提醒是实时算出来的，不落表：FR-07 要求的是「对当前计划状态给出提醒」
   阈值、单项提醒开关保存在 projects 表

   六条规则：
   1. 里程碑临期/逾期：未完成且到期日距离今天不超过 milestone_reminder_days 天
   2. 停滞任务：进行中的任务超过 task_stale_days 天没有更新。
   3. 任务逾期：未完成（且未取消）的任务，到期日早于项目时区的今天。
   4. Git 采集失败：review_failed_reminder_enabled 为 1 且最近一条快照是 failed。
   5. 未提交变更过多：最近一条成功快照的 changed_files 超过 10 个。
   6. AI 评估不可用：最近一条 review 的 ai_status 是「评估不可用」。

   规则四和规则六看的是系统自身的健康状态：采集或评估挂了，用户不该
   只从「没有新报告」里猜——提醒是系统唯一的主动呼救渠道。*/

const MANY_UNCOMMITTED_CHANGES = 10

export type ReminderType =
  | 'overdue_milestone'
  | 'milestone_due_soon'
  | 'stale_task'
  | 'overdue_task'
  | 'git_collection_failed'
  | 'many_uncommitted_changes'
  | 'ai_evaluation_failed'
export type ReminderLevel = 'danger' | 'warning'

/* 触发这条提醒的记录
   以前缀区分提醒类型， id 各自独立自增 */
export type ReminderSourceId =
  | `task:${number}`
  | `milestone:${number}`
  | `snapshot:${number}`

// 规则提醒
export interface Reminder {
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

/* 项目配置 */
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

interface OverdueTask {
  id: number
  title: string
  due_date: string
}

interface LatestSnapshot {
  id: number
  status: string
  error_message: string | null
  changed_files: string | null
}

interface LatestReview {
  id: number
  snapshot_id: number
  ai_status: string | null
}

/* due_date 是 'YYYY-MM-DD'。阈值是「距离今天还剩几天」，
   不是固定的「已过期」，所以差值在 JS 里算（见 utils/time.ts 的 daysUntil），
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

/* 任务逾期。「今天」按项目时区算（todayIn），不用 UTC 日期——
   口径和里程碑规则、界面上的日期保持一致（铁律 9）。
   done / cancelled 不算：已经收尾的任务谈不上逾期。
   due_date 可以是 NULL（任务允许不填日期），显式排除。

   这里只做粗筛，真正的「早于今天」在 JS 里用 daysUntil 判：
   SQL 的字符串比较对格式不对的老数据（比如手改成 '2026/10/01'）没有防线，
   而 daysUntil 遇到非 'YYYY-MM-DD' 会返回 null，正好跳过。
   参数走 ?，不拼进 SQL，理由同上面停滞任务 */
const selectOverdueTasks = db.prepare(`
  SELECT id, title, due_date FROM tasks
  WHERE project_id = ?
    AND status NOT IN ('done', 'cancelled')
    AND due_date IS NOT NULL
    AND due_date < ?
  ORDER BY due_date ASC, id ASC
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

/* 最近一条报告，评估成功失败都算。失败的报告照样落库（ai_status =
   「评估不可用」，见 agent/evaluate.ts），所以不需要按状态过滤，
   取最新一条再看它的 ai_status。
   created_at 只到秒，同秒多条靠 id DESC 兜底（CLAUDE.md 第八节） */
const selectLatestReview = db.prepare(`
  SELECT id, snapshot_id, ai_status FROM reviews
  WHERE project_id = ?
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

/* 项目配置。时区用于算「今天」，三个阈值决定前三条规则的触发条件。
   一次查齐，不在下面分几次读同一行 */
const selectProjectConfig = db.prepare(`
  SELECT timezone, milestone_reminder_days, task_stale_days,
         review_failed_reminder_enabled
  FROM projects WHERE id = ?
`)

/* 计算一个项目当前的全部规则提醒。调用方保证项目存在（路由走 requireProject），
   项目不存在时配置行读不到，按建表默认值兜底，返回的是一份不带项目信息的列表 */
export function computeReminders(projectId: number): Reminder[] {
  const config = selectProjectConfig.get(projectId) as
    | ProjectReminderConfig
    | undefined
  /* 配置行读不到时用建表默认值兜底（requireProject 刚查过这一行，
     正常情况下不会走到）。宁可按默认阈值提醒，也不让整个接口 500：
     提醒算不出来，比阈值用错更糟 */
  const reminderDays = config?.milestone_reminder_days ?? 7
  const staleDays = config?.task_stale_days ?? 5
  const failedEnabled = config?.review_failed_reminder_enabled ?? 1

  const today = todayIn(config?.timezone ?? null)

  const pending = selectPendingMilestones.all(projectId) as PendingMilestone[]
  const stale = selectStaleTasks.all(projectId, staleDays) as StaleTask[]
  const overdue = selectOverdueTasks.all(projectId, today) as OverdueTask[]
  const latest = selectLatestSnapshot.get(projectId) as
    | LatestSnapshot
    | undefined
  const latestSuccess = selectLatestSuccessSnapshot.get(projectId) as
    | { id: number; changed_files: string | null }
    | undefined
  const latestReview = selectLatestReview.get(projectId) as
    | LatestReview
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
     规则四、规则五、规则六依赖快照 / 报告，项目刚建（还没审查过）时
     latest / latestSuccess / latestReview 都是 undefined，这时都不触发，不是错误。
     规则四还要看开关：用户在设置页关掉「审查失败提醒」后，
     采集失败只是安静地记在快照里，不再出现在「需要处理」里。
     规则六没有开关——评估挂了时报告页是空的，没有别的渠道能告诉用户 */
  const failedReview: Reminder[] =
    failedEnabled === 1 && latest?.status === 'failed'
      ? [
          {
            /* 这条规则说的是「最近一次采集失败」，触发它的就是那条失败快照 */
            source_id: `snapshot:${latest.id}` as const,
            type: 'git_collection_failed',
            level: 'danger',
            title: '代码采集失败',
            message: '最新一次 Git 状态采集失败，请检查仓库路径或权限。',
          },
        ]
      : []

  /* AI 评估失败。source_id 指向报告挂的那条快照，不新增 `review:` 前缀：
     evidence 引用命名空间只有 task / milestone / snapshot / correction / commit
     （Agent设计规范 2.4），扩一套前缀要同步白名单和规范，收益只有「更精确地
     指向报告」。报告本来就挂在快照上，快照 id 足以定位这次评估 */
  const aiEvaluationFailed: Reminder[] =
    latestReview?.ai_status === '评估不可用'
      ? [
          {
            source_id: `snapshot:${latestReview.snapshot_id}` as const,
            type: 'ai_evaluation_failed',
            level: 'warning',
            title: 'AI 评估不可用',
            message: '最新一次审查的 AI 评估失败，可能由网络或模型限制导致，请重试。',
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

  /* 任务逾期（规则三）。daysUntil 返回 null（日期格式不对）或 >= 0
     （就是今天到期，归临期那一档，不算逾期）的都跳过 */
  const overdueTasks: Reminder[] = []
  for (const task of overdue) {
    const days = daysUntil(today, task.due_date)
    if (days === null || days >= 0) continue

    overdueTasks.push({
      source_id: `task:${task.id}` as const,
      type: 'overdue_task',
      level: 'danger',
      title: '任务逾期',
      message: `「${task.title}」已逾期，目标日期 ${task.due_date}。`,
    })
  }

  /* danger 排前面：采集失败和逾期都是「现在就得处理」的。
     同类之间的顺序由 selectPendingMilestones / selectOverdueTasks /
     selectStaleTasks 的 ORDER BY 决定——里程碑和任务都按到期日从早到晚
     （拖得最久的先看），停滞按 updated_at 从早到晚（停得最久的先看）。

     最后的 sort 只为把 danger 拎到前面：里程碑那条规则一个循环里既产出
     逾期（danger）也产出临期（warning），不排序时一个三天后到期的里程碑
     会排在已逾期的任务前面。V8 的 sort 是稳定的，同级别之间保持上面拼进去的顺序 */
  const reminders: Reminder[] = [
    ...dueMilestones,
    ...overdueTasks,
    ...failedReview,
    ...stale.map((task) => ({
      source_id: `task:${task.id}` as const,
      type: 'stale_task' as const,
      level: 'warning' as const,
      title: '任务停滞',
      message: `「${task.title}」已超过 ${staleDays} 天未推进。`,
    })),
    ...manyChanges,
    ...aiEvaluationFailed,
  ]

  return reminders.sort((a, b) => {
    const rank = (item: Reminder) => (item.level === 'danger' ? 0 : 1)
    return rank(a) - rank(b)
  })
}
