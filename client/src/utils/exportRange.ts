/* 周期导出的默认日期区间：按项目时区的「今天」倒推 29 天（含今天共 30 天）。
   日期用 UTC 零点做纯整数日加减，和浏览器/服务器本地时区无关，避免
   跨时区或夏令时造成起止日期倒挂。 */

import { DEFAULT_TIMEZONE, isValidTimezone } from './cron'
import { zoneDateTime } from './datetime'

export interface ExportRange {
  from: string
  to: string
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function defaultExportRange(
  timezone: string | null | undefined,
  now: Date = new Date(),
): ExportRange {
  const raw = timezone?.trim() ?? ''
  const zone = raw !== '' && isValidTimezone(raw) ? raw : DEFAULT_TIMEZONE
  const today = zoneDateTime(now, zone)
  const todayMs = Date.UTC(today.year, today.month - 1, today.day)

  return {
    from: formatDate(todayMs - 29 * 86_400_000),
    to: formatDate(todayMs),
  }
}
