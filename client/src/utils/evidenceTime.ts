/* 证据时间的动态渲染：证据只存原始 UTC time_meta（含事件类型），
   渲染时统一使用**当前项目时区**（projectStore 里的项目记录），
   不用 review.project_timezone，也不直接显示落库的 subtext。
   老报告没有 time_meta 时才降级使用旧 subtext。 */

import type { EvidenceTimeMeta } from '@/api/reviews'
import { DEFAULT_TIMEZONE, isValidTimezone } from './cron'
import { clockText, daysBetween, parseUtc, zoneDateTime } from './datetime'

export interface EvidenceTimeItem {
  subtext?: string | null
  time_meta?: EvidenceTimeMeta | null
}

/* 项目时区缺失或非法时退回默认时区，不退回浏览器时区（铁律 9） */
export function resolveEvidenceTimezone(raw: string | null | undefined): string {
  const value = raw?.trim() ?? ''
  return value !== '' && isValidTimezone(value) ? value : DEFAULT_TIMEZONE
}

function formatMoment(utcText: string, timezone: string, referenceUtc: string): string {
  const at = parseUtc(utcText)
  if (at === null) return utcText

  const ref = parseUtc(referenceUtc) ?? new Date()
  const parts = zoneDateTime(at, timezone)
  const refParts = zoneDateTime(ref, timezone)
  const diffDays = daysBetween(refParts, parts)
  const clock = clockText(parts)

  if (diffDays === 0) return `今天 ${clock}`
  if (diffDays === 1) return `昨天 ${clock}`
  if (parts.year === refParts.year) return `${parts.month}月${parts.day}日 ${clock}`
  return `${parts.year}年${parts.month}月${parts.day}日 ${clock}`
}

function formatMonthDay(utcText: string, timezone: string): string | null {
  const at = parseUtc(utcText)
  if (at === null) return null
  const parts = zoneDateTime(at, timezone)
  return `${parts.month}月${parts.day}日`
}

function trimmed(value: string | null | undefined): string {
  return (value ?? '').trim()
}

function renderCompletion(
  when: string,
  completedBy: string | null | undefined,
  completionSource: string | null | undefined,
): string {
  const source = trimmed(completionSource)
  const by = trimmed(completedBy)
  if (source === 'system') return `系统自动标记完成，${when}`
  if (source === 'ui' || by !== '') return `${by || '用户'}确认完成，${when}`
  return `完成于 ${when}`
}

/* 按当前项目时区渲染证据时间文本；referenceUtc 是报告生成时刻（UTC），
   用来判断「今天 / 昨天」，保证同一份报告在不同日期查看时口径不漂移 */
export function renderEvidenceTime(
  item: EvidenceTimeItem,
  timezone: string | null | undefined,
  referenceUtc: string,
): string | null {
  const zone = resolveEvidenceTimezone(timezone)
  const meta = item.time_meta
  if (meta === null || meta === undefined) return item.subtext ?? null

  switch (meta.event_type) {
    case 'task_completed': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, zone, referenceUtc)
      return renderCompletion(when, meta.completed_by, meta.completion_source)
    }

    case 'task_updated': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, zone, referenceUtc)
      const assignee = trimmed(meta.assignee)
      return assignee === '' ? `更新于 ${when}` : `负责人${assignee}，更新于 ${when}`
    }

    case 'milestone': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, zone, referenceUtc)
      if (meta.completed) {
        return renderCompletion(when, meta.completed_by, meta.completion_source)
      }
      return `更新于 ${when}`
    }

    case 'commit': {
      const author = trimmed(meta.author)
      const when =
        meta.at_utc === null || meta.at_utc.trim() === ''
          ? ''
          : formatMoment(meta.at_utc, zone, referenceUtc)
      if (author !== '' && when !== '') return `${author}，${when}`
      if (author !== '') return author
      if (when !== '') return when
      return item.subtext ?? null
    }

    case 'snapshot_window': {
      if (
        meta.start_utc === null ||
        meta.end_utc === null ||
        meta.start_utc.trim() === '' ||
        meta.end_utc.trim() === ''
      ) {
        return item.subtext ?? null
      }
      const start = formatMonthDay(meta.start_utc, zone)
      const end = formatMonthDay(meta.end_utc, zone)
      if (start === null || end === null) return item.subtext ?? null
      return `${start}与${end}的计划版本比较`
    }

    default:
      return item.subtext ?? null
  }
}
