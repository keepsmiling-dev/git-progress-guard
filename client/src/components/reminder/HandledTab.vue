<template>
  <!-- 提醒页「已处理」Tab：按处理时间分成今天 / 昨天 / 更早三组，
       每组是一条浅灰时间线。列表由 ReminderView 按 status=resolved
       从后端取，这里只负责分组和渲染；撤销处理交给父组件发请求 -->
  <section class="block handled-card">
    <div class="card-body">
      <!-- 加载 → 失败 → 空 → 列表，优先级同待处理 -->
      <div v-if="loading" class="state">加载中...</div>
      <div v-else-if="error" class="state state--error">{{ error }}</div>
      <div v-else-if="reminders.length === 0" class="state state--empty">
        暂无已处理提醒
      </div>

      <div v-else class="timeline">
        <!-- 竖线画在 track 上，只覆盖分组列表；底部的「没有更多了」
             在 track 外面，竖线不会跟着穿过去 -->
        <div class="timeline-track">
          <section
            v-for="group in groups"
            :key="group.key"
            class="timeline-group"
          >
            <!-- 今天 / 昨天后面跟具体日期（黑色标签 + 灰色日期）；
                 更早不写日期，因为那一组可能横跨很多天，写一个日期反而误导 -->
            <h3 class="group-title">
              <!-- 分组起点的大圆点，压在时间轴竖线上；卡片行的小点另有其点，
                   两者大小差一档，用来区分「这一组从哪天开始」和「这一条记录」 -->
              <span class="group-dot" aria-hidden="true"></span>
              <span class="group-label">{{ group.label }}</span>
              <span v-if="group.date" class="group-date">{{ group.date }}</span>
            </h3>

            <ul class="group-list">
              <li
                v-for="item in group.items"
                :key="item.id"
                class="timeline-item"
              >
                <span class="timeline-dot" aria-hidden="true"></span>

                <article class="resolved-card">
                  <van-icon
                    name="passed"
                    class="resolved-icon"
                    aria-hidden="true"
                  />

                  <div class="resolved-main">
                    <p class="resolved-title">{{ titleOf(item) }}</p>
                    <p class="resolved-message">{{ item.message }}</p>
                  </div>

                  <div class="resolved-side">
                    <p class="resolved-time">
                      <van-icon
                        name="clock-o"
                        class="resolved-clock"
                        aria-hidden="true"
                      />
                      <span>
                        已于
                        <strong class="resolved-time-value">
                          {{ timeOf(item, group.key) }}
                        </strong>
                        处理
                      </span>
                    </p>

                    <!-- 时间和「撤销处理」之间的竖线，把两者分隔成
                         同一行里的左右两段 -->
                    <span class="resolved-rule" aria-hidden="true"></span>

                    <button
                      type="button"
                      class="resolved-undo"
                      :disabled="revertingId !== null"
                      @click="emit('revert', item.id)"
                    >
                      {{ revertingId === item.id ? '撤销中…' : '撤销处理' }}
                    </button>
                  </div>
                </article>
              </li>
            </ul>
          </section>
        </div>

        <!-- 时间线底部：没有更多了。两侧横线从文字开始向两端渐隐，
             表示这个列表到头了，不是加载中断 -->
        <p class="timeline-end">
          <span
            class="timeline-end-line timeline-end-line--start"
            aria-hidden="true"
          ></span>
          <span class="timeline-end-text">没有更多了</span>
          <span
            class="timeline-end-line timeline-end-line--end"
            aria-hidden="true"
          ></span>
        </p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'
import type { Reminder } from '@/api/reminders'
import {
  DEFAULT_TIMEZONE,
  clockText,
  dateText,
  daysBetween,
  parseUtc,
  zoneDateTime,
  type ZoneDateTime,
} from '@/utils/datetime'

const props = defineProps<{
  reminders: Reminder[]
  loading: boolean
  error: string
  /* 主标题「项目名 · 提醒标题」用。取不到项目时只显示标题 */
  projectName: string
  /* 项目时区。为空时退回 Asia/Shanghai（CLAUDE.md 第五节） */
  timezone: string
  /* 正在撤销的记录 id；同一时间只允许撤销一条，连点不会发两次 */
  revertingId: number | null
}>()

const emit = defineEmits<{
  revert: [id: number]
}>()

type GroupKey = 'today' | 'yesterday' | 'earlier'

