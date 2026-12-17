<template>
  <div class="layout">
    <!-- 左侧栏：从顶到底 -->
    <aside class="sidebar">
      <div class="sidebar-header">进度哨兵</div>

      <div class="sidebar-body">
        <div class="group-title">工作空间</div>

        <nav class="menu">
          <RouterLink
            v-for="item in menu"
            :key="item.name"
            :to="{ name: item.name, params: item.params }"
            class="menu-item"
            :class="{ 'menu-item--active': isMenuActive(item.name) }"
          >
            <van-icon :name="item.icon" class="menu-item-icon" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="divider"></div>

        <div class="group-title">仓库</div>

        <div class="repo-list">
          <div
            v-for="project in projects"
            :key="project.id"
            class="repo-item"
            :class="{ 'repo-item--active': project.id === currentProjectId }"
            @click="openProject(project.id)"
          >
            <!-- 停用项目的状态点变灰：绿点代表「正在监控」，
                 项目停了还亮着绿点会和详情页的「已停用」自相矛盾 -->
            <span class="repo-dot" :class="{ 'repo-dot--disabled': project.enabled !== 1 }"></span>
            <span class="repo-name">{{ project.name }}</span>
          </div>

          <!-- 空态：等列表至少拉过一次再判断，否则挂载瞬间会先闪一下「暂无仓库」。
               加载失败时不给「暂无仓库」——那会让人以为库里真没项目 -->
          <div v-if="repoLoaded && projects.length === 0" class="repo-empty">
            {{ repoError ? '仓库加载失败' : '暂无仓库' }}
          </div>
        </div>
      </div>

      <div class="divider"></div>

      <!-- 侧栏底部用户信息，固定贴底。点击打开编辑弹窗 -->
      <button type="button" class="user-bar" title="编辑姓名" @click="showEditPopup = true">
        <span class="user-name">{{ userName }}</span>
        <span class="user-sep">·</span>
        <!-- 工作空间名是固定的，不属于用户资料，不可编辑 -->
        <span class="user-workspace">个人工作空间</span>
        <van-icon name="edit" class="user-edit-icon" />
      </button>
    </aside>

    <!-- 右侧内容区 -->
    <div class="main">
      <header class="topbar">
        <div class="breadcrumb">
          <span class="breadcrumb-root">工作空间</span>
          <span class="breadcrumb-sep">/</span>
          <span class="breadcrumb-current">{{ currentTitle }}</span>
        </div>

        <div class="topbar-right">
          <span class="topbar-meta">{{ today }}</span>
          <span class="topbar-meta">{{ timezone }}</span>
          <div class="avatar">{{ avatarText }}</div>
        </div>
      </header>

      <div class="content">
        <RouterView />
      </div>
    </div>

    <!-- 移动端底部导航。只在 ≤ $breakpoint-md 显示，桌面端由 CSS 隐藏，
         桌面布局（左侧栏 + 内容区）不受影响。
         加 route：点击时自己 push，并且按当前路由高亮——不用手写 active -->
    <van-tabbar class="tabbar" route fixed safe-area-inset-bottom>
      <van-tabbar-item
        v-for="tab in tabs"
        :key="tab.name"
        :to="{ name: tab.name, params: tab.params }"
        :icon="tab.icon"
      >
        {{ tab.label }}
      </van-tabbar-item>
    </van-tabbar>

    <!-- 编辑姓名。弹窗自己读写 user store，保存后侧栏文字即时刷新 -->
    <ProfileEditModal v-model:show="showEditPopup" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { Icon as VanIcon, Tabbar as VanTabbar, TabbarItem as VanTabbarItem } from 'vant'
import 'vant/es/icon/style/index'
import 'vant/es/tabbar/style/index'
import 'vant/es/tabbar-item/style/index'

import { useProjectStore } from '@/stores/project'
import { useUserStore } from '@/stores/user'
import ProfileEditModal from '@/components/user/ProfileEditModal.vue'
import { DEFAULT_TIMEZONE, isValidTimezone } from '@/utils/cron'
import { zoneDateTime } from '@/utils/datetime'

