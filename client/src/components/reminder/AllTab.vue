<template>
  <!-- 提醒页「全部」Tab：待处理 + 已处理混在一张表里。
       筛选、分页、勾选都在本地完成（直接截取 ReminderView 已经拉下来的
       status=all 列表），处理 / 撤销 / 批量请求仍交给父组件发——
       父组件负责写库后重新拉列表和弹 Toast，这里只负责界面状态 -->
  <section class="block all-card">
    <!-- ---------- 顶部工具栏 ---------- -->
    <div class="toolbar">
      <div class="toolbar-left">
        <label class="search">
          <van-icon name="search" class="search-icon" aria-hidden="true" />
          <input
            v-model="searchKeyword"
            type="search"
            placeholder="搜索项目名、任务名…"
            aria-label="搜索提醒"
          />
        </label>

        <select v-model="statusFilter" class="filter-select" aria-label="状态筛选">
          <option value="all">全部状态</option>
          <option value="pending">仅看未处理</option>
          <option value="resolved">仅看已处理</option>
        </select>

        <select v-model="rangeFilter" class="filter-select" aria-label="时间筛选">
          <option value="all">全部时间</option>
          <option value="7d">近7天</option>
          <option value="30d">近30天</option>
        </select>
      </div>

      <div class="toolbar-right">
        <span v-if="selectedIds.size > 0" class="selected-hint">
          已选 {{ selectedIds.size }} 条
        </span>
        <button
          type="button"
          class="btn btn--primary"
          :disabled="selectedIds.size === 0 || batchResolving || rowBusy"
          @click="submitBatch"
        >
          {{ batchResolving ? '处理中…' : '标记已处理' }}
        </button>
        <button
          type="button"
          class="btn btn--ghost"
          :disabled="markingAll || pendingTotal === 0 || rowBusy"
          @click="emit('markAllRead')"
        >
          {{ markingAll ? '处理中…' : '全部标记已读' }}
        </button>
      </div>
    </div>

    <!-- ---------- 列表 ---------- -->
    <div class="card-body">
      <!-- 列头必须和行在同一个滚动容器里：滚动条占的是 card-body 的宽度，
           表头若留在外面，行会比表头窄一条滚动条，右侧固定列整体左移。
           放进 card-body 后固定吸顶，滚动时列名一直可见 -->
      <div class="list-head">
        <label class="select-all">
          <input
            type="checkbox"
            :checked="allSelected"
            :disabled="pagePendingIds.length === 0"
            @change="toggleAll"
          />
          全选
        </label>
        <span class="head-cell">提醒</span>
        <span class="head-cell">关联对象</span>
        <span class="head-cell">状态</span>
        <span class="head-cell">触发时间</span>
        <span class="head-cell">操作</span>
      </div>

      <!-- 加载 → 失败 → 空 → 列表，优先级同其他两个 Tab -->
      <div v-if="loading" class="state">加载中...</div>
      <div v-else-if="error" class="state state--error">{{ error }}</div>
      <div v-else-if="filtered.length === 0" class="state state--empty">
        <div>
          <p class="empty-text">
            {{ reminders.length === 0 ? '暂无提醒' : '没有符合条件的提醒' }}
          </p>
          <button
            v-if="reminders.length > 0"
            type="button"
            class="link-button"
            @click="resetFilters"
          >
            清空筛选
          </button>
        </div>
      </div>

      <template v-else>
        <section v-for="group in groups" :key="group.key" class="group">
          <!-- 今天 / 昨天后面跟具体日期；更早不写日期，那一组可能横跨很多天 -->
          <h3 class="group-title">
            <span class="group-label">{{ group.label }}</span>
            <span v-if="group.date" class="group-date">{{ group.date }}</span>
          </h3>

          <ul class="group-list">
            <li
              v-for="item in group.items"
              :key="item.id"
              class="row"
              :class="{ 'row--resolved': item.status === 'resolved' }"
            >
              <!-- 已处理的行不能再批量标记，留一个同宽占位保持列对齐 -->
              <span class="cell cell-check">
                <input
                  v-if="item.status === 'pending'"
                  type="checkbox"
                  :checked="selectedIds.has(item.id)"
                  :disabled="batchResolving"
                  :aria-label="`选择提醒：${item.title}`"
                  @change="toggle(item.id)"
                />
              </span>

              <div class="cell cell-main">
                <p class="row-title">{{ titleOf(item) }}</p>
                <p class="row-message">{{ item.message }}</p>
              </div>

              <div class="cell cell-related">
                <van-icon
                  :name="relatedOf(item).icon"
                  class="related-icon"
                  aria-hidden="true"
                />
                <span class="related-text">{{ relatedOf(item).text }}</span>
              </div>

              <div class="cell cell-status">
                <span class="status-tag" :class="statusClass(item)">
                  {{ statusText(item) }}
                </span>
              </div>

              <div class="cell cell-time">{{ triggerText(item) }}</div>

              <div class="cell cell-actions">
                <button
                  v-if="item.status === 'pending'"
                  type="button"
                  class="link-button"
                  :disabled="resolvingId !== null || batchResolving"
                  @click="emit('resolve', item)"
                >
                  {{ resolvingId === item.id ? '处理中…' : '标记已处理' }}
                </button>
                <button
                  v-else
                  type="button"
                  class="link-button"
                  :disabled="revertingId !== null || batchResolving"
                  @click="emit('revert', item.id)"
                >
                  {{ revertingId === item.id ? '撤销中…' : '撤销处理' }}
                </button>
                <button type="button" class="link-button" @click="openSource(item)">
                  查看
                </button>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <!-- ---------- 底部分页 ---------- -->
    <footer v-if="!loading && !error && filtered.length > 0" class="pager">
      <span class="pager-total">共 {{ filtered.length }} 条</span>

      <div class="pager-controls">
        <button
          type="button"
          class="pager-button"
          :disabled="currentPage === 1"
          @click="currentPage -= 1"
        >
          上一页
        </button>

        <template v-for="(page, index) in pageNumbers" :key="`${page}-${index}`">
          <span v-if="page === 'ellipsis'" class="pager-ellipsis">…</span>
          <button
            v-else
            type="button"
            class="pager-button"
            :class="{ 'pager-button--active': page === currentPage }"
            :aria-current="page === currentPage ? 'page' : undefined"
            @click="currentPage = page"
          >
            {{ page }}
          </button>
        </template>

        <button
          type="button"
          class="pager-button"
          :disabled="currentPage === pageCount"
          @click="currentPage += 1"
        >
          下一页
        </button>

        <span class="pager-size">每页 {{ PAGE_SIZE }} 条</span>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'
