import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Router } from 'vue-router'
import { ApiError } from '@/api/error'
import { getHeatmap } from '@/api/heatmap'
import type { Heatmap } from '@/api/heatmap'
import { getMilestones } from '@/api/milestones'
import { getProjects, getProjectsOverview } from '@/api/projects'
import type { OverviewItem, RecentReview } from '@/api/projects'
import { getReminders } from '@/api/reminders'
import { getSnapshots, runReview } from '@/api/snapshots'
import { getReviewBySnapshot, reevaluateProject } from '@/api/reviews'
import { getTasks } from '@/api/tasks'
import OverviewView from '@/views/OverviewView.vue'

/* 挡掉真实请求：OverviewView 在 onMounted 里调 getProjectsOverview，
   不 mock 的话测试会去打 localhost:3000，结果取决于后端有没有起 */
/* getProjects 是同一个模块里给侧栏 / store 用的，页面本身不调，
   但 store 模块会 import 它，一起给个空实现免得拿到 undefined */
vi.mock('@/api/projects', () => ({
  getProjectsOverview: vi.fn<typeof getProjectsOverview>(),
  getProjects: vi.fn<typeof getProjects>().mockResolvedValue([]),
  checkRemoteRepo: vi.fn<(...args: unknown[]) => unknown>(),
}))

/* 热力图同理：onMounted 里会调一次 getHeatmap */
vi.mock('@/api/heatmap', () => ({ getHeatmap: vi.fn<typeof getHeatmap>() }))

/* 快照（含手动审查）、提醒、里程碑、任务：挂载和「刷新数据」都会取。
   留真实请求的话，刷新完成的时刻取决于本机后端在不在跑——手动审查那几条用例
   断言不到弹提示，还会把没跑完的请求漏到下一条用例里。统一给空结果，
   要具体数据的用例自己覆盖返回值 */
vi.mock('@/api/snapshots', () => ({
  getSnapshots: vi.fn<typeof getSnapshots>().mockResolvedValue([]),
  runReview: vi.fn<typeof runReview>(),
}))

vi.mock('@/api/reminders', () => ({
  getReminders: vi.fn<typeof getReminders>().mockResolvedValue({
    reminders: [],
    counts: { pending: 0, resolved: 0, all: 0 },
  }),
}))

vi.mock('@/api/milestones', () => ({
  getMilestones: vi.fn<typeof getMilestones>().mockResolvedValue([]),
}))

vi.mock('@/api/tasks', () => ({
  getTasks: vi.fn<typeof getTasks>().mockResolvedValue([]),
}))

/* 手动审查结果弹窗会按快照取最新评估；这里统一给空结果，
   需要具体结论的用例自己覆盖 */
vi.mock('@/api/reviews', () => ({
  getReviewBySnapshot: vi.fn<typeof getReviewBySnapshot>().mockResolvedValue(null),
  reevaluateProject: vi.fn<typeof reevaluateProject>(),
}))

/* Vant 的两个 Toast 换掉。vi.hoisted：vi.mock 的工厂会被提到文件顶部执行，
   那时普通的 const 还没初始化，直接引用会撞上暂时性死区。
   timeline 记调用顺序——「先关 Loading 再弹提示」顺序反了会把提示一起收掉 */
const toastMocks = vi.hoisted(() => {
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

/* 页面从 @/utils/toast 取这两个函数（不是直接取 vant），mock 本地模块即可 */
vi.mock('@/utils/toast', () => ({
  showLoadingToast: toastMocks.showLoadingToast,
  showToast: toastMocks.showToast,
}))

const mockGetProjects = vi.mocked(getProjectsOverview)
const mockGetHeatmap = vi.mocked(getHeatmap)
const mockRunReview = vi.mocked(runReview)
const mockGetReviewBySnapshot = vi.mocked(getReviewBySnapshot)

/* 路由匹配到就要渲染，给个什么都不画的空组件占位。
   用 render 而不是 template 字符串：测试里跑的是不含模板编译器的
   runtime-only 构建，写 template 会直接报「运行时编译不可用」 */
const blank = defineComponent({ render: () => null })

/* 测试用 router 只登记组件真正会跳的那几条，不 import 真实路由表——
   那张表里 9 个页面全是懒加载，拉进来只是让测试多解析一堆用不上的组件。
   history 用 memory 不用 web：web 版会去动 jsdom 的 location，
   用例之间互相污染 */
function createTestRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/overview', name: 'overview', component: blank },
      { path: '/add-project', name: 'add-project', component: blank },
      { path: '/projects/:id/plan', name: 'plan', component: blank },
      { path: '/projects/:id/report', name: 'report', component: blank },
      /* 审查记录卡片的「报告」按钮跳这里，地址里是快照 id */
      { path: '/report/:id', name: 'report-detail', component: blank },
    ],
  })
}

/* 挂载 OverviewView 的唯一入口：所有 mount 都走这里，
   免得哪个用例漏掉 global.plugins —— 漏了的话组件里的 useRouter()
   拿到 undefined，一点按钮就抛 Cannot read properties of undefined */
async function mountOverview(): Promise<{ wrapper: VueWrapper; router: Router }> {
  /* 每个用例一套全新的 router。共用一份的话，上一条用例跳过的路径会留在
     currentRoute 里，下一条断言 path 就读到别人的结果 */
  const router = createTestRouter()
  /* 先落到首页再挂载，否则 currentRoute 还停在 START_LOCATION，
     断言「跳转后」时区分不出是真跳了还是压根没动 */
  await router.push('/overview')

  /* 页面从 project store 取当前项目；每次挂载一份新的 pinia，
     避免用例之间共享 currentProjectId。先建变量再挂载：
     Pinia 4.1 对 inline createPinia() 的激活顺序更敏感 */
  const pinia = createPinia()
  const wrapper = mount(OverviewView, {
    global: { plugins: [router, pinia] },
  })
  return { wrapper, router }
}

