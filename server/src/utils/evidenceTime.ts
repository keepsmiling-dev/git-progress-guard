import { db } from '../db'
import { parseCommitLine } from '../git/commitLine'
import type {
  CommitTimeMeta,
  SnapshotWindowTimeMeta,
  EvidenceTimeMeta,
} from './evidenceTimeFormat'

/* 给证据项补结构化时间元数据（UTC）。新报告在生成时写入 time_meta；
   老报告只有写死的本地 subtext，这里按 source_id 回溯原始记录：
   - task / milestone：优先按报告生成时刻之前的 audit_logs 还原当时的状态变化；
     审计日志查不到时退回当前行（且时间不得晚于报告生成时刻）
   - commit：从项目快照的 recent_commits 原始行里按 hash 前缀找提交时刻
   - snapshot：还原报告当时的 review_window（和 pack.ts 同口径）
   查不到就返回 null，前端继续显示旧 subtext，不编造时间。 */

export interface EvidenceTimeContext {
  projectId: number
  reviewCreatedAt: string
  reviewSnapshotId: number
  triggerType: string
  parentReviewId: number | null
}

export interface EvidenceItemWithTimeMeta {
  source_id: string
  time_meta?: EvidenceTimeMeta | null
}

interface AuditRowNow {
  assignee: string | null
  updated_at: string
  completed_at: string | null
  completed_by: string | null
  completion_source: string | null
}

interface StatusAuditRow {
  created_at: string
  new_value: string | null
  operator: string
}

interface LatestAuditRow {
  created_at: string
}

interface AssigneeAuditRow {
  new_value: string | null
}

const selectTaskNow = db.prepare(`
  SELECT assignee, updated_at, completed_at, completed_by, completion_source
  FROM tasks
  WHERE id = ? AND project_id = ?
`)
const selectMilestoneNow = db.prepare(`
  SELECT NULL AS assignee, updated_at, completed_at, completed_by, completion_source
  FROM milestones
  WHERE id = ? AND project_id = ?
`)
const selectLatestStatusAudit = db.prepare(`
  SELECT created_at, new_value, operator
  FROM audit_logs
  WHERE project_id = ?
    AND entity_type = ?
    AND entity_id = ?
    AND field_changed = 'status'
    AND created_at <= ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)
const selectLatestAudit = db.prepare(`
  SELECT created_at
  FROM audit_logs
  WHERE project_id = ?
    AND entity_type = ?
    AND entity_id = ?
    AND created_at <= ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)
