import { db } from '../db'
import { toLocalIn } from '../utils/time'
import type { Evaluation } from './schema'
import type { CommitEvidence, EvidencePack } from './types'

/* 证据卡片的灰色副文本。

   模型只负责「这条证据说明了什么」（content），「这条记录本身是谁、什么时候
   动的」由代码拼：完成人 / 完成入口 / 更新时间都来自库里的审计列，训练数据
   里没有它们，让模型复述只会多一个编造点（铁律 6 / 7）。

   关键口径：已完成的实体只认 completed_at，未完成的才看 updated_at。
   updated_at 被改标题、改负责人刷新过，拿它当完成时间会把早就完成的任务
   说成「今天刚更新」——这正是 completed_at 这一列存在的理由。

   时间的相对说法（今天 / 昨天）以本次评估的 generated_at 为基准，
   它已经是项目时区的本地时间（pack.ts 出口统一转换），这里不再换算时区，
   只把库里的 UTC 文本转成同一个坐标。 */

/** 证据条目 + 副文本。subtext 为 null 表示这条记录没有可拼的元信息 */
export type EvidenceItemWithSubtext = Evaluation['evidence'][number] & {
  subtext: string | null
}

/** 落库 / 接口返回的形状：比模型输出的 evidence 多一个 subtext。

    2026-11-04 之前的报告没走过这一步，老行里没有 subtext，读出来按 null 处理 */
export type StoredEvidenceItem = Evaluation['evidence'][number] & {
  subtext?: string | null
}

