import { describe, it, expect, vi } from 'vitest'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import MainLayout from '../layouts/MainLayout.vue'
import { useProjectStore } from '@/stores/project'
import type { Project } from '@/api/projects'
import type { UserProfile } from '@/api/user'

/* 侧栏挂载时会拉项目列表，不挡掉就是真去打 localhost:3000。
   这里只关心菜单图标，仓库列表给空即可 */
vi.mock('@/api/projects', () => ({
  getProjects: vi.fn<() => Promise<Project[]>>().mockResolvedValue([]),
  checkRemoteRepo: vi.fn<(...args: unknown[]) => unknown>(),
}))

/* 侧栏挂载时 user store 也会拉一次当前用户资料，同样挡掉，
   避免用例真去连 localhost:3000 */
vi.mock('@/api/user', () => ({
  getUserProfile: vi.fn<() => Promise<UserProfile>>().mockResolvedValue({
    id: 1,
    name: '林远',
    updated_at: '2026-01-01 00:00:00',
  }),
  updateUserProfile: vi.fn<() => Promise<UserProfile>>(),
}))

// 用桩路由而非真实路由表：真实路由的根记录就是 MainLayout，直接挂载
// MainLayout 时它内部的 RouterView 处于 depth 0，会再渲染一次 MainLayout，
// 菜单项翻倍。这里只关心侧栏，给桩即可隔离。
//
// 桩必须把 8 个菜单路由名都注册上：MainLayout 用 router.resolve 按名字取
// meta.title 当菜单文字（见那边的注释），名字查不到会直接抛错，不是渲染空标题
// 状态示例页已从侧栏移除（保留路由，仅作为演示页面按地址访问）
const stub = { template: '<div />' }

const MENU_ROUTES = [
  { path: '/overview', name: 'overview' },
  { path: '/projects/:id', name: 'detail' },
  { path: '/projects/:id/plan', name: 'plan' },
  { path: '/projects/:id/git', name: 'git' },
  { path: '/projects/:id/report', name: 'report' },
  { path: '/projects/:id/reminder', name: 'reminder' },
  { path: '/projects/:id/settings', name: 'settings' },
  { path: '/add-project', name: 'add-project' },
  /* 不在侧栏菜单里，但路由同步的逻辑要单独验证：
     /report/:id 的 id 是快照主键，不能被当成项目 id */
  { path: '/report/:id', name: 'report-detail' },
].map((route) => ({ ...route, component: stub, meta: { title: route.name } }))

describe('MainLayout sidebar', () => {
  it('renders a Vant icon for every menu item', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [...MENU_ROUTES, { path: '/:pathMatch(.*)*', component: stub }],
    })
    router.push('/overview')
    await router.isReady()

    const pinia = createPinia()
    const wrapper = mount(MainLayout, { global: { plugins: [router, pinia] } })

    const items = wrapper.findAll('.menu .menu-item')
    expect(items).toHaveLength(8)

    // Vant 的 Icon 不校验 name，写错只会渲染空白、构建也不报错，
    // 所以这里断言图标元素和具体图标类名都真实渲染出来了
    expect(wrapper.findAll('.menu .menu-item .van-icon')).toHaveLength(8)
    expect(wrapper.find('.van-icon-apps-o').exists()).toBe(true)
    expect(wrapper.find('.van-icon-setting-o').exists()).toBe(true)
  })

  it('地址里的项目 id 同步到 store，菜单链接跟着带 id', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: MENU_ROUTES,
    })
    await router.push('/projects/2/plan')
    await router.isReady()

    const pinia = createPinia()
    const store = useProjectStore(pinia)
    store.setCurrentProject(1)

    const wrapper = mount(MainLayout, {
      global: { plugins: [router, pinia] },
    })
    await flushPromises()

    /* 直接打开深链接时 store 可能还停在上次的项目，MainLayout 负责按地址校正 */
    expect(store.currentProjectId).toBe(2)

    const hrefs = wrapper.findAll('.menu .menu-item').map((item) => item.attributes('href'))
    expect(hrefs).toContain('/projects/2/plan')
    expect(hrefs).toContain('/projects/2/git')
    expect(hrefs).toContain('/projects/2/settings')
    /* 总览是跨项目的，不该带 id */
    expect(hrefs).toContain('/overview')
  })

  it('报告详情的 id 是快照主键，不写进当前项目', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: MENU_ROUTES,
    })
    await router.push('/report/28')
    await router.isReady()

    const pinia = createPinia()
    const store = useProjectStore(pinia)
    store.setCurrentProject(3)

    mount(MainLayout, { global: { plugins: [router, pinia] } })
    await flushPromises()

    /* 28 是 snapshots 表主键，不是项目 id。同步逻辑必须按路由名排除这一页 */
    expect(store.currentProjectId).toBe(3)
  })
})
