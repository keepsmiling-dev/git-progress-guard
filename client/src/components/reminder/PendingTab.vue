<template>
  <!-- 提醒页「待处理」Tab：左边是待处理列表 + 近期已处理摘要，
       右边是「当前提醒规则」——规则说的就是这些提醒怎么来的，同屏看更直观。
       列表数据和加载状态由 ReminderView 持有（Tab 角标要显示条数），
       这里只负责渲染；重试、处理、批量处理会真的写数据，也交给父组件执行 -->
  <div class="pending-layout">
    <div class="pending-main">
      <section class="block pending-card">
        <header class="card-header">
          <h2 class="card-title">待处理</h2>

          <!-- 全选只在真有可勾选的行时出现 -->
          <label v-if="!loading && !error && reminders.length > 0" class="select-all">
            <input type="checkbox" :checked="allSelected" @change="toggleAll" />
            全选
          </label>
        </header>

        <!-- 批量操作条：有勾选时才出现，不占常态布局 -->
        <div v-if="selectedIds.size > 0" class="batch-bar">
          <span class="batch-count">已选 {{ selectedIds.size }} 条</span>
          <button
            type="button"
            class="btn btn--ghost batch-button"
            :disabled="batchResolving"
            @click="submitBatch"
          >
            {{ batchResolving ? '处理中…' : '批量标记已处理' }}
          </button>
        </div>

        <div class="card-body">
          <!-- 四种状态互斥，按「加载 → 失败 → 空 → 列表」排优先级 -->
          <div v-if="loading" class="state">加载中...</div>
          <div v-else-if="error" class="state state--error">{{ error }}</div>
          <div v-else-if="reminders.length === 0" class="state state--empty">暂无待处理提醒</div>

          <template v-else>
            <div v-for="reminder in reminders" :key="reminder.id" class="reminder-item">
              <label class="select-box">
                <input
                  type="checkbox"
                  :checked="selectedIds.has(reminder.id)"
                  :disabled="batchResolving"
                  :aria-label="`选择提醒：${reminder.title}`"
                  @change="toggle(reminder.id)"
                />
              </label>

              <span class="reminder-dot" :class="`reminder-dot--${reminder.level}`"></span>

              <div class="reminder-main">
                <div class="reminder-head">
                  <span class="reminder-title">{{ reminderTitle(reminder) }}</span>
                  <span class="reminder-tag" :class="`reminder-tag--${reminder.level}`">
                    {{ tagText(reminder) }}
                  </span>
                </div>
                <p class="reminder-message">{{ reminder.message }}</p>
              </div>

              <!-- 系统自身的故障（采集失败 / AI 评估不可用）给「重试」，
                   其余提醒（含逾期）给「标记已处理」 -->
              <button
                v-if="isSystemFailure(reminder)"
                type="button"
                class="btn btn--ghost reminder-action"
                :disabled="retrying"
                @click="emit('retry')"
              >
                {{ retrying ? '重试中…' : '重试' }}
              </button>
              <button
                v-else
                type="button"
                class="btn btn--ghost reminder-action"
                :disabled="resolvingId !== null"
                @click="emit('resolve', reminder)"
              >
                {{ resolvingId === reminder.id ? '处理中…' : '标记已处理' }}
              </button>
            </div>
          </template>
        </div>
      </section>

      <!-- 近期已处理：由 ReminderView 单独取最近两条，做概览用 -->
      <section class="block handled-card">
        <header class="card-header">
          <h2 class="card-title">近期已处理</h2>
        </header>

        <div class="card-body">
          <div v-if="recentResolved.length === 0" class="state state--empty">暂无已处理提醒</div>

          <template v-else>
            <div v-for="item in recentResolved" :key="item.id" class="handled-item">
              <span class="handled-dot"></span>
              <span class="handled-title">{{ resolvedTitle(item) }}</span>
              <span class="handled-status">已处理</span>
            </div>
          </template>
        </div>
      </section>
    </div>

    <aside class="pending-aside">
      <section class="block rules-card">
        <header class="card-header">
          <h2 class="card-title">当前提醒规则</h2>
          <button type="button" class="card-action" @click="emit('settings')">设置规则</button>
        </header>

        <div class="card-body">
          <div v-if="projectLoading" class="state">加载中...</div>
          <div v-else-if="projectError" class="state state--error">
            {{ projectError }}
          </div>

          <ul v-else class="rules">
            <li v-for="rule in rules" :key="rule.label" class="rule">
              <span class="rule-label">{{ rule.label }}</span>
              <span class="rule-value" :class="{ 'rule-value--off': rule.off }">
                {{ rule.value }}
              </span>
            </li>
          </ul>
        </div>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Project } from '@/api/projects'