/* 数据已经回来的常见形态。需要检查路由的用例直接用 mountOverview。
   recentReviews 缺省空数组：审查记录卡片默认是「还没有审查记录」，
   要测那一列的用例自己传 */
async function mountLoaded(
  projects: OverviewItem[],
  recentReviews: RecentReview[] = [],
): Promise<{ wrapper: VueWrapper; router: Router }> {
  mockGetProjects.mockResolvedValue({ projects, recent_reviews: recentReviews })
  const { wrapper, router } = await mountOverview()
  await flushPromises()
  return { wrapper, router }
}

/* 审查记录卡片的一行，默认是一份采集成功、结论「推进中」的手动报告 */
function makeReview(overrides: Partial<RecentReview> = {}): RecentReview {
  return {
    review_id: 7,
    project_id: 1,
    project_name: 'Atlas 工作台',
    snapshot_id: 21,
    trigger_type: 'manual',
    ai_status: '推进中',
    snapshot_status: 'success',
    error_message: null,
    created_at: '2026-10-16 08:13:50',
    ...overrides,
  }
}

/* 40 位完整 sha：库里存的就是这个长度（见 api/projects.ts 的 latest_head），
   前 7 位是界面要显示的那一截 */
const FULL_SHA = 'aa89ef10123456789abcdef0123456789abcdef0'

/* 默认给一个「什么都有」的行：三列都有真实值，项目名下方是「分支 · 短 sha」。
   要看空值形态的用例自己把对应字段覆盖成 null。
   review_count 默认给 2（已经审过不止一次）：这样默认的行不触发副标题末尾
   那句「首次审查，暂无趋势」，不至于让每个用例都带上它——要那句的用例
   自己传 0 / 1 */
function makeProject(overrides: Partial<OverviewItem> = {}): OverviewItem {
  return {
    id: 1,
    name: 'Atlas 工作台',
    repo_path: 'C:/repo/atlas',
    branch: 'main',
    timezone: 'Asia/Shanghai',
    enabled: 1,
    completion_rate: 29,
    next_milestone: 'M1 可观测',
    /* 日期不含时刻，和库里存的 due_date 形式一致（见 api/projects.ts） */
    next_milestone_due_date: '2026-10-25',
    /* UTC，和库里存的形式一致（见 api/projects.ts 的 OverviewItem） */
    last_review_at: '2026-10-16 08:13:50',
    latest_head: FULL_SHA,
    review_count: 2,
    /* 默认没有定时记录：副标题走「暂无定时审查记录」那一支。
       要测时间格式的用例自己塞 last_scheduled_at */
    last_scheduled_at: null,
    /* 判断列默认落在「正常」：启用、最新快照成功、最新结论推进中 */
    latest_snapshot_status: 'success',
    latest_ai_status: '推进中',
    pending_reminder_count: 0,
    ...overrides,
  }
}

/* 热力图的默认返回：不跨月的一组 14 天，加上覆盖四档的分档值。
   要测加载 / 失败 / 空态的用例自己覆盖 mockGetHeatmap */
const HEATMAP_DAYS = [
  '2026-10-15',
  '2026-10-16',
  '2026-10-17',
  '2026-10-18',
  '2026-10-19',
  '2026-10-20',
  '2026-10-21',
  '2026-10-22',
  '2026-10-23',
  '2026-10-24',
  '2026-10-25',
  '2026-10-26',
  '2026-10-27',
  '2026-10-28',
]
const HEATMAP_ACTIVITIES = [0, 1, 3, 0, 5, 7, 2, 1, 3, 0, 2, 6, 4, 3]

function makeHeatmap(overrides: Partial<Heatmap> = {}): Heatmap {
  return {
    days: [...HEATMAP_DAYS],
    projects: [
      {
        project_id: 1,
        project_name: 'Atlas 工作台',
        activities: [...HEATMAP_ACTIVITIES],
      },
    ],
    ...overrides,
  }
}

/* noUncheckedIndexedAccess 打开时，children[i] 的类型是 Element | undefined，
   取不到就直接炸，免得断言在 undefined 上静默通过 */
function childAt(children: HTMLCollection, index: number): Element {
  const el = children[index]
  if (!el) throw new Error(`第 ${index} 个子元素不存在`)
  return el
}

beforeEach(() => {
  vi.clearAllMocks()
  toastMocks.timeline.length = 0
  mockGetProjects.mockReset()
  /* 先 reset 再给默认值：用例里覆盖过之后不会漏到下一条 */
  mockGetHeatmap.mockReset()
  mockGetHeatmap.mockResolvedValue(makeHeatmap())
  mockRunReview.mockReset()
  mockGetReviewBySnapshot.mockReset()
  mockGetReviewBySnapshot.mockResolvedValue(null)
})

describe('标题区按钮', () => {
  it('点「添加项目」跳到 /add-project', async () => {
    const { wrapper, router } = await mountLoaded([])

    /* 先确认抓到的是那个按钮，否则下面即使跳转了也可能是别的元素触发的 */
    const button = wrapper.get('.page-header-actions .btn--ghost')
    expect(button.text()).toBe('添加项目')
    expect(router.currentRoute.value.path).toBe('/overview')

    await button.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/add-project')
  })
})

