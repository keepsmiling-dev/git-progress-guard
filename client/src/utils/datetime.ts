/* 提醒页「已处理」时间线用的时间换算。

   库里的时间一律是 UTC 的 `YYYY-MM-DD HH:MM:SS`（铁律 9），
   界面要按**项目时区**分组和显示。这里用 Intl.formatToParts 取数字，
   不拼 toLocaleString 的字符串再切——输出顺序和分隔符由语言环境定，
   换个环境就可能变（同 OverviewView / DetailView 的 zoneDateTime）。

   OverviewView 里有一份同口径的私有实现。这里是给提醒页新加的，
   没有顺手把那几处也搬过来：动它们要回归三张页面，不在这次范围内 */

export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

export interface ZoneDateTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

/* 把后端的 UTC 文本转成 Date。
   不带 Z 的 `2026-11-12 03:20:00` 会被浏览器按本地时区解析，整体偏 8 小时，
   所以手动补 T 和 Z。格式不对返回 null，由调用方降级显示 */
export function parseUtc(value: string): Date | null {
  const ms = Date.parse(`${value.replace(' ', 'T')}Z`)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/* git 输出的提交时刻文本转成 Date。两种格式都认：
   - '2026-11-03 11:50:13 +0800'（`git log --date=iso`）
   - '2026-11-03T11:50:13+08:00'（for-each-ref 的 iso-strict，只差一个冒号）
   显式拆字段再 Date.UTC 组装，不交给 Date.parse 的宽松解析：这个格式
   不是严格 ISO 8601，能不能认取决于 JS 引擎的兼容分支。
   偏移的含义是「本地时间 − UTC」，所以组装出的毫秒数要减掉偏移。
   乱格式返回 null，由调用方降级显示 */
export function parseGitDate(text: string): Date | null {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*([+-])(\d{2}):?(\d{2})$/.exec(
      text.trim(),
    )
  if (!match) return null

  const [
    ,
    year = '',
    month = '',
    day = '',
    hour = '',
    minute = '',
    second = '',
    sign = '+',
    offsetHour = '',
    offsetMinute = '',
  ] = match

  const offsetMinutes = (Number(offsetHour) * 60 + Number(offsetMinute)) * (sign === '-' ? -1 : 1)
  const ms =
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    ) -
    offsetMinutes * 60_000

  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? null : date
}

/* 某个时刻在指定时区里的 'YYYY-MM-DD HH:mm'。
   timeZone 传 undefined 时按浏览器本地时区显示（没有项目时区可用的兜底） */
export function formatDateTimeIn(date: Date, timeZone: string | undefined): string {
  const parts = zoneDateTime(date, timeZone)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`
}

/* 某个时刻在指定时区里的年月日时分。
   timeZone 允许 undefined：计划页的时间线在项目数据回来之前没有时区可传，
   这种时候按浏览器本地时区算——传 undefined 给 Intl 就是这个效果，
   比让调用方自己写一套兜底少一处重复 */
export function zoneDateTime(date: Date, timeZone: string | undefined): ZoneDateTime {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    /* hourCycle 用 h23，不用 hour12: false：后者在部分 ICU 版本上
       会把午夜输出成 "24"，h23 明确保证 0～23 */
    hourCycle: 'h23',
  }

  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone })
  } catch {
    /* 时区名 Intl 认不出会抛 RangeError，退回浏览器本地时区：
       按一个不太对的时区显示，也比整块区域白屏强 */
    formatter = new Intl.DateTimeFormat('en-US', options)
  }

  const parts = formatter.formatToParts(date)
  /* 取不到就按 0 算，至少是个能看的值，不会渲染出 NaN */
  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)

  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
  }
}

/* 同一个时区里的两个日期差几个自然日。用 Date.UTC 把年月日拍成毫秒，
   只比较日历日，不受时分秒和夏令时影响 */
export function calendarDay(parts: ZoneDateTime): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

export function daysBetween(a: ZoneDateTime, b: ZoneDateTime): number {
  return Math.round((calendarDay(a) - calendarDay(b)) / 86_400_000)
}

export function clockText(parts: ZoneDateTime): string {
  const hour = String(parts.hour).padStart(2, '0')
  const minute = String(parts.minute).padStart(2, '0')
  return `${hour}:${minute}`
}

/* 「11月12日」 */
export function dateText(parts: ZoneDateTime): string {
  return `${parts.month}月${parts.day}日`
}
