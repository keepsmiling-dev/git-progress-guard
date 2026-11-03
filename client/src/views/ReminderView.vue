<template>
  <!-- 提醒页。左栏是「待处理 / 近期已处理」两张卡片，右栏是「当前提醒规则」。
       待处理列表接 GET /api/projects/:id/reminders（实时算、不落表），
       规则卡片读同一个项目的阈值配置。

       「已处理 / 全部」两个 Tab 还没有持久化数据可读，先给占位；
       切走时左栏两张卡片一起卸载，右栏规则卡片保持不动。 -->

  <div class="reminder">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <div class="page-header-row">
        <h1 class="page-title">提醒</h1>

        <div class="page-header-actions">
          <!-- 没有「已读」表，这一下只弹提示，不改变列表 -->
          <button
            type="button"
            class="btn btn--ghost"
            :disabled="remindersLoading || reminders.length === 0"
            @click="handleMarkAllRead"
          >
            全部标记已读
          </button>
        </div>
      </div>

      <p class="page-subtitle">
        <template v-if="remindersLoading">正在加载提醒…</template>
        <template v-else-if="remindersError">提醒暂时不可用。</template>
        <template v-else>
          {{ reminders.length }} 条待处理提醒。相同问题在状态不变时合并。
        </template>
      </p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 下划线是 .tab--active 的 ::after，和项目计划页 / 设置页同一套外观 -->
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

    <!-- ---------- 两栏区 ---------- -->
    <div class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <template v-if="activeTab === 'pending'">
          <!-- 待处理列表 -->
          <section class="block pending-card">
            <header class="card-header">
              <h2 class="card-title">待处理</h2>
            </header>

            <div class="card-body">
              <!-- 四种状态互斥，按「加载 → 失败 → 空 → 列表」排优先级 -->
              <div v-if="remindersLoading" class="state">加载中...</div>
              <div v-else-if="remindersError" class="state state--error">
                {{ remindersError }}
              </div>
              <div v-else-if="reminders.length === 0" class="state state--empty">
                暂无待处理提醒
              </div>

              <template v-else>
                <!-- key 拼上 type：同一个任务可能同时命中「停滞」和「逾期」，
                     只拿 source_id 会撞 key -->
                <div
                  v-for="reminder in reminders"
                  :key="`${reminder.type}:${reminder.source_id}`"
                  class="reminder-item"
                >
                  <span
                    class="reminder-dot"
                    :class="`reminder-dot--${reminder.level}`"
                  ></span>

                  <div class="reminder-main">
                    <div class="reminder-head">
                      <span class="reminder-title">{{ reminderTitle(reminder) }}</span>
                      <span
                        class="reminder-tag"
                        :class="`reminder-tag--${reminder.level}`"
                      >
                        {{ TAG_TEXT[reminder.level] }}
                      </span>
                    </div>
                    <p class="reminder-message">{{ reminder.message }}</p>
                  </div>

                  <!-- 采集失败给「重试」，其余提醒（含逾期）给「标记已处理」。
                       后者还没有后端状态可写，只弹提示 -->
                  <button
                    v-if="reminder.type === 'review_failed'"
                    type="button"
                    class="btn btn--ghost reminder-action"
                    :disabled="retrying"
                    @click="handleRetry"
                  >
                    {{ retrying ? '重试中…' : '重试' }}
                  </button>
                  <button
                    v-else
                    type="button"
                    class="btn btn--ghost reminder-action"
                    @click="handleMarkHandled"
                  >
                    标记已处理
                  </button>
                </div>
              </template>
            </div>
          </section>

          <!-- 近期已处理。后端还没有「已处理」表，先按设计图放两行假数据 -->
          <section class="block handled-card">
            <header class="card-header">
              <h2 class="card-title">近期已处理</h2>
            </header>

            <div class="card-body">
              <div
                v-for="item in handledPlaceholders"
                :key="item"
                class="handled-item"
              >
                <span class="handled-dot"></span>
                <span class="handled-title">{{ item }}</span>
                <span class="handled-status">已处理</span>
              </div>
            </div>
          </section>
        </template>

        <!-- 已处理 / 全部：没有持久化数据，先做占位 -->
        <section v-else class="block placeholder-card">
          <div class="card-body placeholder-body">
            <span class="placeholder-title">功能开发中</span>
            <span class="placeholder-hint">
              已处理提醒的历史记录将在后续版本提供。
            </span>
          </div>
        </section>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <section class="block rules-card">
          <header class="card-header">
            <h2 class="card-title">当前提醒规则</h2>
            <button type="button" class="card-action" @click="goSettings">
              设置规则
            </button>
          </header>

          <div class="card-body">
            <div v-if="projectLoading" class="state">加载中...</div>
            <div v-else-if="projectError" class="state state--error">
              {{ projectError }}
            </div>

            <ul v-else class="rules">
              <li class="rule">
                <span class="rule-label">里程碑临期</span>
                <span class="rule-value">
                  提前 {{ project?.milestone_reminder_days ?? '—' }} 天
                </span>
              </li>
              <li class="rule">
                <span class="rule-label">任务未更新</span>
                <span class="rule-value">
                  {{ project?.task_stale_days ?? '—' }} 个工作日
                </span>
              </li>
              <li class="rule">
                <span class="rule-label">审查失败</span>
                <span
                  class="rule-value"
                  :class="{ 'rule-value--off': !reviewFailedEnabled }"
                >
                  {{ reviewFailedEnabled ? '首次失败即提醒' : '已关闭' }}
                </span>
              </li>
            </ul>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLoadingToast, showToast } from 'vant'