describe('手动审查', () => {
  it('调 runReview、重取总览，并提示「审查完成」', async () => {
    mockRunReview.mockResolvedValue({ status: 'success' } as never)
    const { wrapper } = await mountLoaded([makeProject()])
    expect(mockGetProjects).toHaveBeenCalledTimes(1)

    await wrapper.get('.page-header-actions .btn--primary').trigger('click')
    await flushPromises()

    expect(mockRunReview).toHaveBeenCalledWith(1)
    /* 快照、提醒、完成率都会变，整页重取——不只刷新项目表格 */
    expect(mockGetProjects).toHaveBeenCalledTimes(2)
    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '审查完成' }),
    )
  })

  it('采集失败也会重取（失败的那条要出现在审查记录里），提示里区分出来', async () => {
    /* 后端对采集失败照样回 201，只有 status 说了算（见 api/snapshots.ts） */
    mockRunReview.mockResolvedValue({ status: 'failed' } as never)
    const { wrapper } = await mountLoaded([makeProject()])

    await wrapper.get('.page-header-actions .btn--primary').trigger('click')
    await flushPromises()

    expect(mockGetProjects).toHaveBeenCalledTimes(2)
    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '审查完成，但仓库采集失败' }),
    )
  })

  it('409 时提示定时审查在跑，且不重取数据', async () => {
    mockRunReview.mockRejectedValue(new ApiError('定时审查正在进行中', undefined, 409))
    const { wrapper } = await mountLoaded([makeProject()])
    const before = mockGetProjects.mock.calls.length

    await wrapper.get('.page-header-actions .btn--primary').trigger('click')
    await flushPromises()

    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '定时审查正在后台进行，请稍候刷新查看' }),
    )
    expect(mockGetProjects.mock.calls.length).toBe(before)
  })

  it('在途时禁用按钮并显示「审查中...」，并且先关 Loading 再弹提示', async () => {
    /* 永不 settle：请求停在半路，按钮留在在途态 */
    mockRunReview.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountLoaded([makeProject()])

    const button = wrapper.get('.page-header-actions .btn--primary')
    await button.trigger('click')

    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).toBe('审查中...')
    /* 连点不会叠出第二条快照 */
    await button.trigger('click')
    expect(mockRunReview).toHaveBeenCalledTimes(1)
  })

  it('先关 Loading 再弹提示', async () => {
    mockRunReview.mockResolvedValue({ status: 'success' } as never)
    const { wrapper } = await mountLoaded([makeProject()])

    await wrapper.get('.page-header-actions .btn--primary').trigger('click')
    await flushPromises()

    /* 顺序反了的话，Vant 的单实例 Toast 会把刚弹出来的提示一起收掉 */
    expect(toastMocks.timeline).toEqual(['close', 'toast'])
  })
})

describe('卡片标题栏按钮', () => {
  it('「全部记录」跳当前项目的审查历史页', async () => {
    const { wrapper, router } = await mountLoaded([makeProject()])

    const button = wrapper.get('.review-card .card-action')
    expect(button.text()).toBe('全部记录')

    await button.trigger('click')
    await flushPromises()

    /* store 的默认当前项目是 1（见 stores/project.ts），地址里的 id 跟它走 */
    expect(router.currentRoute.value.path).toBe('/projects/1/report')
  })

  it('「查看计划」跳当前项目的计划页', async () => {
    const { wrapper, router } = await mountLoaded([makeProject()])

    const button = wrapper.get('.node-card .card-action')
    expect(button.text()).toBe('查看计划')

    await button.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/projects/1/plan')
  })

  it('热力图表头不再挂「查看审查记录」', async () => {
    const { wrapper } = await mountLoaded([makeProject()])

    expect(wrapper.find('.block--heatmap .card-action').exists()).toBe(false)
  })

  it('「刷新数据」重取总览', async () => {
    const { wrapper } = await mountLoaded([makeProject()])
    expect(mockGetProjects).toHaveBeenCalledTimes(1)

    const button = wrapper.get('.project-card .card-action')
    expect(button.text()).toBe('刷新数据')

    await button.trigger('click')
    await flushPromises()

    expect(mockGetProjects).toHaveBeenCalledTimes(2)
  })
})

describe('审查记录卡片', () => {
  it('渲染全局最近报告：项目名、方式中文、结论 Tag', async () => {
    const { wrapper } = await mountLoaded(
      [makeProject()],
      [
        makeReview({
          review_id: 3,
          snapshot_id: 30,
          project_name: 'Moonlight API',
          trigger_type: 'scheduled',
          ai_status: '存在风险',
        }),
        makeReview({ review_id: 2, snapshot_id: 20, trigger_type: 'feedback', ai_status: '已完成' }),
        makeReview({ review_id: 1, snapshot_id: 10, ai_status: '停滞' }),
      ],
    )

    const rows = wrapper.findAll('.review-table-row')
    expect(rows.length).toBe(3)

    /* 方式列：三个后端枚举都映射成中文，纯文字不加框 */
    expect(rows.map((row) => row.get('.review-mode').text())).toEqual(['定时', '反馈', '手动'])
    expect(wrapper.find('.mode-tag').exists()).toBe(false)

    /* 结论列：中文原值直接显示，只有文字颜色随状态变（没有底色） */
    expect(rows.map((row) => row.get('.verdict').text())).toEqual([
      '存在风险',
      '已完成',
      '停滞',
    ])
    expect(rows[0]?.get('.verdict').classes()).toContain('verdict--warning')
    expect(rows[1]?.get('.verdict').classes()).toContain('verdict--primary')
    expect(rows[2]?.get('.verdict').classes()).toContain('verdict--danger')

    /* 项目名来自接口，不再取当前选中项目 */
    expect(rows[0]?.text()).toContain('Moonlight API')
  })

  it('五档结论各用一套颜色，证据不足 / 评估不可用是灰色', async () => {
    const { wrapper } = await mountLoaded(
      [makeProject()],
      [
        makeReview({ review_id: 5, ai_status: '推进中' }),
        makeReview({ review_id: 4, ai_status: '存在风险' }),
        makeReview({ review_id: 3, ai_status: '停滞' }),
        makeReview({ review_id: 2, ai_status: '已完成' }),
        makeReview({ review_id: 1, ai_status: '证据不足' }),
      ],
    )

    const verdicts = wrapper.findAll('.verdict')
    expect(
      verdicts.map((verdict) => verdict.classes().find((name) => name.startsWith('verdict--'))),
    ).toEqual([
      'verdict--success',
      'verdict--warning',
      'verdict--danger',
      'verdict--primary',
      'verdict--default',
    ])
  })

  it('没有 AI 结论时显示破折号，不渲染 Tag', async () => {
    const { wrapper } = await mountLoaded([makeProject()], [makeReview({ ai_status: null })])

    expect(wrapper.find('.verdict').exists()).toBe(false)
    expect(wrapper.get('.review-verdict').text()).toBe('—')
  })

  it('点「报告」跳这条快照的报告页', async () => {
    const { wrapper, router } = await mountLoaded(
      [makeProject()],
      [makeReview({ snapshot_id: 21 })],
    )

    const button = wrapper.get('.review-table-row .table-action')
    expect(button.text()).toBe('报告')

    await button.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/report/21')
  })

  it('采集失败时操作列是「原因」，点击弹出后端给的原因', async () => {
    const { wrapper, router } = await mountLoaded(
      [makeProject()],
      [
        makeReview({
          snapshot_status: 'failed',
          ai_status: null,
          error_message: '仓库路径不存在',
        }),
      ],
    )

    const button = wrapper.get('.review-table-row .table-action')
    expect(button.text()).toBe('原因')

    await button.trigger('click')
    await flushPromises()

    expect(toastMocks.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: '仓库路径不存在' }),
    )
    /* 失败行没有报告可看，留在总览页 */
    expect(router.currentRoute.value.path).toBe('/overview')
  })
})

