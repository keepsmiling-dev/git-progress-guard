<template>
  <!-- 提醒页。本页负责取数和筛选，三个 Tab 各是一个组件：
       PendingTab 是「左列表 + 右规则」两栏，支持勾选批量处理；
       HandledTab 是已处理时间线；AllTab 是全部提醒的流水列表。

       提醒已经落表（server/src/utils/reminders.ts），三个 Tab 都按
       status / keyword / timeRange 向后端要数据，前端不合并、不现算。 -->

  <div class="reminder">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <div class="page-header-row">
        <h1 class="page-title">提醒</h1>

        <div class="page-header-actions">
          <button
            type="button"
            class="btn btn--ghost"
            :disabled="markingAll || counts.pending === 0"
            @click="handleMarkAllRead"
          >
            {{ markingAll ? '处理中…' : '全部标记已读' }}
          </button>
        </div>
      </div>

      <p class="page-subtitle">
        <template v-if="remindersLoading">正在加载提醒…</template>
        <template v-else-if="remindersError">提醒暂时不可用。</template>
        <template v-else>
          {{ counts.pending }} 条待处理提醒。相同问题在状态不变时合并。
        </template>
      </p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <div class="tabs">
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

    <!-- ---------- 筛选栏 ---------- -->
    <!-- 搜索和筛选都交给后端：三个 Tab 的列表、角标用的是同一组条件 -->
    <div class="filters">
      <input
        v-model="keyword"
        type="search"
        class="filter-input"
        placeholder="搜索提醒标题"
        aria-label="搜索提醒标题"
      />
      <select v-model="timeRange" class="filter-select" aria-label="时间范围">
        <option value="">全部时间</option>
        <option value="7d">最近 7 天</option>
        <option value="30d">最近 30 天</option>
      </select>
    </div>

    <!-- ---------- Tab 内容区 ---------- -->
    <div class="tab-panel">
      <PendingTab
        v-if="activeTab === 'pending'"
        :reminders="reminders"
        :recent-resolved="recentResolved"
        :loading="remindersLoading"
        :error="remindersError"
        :project-name="projectName"
        :project="project"
        :project-loading="projectLoading"
        :project-error="projectError"
        :retrying="retrying"
        :resolving-id="resolvingId"
        :batch-resolving="batchResolving"
        @retry="handleRetry"
        @resolve="handleResolve"
        @batch-resolve="handleBatchResolve"
        @settings="goSettings"
      />
      <HandledTab
        v-else-if="activeTab === 'resolved'"
        :reminders="reminders"
        :loading="remindersLoading"
        :error="remindersError"
        :project-name="projectName"
        :timezone="projectTimezone"
        :reverting-id="revertingId"
        @revert="handleRevert"
      />
      <AllTab
        v-else
        :reminders="reminders"
        :loading="remindersLoading"
        :error="remindersError"
        :project-name="projectName"
        :timezone="projectTimezone"
        :resolving-id="resolvingId"
        :reverting-id="revertingId"
        @resolve="handleResolve"
        @revert="handleRevert"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLoadingToast, showToast } from 'vant'
/* Toast 的样式按需引入；外观覆盖在文件末尾那段非 scoped 的 style 里 */
import 'vant/es/toast/style/index'
import { getProjects, type Project } from '@/api/projects'
import {
  batchResolveReminders,
  getReminders,
  markAllRemindersRead,
  resolveReminder,
  revertReminder,
  type Reminder,
  type ReminderCounts,
  type ReminderTimeRange,
} from '@/api/reminders'
import { runReview } from '@/api/snapshots'
import { DEFAULT_TIMEZONE } from '@/utils/datetime'
import { useProjectStore } from '@/stores/project'
import PendingTab from '@/components/reminder/PendingTab.vue'
import HandledTab from '@/components/reminder/HandledTab.vue'
import AllTab from '@/components/reminder/AllTab.vue'

const route = useRoute()
const router = useRouter()

/* 当前项目从地址的 /projects/:id 取，store 只做兜底 */
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* ---------- Tab ---------- */
/* Tab 名和后端的 status 参数一一对应：pending / resolved / all。
   切 Tab 就是换一次查询条件，不再在本地拆两份数据 */
type TabName = 'pending' | 'resolved' | 'all'

interface ReminderTab {
  name: TabName
  label: string
}

const activeTab = ref<TabName>('pending')

/* 三个角标都来自后端 counts：同一组关键词 / 时间条件下各状态的行数。
   「待处理」的角标回答的是「现在还有几件事要做」，所以放在 Tab 文字里 */
const tabs = computed<ReminderTab[]>(() => [
  { name: 'pending', label: `待处理 · ${counts.value.pending}` },
  { name: 'resolved', label: `已处理 · ${counts.value.resolved}` },
  { name: 'all', label: `全部 · ${counts.value.all}` },
])

function goSettings(): void {
  router.push({ name: 'settings', params: { id: projectId.value } })
}

/* ---------- 项目配置 ---------- */
/* 规则卡片要读阈值，数据在这里取、由 PendingTab 渲染；
   projectName / projectTimezone 也从这份数据派生 */
