import { Router } from 'express'
import { db } from '../db'
import { runGit } from '../git/collector'
import { parseId, requireProject } from '../utils/http'
import { parseUtcText, todayIn, toLocalIn, utcNowText } from '../utils/time'

/* 近 14 天活动热力图：每天「Git 提交数 + 任务更新数」。

   提交数为什么不查 snapshots.recent_commits：那一列存的是
   `git log --oneline` 的原始行，只有「短 hash + 标题」，没有提交时间。
   按快照的 created_at 归档，得到的是「哪次审查看到了几条提交」，
   和「哪一天提交了几次」不是一回事——隔两天审一次、或一天审三次，
   两种情况下这个数都会对不上。所以这里直接对仓库跑一次只读的
   `git log --since=... --pretty=format:%aI` 取作者时间，在服务端
   按项目时区分到每一天（铁律 5：只读，不写仓库）。

   任务更新数来自 tasks.updated_at（每条任务只留最后一次更新的时刻），
   和提醒接口里「停滞任务」用的是同一列。 */

const router = Router()

const WINDOW_DAYS = 14

/* 查询窗口比展示窗口多留几天：
   项目时区的「某一天」在 UTC 里会前后偏几小时，多取一点再按本地日期归档，
   宁可多扫几行，也不漏掉窗口第一天的记录。
   夏令时同理——不靠 SQL 里的固定偏移量做日期换算，就不会在切换那两天错位 */
const QUERY_MARGIN_DAYS = 2

/* 项目时区。requireProject 只取 id / name / repo_path（别的调用点用不上），
   这里单独取一次，不去动那个公共结构 */
const selectTimezone = db.prepare('SELECT timezone FROM projects WHERE id = ?')

/* updated_at 是 UTC 文本（'YYYY-MM-DD HH:MM:SS'），和边界同样是这个格式，
   字典序即时间序，可以直接比字符串 */
const selectTaskUpdatesSince = db.prepare(`
  SELECT updated_at FROM tasks
  WHERE project_id = ? AND updated_at >= ?
`)

interface TimezoneRow {
  timezone: string | null
}

interface TaskUpdateRow {
  updated_at: string
}

/* 从项目时区的「今天」往前推 count 天，升序，形如
   ['2026-10-15', ..., '2026-10-28']。

   只做「日期」的加减：把当地年月日拼成 UTC 零点当一把中性的尺子，
   它表示哪一天、不含时刻，加减天数和夏令时无关
   （同前端 OverviewView 的 weekRange） */
function recentDays(today: string, count: number): string[] {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  const day = Number(today.slice(8, 10))
  const endTick = Date.UTC(year, month - 1, day)

  const days: string[] = []
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    days.push(new Date(endTick - offset * 86_400_000).toISOString().slice(0, 10))
  }
  return days
}

/* 这个日期落在 14 天里的第几格；窗口外返回 -1 */
function dayIndex(days: string[], date: string): number {
  return days.indexOf(date)
}

/* 库里的 UTC 文本 → 项目时区日期（'YYYY-MM-DD'）。
   必须先按 UTC 解析（parseUtcText），不能直接 new Date：
   '2026-10-16 08:13:50' 这种写法 new Date 会按浏览器 / 服务进程本地时区解析 */
function localDateFromUtcText(timezone: string | null, utcText: string): string | null {
  const parsed = parseUtcText(utcText)
  if (parsed === null) return null
  return toLocalIn(timezone, utcText).slice(0, 10)
}

/* git 的 %aI 是带偏移量的 ISO 8601（2026-11-01T14:32:10+08:00），
   先解析成时刻，再换算到项目时区。
   toLocalIn 收的是 UTC 文本，所以中间先过一道 utcNowText */
function localDateFromIso(timezone: string | null, iso: string): string | null {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  return toLocalIn(timezone, utcNowText(parsed)).slice(0, 10)
}