describe('标题区副标题', () => {
  it('项目数跟着接口返回的条数走', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1 }),
      makeProject({ id: 2, name: 'Moonlight API' }),
      makeProject({ id: 3, name: 'UI 组件库' }),
    ])

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '3 个项目正在监控。暂无定时审查记录。',
    )
  })

  it('只统计启用中的项目，停用的不算进「正在监控」', async () => {
    /* 表格仍列出全部项目（停用行带标签），但副标题说的是监控范围：
       停用项目不再被定时审查，算进去会把数字说大 */
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1 }),
      makeProject({ id: 2, name: 'Moonlight API' }),
      makeProject({ id: 3, name: '停用的仓库', enabled: 0 }),
    ])

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '2 个项目正在监控。暂无定时审查记录。',
    )
  })

  it('一条数据都没有时显示 0，不是写死的数字', async () => {
    const { wrapper } = await mountLoaded([])

    /* 这条同时锁住插值前面的那个空格：写成 {{ projects.length }}个项目
       会得到「0个项目正在监控」，断言会挂在这里 */
    expect(wrapper.get('.page-subtitle').text()).toBe(
      '0 个项目正在监控。暂无定时审查记录。',
    )
  })

  it('加载中显示「正在加载项目...」，不是「0 个项目」', async () => {
    /* 永不 settle 的 promise：请求停在半路，组件一直留在 loading 态 */
    mockGetProjects.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountOverview()

    expect(wrapper.get('.page-subtitle').text()).toBe('正在加载项目...')
  })

  it('失败时显示「项目列表暂时不可用。」，不透传异常信息', async () => {
    /* 故意给一个和界面内容完全不同的异常信息：断言里看不到它，
       才说明副标题走的是固定文案，而不是把 err.message 显出来
       （表格那边是显的，两边有意不一样） */
    mockGetProjects.mockRejectedValue(new Error('Failed to fetch'))
    const { wrapper } = await mountOverview()
    await flushPromises()

    expect(wrapper.get('.page-subtitle').text()).toBe('项目列表暂时不可用。')
  })

  it('有定时记录时按那个项目自己的时区格式化', async () => {
    /* 同一个 UTC 时刻：UTC 下是 03:04，东八区下是 11:04。
       用项目自己的时区，不是浏览器时区，也不是页面选中项目的时区 */
    const { wrapper } = await mountLoaded([
      makeProject({ timezone: 'UTC', last_scheduled_at: '2026-01-02 03:04:05' }),
      makeProject({
        id: 2,
        name: 'Moonlight API',
        timezone: 'Asia/Shanghai',
        /* 更早，不该被选中 */
        last_scheduled_at: '2026-01-01 03:04:05',
      }),
    ])

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '2 个项目正在监控。最近一次定时审查：1月2日 03:04。',
    )
  })

  it('多条定时记录取最新的一条，并跟着那条记录的时区', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, timezone: 'UTC', last_scheduled_at: '2026-01-02 03:04:05' }),
      makeProject({
        id: 2,
        name: 'Moonlight API',
        timezone: 'Asia/Shanghai',
        last_scheduled_at: '2026-01-02 04:04:05',
      }),
    ])

    /* 01-02 04:04 UTC 比 03:04 晚，东八区显示 12:04 */
    expect(wrapper.get('.page-subtitle').text()).toBe(
      '2 个项目正在监控。最近一次定时审查：1月2日 12:04。',
    )
  })

  it('停用项目的定时记录不参与，等于没有记录', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({
        enabled: 0,
        last_scheduled_at: '2026-01-02 03:04:05',
      }),
    ])

    /* 这个项目停用：副标题只数启用项目，所以是 0 */
    expect(wrapper.get('.page-subtitle').text()).toBe(
      '0 个项目正在监控。暂无定时审查记录。',
    )
  })

  /* 末尾那句「首次审查，暂无趋势」只看 review_count，和项目数、
     最后审查时间都无关。它单独挂在 .page-subtitle-hint 上——
     要跟前面那段灰色文字分成两种颜色，就不能并进同一个文本节点 */
  it('只审过一次时在末尾追加「首次审查，暂无趋势」', async () => {
    const { wrapper } = await mountLoaded([makeProject({ review_count: 1 })])

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '1 个项目正在监控。暂无定时审查记录。 · 首次审查，暂无趋势',
    )
    expect(wrapper.get('.page-subtitle-hint').text()).toBe('· 首次审查，暂无趋势')
  })

  it('一次都没审过（review_count 0）同样算首次审查', async () => {
    const { wrapper } = await mountLoaded([makeProject({ review_count: 0 })])

    expect(wrapper.find('.page-subtitle-hint').exists()).toBe(true)
  })

  it('审过两次就不说这句了', async () => {
    const { wrapper } = await mountLoaded([makeProject({ review_count: 2 })])

    expect(wrapper.find('.page-subtitle-hint').exists()).toBe(false)
    expect(wrapper.get('.page-subtitle').text()).toBe(
      '1 个项目正在监控。暂无定时审查记录。',
    )
  })

  it('判断依据是所有项目里最大的那个数，不是总和', async () => {
    /* 两个项目各审过一次，加起来是 2，但谁也不比谁多出可看的历史，
       仍然是首次审查。求和的话这条会挂 */
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, review_count: 1 }),
      makeProject({ id: 2, name: 'Moonlight API', review_count: 1 }),
    ])

    expect(wrapper.find('.page-subtitle-hint').exists()).toBe(true)
  })

  it('只要有一个项目审过两次，整句就不显示', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, review_count: 1 }),
      makeProject({ id: 2, name: 'Moonlight API', review_count: 2 }),
    ])

    expect(wrapper.find('.page-subtitle-hint').exists()).toBe(false)
  })

  it('一个项目都没有时不显示：0 个项目正在监控 + 首次审查读不通', async () => {
    const { wrapper } = await mountLoaded([])

    expect(wrapper.find('.page-subtitle-hint').exists()).toBe(false)
  })
})