import type { Reminder } from '@/api/reminders'

const props = defineProps<{
  reminders: Reminder[]
  loading: boolean
  error: string
  /* 列表主文本「项目名 · 提醒标题」用。取不到项目时只显示标题 */
  projectName: string
  /* 右栏规则卡片读这三个字段；取不到项目时显示破折号 / 已关闭 */
  project: Project | null
  projectLoading: boolean
  projectError: string
  /* 重试在途时禁用按钮。状态放在父组件：它要在重试完成后重新拉列表 */
  retrying: boolean
  /* 正在处理的行 id；非 null 时所有行内处理按钮都禁用，避免并发写 */
  resolvingId: number | null
  /* 批量处理在途 */
  batchResolving: boolean
  /* 近期已处理摘要：父组件单独取最近两条 */
  recentResolved: Reminder[]
}>()

const emit = defineEmits<{
  retry: []
  /* 标记哪一条由子组件决定（按钮挂在行上），请求由父组件发 */
  resolve: [reminder: Reminder]
  /* 批量处理：一次提交选中的 id */
  batchResolve: [ids: number[]]
  /* 「设置规则」要跳设置页，路由留在 ReminderView 里 */
  settings: []
}>()

/* 当前提醒规则卡片。每个开关是 SQLite 的 0 / 1 整数，只认 1 为开启；
   项目没加载出来时按「已关闭」展示，避免空值被读成开启。
   里程碑临期 / 逾期共用一个开关，文案上合并成一行 */
interface RuleRow {
  label: string
  value: string
  off: boolean
}

const rules = computed<RuleRow[]>(() => {
  const item = props.project
  const milestoneOn = item?.reminder_milestone_deadline_enabled === 1
  const staleOn = item?.reminder_stale_task_enabled === 1
  const overdueOn = item?.reminder_overdue_task_enabled === 1
  const manyChangesOn = item?.reminder_many_changes_enabled === 1
  const aiFailedOn = item?.reminder_ai_failed_enabled === 1
  const reviewFailedOn = item?.review_failed_reminder_enabled === 1

  return [
    {
      label: '里程碑临期 / 逾期',
      value: milestoneOn ? `提前 ${item?.milestone_reminder_days ?? '—'} 天` : '已关闭',
      off: !milestoneOn,
    },
    {
      label: '任务未更新',
      /* 按自然日计算（和后端 utils/reminders.ts 的 SQL 口径一致），
         不再写「工作日」——后端并没有跳过周末，写错口径会让用户
         以为跨周末的停滞会晚两天提醒 */
      value: staleOn ? `${item?.task_stale_days ?? '—'} 天` : '已关闭',
      off: !staleOn,
    },
    {
      label: '任务逾期',
      value: overdueOn ? '目标日期过后提醒' : '已关闭',
      off: !overdueOn,
    },
    {
      label: '未提交变更',
      value: manyChangesOn ? '超过 10 处变更' : '已关闭',
      off: !manyChangesOn,
    },
    {
      label: 'AI 评估不可用',
      value: aiFailedOn ? '评估失败即提醒' : '已关闭',
      off: !aiFailedOn,
    },
    {
      label: '审查失败',
      value: reviewFailedOn ? '首次失败即提醒' : '已关闭',
      off: !reviewFailedOn,
    },
  ]
})

/* ---------- 勾选 ---------- */
/* 用 Set 存 id：同一行只可能被选一次，批量接口按 id 处理。
   父组件换列表后清空，避免把已处理掉的行继续提交 */
const selectedIds = ref<Set<number>>(new Set())

watch(
  () => props.reminders,
  () => {
    selectedIds.value = new Set()
  },
)

const allSelected = computed(
  () => props.reminders.length > 0 && selectedIds.value.size === props.reminders.length,
)

function toggle(id: number): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function toggleAll(): void {
  selectedIds.value = allSelected.value
    ? new Set()
    : new Set(props.reminders.map((item) => item.id))
}

function submitBatch(): void {
  if (selectedIds.value.size === 0) return
  emit('batchResolve', [...selectedIds.value])
}

