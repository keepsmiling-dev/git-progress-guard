<template>
  <!-- 提醒页「全部」Tab：待处理 + 已处理混在一起，按后端返回的顺序展示。
       搜索 / 时间范围由 ReminderView 传下来，这里不再本地过滤；
       每行右侧按状态给「标记已处理」或「撤销处理」 -->
  <section class="block all-card">
    <div class="card-body">
      <!-- 加载 → 失败 → 空 → 列表，优先级同其他两个 Tab -->
      <div v-if="loading" class="state">加载中...</div>
      <div v-else-if="error" class="state state--error">{{ error }}</div>
      <div v-else-if="reminders.length === 0" class="state state--empty">
        暂无提醒
      </div>

      <template v-else>
        <div v-for="item in reminders" :key="item.id" class="all-item">
          <span class="level-dot" :class="`level-dot--${item.level}`"></span>

          <div class="all-main">
            <div class="all-head">
              <span class="all-title">{{ titleOf(item) }}</span>
              <span class="status-tag" :class="`status-tag--${item.status}`">
                {{ statusText(item) }}
              </span>
            </div>
            <p class="all-message">{{ item.message }}</p>
            <p class="all-meta">{{ metaText(item) }}</p>
          </div>

          <button
            v-if="item.status === 'pending'"
            type="button"
            class="btn btn--ghost row-action"
            :disabled="resolvingId !== null"
            @click="emit('resolve', item)"
          >
            {{ resolvingId === item.id ? '处理中…' : '标记已处理' }}
          </button>
          <button
            v-else
            type="button"
            class="btn btn--ghost row-action"
            :disabled="revertingId !== null"
            @click="emit('revert', item.id)"
          >
            {{ revertingId === item.id ? '撤销中…' : '撤销处理' }}
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { Reminder } from '@/api/reminders'
import {
  DEFAULT_TIMEZONE,
  clockText,
  dateText,
  parseUtc,
  zoneDateTime,
} from '@/utils/datetime'

const props = defineProps<{
  reminders: Reminder[]
  loading: boolean
  error: string
  /* 主文本「项目名 · 提醒标题」用。取不到项目时只显示标题 */
  projectName: string
  /* 项目时区。为空时退回 Asia/Shanghai（CLAUDE.md 第五节） */
  timezone: string
  resolvingId: number | null
  revertingId: number | null
}>()

const emit = defineEmits<{
  resolve: [reminder: Reminder]
  revert: [id: number]
}>()

function titleOf(item: Reminder): string {
  return [props.projectName, item.title].filter((part) => part !== '').join(' · ')
}

function statusText(item: Reminder): string {
  return item.status === 'resolved' ? '已处理' : '待处理'
}

/* 时间统一按项目时区展示（铁律 9）：待处理看创建时间，
   已处理看处理时间；缺 resolved_at 的老行回退到创建时间 */
function metaText(item: Reminder): string {
  const raw = item.status === 'resolved' ? (item.resolved_at ?? item.created_at) : item.created_at
  const at = parseUtc(raw)
  if (!at) return item.status === 'resolved' ? '已处理' : '待处理'

  const parts = zoneDateTime(at, props.timezone || DEFAULT_TIMEZONE)
  const time = `${dateText(parts)} ${clockText(parts)}`
  return item.status === 'resolved' ? `已于 ${time} 处理` : `创建于 ${time}`
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$row-action-height: 28px;

/* ---------- 按钮 ---------- */
/* 和 PendingTab / ReminderView 的 .btn 同一套外观 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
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
/* 外观同 PendingTab / HandledTab 的 .block */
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

.all-card {
  flex: 1;
  min-height: 240px;
}

.card-body {
  flex: 1;
  /* min-height: 0 不能省，否则内容一多就把卡片顶高，overflow-y 失效 */
  min-height: 0;
  overflow-y: auto;
}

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
  min-height: 200px;
  text-align: center;
}

/* ---------- 列表 ---------- */
.all-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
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

.level-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  margin-top: 11px;
  border-radius: 50%;
}

.level-dot--danger {
  background: $color-danger;
}

.level-dot--warning {
  background: $color-warning;
}

.all-main {
  flex: 1;
  min-width: 0;
}

.all-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.all-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
}

/* 状态标签：待处理用主色系，已处理用灰色系——
   已处理是历史记录，不该和当前要做的事抢视觉重量 */
.status-tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: $row-action-height;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  border-radius: 4px;
}

.status-tag--pending {
  color: $color-danger;
  background: $color-danger-light;
}

.status-tag--resolved {
  color: $color-text-secondary;
  background: $color-bg-sidebar;
}

.all-message {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
  word-break: break-word;
}

.all-meta {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-disabled;
}

.row-action {
  height: $row-action-height;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：卡片高度交还内容 ---------- */
@media (max-width: $breakpoint-lg) {
  .all-card {
    flex: none;
    min-height: 0;
  }

  .card-body {
    max-height: 60vh;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  .all-item {
    flex-wrap: wrap;
  }

  .all-main {
    flex: 1 1 calc(100% - 16px);
  }

  .row-action {
    height: 44px;
    margin-left: auto;
    padding: 0 16px;
  }
}
</style>