describe('项目卡片：四种状态', () => {
  it('请求未回来时显示「加载中...」，不渲染表格', async () => {
    /* 永不 settle 的 promise：无论等多少轮微任务，loading 都停在 true */
    mockGetProjects.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountOverview()

    expect(wrapper.find('.project-state').text()).toBe('加载中...')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('失败时显示后端返回的中文错误，并且是 .project-state--error', async () => {
    mockGetProjects.mockRejectedValue(new Error('repoPath 已存在'))
    const { wrapper } = await mountOverview()
    await flushPromises()

    const state = wrapper.find('.project-state--error')
    expect(state.exists()).toBe(true)
    expect(state.text()).toBe('repoPath 已存在')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('返回空数组时显示「还没有项目」', async () => {
    const { wrapper } = await mountLoaded([])

    expect(wrapper.find('.project-state').text()).toBe('还没有项目')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('有数据时渲染表格，行数 = 项目数', async () => {
    const { wrapper } = await mountLoaded([
      makeProject(),
      makeProject({ id: 2, name: 'Moonlight API', branch: 'develop', enabled: 0 }),
    ])

    /* 限定在项目卡片里找：审查记录卡片有自己的 .project-state，
       那几个接口在这里没有 mock，会各自落到加载中/失败态，
       不限定的话这条断言查的是别的卡片 */
    expect(wrapper.find('.project-card .project-state').exists()).toBe(false)
    expect(wrapper.findAll('.project-table-row').length).toBe(2)
  })
})

describe('项目卡片：字段映射', () => {
  it('项目名 + 分支分两行，后端字段名直接用', async () => {
    const { wrapper } = await mountLoaded([makeProject({ branch: 'release/1.0' })])

    expect(wrapper.find('.project-name').text()).toBe('Atlas 工作台')
    /* 接口给的是 40 位 sha，这一行只显示前 7 位 */
    expect(wrapper.find('.project-branch').text()).toBe('release/1.0 · aa89ef1')
  })

  it('HEAD 取前 7 位：切多了这一行会宽出一截，切少了认不出是哪个提交', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ branch: 'main', latest_head: 'c0ffee12' + '3'.repeat(32) }),
    ])

    expect(wrapper.find('.project-branch').text()).toBe('main · c0ffee1')
  })

  it('没有快照时只显示分支，不补破折号', async () => {
    /* 分支本身已经把这一格填上了，再挂破折号像是本来该有 HEAD 却没采到
       （同「下一节点」那列） */
    const { wrapper } = await mountLoaded([
      makeProject({ branch: 'release/1.0', latest_head: null }),
    ])
    const branch = wrapper.get('.project-branch')

    expect(branch.text()).toBe('release/1.0')
    /* 那个点连同 sha 整段都没渲染出来，不是渲染了一个空 span */
    expect(branch.element.children.length).toBe(0)
  })

  it('启用、采集成功、结论推进中 → 正常', async () => {
    const { wrapper } = await mountLoaded([makeProject()])
    const judge = wrapper.get('.status')

    expect(judge.text()).toBe('正常')
    expect(judge.classes()).toContain('status--normal')
  })

  it('停用优先于其他状态，显示「已停用」', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({
        id: 1,
        enabled: 1,
        latest_ai_status: '推进中',
      }),
      makeProject({
        id: 2,
        name: '停用的仓库',
        enabled: 0,
        /* 即使最新一条是失败快照，停用也先报停用：
           项目不在监控里，后面几档都不谈 */
        latest_snapshot_status: 'failed',
      }),
    ])
    const judges = wrapper.findAll('.status')

    expect(judges[0]?.text()).toBe('正常')
    expect(judges[1]?.text()).toBe('已停用')
    expect(judges[1]?.classes()).toContain('status--disabled')
  })

  it('enabled 只认 1，其它值（含 2）都算停用', async () => {
    const { wrapper } = await mountLoaded([makeProject({ enabled: 2 })])

    expect(wrapper.find('.status').text()).toBe('已停用')
  })

  it('最新快照失败 → 采集失败，优先于 AI 结论', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({
        latest_snapshot_status: 'failed',
        /* 失败的那轮没有新结论，这里故意留着一个旧结论：
           判断列仍然只报采集失败 */
        latest_ai_status: '存在风险',
      }),
    ])
    const judge = wrapper.get('.status')

    expect(judge.text()).toBe('采集失败')
    expect(judge.classes()).toContain('status--collect-failed')
  })

  it('采集成功但 AI 评估不可用 → AI 不可用', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ latest_snapshot_status: 'success', latest_ai_status: '评估不可用' }),
    ])
    const judge = wrapper.get('.status')

    expect(judge.text()).toBe('AI 不可用')
    expect(judge.classes()).toContain('status--ai-unavailable')
  })

  it('结论「存在风险 / 停滞」→ 有风险', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, latest_ai_status: '存在风险' }),
      makeProject({ id: 2, name: 'Moonlight API', latest_ai_status: '停滞' }),
    ])
    const judges = wrapper.findAll('.status')

    expect(judges[0]?.text()).toBe('有风险')
    expect(judges[1]?.text()).toBe('有风险')
    expect(judges[0]?.classes()).toContain('status--risk')
  })

  it('没有快照 / 没有报告的新项目算「正常」，不是「采集失败」', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ latest_snapshot_status: null, latest_ai_status: null }),
    ])

    expect(wrapper.get('.status').text()).toBe('正常')
  })

  it('待处理提醒数挂在「判断」列下方，不新增列', async () => {
    const { wrapper } = await mountLoaded([makeProject({ pending_reminder_count: 3 })])

    /* 五列不变：提醒数在第二格（判断列）里 */
    expect(wrapper.findAll('.project-table-row > div').length).toBe(5)
    expect(wrapper.get('.project-reminder-count').text()).toBe('3 条待处理')
  })

  it('没有待处理提醒时不渲染那行小字', async () => {
    const { wrapper } = await mountLoaded([makeProject({ pending_reminder_count: 0 })])

    expect(wrapper.find('.project-reminder-count').exists()).toBe(false)
  })

  it('停用的项目挂「已停用」标签并整行降灰，启用的不挂', async () => {
    /* 只靠「判断」列那两个灰字不够：扫一眼表格时分不出是停用还是
       这一列本来就用次色，所以名字后面还要有一个标签 */
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, enabled: 1 }),
      makeProject({ id: 2, name: '停用的仓库', enabled: 0 }),
    ])
    const rows = wrapper.findAll('.project-table-row')

    expect(rows[0]?.classes()).not.toContain('project-table-row--disabled')
    expect(rows[0]?.find('.project-off-tag').exists()).toBe(false)

    expect(rows[1]?.classes()).toContain('project-table-row--disabled')
    expect(rows[1]?.find('.project-off-tag').text()).toBe('已停用')
  })

  it('每行固定五格：后三列有没有值都只占一格', async () => {
    /* 空值形态也要占一格，不能因为没值就少一个 div——
       移动端的精简列按 nth-child 定位（见 OverviewView 末尾那一档） */
    const { wrapper } = await mountLoaded([
      makeProject({ completion_rate: 0, next_milestone: null, last_review_at: null }),
    ])
    const cells = wrapper.findAll('.project-table-row > div')

    expect(cells.length).toBe(5)
    expect(cells[2]?.text()).toBe('0%')
    expect(cells[3]?.text()).toBe('—')
    expect(cells[4]?.text()).toBe('—')
  })

  it('行 key 用 id 不用 name：同名项目不会互相顶掉', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 7, name: '同名项目' }),
      makeProject({ id: 8, name: '同名项目' }),
    ])

    expect(wrapper.findAll('.project-table-row').length).toBe(2)
  })
})