/* 菜单项：路由名 + 图标。显示的文字不写在这里，统一从路由的 meta.title 取
   （router/index.ts）——侧栏和面包屑说的是同一件事，两边各存一份中文，
   改一处漏一处不会报错，只会让两个地方说法不一致。

   projectScoped：地址带 /projects/:id。id 在渲染时按当前项目补（见 menu），
   总览和添加项目是跨项目的，不带 */
interface MenuItem {
  name: string
  icon: string
  projectScoped?: boolean
}

const MENU_DEFS: MenuItem[] = [
  { name: 'overview', icon: 'apps-o' },
  { name: 'detail', icon: 'orders-o', projectScoped: true },
  { name: 'plan', icon: 'todo-list-o', projectScoped: true },
  { name: 'git', icon: 'cluster-o', projectScoped: true },
  { name: 'report', icon: 'records-o', projectScoped: true },
  { name: 'reminder', icon: 'bell', projectScoped: true },
  { name: 'settings', icon: 'setting-o', projectScoped: true },
  { name: 'add-project', icon: 'plus' },
]

/* 底部导航的 4 项。label 比侧栏短（「总览」而非 meta.title 的「项目总览」）：
   手机上一行要塞 4 个 Tab，位置是固定的窄，所以这里另写一份短标签，
   不从 meta.title 取。图标与侧栏同一套，同一个页面在两处导航里图形一致 */
interface TabItem {
  name: string
  icon: string
  label: string
  projectScoped?: boolean
}

const TAB_DEFS: TabItem[] = [
  { name: 'overview', icon: 'apps-o', label: '总览' },
  { name: 'plan', icon: 'todo-list-o', label: '计划', projectScoped: true },
  { name: 'git', icon: 'cluster-o', label: 'Git', projectScoped: true },
  { name: 'settings', icon: 'setting-o', label: '设置', projectScoped: true },
]

const route = useRoute()
const router = useRouter()

/* ---------- 仓库列表（GET /api/projects） ---------- */
/* 列表和当前项目都放在 store 里：新建项目后由添加页刷新一次，
   侧栏和各个内容页看到的是同一份数据，不用各自再拉、也不会各说各话 */
const projectStore = useProjectStore()
const {
  projects,
  loaded: repoLoaded,
  error: repoError,
  currentProjectId,
} = storeToRefs(projectStore)

/* ---------- 当前用户（姓名） ---------- */
/* 姓名的真相在 user_profile 表，启动时拉一次回填；
   localStorage 只是后端不可用时的首屏兜底（见 stores/user.ts）。
   「个人工作空间」是静态文案，不进 store */
const userStore = useUserStore()
const { name: userName } = storeToRefs(userStore)
const showEditPopup = ref(false)

/* 顶栏头像占位：取用户姓名去掉首尾空白后的第一个字符（中文字取第一个字，
   英文字母转大写）；名称为空或缺失时兜底「用」。跟随 user store，
   编辑姓名保存后自动刷新 */
const avatarText = computed(() => {
  const trimmed = userName.value?.trim() ?? ''
  if (trimmed === '') return '用'
  const first = trimmed.charAt(0)
  return /^[a-z]$/i.test(first) ? first.toUpperCase() : first
})

onMounted(() => {
  void projectStore.fetchProjects()
  void userStore.fetchProfile()
})

/* 点仓库 = 选中它，并进详情页。先写 store 再跳：
   详情页也会按地址里的 id 校正一次，两边落到同一个值；
   但先写一步能让跳转期间侧栏高亮不闪 */
function openProject(id: number): void {
  projectStore.setCurrentProject(id)
  router.push({ name: 'detail', params: { id } })
}

