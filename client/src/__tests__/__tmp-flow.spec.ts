import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { routes } from '../router'
import type { CreateMilestoneInput, Milestone, UpdateMilestoneInput } from '@/api/milestones'
import type { CreateTaskInput, Task, UpdateTaskInput } from '@/api/tasks'
import type { CheckRepoInput, CheckRepoResult, CreateProjectInput, Project } from '@/api/projects'

vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<() => Promise<Project[]>>().mockResolvedValue([]),
  checkProjectRepo: vi.fn<(data: CheckRepoInput) => Promise<CheckRepoResult>>().mockResolvedValue({
    pathAccessible: true,
    isGitRepo: true,
    branchExists: true,
    errors: [],
    branches: ['main'],
    currentBranch: 'main',
  }),
  createProject: vi
    .fn<(data: CreateProjectInput) => Promise<Partial<Project>>>()
    .mockResolvedValue({ id: 7, name: '测试项目' }),
  checkRemoteRepo: vi.fn<(...args: unknown[]) => unknown>(),
}))

/* 第 2 步提交时要用的接口。id 给不同的值，好认出
   「任务的 milestoneId 是不是拿到了里程碑的真实 id」。
   第 2 步挂载时会先读回已存的计划，所以 get* 也要给（空列表：
   这两个用例从新项目起步，库里本来就没有东西） */
const { mocks } = vi.hoisted(() => ({
  mocks: {
    createMilestone:
      vi.fn<(projectId: number, data: CreateMilestoneInput) => Promise<Partial<Milestone>>>(),
    createTask: vi.fn<(projectId: number, data: CreateTaskInput) => Promise<Partial<Task>>>(),
    getMilestones: vi.fn<(projectId: number) => Promise<Milestone[]>>(),
    getTasks: vi.fn<(projectId: number) => Promise<Task[]>>(),
    updateMilestone: vi.fn<(id: number, data: UpdateMilestoneInput) => Promise<Milestone>>(),
    deleteMilestone: vi.fn<(id: number) => Promise<void>>(),
    updateTask: vi.fn<(id: number, data: UpdateTaskInput) => Promise<Task>>(),
    deleteTask: vi.fn<(id: number) => Promise<void>>(),
  },
}))

vi.mock('@/api/milestones', () => ({
  createMilestone: mocks.createMilestone,
  getMilestones: mocks.getMilestones.mockResolvedValue([]),
  updateMilestone: mocks.updateMilestone,
  deleteMilestone: mocks.deleteMilestone,
}))
vi.mock('@/api/tasks', () => ({
  createTask: mocks.createTask,
  getTasks: mocks.getTasks.mockResolvedValue([]),
  updateTask: mocks.updateTask,
  deleteTask: mocks.deleteTask,
}))

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('临时验证：添加项目流程', () => {
  it('建完项目 → 绿框 → 切第 2 步 → 退回第 1 步表单只读、检查结果保留', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/add-project')
    await router.isReady()

    const pinia = createPinia()
    const wrapper = mount(App, { global: { plugins: [router, pinia] } })
    await flushPromises()

    await wrapper.find('#project-name').setValue('测试项目')
    await wrapper.find('#repo-path').setValue('C:/tmp/repo')
    await wrapper.find('#description').setValue('说明')
    await flushPromises()

    await wrapper.find('.btn--primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.note-tip--success').exists()).toBe(true)
    expect(wrapper.text()).toContain('连接成功，正在进入下一步...')

    await sleep(1700)
    await flushPromises()
    expect(wrapper.text()).toContain('里程碑 1')
    expect(wrapper.find('#project-name').exists()).toBe(false)

    const back = wrapper.findAll('button').find((b) => b.text() === '上一步')
    expect(back).toBeTruthy()
    await back!.trigger('click')
    await flushPromises()
    await sleep(50)
    await flushPromises()

    const name = wrapper.find('#project-name')
    expect((name.element as HTMLInputElement).value).toBe('测试项目')
    expect((name.element as HTMLInputElement).disabled).toBe(true)
    expect(wrapper.text()).toContain('项目已创建，修改请去设置页')

    /* 三项检查直接是绿的，没有失败项，也没有再发请求。
       第四项「远端连接」M1 没有对应的后端检查，恒为「未检测」，
       所以这里只数前三项的颜色，「未检测」也就不该整页都不出现 */
    expect(wrapper.findAll('.check-status--pass')).toHaveLength(3)
    expect(wrapper.findAll('.check-status--fail')).toHaveLength(0)
    expect(wrapper.findAll('.check-status')).toHaveLength(4)

    const api = await import('@/api/projects')
    expect(vi.mocked(api.checkProjectRepo)).toHaveBeenCalledTimes(1)

    // 再点「下一步」直接回第 2 步，不重复建项目
    await wrapper.find('.btn--primary').trigger('click')
    await flushPromises()
    await sleep(50)
    await flushPromises()
    expect(wrapper.text()).toContain('里程碑 1')
    expect(vi.mocked(api.createProject)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.checkProjectRepo)).toHaveBeenCalledTimes(1)
  })
})

