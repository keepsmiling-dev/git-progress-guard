import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { routes } from '../router'
import type { CheckRepoInput, CheckRepoResult, CreateProjectInput, Project } from '@/api/projects'

/* 挡掉真实请求：这些用例只关心填表和按钮联动，
   不该真去打 localhost:3000 */
vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<() => Promise<Project[]>>().mockResolvedValue([]),
  checkProjectRepo: vi.fn<(data: CheckRepoInput) => Promise<CheckRepoResult>>(),
  createProject: vi.fn<(data: CreateProjectInput) => Promise<Project>>(),
}))

/* 「浏览」按钮会调后端弹系统对话框。这里不 mock '@/api/system'，
   而是在 fetch 这一层拦住：Step1Connect.vue 的模块在执行过的测试文件之间
   会被复用，模块级 mock 可能只在第一个文件里生效；截 fetch 不受这个影响，
   顺带也验证了 api/system.ts 拼出来的地址和请求方法 */
const BROWSE_URL = '/api/system/browse-folder'

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/* 浏览请求的响应由每条用例自己给；其余请求（挂载时读授权列表）一律回空数组 */
let browseResponse: Promise<Response> | null = null
const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  (input) => {
    if (String(input).includes(BROWSE_URL)) {
      return browseResponse ?? Promise.resolve(jsonResponse({ canceled: true }))
    }
    return Promise.resolve(jsonResponse([]))
  },
)

beforeEach(() => {
  browseResponse = null
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/* 挂载整页而不是单独挂 Step1Connect：路由、Pinia 和布局都是真实的那一套，
   按钮出现在「用户真正会看到的位置」上 */
async function mountAddProject() {
  const router = createRouter({ history: createMemoryHistory(), routes })
  router.push('/add-project')
  await router.isReady()

  const pinia = createPinia()
  const wrapper = mount(App, { global: { plugins: [router, pinia] } })
  await flushPromises()
  return wrapper
}

function browseCalls(input: RequestInfo | URL): boolean {
  return String(input).includes(BROWSE_URL)
}

describe('AddProjectView（填表）', () => {
  it('逐个填四个字段不抛异常', async () => {
    const wrapper = await mountAddProject()

    await wrapper.find('#project-name').setValue('测试项目')
    await wrapper.find('#repo-path').setValue('C:/tmp/repo')
    await wrapper.find('#branch').setValue('develop')
    await wrapper.find('#description').setValue('说明')
    await flushPromises()

    expect((wrapper.find('#project-name').element as HTMLInputElement).value).toBe('测试项目')
  })

  it('点击「浏览」期间锁住按钮，选中后把绝对路径回填到输入框', async () => {
    const wrapper = await mountAddProject()

    /* 手动控制这次响应：在它回来之前，按钮应该已经是「选择中...」 */
    let resolveBrowse!: (value: Response) => void
    browseResponse = new Promise<Response>((resolve) => {
      resolveBrowse = resolve
    })

    const button = wrapper.find('.field-button')
    await button.trigger('click')
    await flushPromises()

    const calls = fetchMock.mock.calls.filter(([input]) => browseCalls(input))
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[1]).toMatchObject({ method: 'POST' })
    expect(button.text()).toBe('选择中...')
    expect(button.attributes('disabled')).toBeDefined()

    resolveBrowse(jsonResponse({ path: 'C:/Users/paddie/我的 Repo' }))
    await flushPromises()

    expect((wrapper.find('#repo-path').element as HTMLInputElement).value).toBe(
      'C:/Users/paddie/我的 Repo',
    )
    expect(button.text()).toBe('浏览')
    expect(button.attributes('disabled')).toBeUndefined()
  })

  it('用户取消时保留输入框里原来的值', async () => {
    const wrapper = await mountAddProject()

    await wrapper.find('#repo-path').setValue('C:/tmp/repo')

    browseResponse = Promise.resolve(jsonResponse({ canceled: true }))
    await wrapper.find('.field-button').trigger('click')
    await flushPromises()

    expect((wrapper.find('#repo-path').element as HTMLInputElement).value).toBe('C:/tmp/repo')
    expect(wrapper.find('.field-button').text()).toBe('浏览')
  })
})