import type { Reminder } from '@/api/reminders'
import { getMilestones } from '@/api/milestones'
import {
  DEFAULT_TIMEZONE,
  clockText,
  dateText,
  daysBetween,
  parseUtc,
  zoneDateTime,
} from '@/utils/datetime'

const props = defineProps<{
  reminders: Reminder[]
  loading: boolean
  error: string
  /* 主文本「项目名 · 提醒标题」用。取不到项目时只显示标题 */
  projectName: string
  /* 「查看」跳回项目计划 / Git 页，以及查里程碑名称用 */
  projectId: number
  /* 项目时区。为空时退回 Asia/Shanghai（CLAUDE.md 第五节） */
  timezone: string
  resolvingId: number | null
  revertingId: number | null
  /* 批量处理 / 全部标记已读在途。请求由父组件发，这里只用来禁用按钮 */
  batchResolving: boolean
  markingAll: boolean
}>()

const emit = defineEmits<{
  resolve: [reminder: Reminder]
  revert: [id: number]
  /* 批量处理：一次提交选中的 id */
  batchResolve: [ids: number[]]
  /* 全部标记已读：父组件知道 projectId，这里只发信号 */
  markAllRead: []
}>()

const router = useRouter()

/* ---------- 筛选 ---------- */
type StatusFilter = 'all' | 'pending' | 'resolved'
type RangeFilter = 'all' | '7d' | '30d'

const searchKeyword = ref('')
const statusFilter = ref<StatusFilter>('all')
/* 时间下拉默认「全部时间」：只给 7 / 30 两档的话，更早的记录
   一进页面就被藏起来，用户会以为数据丢了 */
const rangeFilter = ref<RangeFilter>('all')

/* 搜索范围包含项目名、提醒标题、说明和关联对象文案，
   和后端 keyword 只搜 title 不同——本地已经有完整数据，不必刻意收窄 */
