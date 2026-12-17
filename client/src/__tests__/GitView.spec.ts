import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia } from 'pinia'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mount, flushPromises } from '@vue/test-utils'
import { getDiff, getSnapshots, runReview, type Snapshot } from '@/api/snapshots'
import { getProjectReviews, getReviewBySnapshot, reevaluateProject, type ReviewListItem } from '@/api/reviews'
import { getCommitTrend, type CommitTrend } from '@/api/trends'
import { ApiError } from '@/api/error'
import GitView from '@/views/GitView.vue'

/* 挡掉真实请求：GitView 在 onMounted 里取快照、差异和报告列表，
   点「立即审查」调 runReview。不 mock 的话测试会去打 localhost:3000，
   结果取决于后端有没有起 */
vi.mock('@/api/snapshots', () => ({
  getSnapshots: vi.fn<typeof getSnapshots>(),
  getDiff: vi.fn<typeof getDiff>(),
  runReview: vi.fn<typeof runReview>(),
}))

vi.mock('@/api/reviews', () => ({
  getProjectReviews: vi.fn<typeof getProjectReviews>(),
  getReviewBySnapshot: vi.fn<typeof getReviewBySnapshot>(),
  reevaluateProject: vi.fn<typeof reevaluateProject>(),
}))

vi.mock('@/api/trends', () => ({
  getCommitTrend: vi.fn<typeof getCommitTrend>(),
}))

/* Vant 的两个 Toast 换掉、其余照旧（模板里要用真的 Icon 组件）。
   vi.hoisted：vi.mock 的工厂会被提到文件顶部执行，那时普通的 const
   还没初始化，直接引用会撞上暂时性死区。
   timeline 记调用顺序——「先关 Loading 再弹提示」这件事顺序错了就会
   把刚弹出来的提示一起收掉，只断言两个都被调用是看不出来的 */
const vantMocks = vi.hoisted(() => {
  const timeline: string[] = []
  return {
    timeline,
    showLoadingToast: vi.fn<() => { close: () => void }>(() => ({
      close: vi.fn<() => void>(() => timeline.push('close')),
    })),
    showToast: vi.fn<() => void>(() => {
      timeline.push('toast')
    }),
  }
})

/* 页面从 @/utils/toast 取这两个函数（不是直接取 vant），
   所以这里 mock 本地模块即可；Vant 的 Icon 仍然用真的。
   vitest 的 vi.mock 拦不住 node_modules 依赖，直接 mock 'vant' 是无效的 */
vi.mock('@/utils/toast', () => ({
  showLoadingToast: vantMocks.showLoadingToast,
  showToast: vantMocks.showToast,
}))

const mockGetSnapshots = vi.mocked(getSnapshots)
const mockGetProjectReviews = vi.mocked(getProjectReviews)
const mockGetCommitTrend = vi.mocked(getCommitTrend)
const mockRunReview = vi.mocked(runReview)

const EMPTY_TREND: CommitTrend = { days: 14, dates: [], counts: [] }

/* 默认一条快照、一份报告都没有：够把页面渲染起来，
   需要数据的用例自己传 */
async function mountGit(data: { snapshots?: Snapshot[]; reviews?: ReviewListItem[] } = {}) {
  mockGetSnapshots.mockResolvedValue(data.snapshots ?? [])
  mockGetProjectReviews.mockResolvedValue(data.reviews ?? [])
  mockGetCommitTrend.mockResolvedValue(EMPTY_TREND)

  /* 页面从地址的 /projects/:id 取项目，没有路由时 useRoute 拿不到参数。
     报告详情那条路由是给审查历史里的评估链接解析 href 用的 */
  const blank = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/projects/:id/git', name: 'git', component: blank },
      { path: '/report/:id', name: 'report-detail', component: blank },
    ],
  })
  await router.push('/projects/1/git')
  await router.isReady()

  /* pinia 仍要装：页面用 store 查项目名 */
  const pinia = createPinia()
  const wrapper = mount(GitView, {
    global: { plugins: [router, pinia] },
  })
  await flushPromises()
  return wrapper
}

function reviewButton(wrapper: Awaited<ReturnType<typeof mountGit>>) {
  /* 标题区有两个按钮，「立即审查」是主色那个 */
  return wrapper.get('.page-header-actions .btn--primary')
}