const selectLatestAssigneeAudit = db.prepare(`
  SELECT new_value
  FROM audit_logs
  WHERE project_id = ?
    AND entity_type = 'task'
    AND entity_id = ?
    AND field_changed = 'assignee'
    AND created_at <= ?
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)

const selectRecentCommitSnapshots = db.prepare(`
  SELECT recent_commits
  FROM snapshots
  WHERE project_id = ?
    AND status = 'success'
    AND recent_commits IS NOT NULL
    AND created_at <= ?
  ORDER BY created_at DESC, id DESC
  LIMIT 50
`)

interface SnapshotTimeRow {
  id: number
  status: string
  created_at: string
}

const selectSnapshotTime = db.prepare(`
  SELECT id, status, created_at
  FROM snapshots
  WHERE id = ? AND project_id = ?
`)
const selectSuccessBefore = db.prepare(`
  SELECT id, status, created_at
  FROM snapshots
  WHERE project_id = ?
    AND status = 'success'
    AND (created_at < ? OR (created_at = ? AND id < ?))
  ORDER BY created_at DESC, id DESC
  LIMIT 1
`)
const selectLatestTwoSuccess = db.prepare(`
  SELECT id, status, created_at
  FROM snapshots
  WHERE project_id = ?
    AND status = 'success'
    AND created_at <= ?
  ORDER BY created_at DESC, id DESC
  LIMIT 2
`)
const selectParentReviewSnapshot = db.prepare(`
  SELECT snapshot_id
  FROM reviews
  WHERE id = ? AND project_id = ?
`)

function trimmedOrNull(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  return text === '' ? null : text
}

function resolveAssignee(
  entityType: 'task' | 'milestone',
  entityId: number,
  projectId: number,
  reviewCreatedAt: string,
  row: AuditRowNow | undefined,
): string | null {
  if (entityType !== 'task') return null
  const audit = selectLatestAssigneeAudit.get(projectId, entityId, reviewCreatedAt) as
    | AssigneeAuditRow
    | undefined
  if (audit !== undefined) return trimmedOrNull(audit.new_value)
  return trimmedOrNull(row?.assignee)
}

function completedMeta(
  entityType: 'task' | 'milestone',
  atUtc: string,
  completedBy: string | null,
  completionSource: string | null,
): EvidenceTimeMeta {
  if (entityType === 'task') {
    return {
      event_type: 'task_completed',
      at_utc: atUtc,
      completed_by: completedBy,
      completion_source: completionSource,
    }
  }
  return {
    event_type: 'milestone',
    at_utc: atUtc,
    completed: true,
    completed_by: completedBy,
    completion_source: completionSource,
  }
}

function updatedMeta(
  entityType: 'task' | 'milestone',
  atUtc: string,
  assignee: string | null,
): EvidenceTimeMeta {
  if (entityType === 'task') {
    return {
      event_type: 'task_updated',
      at_utc: atUtc,
      assignee,
    }
  }
  return {
    event_type: 'milestone',
    at_utc: atUtc,
    completed: false,
    completed_by: null,
    completion_source: null,
  }
}

function resolveAuditMeta(
  entityType: 'task' | 'milestone',
  entityId: number,
  projectId: number,
  reviewCreatedAt: string,
): EvidenceTimeMeta | null {
  const row =
    entityType === 'task'
      ? (selectTaskNow.get(entityId, projectId) as AuditRowNow | undefined)
      : (selectMilestoneNow.get(entityId, projectId) as AuditRowNow | undefined)

  const statusAudit = selectLatestStatusAudit.get(
    projectId,
    entityType,
    entityId,
    reviewCreatedAt,
  ) as StatusAuditRow | undefined

  if (statusAudit !== undefined) {
    if (statusAudit.new_value === 'done') {
      const matchesNow =
        row !== undefined &&
        row.completed_at !== null &&
        row.completed_at === statusAudit.created_at
      return completedMeta(
        entityType,
        statusAudit.created_at,
        matchesNow
          ? trimmedOrNull(row.completed_by) ?? trimmedOrNull(statusAudit.operator)
          : trimmedOrNull(statusAudit.operator),
        matchesNow ? trimmedOrNull(row.completion_source) : null,
      )
    }

    const latest = selectLatestAudit.get(
      projectId,
      entityType,
      entityId,
      reviewCreatedAt,
    ) as LatestAuditRow | undefined
    return updatedMeta(
      entityType,
      latest?.created_at ?? statusAudit.created_at,
      resolveAssignee(entityType, entityId, projectId, reviewCreatedAt, row),
    )
  }

  /* 老数据没有状态审计行，但当前行确实在报告生成前已完成 */
  if (
    row !== undefined &&
    row.completed_at !== null &&
    row.completed_at.trim() !== '' &&
    row.completed_at <= reviewCreatedAt
  ) {
    return completedMeta(
      entityType,
      row.completed_at,
      trimmedOrNull(row.completed_by),
      trimmedOrNull(row.completion_source),
    )
  }

  const latest = selectLatestAudit.get(
    projectId,
    entityType,
    entityId,
    reviewCreatedAt,
  ) as LatestAuditRow | undefined
  if (latest !== undefined) {
    return updatedMeta(
      entityType,
      latest.created_at,
      resolveAssignee(entityType, entityId, projectId, reviewCreatedAt, row),
    )
  }

  if (row !== undefined && row.updated_at <= reviewCreatedAt) {
    return updatedMeta(
      entityType,
      row.updated_at,
      resolveAssignee(entityType, entityId, projectId, reviewCreatedAt, row),
    )
  }

  return null
}

function resolveCommitMeta(
  projectId: number,
  key: string,
  reviewCreatedAt: string,
): CommitTimeMeta | null {
  const snapshots = selectRecentCommitSnapshots.all(projectId, reviewCreatedAt) as Array<{
    recent_commits: string
  }>

  let fallback: CommitTimeMeta | null = null
  for (const snapshot of snapshots) {
    let lines: string[]
    try {
      lines = JSON.parse(snapshot.recent_commits) as string[]
    } catch {
      continue
    }
    for (const line of lines) {
      const parsed = parseCommitLine(line)
      if (parsed.hash.slice(0, 7) !== key) continue
      const meta: CommitTimeMeta = {
        event_type: 'commit',
        at_utc: parsed.committedAtUtc,
        author: parsed.author,
      }
      if (parsed.committedAtUtc !== null) return meta
      fallback ??= meta
    }
  }
  return fallback
}

function successBefore(projectId: number, snapshot: SnapshotTimeRow): SnapshotTimeRow | null {
  const row = selectSuccessBefore.get(
    projectId,
    snapshot.created_at,
    snapshot.created_at,
    snapshot.id,
  ) as SnapshotTimeRow | undefined
  return row ?? null
}

function resolveSnapshotWindowMeta(
  context: EvidenceTimeContext,
): SnapshotWindowTimeMeta | null {
  const current = selectSnapshotTime.get(context.reviewSnapshotId, context.projectId) as
    | SnapshotTimeRow
    | undefined
  if (current === undefined) return null

  let startUtc: string | null = null
  let endUtc: string | null = null

  if (context.triggerType === 'feedback' && context.parentReviewId !== null) {
    const parentReview = selectParentReviewSnapshot.get(
      context.parentReviewId,
      context.projectId,
    ) as { snapshot_id: number } | undefined
    if (parentReview !== undefined) {
      const parent = selectSnapshotTime.get(parentReview.snapshot_id, context.projectId) as
        | SnapshotTimeRow
        | undefined
      if (parent !== undefined) {
        if (parent.status === 'success') {
          startUtc = successBefore(context.projectId, parent)?.created_at ?? null
          endUtc = parent.created_at
        } else {
          const lastSuccess = successBefore(context.projectId, parent)
          if (lastSuccess === null) {
            startUtc = null
            endUtc = parent.created_at
          } else {
            startUtc = successBefore(context.projectId, lastSuccess)?.created_at ?? null
            endUtc = startUtc === null ? parent.created_at : lastSuccess.created_at
          }
        }
      }
    }
  }

  if (startUtc === null && endUtc === null) {
    if (current.status === 'success') {
      startUtc = successBefore(context.projectId, current)?.created_at ?? null
      endUtc = current.created_at
    } else {
      const rows = selectLatestTwoSuccess.all(
        context.projectId,
        context.reviewCreatedAt,
      ) as SnapshotTimeRow[]
      if (rows.length >= 2) {
        startUtc = rows[1]?.created_at ?? null
        endUtc = rows[0]?.created_at ?? null
      } else {
        startUtc = null
        endUtc = current.created_at
      }
    }
  }

  if (startUtc === null || endUtc === null) return null
  return {
    event_type: 'snapshot_window',
    at_utc: endUtc,
    start_utc: startUtc,
    end_utc: endUtc,
  }
}

function resolveEvidenceTimeMeta(
  sourceId: string,
  context: EvidenceTimeContext,
): EvidenceTimeMeta | null {
  const sep = sourceId.indexOf(':')
  if (sep === -1) return null
  const prefix = sourceId.slice(0, sep)
  const value = sourceId.slice(sep + 1)

  if (prefix === 'task' || prefix === 'milestone') {
    const id = Number(value)
    if (!Number.isInteger(id) || id <= 0) return null
    return resolveAuditMeta(prefix, id, context.projectId, context.reviewCreatedAt)
  }

  if (prefix === 'commit') {
    return resolveCommitMeta(context.projectId, value, context.reviewCreatedAt)
  }

  if (prefix === 'snapshot') {
    return resolveSnapshotWindowMeta(context)
  }

  return null
}

/* 对响应 / 导出件里的证据数组逐项补齐 time_meta。
   已有持久化元数据（新报告）直接使用；老报告按 source_id 回溯。 */
export function enrichEvidenceTimeMeta<T extends EvidenceItemWithTimeMeta>(
  evidence: T[] | null,
  context: EvidenceTimeContext,
): Array<T & { time_meta: EvidenceTimeMeta | null }> | null {
  if (evidence === null) return null

  return evidence.map((item) => ({
    ...item,
    time_meta:
      item.time_meta ??
      (typeof item.source_id === 'string'
        ? resolveEvidenceTimeMeta(item.source_id, context)
        : null),
  }))
}