/* 路由 -> 当前项目。地址里有 id 时以 URL 为准，把它写回 store，
   这样复制链接换浏览器打开、或从侧栏点进来，全局状态都跟着地址走。
   报告详情（/report/:id）的 id 是快照主键，不是项目 id，必须排除——
   否则打开一份报告会把「当前项目」改成快照编号。

   两个来源都监听：路由名决定这个 id 是不是项目 id，参数值决定要不要同步 */
watch(
  [() => route.name, () => route.params.id],
  ([name, raw]) => {
    if (name === 'report-detail') return

    const id = Number(raw)
    if (Number.isInteger(id) && id > 0) {
      projectStore.setCurrentProject(id)
    }
  },
  { immediate: true },
)

/* 补上显示文字。这里按名字查路由表，不能用 route.meta——菜单要的是「别的
   路由」的标题，不是当前路由的。名字写错时 resolve 直接抛错（消息是
   "No match for ..."），不是返回一条空路由，这里不兜底：
   写错的名字是配置错误，当场炸出来比侧栏静默少一行好查。

   写成 computed 是因为项目相关菜单的 id 跟着当前项目走：
   MENU_DEFS 只存路由名和图标，id 在每次渲染时补 */
const menu = computed(() =>
  MENU_DEFS.map((item) => {
    const params = item.projectScoped ? { id: currentProjectId.value } : undefined
    return {
      ...item,
      params,
      label: router.resolve({ name: item.name, params }).meta.title ?? '',
    }
  }),
)

/* 底部导航同样按当前项目补 id */
const tabs = computed(() =>
  TAB_DEFS.map((tab) => ({
    ...tab,
    params: tab.projectScoped ? { id: currentProjectId.value } : undefined,
  })),
)

/* 高亮按路由名判，不看路径。/projects/2 是 /projects/2/plan 的字符串前缀，
   用路径匹配会把「项目详情」一起点亮。报告详情是列表页的子页面，
   打开它时让「审查历史」保持高亮 */
function isMenuActive(name: string): boolean {
  if (name === 'report') {
    return route.name === 'report' || route.name === 'report-detail'
  }
  return route.name === name
}

/* 面包屑。按 meta.title 取，不看 route.path——
   /projects/:id 这种带参数的路由，path 和菜单里写的对不上 */
const currentTitle = computed(() => route.meta.title ?? '')

/* 顶栏日期和时区跟着当前项目走，和页面内容保持同一口径（铁律 9）。
   设置页保存时区后会同步 store，这里自动更新，不留在旧项目对象上 */
