import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { routes } from '../router'

/* 这里挂的是真实路由表，根路径会同时挂上 MainLayout 和 OverviewView，
   两边 onMounted 里一共发项目列表 / 总览 / 热力图 / 提醒 / 里程碑 / 任务
   六个请求。不挡掉的话用例会真去打 localhost:3000：本地后端没起时日志里是
   一串「加载项目列表失败：fetch failed」，CI 的隔离环境里还可能一直挂在
   连接上。用例只断言页面标题，数据一律给空 */
const EMPTY_RESPONSES: Array<[RegExp, unknown]> = [
  /* 这条必须排在通用 /api/projects 前面 */
  [/\/api\/projects\/overview/, { projects: [], recent_reviews: [] }],
  [/\/api\/user\/profile/, { id: 1, name: '林远', updated_at: '2026-01-01 00:00:00' }],
  [/\/api\/heatmap/, { days: [], projects: [] }],
  [/\/api\/reminders/, { reminders: [], counts: { pending: 0, resolved: 0, all: 0 } }],
  [/\/api\/milestones/, { milestones: [] }],          // 里程碑
  [/\/api\/tasks/, { tasks: [] }],                    // 任务
]

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const match = EMPTY_RESPONSES.find(([pattern]) => pattern.test(url))
      return jsonResponse(match?.[1] ?? [])
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('renders the overview page at /', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    router.push('/')
    await router.isReady()

    const pinia = createPinia()
    const wrapper = mount(App, {
      global: {
        plugins: [router, pinia],
        config: {
          errorHandler(err) {
            throw err
          },
        },
      } 
    })

    await flushPromises()   // 等 fetch 的 promise resolve
    await nextTick()       

    // '/' 重定向到 /overview，断言页面标题而不是侧边栏菜单文字
    expect(wrapper.find('h1').text()).toBe('项目总览')
  })
})