/* Toast 的样式按需引入；外观覆盖在文件末尾那段非 scoped 的 style 里 */
import 'vant/es/toast/style/index'
import { getProjects, type Project } from '@/api/projects'
import { getReminders, type Reminder } from '@/api/reminders'
import { runReview } from '@/api/snapshots'
import { useProjectStore } from '@/stores/project'

const route = useRoute()
const router = useRouter()

/* 当前项目从地址的 /projects/:id 取，store 只做兜底 */
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* ---------- Tab ---------- */
type TabName = 'pending' | 'handled' | 'all'

interface ReminderTab {
  name: TabName
  label: string
}

/* 「待处理」后面的数字跟着接口实时算；另外两个 Tab 没有数量可报，不加角标。
   标签里带数字会让“切换”这件事看起来像三份不同数据，而实际只有一份 */
const tabs = computed<ReminderTab[]>(() => [
  { name: 'pending', label: `待处理 · ${reminders.value.length}` },
  { name: 'handled', label: '已处理' },
  { name: 'all', label: '全部' },
])

const activeTab = ref<TabName>('pending')

function goSettings(): void {
  router.push({ name: 'settings', params: { id: projectId.value } })
}

/* ---------- 项目配置（规则卡片用） ---------- */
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

/* review_failed_reminder_enabled 是 SQLite 的 0 / 1 整数，不是布尔 */
const reviewFailedEnabled = computed(
  () => project.value?.review_failed_reminder_enabled === 1,
)

/* ---------- 待处理提醒 ---------- */
const reminders = ref<Reminder[]>([])
const remindersLoading = ref(true)
const remindersError = ref('')

/* 列表主文本：「项目名 · 提醒标题」。项目配置没回来或取不到时只显示标题，
   不补破折号——标题本身已经把这一行填上了 */
const projectName = computed(() => project.value?.name ?? '')

function reminderTitle(reminder: Reminder): string {
  return [projectName.value, reminder.title].filter((part) => part !== '').join(' · ')
}

/* 标签文案只看 level：danger 的红点对应「审查异常」，
   warning 的黄点对应「计划风险」。和设计图一致，不再按 type 细分 */
const TAG_TEXT: Record<Reminder['level'], string> = {
  danger: '审查异常',
  warning: '计划风险',
}

async function loadReminders(): Promise<void> {
  remindersLoading.value = true
  try {
    reminders.value = await getReminders(projectId.value)
    remindersError.value = ''
  } catch (err) {
    remindersError.value = err instanceof Error ? err.message : String(err)
  } finally {
    remindersLoading.value = false
  }
}