const timezone = computed(() => {
  const raw =
    projectStore.projects.find((item) => item.id === currentProjectId.value)?.timezone?.trim() ??
    ''
  return raw !== '' && isValidTimezone(raw) ? raw : DEFAULT_TIMEZONE
})
const today = computed(() => {
  const parts = zoneDateTime(new Date(), timezone.value)
  const month = String(parts.month).padStart(2, '0')
  const day = String(parts.day).padStart(2, '0')
  return `${parts.year}/${month}/${day}`
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 外层锁死视口高度：滚动只发生在 .content，侧栏与顶栏始终不动。
   100vh 在移动端地址栏收起/展开时与可视高度不一致，dvh 跟随可视视口；
   不支持的浏览器忽略后一条，保留 100vh */
.layout {
  display: flex;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  color: #e4eef8;
}

/* ---------- 左侧栏 ---------- */
.sidebar {
  display: flex;
  flex: 0 0 $sidebar-width;
  flex-direction: column;
  background: $color-bg-sidebar;
  border-right: 1px solid $color-border;

  &-header {
    display: flex;
    align-items: center;
    flex: 0 0 $topbar-height;
    padding: 0 $content-padding;
    font-size: 16px;
    font-weight: 600;
    color: $color-text-primary;
    border-bottom: 1px solid $color-border;
  }

  &-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    /* 唯一的滚动容器：视口过矮时整块 body 滚动，footer 固定贴底不被挤掉 */
    overflow-y: auto;
  }
}

/* 分组标题：工作空间 / 仓库 */
.group-title {
  padding: 16px $content-padding 8px;
  font-size: 12px;
  color: $color-text-secondary;
}

.menu {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  padding-bottom: 8px;

  &-item {
    display: flex;
    align-items: center;
    gap: 8px;
    /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
    height: 44px;
    /* 左右各留 8px 给高亮块，内边距补齐后文字仍对齐到 $content-padding */
    margin: 0 8px;
    padding: 0 ($content-padding - 8px);
    color: $color-text-regular;
    text-decoration: none;
    border-radius: 6px;

    &:hover {
      background: $color-hover-bg;
    }

    // 按 route.name 加的高亮类（见 script 的 isMenuActive）。
    // 不用 vue-router 自动加的 router-link-active：它按路由路径匹配，
    // /projects/2 会把 /projects/2/plan 那一条也点亮
    &--active {
      color: $color-primary;
      font-weight: 600;
      background: $color-primary-light;

      // 图标显式跟随主色。这里必须写全类名，不能写成 &-icon：
      // 此处的 & 是 .menu-item.menu-item--active，拼接会得到
      // .menu-item.menu-item--active-icon。
      // .van-icon 本身不设 color，靠 currentColor 继承也已经是主色；
      // 这里写明是为了不依赖 Vant 内部实现细节
      .menu-item-icon {
        color: $color-primary;
      }
    }

    // 图标基础色与文字保持一致；& 在此层是 .menu-item，
    // &-icon 拼出的正是 .menu-item-icon。高亮态由上面的
    // .menu-item.menu-item--active .menu-item-icon 覆盖
    &-icon {
      flex: 0 0 auto;
      font-size: 16px;
      color: $color-text-regular;
    }
  }
}

/* 工作空间与仓库之间的分割线，两端内缩不顶到侧栏边缘 */
.divider {
  margin: 0 $content-padding;
  border-top: 1px solid $color-border;
}

.repo-list {
  padding: 0 $content-padding 8px;
}

.repo-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  line-height: 44px;
  color: $color-text-regular;
  cursor: pointer;

  // 选中项文字变主色。小方块用 background 上色，不随 color 变化
  &--active {
    color: $color-primary;
  }
}

/* 不能用 &-dot 挂在 .repo-item 下：& 会拼成 .repo-item-dot，
   与 .repo-dot 不是同一个选择器，所以保持独立类名 */
.repo-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  background: $color-repo-dot;
  border-radius: 2px;

  /* 停用项目：绿点换灰点。用 text-disabled 这一档最浅的灰——
     停用是「不工作了」，但项目还在列表里，不能淡到看不见 */
  &--disabled {
    background: $color-text-disabled;
  }
}

/* 空态 / 加载失败。它不是可点项，不占 44px 触控行高 */
.repo-empty {
  padding: 4px 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* 侧栏底部用户信息。用 <button> 而不是 div：可点击、可键盘聚焦，
   读屏也会把它念成一个按钮 */
.user-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  width: 100%;
  min-height: 44px;
  padding: 0 $content-padding;
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  background: none;
  border: 0;
  cursor: pointer;

  &:hover {
    background: $color-hover-bg;
  }

  &:focus-visible {
    outline: 2px solid $color-primary;
    /* 负偏移：侧栏贴边，向外画会被裁掉 */
    outline-offset: -2px;
  }

  // 类名是 .user-* 而非 .user-bar-*，拼不出 &-name，只能后代嵌套。
  // 这三个都是 .user-bar 的直接子元素，视觉效果不变
  .user-name {
    color: $color-text-primary;
    font-weight: 600;
  }

  .user-sep {
    color: $color-text-disabled;
  }

  .user-workspace {
    color: $color-text-secondary;
  }
}

/* 编辑图标推到最右，提示这一行可以点 */
.user-edit-icon {
  margin-left: auto;
  font-size: 14px;
  color: $color-text-disabled;
}

