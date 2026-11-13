import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'

/* 页面名字放这里，侧栏菜单和顶栏面包屑都从 meta.title 取（见 MainLayout.vue）。
   以前面包屑是拿 route.path 去菜单里精确匹配，/projects/:id 这种带参数的路由
   匹配不上，面包屑就是空的——所以文字和路由必须是同一份，
   谁也别再去猜「当前是哪个页面」。

   写成可选：布局路由（path: '/'）和重定向那条本来就没有也不需要标题，
   设成必填得给它们硬塞一个。代价是新增路由忘写 title 不会报错，
   只会让面包屑空着——所以加路由时顺手把 title 写上 */
declare module 'vue-router' {
  interface RouteMeta {
    title?: string
  }
}

/* 项目相关的页面统一挂在 /projects/:id 下，项目上下文只从 URL 来。
   单条审查报告是例外：它由快照 id 定位（/report/:id），
   不在项目前缀下——报告自己带着 project_id，和从哪个项目进来无关 */
export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: MainLayout,
    children: [
      /* 根目录落到总览。总览本身是跨项目的，没有 :id */
      { path: '', redirect: '/overview' },
      {
        path: 'overview',
        name: 'overview',
        component: () => import('@/views/OverviewView.vue'),
        meta: { title: '项目总览' },
      },
      {
        path: 'projects/:id',
        name: 'detail',
        component: () => import('@/views/DetailView.vue'),
        meta: { title: '项目详情' },
      },
      {
        path: 'projects/:id/plan',
        name: 'plan',
        component: () => import('@/views/PlanView.vue'),
        meta: { title: '项目计划' },
      },
      {
        path: 'projects/:id/git',
        name: 'git',
        component: () => import('@/views/GitView.vue'),
        meta: { title: 'Git 审查' },
      },
      {
        /* 审查历史列表。菜单默认落到这一页，点列表项再进单次报告 */
        path: 'projects/:id/report',
        name: 'report',
        component: () => import('@/views/ReportView.vue'),
        meta: { title: '审查历史' },
      },
      {
        /* 单次审查报告详情，地址里带快照 id（snapshots 表主键），
           例如 /report/28。刻意不加项目前缀：报告归属由接口校验，
           一个报告地址在哪个项目下打开都是同一份 */
        path: 'report/:id',
        name: 'report-detail',
        component: () => import('@/views/ReportDetailView.vue'),
        meta: { title: '审查报告' },
      },
      {
        path: 'projects/:id/reminder',
        name: 'reminder',
        component: () => import('@/views/ReminderView.vue'),
        meta: { title: '提醒' },
      },
      {
        path: 'projects/:id/settings',
        name: 'settings',
        component: () => import('@/views/SettingsView.vue'),
        meta: { title: '设置' },
      },
      {
        path: 'add-project',
        name: 'add-project',
        component: () => import('@/views/AddProjectView.vue'),
        meta: { title: '添加项目' },
      },
      {
        /* 状态示例本身不依赖具体项目，但统一放进项目前缀下，
           从侧栏进入时 URL 和当前项目保持一致 */
        path: 'projects/:id/status',
        name: 'status-example',
        component: () => import('@/views/StatusExampleView.vue'),
        meta: { title: '状态示例' },
      },
      {
        path: 'not-found',
        name: 'not-found',
        component: () => import('@/views/NotFoundView.vue'),
        meta: { title: '页面不存在' },
      },
      {
        /* 未登记的地址一律落到友好的 404，而不是白屏 */
        path: ':pathMatch(.*)*',
        redirect: '/not-found',
      },
    ],
  },
  {
    /* 打印页刻意不挂 MainLayout：没有侧栏、顶栏和底部导航，
       整页只有报告正文，另存为 PDF 时不会有导航跟着进文件。
       地址里的 id 是 review.id（报告主键），和 GET /api/reviews/:id/export
       一致——不是 /report/:id 的快照 id，别把两者混用 */
    path: '/print/:id',
    name: 'print',
    component: () => import('@/views/PrintView.vue'),
    meta: { title: '打印报告' },
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

/* 地址里的 id 必须是正整数。/projects/abc/plan 这种连请求都发不出去的
   地址在这里就挡掉，别让组件拿 NaN 去拼接口路径。
   数字但项目不存在的 id（/projects/999/plan）放行：各页面会收到
   后端的 404 并在自己的错误态里显示「项目不存在」 */
router.beforeEach((to) => {
  const raw = to.params.id
  if (raw === undefined) return true

  const id = Number(raw)
  if (Number.isInteger(id) && id > 0) return true

  return { name: 'not-found' }
})

export default router