function matchesKeyword(item: Reminder, keyword: string): boolean {
  const haystack = [
    props.projectName,
    item.title,
    item.message,
    relatedOf(item).text,
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(keyword)
}

const filtered = computed<Reminder[]>(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  const now = Date.now()

  return props.reminders.filter((item) => {
    if (statusFilter.value !== 'all' && item.status !== statusFilter.value) {
      return false
    }

    if (rangeFilter.value !== 'all') {
      const at = parseUtc(item.created_at)
      if (!at) return false
      const days = rangeFilter.value === '7d' ? 7 : 30
      if (now - at.getTime() > days * 86_400_000) return false
    }

    if (keyword !== '' && !matchesKeyword(item, keyword)) return false
    return true
  })
})

/* 后端 status=all 的顺序是「待处理在前、按严重度排」，直接拿来分组
   会出现「今天 / 昨天 / 更早 / 今天」这种重复分组。
   全部 Tab 是流水视角，统一按触发时间倒序，分组才有意义 */
const sorted = computed<Reminder[]>(() =>
  [...filtered.value].sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return a.created_at < b.created_at ? 1 : -1
    }
    return b.id - a.id
  }),
)

/* ---------- 分页 ---------- */
const PAGE_SIZE = 10

const currentPage = ref(1)

const pageCount = computed(() =>
  Math.max(1, Math.ceil(sorted.value.length / PAGE_SIZE)),
)

const pageItems = computed<Reminder[]>(() => {
  const start = (currentPage.value - 1) * PAGE_SIZE
  return sorted.value.slice(start, start + PAGE_SIZE)
})

/* 页码条：总数不多时全列；多了只留首页、末页和当前页附近，
   中间用省略号。不引入分页组件，十个一页的数据量不值得 */
type PageNumber = number | 'ellipsis'

const pageNumbers = computed<PageNumber[]>(() => {
  const total = pageCount.value
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1)
  }

  const keep = new Set<number>([
    1,
    total,
    currentPage.value - 1,
    currentPage.value,
    currentPage.value + 1,
  ])
  const pages = [...keep]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b)

  const result: PageNumber[] = []
  let previous = 0
  for (const page of pages) {
    if (previous !== 0 && page - previous > 1) result.push('ellipsis')
    result.push(page)
    previous = page
  }
  return result
})

function resetFilters(): void {
  searchKeyword.value = ''
  statusFilter.value = 'all'
  rangeFilter.value = 'all'
}

/* ---------- 勾选 ---------- */
/* 只有未处理的行能勾选：批量接口只会处理 pending，允许勾选已处理行
   只会让用户以为它也会被“再处理”一次 */
const selectedIds = ref<Set<number>>(new Set())

const pagePendingIds = computed<number[]>(() =>
  pageItems.value
    .filter((item) => item.status === 'pending')
    .map((item) => item.id),
)

const allSelected = computed(
  () =>
    pagePendingIds.value.length > 0 &&
    pagePendingIds.value.every((id) => selectedIds.value.has(id)),
)

function toggle(id: number): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

/* 全选只作用于当前页的未处理行；取消勾选清空全部（含其他页已选的） */
function toggleAll(): void {
  if (allSelected.value) {
    selectedIds.value = new Set()
    return
  }

  const next = new Set(selectedIds.value)
  for (const id of pagePendingIds.value) next.add(id)
  selectedIds.value = next
}

function submitBatch(): void {
  if (selectedIds.value.size === 0) return
  emit('batchResolve', [...selectedIds.value])
}

/* 「全部标记已读」作用于整个项目，不受当前筛选影响 */
const pendingTotal = computed(
  () => props.reminders.filter((item) => item.status === 'pending').length,
)

/* 单条处理 / 撤销在途。此时批量按钮一起禁用：
   两条写请求并发打同一张表，虽然结果幂等，但会让「已处理 N 条」的数字
   和用户看到的对不上 */
const rowBusy = computed(
  () => props.resolvingId !== null || props.revertingId !== null,
)

/* 筛选条件一变就回第一页，并清空勾选：
   筛选后看不见的行不该继续留在勾选里，否则点「标记已处理」
   会处理到用户当前根本没看到的记录 */
watch([searchKeyword, statusFilter, rangeFilter], () => {
  currentPage.value = 1
  selectedIds.value = new Set()
})

watch(pageCount, (total) => {
  if (currentPage.value > total) currentPage.value = total
})

/* 父组件重新拉完列表（处理 / 撤销 / 批量之后）会换一个新数组，
   此时上一轮的勾选已经过时，直接清空 */
