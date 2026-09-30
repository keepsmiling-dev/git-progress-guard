<template>
  <div class="layout">
    <!-- 左侧栏：从顶到底 -->
    <aside class="sidebar">
      <div class="sidebar-header">进度哨兵</div>

      <div class="sidebar-body">
        <div class="group-title">工作空间</div>

        <nav class="menu">
          <RouterLink v-for="item in menu" :key="item.path" :to="item.path" class="menu-item">
            <van-icon :name="item.icon" class="menu-item-icon" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="divider"></div>

        <div class="group-title">仓库</div>

        <div class="repo-list">
          <div
            v-for="repo in repos"
            :key="repo"
            class="repo-item"
            :class="{ 'repo-item--active': repo === selectedRepo }"
            @click="selectedRepo = repo"
          >
            <span class="repo-dot"></span>
            <span class="repo-name">{{ repo }}</span>
          </div>
        </div>
      </div>

      <div class="divider"></div>

      <!-- 侧栏底部用户信息，固定贴底 -->
      <footer class="user-bar">
        <span class="user-name">林远</span>
        <span class="user-sep">·</span>
        <span class="user-workspace">个人工作空间</span>
      </footer>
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
          <div class="avatar">哨</div>
        </div>
      </header>

      <div class="content">
        <RouterView />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
// 模板里写 <van-icon>，导入名必须能被 camelCase/PascalCase 匹配到，
// 所以别名为 VanIcon（导入 Icon 的话匹配不上 "van-icon"）
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'

interface MenuItem {
  path: string
  label: string
  icon: string
}

const menu: MenuItem[] = [
  { path: '/overview', label: '项目总览', icon: 'apps-o' },
  { path: '/detail', label: '项目详情', icon: 'orders-o' },
  { path: '/plan', label: '项目计划', icon: 'todo-list-o' },
  { path: '/git', label: 'Git 审查', icon: 'cluster-o' },
  { path: '/report', label: '审查报告', icon: 'records-o' },
  { path: '/reminder', label: '提醒', icon: 'bell' },
  { path: '/settings', label: '设置', icon: 'setting-o' },
  { path: '/add-project', label: '添加项目', icon: 'plus' },
  { path: '/status-example', label: '状态示例', icon: 'info-o' },
]

const repos = ['Atlas 工作台', 'Moonlight API', 'UI 组件库']

// 占位选中态：M1 未接后端，先本地维护，默认选中第一个
const selectedRepo = ref(repos[0])

const route = useRoute()

const currentTitle = computed(
  () => menu.find((item) => item.path === route.path)?.label ?? '',
)

// 占位数据，M1 未接后端，时区写死
const timezone = 'Asia/Shanghai'
const today = new Date().toLocaleDateString('zh-CN')
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
  color: #E4EEF8;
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

    // vue-router 自动添加，命中当前路由
    &.router-link-active {
      color: $color-primary;
      font-weight: 600;
      background: $color-primary-light;

      // 图标显式跟随主色。这里必须写全类名，不能写成 &-icon：
      // 此处的 & 是 .menu-item.router-link-active，拼接会得到
      // .menu-item.router-link-active-icon。
      // .van-icon 本身不设 color，靠 currentColor 继承也已经是主色；
      // 这里写明是为了不依赖 Vant 内部实现细节
      .menu-item-icon {
        color: $color-primary;
      }
    }

    // 图标基础色与文字保持一致；& 在此层是 .menu-item，
    // &-icon 拼出的正是 .menu-item-icon。高亮态由上面的
    // .menu-item.router-link-active .menu-item-icon 覆盖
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
}

/* 侧栏底部用户信息 */
.user-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  padding: 12px $content-padding;
  font-size: 12px;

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

/* ---------- 右侧内容区 ---------- */
.main {
  display: flex;
  flex: 1;
  flex-direction: column;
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
  min-height: 0;
  padding: $content-padding;
  /* 唯一的滚动容器：内容区内部放不下时（.content-inner 撑到
     $content-min-height）由这里滚，.layout 与 body 都不滚 */
  overflow-y: auto;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃固定视口，改为整页滚动 ---------- */
/* 仅窄屏这条还保留「整页滚动」。窄屏下两栏改为上下堆叠、高度由内容撑开，
   内容总高通常超过一屏，交给浏览器窗口滚比挤在一个小滚动区里好用 */
/* 必须同时放松 .layout。它现在是 height: 100vh + overflow: hidden，
   只把 .content 改成 height: auto 的话，多出来的内容会被 .layout 裁掉，
   页面照样滚不动 */
@media (max-width: $breakpoint-lg) {
  .layout {
    /* 不再锁死视口高度，文档有多高就多高，滚动交给浏览器窗口 */
    height: auto;
    min-height: 100vh;
    overflow: visible;
  }

  .content {
    /* 高度交由内容决定 */
    height: auto;
  }
}
</style>
