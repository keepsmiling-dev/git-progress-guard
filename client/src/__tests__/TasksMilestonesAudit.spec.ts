import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { getAuditLogs, type AuditLog } from '@/api/auditLogs'
import {
  createMilestone,
  deleteMilestone,
  getMilestones,
  updateMilestone,
} from '@/api/milestones'
import { getProjectStats } from '@/api/stats'
import { createTask, deleteTask, getTasks, updateTask, type Task } from '@/api/tasks'
import TasksMilestonesTab from '@/components/plan/TasksMilestonesTab.vue'

/* 挡掉真实请求：组件挂载时会拉任务、里程碑和统计，
   展开「修改记录」才拉 audit-logs。不 mock 的话会去打 localhost:3000 */
vi.mock('@/api/tasks', () => ({
  getTasks: vi.fn<typeof getTasks>(),
  createTask: vi.fn<typeof createTask>(),
  updateTask: vi.fn<typeof updateTask>(),
  deleteTask: vi.fn<typeof deleteTask>(),
}))

vi.mock('@/api/milestones', () => ({
  getMilestones: vi.fn<typeof getMilestones>(),
  createMilestone: vi.fn<typeof createMilestone>(),
  updateMilestone: vi.fn<typeof updateMilestone>(),
  deleteMilestone: vi.fn<typeof deleteMilestone>(),
}))

vi.mock('@/api/stats', () => ({
  getProjectStats: vi.fn<typeof getProjectStats>(),
}))

vi.mock('@/api/auditLogs', () => ({
  getAuditLogs: vi.fn<typeof getAuditLogs>(),
}))

const mockGetTasks = vi.mocked(getTasks)
const mockGetMilestones = vi.mocked(getMilestones)
const mockGetStats = vi.mocked(getProjectStats)
const mockGetAuditLogs = vi.mocked(getAuditLogs)

const TASK: Task = {
  id: 7,
  project_id: 1,
  milestone_id: null,
  title: '审计任务',
  status: 'in_progress',
  weight: 2,
  due_date: null,
  done_criteria: null,
  assignee: null,
  created_at: '2026-12-01 00:00:00',
  updated_at: '2026-12-07 06:00:00',
}

const LOGS: AuditLog[] = [
  {
    id: 2,
    project_id: 1,
    entity_type: 'task',
    entity_id: 7,
    field_changed: 'status',
    old_value: 'in_progress',
    new_value: 'done',
    operator: '当前用户',
    created_at: '2026-12-07 06:30:00',
  },
  {
    id: 1,
    project_id: 1,
    entity_type: 'task',
    entity_id: 7,
    field_changed: 'due_date',
    old_value: null,
    new_value: '2026-12-31',
    operator: '当前用户',
    created_at: '2026-12-07 06:00:00',
  },
]

function mountTab() {
  return mount(TasksMilestonesTab, {
    props: { projectId: 1, timezone: 'Asia/Shanghai' },
  })
}

async function openEditDialog(wrapper: ReturnType<typeof mountTab>) {
  /* 任务表每行两个按钮，第一个是「编辑」 */
  await wrapper.get('.task-table .row-action').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetTasks.mockResolvedValue([TASK])
  mockGetMilestones.mockResolvedValue([])
  mockGetStats.mockResolvedValue({
    completion_rate: 0,
    done_count: 0,
    in_progress_count: 1,
    next_milestone: null,
  })
  mockGetAuditLogs.mockResolvedValue(LOGS)
})

describe('编辑弹窗里的修改记录', () => {
  it('打开弹窗不请求，展开折叠区才请求并按项目时区翻译展示', async () => {
    const wrapper = mountTab()
    await flushPromises()

    await openEditDialog(wrapper)
    expect(wrapper.find('.audit-panel').exists()).toBe(true)
    /* 打开弹窗本身不该发修改记录的请求 */
    expect(mockGetAuditLogs).not.toHaveBeenCalled()

    await wrapper.get('.audit-panel .van-collapse-item__title').trigger('click')
    await flushPromises()

    expect(mockGetAuditLogs).toHaveBeenCalledWith(1, 'task', 7)
    expect(wrapper.text()).toContain('将【状态】从“进行中”改为“已完成”')
    expect(wrapper.text()).toContain('将【截止日期】从“空”改为“2026-12-31”')
    /* UTC 06:30 → Asia/Shanghai 14:30 */
    expect(wrapper.text()).toContain('2026-12-07 14:30')
  })

  it('没有记录时显示空状态', async () => {
    mockGetAuditLogs.mockResolvedValueOnce([])

    const wrapper = mountTab()
    await flushPromises()
    await openEditDialog(wrapper)

    await wrapper.get('.audit-panel .van-collapse-item__title').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('暂无修改记录')
  })
})