/* 两个请求互不等待：规则卡片取不到配置时只让右栏报错，
   待处理列表该显示什么还显示什么 */
/* 当前项目变了两个请求都重取。immediate 同时顶替首屏加载 */
watch(
  projectId,
  () => {
    void loadProject()
    void loadReminders()
  },
  { immediate: true },
)

/* ---------- 行内操作 ---------- */
/* 重试是唯一真的会写数据的操作：采一遍仓库、落一条快照、触发一次 AI 评估，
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

/* 「标记已处理 / 全部标记已读」还没有对应的表可写，只给提示。
   不在这里偷偷从列表里删掉那一行：刷新后又会回来，
   反而让人以为标记没生效 */
function handleMarkHandled(): void {
  showToast({ message: '已标记', className: 'reminder-toast' })
}

function handleMarkAllRead(): void {
  showToast({ message: '已全部标记已读', className: 'reminder-toast' })
}

/* ---------- 近期已处理（占位） ---------- */
/* 两行假数据按设计图的形式拼上项目名；后端有已处理表之后整段替换 */
const handledPlaceholders = computed(() => [
  `${projectName.value || '当前项目'} · 完善登录接口`,
  `${projectName.value || '当前项目'} · 更新部署脚本`,
])
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 待处理行里「标签」和「操作按钮」共用的高度。
   两者在同一行、要看起来平行，写成一个数就不会一边改了另一边没跟上 */
$reminder-action-height: 28px;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距 */
.reminder {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 两栏区之间统一 24px（同项目计划页） */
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

  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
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

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  flex: 1;
  gap: 16px;
  /* 不能省：不加的话自动最小高度等于内容高度，
     卡片里的 overflow-y: auto 直接失效 */
  min-height: 0;

  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }
}

/* ---------- 卡片 ---------- */
/* 卡片自己不滚动，滚动交给 .card-body，标题栏才能钉在卡片顶部。
   overflow: hidden 同时让卡片的自动最小高度变成 0，卡片才压得下去 */
.block {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* 左栏两张卡片固定高度，内容超出时由 .card-body 内部滚动（它已经设了
   overflow-y: auto）。不跟着视口伸缩：窗口变高时不会把两行摘要撑成一大片
   空白，变矮时也不会把待处理列表压到只剩一条。
   380px 大约放得下 5 条提醒；近期已处理是摘要，150px 够两条 */
.pending-card {
  flex: 0 0 auto;
  height: 240px;
}

.handled-card {
  flex: 0 0 auto;
  height: 240px;
}

/* 右栏只有一张卡片，高度由三条规则的内容决定，不跟着左栏拉满整列。
   flex: 0 0 auto 同时压掉 basis 和 grow：basis 用内容高度，不参与剩余高度分配 */
.rules-card {
  flex: 0 0 auto;
}

.placeholder-card {
  flex: 1;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 标题栏右侧的纯文字按钮（「设置规则」），不套 .btn 的按钮外观 */
.card-action {
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

.card-body {
  flex: 1;
  /* min-height: 0 不能省，否则内容一多就把卡片顶高，overflow-y 失效 */
  min-height: 0;
  overflow-y: auto;
}

/* 加载中 / 请求失败 / 空。和总览页的 .project-state 同一套观感 */
.state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;
}

.state--error {
  color: $color-danger;
}

.state--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  text-align: center;
}

/* ---------- 待处理列表 ---------- */
/* 上下 14px、左右 16px（左右与 .card-header 的标题左边缘对齐）。
   高度由内容定，条数多了在 .card-body 里滚 */
.reminder-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 16px;

  /* 行间分割线用伪元素画：border 会把每行顶高 1px，行数多了会累积出偏差 */
  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 16px;
    left: 16px;
    height: 1px;
    background: $color-border;
  }
}

/* 圆点只表示严重程度，颜色和旁边的主文本无关。
   margin-top 11px 是为了对准标题文字的中线：标题行高 18px，
   在 $reminder-action-height (28px) 的标题行里垂直居中后从第 5px 开始，
   中线在 14px；圆点高 6px，往上退一半就是 11px */
