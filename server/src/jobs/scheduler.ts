import cron, { type ScheduledTask } from 'node-cron'
import { db } from '../db'
import { runReview } from '../utils/review'

/* 定时审查调度器（M2）。

   启动时把「开启了定时审查」的项目逐个注册成 node-cron 任务，
   每个任务用自己的 cron_expression 和项目时区触发。
   触发后走 utils/review.ts 的 runReview——和手动审查是同一条
   采集 + 落快照路径，不另写一份。

   服务启动时加载一次；项目编辑接口（PUT /api/projects/:id）改了
   定时配置后调 initScheduler({ catchUp: false }) 立即重载，不用重启后端。 */

interface ScheduledProject {
  id: number
  name: string
  timezone: string | null
  cron_expression: string | null
  /* 原样取出来，在 JS 里显式按 UTC 解析。
     不在 SQL 里用 strftime('%s', last_scheduled_at) 算差值：
     格式不对时 strftime 返回 NULL，差值也变成 NULL，判断会被静默跳过，
     启动日志里看不出任何痕迹。放 JS 里至少能打印原始值并报警 */
  last_scheduled_at: string | null
  catch_up_enabled: number
}

const selectScheduledProjects = db.prepare(`
  SELECT id, name, timezone, cron_expression, last_scheduled_at, catch_up_enabled
  FROM projects
  WHERE auto_review_enabled = 1 AND enabled = 1
  ORDER BY id ASC
`)

/* last_scheduled_at 记 UTC（铁律 9），和表里其他时间字段一致。
   不顺手碰 updated_at：那是「项目配置被用户改过」的时间，
   定时器自己跑一次不算配置变更 */
const updateLastScheduledAt = db.prepare(`
  UPDATE projects
  SET last_scheduled_at = datetime('now')
  WHERE id = ?
`)

/* 默认表达式和 projects 表的列默认值保持一致。列允许 NULL，
   这里兜住「被手动改成 NULL」的情况 */
const DEFAULT_CRON_EXPRESSION = '0 9 * * 1-5'
const DEFAULT_TIMEZONE = 'Asia/Shanghai'

/* 超过对应间隔就认为错过执行。按计划频率粗判，不解析 cron 算「理论上该跑
   几次」：每日 / 工作日超过 24 小时、每周（周一）超过 7 天各补一次。
   自定义表达式形状无法可靠判断（如每 5 分钟、每月 1 日），一律不自动补跑，
   避免周任务被每日补跑这类误判；用户可手动审查。
   客户端 utils/cron.ts 的 parseCron 是同一口径，两边保持一致 */
const DAY_SECONDS = 24 * 60 * 60
const WEEK_SECONDS = 7 * DAY_SECONDS

/* 返回某个 cron 表达式对应的补跑间隔（秒）；null 表示自定义计划不自动补跑。
   只认界面能生成的三类标准表达式：分 时 * * 星期，且分 / 时是合法数字。
   - 星期 `*`（每天）或 `1-5`（每个工作日）：1 天
   - 星期 `1`（每周一）：7 天
   其余形状都算自定义 */
export function catchUpIntervalSeconds(expression: string | null): number | null {
  const raw = expression?.trim() || DEFAULT_CRON_EXPRESSION
  const parts = raw.split(/\s+/)
  if (parts.length !== 5) return null

  const [minute = '', hour = '', dayOfMonth = '', month = '', dayOfWeek = ''] = parts
  if (dayOfMonth !== '*' || month !== '*') return null
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour)) return null
  if (Number(minute) > 59 || Number(hour) > 23) return null

  if (dayOfWeek === '1') return WEEK_SECONDS
  if (dayOfWeek === '*' || dayOfWeek === '1-5') return DAY_SECONDS
  return null
}

/* 把库里的时间字符串按 UTC 解析成秒。解析失败返回 null。

   库内存的是 "YYYY-MM-DD HH:MM:SS"，没有时区后缀（铁律 9：所有时间存
   UTC）。直接 new Date("2026-10-18 10:00:00") 会被 Node 按本机时区解释——
   东八区下等于把 UTC 当成本地时间，少算 8 小时，正好能把 24 小时的判断线
   跨过去。所以先补一个 Z 再解析。
   已经带了时区后缀的（Z / +08:00）原样解析；只有日期没有时间的补 00:00:00 */
function parseUtcSeconds(value: string): number | null {
  let iso = value.trim().replace(' ', 'T')

  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    iso += 'T00:00:00'
  }

  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(iso)) {
    iso += 'Z'
  }

  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000)
}

