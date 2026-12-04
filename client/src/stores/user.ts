/* 当前用户的展示信息（姓名）。侧栏底部和编辑弹窗共用这一份。
   侧栏里的「个人工作空间」是固定的工作空间名称，不属于用户资料，不在这里。

   数据源：PUT /api/user/profile 落库（server/src/routes/user.ts），
   数据库是唯一真相。localStorage 只作为首屏兜底缓存——后端没启动或
   请求失败时先显示上次看到的姓名，不让侧栏空着；接口成功后再以响应为准覆盖。 */

import { ref } from 'vue'
import { defineStore } from 'pinia'
import { getUserProfile, updateUserProfile } from '@/api/user'

/* 后端不可用时首屏显示的默认值，和 db.ts 里的初始数据一致 */
const DEFAULT_NAME = '林远'

/* 只缓存展示用的姓名，不缓存任何凭据 */
const CACHE_KEY = 'gpg.user-name'

function readCachedName(): string {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    /* 空串 / 纯空白当作没存过：侧栏不能出现一个看不到名字的空位 */
    if (raw !== null && raw.trim() !== '') return raw.trim()
  } catch {
    /* 隐私模式 / 非浏览器环境里 localStorage 可能直接抛错 */
  }
  return DEFAULT_NAME
}

function writeCachedName(name: string): void {
  try {
    localStorage.setItem(CACHE_KEY, name)
  } catch {
    /* 缓存写不进去只影响下次首屏，本次以接口结果为准，不向调用方报错 */
  }
}

export const useUserStore = defineStore('user', () => {
  const name = ref(readCachedName())
  const loading = ref(false)

  /* 页面启动时拉一次库里的姓名。失败不抛：侧栏是常驻布局，
     一个请求失败只该让姓名退回缓存值，不能影响菜单和内容区 */
  async function fetchProfile(): Promise<void> {
    loading.value = true
    try {
      const profile = await getUserProfile()
      name.value = profile.name
      writeCachedName(profile.name)
    } catch (err) {
      console.error('加载用户资料失败：', err instanceof Error ? err.message : String(err))
    } finally {
      loading.value = false
    }
  }

  /* 保存姓名。请求失败时原样把错误抛给调用方（弹窗显示原因并保持打开），
     内存和缓存都只在接口成功后才更新，不会出现「界面显示已保存、刷新又变回去」。 */
  async function updateName(next: string): Promise<string> {
    const profile = await updateUserProfile({ name: next.trim() })
    name.value = profile.name
    writeCachedName(profile.name)
    return profile.name
  }

  return { name, loading, fetchProfile, updateName }
})