/* ---------- 右侧内容区 ---------- */
.main {
  display: flex;
  flex: 1;
  flex-direction: column;
  /* 顶栏 + 内容区撑满 .layout，内容区才有确定高度可滚 */
  height: 100%;
  min-width: 0;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 $topbar-height;
  padding: 0 $content-padding;
  border-bottom: 1px solid $color-border;

  &-right {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  &-meta {
    font-size: 13px;
    color: $color-text-secondary;
  }
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;

  // 根节点「工作空间」
  &-root {
    color: $color-text-secondary;
  }

  // 分隔符
  &-sep {
    color: $color-text-disabled;
  }

  // 当前页面名
  &-current {
    color: $color-text-primary;
    font-weight: 600;
  }
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  font-size: 13px;
  color: $color-text-regular;
  background: $color-hover-bg;
  border-radius: 50%;
}

.content {
  flex: 1;
  /* min-height: 0 不能省：不加的话自动最小高度等于内容高度，
     内容一多就把 .main 顶高，overflow-y 永远不触发 */
  min-height: 0;
  padding: $content-padding;
  /* 唯一的滚动容器：内容超出时由这里滚，.layout 与 body 都不滚。
     各页面的窄屏规则只负责把两栏堆叠、把卡片高度交还内容，
     不需要（也不能）再放开 .layout 的高度 */
  overflow-y: auto;
}

/* ---------- 底部导航 ---------- */
/* 桌面端整块隐藏：桌面是「左侧栏 + 内容区」，底部导航不该出现。
   这里靠 CSS 而不是 v-if 切换显示，和 CLAUDE.md 第六点五节
   「同一套组件，靠媒体查询切换显示」保持一致 */
.tabbar {
  display: none;

  /* 颜色从 variables.scss 取，不跟着 Vant 默认的蓝/黑走。
     这两个是 Vant 自己声明的变量，覆盖在根元素上即可，
     不用去改 .van-tabbar-item 的样式 */
  --van-tabbar-item-active-color: #{$color-primary};
  --van-tabbar-item-text-color: #{$color-text-regular};
  --van-border-color: #{$color-border};
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 侧栏整体隐藏，导航改由底部 Tab 承担 */
  .sidebar {
    display: none;
  }

  /* 侧栏 display: none 后 .main 自然占满全宽，不用再写宽度规则 */
  .tabbar {
    display: flex;
  }

  /* 顶栏左右内边距跟着内容区一起降到 16px。
     不跟着改的话，面包屑在 24px、下面的内容在 16px，整页左侧会出现
     一条 8px 的错位——顶栏高度不变，只收窄左右 */
  .topbar {
    padding: 0 $content-padding-mobile;
  }

  /* 面包屑只留当前页名：「工作空间 / 项目总览」→「项目总览」。
     前缀和分隔符一起隐藏，剩下的「项目总览」正好接替了
     「我在哪一页」这个信息，层级关系在窄屏上没那么重要

     这里是 display: none 而不是 v-if：两者都只是不显示，但 v-if 要靠 JS
     判断一次屏宽（又多一份「当前是不是移动端」的状态，和 CSS 各说各话），
     拖窗口或转屏时还得自己监听 resize。CSS 交给媒体查询一次说清 */
  .breadcrumb-root,
  .breadcrumb-sep {
    display: none;
  }

  /* 日期和时区：窄屏上这两条和面包屑抢同一行，加起来约 170px。
     代价小、收益明确——要精确日期下面各页的卡片里都有 */
  .topbar-meta {
    display: none;
  }

  .content {
    /* 桌面 24px 在窄屏太占地方，换 16px */
    padding: $content-padding-mobile;
    // 底部的 tabbar 是 position: fixed，不占文档流，会盖住内容末尾。
    // 把「tabbar 高度 + 安全区」补成下内边距，最后一行才滚得出来。
    // 高度读 Vant 的变量而不是写死 50px：Vant 改高度这里跟着走
    padding-bottom: calc(
      #{$content-padding-mobile} + var(--van-tabbar-height, 50px) + env(safe-area-inset-bottom)
    );
  }
}
</style>