/* 判断某个项目要不要补跑，并把依据打出来。

   补跑条件：项目打开了 catch_up_enabled，cron 是标准频率（日 / 工作日 24 小时、
   每周 7 天），last_scheduled_at 有值且距现在超过对应阈值。
   每次判断都打印一行（跑或不跑都打），否则「没补跑」和「补跑逻辑
   压根没执行」在日志里长得一模一样，只能靠猜 */
function checkCatchUp(project: ScheduledProject): void {
  if (project.catch_up_enabled === 0) {
    console.log(`[Scheduler] 项目 ${project.id} 已关闭错过补跑，跳过`)
    return
  }

  const thresholdSeconds = catchUpIntervalSeconds(project.cron_expression)
  if (thresholdSeconds === null) {
    console.log(
      `[Scheduler] 项目 ${project.id} 是自定义计划（${
        project.cron_expression ?? '默认'
      }），不自动补跑`,
    )
    return
  }

  const lastScheduledAt = project.last_scheduled_at?.trim() || null
  const nowSeconds = Math.floor(Date.now() / 1000)
  const nowText = new Date(nowSeconds * 1000).toISOString()

  if (!lastScheduledAt) {
    console.log(`[Scheduler] 项目 ${project.id} 无定时执行记录（last_scheduled_at 为空），不补跑`)
    return
  }

  const lastSeconds = parseUtcSeconds(lastScheduledAt)

  if (lastSeconds === null) {
    console.warn(
      `[Scheduler] 项目 ${project.id} 的 last_scheduled_at 无法解析，跳过补跑：${JSON.stringify(
        lastScheduledAt,
      )}`,
    )
    return
  }

  const elapsedSeconds = nowSeconds - lastSeconds
  const detail = `上次 ${lastScheduledAt}（UTC），当前 ${nowText}，间隔 ${(
    elapsedSeconds / 3600
  ).toFixed(2)} 小时，阈值 ${thresholdSeconds / 3600} 小时`

  /* 未来时间戳说明记录有问题（手工改错、时钟漂移）。这种情况永远
     跨不过阈值，不特殊处理就会一直静默不补跑 */
  if (elapsedSeconds < 0) {
    console.warn(`[Scheduler] 项目 ${project.id} 的 last_scheduled_at 在未来，请检查：${detail}`)
    return
  }

  if (elapsedSeconds > thresholdSeconds) {
    console.log(`[Scheduler] 项目 ${project.id} 需要补跑：${detail}`)

    /* 不 await：git 采集最坏十几秒（每条命令 10 秒超时），在这里等的话
       后面的项目要排队，服务启动也被拖住。补跑本来就是「晚一点跑上」
       的事，丢到后台即可 */
    void executeScheduledReview(project, 'catch-up')
  } else {
    console.log(`[Scheduler] 项目 ${project.id} 无需补跑：${detail}`)
  }
}

/* 已注册的任务，按项目 id 存。initScheduler 重载时先停掉旧的，
   否则同一个项目会有两个任务同时触发 */
const tasks = new Map<number, ScheduledTask>()

/* 正在审查的项目。cron 任务的 noOverlap 只管它自己触发的那些执行，
   补跑是从启动流程里另外发起的，两者不共享这个状态——
   服务恰好在触发时刻启动时，补跑和本轮定时会同时进来，落两条重复快照 */
const runningProjects = new Set<number>()

/* 这个项目有没有一次定时审查正在跑。
   手动审查接口用它挡并发：同一个项目同时跑两次 runReview，会落两条
   几乎一样的快照、发两次大模型调用，两条记录分不清哪条是哪次的结果。
   只导出判断、不导出集合：调用方要的是「能不能进」，
   直接拿到 Set 去 add / delete 就会和调度器的生命周期对不上 */
export function isProjectReviewing(projectId: number): boolean {
  return runningProjects.has(projectId)
}