watch(
  () => props.reminders,
  () => {
    selectedIds.value = new Set()
  },
)

/* ---------- 时间线分组 ---------- */
type GroupKey = 'today' | 'yesterday' | 'earlier'

interface DayGroup {
  key: GroupKey
  label: string
  /* 「更早」没有统一日期，显示为空 */
  date: string
  items: Reminder[]
}

/* 按触发时间（created_at）落在项目时区的哪一天分组。
   pageItems 已经按时间倒序，按原顺序分桶即可，组内不用再排 */
const groups = computed<DayGroup[]>(() => {
  const timeZone = props.timezone || DEFAULT_TIMEZONE
  const today = zoneDateTime(new Date(), timeZone)

  const buckets: Record<GroupKey, Reminder[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  }

  for (const item of pageItems.value) {
    const at = parseUtc(item.created_at)
    if (!at) {
      buckets.earlier.push(item)
      continue
    }

    const diff = daysBetween(today, zoneDateTime(at, timeZone))
    if (diff <= 0) buckets.today.push(item)
    else if (diff === 1) buckets.yesterday.push(item)
    else buckets.earlier.push(item)
  }

  const definitions: { key: GroupKey; label: string }[] = [
    { key: 'today', label: '今天' },
    { key: 'yesterday', label: '昨天' },
    { key: 'earlier', label: '更早' },
  ]

  const result: DayGroup[] = []
  for (const { key, label } of definitions) {
    const items = buckets[key]
    if (items.length === 0) continue

    let date = ''
    const first = items[0]
    if (key !== 'earlier' && first) {
      const at = parseUtc(first.created_at)
      if (at) date = dateText(zoneDateTime(at, timeZone))
    }

    result.push({ key, label, date, items })
  }

  return result
})

/* ---------- 里程碑名称 ---------- */
/* reminders 行里只有 source_id（`milestone:3`），没有名称。
   规格要求关联列显示「里程碑名称」，所以按项目拉一次里程碑做映射。
   拉不到就退回 `里程碑 #3`，不影响列表其他内容 */
const milestoneNames = ref<Map<number, string>>(new Map())

async function loadMilestones(): Promise<void> {
  if (!props.projectId) return

  try {
    const list = await getMilestones(props.projectId)
    milestoneNames.value = new Map(list.map((item) => [item.id, item.title]))
  } catch {
    /* 辅助信息，失败不弹错、不挡列表 */
    milestoneNames.value = new Map()
  }
}

watch(
  () => props.projectId,
  () => {
    void loadMilestones()
  },
  { immediate: true },
)

/* ---------- 文案 ---------- */
function titleOf(item: Reminder): string {
  return [props.projectName, item.title].filter((part) => part !== '').join(' · ')
}

/* source_id 形如 `task:12` / `milestone:3` / `snapshot:57` */
function relatedOf(item: Reminder): { icon: string; text: string } {
  const [kind, rawId] = item.source_id.split(':')
  const id = Number(rawId)

  if (kind === 'task') {
    return { icon: 'todo-list-o', text: `任务 #${id}` }
  }

  if (kind === 'milestone') {
    const name = milestoneNames.value.get(id)
    return { icon: 'flag-o', text: name ?? `里程碑 #${id}` }
  }

  if (kind === 'snapshot') {
    return { icon: 'description-o', text: `快照 #${id}` }
  }

  /* 后端加了新前缀而前端还没跟上的兜底：把原值显示出来，
     比空一列更容易定位问题 */
  return { icon: 'info-o', text: item.source_id || item.type }
}

function statusText(item: Reminder): string {
  return item.status === 'resolved' ? '已处理' : '未处理'
}

/* 未处理按严重度分红 / 黄两档；已处理统一灰色 */
function statusClass(item: Reminder): string {
  if (item.status === 'resolved') return 'status-tag--resolved'
  return `status-tag--${item.level}`
}

/* 触发时间统一按项目时区展示（铁律 9），精确到分钟。
   今天 / 昨天写相对说法，省掉一列重复的日期；更早的用「11月10日 14:30」，
   和分组标题的口径一致（HandledTab 也这么写）。
   相对日期按自然日算，不受时分和夏令时影响（daysBetween） */