/* ---------- 文案 ---------- */
/* 列表主文本：「项目名 · 提醒标题」。项目配置没回来或取不到时只显示标题，
   不补破折号——标题本身已经把这一行填上了 */
function reminderTitle(reminder: Reminder): string {
  return [props.projectName, reminder.title].filter((part) => part !== '').join(' · ')
}

/* 系统自身出故障的两种提醒（后端 utils/reminders.ts）：
   git_collection_failed / ai_evaluation_failed。
   它们是唯一真的需要「重试」的提醒，其余都是计划层面的风险 */
function isSystemFailure(reminder: Reminder): boolean {
  return reminder.type === 'git_collection_failed' || reminder.type === 'ai_evaluation_failed'
}

/* 标签文案按 type 判，不能只看 level：level 只表示严重程度，
   后端的逾期里程碑 / 当天到期的里程碑 / 逾期任务同样是 danger
   （见 server/src/utils/reminders.ts），只按 level 映射会把它们也
   标成「系统异常」，而旁边按 type 渲染的是「标记已处理」，自相矛盾。
   颜色仍按 level：红 = 严重，黄 = 警告 */
function tagText(reminder: Reminder): string {
  return isSystemFailure(reminder) ? '系统异常' : '计划风险'
}

/* 「近期已处理」的标题和被处理掉的原始提醒同一个拼法 */
function resolvedTitle(item: Reminder): string {
  return [props.projectName, item.title].filter((part) => part !== '').join(' · ')
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 待处理行里「标签」和「操作按钮」共用的高度。
   两者在同一行、要看起来平行，写成一个数就不会一边改了另一边没跟上 */
$reminder-action-height: 28px;

/* ---------- 按钮 ---------- */
/* 和其余页面的 .btn 是同一套外观（见 ReminderView 里的同名说明） */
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

/* ---------- 两栏：左列表 / 右规则 ---------- */
/* 桌面占满 Tab 内容区剩余高度；右栏规则卡片说明的就是左栏这些提醒 */
.pending-layout {
  display: flex;
  flex: 1;
  gap: 16px;
  /* 不能省：不加的话自动最小高度等于内容高度，
     卡片里的 overflow-y: auto 直接失效 */
  min-height: 0;
}

.pending-main {
  display: flex;
  flex: 7;
  flex-direction: column;
  gap: 16px;
  /* 允许被右栏挤压，否则长内容会把两栏撑破 */
  min-width: 0;
}

.pending-aside {
  display: flex;
  flex: 4.5;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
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

/* 左栏两张卡片固定高度，内容超出时由 .card-body 内部滚动。
   不跟着视口伸缩：窗口变高时不会把两行摘要撑成一大片空白，
   变矮时也不会把待处理列表压到只剩一条。
   240px 大约放得下 5 条提醒；近期已处理是摘要，240px 够两条 */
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

/* ---------- 全选 / 批量操作 ---------- */
.select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: $color-text-secondary;
  cursor: pointer;
  user-select: none;
}

.select-all input,
.select-box input {
  width: 14px;
  height: 14px;
  margin: 0;
  cursor: pointer;
}

/* 批量条插在标题栏和列表之间，不随列表滚动 */
.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 12px;
  padding: 8px 16px;
  background: $color-primary-light;
  border-bottom: 1px solid $color-border;
}

.batch-count {
  font-size: 12px;
  color: $color-text-primary;
}

.batch-button {
  height: 28px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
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

/* 勾选框、圆点、标题在同一条水平线上：三者内容区中线都在 14px
   （圆点 11 + 3；标题在 28px 标签行里居中）。勾选框高 14px，
   往上退一半就是 7px */
.select-box {
  display: inline-flex;
  flex: 0 0 auto;
  margin-top: 7px;
  cursor: pointer;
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
  .pending-layout {
    flex: none;
    flex-direction: column;
  }

  .pending-main,
  .pending-aside {
    flex: none;
    width: 100%;
  }

  .pending-card,
  .handled-card,
  .rules-card {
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

  /* 触控目标 ≥ 44px：勾选框本身只有 14px，把 label 的点击区撑到 44px */
  .select-all {
    min-height: 44px;
    align-items: center;
  }

  .select-box {
    min-height: 44px;
    align-items: center;
    margin-top: 0;
  }

  .rule {
    padding: 16px;
  }
}
</style>
