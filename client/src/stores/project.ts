/* 全局的「当前项目」。项目相关页面的 id 以地址里的 /projects/:id 为准，
   这个 store 是地址之外的共享镜像：侧栏用它拼接各菜单的 URL，
   跨项目的页面（总览 / 添加项目）用它记住「上次在哪个项目」。

   MainLayout 监听路由参数，把地址里的 id 写回这里；页面组件读路由参数，
   不依赖 store 是否已经同步。这样复制链接直接打开也能落到正确的项目。 */
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { getProjects, type Project } from '@/api/projects'

/* 刷新后还能接着看上次选中的仓库。存的是 id 而不是下标：
   项目列表的排序会变，下标换位置就指到别的项目上了 */
const STORAGE_KEY = 'gpg.current-project-id'

function readStoredId(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    /* 隐私模式 / 非浏览器环境里 localStorage 可能直接抛错。
       读不到就当没存过，回退到默认值 */
    return null
  }
}

export const useProjectStore = defineStore('project', () => {
  /* 侧栏渲染用的项目列表。另外几个页面（Git / 审查历史）只借它取项目名，
     不另外再拉一次 */
  const projects = ref<Project[]>([])
  const loading = ref(false)
  /* 是否已经拉过一次。侧栏用它区分「还没加载」和「确实没有项目」，
     否则挂载瞬间会先闪一下「暂无仓库」 */
  const loaded = ref(false)
  const error = ref('')

  /* 列表是异步来的，首屏没有东西可选，先给 1。fetchProjects 回来发现
     这个 id 不在列表里（新库、项目被删）时会退到第一个项目。
     localStorage 里有值时优先用它，刷新页面不会跳回项目 1 */
  const currentProjectId = ref<number>(readStoredId() ?? 1)

  const currentProject = computed(
    () => projects.value.find((item) => item.id === currentProjectId.value) ?? null,
  )

  function setCurrentProject(id: number): void {
    /* 路由参数是字符串拼过来的，DetailView 会在调用前转成数字，
       这里再挡一次非法值：NaN 写进接口路径会变成 /projects/NaN */
    if (!Number.isInteger(id) || id <= 0) return
    if (currentProjectId.value === id) return

    currentProjectId.value = id
    try {
      localStorage.setItem(STORAGE_KEY, String(id))
    } catch {
      /* 存不下只影响下次刷新，当前这次选择照常生效 */
    }
  }

  /* 某个项目改过之后，把列表里的那一行换成接口返回的新值。
     不重拉整个列表：调用方手里已经有 PUT 的完整响应。
     Git 审查页保存定时配置后靠它同步——只改页面本地状态的话，
     离开再回来会读到 store 里的旧行，重新打开抽屉会显示旧计划，
     保存还会把新配置覆盖回去 */
  function updateProjectInList(updated: Project): void {
    const index = projects.value.findIndex((item) => item.id === updated.id)
    if (index === -1) return
    projects.value[index] = updated
  }

  /* 拉项目列表。失败不抛：侧栏是每个页面都在的常驻布局，
   一个请求失败只该让仓库那一段显示失败，不能影响菜单和内容区 */
  async function fetchProjects(): Promise<void> {
    loading.value = true
    try {
      const list = await getProjects()
      projects.value = list
      error.value = ''

      /* 存着的 id 已经不在列表里（项目被删、换了库、第一次打开）时
         退到第一个项目。列表为空就不动它：这时没有可选的项目，
         1 只是个占位值，等建出第一个项目后会被修正 */
      const first = list[0]
      if (first !== undefined && !list.some((item) => item.id === currentProjectId.value)) {
        setCurrentProject(first.id)
      }
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
      console.error('加载项目列表失败：', error.value)
    } finally {
      loading.value = false
      loaded.value = true
    }
  }

  return {
    projects,
    loading,
    loaded,
    error,
    currentProjectId,
    currentProject,
    fetchProjects,
    setCurrentProject,
    updateProjectInList,
  }
})