function triggerText(item: Reminder): string {
  const at = parseUtc(item.created_at)
  if (!at) return item.created_at || '—'

  const timeZone = props.timezone || DEFAULT_TIMEZONE
  const parts = zoneDateTime(at, timeZone)
  const clock = clockText(parts)
  const diff = daysBetween(zoneDateTime(new Date(), timeZone), parts)

  if (diff <= 0) return `今天 ${clock}`
  if (diff === 1) return `昨天 ${clock}`
  return `${dateText(parts)} ${clock}`
}

/* 「查看」跳回提醒的来源：任务 / 里程碑在计划页，快照在 Git 审查页 */
function openSource(item: Reminder): void {
  const [kind] = item.source_id.split(':')
  const name = kind === 'snapshot' ? 'git' : 'plan'
  void router.push({ name, params: { id: props.projectId } })
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 行内操作按钮和状态标签共用的高度，两者在同一行看起来才平行 */
$row-action-height: 24px;

/* 列头高度。列头和数据行在同一个滚动容器里，分组标题要吸在列头下方，
   两处必须用同一个值，否则滚动时标题会被列头压住或露出一条缝 */
$list-head-height: 33px;

/* 列头和数据行共用一套列宽，两处分别写死就对不齐了。
   第一列放勾选框 + 全选文字；主列吃掉剩余宽度 */
$grid-columns: 72px minmax(0, 1fr) 150px 76px 136px 132px;

/* ---------- 按钮 ---------- */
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

  /* 「标记已处理」有勾选时才是主按钮，没勾选时置灰——
     它是这一页唯一的批量写操作，值得占一个实心色的位置 */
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

/* ---------- 卡片 ---------- */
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

/* ---------- 顶部工具栏 ---------- */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 16px;
  padding: 12px 16px;
  border-bottom: 1px solid $color-border;
}

.toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  min-width: 0;
}

.toolbar-right {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 12px;
}

/* 搜索框：图标绝对定位在左侧，输入框自己让出 30px */
.search {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 240px;

  .search-icon {
    position: absolute;
    left: 10px;
    font-size: 14px;
    color: $color-text-secondary;
    pointer-events: none;
  }

  input {
    width: 100%;
    height: 32px;
    padding: 0 12px 0 30px;
    font-size: 13px;
    font-family: inherit;
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
    border-radius: 6px;
    outline: none;

    &::placeholder {
      color: $color-text-disabled;
    }

    &:focus {
      border-color: $color-primary;
    }
  }
}

.filter-select {
  height: 32px;
  padding: 0 8px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  &:focus {
    outline: none;
    border-color: $color-primary;
  }
}

.selected-hint {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

/* ---------- 列头 ---------- */
/* 在 card-body 内部吸顶，和行共用同一个宽度（含滚动条），列才会对齐 */
.list-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: grid;
  grid-template-columns: $grid-columns;
  align-items: center;
  gap: 12px;
  height: $list-head-height;
  padding: 0 16px;
  font-size: 12px;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

.select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: $color-text-secondary;
  cursor: pointer;
  user-select: none;

  input {
    width: 14px;
    height: 14px;
    margin: 0;
    cursor: pointer;
  }

  input:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
}

/* ---------- 列表容器 ---------- */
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

.empty-text {
  margin: 0;
}

/* ---------- 分组 ---------- */
/* 组标题吸顶：列表滚动时当前是「今天」还是「更早」一直可见。
   停在列头下方，不和列头叠在一起 */
.group-title {
  position: sticky;
  top: $list-head-height;
  z-index: 1;
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  padding: 10px 16px 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  background: $color-bg-page;
}

.group-label {
  color: $color-text-primary;
}

.group-date {
  font-weight: 600;
  color: $color-text-secondary;
}

.group-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* ---------- 数据行 ---------- */
/* 行高由「提醒」列（标题 + 说明）撑开，其余单行内容的列统一垂直居中：
   之前用 flex-start + 各列 1~2px 的 padding-top 手动对基线，
   只要标题换行或说明空掉就会错位 */
.row {
  position: relative;
  display: grid;
  grid-template-columns: $grid-columns;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;

  /* 行间分割线用伪元素画：border 会把每行顶高 1px，行数多了会累积偏差 */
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

.cell {
  min-width: 0;
}

/* 勾选框 14px：交给行的 align-items: center 垂直居中 */
.cell-check {
  display: flex;
  align-items: center;

  input {
    width: 14px;
    height: 14px;
    margin: 0;
    cursor: pointer;
  }

  input:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
}

.row-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
  word-break: break-word;
}