const project = ref<Project | null>(null)
const projectLoading = ref(true)
const projectError = ref('')

async function loadProject(): Promise<void> {
  projectLoading.value = true
  try {
    const projects = await getProjects()
    project.value = projects.find((item) => item.id === projectId.value) ?? null
    projectError.value = ''
  } catch (err) {
    projectError.value = err instanceof Error ? err.message : String(err)
  } finally {
    projectLoading.value = false
  }
}

/* ---------- 搜索 / 筛选 ---------- */
const keyword = ref('')
const timeRange = ref<'' | ReminderTimeRange>('')

/* ---------- 提醒列表 ---------- */
/* 后端返回的是「当前 Tab + 当前筛选条件」下的列表和三个角标；
   前端只存这一份，切 Tab / 改筛选都重新请求 */
const reminders = ref<Reminder[]>([])
/* 「近期已处理」摘要：待处理 Tab 用，固定取最近两条，不受 Tab 筛选影响 */
const recentResolved = ref<Reminder[]>([])
const counts = ref<ReminderCounts>({ pending: 0, resolved: 0, all: 0 })
const remindersLoading = ref(true)
const remindersError = ref('')

/* 连续输入时会有多个请求在途，只认最后一次的结果：
   否则先发的慢请求后到，会把列表回滚成旧关键词的结果 */
let requestSeq = 0

const projectName = computed(() => project.value?.name ?? '')

/* 已处理时间线按项目时区分组（铁律 9），和总览页同一个默认值 */
const projectTimezone = computed(
  () => project.value?.timezone || DEFAULT_TIMEZONE,
)

async function loadReminders(): Promise<void> {
  const seq = ++requestSeq
  remindersLoading.value = true

  try {
    const result = await getReminders(projectId.value, {
      status: activeTab.value,
      keyword: keyword.value,
      timeRange: timeRange.value,
    })
    if (seq !== requestSeq) return

    reminders.value = result.reminders
    counts.value = result.counts
    remindersError.value = ''

    /* 待处理 Tab 里还有一张「近期已处理」摘要卡；
       它和当前列表不是同一个查询，单独取一次 */
    if (activeTab.value === 'pending') void loadRecentResolved()
  } catch (err) {
    if (seq !== requestSeq) return
    remindersError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === requestSeq) remindersLoading.value = false
  }
}

async function loadRecentResolved(): Promise<void> {
  /* 请求发出时记下项目 id：等待期间用户切了项目的话，
     这份旧结果不该盖到新项目的摘要卡上 */
  const requestedProjectId = projectId.value
  try {
    const result = await getReminders(requestedProjectId, { status: 'resolved' })
    if (requestedProjectId !== projectId.value) return
    recentResolved.value = result.reminders.slice(0, 2)
  } catch {
    /* 摘要卡失败不拖累主列表：清空即可，下面的空状态会接手 */
    if (requestedProjectId !== projectId.value) return
    recentResolved.value = []
  }
}

/* ---------- 搜索防抖 ---------- */
let keywordTimer: ReturnType<typeof setTimeout> | undefined

watch(keyword, () => {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    void loadReminders()
  }, 300)
})

onBeforeUnmount(() => {
  if (keywordTimer) clearTimeout(keywordTimer)
})

/* 当前项目变了两个请求都重取。immediate 同时顶替首屏加载 */
watch(
  projectId,
  () => {
    void loadProject()
    void loadReminders()
  },
  { immediate: true },
)

watch(activeTab, () => {
  void loadReminders()
})

watch(timeRange, () => {
  void loadReminders()
})

/* ---------- 行内操作 ---------- */
/* 重试是这几类操作里最重的一个：采一遍仓库、落一条快照、触发一次 AI 评估，
   整条链路要几秒。在途时禁用按钮，避免连点产生多条快照 */
const retrying = ref(false)

async function handleRetry(): Promise<void> {
  if (retrying.value) return
  retrying.value = true

  const toast = showLoadingToast({
    message: '正在重新采集仓库…',
    duration: 0,
    forbidClick: true,
    className: 'reminder-toast',
  })

  let result = ''
  try {
    const snapshot = await runReview(projectId.value)
    await loadReminders()
    /* 采集失败也会 resolve，只有 status 说了算（见 api/snapshots.ts） */
    result =
      snapshot.status === 'success' ? '重试成功' : '重试完成，仓库仍未采集成功'
  } catch (err) {
    result = err instanceof Error ? err.message : String(err)
  } finally {
    /* duration 是 0，任何一条路径漏掉 close，带 forbidClick 的遮罩
       就会一直盖在页面上 */
    toast.close()
    retrying.value = false
  }

  /* 放在 close 之后：Vant 的 Toast 默认单实例，先弹会被 close 一起收掉 */
  showToast({ message: result, className: 'reminder-toast' })
}

/* ---------- 处理 / 撤销 / 批量 ---------- */
/* resolvingId / revertingId 记具体哪一行在途：同一列表里只允许一次操作，
   但「处理中…」只出现在被点的那张卡片上 */
