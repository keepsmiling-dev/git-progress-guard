import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent } from 'vue'
import { getProjects, updateProject, type Project } from '@/api/projects'
import SettingsView from '@/views/SettingsView.vue'
import ScheduleConfigModal from '@/components/schedule/ScheduleConfigModal.vue'

vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<typeof getProjects>(),
  updateProject: vi.fn<typeof updateProject>(),
  checkRemoteRepo: vi.fn<(...args: unknown[]) => unknown>(),
}))

const mockShowToast = vi.fn<(...args: unknown[]) => void>()
vi.mock('@/utils/toast', () => ({
  showToast: (...args: unknown[]) => mockShowToast(...args),
}))

vi.mock('@/components/settings/PlatformSettingsTab.vue', () => ({
  default: defineComponent({ render: () => null }),
}))

const mockGetProjects = vi.mocked(getProjects)
const mockUpdateProject = vi.mocked(updateProject)

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: '测试项目',
    repo_path: '/tmp/repo',
    branch: 'main',
    timezone: 'Asia/Shanghai',
    description: null,
    enabled: 1,
    auto_review_enabled: 1,
    cron_expression: '0 9 * * 1-5',
    last_scheduled_at: null,
    catch_up_enabled: 1,
    milestone_reminder_days: 7,
    task_stale_days: 5,
    review_failed_reminder_enabled: 1,
    reminder_milestone_deadline_enabled: 1,
    reminder_stale_task_enabled: 1,
    reminder_overdue_task_enabled: 1,
    reminder_many_changes_enabled: 1,
    reminder_ai_failed_enabled: 1,
    retention_days: 90,
    ai_api_mode: 'api_key',
    share_plan: 1,
    share_git_meta: 1,
    share_code_content: 0,
    share_remote_status: 0,
    external_platform: null,
    repo_owner: null,
    repo_name: null,
    created_at: '2026-12-01 00:00:00',
    updated_at: '2026-12-01 00:00:00',
    ...overrides,
  }
}

async function mountSettings() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/projects/:id/settings', name: 'settings', component: SettingsView }],
  })
  await router.push('/projects/1/settings')
  await router.isReady()
  const pinia = createPinia()
  const wrapper = mount(SettingsView, { global: { plugins: [router, pinia] } })
  await flushPromises()
  return wrapper
}

function catchUpField(wrapper: VueWrapper) {
  const field = wrapper
    .findAll('.field--switch')
    .find((item) => item.text().includes('错过时补跑一次'))
  if (!field) throw new Error('找不到「错过时补跑一次」开关')
  return field
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetProjects.mockResolvedValue([makeProject({ catch_up_enabled: 1 })])
  mockUpdateProject.mockImplementation(async (_id, patch) =>
    makeProject({ ...(patch as Partial<Project>) }),
  )
})

describe('设置页：错过时补跑开关', () => {
  it('关闭开关并保存时 PUT 请求体带 catch_up_enabled: 0', async () => {
    const wrapper = await mountSettings()
    const field = catchUpField(wrapper)
    const sw = field.get('.van-switch')
    expect(sw.classes()).toContain('van-switch--on')

    await sw.trigger('click')
    await flushPromises()
    expect(sw.classes()).not.toContain('van-switch--on')

    await wrapper.get('.btn--primary').trigger('click')
    await flushPromises()

    expect(mockUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockUpdateProject.mock.calls[0]?.[1]).toMatchObject({ catch_up_enabled: 0 })
  })

  it('审查计划弹窗关闭开关并保存时 PUT 请求体带 catch_up_enabled: 0', async () => {
    const pinia = createPinia()
    const wrapper = mount(ScheduleConfigModal, {
      props: { show: true, projectId: 1 },
      global: { plugins: [pinia], stubs: { teleport: true } },
      attachTo: document.body,
    })
    await flushPromises()

    const field = catchUpField(wrapper)
    const sw = field.get('.van-switch')
    expect(sw.classes()).toContain('van-switch--on')

    await sw.trigger('click')
    await flushPromises()
    expect(sw.classes()).not.toContain('van-switch--on')

    await wrapper.get('.btn--primary').trigger('click')
    await flushPromises()

    expect(mockUpdateProject).toHaveBeenCalledTimes(1)
    expect(mockUpdateProject.mock.calls[0]?.[1]).toMatchObject({ catch_up_enabled: 0 })
    wrapper.unmount()
  })
})