.row-message {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
  word-break: break-word;
}

/* 已处理是历史记录：标题和说明都划掉、降灰，让未处理的行先被看到 */
.row--resolved {
  .row-title,
  .row-message {
    color: $color-text-secondary;
    text-decoration: line-through;
  }

  .row-message {
    color: $color-text-disabled;
  }
}

.cell-related {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  line-height: 18px;
  color: $color-text-regular;

  .related-icon {
    flex: 0 0 auto;
    font-size: 14px;
    color: $color-text-secondary;
  }
}

.related-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 状态、时间与关联对象一样是单行内容，靠行的 align-items: center 居中 */
.cell-status,
.cell-time {
  display: flex;
  align-items: center;
}

.status-tag {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  border-radius: 4px;
}

.status-tag--danger {
  color: $color-danger;
  background: $color-danger-light;
}

.status-tag--warning {
  color: $color-warning;
  background: $color-warning-light;
}

.status-tag--resolved {
  color: $color-text-secondary;
  background: $color-bg-sidebar;
}

.cell-time {
  font-size: 12px;
  line-height: 18px;
  color: $color-text-secondary;
  white-space: nowrap;
}

/* 每一列都从左边缘起排，列头和数据才在同一条竖线上 */
.cell-actions {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
}

.link-button {
  display: inline-flex;
  align-items: center;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  line-height: 18px;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
  white-space: nowrap;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

/* ---------- 分页 ---------- */
.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 16px;
  font-size: 12px;
  color: $color-text-secondary;
  border-top: 1px solid $color-border;
}

.pager-total {
  white-space: nowrap;
}

.pager-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pager-button {
  min-width: 28px;
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
  font-family: inherit;
  color: $color-text-regular;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 4px;
  cursor: pointer;

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &--active {
    color: $color-bg-page;
    background: $color-primary;
    border-color: $color-primary;
  }
}

.pager-ellipsis {
  color: $color-text-disabled;
}

.pager-size {
  margin-left: 4px;
  color: $color-text-disabled;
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

  /* 列宽收一档，主列仍然吃剩余空间 */
  .list-head,
  .row {
    grid-template-columns: 56px minmax(0, 1fr) 120px 70px 116px 120px;
    gap: 10px;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  .toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding: 12px 16px;
  }

  .toolbar-left {
    gap: 8px;
  }

  .search {
    width: auto;
    flex: 1 1 100%;
  }

  .filter-select {
    flex: 1 1 calc(50% - 4px);
    height: 40px;
  }

  .toolbar-right {
    justify-content: stretch;
    gap: 8px;
  }

  .toolbar-right .btn {
    flex: 1;
    height: 44px;
  }

  .selected-hint {
    width: 100%;
  }

  /* 列头只留「全选」，其余列名在窄屏上没有意义。
     高度随内容走，不再吸顶；分组标题相应回到顶部 */
  .list-head {
    position: static;
    display: flex;
    align-items: center;
    height: auto;
    padding: 10px 16px;
  }

  .group-title {
    top: 0;
  }

  .list-head .head-cell {
    display: none;
  }

  .select-all {
    min-height: 24px;
  }

  /* 一行拆成两块：主文本独占第一行，其余信息折到下面 */
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 14px 16px;
  }

  /* 窄屏是上下堆叠，勾选框跟标题首行对齐比居中更好点 */
  .cell-check {
    flex: 0 0 auto;
    align-self: flex-start;
    padding-top: 2px;
  }

  .cell-main {
    flex: 1 1 calc(100% - 24px);
  }

  .cell-related,
  .cell-status,
  .cell-time {
    align-self: center;
  }

  .cell-related {
    margin-left: 24px;
  }

  .cell-actions {
    /* 单独的第三行：宽度扣掉左边距，否则 100% + 24px 会撑出横向滚动 */
    flex: 1 1 calc(100% - 24px);
    justify-content: flex-start;
    gap: 24px;
    margin-left: 24px;
  }

  .link-button {
    /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
    min-height: 44px;
  }

  .cell-time {
    white-space: normal;
  }

  .pager {
    justify-content: center;
  }

  .pager-size {
    flex: 1 1 100%;
    margin-left: 0;
    text-align: center;
  }
}
</style>
