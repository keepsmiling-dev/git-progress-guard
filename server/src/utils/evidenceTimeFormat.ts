import { toLocalIn } from './time'

/* 证据项的结构化时间元数据与后端排版。
   证据只存原始 UTC 时间戳和事件类型，不存写死的本地时间字符串；
   展示时按当前项目时区动态渲染（铁律 9）。模型写的 content 是历史叙述，
   不改写；老报告没有 time_meta 时仍退回落库时的 subtext。 */

export type EvidenceEventType =
  | 'task_completed'
  | 'task_updated'
  | 'milestone'
  | 'snapshot_window'
  | 'commit'

export interface TaskCompletedTimeMeta {
  event_type: 'task_completed'
  /* UTC 文本 'YYYY-MM-DD HH:mm:ss' */
  at_utc: string
  completed_by: string | null
  completion_source: string | null
}

export interface TaskUpdatedTimeMeta {
  event_type: 'task_updated'
  at_utc: string
  assignee: string | null
}

export interface MilestoneTimeMeta {
  event_type: 'milestone'
  at_utc: string
  completed: boolean
  completed_by: string | null
  completion_source: string | null
}

export interface CommitTimeMeta {
  event_type: 'commit'
  at_utc: string | null
  author: string | null
}

export interface SnapshotWindowTimeMeta {
  event_type: 'snapshot_window'
  /* 窗口终点（和 end_utc 相同），便于所有事件都有 at_utc */
  at_utc: string | null
  start_utc: string | null
  end_utc: string | null
}

export type EvidenceTimeMeta =
  | TaskCompletedTimeMeta
  | TaskUpdatedTimeMeta
  | MilestoneTimeMeta
  | CommitTimeMeta
  | SnapshotWindowTimeMeta

export interface EvidenceTimeItem {
  subtext?: string | null
  time_meta?: EvidenceTimeMeta | null
}

function dayNumber(localText: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(localText)
  if (!match) return null
  const [, year = '', month = '', day = ''] = match
  return Math.floor(Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86_400_000)
}

function localParts(utcText: string, timezone: string | null | undefined): string {
  return toLocalIn(timezone ?? null, utcText)
}

function formatMoment(
  utcText: string,
  timezone: string | null | undefined,
  referenceUtc: string,
): string {
  const target = localParts(utcText, timezone)
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(target)
  if (!match) return target

  const [, year = '', month = '', day = '', hour = '', minute = ''] = match
  const clock = `${hour}:${minute}`
  const ref = localParts(referenceUtc, timezone)
  const targetDay = dayNumber(target)
  const refDay = dayNumber(ref)
  if (targetDay !== null && refDay !== null) {
    const diff = refDay - targetDay
    if (diff === 0) return `今天 ${clock}`
    if (diff === 1) return `昨天 ${clock}`
  }

  const refYear = /^(\d{4})/.exec(ref)?.[1]
  if (refYear === year) return `${Number(month)}月${Number(day)}日 ${clock}`
  return `${year}年${Number(month)}月${Number(day)}日 ${clock}`
}

function formatMonthDay(utcText: string, timezone: string | null | undefined): string | null {
  const local = localParts(utcText, timezone)
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(local)
  if (!match) return null
  const [, , month = '', day = ''] = match
  return `${Number(month)}月${Number(day)}日`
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

/* 用结构化元数据生成证据副文本；没有元数据时退回历史 subtext。 */
export function formatEvidenceSubtext(
  item: EvidenceTimeItem,
  timezone: string | null | undefined,
  referenceUtc: string,
): string | null {
  const meta = item.time_meta
  if (meta === null || meta === undefined) return item.subtext ?? null

  switch (meta.event_type) {
    case 'task_completed': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, timezone, referenceUtc)
      return renderCompletion(when, meta.completed_by, meta.completion_source)
    }

    case 'task_updated': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, timezone, referenceUtc)
      const assignee = trimmed(meta.assignee)
      return assignee === '' ? `更新于 ${when}` : `负责人${assignee}，更新于 ${when}`
    }

    case 'milestone': {
      if (meta.at_utc.trim() === '') return item.subtext ?? null
      const when = formatMoment(meta.at_utc, timezone, referenceUtc)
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
          : formatMoment(meta.at_utc, timezone, referenceUtc)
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
      const start = formatMonthDay(meta.start_utc, timezone)
      const end = formatMonthDay(meta.end_utc, timezone)
      if (start === null || end === null) return item.subtext ?? null
      return `${start}与${end}的计划版本比较`
    }

    default:
      return item.subtext ?? null
  }
}
