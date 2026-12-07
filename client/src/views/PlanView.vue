<template>
  <!-- 项目计划页。本组件只管标题区、Tab 栏和「当前该渲染哪个 Tab」，
       三个 Tab 的内容各自封装在 components/plan/ 下的一个组件里，
       接口调用也在各自的组件里。

       页头两个按钮做的是同一件事：把任务 Tab 切到前台，
       再经 ref 调它 defineExpose 出来的开弹窗方法
       （见 handleCreateTask / handleCreateMilestone） -->

  <div class="plan">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐。
           和 OverviewView 的 .page-header-row 同一套结构 -->
      <div class="page-header-row">
        <h1 class="page-title">项目计划</h1>

        <div class="page-header-actions">
          <!-- 两个弹窗都在 TasksMilestonesTab 里（表单要刷新的是那个 Tab 的表），
               这里只负责把对应的那个喊出来 -->
          <button type="button" class="btn btn--ghost" @click="handleCreateMilestone">
            新建里程碑
          </button>
          <button type="button" class="btn btn--primary" @click="handleCreateTask">新建任务</button>
        </div>
      </div>

      <!-- 第二行：副标题。三段现在是写死的示例文案，
           「仓库」将来来自项目、「计划版本」来自计划快照、
           「最近更新时间」来自项目的 updated_at（CLAUDE.md 铁律 9：
           存 UTC，界面按项目时区展示）。M1 不接后端，先当一个整串 -->
      <p class="page-subtitle">仓库 · 计划版本 · 最近更新时间</p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 下划线是 .tab--active 的 ::after，不是这个容器的 border-bottom。
           容器上那条 1px 灰线是三个 Tab 共用的分割线，贯穿整宽；
           蓝色的激活下划线压在它上面（见 style 里的 bottom: -1px） -->
    <div class="tabs">
      <!-- 内联赋值就够了，不包一层具名函数：这里没有分支和跳转，
           只是把 ref 换成被点的那个名字。
           v-for 的 key 用 name 不用 label：label 是会被改的展示文案 -->
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        class="tab"
        :class="{ 'tab--active': activeTab === tab.name }"
        @click="activeTab = tab.name"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- ---------- Tab 内容区 ---------- -->
    <!-- 用 v-if 链而不是 v-show：三个 Tab 的内容是三个独立组件，
           切走就卸载，不留三份 DOM -->
    <div class="tab-panel">
      <!-- 每个 Tab 是一个组件，自己不额外套一层：
           flex 的伸缩和滚动由各组件内部的根元素（.tab-content / .placeholder）负责 -->
      <TasksMilestonesTab
        v-if="activeTab === 'tasks'"
        ref="tasksTab"
        :project-id="projectId"
        :timezone="projectTimezone"
      />
      <!-- 时间线自己拉里程碑和任务两个接口；「查看详情」落到任务与里程碑 Tab，
           因为里程碑的编辑入口在那里 -->
      <TimelineTab
        v-else-if="activeTab === 'timeline'"
        :project-id="projectId"
        :timezone="projectTimezone"
        @view-detail="activeTab = 'tasks'"
      />
      <!-- 最后一条用 v-else 而不是 v-else-if="activeTab === 'changes'"：
           activeTab 的类型是 TabName 这个三值联合，前两个排掉之后
           剩下的必然是 changes。写成 v-else-if 反而多一处会写错的地方。
           变更记录按项目时区分「今天 / 昨天」并展示提交时间（铁律 9） -->
      <ChangeLogTab v-else :project-id="projectId" :timezone="projectTimezone" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useRoute } from 'vue-router'

import ChangeLogTab from '@/components/plan/ChangeLogTab.vue'
import TasksMilestonesTab from '@/components/plan/TasksMilestonesTab.vue'
import TimelineTab from '@/components/plan/TimelineTab.vue'
import { useProjectStore } from '@/stores/project'

/* 页面级项目上下文：从地址的 /projects/:id 取，store 只做兜底。
   任务与里程碑、时间线两个 Tab 各自请求接口，id 以 prop 往下传，
   子组件不再自己去读 store——这一页显示哪个项目由路由决定 */
const route = useRoute()
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* 时间线的日期和「还剩几天」要按项目时区算（铁律 9）。
   项目列表已经由侧栏（MainLayout）拉过一份，这里直接取，不多打一次接口。
   还没拉回来时是 undefined，时间线退回浏览器本地时区 */
const projectTimezone = computed(
  () => projectStore.projects.find((item) => item.id === projectId.value)?.timezone,
)

/* Tab 名用英文标识符存、中文放 label，界面只展示 label
   （同 CLAUDE.md 铁律 10 的做法：值用英文，界面映射中文）。
   不直接拿中文当判断条件——文案一改，比较就静默失效 */
type TabName = 'tasks' | 'timeline' | 'changes'

interface PlanTab {
  name: TabName
  label: string
}

const tabs: PlanTab[] = [
  { name: 'tasks', label: '任务与里程碑' },
  { name: 'timeline', label: '时间线' },
  { name: 'changes', label: '变更记录' },
]

/* 默认停在第一个 Tab。这里只有界面状态，不进 Pinia——
   刷新即重置是合理的，也不需要跨页面共享 */
const activeTab = ref<TabName>('tasks')

/* 拿 TasksMilestonesTab 的实例，只为了调它 defineExpose 出来的两个开弹窗方法。
   不把 showForm 那些布尔值提到这里存：它们只被弹窗自己用，
   提上来等于把属于 Tab 的状态搬进页面，父子之间多来回传一次，
   而除了这两个方法之外没有别的东西需要穿过这条线 */