.reminder-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  margin-top: 11px;
  border-radius: 50%;
}

.reminder-dot--danger {
  background: $color-danger;
}

.reminder-dot--warning {
  background: $color-warning;
}

/* 主文本 + 标签的容器。min-width: 0 是标题折行、按钮不被挤出去的前提 */
.reminder-main {
  flex: 1;
  min-width: 0;
}

.reminder-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.reminder-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
}

/* 右侧标签。白底卡片上的一小块浅色底 + 同色系深字。
   高度取按钮那一档，和右侧「重试 / 标记已处理」在一条水平线上；
   inline-flex + 居中让 11px 的文字在这个高度里垂直居中 */
.reminder-tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: $reminder-action-height;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  border-radius: 4px;
}

.reminder-tag--danger {
  color: $color-danger;
  background: $color-danger-light;
}

.reminder-tag--warning {
  color: $color-warning;
  background: $color-warning-light;
}

/* 副文本。左缩进 16px = 圆点 6px + 间距 10px，正好和标题文字左边缘对齐 */
.reminder-message {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
  word-break: break-word;
}

/* 行内操作按钮。比页面级 32px 按钮矮一档，避免一行里按钮比文字重。
   高度和上面的 .reminder-tag 共用一个变量，两者才真正平行 */
.reminder-action {
  height: $reminder-action-height;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

/* ---------- 近期已处理 ---------- */
.handled-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;

  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 16px;
    left: 16px;
    height: 1px;
    background: $color-border;
  }
}

.handled-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: $color-success;
}

.handled-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: $color-text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.handled-status {
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 占位 Tab ---------- */
.placeholder-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 240px;
  text-align: center;
}

.placeholder-title {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.placeholder-hint {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 当前提醒规则 ---------- */
.rules {
  margin: 0;
  padding: 0;
  list-style: none;
}

.rule {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;

  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 16px;
    left: 16px;
    height: 1px;
    background: $color-border;
  }
}

.rule-label {
  font-size: 13px;
  color: $color-text-regular;
}

.rule-value {
  flex: 0 0 auto;
  font-size: 13px;
  font-weight: 600;
  text-align: right;
  color: $color-text-primary;
}

/* 关闭状态不用主色加粗：它不是一个生效中的规则，
   和上面两行同权重会显得系统正在按失败提醒 */
.rule-value--off {
  font-weight: 400;
  color: $color-text-secondary;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：两栏堆叠，整页滚动 ---------- */
@media (max-width: $breakpoint-lg) {
  .reminder {
    height: auto;
    /* 取消 700px 保底：两栏堆叠后内容自然变高，交给页面滚 */
    min-height: 0;
  }

  .two-columns {
    flex: none;
    flex-direction: column;

    .left-column,
    .right-column {
      flex: none;
      width: 100%;
    }
  }

  /* 卡片高度交还内容：桌面那套固定高度（以及 rules 的 flex）在窄屏全部撤掉，
     否则 380px / 150px 会原样保留，窄屏也是死的 */
  .pending-card,
  .handled-card,
  .rules-card,
  .placeholder-card {
    flex: none;
    height: auto;
    min-height: 0;
  }

  /* 提醒条数不由页面控制：整页滚动时全铺出来会把下面的卡片推很远，
     所以内容区单独限高、内部滚动（同总览页「需要处理」卡片） */
  .pending-card {
    .card-body {
      max-height: 60vh;
    }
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

  .reminder-item {
    /* 标签和按钮在窄屏上折到第二行，主文本独占一行 */
    flex-wrap: wrap;
  }

  .reminder-main {
    /* 圆点 + 主文本占满第一行剩余宽度；按钮换行后跑到行尾 */
    flex: 1 1 calc(100% - 16px);
  }

  .reminder-action {
    /* 触控目标和行内按钮一起放大；靠右对齐，和上方的标签同一侧 */
    height: 44px;
    margin-left: auto;
    padding: 0 16px;
  }

  .rule {
    padding: 16px;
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