interface ResolvedGroup {
  key: GroupKey
  label: string
  /* 「更早」没有统一日期，显示为空 */
  date: string
  items: Reminder[]
}

/* 处理时间：正常路径一定有 resolved_at；老数据或异常行缺这一列时
   回退到 created_at，至少还能分到某一天，不让整条记录消失 */
function handledAt(item: Reminder): string {
  return item.resolved_at ?? item.created_at
}

/* 按处理时间落在项目时区的哪一天分组。
   后端已经按时间倒序排过，这里按原顺序分桶，组内顺序不需要再排。
   「更早」可能包含很多天，所以标题不写日期；卡片右侧的时间补上
   月日，单看一条也知道是哪天处理的 */
const groups = computed<ResolvedGroup[]>(() => {
  const timeZone = props.timezone || DEFAULT_TIMEZONE
  const today = zoneDateTime(new Date(), timeZone)

  const buckets: Record<GroupKey, Reminder[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  }

  for (const item of props.reminders) {
    const at = parseUtc(handledAt(item))
    /* 解析不出来就归到更早，不让一条脏数据把整组渲染搞崩 */
    if (!at) {
      buckets.earlier.push(item)
      continue
    }

    const diff = daysBetween(today, zoneDateTime(at, timeZone))
    if (diff <= 0) {
      buckets.today.push(item)
    } else if (diff === 1) {
      buckets.yesterday.push(item)
    } else {
      buckets.earlier.push(item)
    }
  }

  const definitions: { key: GroupKey; label: string }[] = [
    { key: 'today', label: '今天' },
    { key: 'yesterday', label: '昨天' },
    { key: 'earlier', label: '更早' },
  ]

  const groups: ResolvedGroup[] = []
  for (const { key, label } of definitions) {
    const items = buckets[key]
    if (items.length === 0) continue

    /* 日期取组里第一条自己的日子，不是今天的日子：
       昨天那一组的标题要写「昨天 11月11日」，不能跟着今天写成 11月12日。
       组内所有项本来就落在同一天，取第一条即可 */
    let date = ''
    const first = items[0]
    if (key !== 'earlier' && first) {
      const at = parseUtc(handledAt(first))
      if (at) date = dateText(zoneDateTime(at, timeZone))
    }

    groups.push({ key, label, date, items })
  }

  return groups
})

function titleOf(item: Reminder): string {
  return [props.projectName, item.title].filter((part) => part !== '').join(' · ')
}

/* 今天的卡片只给时刻：日期已经在分组标题里。
   更早那一组没有标题日期，所以带上月日 */