beforeEach(() => {
  vi.clearAllMocks()
  vantMocks.timeline.length = 0
})

describe('立即审查：在途提示', () => {
  it('点击后先弹 Loading，并且不允许点背景', async () => {
    mockRunReview.mockResolvedValue({} as never)
    const wrapper = await mountGit()

    await reviewButton(wrapper).trigger('click')

    expect(vantMocks.showLoadingToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'AI 正在深度评估项目进度，预计耗时 10 秒...',
        duration: 0,
        forbidClick: true,
      }),
    )
  })

  it('请求结束后关掉 Loading', async () => {
    mockRunReview.mockResolvedValue({} as never)
    const wrapper = await mountGit()

    await reviewButton(wrapper).trigger('click')
    await flushPromises()

    expect(vantMocks.timeline).toContain('close')
  })
})

describe('立即审查：409 定时任务在跑', () => {
  it('弹一句「请稍候」，不写进说明区的错误行', async () => {
    mockRunReview.mockRejectedValue(new ApiError('定时审查正在进行中，请稍后再试', undefined, 409))
    const wrapper = await mountGit()

    await reviewButton(wrapper).trigger('click')
    await flushPromises()

    expect(vantMocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '定时审查正在进行中，请稍后再试' }),
    )
    /* 说明区那行红字是给真错误留的，409 不该落到这里 */
    expect(wrapper.find('.note-line--danger').exists()).toBe(false)
  })

  it('先关 Loading 再弹提示', async () => {
    /* Vant 的 Toast 只有一个实例，顺序反了的话提示会被 close 一起收走，
       界面上什么都看不到 */
    mockRunReview.mockRejectedValue(new ApiError('冲突', undefined, 409))
    const wrapper = await mountGit()

    await reviewButton(wrapper).trigger('click')
    await flushPromises()

    expect(vantMocks.timeline).toEqual(['close', 'toast'])
  })

  it('不重新拉数据：这次什么都没采到', async () => {
    mockRunReview.mockRejectedValue(new ApiError('冲突', undefined, 409))
    const wrapper = await mountGit()
    /* 首次加载已经调过两次（最新一条 + 列表），这里只关心之后有没有再加 */
    const before = mockGetSnapshots.mock.calls.length

    await reviewButton(wrapper).trigger('click')
    await flushPromises()

    expect(mockGetSnapshots.mock.calls.length).toBe(before)
  })
})

describe('立即审查：真错误', () => {
  it('500 仍然写进说明区的错误行，并且关掉 Loading', async () => {
    mockRunReview.mockRejectedValue(new ApiError('审查失败', undefined, 500))
    const wrapper = await mountGit()

    await reviewButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('.note-line--danger').text()).toBe('审查失败')
    expect(vantMocks.showToast).not.toHaveBeenCalled()
    expect(vantMocks.timeline).toContain('close')
  })
})

/* 审查历史卡片的一行 = 一条快照，「触发」「评估」取这条快照上最新的一份报告 */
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

const FEEDBACK_REVIEW: ReviewListItem = {
  id: 7,
  project_id: 1,
  snapshot_id: 21,
  parent_review_id: 6,
  trigger_type: 'feedback',
  ai_status: '存在风险',
  snapshot_status: 'success',
  branch: 'main',
  created_at: '2026-11-11 03:09:25',
}

describe('审查历史：触发与评估', () => {
  it('触发映射成中文，评估按结论着色并链到报告页', async () => {
    const wrapper = await mountGit({
      snapshots: [SNAPSHOT],
      reviews: [FEEDBACK_REVIEW],
    })

    const row = wrapper.get('.history-table-row')
    expect(row.text()).toContain('重评')
    expect(row.text()).toContain('存在风险')

    const link = row.get('.history-verdict')
    expect(link.classes()).toContain('history-verdict--danger')
    expect(link.attributes('href')).toBe('/report/21?review=7')
  })

  it('没有报告的老快照，触发与评估都显示破折号且不可点', async () => {
    const wrapper = await mountGit({ snapshots: [SNAPSHOT] })

    const row = wrapper.get('.history-table-row')
    expect(row.find('.history-verdict').exists()).toBe(false)
    expect(row.findAll('.history-empty').map((cell) => cell.text())).toEqual(['—', '—'])
  })
})
