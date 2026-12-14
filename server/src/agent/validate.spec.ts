import { describe, expect, it } from 'vitest'
import type { Evaluation } from './schema'
import type { EvidencePack, SnapshotEvidence } from './types'
import { mergeDuplicateEvidence, validateEvaluation } from './validate'

/* 合并规则写在 validate.ts 末尾（调用时机在三道闸门之后）：
   同 source_id + 同 type 合成一条，跨 type 不合并。
   这两条是「推断不能被伪装成事实」和「一条证据不能被拆成两条」的分界，
   改错任何一边报告页的语义都会变。 */

// type Evidence = Evaluation['evidence']

describe('mergeDuplicateEvidence', () => {
  it('同 source_id + 同 type 合并为一条，同 source_id 的 fact / inference 保持两条', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:16', type: 'fact', content: '任务状态为进行中' },
      { source_id: 'snapshot:1', type: 'fact', content: '工作区新增 4 个变更' },
      { source_id: 'task:16', type: 'fact', content: '完成标准已补充' },
      { source_id: 'snapshot:1', type: 'inference', content: '提交可能推进了任务' },
    ])

    expect(merged).toHaveLength(3)

    // 合并后的条目留在首次出现的位置，证据顺序不打乱
    expect(merged[0]).toEqual({
      source_id: 'task:16',
      type: 'fact',
      content: '任务状态为进行中。完成标准已补充。',
    })

    // 跨 type 不合并：一条是事实，一条是推断
    expect(merged.filter((item) => item.source_id === 'snapshot:1')).toEqual([
      { source_id: 'snapshot:1', type: 'fact', content: '工作区新增 4 个变更' },
      { source_id: 'snapshot:1', type: 'inference', content: '提交可能推进了任务' },
    ])
  })

  it('合并后超过 200 字时截断为 200 字 + "..."', () => {
    const longA = 'A'.repeat(150)
    const longB = 'B'.repeat(150)

    const merged = mergeDuplicateEvidence([
      { source_id: 'task:7', type: 'fact', content: longA },
      { source_id: 'task:7', type: 'fact', content: longB },
    ])

    expect(merged).toHaveLength(1)
    const content = merged[0]?.content ?? ''
    // 按 code point 数，和报告页 / schema 的口径一致
    expect([...content]).toHaveLength(203)
    expect(content.endsWith('...')).toBe(true)
    expect(content.startsWith('A'.repeat(150))).toBe(true)
  })

  it('不合并不同 type 的同 source_id，也不合并同 type 的不同 source_id', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:1', type: 'fact', content: '事实' },
      { source_id: 'task:1', type: 'inference', content: '推断' },
      { source_id: 'task:2', type: 'fact', content: '另一个任务' },
    ])

    expect(merged).toHaveLength(3)
  })

  it('完全重复的 content 只保留一份', () => {
    const merged = mergeDuplicateEvidence([
      { source_id: 'task:3', type: 'fact', content: '同一句话' },
      { source_id: 'task:3', type: 'fact', content: '同一句话' },
    ])

    expect(merged).toHaveLength(1)
    expect(merged[0]?.content).toBe('同一句话。')
  })
})

/* ---------- 闸门 3：验收场景 3 / 5 的服务端硬校验 ---------- */

/* 最小可用的 pack：只有一条进行中的任务和一条最新快照。
   options 控制本周期有没有提交、有没有完成项、最新快照成功还是失败，
   分别对应两个验收场景的触发条件 */
