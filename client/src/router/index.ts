import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: MainLayout,
    children: [
      { path: '', redirect: '/overview' },
      {
        path: 'overview',
        name: 'overview',
        component: () => import('@/views/OverviewView.vue'),
      },
      {
        path: 'detail',
        name: 'detail',
        component: () => import('@/views/DetailView.vue'),
      },
      {
        path: 'plan',
        name: 'plan',
        component: () => import('@/views/PlanView.vue'),
      },
      {
        path: 'git',
        name: 'git',
        component: () => import('@/views/GitView.vue'),
      },
      {
        path: 'report',
        name: 'report',
        component: () => import('@/views/ReportView.vue'),
      },
      {
        path: 'reminder',
        name: 'reminder',
        component: () => import('@/views/ReminderView.vue'),
      },
      {
        path: 'settings',
        name: 'settings',
        component: () => import('@/views/SettingsView.vue'),
      },
      {
        path: 'add-project',
        name: 'add-project',
        component: () => import('@/views/AddProjectView.vue'),
      },
      {
        path: 'status-example',
        name: 'status-example',
        component: () => import('@/views/StatusExampleView.vue'),
      },
    ],
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

export default router