const resolvingId = ref<number | null>(null)
const revertingId = ref<number | null>(null)
const batchResolving = ref(false)
const markingAll = ref(false)

async function handleResolve(reminder: Reminder): Promise<void> {
  if (resolvingId.value !== null) return
  resolvingId.value = reminder.id

  let result = ''
  try {
    await resolveReminder(reminder.id)
    await loadReminders()
    result = '已标记处理'
  } catch (err) {
    result = err instanceof Error ? err.message : String(err)
  } finally {
    resolvingId.value = null
  }

  showToast({ message: result, className: 'reminder-toast' })
}

async function handleRevert(id: number): Promise<void> {
  if (revertingId.value !== null) return
  revertingId.value = id

  let result = ''
  try {
    await revertReminder(id)
    await loadReminders()
    result = '已撤销处理'
  } catch (err) {
    result = err instanceof Error ? err.message : String(err)
  } finally {
    revertingId.value = null
  }

  showToast({ message: result, className: 'reminder-toast' })
}

async function handleBatchResolve(ids: number[]): Promise<void> {
  if (batchResolving.value || ids.length === 0) return
  batchResolving.value = true

  let result = ''
  try {
    const { updated } = await batchResolveReminders(ids)
    await loadReminders()
    result = `已处理 ${updated} 条提醒`
  } catch (err) {
    result = err instanceof Error ? err.message : String(err)
  } finally {
    batchResolving.value = false
  }

  showToast({ message: result, className: 'reminder-toast' })
}

async function handleMarkAllRead(): Promise<void> {
  if (markingAll.value || counts.value.pending === 0) return
  markingAll.value = true

  let result = ''
  try {
    const { updated } = await markAllRemindersRead(projectId.value)
    await loadReminders()
    result = `已处理 ${updated} 条提醒`
  } catch (err) {
    result = err instanceof Error ? err.message : String(err)
  } finally {
    markingAll.value = false
  }

  showToast({ message: result, className: 'reminder-toast' })
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距 */
.reminder {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 筛选栏 / 两栏区之间统一 24px（同项目计划页） */
  gap: 24px;
  width: 100%;
  /* 撑满 .content 的内容盒高度：桌面是固定视口 + 卡片内滚动 */
  height: 100%;
  /* 视口矮到 .content 不足这个高度时，卡片不被压扁，
     溢出部分交给 .content 内部滚动 */
  min-height: $content-min-height;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 0 0 auto;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  &-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 8px;
  }

  /* 全局 .page-title 的颜色写死成 #1f2329（值恰好等于 $color-text-primary），
     这里改成引用变量（同项目总览 / 计划页） */
  .page-title {
    color: $color-text-primary;
  }

  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / PlanView / SettingsView 里的 .btn 是同一套外观。
   多份重复是已知的账：抽公共组件要动多个页面，先按页面各写一份 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

/* ---------- Tab 栏 ---------- */
.tabs {
  display: flex;
  flex: 0 0 auto;
  gap: 24px;
  border-bottom: 1px solid $color-border;
}

.tab {
  /* ::after 贴着按钮下沿定位 */
  position: relative;
  flex: 0 0 auto;
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 2px 下划线的下沿和分割线的下沿齐平（同 PlanView 的说明） */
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

/* ---------- 筛选栏 ---------- */
.filters {
  display: flex;
  flex: 0 0 auto;
  gap: 12px;
}

.filter-input,
.filter-select {
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.filter-input {
  flex: 1;
  min-width: 0;

  &::placeholder {
    color: $color-text-disabled;
  }
}

.filter-select {
  flex: 0 0 auto;
  cursor: pointer;
}

/* ---------- Tab 内容区 ---------- */
/* 每个 Tab 组件自己决定内部布局（「待处理」是左右两栏 + 规则卡片，
   「已处理」是整宽时间线）。这里只把它们撑满筛选栏以下的高度 */
.tab-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  /* 不能省：不加的话自动最小高度等于内容高度，
     卡片里的 overflow-y: auto 直接失效 */
  min-height: 0;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：整页滚动 ---------- */
@media (max-width: $breakpoint-lg) {
  .reminder {
    height: auto;
    /* 取消 700px 保底：内容自然变高，交给页面滚 */
    min-height: 0;
  }

  .tab-panel {
    flex: none;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  .page-header-row {
    /* 标题和按钮在 375px 上挤不下时换行，不把标题压折 */
    flex-wrap: wrap;
  }

  .tab {
    /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
    padding-bottom: 0;
    min-height: 44px;
  }

  /* 搜索框和下拉在窄屏上各占一行，输入区不被下拉挤到只剩一半 */
  .filters {
    flex-direction: column;
  }

  .filter-input,
  .filter-select {
    height: 44px;
  }
}
</style>

<!-- Toast 是 teleport 到 body 上的，scoped 选择器够不着它，所以这一段不写 scoped。
     外观和 GitView 的 .review-toast 一致：白底、细边框、主文字色 -->
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.reminder-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};
  --van-toast-loading-icon-color: #{$color-primary};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}
</style>