/* 每天的任务更新数。updated_at 只保留最后一次修改的时间，
   所以一条任务最多只会在一天里被算一次——它回答的是「这一天有哪些任务被动过」，
   不是「这一天一共保存了几次」 */
function countTaskUpdatesPerDay(
  projectId: number,
  days: string[],
  timezone: string | null,
  sinceUtc: string
): number[] {
  const counts = new Array<number>(days.length).fill(0)

  for (const row of selectTaskUpdatesSince.all(projectId, sinceUtc) as TaskUpdateRow[]) {
    const date = localDateFromUtcText(timezone, row.updated_at)
    if (date === null) continue
    const index = dayIndex(days, date)
    if (index === -1) continue
    counts[index] = (counts[index] ?? 0) + 1
  }

  return counts
}

/* 每天的提交数。整个窗口只跑一条 git 命令，不在循环里按天查 14 次 */
async function countCommitsPerDay(
  project: { name: string; repo_path: string },
  days: string[],
  timezone: string | null
): Promise<number[]> {
  const counts = new Array<number>(days.length).fill(0)

  const since = new Date(
    Date.now() - (WINDOW_DAYS + QUERY_MARGIN_DAYS) * 86_400_000
  ).toISOString()

  const outcome = await runGit(
    {
      subcommand: 'log',
      /* %aI 是作者时间，不是 committer 时间：补提交时用 --date /
         GIT_AUTHOR_DATE 改的是作者时间，按 committer 时间归档会全部落在今天。
         --since 本身按 committer 时间过滤，多出来的两天余量足够覆盖
         「先补提交、再审查」这种常见情形 */
      args: [`--since=${since}`, '--pretty=format:%aI'],
    },
    project.repo_path
  )

  /* 仓库读不了时不把整张热力图打成 500：任务更新那一半仍然是真实数据，
     少一半比整卡报错有用。真正的采集失败会在审查时落 failed 快照，
     由「采集失败」提醒报出来，不在这个接口里重复报 */
  if (!outcome.ok) {
    console.warn(
      `[Heatmap] ${project.name} 读取提交记录失败：${outcome.error ?? '未知错误'}`
    )
    return counts
  }

  for (const line of outcome.stdout.split(/\r?\n/)) {
    if (line === '') continue
    const date = localDateFromIso(timezone, line)
    if (date === null) continue
    const index = dayIndex(days, date)
    if (index === -1) continue
    counts[index] = (counts[index] ?? 0) + 1
  }

  return counts
}

// GET /api/projects/:projectId/heatmap
router.get('/:projectId/heatmap', async (req, res) => {
  /* 项目不存在回 404，和 stats / snapshots / diffs 一致：
     一份全 0 的热力图看起来像「这个项目最近没动」，和 projectId 传错分不开 */
  const project = requireProject(res, parseId(req.params.projectId))
  if (!project) return

  try {
    const timezone =
      (selectTimezone.get(project.id) as TimezoneRow | undefined)?.timezone ?? null
    const now = new Date()

    const days = recentDays(todayIn(timezone, now), WINDOW_DAYS)
    const sinceUtc = utcNowText(
      new Date(now.getTime() - (WINDOW_DAYS + QUERY_MARGIN_DAYS) * 86_400_000)
    )

    const taskUpdates = countTaskUpdatesPerDay(project.id, days, timezone, sinceUtc)
    const commits = await countCommitsPerDay(project, days, timezone)

    /* 两者相加作为当天的活跃度。分开数的意义在服务端计数时就交代完了，
       前端只按这个总数定方块深浅（铁律 1：Git 活动不等于业务进度，
       这个数不参与完成率） */
    const activities = days.map(
      (_day, index) => (commits[index] ?? 0) + (taskUpdates[index] ?? 0)
    )

    res.json({ days, activities })
  } catch (err) {
    console.error('GET /api/projects/:projectId/heatmap failed:', err)
    res.status(500).json({ error: '查询活动热力图失败' })
  }
})

export default router
