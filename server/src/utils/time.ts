/* 项目时区下的「现在」和日期差。

   原先 todayIn / daysUntil 写在 routes/reminders.ts 里。M3 的 Evidence Pack
   也要按同一套算法算 local_now 和 days_left（docs/Agent设计规范.md 2.3），
   两边各写一份的话，改了一处另一处不跟着改，就会出现「界面说还剩 3 天、
   发给 AI 的数据说还剩 2 天」——同一件事两个答案，比单纯算错更难查。

   为什么不直接用 Date 的本地时区方法：服务器本机时区与项目时区无关，
   项目时区存在 projects.timezone 里，必须显式按它格式化（铁律 9）。 */

interface ZonedParts {
  date: string // 'YYYY-MM-DD'
  time: string // 'HH:mm' 或 'HH:mm:ss'
}

/* 按项目时区取年月日时分秒。en-CA 的日期形态就是 'YYYY-MM-DD'。
   hourCycle 用 'h23'：默认的 h24 会把午夜输出成 '24:00'，
   local_now 会多出一天 */
function zonedParts(timezone: string | null, now: Date, withSeconds = false): ZonedParts {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      ...(withSeconds ? { second: '2-digit' as const } : {}),
      hourCycle: 'h23',
    }).formatToParts(now)
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? ''
    const time = `${part('hour')}:${part('minute')}`
    return {
      date: `${part('year')}-${part('month')}-${part('day')}`,
      time: withSeconds ? `${time}:${part('second')}` : time,
    }
  } catch {
    /* 时区字段理论上都被 projects.ts 的 PUT 用 Intl 校验过，但老数据
       或者直接改库都可能留下非法值，Intl 遇到非法时区抛 RangeError。
       这里兜成 UTC，而不是让整次提醒计算 / pack 组装 500——一条算不出来，
       不该连另外那些能算的也一起没了 */
    const iso = now.toISOString()
    return {
      date: iso.slice(0, 10),
      time: withSeconds ? iso.slice(11, 19) : iso.slice(11, 16),
    }
  }
}

function zonedNow(timezone: string | null, now: Date): ZonedParts {
  return zonedParts(timezone, now)
}

/* 项目时区里的「今天」，'YYYY-MM-DD'。
   必须按项目时区算，不能直接取 UTC 的日期：'Asia/Shanghai' 比 UTC 早 8 小时，
   界面上的日期也是按项目时区展示的（铁律 9），两处口径必须一致 */
export function todayIn(timezone: string | null, now: Date = new Date()): string {
  return zonedNow(timezone, now).date
}

/* 某个时刻在项目时区里的日历日期，'YYYY-MM-DD'。

   外部平台的时间字段（created_at 等）是带 Z 的 UTC 时刻，
   要按项目时区切日时必须走这里。不要用 toISOString().slice(0, 10)：
   那是 UTC 日期，'Asia/Shanghai' 下 00:30 创建的东西会被算到前一天，
   和界面上展示的「今天」对不上（铁律 9） */
export function dateIn(timezone: string | null, at: Date): string {
  return zonedParts(timezone, at).date
}

/* 项目时区里的当前时刻，Evidence Pack 的 local_now 用，'YYYY-MM-DD HH:mm' */
export function localNowIn(timezone: string | null, now: Date = new Date()): string {
  const zoned = zonedNow(timezone, now)
  return `${zoned.date} ${zoned.time}`
}

/* UTC 当前时刻，和库里 created_at 同一种格式：'YYYY-MM-DD HH:mm:ss' */
export function utcNowText(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19).replace('T', ' ')
}

/* 库里 created_at / updated_at 的文本格式是 'YYYY-MM-DD HH:MM:SS'，UTC。
   拼上 Z 再解析；空格分隔的旧格式 V8 也认，换成 T 只是不依赖那个兼容分支。
   格式不对（老数据被手改过）返回 null，调用方自己决定怎么兜 */
export function parseUtcText(utcText: string): Date | null {
  const parsed = new Date(`${utcText.replace(' ', 'T')}Z`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/* 把库里的 UTC 时间文本转成项目时区的本地时间文本（'YYYY-MM-DD HH:mm:ss'）。

   发给模型的 Evidence Pack 里所有时间字段都走这里（铁律 9）。原因很实在：
   模型会把包里所有时间放在同一个坐标里比较。local_now 是本地 10:06、
   窗口起点却是 UTC 02:06 的话，它会得出「相差 8 小时」的结论，
   把一段连续的时间读成两段——这个错误从输出上看完全合理，事后极难发现。

   解析不了就原样返回：宁可让模型看到一条可疑的时间，
   也不让整次评估因为一个字段变成「评估不可用」 */
export function toLocalIn(timezone: string | null, utcText: string): string {
  /* 两种入参：库里的 'YYYY-MM-DD HH:MM:SS'，以及外部平台原样存下的
     UTC ISO 8601（'2026-11-16T08:00:00.000Z'，见 snapshots.external_data）。
     后者本身带时区标记，不能再拼一个 Z——拼出来是非法字符串，
     这里会静默退回原值，模型看到一串 UTC 和一堆本地时间混在一起 */
  const parsed = /Z$|[+-]\d{2}:\d{2}$/.test(utcText) ? new Date(utcText) : parseUtcText(utcText)
  if (parsed === null || Number.isNaN(parsed.getTime())) return utcText
  const zoned = zonedParts(timezone, parsed, true)
  return `${zoned.date} ${zoned.time}`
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
    Number(today.slice(8, 10)),
  )
  return Math.round((due - now) / 86_400_000)
}

/* 项目时区里某一天的 00:00:00 对应的 UTC 文本，和库里 created_at 同格式。
   报告导出按日期范围筛选时，用户选的起止日期是项目时区的自然日（铁律 9），
   不能直接拿去和 UTC 的 created_at 比字符串。

   日期先严格校验（2026-02-31 这类会被 Date 自动进位成 3 月 3 日），
   非法日期返回 null 交给调用方回 400；时区非法时 zonedParts 已兜底成 UTC。
   迭代两次以覆盖夏令时切换日：先按当前猜测求时区偏移，再回推修正 */
export function localDateStartUtc(timezone: string | null, date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const localAsUtc = Date.UTC(year, month - 1, day)
  const check = new Date(localAsUtc)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }

  let epoch = localAsUtc
  for (let i = 0; i < 2; i++) {
    const parts = zonedParts(timezone, new Date(epoch), true)
    const asUtc = Date.parse(`${parts.date}T${parts.time}Z`)
    if (Number.isNaN(asUtc)) break
    epoch = localAsUtc - (asUtc - epoch)
  }
  return new Date(epoch).toISOString().slice(0, 19).replace('T', ' ')
}