describe('项目卡片：计划完成 / 下一节点 / 最后审查三列', () => {
  /* 后三格的取值都来自 GET /api/projects/overview，页面不自己算 */
  function cells(wrapper: VueWrapper): DOMWrapper<Element>[] {
    return wrapper.findAll('.project-table-row > div')
  }

  it('计划完成列是完成率加百分号，下一节点列是「里程碑 · 日期」', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({
        completion_rate: 29,
        next_milestone: 'M1 可观测',
        next_milestone_due_date: '2026-10-25',
      }),
    ])

    expect(cells(wrapper)[2]?.text()).toBe('29%')
    /* 中间那个点和日期属于同一个 <span>。断言里带上空格，
       模板里那两个节点被拆开、多渲染一个空白时这条会挂 */
    expect(cells(wrapper)[3]?.text()).toBe('M1 可观测 · 10月25日')
  })

  it('下一节点列：日期是「10月25日」这种文案，不是接口原值', async () => {
    /* 接口给的是 'YYYY-MM-DD'。原值直接摆出来的话这一列会显示
       "2026-10-25"，和旁边「最后审查」列的口径对不上 */
    const { wrapper } = await mountLoaded([makeProject({ next_milestone_due_date: '2026-03-05' })])

    expect(cells(wrapper)[3]?.text()).toBe('M1 可观测 · 3月5日')
  })

  it('里程碑没填日期时只显示标题，不补破折号', async () => {
    /* 有里程碑但没日期是正常的（due_date 是选填列）。
       这一格已经被标题填上了，再挂破折号像是本来该有日期却没填 */
    const { wrapper } = await mountLoaded([
      makeProject({ next_milestone: 'M1 可观测', next_milestone_due_date: null }),
    ])

    expect(cells(wrapper)[3]?.text()).toBe('M1 可观测')
    expect(cells(wrapper)[3]?.find('.milestone-date').exists()).toBe(false)
  })

  it('日期挂在 .milestone-date 上（次色），没日期时那一格不挂占位类', async () => {
    const { wrapper } = await mountLoaded([makeProject()])

    /* 取到的是 span 里的内容，text() 会去掉首尾空白（那个空格是跟标题
       之间的分隔，在 span 里面）。整格的文案由上面那条断言锁住 */
    const date = cells(wrapper)[3]?.get('.milestone-date')
    expect(date?.text()).toBe('· 10月25日')
    expect(date?.classes()).toContain('milestone-date')
    /* 有里程碑就说明这一格有值，日期缺了也不该整格变灰 */
    expect(cells(wrapper)[3]?.classes()).not.toContain('project-placeholder')
  })

  it('完成率 0 也显示「0%」，不是破折号', async () => {
    /* 0 是个真实的数（这个项目还没完成任务），不是「没有值」 */
    const { wrapper } = await mountLoaded([makeProject({ completion_rate: 0 })])

    expect(cells(wrapper)[2]?.text()).toBe('0%')
  })

  it('计划完成列只显示完成率数字，不带进度条', async () => {
    /* 五列表格里放不下 60px 轨道，这一列只有数字。
       数字直接取自后端，前端不做二次计算 */
    const { wrapper } = await mountLoaded([makeProject({ completion_rate: 29 })])

    const cell = cells(wrapper)[2]
    expect(cell?.get('.progress-text').text()).toBe('29%')
    expect(cell?.find('.progress-track').exists()).toBe(false)
    expect(cell?.find('.progress-bar').exists()).toBe(false)
  })

  it('完成率 100 原样显示「100%」', async () => {
    const { wrapper } = await mountLoaded([makeProject({ completion_rate: 100 })])

    expect(cells(wrapper)[2]?.text()).toBe('100%')
  })

  it('计划完成列始终只占一格：百分比是这一格的子孙', async () => {
    /* 移动端的 nth-child 定位靠列数稳定在 5；
       百分比数字套在格子里，不是行的直接子元素 */
    const { wrapper } = await mountLoaded([makeProject()])
    const cell = cells(wrapper)[2]

    expect(cells(wrapper).length).toBe(5)
    expect(cell?.find('.progress-text').text()).toBe('29%')
  })

  it('没有未完成里程碑时下一节点是破折号，并换成次色', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ next_milestone: null, next_milestone_due_date: null }),
    ])

    expect(cells(wrapper)[3]?.text()).toBe('—')
    expect(cells(wrapper)[3]?.classes()).toContain('project-placeholder')
  })

  it('有值时那两格不挂占位类（颜色用行的主色）', async () => {
    const { wrapper } = await mountLoaded([makeProject()])

    expect(cells(wrapper)[3]?.classes()).not.toContain('project-placeholder')
    expect(cells(wrapper)[4]?.classes()).not.toContain('project-placeholder')
  })

  it('最后审查列把 UTC 时间按项目时区换算', async () => {
    /* 2026-01-02 03:04:05 UTC 在 Asia/Shanghai 是 11:04。
       刻意挑一个早已过去的日期：它不落在「今天」那一支上，
       断言就不用管测试跑在哪一天 */
    const { wrapper } = await mountLoaded([makeProject({ last_review_at: '2026-01-02 03:04:05' })])

    expect(cells(wrapper)[4]?.text()).toBe('1月2日 11:04')
  })

  it('最后审查用的是这一行自己的 timezone，不是页面那个项目的', async () => {
    /* 同一个时刻，时区换成 UTC 就该显示 03:04。
       若误用了页面默认的 Asia/Shanghai，这里会得到 11:04 */
    const { wrapper } = await mountLoaded([
      makeProject({ timezone: 'UTC', last_review_at: '2026-01-02 03:04:05' }),
    ])

    expect(cells(wrapper)[4]?.text()).toBe('1月2日 03:04')
  })

  it('今天的审查只显示时刻，不带日期', async () => {
    /* 把「此刻」的 UTC 字符串塞进去，换算回来必然是项目时区里的今天，
       和测试跑在哪一天无关 */
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ')
    const { wrapper } = await mountLoaded([makeProject({ last_review_at: now })])

    expect(cells(wrapper)[4]?.text()).toMatch(/^\d{2}:\d{2}$/)
  })

  it('从来没审查过时最后审查是破折号，并换成次色', async () => {
    const { wrapper } = await mountLoaded([makeProject({ last_review_at: null })])

    expect(cells(wrapper)[4]?.text()).toBe('—')
    expect(cells(wrapper)[4]?.classes()).toContain('project-placeholder')
  })
})