/* 一次定时审查。source 只影响日志：日志里要能分清是到点触发的还是补跑的 */
async function executeScheduledReview(
  project: ScheduledProject,
  source: 'cron' | 'catch-up',
): Promise<void> {
  if (runningProjects.has(project.id)) {
    console.warn(
      `[Scheduler] 项目 ${project.id} 正在审查中，跳过本次${
        source === 'catch-up' ? '补跑' : '触发'
      }`,
    )
    return
  }

  if (source === 'catch-up') {
    console.log(`[Scheduler] 检测到项目 ${project.id} 错过执行，正在补跑...`)
  } else {
    console.log(`[Scheduler] 触发项目 ${project.id} 的定时审查`)
  }

  runningProjects.add(project.id)

  try {
    const snapshot = await runReview(project.id, 'scheduled')

    /* 项目在注册之后被删了（外键会级联删快照，但定时器还拿着旧 id）。
       这里只记一笔，不报错——下次启动重载后任务自然就没了 */
    if (!snapshot) {
      console.warn(`[Scheduler] 项目 ${project.id} 已不存在，跳过本次审查`)
      return
    }

    /* 采集失败也是一条落库的快照（status = 'failed'），同样算「执行过」。
       只有 runReview 抛异常（比如数据库写不进去）才不更新，
       那种情况下次启动还能按 last_scheduled_at 判断要不要补跑 */
    updateLastScheduledAt.run(project.id)

    console.log(
      `[Scheduler] 项目 ${project.id} 定时审查结束：快照 ${snapshot.id}（${snapshot.status}）`,
    )
  } catch (err) {
    /* 定时任务里的异常没人接：不 catch 的话就是 unhandled rejection，
       进程可能直接退出，其他项目的任务也一起停摆 */
    console.error(`[Scheduler] 项目 ${project.id} 定时审查失败:`, err)
  } finally {
    /* 无论成功、失败还是项目已删除，都要把标记摘掉，
       否则这个项目之后的所有触发都会被当成「正在审查」跳过 */
    runningProjects.delete(project.id)
  }
}

/* 停掉所有已注册的任务。导出是为了将来配置改动后能先停再注册；
   现在只有 initScheduler 自己在开头调一次 */
export function stopScheduler(): void {
  for (const task of tasks.values()) {
    /* stop() 只停触发，任务对象还挂在 node-cron 的注册表里；
       destroy() 才是真正移除，避免反复重载时越积越多 */
    task.destroy()
  }
  tasks.clear()
}

/* 只摘掉一个项目的定时任务。删项目时用它：整表重载会顺带把其他项目的
   任务也重建一遍，日志里留下一串无意义的注册记录，中间还有一个
   「刚停、还没注册」的窗口。

   返回是否真的摘掉了一个。没注册过（没开定时审查、enabled = 0、
   或 cron 配错被跳过）也是正常状态，调用方只记日志，不当失败。 */
export function removeScheduledProject(projectId: number): boolean {
  const task = tasks.get(projectId)
  if (!task) return false

  task.destroy()
  tasks.delete(projectId)
  return true
}

export interface SchedulerOptions {
  /* 启动时为 true：距上次定时执行超过 24 小时的项目补跑一次。
     项目编辑接口重载时传 false——那只是让新配置生效，
     不能因为用户保存了一次设置就顺手补跑一次审查 */
  catchUp?: boolean
}

/* 读取项目并注册定时任务。index.ts 启动时调一次；
   PUT /api/projects/:id 改了定时配置后再调一次（catchUp: false）。

   单个项目注册失败（cron 表达式非法、时区名写错）只跳过它自己，
   不影响其他项目，也不阻止服务启动——一个项目配错不该让整个后端起不来 */
export function initScheduler(options: SchedulerOptions = {}): void {
  const catchUp = options.catchUp ?? true

  stopScheduler()

  const projects = selectScheduledProjects.all() as ScheduledProject[]

  for (const project of projects) {
    registerTask(project)
    /* 补跑和注册分开判断：cron 表达式或时区写错只影响「到点触发」，
       不该连带把「上次漏跑的那次」也一起丢掉 */
    if (catchUp) checkCatchUp(project)
  }

  console.log(`[Scheduler] 已加载 ${tasks.size} 个定时任务`)
}

/* 注册单个项目的 cron 任务。配错只跳过这个项目，不影响其他项目和服务启动 */
function registerTask(project: ScheduledProject): void {
  const expression = project.cron_expression?.trim() || DEFAULT_CRON_EXPRESSION
  const timezone = project.timezone?.trim() || DEFAULT_TIMEZONE

  if (!cron.validate(expression)) {
    console.error(`[Scheduler] 项目 ${project.id} 的 cron 表达式无效，已跳过注册：${expression}`)
    return
  }

  try {
    const task = cron.schedule(
      expression,
      () => {
        void executeScheduledReview(project, 'cron')
      },
      {
        timezone,
        /* 上一轮还没跑完时跳过这一轮，不叠加执行：
           同一个项目并发采两次，只会多出一条重复快照 */
        noOverlap: true,
        name: `project-${project.id}`,
      },
    )

    tasks.set(project.id, task)
    console.log(
      `[Scheduler] 项目 ${project.id}（${project.name}）已注册：${expression}，时区 ${timezone}`,
    )
  } catch (err) {
    /* 时区名非法时 node-cron 在 schedule() 里直接抛错 */
    console.error(`[Scheduler] 项目 ${project.id} 注册定时任务失败:`, err)
  }
}
