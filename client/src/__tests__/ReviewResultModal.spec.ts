import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { defineComponent, type Component } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import type { Review } from '@/api/reviews'
import type { Snapshot } from '@/api/snapshots'

enableAutoUnmount(afterEach)

/* 整套测试串行跑在同一个 worker 里，组件模块可能已经被别的用例加载过，
   并绑定了那边的 mock。这里重置模块后重新挂一份本文件专用的 mock，
   再动态加载组件，避免被别的测试文件的 mock 状态影响 */
type ReviewApi = typeof import('@/api/reviews')

let ReviewResultModal: Component
let mockGetReviewBySnapshot: ReturnType<typeof vi.fn>
let mockReevaluateProject: ReturnType<typeof vi.fn>

beforeAll(async () => {
  vi.resetModules()
  vi.doMock('@/api/reviews', () => ({
    getReviewBySnapshot: vi.fn<ReviewApi['getReviewBySnapshot']>(),
    reevaluateProject: vi.fn<ReviewApi['reevaluateProject']>(),
  }))
  const api = await import('@/api/reviews')
  mockGetReviewBySnapshot = api.getReviewBySnapshot as unknown as ReturnType<typeof vi.fn>
  mockReevaluateProject = api.reevaluateProject as unknown as ReturnType<typeof vi.fn>
  ReviewResultModal = (await import('@/components/review/ReviewResultModal.vue')).default
})

const SNAPSHOT: Snapshot = {
  id: 21,
  project_id: 1,
  status: 'success',
  branch: 'main',
  head: 'abcdef1234567890abcdef1234567890abcdef12',
  recent_commits: [],
  changed_files: [],
  changed_files_stats: [],
  untracked_count: 0,
  error_message: null,
  external_data: null,
  created_at: '2026-11-11 03:00:00',
}

const FAILED_SNAPSHOT: Snapshot = {
  ...SNAPSHOT,
  id: 22,
  status: 'failed',
  branch: null,
  head: null,
  recent_commits: null,
  changed_files: null,
  changed_files_stats: null,
  untracked_count: null,
  error_message: '仓库路径不存在',
  created_at: '2026-11-11 04:00:00',
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    id: 7,
    project_id: 1,
    project_name: 'Demo',
    project_timezone: 'Asia/Shanghai',
    snapshot_id: 21,
    trigger_type: 'manual',
    latest_leaf_review_id: 7,
    latest_leaf_snapshot_id: 21,
    plan_snapshot: null,
    ai_status: '存在风险',
    title: '进度落后于计划',
    summary: '当前有两个任务逾期。',
    concise_evidence: null,
    evidence: null,
    risks: [{ description: '风险', severity: 'high', trigger: '逾期' }],
    summary_advice: '优先处理逾期任务',
    action_items: [{ action: '补充完成标准', target: '任务', target_id: 'task:1' }],
    confidence: null,
    model_id: null,
    rule_version: null,
    data_scope: null,
    error_message: null,
    created_at: '2026-11-11 03:09:25',
    ...overrides,
  }
}

function makeRouter() {
  const blank = defineComponent({ render: () => null })
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/overview', name: 'overview', component: blank },
      { path: '/report/:id', name: 'report-detail', component: blank },
    ],
  })
}

async function mountModal(props: {
  snapshot?: Snapshot
  beforeLeave?: () => Promise<void> | void
}) {
  const router = makeRouter()
  await router.push('/overview')
  await router.isReady()
  const wrapper = mount(ReviewResultModal, {
    props: {
      show: true,
      projectId: 1,
      timezone: 'Asia/Shanghai',
      snapshot: props.snapshot ?? SNAPSHOT,
      beforeLeave: props.beforeLeave,
    },
    global: { plugins: [router] },
  })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetReviewBySnapshot.mockReset()
  mockReevaluateProject.mockReset()
})

