import { describe, it, expect } from 'vitest'

import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import MainLayout from '../layouts/MainLayout.vue'

// 用桩路由而非真实路由表：真实路由的根记录就是 MainLayout，直接挂载
// MainLayout 时它内部的 RouterView 处于 depth 0，会再渲染一次 MainLayout，
// 菜单项翻倍。这里只关心侧栏，给桩即可隔离。
//
// 桩必须把 9 个菜单路由名都注册上：MainLayout 用 router.resolve 按名字取
// meta.title 当菜单文字（见那边的注释），名字查不到会直接抛错，不是渲染空标题
const stub = { template: '<div />' }

const MENU_ROUTES = [
  { path: '/overview', name: 'overview' },
  { path: '/projects/:id', name: 'detail' },
  { path: '/plan', name: 'plan' },
  { path: '/git', name: 'git' },
  { path: '/report', name: 'report' },
  { path: '/reminder', name: 'reminder' },
  { path: '/settings', name: 'settings' },
  { path: '/add-project', name: 'add-project' },
  { path: '/status-example', name: 'status-example' },
].map((route) => ({ ...route, component: stub, meta: { title: route.name } }))

describe('MainLayout sidebar', () => {
  it('renders a Vant icon for every menu item', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [...MENU_ROUTES, { path: '/:pathMatch(.*)*', component: stub }],
    })
    router.push('/overview')
    await router.isReady()

    const wrapper = mount(MainLayout, { global: { plugins: [router] } })

    const items = wrapper.findAll('.menu .menu-item')
    expect(items).toHaveLength(9)

    // Vant 的 Icon 不校验 name，写错只会渲染空白、构建也不报错，
    // 所以这里断言图标元素和具体图标类名都真实渲染出来了
    expect(wrapper.findAll('.menu .menu-item .van-icon')).toHaveLength(9)
    expect(wrapper.find('.van-icon-apps-o').exists()).toBe(true)
    expect(wrapper.find('.van-icon-info-o').exists()).toBe(true)
  })
})
