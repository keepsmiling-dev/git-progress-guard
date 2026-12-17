import { db } from '../db'
import type { EvidenceTimeMeta } from '../utils/evidenceTimeFormat'
import type { Evaluation } from './schema'
import type { EvidencePack } from './types'

/* 证据项的结构化时间元数据（新报告生成时写入）。

   证据 JSON 不再保存写死的本地时间字符串（如「今天 16:11」）：
   - task_completed / task_updated / milestone 的 UTC 时间在这里按当前行拼出；
   - commit / snapshot_window 及老报告由接口层 evidenceTime.ts 回溯补齐；
   - 展示统一由前端 / 导出器按当前项目时区动态渲染。
   subtext 仅保留给 2026-12-16 之前的老报告降级使用。 */

export type EvidenceItemWithTimeMeta = Evaluation['evidence'][number] & {
  time_meta: EvidenceTimeMeta | null
}

/** 落库 / 接口返回的形状：老行可能只有 subtext；新行只有 time_meta */
export type StoredEvidenceItem = Evaluation['evidence'][number] & {
  subtext?: string | null
  time_meta?: EvidenceTimeMeta | null
}

export type EnrichedEvaluation = Omit<Evaluation, 'evidence'> & {
  evidence: EvidenceItemWithTimeMeta[]
}

interface AuditRow {
  assignee: string | null
  updated_at: string
  completed_at: string | null
  completed_by: string | null
  completion_source: string | null
}

/* 里程碑没有 assignee 列，补一个恒为 NULL 的占位列，让它和任务共用
   同一份拼装逻辑。两条 SQL 都不做 JOIN：这里只要这一行的审计字段 */
const selectTaskAudit = db.prepare(`
  SELECT assignee, updated_at, completed_at, completed_by, completion_source
  FROM tasks
  WHERE id = ?
`)
const selectMilestoneAudit = db.prepare(`
  SELECT NULL AS assignee, updated_at, completed_at, completed_by, completion_source
  FROM milestones
  WHERE id = ?
`)

function trimmedOrNull(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  return text === '' ? null : text
}

function auditTimeMeta(
  entityType: 'task' | 'milestone',
  row: AuditRow | undefined,
): EvidenceTimeMeta | null {
  if (row === undefined) return null

  if (row.completed_at !== null && row.completed_at.trim() !== '') {
    const completedBy = trimmedOrNull(row.completed_by)
    const completionSource = trimmedOrNull(row.completion_source)
    if (entityType === 'task') {
      return {
        event_type: 'task_completed',
        at_utc: row.completed_at,
        completed_by: completedBy,
        completion_source: completionSource,
      }
    }
    return {
      event_type: 'milestone',
      at_utc: row.completed_at,
      completed: true,
      completed_by: completedBy,
      completion_source: completionSource,
    }
  }

  if (entityType === 'task') {
    return {
      event_type: 'task_updated',
      at_utc: row.updated_at,
      assignee: trimmedOrNull(row.assignee),
    }
  }
  return {
    event_type: 'milestone',
    at_utc: row.updated_at,
    completed: false,
    completed_by: null,
    completion_source: null,
  }
}

function lookupTimeMeta(prefix: string, value: string): EvidenceTimeMeta | null {
  const id = Number(value)
  const isValidId = Number.isInteger(id) && id > 0

  switch (prefix) {
    case 'task':
      if (!isValidId) return null
      return auditTimeMeta('task', selectTaskAudit.get(id) as AuditRow | undefined)
    case 'milestone':
      if (!isValidId) return null
      return auditTimeMeta('milestone', selectMilestoneAudit.get(id) as AuditRow | undefined)
    /* commit 和 snapshot 的时间由接口层从快照 / 原始行回溯；
       correction 和未知前缀没有时间元数据 */
    default:
      return null
  }
}

/* ---------- 新报告 evidence.content 去时间化 ---------- */

const DATETIME_PATTERN = String.raw`\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?`

/* 模型会照着 pack 里的本地时间写出「任务#71 于 2026-12-16 16:02:55 被标记为完成」。
   证据时间由 time_meta + 前端动态拼装，content 只保留不含具体时间的事件文案。
   老报告已落库的 content 不改写；这里只作用于新生成的报告 */
export function sanitizeEvidenceContent(content: string): string {
  let text = content.replace(/\s+/g, ' ').trim()

  /* 「更新时间为 2026-…」「完成时间：2026-…」整段去掉 */
  text = text.replace(
    new RegExp(
      `[，,；;、]?\\s*(?:更新|完成)?时间\\s*(?:为|是|[:：])?\\s*${DATETIME_PATTERN}`,
      'g',
    ),
    '',
  )
  /* 「于 / 在 2026-…」「更新于 2026-…」及可选括号去掉 */
  text = text.replace(
    new RegExp(
      `[（(]?(?:更新|完成)?(?:于|在)\\s*${DATETIME_PATTERN}\\s*[）)]?`,
      'g',
    ),
    '',
  )
  /* 剩余的裸日期时间 */
  text = text.replace(new RegExp(`\\s*${DATETIME_PATTERN}\\s*`, 'g'), ' ')
  /* 英文短语残留的 at / on */
  text = text.replace(/\b(?:at|on)\s+(?=[.,;!?]|$)/gi, '')
  /* 「今天 / 昨天 / 前天 HH:mm」 */
  text = text.replace(
    /[，,；;、]?\s*(?:今天|昨天|前天)\s*\d{1,2}:\d{2}(?::\d{2})?/g,
    '',
  )

  return text
    .replace(/\s+([。，、；：！？,.!?;:])/g, '$1')
    .replace(/([，,；;])+([。.!！?？])/g, '$2')
    .replace(/^[，,；;：:\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/* 去掉时间后若整句为空，给一个不含时间的事实占位，避免 content 变成空串 */
function fallbackEvidenceContent(sourceId: string): string {
  const sep = sourceId.indexOf(':')
  const prefix = sep === -1 ? '' : sourceId.slice(0, sep)
  const value = sep === -1 ? '' : sourceId.slice(sep + 1)

  switch (prefix) {
    case 'task':
      return `任务#${value} 状态已更新`
    case 'milestone':
      return `里程碑#${value} 状态已更新`
    case 'snapshot':
      return '计划快照状态已更新'
    case 'commit':
      return '存在相关提交'
    case 'correction':
      return '用户补充了纠错说明'
    default:
      return '记录状态已更新'
  }
}

/** 给评估结果里的每条证据补上结构化时间元数据。
    调用点在 validate 之后、落库之前：模型看不到也改不了这一列，校验口径不受影响 */
export function attachEvidenceSubtext(
  evaluation: Evaluation,
  pack: EvidencePack,
): EnrichedEvaluation {
  /* pack 仅用于说明调用时机（证据来自本次评估），时间元数据从库里的原始 UTC 列取 */
  void pack

  return {
    ...evaluation,
    evidence: evaluation.evidence.map((item) => {
      const sep = item.source_id.indexOf(':')
      const prefix = sep === -1 ? '' : item.source_id.slice(0, sep)
      const value = sep === -1 ? item.source_id : item.source_id.slice(sep + 1)
      const cleaned = sanitizeEvidenceContent(item.content)

      return {
        ...item,
        content: cleaned === '' ? fallbackEvidenceContent(item.source_id) : cleaned,
        time_meta: lookupTimeMeta(prefix, value),
      }
    }),
  }
}
