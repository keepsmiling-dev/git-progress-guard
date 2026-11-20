import { runGit } from '../git/collector'
import { toLocalIn, utcNowText } from './time'

/* 按天统计 Git 提交数的公共零件。

   原先这两段长在 routes/heatmap.ts 里，只服务那一张全局热力图。
   项目详情页的「提交趋势」卡片要同一个数（近 7 / 14 天每天几条提交），
   两处各抄一份的话，「--since 多留几天余量」「按作者时间归档」这些
   踩过的坑会各修一次，而且不一定同时修——同一天的提交数在两个页面上
   对不上，比单纯算错更难查。

   只读（铁律 5）：整个模块只跑 `git log`，不写仓库。 */

/* 查询窗口比展示窗口多留几天：
   时区的「某一天」在 UTC 里会前后偏几小时，多取一点再按本地日期归档，
   宁可多扫几行，也不漏掉窗口第一天的记录。
   夏令时同理——不靠 SQL 里的固定偏移量做日期换算，就不会在切换那两天错位 */
/* 任务更新那一半（heatmap.ts）也按同一个余量查窗口：
   两边算的是同一天的活跃度，余量不一样会在窗口第一天对齐不上 */
export const QUERY_MARGIN_DAYS = 2

/* 从「今天」往前推 count 天，升序，形如
   ['2026-10-15', ..., '2026-10-28']。

   只做「日期」的加减：把当地年月日拼成 UTC 零点当一把中性的尺子，
   它表示哪一天、不含时刻，加减天数和夏令时无关
   （同前端 OverviewView 的 weekRange） */
export function recentDays(today: string, count: number): string[] {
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

/* 这个日期落在窗口里的第几格；窗口外返回 -1 */
function dayIndex(days: string[], date: string): number {
  return days.indexOf(date)
}

/* git 的 %aI 是带偏移量的 ISO 8601（2026-11-01T14:32:10+08:00），
   先解析成时刻，再换算到目标时区。toLocalIn 收的是 UTC 文本，
   所以中间先过一道 utcNowText */
function localDateFromIso(timezone: string | null, iso: string): string | null {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  return toLocalIn(timezone, utcNowText(parsed)).slice(0, 10)
}

export interface DailyCommits {
  counts: number[]
  /* false 表示仓库读不了（路径不在、git 没装、超时）。
     counts 这时是全 0，但全 0 不等于「这几天没有提交」——
     调用方必须区分这两件事，不能把读取失败当成真实的零提交 */
  ok: boolean
  /* 失败原因，成功时为 null。调用方决定是记日志还是回给前端 */
  error: string | null
}

/* 每天的提交数。整个窗口只跑一条 git 命令，不在循环里按天查 N 次 */
export async function countCommitsPerDay(
  project: { repo_path: string },
  days: string[],
  timezone: string | null,
  now: Date,
): Promise<DailyCommits> {
  const counts = Array.from({ length: days.length }, () => 0)

  const since = new Date(
    now.getTime() - (days.length + QUERY_MARGIN_DAYS) * 86_400_000,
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
    project.repo_path,
  )

  if (!outcome.ok) {
    return { counts, ok: false, error: outcome.error ?? '未知错误' }
  }

  for (const line of outcome.stdout.split(/\r?\n/)) {
    if (line === '') continue
    const date = localDateFromIso(timezone, line)
    if (date === null) continue
    const index = dayIndex(days, date)
    if (index === -1) continue
    counts[index] = (counts[index] ?? 0) + 1
  }

  return { counts, ok: true, error: null }
}
