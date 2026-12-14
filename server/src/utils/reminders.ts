import { db } from '../db'
import { daysUntil, toLocalIn, todayIn } from './time'

/* 规则提醒 / 工单

   2026-11-12 起提醒不再每次请求现算，而是落在 reminders 表里（见 db.ts）：
   - syncReminders 在每次审查采集落库后跑一遍，把当前风险同步成待处理行；
   - GET 接口按 status / keyword / timeRange 直接查表；
   - 处理、撤销、批量处理都是对这张表的 UPDATE。

   七条规则：
   1. 里程碑临期/逾期：未完成且到期日距离今天不超过 milestone_reminder_days 天
   2. 停滞任务：进行中的任务超过 task_stale_days 天没有更新。
   3. 任务逾期：未完成（且未取消）的任务，到期日早于项目时区的今天。
   4. Git 采集失败：review_failed_reminder_enabled 为 1 且最近一条快照是 failed。
   5. 未提交变更过多：最近一条成功快照的 changed_files 超过 10 个。
   6. AI 评估不可用：最近一条 review 的 ai_status 是「评估不可用」。

   FR-07 的单项开关（2026-12-11 加）按规则族过滤：
   reminder_milestone_deadline_enabled / reminder_stale_task_enabled /
   reminder_overdue_task_enabled / reminder_many_changes_enabled /
   reminder_ai_failed_enabled，默认都是 1。规则四继续用
   review_failed_reminder_enabled（语义就是「采集失败提醒」）。
   关掉某条后不再生成对应风险；syncReminders 会把已有的 pending 行
   按「风险不在 activeKeys 里就关闭」的既有机制自动关掉。

   规则四和规则六看的是系统自身的健康状态：采集或评估挂了，用户不该
   只从「没有新报告」里猜——提醒是系统唯一的主动呼救渠道。

   去重身份是 (project_id, type, source_id)：同一个任务可能同时命中
   stale_task 和 overdue_task（source_id 相同），只按 source_id 会吞掉一条。
   里程碑的「临期 / 逾期」是同一条规则的两个阶段，source_id 相同、
   type 会随日期迁移，按同一个规则族合并，避免一次状态变化留下两条历史。*/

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
export type ReminderStatus = 'pending' | 'resolved'

/* 触发这条提醒的记录
   以前缀区分引用类型，id 各自独立自增 */
export type ReminderSourceId = `task:${number}` | `milestone:${number}` | `snapshot:${number}`

/* reminders 表的一行（对外形状，不含只给同步逻辑用的 condition_active） */
export interface Reminder {
  id: number
  project_id: number
  source_id: string
  type: ReminderType
  level: ReminderLevel
  title: string
  message: string
  status: ReminderStatus
  /* UTC，落库时间 */
  created_at: string
  /* UTC，处理时间；未处理为 null */
  resolved_at: string | null
}

/* 同步逻辑需要的内部行：多读一列「上次同步时条件还在不在」 */
interface ReminderRow extends Reminder {
  condition_active: number
}

/* 一次规则计算的结果，还没有写进表，也没有自己的 id / 状态 */
interface ReminderRisk {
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
  /* 各规则族开关（FR-07）：1 生成、0 关闭。里程碑临期 / 逾期共用一个 */
  reminder_milestone_deadline_enabled: number
  reminder_stale_task_enabled: number
  reminder_overdue_task_enabled: number
  reminder_many_changes_enabled: number
  reminder_ai_failed_enabled: number
  /* 非空说明是外部平台项目：采集失败那条提醒的文案要跟着换，
     否则用户会去检查一个根本不存在的本地仓库路径 */
  external_platform: string | null
}

interface StaleTask {
  id: number
  title: string
  /* UTC，最后一次更新时间。提醒文案要写出「最后更新于哪天」，
     日期按项目时区展示（铁律 9） */
  updated_at: string
}

interface OverdueTask {
  id: number
  title: string
  due_date: string
}

