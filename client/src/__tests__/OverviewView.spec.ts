import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { getProjects } from '@/api/projects'
import type { Project } from '@/api/projects'
import OverviewView from '@/views/OverviewView.vue'

/* 挡掉真实请求：OverviewView 在 onMounted 里调 getProjects，
   不 mock 的话测试会去打 localhost:3000，结果取决于后端有没有起 */
vi.mock('@/api/projects', () => ({ getProjects: vi.fn() }))

const mockGetProjects = vi.mocked(getProjects)

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: 'Atlas 工作台',
    repo_path: 'C:/repo/atlas',
    branch: 'main',
    timezone: 'Asia/Shanghai',
    enabled: 1,
    created_at: '2026-09-29 02:29:57',
    updated_at: '2026-09-29 02:29:57',
    ...overrides,
  }
}

/* 不 await flushPromises 时组件停在 loading 态，所以「加载中」那一条
   单独 mount 一次，不走这个助手 */
async function mountLoaded(projects: Project[]): Promise<VueWrapper> {
  mockGetProjects.mockResolvedValue(projects)
  const wrapper = mount(OverviewView)
  await flushPromises()
  return wrapper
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

describe('项目卡片：四种状态', () => {
  it('请求未回来时显示「加载中...」，不渲染表格', () => {
    mockGetProjects.mockReturnValue(new Promise(() => {}))
    const wrapper = mount(OverviewView)

    expect(wrapper.find('.project-state').text()).toBe('加载中...')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('失败时显示后端返回的中文错误，并且是 .project-state--error', async () => {
    mockGetProjects.mockRejectedValue(new Error('repoPath 已存在'))
    const wrapper = mount(OverviewView)
    await flushPromises()

    const state = wrapper.find('.project-state--error')
    expect(state.exists()).toBe(true)
    expect(state.text()).toBe('repoPath 已存在')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('返回空数组时显示「还没有项目」', async () => {
    const wrapper = await mountLoaded([])

    expect(wrapper.find('.project-state').text()).toBe('还没有项目')
    expect(wrapper.find('.project-table').exists()).toBe(false)
  })

  it('有数据时渲染表格，行数 = 项目数', async () => {
    const wrapper = await mountLoaded([
      makeProject(),
      makeProject({ id: 2, name: 'Moonlight API', branch: 'develop', enabled: 0 }),
    ])

    expect(wrapper.find('.project-state').exists()).toBe(false)
    expect(wrapper.findAll('.project-table-row').length).toBe(2)
  })
})

describe('项目卡片：字段映射', () => {
  it('项目名 + 分支分两行，后端字段名直接用', async () => {
    const wrapper = await mountLoaded([makeProject({ branch: 'release/1.0' })])

    expect(wrapper.find('.project-name').text()).toBe('Atlas 工作台')
    expect(wrapper.find('.project-branch').text()).toBe('release/1.0')
  })

  it('enabled === 1 映射成「启用」，0 映射成「停用」', async () => {
    const wrapper = await mountLoaded([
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
    const wrapper = await mountLoaded([makeProject({ enabled: 2 })])

    expect(wrapper.find('.status').text()).toBe('停用')
  })

  it('后三列都是破折号占位（后端还没有这些字段）', async () => {
    const wrapper = await mountLoaded([makeProject()])
    const cells = wrapper.findAll('.project-table-row > div')

    expect(cells.length).toBe(5)
    expect(cells[2]?.text()).toBe('—')
    expect(cells[3]?.text()).toBe('—')
    expect(cells[4]?.text()).toBe('—')
  })

  it('行 key 用 id 不用 name：同名项目不会互相顶掉', async () => {
    const wrapper = await mountLoaded([
      makeProject({ id: 7, name: '同名项目' }),
      makeProject({ id: 8, name: '同名项目' }),
    ])

    expect(wrapper.findAll('.project-table-row').length).toBe(2)
  })
})

describe('heatmap 结构', () => {
  let wrapper: VueWrapper

  beforeEach(async () => {
    wrapper = await mountLoaded([])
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
