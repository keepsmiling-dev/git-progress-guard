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

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: MainLayout,
    children: [
      /* 重定向这条不会成为当前路由（走完就落到 overview），
         所以不给 title */
      { path: '', redirect: '/overview' },
      {
        path: 'overview',
        name: 'overview',
        component: () => import('@/views/OverviewView.vue'),
        meta: { title: '项目总览' },
      },
      {
        /* 项目详情是唯一「按项目进」的页面，地址里带项目 id。
           其余页面（计划 / Git / 审查 / 提醒 / 设置）从 project store
           读当前项目，地址不带 id，见 stores/project.ts */
        path: 'projects/:id',
        name: 'detail',
        component: () => import('@/views/DetailView.vue'),
        meta: { title: '项目详情' },
      },
      {
        path: 'plan',
        name: 'plan',
        component: () => import('@/views/PlanView.vue'),
        meta: { title: '项目计划' },
      },
      {
        path: 'git',
        name: 'git',
        component: () => import('@/views/GitView.vue'),
        meta: { title: 'Git 审查' },
      },
      {
        /* 审查历史列表。菜单默认落到这一页，点列表项再进单次报告 */
        path: 'report',
        name: 'report',
        component: () => import('@/views/ReportView.vue'),
        meta: { title: '审查历史' },
      },
      {
        /* 单次审查报告详情，地址里带快照 id（snapshots 表主键），
           例如 /report/28。M2 还没有 reviews 表数据，详情页内容仍是占位 */
        path: 'report/:id',
        name: 'report-detail',
        component: () => import('@/views/ReportDetailView.vue'),
        meta: { title: '审查报告' },
      },
      {
        path: 'reminder',
        name: 'reminder',
        component: () => import('@/views/ReminderView.vue'),
        meta: { title: '提醒' },
      },
      {
        path: 'settings',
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
        path: 'status-example',
        name: 'status-example',
        component: () => import('@/views/StatusExampleView.vue'),
        meta: { title: '状态示例' },
      },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

export default router