function makePack(
  options: {
    latestStatus?: 'success' | 'failed'
    commitsAddedCount?: number
    hasRecentlyCompleted?: boolean
    completionRate?: number
  } = {},
): EvidencePack {
  const latestStatus = options.latestStatus ?? 'success'
  const commitsAddedCount = options.commitsAddedCount ?? 0
  const hasRecentlyCompleted = options.hasRecentlyCompleted ?? false
  const completionRate = options.completionRate ?? 0

  const latest: SnapshotEvidence = {
    source_id: 'snapshot:2',
    status: latestStatus,
    captured_at: '2026-12-14 10:00:00',
    branch: 'main',
    head: null,
    commits: [],
    changed_files_count: 0,
    changed_lines: null,
    untracked_count: 0,
    error_message: latestStatus === 'failed' ? '仓库不可读' : null,
  }

  return {
    meta: {
      pack_version: '1.0',
      generated_at: '2026-12-14 10:00:00',
      data_scope: ['plan', 'git_meta'],
      review_window: {
        start_time: '2026-12-13 10:00:00',
        end_time: '2026-12-14 10:00:00',
        duration_text: '过去 1 天内',
        trigger_type: 'manual',
      },
    },
    project_info: {
      project_id: 1,
      name: '测试项目',
      branch: 'main',
      timezone: 'Asia/Shanghai',
      local_now: '2026-12-14 10:00',
    },
    plan_snapshot: {
      stats: {
        total_tasks: 1,
        completed_tasks: 0,
        overdue_tasks: 0,
        in_progress_tasks: 1,
        not_started_tasks: 0,
      },
      completion_rate: { current: completionRate, previous: 0 },
      recently_completed: hasRecentlyCompleted
        ? [{ source_id: 'task:2', title: '已完成任务', completed_at: '2026-12-14 09:30:00' }]
        : [],
      recently_completed_milestones: [],
      milestones: [],
      tasks: [
        {
          source_id: 'task:1',
          milestone_id: null,
          title: 'Prompt 设计',
          status: 'in_progress',
          weight: 1,
          due_date: null,
          days_left: null,
          done_criteria: null,
          assignee: null,
          updated_at: '2026-12-14 09:00:00',
        },
      ],
    },
    git_evidence: {
      latest_snapshot: latest,
      last_success_snapshot:
        latestStatus === 'failed'
          ? { ...latest, source_id: 'snapshot:1', status: 'success', error_message: null }
          : null,
      diff:
        commitsAddedCount > 0
          ? {
              status: 'diff',
              from: { source_id: 'snapshot:1', captured_at: '2026-12-13 10:00:00' },
              to: { source_id: 'snapshot:2', captured_at: '2026-12-14 10:00:00' },
              commits_added: [],
              commits_added_count: commitsAddedCount,
              changed_files_added_count: 0,
              changed_files_removed_count: 0,
              branch_changed: false,
              old_branch: 'main',
              new_branch: 'main',
              tasks_added_count: 0,
            }
          : null,
    },
    external_evidence: null,
    system_reminders: [],
    user_corrections: [],
  }
}

function makeEvaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    status: '推进中',
    title: '本周期有开发活动',
    concise_evidence: '任务 #1 仍在进行中。',
    summary: '本周期新增 2 次提交，任务仍在进行中。',
    evidence: [{ type: 'fact', source_id: 'task:1', content: '任务状态为进行中' }],
    risks: [],
    summary_advice: '继续推进。',
    action_items: [],
    confidence: { level: '中', missing_info: [] },
    ...overrides,
  }
}

describe('validateEvaluation 风险 impact', () => {
  it('缺少 impact 时返回中文校验原因，不泄漏 Zod 英文默认文案', () => {
    const raw: unknown = {
      ...makeEvaluation(),
      risks: [
        {
          description: '#1 Prompt 设计',
          severity: 'high',
          target_id: 'task:1',
          trigger: '状态为进行中',
        },
      ],
    }

    const result = validateEvaluation(raw, makePack())

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toContain('impact 必填')
      expect(result.reason).not.toContain('expected string')
    }
  })
})

describe('validateEvaluation 验收场景 3：只有 Git 活动', () => {
  const pack = makePack({ commitsAddedCount: 2 })

  it('有提交但没有完成项、结论未说明「未确认」时判无效', () => {
    const result = validateEvaluation(makeEvaluation(), pack)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('尚未验收')
  })

  it('summary 明确写出「尚未验收」时通过', () => {
    const result = validateEvaluation(
      makeEvaluation({ summary: '本周期新增 2 次提交，任务完成情况尚未验收。' }),
      pack,
    )

    expect(result.ok).toBe(true)
  })

  it('有本周期完成项时不再要求「未确认」字样', () => {
    const result = validateEvaluation(
      makeEvaluation(),
      makePack({ commitsAddedCount: 2, hasRecentlyCompleted: true }),
    )

    expect(result.ok).toBe(true)
  })
})

describe('validateEvaluation 验收场景 5：采集失败', () => {
  const pack = makePack({ latestStatus: 'failed', completionRate: 100 })

  it('采集失败时判「已完成」无效', () => {
    const result = validateEvaluation(makeEvaluation({ status: '已完成' }), pack)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('failed')
  })

  it('采集失败时判「推进中」也无效', () => {
    const result = validateEvaluation(makeEvaluation(), pack)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('推进中')
  })

  it('判「存在风险」并说明采集失败时通过', () => {
    const result = validateEvaluation(
      makeEvaluation({
        status: '存在风险',
        summary: '本周期采集失败，数据存在延迟。',
        confidence: {
          level: '低',
          missing_info: ['本次 Git 采集失败，Git 数据来自上一次成功快照'],
        },
      }),
      pack,
    )

    expect(result.ok).toBe(true)
  })
})