function timeOf(item: Reminder, group: GroupKey): string {
  const at = parseUtc(handledAt(item))
  if (!at) return '—'

  const parts: ZoneDateTime = zoneDateTime(
    at,
    props.timezone || DEFAULT_TIMEZONE,
  )
  const clock = clockText(parts)
  return group === 'earlier' ? `${dateText(parts)} ${clock}` : clock
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 卡片 ---------- */
/* 外观同 PendingTab / ReminderView 的 .block */
.block {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: none;
  border-radius: 6px;
}

/* 占满左栏剩余高度，内容多了在 .card-body 里滚 */
.handled-card {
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

/* ---------- 时间线 ---------- */
.timeline {
  padding: 14px 16px 16px;
}

/* 竖线只画在分组列表这一段（track）上：底部的「没有更多了」在 track 外面，
   线不会跟着穿过去。分组之间不断开，看起来才是一条时间线而不是三段 */
.timeline-track {
  position: relative;

  &::before {
    content: '';
    position: absolute;
    /* track 从 .timeline 的内容区开始，上边距 6px */
    top: 6px;
    /* 末端停在最后一张卡片上方 4px，不顶到卡片下沿 */
    bottom: 4px;
    /* 圆点半径 4px - 线宽一半 0.5px */
    left: 3.5px;
    width: 1px;
    background: $color-border;
  }
}

/* 列表末尾的「没有更多了」：左右两条横线等分剩余宽度，
   越靠近文字越实、越往两端越淡，收尾而不抢戏 */
.timeline-end {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 24px 0 0;
  /* 和卡片左边缘对齐后再居中，居中轴落在卡片区域中间，而不是把左侧时间轴也算进去 */
  padding-left: 20px;
  font-size: 12px;
  line-height: 18px;
  color: $color-text-secondary;
  white-space: nowrap;
}

.timeline-end-line {
  flex: 1;
  height: 1px;

  &--start {
    background: linear-gradient(to right, transparent, $color-border);
  }

  &--end {
    background: linear-gradient(to left, transparent, $color-border);
  }
}

/* 分组标题在线的右侧，和卡片文字同一条左边缘（16 + 20 = 36px） */
.group-title {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 10px;
  padding-left: 20px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
}

/* 分组起点圆点：直径 18px，圆心对准竖线（时间轴左内边距 16px + 4px），
   left -5px = 16 + 20 - 16(自身宽) - 4(圆心偏移)。
   top 0px：标题行高 18px，圆点同为 18px，和标题文字垂直居中 */
.group-dot {
  position: absolute;
  top: 0;
  left: -5px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: $color-note-line-neutral;
}

.group-label {
  color: $color-text-primary;
}

/* 具体日期用灰色，和黑色标签分开：一组里真正有信息量的是「今天 / 昨天」 */
.group-date {
  color: $color-text-secondary;
  font-weight: 600;
}

.timeline-group + .timeline-group {
  margin-top: 18px;
}

.group-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.timeline-item {
  position: relative;
  padding-left: 20px;

  & + & {
    margin-top: 10px;
  }
}

/* 卡片行的小点：比分组起点的大点小一档、颜色也更浅，
   只做「这一行是时间线上的一条」的定位，不和标题抢视觉重量。
   圆心仍对准竖线：left 1px + 半径 3px = 4px（竖线在 4px 处）。
   垂直居中于卡片标题：卡片内边距 12px + 标题行高 18px 的一半 = 21px，
   圆点直径 6px，往上退一半就是 top 18px */
.timeline-dot {
  position: absolute;
  top: 18px;
  left: 1px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: $color-border;
}

/* ---------- 已处理卡片 ---------- */
/* 比待处理卡片低饱和：浅灰底、灰勾，主标题仍用正文黑色，
   但副文本和右侧时间都比待处理那边淡一档 */
.resolved-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  background: $color-bg-sidebar;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.resolved-icon {
  flex: 0 0 auto;
  margin-top: 1px;
  font-size: 16px;
  line-height: 20px;
  color: $color-text-disabled;
}

.resolved-main {
  flex: 1;
  min-width: 0;
}

.resolved-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
  word-break: break-word;
}

.resolved-message {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
  word-break: break-word;
}

/* 右侧一组：「已于…处理」和「撤销处理」左右并排同一行，
   中间用一条短竖线分隔（不加宽度，靠 gap 撑开）。
   align-self: center 让它相对整张卡片垂直居中，而卡片本身是
   align-items: flex-start（主文本从顶部开始），两者互不影响 */
.resolved-side {
  display: flex;
  align-self: center;
  align-items: center;
  flex: 0 0 auto;
  gap: 12px;
}

.resolved-time {
  display: flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: $color-text-secondary;
  white-space: nowrap;
}

.resolved-clock {
  font-size: 14px;
  color: $color-text-secondary;
}

/* 「已于 … 处理」里的时刻是这一行唯一要强调的信息，用主文字色加粗 */
.resolved-time-value {
  font-weight: 600;
  color: $color-text-primary;
}

/* 时间和操作之间的分隔线：竖线，高度和这一行的行高一致（20px），
   两侧文字才像包在同一块高度里；再矮就像文字旁边的一颗脏点 */
.resolved-rule {
  flex: 0 0 auto;
  width: 1px;
  height: 35px;
  background: $color-border;
}

.resolved-undo {
  padding: 0;
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

/* ---------- 窄屏（≤ $breakpoint-lg）：卡片高度交还内容 ---------- */
@media (max-width: $breakpoint-lg) {
  .handled-card {
    flex: none;
    min-height: 0;
  }

  .card-body {
    /* 整页滚动时全铺出来会把页面拉很长，内容区限高内部滚动 */
    max-height: 60vh;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 右侧那组在 375px 上和主文本挤不开，折到卡片下方；
     它自己仍是一行（时间 | 竖线 | 撤销），靠左对齐主文本边缘 */
  .resolved-card {
    flex-wrap: wrap;
  }

  .resolved-main {
    flex: 1 1 calc(100% - 26px);
  }

  .resolved-side {
    width: 100%;
    margin-left: 26px;
  }

  .resolved-undo {
    /* 触控目标 ≥ 44px */
    min-height: 44px;
    padding: 0 4px;
  }
}
</style>