describe('heatmap 结构', () => {
  let wrapper: VueWrapper

  beforeEach(async () => {
    /* 解构赋值要包一层括号，不然行首的 { 会被当成块语句。
       要项目名做行首格，所以给一个项目，而不是空列表 */
    ;({ wrapper } = await mountLoaded([makeProject()]))
  })

  it('一个项目一行：表头 15 格 + 每行 15 格', () => {
    const grid = wrapper.get('.heatmap-grid')
    expect(grid.element.children.length).toBe(15 + 15)
    expect(wrapper.findAll('.heatmap-repo').length).toBe(1)
  })

  it('多个项目各占一行，行数跟着接口返回走', async () => {
    mockGetHeatmap.mockResolvedValue(
      makeHeatmap({
        projects: [
          {
            project_id: 1,
            project_name: 'Atlas 工作台',
            activities: [...HEATMAP_ACTIVITIES],
          },
          {
            project_id: 2,
            project_name: 'Nebula 引擎',
            activities: Array.from<number>({ length: 14 }).fill(0),
          },
        ],
      }),
    )
    const { wrapper } = await mountLoaded([makeProject()])

    expect(wrapper.findAll('.heatmap-repo').map((cell) => cell.text())).toEqual([
      'Atlas 工作台',
      'Nebula 引擎',
    ])
    expect(wrapper.findAll('.heatmap-cell').length).toBe(28)

    /* 第二个项目从第 30 个子元素开始（表头 15 + 第一行 15），
       它的方块和第一行共用同一套日期列 */
    const kids = wrapper.get('.heatmap-grid').element.children
    expect(kids.length).toBe(15 + 15 * 2)
    expect(childAt(kids, 30).className).toContain('heatmap-repo')
    expect(childAt(kids, 31).className).toContain('heatmap-cell')
    expect(childAt(kids, 31).getAttribute('title')).toBe('2026-10-15 · 0 次活动')
  })

  it('表头是 1 个月份 + 14 个日期', () => {
    expect(wrapper.findAll('.heatmap-month').length).toBe(1)
    expect(wrapper.get('.heatmap-month').text()).toBe('10月')
    const days = wrapper.findAll('.heatmap-day').map((d) => d.text())
    expect(days).toEqual([
      '15',
      '16',
      '17',
      '18',
      '19',
      '20',
      '21',
      '22',
      '23',
      '24',
      '25',
      '26',
      '27',
      '28',
    ])
  })

  it('跨月时月份写成「9–10月」，不冒充成第一个月', async () => {
    mockGetHeatmap.mockResolvedValue(
      makeHeatmap({
        days: [
          '2026-09-25',
          '2026-09-26',
          '2026-09-27',
          '2026-09-28',
          '2026-09-29',
          '2026-09-30',
          '2026-10-01',
          '2026-10-02',
          '2026-10-03',
          '2026-10-04',
          '2026-10-05',
          '2026-10-06',
          '2026-10-07',
          '2026-10-08',
        ],
        projects: [
          {
            project_id: 1,
            project_name: 'Atlas 工作台',
            activities: Array.from<number>({ length: 14 }).fill(0),
          },
        ],
      }),
    )
    const mounted = await mountLoaded([makeProject()])

    expect(mounted.wrapper.get('.heatmap-month').text()).toBe('9–10月')
  })

  it('数据行首格是项目名，之后是 14 个方块', () => {
    const kids = wrapper.get('.heatmap-grid').element.children

    expect(childAt(kids, 15).className).toContain('heatmap-repo')
    expect(childAt(kids, 15).textContent).toBe('Atlas 工作台')
    expect(childAt(kids, 16).className).toContain('heatmap-cell')
    expect(kids.length).toBe(30)
  })

  it('分档落色正确：0→none, 1-2→low, 3-5→mid, 6+→high', () => {
    const kids = wrapper.get('.heatmap-grid').element.children
    const cells = HEATMAP_ACTIVITIES.map((_, i) => childAt(kids, 16 + i).className)
    expect(cells).toEqual([
      'heatmap-cell heat-level--none',
      'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--mid',
      'heatmap-cell heat-level--none',
      'heatmap-cell heat-level--mid',
      'heatmap-cell heat-level--high',
      'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--mid',
      'heatmap-cell heat-level--none',
      'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--high',
      'heatmap-cell heat-level--mid',
      'heatmap-cell heat-level--mid',
    ])
  })

  it('方块带完整日期和次数的悬停提示', () => {
    const kids = wrapper.get('.heatmap-grid').element.children

    expect(childAt(kids, 16).getAttribute('title')).toBe('2026-10-15 · 0 次活动')
    expect(childAt(kids, 21).getAttribute('title')).toBe('2026-10-20 · 7 次活动')
  })

  it('图例 4 个小色块，顺序 none/low/mid/high', () => {
    const swatches = wrapper.findAll('.heatmap-swatch')
    expect(
      swatches.map((s) => (s.attributes('class') ?? '').replace('heatmap-swatch ', '')),
    ).toEqual(['heat-level--none', 'heat-level--low', 'heat-level--mid', 'heat-level--high'])
  })

  it('底部说明文字', () => {
    expect(wrapper.get('.heatmap-note').text()).toBe(
      '颜色表示提交或任务更新次数，不参与完成率计算。',
    )
  })
})