const tasksTab = ref<InstanceType<typeof TasksMilestonesTab> | null>(null)

/* 两个按钮共用的前半段：切回任务 Tab，等它挂出来。
   抽出来是因为两个入口的这段一模一样：复制成两份的话，
   下次动「切 Tab」这段就得记着改两处，而漏掉一处不会报错，
   只是人在「时间线」时点那个按钮静默无反应 */
async function focusTasksTab(): Promise<void> {
  /* 先切回任务 Tab：这两个按钮在三个 Tab 下都在，
     而弹窗挂在 TasksMilestonesTab 里面——人在「时间线」时那个组件
     根本没挂载（v-if），直接调它的方法会静默无反应。
     await nextTick 是等 v-if 把组件挂出来，不然 tasksTab 还是 null */
  activeTab.value = 'tasks'
  await nextTick()
}

async function handleCreateTask(): Promise<void> {
  await focusTasksTab()
  tasksTab.value?.openForm()
}

async function handleCreateMilestone(): Promise<void> {
  await focusTasksTab()
  tasksTab.value?.openMilestoneForm()
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px，
   与设计稿不符。页面级内边距统一由 .content 提供 */
.plan {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 内容区之间统一 24px。
     不用各段单独写 margin：三段之间要的间距一样，写成 gap 就不会出现
       「上面 24、下面 16」这种靠 margin 叠出来的不均匀 */
  gap: 24px;
  width: 100%;
  /* 撑满 .content 的内容盒高度，让内容区拿走剩余空间。
     .content 是唯一的滚动容器（overflow-y: auto）且高度确定，
     所以这个百分比有参照，不会退回 auto */
  height: 100%;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* header 不该参与伸缩，高度就是内容高度 */
  flex: 0 0 auto;

  /* 第一行：标题和按钮两端对齐 */
  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  /* 两个按钮右对齐并排，间距 8px */
  &-actions {
    display: flex;
    gap: 8px;
  }

  /* 全局 .page-title（index.scss）里颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量。类名是 .page-title 而非
     .page-header-title，拼不出 &-title，只能后代嵌套。
     scoped 编译成 .page-header .page-title[data-v-x]，
     优先级高于全局那条 .page-title */
  .page-title {
    color: $color-text-primary;
  }

  /* 副标题没有全局样式，得自己写（OverviewView 也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 12px;
    color: $color-text-secondary;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / AddProjectView 里的 .btn 是同一套外观。
   三份重复是已知的账：抽成公共组件要动三个页面，现在先按页面各写一份，
   改样式时三处一起改 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不许被 flex 压缩：文字长的按钮才不会被挤变形 */
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  // 白底、灰边、深色字
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  // 蓝底白字
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- Tab 栏 ---------- */
.tabs {
  display: flex;
  /* Tab 之间 24px。刻意不给 .tab 加左右 padding：
     下划线要正好等于文字宽度，加了 padding 就得再加一层内层元素
     去量文字，多此一举 */
  gap: 24px;
  /* 三个 Tab 共用的分割线，贯穿整宽。它和 .plan 同宽，
     不受 gap 影响 */
  border-bottom: 1px solid $color-border;
  /* 分割线是 Tab 栏的下沿，本身高度由 .tab 撑出来 */
  flex: 0 0 auto;
}

.tab {
  /* ::after 要贴着这个按钮的下沿定位 */
  position: relative;
  flex: 0 0 auto;
  /* 只留下边距，把文字和分割线之间撑开 12px。
     实际高度 = 14px 文字行高 + 12px ≈ 26px */
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 激活态的 2px 下划线。
       左右都贴 0：按钮没有左右 padding，所以这个宽度就等于文字宽度，
       也就不需要额外做「居中对齐文字」——它本来就只覆盖文字。
       bottom: -1px 让下划线的下沿和分割线的下沿齐平：
       于是它上面那 1px 盖住灰色的分割线、下面 1px 露在分割线之下，
       整体看上去是「一条 2px 蓝线压在分割线上」。
       写成 bottom: 0 的话它整个叠在分割线之上，两者加起来变 3px 高，
       分割线下方还会露出 1px 灰边 */
    &::after {
      content: '';
      position: absolute;
      right: 0;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: $color-primary;
    }
  }
}

/* ---------- Tab 内容区 ---------- */
/* 只管给出确定高度：flex: 1 吃掉标题区和 Tab 栏之外的高度。
   具体怎么排、要不要滚，是三个 Tab 组件自己的事——
   本组件对它们的内容一无所知，只保证这个盒子有确定高度，
   子组件里的 height: 100% / flex: 1 才有参照 */
.tab-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  /* 不能省：不加的话自动最小高度等于内容高度，内容一多就把整页顶高，
     .content 的 overflow-y: auto 直接失效 */
  min-height: 0;
}

/* ---------- 窄屏 ---------- */
/* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。默认那条约 26px 高，
   是给鼠标的尺寸，手指点起来太窄 */
@media (max-width: $breakpoint-md) {
  .tab {
    /* 去掉下边距、改用 min-height 撑高：文字因此在 44px 里垂直居中，
       而不是贴着顶部、下面留一大块空白。
       ::after 仍然贴按钮下沿，位置不受影响 */
    padding-bottom: 0;
    min-height: 44px;
  }
}
</style>