interface LatestSnapshot {
  id: number
  status: string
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
  SELECT id, title, updated_at FROM tasks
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
   （CLAUDE.md 第八节）。规则四要的就是这条记录本身的 status */
const selectLatestSnapshot = db.prepare(`
  SELECT id, status, changed_files FROM snapshots
  WHERE project_id = ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

/* 最近一条**成功**的快照。规则五不拿上面那条再判 status，直接按 success 过滤：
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

/* 'YYYY-MM-DD' 或 'YYYY-MM-DD HH:mm:ss' → 'M月D日'。
   格式不对时原样返回，不猜：把一串看不懂的日期摆进提醒里，
   也比让这条提醒算不出来、整批同步失败要好 */
function formatMonthDay(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(date)
  if (!match) return date
  return `${Number(match[1])}月${Number(match[2])}日`
}

/* 项目配置。时区用于算「今天」，三个阈值决定前三条规则的触发条件。
   一次查齐，不在下面分几次读同一行 */
const selectProjectConfig = db.prepare(`
  SELECT timezone, milestone_reminder_days, task_stale_days,
         review_failed_reminder_enabled,
         reminder_milestone_deadline_enabled, reminder_stale_task_enabled,
         reminder_overdue_task_enabled, reminder_many_changes_enabled,
         reminder_ai_failed_enabled, external_platform
  FROM projects WHERE id = ?
`)

/* 同步用：该项目现有的全部提醒行，待处理和已处理的都读。
   历史行不参与列表查询，但同步需要它们判断「用户是不是处理过、
   这个条件中途有没有解除过」 */
const selectReminderRowsForSync = db.prepare(`
  SELECT id, project_id, source_id, type, level, title, message, status,
         created_at, resolved_at, condition_active
  FROM reminders
  WHERE project_id = ?
`)

/* 新风险落成一条待处理提醒。唯一索引兜底：
   同一 (project_id, type, source_id) 只允许一条 pending */
const insertPendingReminder = db.prepare(`
  INSERT INTO reminders (project_id, source_id, type, level, title, message, status)
  VALUES (@projectId, @sourceId, @type, @level, @title, @message, 'pending')
`)

/* 条件还在的待处理行：标题、说明、严重度跟着当前状态走
   （任务改名、到期日变化、里程碑从临期变成逾期都要反映出来） */
const updatePendingReminder = db.prepare(`
  UPDATE reminders
  SET type = @type,
      level = @level,
      title = @title,
      message = @message,
      condition_active = 1
  WHERE id = @id AND status = 'pending'
`)

/* 条件已经解除的待处理行：自动关闭，不再出现在待处理列表里。
   resolved_at 记系统关掉它的时刻；用户之后仍可在「已处理」里撤销 */
const closePendingReminder = db.prepare(`
  UPDATE reminders
  SET status = 'resolved',
      resolved_at = datetime('now'),
      condition_active = 0
  WHERE id = ? AND status = 'pending'
`)

/* 已处理行的条件也解除时，只把 condition_active 置 0，不改 status：
   历史记录保留，下次同一条件复发时据此判断「这是新的一轮」 */
const deactivateResolvedReminder = db.prepare(`
  UPDATE reminders
  SET condition_active = 0
  WHERE id = ? AND status = 'resolved'
`)

/* ---------- 规则计算 ---------- */

/* 里程碑临期和逾期是同一条规则的两个阶段：日期越过后 type 会变，
   但它们说的是同一个里程碑。按规则族合并，避免状态迁移时留下两条记录 */
const MILESTONE_DEADLINE_TYPES = new Set<string>(['overdue_milestone', 'milestone_due_soon'])

function reminderKey(type: string, sourceId: string): string {
  const rule = MILESTONE_DEADLINE_TYPES.has(type) ? 'milestone_deadline' : type
  return `${rule}:${sourceId}`
}

/* 严重度排序：数值越小越严重。用来判断「用户处理之后条件不但还在、
   而且升级了」——那属于一次没被处理过的新状态，要重新提醒 */
function levelRank(level: ReminderLevel): number {
  return level === 'danger' ? 0 : 1
}

/* 计算一个项目当前的全部风险（不查表、不含已处理过滤）。
   调用方保证 projectId 有效；配置行读不到时按建表默认值兜底 */
function computeRisks(projectId: number): ReminderRisk[] {
  const config = selectProjectConfig.get(projectId) as ProjectReminderConfig | undefined
  /* 配置行读不到时用建表默认值兜底（requireProject 刚查过这一行，
     正常情况下不会走到）。宁可按默认阈值提醒，也不让整个接口 500 */
  const reminderDays = config?.milestone_reminder_days ?? 7
  const staleDays = config?.task_stale_days ?? 5
  /* 读不到配置行时按建表默认值兜底，全部规则保持开启（升级后行为不变） */
  const failedEnabled = config?.review_failed_reminder_enabled ?? 1
  const milestoneDeadlineEnabled = config?.reminder_milestone_deadline_enabled ?? 1
  const staleTaskEnabled = config?.reminder_stale_task_enabled ?? 1
  const overdueTaskEnabled = config?.reminder_overdue_task_enabled ?? 1
  const manyChangesEnabled = config?.reminder_many_changes_enabled ?? 1
  const aiFailedEnabled = config?.reminder_ai_failed_enabled ?? 1

  const today = todayIn(config?.timezone ?? null)

  const pending = selectPendingMilestones.all(projectId) as PendingMilestone[]
  const stale = selectStaleTasks.all(projectId, staleDays) as StaleTask[]
  const overdue = selectOverdueTasks.all(projectId, today) as OverdueTask[]
  const latest = selectLatestSnapshot.get(projectId) as LatestSnapshot | undefined
  const latestSuccess = selectLatestSuccessSnapshot.get(projectId) as
    { id: number; changed_files: string | null } | undefined
  const latestReview = selectLatestReview.get(projectId) as LatestReview | undefined

  const changedFiles = parseChangedFiles(latestSuccess?.changed_files ?? null)

  /* 规则一在 JS 里按差值筛：SQL 里比日期字符串只能表达「早于 / 晚于」，
     而这里要的是「距今不超过 N 天」，N 又是每个项目自己的配置。
     已逾期的差值是负数，同样 <= 阈值，所以照样报出来，只是降级前的
     那一档颜色和文案分开写（逾期是 danger，临期是 warning） */
  const dueMilestones: ReminderRisk[] = []
  for (const milestone of milestoneDeadlineEnabled === 1 ? pending : []) {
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
     规则四到规则六都看各自的项目开关：关掉后只是安静地记在快照 / 报告里，
     不再出现在「需要处理」里；已生成的 pending 行由 syncReminders 关闭 */
  const failedReview: ReminderRisk[] =
    failedEnabled === 1 && latest?.status === 'failed'
      ? [
          {
            /* 这条规则说的是「最近一次采集失败」，触发它的就是那条失败快照 */
            source_id: `snapshot:${latest.id}` as const,
            type: 'git_collection_failed',
            level: 'danger',
            /* 外部项目没有本地仓库，「请检查仓库路径」会把人指向一个
               不存在的目录；按 external_platform 换一套文案 */
            title: config?.external_platform != null ? '外部数据拉取失败' : '代码采集失败',
            message:
              config?.external_platform != null
                ? '最新一次外部平台 PR 拉取失败，请检查授权或仓库权限。'
                : '最新一次 Git 状态采集失败，请检查仓库路径或权限。',
          },
        ]
      : []

  /* AI 评估失败。source_id 指向报告挂的那条快照，不新增 `review:` 前缀：
     evidence 引用命名空间只有 task / milestone / snapshot / correction / commit
     （Agent设计规范 2.4），扩一套前缀要同步白名单和规范，收益只有「更精确地
     指向报告」。报告本来就挂在快照上，快照 id 足以定位这次评估 */
  const aiEvaluationFailed: ReminderRisk[] =
    aiFailedEnabled === 1 && latestReview?.ai_status === '评估不可用'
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

  const manyChanges: ReminderRisk[] =
    manyChangesEnabled === 1 && latestSuccess && changedFiles.length > MANY_UNCOMMITTED_CHANGES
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
  const overdueTasks: ReminderRisk[] = []
  for (const task of overdueTaskEnabled === 1 ? overdue : []) {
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
     selectStaleTasks 的 ORDER BY 决定。
     sort 只为把 danger 拎到前面：V8 的 sort 是稳定的，同级别保持拼接顺序 */
  const risks: ReminderRisk[] = [
    ...dueMilestones,
    ...overdueTasks,
    ...failedReview,
    ...(staleTaskEnabled === 1
      ? stale.map((task) => ({
          source_id: `task:${task.id}` as const,
          type: 'stale_task' as const,
          level: 'warning' as const,
          title: '任务停滞',
          /* 带上最后更新日期：只有「超过 N 天」时用户还得自己翻任务详情，
             日期按项目时区换算，和界面上其他时间同一套口径（铁律 9）。
             天数按自然日算（与 SQL 的 datetime 减法一致），
             不引入工作日口径 */
          message: `「${task.title}」最后更新于 ${formatMonthDay(
            toLocalIn(config?.timezone ?? null, task.updated_at),
          )}，已超过 ${staleDays} 天未推进。`,
        }))
      : []),
    ...manyChanges,
    ...aiEvaluationFailed,
  ]

  return risks.sort((a, b) => {
    const rank = (item: ReminderRisk) => (item.level === 'danger' ? 0 : 1)
    return rank(a) - rank(b)
  })
}

/* ---------- 同步 ---------- */

/* 把当前风险同步进 reminders 表。每次审查采集落库后调用一次。

   待处理行的四种情况：
   1. 表里没有这个身份 → INSERT 一条 pending；
   2. 有 pending → UPDATE 文案（任务改名、日期变化、里程碑临期 → 逾期）；
   3. 有已处理行且 condition_active = 1 → 跳过。用户处理过的提醒不因为
      下一次审查又冒出来；旧实现靠「永久过滤」达到这一点，但那样条件
      解除后复发就再也不会提醒了。
   4. 有已处理行、条件还在，但当前严重度比用户处理时更高
      （例如里程碑从 warning 临期变成 danger 逾期）→ INSERT 一条新 pending。
      用户没处理过这一档，藏起来等于让升级后的风险静默过去。

   中间解除、后来复发的条件：它的所有行都被上面「条件不在就置 0」的
   遍历标成 condition_active = 0，下次同步找不到 active 行，就生成新的一条。

   条件已经解除的待处理行自动关闭（status = resolved）。它们不留在
   待处理列表里，界面上也不会出现「任务早就完成了还挂着一份逾期提醒」。 */
function syncRemindersBody(projectId: number): void {
  const risks = computeRisks(projectId)
  const rows = selectReminderRowsForSync.all(projectId) as ReminderRow[]

  const pendingByKey = new Map<string, ReminderRow>()
  /* 已处理、但条件从处理时起一直在的行。存整行而不是 Set：
     判断「严重度是否升高」要和用户当时处理的 level 比 */
  const activeResolvedKeys = new Map<string, ReminderRow>()

  for (const row of rows) {
    const key = reminderKey(row.type, row.source_id)
    if (row.status === 'pending') {
      /* 同一规则族正常情况下只有一条 pending（唯一索引 + 更新时改 type），
         这里只取第一条，多出来的在下面按「没被刷新」关掉 */
      if (!pendingByKey.has(key)) pendingByKey.set(key, row)
    } else if (row.condition_active === 1) {
      /* 同一规则族可能留下多条历史已处理行（严重度升高后重新开过单）。
         id 自增，插入顺序即先后，取 id 最大的那条——
         它就是用户最近一次处理的记录，level 代表那一档 */
      const previous = activeResolvedKeys.get(key)
      if (previous === undefined || row.id > previous.id) {
        activeResolvedKeys.set(key, row)
      }
    }
  }

  const activeKeys = new Set(risks.map((risk) => reminderKey(risk.type, risk.source_id)))
  const refreshedIds = new Set<number>()

  for (const risk of risks) {
    const key = reminderKey(risk.type, risk.source_id)
    const pending = pendingByKey.get(key)

    if (pending) {
      refreshedIds.add(pending.id)
      updatePendingReminder.run({
        id: pending.id,
        type: risk.type,
        level: risk.level,
        title: risk.title,
        message: risk.message,
      })
      continue
    }

    /* 用户处理过、而且条件从那时起一直在、严重度也没有升高：
       保持已处理，不重新开单。
       levelRank 数值越小越严重，当前 >= 已处理 说明没升级 */
    const resolved = activeResolvedKeys.get(key)
    if (resolved !== undefined && levelRank(risk.level) >= levelRank(resolved.level)) continue

    insertPendingReminder.run({
      projectId,
      sourceId: risk.source_id,
      type: risk.type,
      level: risk.level,
      title: risk.title,
      message: risk.message,
    })
  }

  for (const row of rows) {
    if (row.status === 'pending' && !refreshedIds.has(row.id)) {
      closePendingReminder.run(row.id)
    }
  }

  for (const row of rows) {
    if (row.status !== 'resolved' || row.condition_active !== 1) continue
    if (!activeKeys.has(reminderKey(row.type, row.source_id))) {
      deactivateResolvedReminder.run(row.id)
    }
  }
}

export function syncReminders(projectId: number): void {
  /* 事务包在这里而不是模块加载时建好：测试会把 ../db 换成哑对象，
     模块加载阶段不能依赖 db.transaction 存在（pack.spec 就是这么做的） */
  db.transaction(syncRemindersBody)(projectId)
}

/* ---------- 查询 ---------- */

export type ReminderStatusFilter = 'pending' | 'resolved' | 'all'
export type ReminderTimeRange = '7d' | '30d'

export interface ListRemindersOptions {
  status?: ReminderStatusFilter
  keyword?: string | null
  timeRange?: ReminderTimeRange | null
}

export interface ReminderCounts {
  pending: number
  resolved: number
  all: number
}

export interface ReminderListResult {
  reminders: Reminder[]
  counts: ReminderCounts
}

/* LIKE 里的 % 和 _ 是通配符，用户搜「50%」时不该把 % 当成任意串；
   反斜杠是下面 ESCAPE 子句指定的转义符，自己也要转义 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/* timeRange 是白名单，对应的修饰符写死在这里，
   不把用户输入拼进 datetime() 的修饰符里 */
function timeOffset(timeRange: ReminderTimeRange | null | undefined): string | null {
  if (timeRange === '7d') return '-7 days'
  if (timeRange === '30d') return '-30 days'
  return null
}

/* 列表和计数共用同一套过滤条件。withStatus=false 时只按项目 / 关键词 / 时间段筛，
   用来算三个 Tab 的角标——角标要反映当前搜索条件下的总数，不受当前 Tab 影响 */
function buildFilters(
  projectId: number,
  options: ListRemindersOptions,
  withStatus: boolean,
): { clauses: string[]; params: Record<string, string | number> } {
  const status = options.status ?? 'pending'
  const keyword = options.keyword?.trim() ?? ''
  const offset = timeOffset(options.timeRange)

  const clauses = ['project_id = @projectId']
  const params: Record<string, string | number> = { projectId }

  if (withStatus && status !== 'all') {
    clauses.push('status = @status')
    params.status = status
  }
  if (keyword !== '') {
    clauses.push("title LIKE @keyword ESCAPE '\\'")
    params.keyword = `%${escapeLike(keyword)}%`
  }
  if (offset !== null) {
    /* 待处理用创建时间，已处理用处理时间：两个 Tab 的「最近 7 天」
       问的都是「这条提醒在这段时间里发生过 / 被处理过」 */
    clauses.push("COALESCE(resolved_at, created_at) >= datetime('now', @offset)")
    params.offset = offset
  }

  return { clauses, params }
}

const REMINDER_COLUMNS = `
  id, project_id,
  COALESCE(source_id, '') AS source_id,
  type, level, title,
  COALESCE(message, '') AS message,
  status, created_at, resolved_at
`

export function listReminders(
  projectId: number,
  options: ListRemindersOptions = {},
): ReminderListResult {
  const status = options.status ?? 'pending'
  const { clauses, params } = buildFilters(projectId, options, true)

  /* 待处理先 danger 后 warning，同级按新到旧；已处理按处理时间倒序。
     created_at / resolved_at 只到秒，同一秒靠 id 兜底（CLAUDE.md 第八节） */
  const orderBy =
    status === 'resolved'
      ? 'ORDER BY resolved_at DESC, id DESC'
      : `ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,
                  CASE level WHEN 'danger' THEN 0 ELSE 1 END,
                  created_at DESC, id DESC`

  const sql = `
    SELECT ${REMINDER_COLUMNS}
    FROM reminders
    WHERE ${clauses.join(' AND ')}
    ${orderBy}
  `

  const reminders = db.prepare(sql).all(params) as Reminder[]

  /* 角标：同一套关键词 / 时间段，按状态分组计数 */
  const countFilters = buildFilters(projectId, options, false)
  const countRows = db
    .prepare(
      `SELECT status, COUNT(*) AS total
       FROM reminders
       WHERE ${countFilters.clauses.join(' AND ')}
       GROUP BY status`,
    )
    .all(countFilters.params) as { status: ReminderStatus; total: number }[]

  const counts: ReminderCounts = { pending: 0, resolved: 0, all: 0 }
  for (const row of countRows) {
    counts[row.status] = row.total
    counts.all += row.total
  }

  return { reminders, counts }
}

/* Evidence Pack 的 system_reminders：只取当前待处理。
   和 GET 接口读同一张表，不再单独算一遍——两处口径必须一致 */
export interface PendingReminderEvidence {
  source_id: ReminderSourceId
  type: ReminderType
  level: ReminderLevel
  title: string
  message: string
}

const selectPendingReminderEvidence = db.prepare(`
  SELECT COALESCE(source_id, '') AS source_id, type, level, title,
         COALESCE(message, '') AS message
  FROM reminders
  WHERE project_id = ? AND status = 'pending'
  ORDER BY CASE level WHEN 'danger' THEN 0 ELSE 1 END, created_at DESC, id DESC
`)

export function listPendingReminderEvidence(projectId: number): PendingReminderEvidence[] {
  return selectPendingReminderEvidence.all(projectId) as PendingReminderEvidence[]
}

/* ---------- 写操作 ---------- */

const selectReminderById = db.prepare(`
  SELECT ${REMINDER_COLUMNS} FROM reminders WHERE id = ?
`)

const markResolved = db.prepare(`
  UPDATE reminders
  SET status = 'resolved', resolved_at = datetime('now')
  WHERE id = ? AND status = 'pending'
`)

const markReverted = db.prepare(`
  UPDATE reminders
  SET status = 'pending', resolved_at = NULL, condition_active = 1
  WHERE id = ? AND status = 'resolved'
`)

/* 单条处理。已经是 resolved 的直接返回原行（幂等），
   行不存在返回 null，路由据此回 404 */
export function resolveReminderById(id: number): Reminder | null {
  const row = selectReminderById.get(id) as Reminder | undefined
  if (!row) return null

  if (row.status === 'pending') {
    markResolved.run(id)
    return selectReminderById.get(id) as Reminder
  }

  return row
}

/* 撤销处理：回到待处理。condition_active 先乐观地置回 1，
   下一次同步再按真实条件决定它是否还该存在 */
export function revertReminderById(id: number): Reminder | null {
  const row = selectReminderById.get(id) as Reminder | undefined
  if (!row) return null

  if (row.status === 'resolved') {
    markReverted.run(id)
    return selectReminderById.get(id) as Reminder
  }

  return row
}

/* 批量处理。ids 由路由校验成去重后的正整数数组，
   占位符只按数量生成，值全部走参数绑定 */
export function batchResolveReminders(ids: number[]): number {
  if (ids.length === 0) return 0

  const placeholders = ids.map(() => '?').join(', ')
  return db
    .prepare(
      `UPDATE reminders
       SET status = 'resolved', resolved_at = datetime('now')
       WHERE status = 'pending' AND id IN (${placeholders})`,
    )
    .run(...ids).changes
}

/* 「全部标记已读」：把该项目所有待处理一次性转成已处理 */
export function markAllRemindersRead(projectId: number): number {
  return db
    .prepare(
      `UPDATE reminders
       SET status = 'resolved', resolved_at = datetime('now')
       WHERE project_id = ? AND status = 'pending'`,
    )
    .run(projectId).changes
}