describe('临时验证：第 2 步建立计划', () => {
  /* 走到第 2 步（第 1 步全部走通） */
  async function gotoStep2() {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/add-project')
    await router.isReady()

    const pinia = createPinia()
    const wrapper = mount(App, { global: { plugins: [router, pinia] } })
    await flushPromises()

    await wrapper.find('#project-name').setValue('测试项目')
    await wrapper.find('#repo-path').setValue('C:/tmp/repo')
    await wrapper.find('.btn--primary').trigger('click')
    await flushPromises()
    await sleep(1700)
    await flushPromises()

    return wrapper
  }

  it('填里程碑 → 加任务 → 完成 → 预览 → 下一步提交', async () => {
    mocks.createMilestone.mockResolvedValue({ id: 31 })
    mocks.createTask.mockResolvedValue({ id: 41 })

    const wrapper = await gotoStep2()

    // 名称空着时「完成」是禁用的
    const finish = wrapper.findAll('button').find((b) => b.text() === '完成')
    expect(finish).toBeTruthy()
    expect(finish!.attributes('disabled')).toBeDefined()

    await wrapper.find('#milestone-title').setValue('第一阶段')
    await wrapper.find('#milestone-due').setValue('2026-11-01')
    await flushPromises()
    expect(wrapper.find('button.btn--primary').exists()).toBe(true)

    // 弹窗加任务
    const addTask = wrapper.findAll('button').find((b) => b.text().includes('添加任务'))
    await addTask!.trigger('click')
    await flushPromises()
    expect(wrapper.find('#task-title').exists()).toBe(true)

    // 标题空着点保存：不关窗，给出提示
    const save = wrapper.findAll('button').find((b) => b.text() === '保存')
    await save!.trigger('click')
    await flushPromises()
    expect(wrapper.find('#task-title').exists()).toBe(true)
    expect(wrapper.text()).toContain('任务标题必填')

    await wrapper.find('#task-title').setValue('搭好骨架')
    await save!.trigger('click')
    await flushPromises()

    // 弹窗关掉，任务进列表
    expect(wrapper.find('#task-title').exists()).toBe(false)
    expect(wrapper.text()).toContain('搭好骨架')
    expect(wrapper.text()).toContain('权重 1')

    // 「完成」把这一条收进预览，表单清空、序号 +1
    await finish!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('里程碑 2')
    expect(wrapper.text()).toContain('第一阶段')
    expect(wrapper.text()).toContain('目标 2026-11-01')
    expect(wrapper.text()).toContain('1 个任务')
    expect((wrapper.find('#milestone-title').element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).toContain('还没有任务')

    // 「下一步」提交：任务挂在里程碑的真实 id 上
    const next = wrapper.findAll('button').find((b) => b.text() === '下一步')
    await next!.trigger('click')
    await flushPromises()

    expect(mocks.createMilestone.mock.calls[0]![0]).toBe(7)
    expect(mocks.createMilestone.mock.calls[0]![1]).toMatchObject({
      title: '第一阶段',
      status: 'not_started',
      dueDate: '2026-11-01',
    })
    expect(mocks.createTask.mock.calls[0]![0]).toBe(7)
    expect(mocks.createTask.mock.calls[0]![1]).toMatchObject({
      title: '搭好骨架',
      weight: 1,
      status: 'not_started',
      milestoneId: 31,
    })

    // 全部成功 → 进第 3 步
    expect(wrapper.text()).toContain('审查计划')
  })

  it('提交失败停在当前步，重试只补没建成功的那条', async () => {
    mocks.createMilestone.mockReset()
    mocks.createTask.mockReset()
    /* 第一条建得成，第二条开始一律失败 */
    mocks.createMilestone.mockResolvedValueOnce({ id: 31 }).mockRejectedValue(new Error('服务没起'))

    const wrapper = await gotoStep2()

    async function finishMilestone(title: string) {
      await wrapper.find('#milestone-title').setValue(title)
      const finish = wrapper.findAll('button').find((b) => b.text() === '完成')
      await finish!.trigger('click')
      await flushPromises()
    }

    await finishMilestone('第一阶段')
    await finishMilestone('第二阶段')

    const next = wrapper.findAll('button').find((b) => b.text() === '下一步')
    await next!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('服务没起')
    expect(wrapper.text()).toContain('里程碑 3') // 还在第 2 步
    /* 第一条建成功、第二条失败，所以是两次调用 */
    expect(mocks.createMilestone).toHaveBeenCalledTimes(2)

    // 重试：只补第二条，第一条不再发一遍
    await next!.trigger('click')
    await flushPromises()
    expect(mocks.createMilestone).toHaveBeenCalledTimes(3)
    expect(mocks.createMilestone.mock.calls.map((call) => call[1].title)).toEqual([
      '第一阶段',
      '第二阶段',
      '第二阶段',
    ])
  })
})