describe('ReviewResultModal', () => {
  it('正常评估只展示核心结论，标题按项目时区显示时间', async () => {
    mockGetReviewBySnapshot.mockResolvedValue(makeReview())
    const { wrapper } = await mountModal({})

    const text = wrapper.text()
    expect(text).toContain('存在风险')
    expect(text).toContain('进度落后于计划')
    expect(text).toContain('优先处理逾期任务')
    expect(text).toContain('11:09')
    /* 风险列表、行动项详情、证据留在完整报告页，不在弹窗展开 */
    expect(text).not.toContain('补充完成标准')
    expect(text).not.toContain('task:1')
    expect(wrapper.find('.result-status--danger').exists()).toBe(true)
  })

  it('没有标题时用摘要截断替代', async () => {
    const longSummary = '这是一段很长的摘要内容'.repeat(10)
    mockGetReviewBySnapshot.mockResolvedValue(
      makeReview({
        title: null,
        summary: longSummary,
        summary_advice: null,
      }),
    )
    const { wrapper } = await mountModal({})

    const title = wrapper.get('.result-title').text()
    expect(title.length).toBeLessThanOrEqual(61)
    expect(title.endsWith('…')).toBe(true)
    expect(wrapper.find('.result-advice').exists()).toBe(false)
  })

  it('查看完整报告前刷新父页数据并跳到对应报告', async () => {
    mockGetReviewBySnapshot.mockResolvedValue(makeReview())
    const beforeLeave = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const { wrapper, router } = await mountModal({ beforeLeave })

    const button = wrapper.findAll('button').find((item) => item.text() === '查看完整报告')
    if (!button) throw new Error('缺少查看完整报告按钮')
    await button.trigger('click')
    await flushPromises()

    expect(beforeLeave).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/report/21')
    expect(router.currentRoute.value.query.review).toBe('7')
  })

  it('采集失败展示失败原因，不提供重新评估', async () => {
    const { wrapper } = await mountModal({ snapshot: FAILED_SNAPSHOT })

    expect(mockGetReviewBySnapshot).not.toHaveBeenCalled()
    const text = wrapper.text()
    expect(text).toContain('采集失败')
    expect(text).toContain('仓库路径不存在')
    expect(text).not.toContain('重新评估')
    expect(text).toContain('关闭')
  })

  it('评估不可用时展示原因，重新评估后更新结果', async () => {
    mockGetReviewBySnapshot
      .mockResolvedValueOnce(
        makeReview({
          ai_status: '评估不可用',
          title: null,
          summary: null,
          summary_advice: null,
          error_message: '模型输出校验失败',
        }),
      )
      .mockResolvedValueOnce(makeReview({ id: 9, ai_status: '推进中', title: '进展顺利' }))
    mockReevaluateProject.mockResolvedValue({
      review_id: 9,
      snapshot_id: 21,
      ai_status: '推进中',
      error_message: null,
    })

    const { wrapper } = await mountModal({})
    expect(wrapper.text()).toContain('模型输出校验失败')
    expect(wrapper.text()).toContain('重新评估')

    const button = wrapper.findAll('button').find((item) => item.text() === '重新评估')
    if (!button) throw new Error('缺少重新评估按钮')
    await button.trigger('click')
    await flushPromises()

    expect(mockReevaluateProject).toHaveBeenCalledWith(1)
    expect(wrapper.text()).toContain('推进中')
    expect(wrapper.text()).toContain('进展顺利')
    expect(wrapper.text()).toContain('查看完整报告')
  })

  it('关闭前刷新父页数据并通知父级收起', async () => {
    mockGetReviewBySnapshot.mockResolvedValue(makeReview())
    const beforeLeave = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const { wrapper } = await mountModal({ beforeLeave })

    const button = wrapper.findAll('button').find((item) => item.text() === '关闭')
    if (!button) throw new Error('缺少关闭按钮')
    await button.trigger('click')
    await flushPromises()

    expect(beforeLeave).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('update:show')).toEqual([[false]])
  })
})
