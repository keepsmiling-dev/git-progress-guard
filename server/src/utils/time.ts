/* 项目时区下的「现在」和日期差。

   原先 todayIn / daysUntil 写在 routes/reminders.ts 里。M3 的 Evidence Pack
   也要按同一套算法算 local_now 和 days_left（docs/Agent设计规范.md 2.3），
   两边各写一份的话，改了一处另一处不跟着改，就会出现「界面说还剩 3 天、
   发给 AI 的数据说还剩 2 天」——同一件事两个答案，比单纯算错更难查。

   为什么不直接用 Date 的本地时区方法：服务器本机时区与项目时区无关，
   项目时区存在 projects.timezone 里，必须显式按它格式化（铁律 9）。 */

interface ZonedNow {
  date: string // 'YYYY-MM-DD'
  time: string // 'HH:mm'
}

/* 按项目时区取当前年月日时分。en-CA 的日期形态就是 'YYYY-MM-DD'。
   hourCycle 用 'h23'：默认的 h24 会把午夜输出成 '24:00'，
   local_now 会多出一天 */
function zonedNow(timezone: string | null, now: Date): ZonedNow {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? ''
    return {
      date: `${part('year')}-${part('month')}-${part('day')}`,
      time: `${part('hour')}:${part('minute')}`,
    }
  } catch {
    /* 时区字段理论上都被 projects.ts 的 PUT 用 Intl 校验过，但老数据
       或者直接改库都可能留下非法值，Intl 遇到非法时区抛 RangeError。
       这里兜成 UTC，而不是让整次提醒计算 / pack 组装 500——一条算不出来，
       不该连另外那些能算的也一起没了 */
    const iso = now.toISOString()
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
  }
}

/* 项目时区里的「今天」，'YYYY-MM-DD'。
   必须按项目时区算，不能直接取 UTC 的日期：'Asia/Shanghai' 比 UTC 早 8 小时，
   UTC 还是 10-19 晚上时上海已经是 10-20 早上，这个窗口里用 UTC 日期，
   昨天到期的里程碑要再等 8 小时才会被报出来。
   界面上的日期也是按项目时区展示的（铁律 9），两处口径必须一致 */
export function todayIn(
  timezone: string | null,
  now: Date = new Date()
): string {
  return zonedNow(timezone, now).date
}

/* 项目时区里的当前时刻，Evidence Pack 的 local_now 用，'YYYY-MM-DD HH:mm' */
export function localNowIn(
  timezone: string | null,
  now: Date = new Date()
): string {
  const zoned = zonedNow(timezone, now)
  return `${zoned.date} ${zoned.time}`
}

/* UTC 当前时刻，和库里 created_at 同一种格式：
   'YYYY-MM-DD HH:mm:ss'。Evidence Pack 的 utc_now 用 */
export function utcNowText(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19).replace('T', ' ')
}

/* 到期日距「今天」还有几天：正数是还没到，0 是今天到期，负数是已逾期。
   两个都是 'YYYY-MM-DD'，用 Date.UTC 组装成 UTC 零点的毫秒数再相减——
   两边用的是同一个时区（UTC），差值是完整的天数，不会因为本地时区偏几个小时。
   不用 new Date('YYYY-MM-DD') 解析：那是按 UTC 解析的，在这条路径上碰巧也对，
   但这种「碰巧」正是上一段注释里那类坑，显式拆字段更直白。

   格式不对（老数据手改过库）时返回 null，调用方跳过这条，
   不让一条记录把整个接口打成 500 */
export function daysUntil(today: string, dueDate: string): number | null {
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
