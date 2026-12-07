import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { routes } from '../router'
import type { CheckRepoInput, CheckRepoResult, CreateProjectInput, Project } from '@/api/projects'

/* 挡掉真实请求：这一条用例只关心「填表期间会不会抛异常」，
   不该真去打 localhost:3000 */
vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<() => Promise<Project[]>>().mockResolvedValue([]),
  checkProjectRepo: vi.fn<(data: CheckRepoInput) => Promise<CheckRepoResult>>(),
  createProject: vi.fn<(data: CreateProjectInput) => Promise<Project>>(),
}))

describe('AddProjectView（填表）', () => {
  it('逐个填四个字段不抛异常', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/add-project')
    await router.isReady()

    const pinia = createPinia()
    const wrapper = mount(App, { global: { plugins: [router, pinia] } })
    await flushPromises()

    await wrapper.find('#project-name').setValue('测试项目')
    await wrapper.find('#repo-path').setValue('C:/tmp/repo')
    await wrapper.find('#branch').setValue('develop')
    await wrapper.find('#description').setValue('说明')
    await flushPromises()

    expect((wrapper.find('#project-name').element as HTMLInputElement).value).toBe('测试项目')
  })
})