export type EnrichedEvaluation = Omit<Evaluation, 'evidence'> & {
  evidence: EvidenceItemWithSubtext[]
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

/* '2026-11-04 03:35:06' → 距 1970-01-01 的天数。
   只取日期部分，两个本地时间在同一坐标下比较，差值就是日历天数 */
function dayNumber(localText: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(localText)
  if (!match) return null

  const [, year = '', month = '', day = ''] = match
  return Math.floor(
    Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86_400_000
  )
}

/* 项目时区本地时间 → '今天 08:20' / '昨天 08:20' / '11月2日 08:20'。
   参考时刻是本次评估的 generated_at：报告落库后这些字不会再变，
   「今天」说的是评估那天，不是打开报告的今天——副文本是留痕，不该随查看时间漂移 */
function formatMoment(localText: string, reference: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(localText)
  if (!match) return localText

  const [, year = '', month = '', day = '', hour = '', minute = ''] = match
  const clock = `${hour}:${minute}`

  const target = dayNumber(localText)
  const base = dayNumber(reference)
  if (target !== null && base !== null) {
    const diff = base - target
    if (diff === 0) return `今天 ${clock}`
    if (diff === 1) return `昨天 ${clock}`
  }

  const refYear = /^(\d{4})/.exec(reference)?.[1]
  if (refYear === year) {
    return `${Number(month)}月${Number(day)}日 ${clock}`
  }
  return `${year}年${Number(month)}月${Number(day)}日 ${clock}`
}

/* review_window 两端 → '11月1日'。取不到就返回 null，快照证据宁可没有
   副文本，也不拿评估那一刻的日期冒充窗口起点 */
function monthDay(localText: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(localText)
  if (!match) return null

  const [, , month = '', day = ''] = match
  return `${Number(month)}月${Number(day)}日`
}

function auditSubtext(
  row: AuditRow | undefined,
  timezone: string | null,
  reference: string
): string | null {
  if (row === undefined) return null

  /* 先看 completed_at：它存在就说明这个实体已经完成，此时的 updated_at
     可能是后来改标题刷新的，不能拿来当完成时间 */
  if (row.completed_at !== null && row.completed_at.trim() !== '') {
    const when = formatMoment(toLocalIn(timezone, row.completed_at), reference)
    const by = row.completed_by?.trim() ?? ''

    if (row.completion_source === 'system') {
      return `系统自动标记完成，${when}`
    }
    if (row.completion_source === 'ui' || by !== '') {
      return `${by || '用户'}确认完成，${when}`
    }

    /* 老数据：completed_at 有值但还没写审计列（两列是 2026-11-04 才加的）。
       不猜是谁点的完成，只说完成于什么时候 */
    return `完成于 ${when}`
  }

  const updated = formatMoment(toLocalIn(timezone, row.updated_at), reference)
  const assignee = row.assignee?.trim() ?? ''
  return assignee === '' ? `更新于 ${updated}` : `负责人${assignee}，更新于 ${updated}`
}

/* 提交的作者和时间都在 pack 里，不再回查快照的 JSON 列：
   pack 已经把 committed_at 转成项目时区，和 generated_at 同一坐标 */
function collectCommits(pack: EvidencePack): Map<string, CommitEvidence> {
  const commits = new Map<string, CommitEvidence>()
  const add = (items: CommitEvidence[]): void => {
    for (const item of items) commits.set(item.source_id, item)
  }

  if (pack.git_evidence.latest_snapshot !== null) {
    add(pack.git_evidence.latest_snapshot.commits)
  }
  if (pack.git_evidence.last_success_snapshot !== null) {
    add(pack.git_evidence.last_success_snapshot.commits)
  }
  if (pack.git_evidence.diff !== null) {
    add(pack.git_evidence.diff.commits_added)
  }

  return commits
}

function commitSubtext(
  commit: CommitEvidence | undefined,
  reference: string
): string | null {
  if (commit === undefined) return null

  const author = commit.author?.trim() ?? ''
  const when =
    commit.committed_at === null
      ? ''
      : formatMoment(commit.committed_at, reference)

  if (author !== '' && when !== '') return `${author}，${when}`
  return author !== '' ? author : when === '' ? null : when
}

function lookupSubtext(
  prefix: string,
  value: string,
  pack: EvidencePack,
  commits: Map<string, CommitEvidence>,
  reference: string
): string | null {
  const timezone = pack.project_info.timezone
  const id = Number(value)
  const isValidId = Number.isInteger(id) && id > 0

  switch (prefix) {
    case 'task':
      if (!isValidId) return null
      return auditSubtext(
        selectTaskAudit.get(id) as AuditRow | undefined,
        timezone,
        reference
      )
    case 'milestone':
      if (!isValidId) return null
      return auditSubtext(
        selectMilestoneAudit.get(id) as AuditRow | undefined,
        timezone,
        reference
      )
    case 'commit':
      return commitSubtext(commits.get(`commit:${value}`), reference)
    case 'snapshot': {
      /* 快照说的是「这两次计划版本之间发生了什么」，起止都取 review_window；
         反馈重评继承父报告的窗口，同一份报告里的快照证据因此仍指向同一段 */
      const { start_time, end_time } = pack.meta.review_window
      if (start_time === null || end_time === null) return null

      const start = monthDay(start_time)
      const end = monthDay(end_time)
      if (start === null || end === null) return null
      return `${start}与${end}的计划版本比较`
    }
    /* correction 和未知前缀没有可拼的元信息 */
    default:
      return null
  }
}

/** 给评估结果里的每条证据补上 subtext。调用点在 validate 之后、
    落库之前：模型看不到也改不了这一列，校验口径不受影响 */
export function attachEvidenceSubtext(
  evaluation: Evaluation,
  pack: EvidencePack
): EnrichedEvaluation {
  const reference = pack.meta.generated_at
  const commits = collectCommits(pack)

  return {
    ...evaluation,
    evidence: evaluation.evidence.map((item) => {
      const sep = item.source_id.indexOf(':')
      const prefix = sep === -1 ? '' : item.source_id.slice(0, sep)
      const value = sep === -1 ? item.source_id : item.source_id.slice(sep + 1)

      return {
        ...item,
        subtext: lookupSubtext(prefix, value, pack, commits, reference),
      }
    }),
  }
}
