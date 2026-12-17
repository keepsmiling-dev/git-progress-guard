import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import type {
  CheckRemoteInput,
  CheckRemoteResult,
  CheckRepoInput,
  CheckRepoResult,
  CreateProjectInput,
  Project,
} from '@/api/projects'

/* 挡掉真实请求：这些用例只关心填表和按钮联动，
   不该真去打 localhost:3000 */
vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<() => Promise<Project[]>>().mockResolvedValue([]),
  checkProjectRepo: vi.fn<(data: CheckRepoInput) => Promise<CheckRepoResult>>(),
  createProject: vi.fn<(data: CreateProjectInput) => Promise<Project>>(),
  checkRemoteRepo:
    vi.fn<(data: CheckRemoteInput) => Promise<CheckRemoteResult>>(),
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

/* 授权接口的响应：GET 返回 credentialList，POST 成功后把列表切成
   credentialListAfterSave（模拟授权已落库） */
let credentialList: unknown[] = []
let credentialListAfterSave: unknown[] = []
const CREDENTIALS_URL = '/api/settings/credentials'

function credentialFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    platform: 'github',
    account_name: 'paddie',
    created_at: '2026-12-17 00:00:00',
    updated_at: '2026-12-17 00:00:00',
    is_valid: true,
    ...overrides,
  }
}

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
  (input, init) => {
    const url = String(input)
    if (url.includes(BROWSE_URL)) {
      return browseResponse ?? Promise.resolve(jsonResponse({ canceled: true }))
    }
    if (url.includes(CREDENTIALS_URL)) {
      if (init?.method === 'POST') {
        credentialList = credentialListAfterSave
        return Promise.resolve(jsonResponse({ ok: true, username: 'paddie' }))
      }
      return Promise.resolve(jsonResponse(credentialList))
    }
    return Promise.resolve(jsonResponse([]))
  },
)

beforeEach(() => {
  browseResponse = null
  credentialList = []
  credentialListAfterSave = []
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/* 挂载整页而不是单独挂 Step1Connect：路由、Pinia 和布局都是真实的那一套，
   按钮出现在「用户真正会看到的位置」上。
   每个用例重置模块再动态加载：串行执行时 Step1Connect 等模块可能沿用上一个
   测试文件留下的模块级 mock（见下方 fetch 拦截的说明），会导致本文件对
   '@/api/projects' 的 mock 不生效 */
async function mountAddProject() {
  vi.resetModules()
  const [{ default: App }, { routes }] = await Promise.all([
    import('../App.vue'),
    import('../router'),
  ])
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

describe('AddProjectView（外部平台授权）', () => {
  async function switchToExternal(wrapper: Awaited<ReturnType<typeof mountAddProject>>) {
    await wrapper.findAll('.source-option')[1]?.trigger('click')
    await flushPromises()
  }

  it('未授权时显示提示和立即授权入口，弹窗授权后自动选中并保留表单', async () => {
    const wrapper = await mountAddProject()
    await switchToExternal(wrapper)

    expect(wrapper.text()).toContain('尚未授权任何外部平台，请先授权后再检测仓库')
    expect(wrapper.find('.auth-empty-button').text()).toBe('立即授权')
    expect(wrapper.text()).toContain('未选择平台')

    /* 已填写的表单内容在授权过程中不能丢 */
    await wrapper.find('#project-name').setValue('测试项目')
    await wrapper.find('#repo-owner').setValue('octo')
    await wrapper.find('#repo-name').setValue('repo')
    await wrapper.find('#project-timezone').setValue('Asia/Shanghai')
    await wrapper.find('#description').setValue('说明')

    credentialListAfterSave = [credentialFixture()]
    await wrapper.find('.auth-empty-button').trigger('click')
    await flushPromises()

    const platformSelect = wrapper.find('#auth-modal-platform')
    const tokenInput = wrapper.find('#auth-modal-token')
    expect(platformSelect.exists()).toBe(true)
    expect(tokenInput.exists()).toBe(true)
    await tokenInput.setValue('ghp_secret')

    await wrapper.find('.auth-panel form').trigger('submit')
    await flushPromises()

    expect((wrapper.find('#platform').element as HTMLSelectElement).value).toBe('github')
    expect(wrapper.text()).toContain('已连接账号：paddie')
    expect((wrapper.find('#project-name').element as HTMLInputElement).value).toBe('测试项目')
    expect((wrapper.find('#repo-owner').element as HTMLInputElement).value).toBe('octo')
    expect((wrapper.find('#repo-name').element as HTMLInputElement).value).toBe('repo')
    expect((wrapper.find('#project-timezone').element as HTMLInputElement).value).toBe(
      'Asia/Shanghai',
    )
    expect((wrapper.find('#description').element as HTMLTextAreaElement).value).toBe('说明')
    /* Token 明文不留在输入框里 */
    expect((wrapper.find('#auth-modal-token').element as HTMLInputElement).value).toBe('')
  })

  it('远端返回 401/403 时提示授权失效，可重新授权并恢复检测', async () => {
    credentialList = [credentialFixture()]
    credentialListAfterSave = [credentialFixture()]
    const wrapper = await mountAddProject()
    const { checkRemoteRepo } = await import('@/api/projects')
    await switchToExternal(wrapper)

    await wrapper.find('#platform').setValue('github')
    await wrapper.find('#repo-owner').setValue('octo')
    await wrapper.find('#repo-name').setValue('repo')
    vi.mocked(checkRemoteRepo).mockResolvedValue({
      ok: false,
      error: '仓库不存在或 Token 无效',
      auth_failed: true,
    })

    const checkButton = wrapper.find('.repo-actions button')
    await checkButton.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('平台授权已失效，请重新授权')
    expect(wrapper.text()).toContain('平台未授权')
    expect(checkButton.attributes('disabled')).toBeDefined()
    const reauthButton = wrapper.find('.auth-alert-button')
    expect(reauthButton.text()).toContain('重新授权')

    await reauthButton.trigger('click')
    await flushPromises()
    const tokenInput = wrapper.find('#auth-modal-token')
    expect(tokenInput.exists()).toBe(true)
    await tokenInput.setValue('ghp_new_secret')
    await wrapper.find('.auth-panel form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('.repo-actions button').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('平台授权已失效，请重新授权')
    expect((wrapper.find('#platform').element as HTMLSelectElement).value).toBe('github')
  })

  it('列表里存在无法解密的凭据时显示重新授权入口', async () => {
    credentialList = [
      credentialFixture({ platform: 'github', account_name: 'paddie', is_valid: false }),
    ]
    const wrapper = await mountAddProject()
    await switchToExternal(wrapper)

    expect(wrapper.text()).toContain('平台授权已失效，请重新授权')
    expect(wrapper.find('.auth-alert-button').text()).toContain('重新授权')
  })
})
