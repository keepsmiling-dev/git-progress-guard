/* 定时审查的 cron 表达式工具：频率选项、拼表达式、拆表达式、中文描述。
   设置页摘要、审查计划弹窗（ScheduleConfigModal）和 Git 审查页副标题
   共用这一份——原先这些写在 SettingsView 里，抽出来是为了不在别处再写
   第二套「拼的时候用 1、拆的时候不认 1」的逻辑 */

/* 三个频率选项。value 是英文标识符（CLAUDE.md 铁律 10），label 是界面文案，
   dayOfWeek 是 cron 的星期字段。加一个频率只改这张表 */
export const FREQUENCIES = [
  { value: 'weekdays', label: '每个工作日', dayOfWeek: '1-5' },
  { value: 'daily', label: '每天', dayOfWeek: '*' },
  { value: 'weekly', label: '每周（周一）', dayOfWeek: '1' },
] as const

export type FrequencyValue = (typeof FREQUENCIES)[number]['value']

/* custom：库里存的是这三种之外的自定义表达式，原样保留不覆盖 */
export type FrequencyKey = FrequencyValue | 'custom'

/* 和 projects.cron_expression 的列默认值、调度器（server/src/jobs/scheduler.ts）
   的兜底值保持一致 */
export const DEFAULT_CRON_EXPRESSION = '0 9 * * 1-5'

/* 项目时区的默认值，和 projects.timezone 的建表默认值一致。
   添加项目、编辑项目、设置页三处共用，不各自写 'Asia/Shanghai' */
export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

/* 常用时区下拉的候选。用户仍然可以手填其他 IANA 时区名，
   这里只是省去记名字的成本；不引入第三方时区库 */
export const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
] as const

/* 用 Intl 预校验 IANA 时区名：非法值（如 Asia/Shanghia）会抛 RangeError。
   和后端 server/src/routes/projects.ts 的 isValidTimezone 同一口径 */
export function isValidTimezone(value: string): boolean {
  const zone = value.trim()
  if (!zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/* 拆出来的日期部分。frequency 一定是 FREQUENCIES 里的一档，
   拆不出来的形状由调用方按「自定义」处理 */
export interface ParsedCron {
  frequency: FrequencyValue
  time: string
}

/* 小时 / 分钟必须是两位数：09:00 而不是 9:0 */
function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/* 把「频率 + 时间」拼成标准五段 cron：分 时 日 月 星期。
   比如：
     09:00 + 每个工作日 → "0 9 * * 1-5"
     09:00 + 每天       → "0 9 * * *"
     14:30 + 每周（周一）→ "30 14 * * 1"
   时间为空时返回空串，由调用方拦下 */
export function buildCron(time: string, kind: FrequencyKey, custom: string): string {
  if (kind === 'custom') return custom
  if (!time) return ''

  const option = FREQUENCIES.find((item) => item.value === kind)
  if (option === undefined) return ''

  const [hour = '0', minute = '0'] = time.split(':')
  /* Number() 去掉前导零：库里存 "0 9 * * 1-5"，不是 "00 09 * * 1-5" */
  return `${Number(minute)} ${Number(hour)} * * ${option.dayOfWeek}`
}

/* buildCron 的反向：把库里读到的表达式拆回频率和执行时间。
   判据同样来自 FREQUENCIES：日 / 月必须是 *，星期字段必须正好等于
   某个选项的 dayOfWeek。其余（每 5 分钟、具体日期等）返回 null，
   由调用方按「自定义」原样保留 */
export function parseCron(expression: string | null): ParsedCron | null {
  if (!expression) return null

  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return null

  const [minute = '', hour = '', dayOfMonth = '', month = '', dayOfWeek = ''] = parts
  if (dayOfMonth !== '*' || month !== '*') return null
  if (!/^\d{1,2}$/.test(minute) || !/^\d{1,2}$/.test(hour)) return null

  const minuteNumber = Number(minute)
  const hourNumber = Number(hour)
  if (minuteNumber > 59 || hourNumber > 23) return null

  const option = FREQUENCIES.find((item) => item.dayOfWeek === dayOfWeek)
  if (option === undefined) return null

  return {
    frequency: option.value,
    time: `${pad2(hourNumber)}:${pad2(minuteNumber)}`,
  }
}

/* 把库里的表达式变成表单三件套。设置页和弹窗的加载都走这一条，
   避免两处各写一遍「拆不出来就进自定义」的规则。
   自定义表达式没有可用的时间字段，时间框退回 09:00（本来就禁用，
   保存时用的是 custom 原文） */
export interface ScheduleFormState {
  frequency: FrequencyKey
  time: string
  custom: string
}

export function toFormState(expression: string | null): ScheduleFormState {
  const raw = expression?.trim() || DEFAULT_CRON_EXPRESSION
  const parsed = parseCron(raw)

  if (parsed === null) {
    return { frequency: 'custom', time: '09:00', custom: raw }
  }
  return { frequency: parsed.frequency, time: parsed.time, custom: '' }
}

/* 给界面看的一句计划文案，比如「每个工作日 09:00」。
   拆不出来的表达式原样带出来（「自定义（0 9 * * 1-5,2 *）」），
   不假装认识它；没配置过时按调度器的兜底值描述 */
export function describeCron(expression: string | null): string {
  const raw = expression?.trim() || DEFAULT_CRON_EXPRESSION
  const parsed = parseCron(raw)

  if (parsed === null) return `自定义（${raw}）`

  const option = FREQUENCIES.find((item) => item.value === parsed.frequency)
  return `${option?.label ?? ''} ${parsed.time}`
}

/* "Asia/Shanghai" → "Asia/Shanghai · UTC+08:00"。
   偏移每次都按「现在」算：夏令时地区夏天的偏移和冬天不一样，
   写死成一张时区表迟早会过期 */
export function formatTimezone(zone: string): string {
  if (!zone) return '—'

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date())
    const offset = parts.find((part) => part.type === 'timeZoneName')?.value ?? ''

    /* 浏览器给的是 GMT+8 / GMT+05:30 / GMT 这几种写法 */
    if (offset === 'GMT') return `${zone} · UTC+00:00`
    const match = offset.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/)
    if (!match) return zone

    const [, sign, hours = '00', minutes = '00'] = match
    return `${zone} · UTC${sign}${hours.padStart(2, '0')}:${minutes}`
  } catch {
    /* 时区名非法时 Intl 直接抛 RangeError。原样显示，不把整页拖垮。
       保存前由 isValidTimezone 拦下，这里只负责展示 */
    return zone
  }
}
