import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Router } from 'vue-router'
import { getProjects } from '@/api/projects'
import type { Project } from '@/api/projects'
import OverviewView from '@/views/OverviewView.vue'

/* 挡掉真实请求：OverviewView 在 onMounted 里调 getProjects，
   不 mock 的话测试会去打 localhost:3000，结果取决于后端有没有起 */
vi.mock('@/api/projects', () => ({ getProjects: vi.fn() }))

const mockGetProjects = vi.mocked(getProjects)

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

  const wrapper = mount(OverviewView, { global: { plugins: [router] } })
  return { wrapper, router }
}

/* 数据已经回来的常见形态。需要检查路由的用例直接用 mountOverview */
async function mountLoaded(projects: Project[]): Promise<{ wrapper: VueWrapper; router: Router }> {
  mockGetProjects.mockResolvedValue(projects)
  const { wrapper, router } = await mountOverview()
  await flushPromises()
  return { wrapper, router }
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: 'Atlas 工作台',
    repo_path: 'C:/repo/atlas',
    branch: 'main',
    timezone: 'Asia/Shanghai',
    /* description 是 Project 上的必填键（值为 string | null），
       不能省——省掉的话展开 Partial<Project> 会带出 undefined，
       和 string | null 对不上，vue-tsc 会报错 */
    description: null,
    enabled: 1,
    created_at: '2026-09-29 02:29:57',
    updated_at: '2026-09-29 02:29:57',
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
  mockGetProjects.mockReset()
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

describe('标题区副标题', () => {
  it('项目数跟着接口返回的条数走', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1 }),
      makeProject({ id: 2, name: 'Moonlight API' }),
      makeProject({ id: 3, name: 'UI 组件库' }),
    ])

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '3 个项目正在监控。最近一次定时审查：今天 09:02。',
    )
  })

  it('一条数据都没有时显示 0，不是写死的数字', async () => {
    const { wrapper } = await mountLoaded([])

    /* 这条同时锁住插值前面的那个空格：写成 {{ projects.length }}个项目
       会得到「0个项目正在监控」，断言会挂在这里 */
    expect(wrapper.get('.page-subtitle').text()).toBe(
      '0 个项目正在监控。最近一次定时审查：今天 09:02。',
    )
  })

  it('加载中显示「正在加载项目...」，不是「0 个项目」', async () => {
    /* 永不 settle 的 promise：请求停在半路，组件一直留在 loading 态 */
    mockGetProjects.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountOverview()

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '正在加载项目...最近一次定时审查：今天 09:02。',
    )
  })

  it('失败时显示「项目列表暂时不可用。」，不透传异常信息', async () => {
    /* 故意给一个和界面文案完全不同的异常信息：断言里看不到它，
       才说明副标题走的是固定文案，而不是把 err.message 显出来
       （表格那边是显的，两边有意不一样） */
    mockGetProjects.mockRejectedValue(new Error('Failed to fetch'))
    const { wrapper } = await mountOverview()
    await flushPromises()

    expect(wrapper.get('.page-subtitle').text()).toBe(
      '项目列表暂时不可用。最近一次定时审查：今天 09:02。',
    )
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

    expect(wrapper.find('.project-state').exists()).toBe(false)
    expect(wrapper.findAll('.project-table-row').length).toBe(2)
  })
})

describe('项目卡片：字段映射', () => {
  it('项目名 + 分支分两行，后端字段名直接用', async () => {
    const { wrapper } = await mountLoaded([makeProject({ branch: 'release/1.0' })])

    expect(wrapper.find('.project-name').text()).toBe('Atlas 工作台')
    expect(wrapper.find('.project-branch').text()).toBe('release/1.0')
  })

  it('enabled === 1 映射成「启用」，0 映射成「停用」', async () => {
    const { wrapper } = await mountLoaded([
      makeProject({ id: 1, enabled: 1 }),
      makeProject({ id: 2, name: '停用的仓库', enabled: 0 }),
    ])
    const judges = wrapper.findAll('.status')

    expect(judges[0]?.text()).toBe('启用')
    expect(judges[0]?.classes()).toContain('status--enabled')
    expect(judges[1]?.text()).toBe('停用')
    expect(judges[1]?.classes()).toContain('status--disabled')
  })

  it('enabled 只认 1，其它值（含 2）都算停用', async () => {
    const { wrapper } = await mountLoaded([makeProject({ enabled: 2 })])

    expect(wrapper.find('.status').text()).toBe('停用')
  })

  it('后三列都是破折号占位（后端还没有这些字段）', async () => {
    const { wrapper } = await mountLoaded([makeProject()])
    const cells = wrapper.findAll('.project-table-row > div')

    expect(cells.length).toBe(5)
    expect(cells[2]?.text()).toBe('—')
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

describe('heatmap 结构', () => {
  let wrapper: VueWrapper

  beforeEach(async () => {
    /* 解构赋值要包一层括号，不然行首的 { 会被当成块语句 */
    ;({ wrapper } = await mountLoaded([]))
  })

  it('网格子元素数量 = 表头 15 + 数据 3×15', () => {
    const grid = wrapper.get('.heatmap-grid')
    expect(grid.element.children.length).toBe(15 + 45)
  })

  it('表头是 1 个月份 + 14 个日期', () => {
    expect(wrapper.findAll('.heatmap-month').length).toBe(1)
    const days = wrapper.findAll('.heatmap-day').map((d) => d.text())
    expect(days).toEqual(['15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28'])
  })

  it('每行首格是仓库名，之后每 15 格是下一个仓库（自动落格顺序）', () => {
    const kids = wrapper.get('.heatmap-grid').element.children

    expect(childAt(kids, 15).className).toContain('heatmap-repo')
    expect(childAt(kids, 15).textContent).toBe('Atlas 工作台')
    expect(childAt(kids, 16).className).toContain('heatmap-cell')
    expect(childAt(kids, 30).textContent).toBe('Moonlight API')
    expect(childAt(kids, 45).textContent).toBe('UI 组件库')
    expect(kids.length).toBe(60)
  })

  it('分档落色正确：0→none, 1-2→low, 3-5→mid, 6+→high', () => {
    const kids = wrapper.get('.heatmap-grid').element.children
    // Atlas 工作台：[0,1,3,0,5,7,2,1,3,0,2,6,4,3]
    const atlas = [0, 1, 3, 0, 5, 7, 2, 1, 3, 0, 2, 6, 4, 3].map((_, i) =>
      childAt(kids, 16 + i).className,
    )
    expect(atlas).toEqual([
      'heatmap-cell heat-level--none', 'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--mid', 'heatmap-cell heat-level--none',
      'heatmap-cell heat-level--mid', 'heatmap-cell heat-level--high',
      'heatmap-cell heat-level--low', 'heatmap-cell heat-level--low',
      'heatmap-cell heat-level--mid', 'heatmap-cell heat-level--none',
      'heatmap-cell heat-level--low', 'heatmap-cell heat-level--high',
      'heatmap-cell heat-level--mid', 'heatmap-cell heat-level--mid',
    ])
  })

  it('图例 4 个小色块，顺序 none/low/mid/high', () => {
    const swatches = wrapper.findAll('.heatmap-swatch')
    expect(
      swatches.map((s) => (s.attributes('class') ?? '').replace('heatmap-swatch ', '')),
    ).toEqual([
      'heat-level--none', 'heat-level--low', 'heat-level--mid', 'heat-level--high',
    ])
  })

  it('底部说明文字', () => {
    expect(wrapper.get('.heatmap-note').text()).toBe('颜色表示提交或任务更新次数，不参与完成率计算。')
  })
})
