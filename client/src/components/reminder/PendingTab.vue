<template>
  <!-- 提醒页「待处理」Tab：待处理列表 + 近期已处理摘要。
       列表数据和加载状态由 ReminderView 持有（Tab 角标要显示条数），
       这里只负责渲染；「重试」会真的写数据，也交给父组件执行。 -->
  <section class="block pending-card">
    <header class="card-header">
      <h2 class="card-title">待处理</h2>
    </header>

    <div class="card-body">
      <!-- 四种状态互斥，按「加载 → 失败 → 空 → 列表」排优先级 -->
      <div v-if="loading" class="state">加载中...</div>
      <div v-else-if="error" class="state state--error">{{ error }}</div>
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
                {{ tagText(reminder) }}
              </span>
            </div>
            <p class="reminder-message">{{ reminder.message }}</p>
          </div>

          <!-- 系统自身的故障（采集失败 / AI 评估不可用）给「重试」，
               其余提醒（含逾期）给「标记已处理」。后者还没有后端状态可写，只弹提示。
               这两类不需要归档：重试成功后最新快照 / 报告不再命中条件，
               下一次 loadReminders 自然就没了 -->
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

<script setup lang="ts">
import { computed } from 'vue'
import { showToast } from 'vant'
import type { Reminder } from '@/api/reminders'

const props = defineProps<{
  reminders: Reminder[]
  loading: boolean
  error: string
  /* 列表主文本「项目名 · 提醒标题」用。取不到项目时只显示标题 */
  projectName: string
  /* 重试在途时禁用按钮。状态放在父组件：它要在重试完成后重新拉列表 */
  retrying: boolean
}>()

const emit = defineEmits<{
  retry: []
}>()

/* 列表主文本：「项目名 · 提醒标题」。项目配置没回来或取不到时只显示标题，
   不补破折号——标题本身已经把这一行填上了 */
function reminderTitle(reminder: Reminder): string {
  return [props.projectName, reminder.title].filter((part) => part !== '').join(' · ')
}

/* 系统自身出故障的两种提醒（后端 utils/reminders.ts）：
   git_collection_failed / ai_evaluation_failed。
   它们是唯一真的需要「重试」的提醒，其余都是计划层面的风险 */
function isSystemFailure(reminder: Reminder): boolean {
  return (
    reminder.type === 'git_collection_failed' ||
    reminder.type === 'ai_evaluation_failed'
  )
}

/* 标签文案按 type 判，不能只看 level：level 只表示严重程度，
   后端的逾期里程碑 / 当天到期的里程碑 / 逾期任务同样是 danger
   （见 server/src/utils/reminders.ts），只按 level 映射会把它们也
   标成「系统异常」，而旁边按 type 渲染的是「标记已处理」，自相矛盾。
   颜色仍按 level：红 = 严重，黄 = 警告 */
function tagText(reminder: Reminder): string {
  return isSystemFailure(reminder) ? '系统异常' : '计划风险'
}

/* 「标记已处理」还没有对应的表可写，只给提示。
   不在这里偷偷从列表里删掉那一行：刷新后又会回来，
   反而让人以为标记没生效 */
function handleMarkHandled(): void {
  showToast({ message: '已标记', className: 'reminder-toast' })
}

/* ---------- 近期已处理（占位） ---------- */
/* 两行假数据按设计图的形式拼上项目名；后端有已处理表之后整段替换 */
const handledPlaceholders = computed(() => [
  `${props.projectName || '当前项目'} · 完善登录接口`,
  `${props.projectName || '当前项目'} · 更新部署脚本`,
])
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

/* ---------- 窄屏（≤ $breakpoint-lg）：卡片高度交还内容 ---------- */
@media (max-width: $breakpoint-lg) {
  .pending-card,
  .handled-card {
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
}
</style>