describe('heatmap 状态', () => {
  it('请求未回来时显示「加载中...」，不渲染网格', async () => {
    mockGetProjects.mockResolvedValue({ projects: [makeProject()], recent_reviews: [] })
    mockGetHeatmap.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountOverview()

    expect(wrapper.get('.block--heatmap .project-state').text()).toBe('加载中...')
    expect(wrapper.find('.heatmap-grid').exists()).toBe(false)
  })

  it('失败时显示后端返回的中文错误', async () => {
    mockGetProjects.mockResolvedValue({ projects: [makeProject()], recent_reviews: [] })
    mockGetHeatmap.mockRejectedValue(new Error('项目不存在'))
    const { wrapper } = await mountOverview()
    await flushPromises()

    const state = wrapper.get('.block--heatmap .project-state--error')
    expect(state.text()).toBe('项目不存在')
    expect(wrapper.find('.heatmap-grid').exists()).toBe(false)
  })

  it('没有启用中的项目时显示「暂无活动数据」', async () => {
    /* 后端在没有项目时仍返回 14 天的日期轴，只是 projects 为空 */
    mockGetHeatmap.mockResolvedValue(makeHeatmap({ projects: [] }))
    const { wrapper } = await mountLoaded([makeProject()])

    expect(wrapper.get('.block--heatmap .project-state').text()).toBe('暂无活动数据')
    expect(wrapper.find('.heatmap-grid').exists()).toBe(false)
  })
})
