<template>
  <!-- 项目详情页的「计划与任务」Tab。左右两栏（6.5 : 3.5），
       左栏两张卡：里程碑与任务进度、近期任务（各自定高、内部滚动）；
       右栏三块：项目计划与任务分布、风险提示、NoteTip。

       这是一个纯展示组件：数据由 DetailView 统一加载后传进来，
       不自己发请求——同一页的概览 Tab 已经在用这几个接口，
       这里再拉一遍只会多两次请求，还可能和上面那份对不上。 -->
  <div class="plan-tab">
    <!-- ========== 左栏 ========== -->
    <div class="left-column">
      <!-- ---------- 里程碑与任务进度 ---------- -->
      <section class="block milestone-card">
        <div class="card-body">
          <div v-if="milestonesLoading || tasksLoading" class="card-state">加载中...</div>
          <div v-else-if="milestonesError" class="card-state card-state--error">
            {{ milestonesError }}
          </div>
          <div v-else-if="tasksError" class="card-state card-state--error">{{ tasksError }}</div>

          <div v-else class="milestone-inner">
            <!-- 当前里程碑：第一个 in_progress 的。没有就不编一个，
                 只留一行说明——「没有」和「还没加载出来」是两回事 -->
            <div v-if="currentMilestone === null" class="milestone-empty">暂无进行中的里程碑。</div>
            <div v-else class="milestone-head">
              <div class="milestone-title-line">
                <span class="milestone-title">{{ currentMilestone.title }}</span>
                <span class="tag tag--in_progress">进行中</span>
              </div>
              <div class="milestone-due">目标日期：{{ currentMilestone.due_date ?? '—' }}</div>
            </div>

            <!-- 总体进度条：左边蓝色填充，右边「已完成 / 总数」。
                 填充宽度按任务条数算，和右边文字同一套口径；
                 完成率（按权重）只在上面第一张卡里出现 -->
            <div class="progress">
              <div class="progress-track">
                <div class="progress-bar" :style="{ width: `${overallPercent}%` }"></div>
              </div>
              <span class="progress-text">{{ doneCount }} / {{ validTasks.length }}</span>
            </div>

            <!-- 里程碑列表。每行左边名称，右边「已完成数 / 总数」+ 状态标签。
                 任务数只统计未取消的任务（取消的不该把分母撑大，铁律 4） -->
            <div v-if="milestoneRows.length > 0" class="milestone-list">
              <div v-for="row in milestoneRows" :key="row.id" class="milestone-row">
                <span class="milestone-row-title">{{ row.title }}</span>
                <span class="milestone-row-meta">
                  <span class="milestone-row-count"
                    >{{ row.doneCount }} / {{ row.totalCount }}</span
                  >
                  <span class="tag" :class="`tag--${row.status}`">{{
                    statusLabel(row.status)
                  }}</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- ---------- 近期任务 ---------- -->
      <section class="block task-card">
        <header class="card-header">
          <h2 class="card-title">近期任务</h2>
          <button type="button" class="card-action" @click="goPlan">查看全部任务 →</button>
        </header>

        <div class="card-body">
          <div v-if="tasksLoading" class="card-state">加载中...</div>
          <div v-else-if="tasksError" class="card-state card-state--error">{{ tasksError }}</div>
          <div v-else-if="recentTasks.length === 0" class="card-state">还没有任务。</div>

          <div v-else class="task-list">
            <div v-for="task in recentTasks" :key="task.id" class="task-row">
              <span class="task-main">
                <span class="task-dot" :class="`task-dot--${task.status}`"></span>
                <span class="task-title">#{{ task.id }} {{ task.title }}</span>
              </span>
              <span class="task-meta">
                <span class="task-due">{{ task.due_date ?? '—' }}</span>
                <span class="tag" :class="`tag--${task.status}`">{{
                  statusLabel(task.status)
                }}</span>
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- ========== 右栏 ========== -->
    <aside class="right-column">
      <!-- ---------- 项目计划 + 任务分布（合并卡片） ---------- -->
      <section class="block plan-card">
        <!-- 上半：项目计划 -->
        <header class="card-header">
          <h2 class="card-title">项目计划</h2>
          <button type="button" class="card-action" @click="goPlan">前往项目计划 →</button>
        </header>

        <div class="plan-placeholder">
          <VanIcon name="notes-o" class="plan-placeholder-icon" />
          <p class="plan-placeholder-text">在项目计划中管理更详细的任务安排</p>
        </div>

        <!-- 下半：任务分布 -->
        <header class="card-header">
          <h2 class="card-title">任务分布</h2>
        </header>

        <div class="distribution-body">
          <div v-if="tasksLoading" class="card-state">加载中...</div>
          <div v-else-if="tasksError" class="card-state card-state--error">{{ tasksError }}</div>

          <div v-else class="distribution">
            <!-- 环形图：分段和颜色都在 CSS 里（conic-gradient + variables.scss），
                 JS 只算两个分界点，不碰颜色字面值 -->
            <div
              class="donut"
              :class="{ 'donut--empty': validTasks.length === 0 }"
              :style="donutStyle"
            >
              <div class="donut-hole">
                <span class="donut-value">{{ completionRate }}%</span>
                <span class="donut-label">完成</span>
              </div>
            </div>

            <!-- 图例：数量为 0 的整行不渲染（见 legendItems） -->
            <div v-if="legendItems.length > 0" class="legend">
              <div v-for="item in legendItems" :key="item.key" class="legend-row">
                <span class="legend-dot" :class="`legend-dot--${item.tone}`"></span>
                <span class="legend-label">{{ item.label }}</span>
                <span class="legend-count">{{ item.count }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- ---------- 风险提示 ---------- -->
      <!-- 没有逾期任务时整张卡不渲染：它是「有事要说」的卡，
           写一句「当前有 0 个任务逾期」等于用一行字占掉一个卡位 -->
      <section v-if="!tasksLoading && !tasksError && overdueCount > 0" class="risk-card">
        <div class="risk-body">
          <span class="risk-icon">!</span>
          <span class="risk-text">当前有 {{ overdueCount }} 个任务逾期，请尽快处理。</span>
          <button type="button" class="risk-action" @click="goPlan">查看详情 →</button>
        </div>
      </section>

      <!-- ---------- 口径说明 ---------- -->
      <NoteTip class="note-tip--prose">
        审查将基于当前项目计划，重点关注里程碑的任务完成情况和潜在风险。
      </NoteTip>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Icon as VanIcon } from 'vant'
import NoteTip from '@/components/common/NoteTip.vue'
import type { Milestone } from '@/api/milestones'
import type { Task } from '@/api/tasks'

/* 数据和加载态都由 DetailView 传进来。两路各自的三态分开传，
   不合成一个 ready 标志：里程碑挂了不该让「执行概况」也变成错误。 */
const props = defineProps<{
  projectId: number
  /* 项目时区。判断「今天」和逾期天数时要按它算（铁律 9），
     项目还没加载回来时是 undefined，退回浏览器本地时区 */
  timezone?: string
  milestones: Milestone[]
  milestonesLoading: boolean
  milestonesError: string
  tasks: Task[]
  tasksLoading: boolean
  tasksError: string
}>()

const router = useRouter()

/* 三处出口都跳项目计划页：这一页只做概览，
   改任务 / 看全量都在计划页 */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: props.projectId } })
}

/* ---------- 状态映射 ---------- */
/* 英文枚举存库、界面映射中文（铁律 10）。认不出的状态原样显示，
   不拿「未开始」兜底——那等于替后端编了一个值（同 OverviewTab） */
const statusText: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
}

function statusLabel(status: string): string {
  return statusText[status] ?? status
}

/* ---------- 基础统计 ---------- */
/* 取消的任务不参与任何分母（铁律 4）：既不算完成，也不算待处理。
   所有下面的计数都从这一份有效任务里出，口径只有这一处 */
const validTasks = computed(() => props.tasks.filter((task) => task.status !== 'cancelled'))

const doneCount = computed(() => validTasks.value.filter((task) => task.status === 'done').length)

const inProgressCount = computed(
  () => validTasks.value.filter((task) => task.status === 'in_progress').length,
)

/* 待处理 = 有效任务里既没完成、也没进行中的（not_started / blocked） */
const pendingCount = computed(
  () => validTasks.value.length - doneCount.value - inProgressCount.value,
)

/* 完成率按权重算（铁律 4），和 server/src/utils/stats.ts 的
   calcCompletionRate 同一套口径。权重之和不为正时回 0——
   没有任务、全是取消、或权重加起来是 0，这三种情况除法都没有意义 */
const completionRate = computed(() => {
  const doneWeight = validTasks.value
    .filter((task) => task.status === 'done')
    .reduce((sum, task) => sum + task.weight, 0)
  const totalWeight = validTasks.value.reduce((sum, task) => sum + task.weight, 0)

  return totalWeight > 0 ? Math.round((doneWeight / totalWeight) * 100) : 0
})

/* ---------- 当前里程碑 ---------- */
/* 按需求取第一个 in_progress 的；没有就是 null，不往上找 not_started 顶替。
   列表按 id 升序（后端 ORDER BY id ASC），也就是用户建里程碑的顺序 */
const currentMilestone = computed<Milestone | null>(
  () => props.milestones.find((item) => item.status === 'in_progress') ?? null,
)

/* ---------- 总体进度 ---------- */
/* 进度条宽度按任务条数算，和右边「已完成 / 总数」的文字同一套口径。
   完成率是另一个问题（按权重，在卡片 1 里），两者权重不一时会分开——
   这是有意的，不在这里拿权重去凑那个百分比 */
const overallPercent = computed(() => {
  if (validTasks.value.length === 0) return 0
  return Math.round((doneCount.value / validTasks.value.length) * 100)
})

/* ---------- 里程碑列表 ---------- */
interface MilestoneRow {
  id: number
  title: string
  status: string
  doneCount: number
  totalCount: number
}

const milestoneRows = computed<MilestoneRow[]>(() =>
  props.milestones.map((milestone) => {
    const related = validTasks.value.filter((task) => task.milestone_id === milestone.id)
    return {
      id: milestone.id,
      title: milestone.title,
      status: milestone.status,
      doneCount: related.filter((task) => task.status === 'done').length,
      totalCount: related.length,
    }
  }),
)

/* ---------- 逾期 ---------- */
/* 'YYYY-MM-DD' → UTC 刻度上的毫秒数。日期本身不带时区，
   拿 UTC 零点当一根中性的尺子，两个日期相减就是天数 */
function dueDateTick(dueDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null
  return Date.UTC(
    Number(dueDate.slice(0, 4)),
    Number(dueDate.slice(5, 7)) - 1,
    Number(dueDate.slice(8, 10)),
  )
}

/* 「今天」按项目时区取，再拼成 UTC 零点（同 OverviewTab 的
   zoneParts + milestoneNotice）。时区认不出时退回本地时区 */
interface ZoneParts {
  year: number
  month: number
  day: number
}

function todayParts(timeZone: string | undefined): ZoneParts {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }

  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone })
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', options)
  }

  const parts = formatter.formatToParts(new Date())
  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)

  return { year: pick('year'), month: pick('month'), day: pick('day') }
}

/* 截止日期还剩几天。负数就是已逾期；没填日期返回 null（排不出先后） */
function daysLeft(dueDate: string | null): number | null {
  if (dueDate === null) return null
  const tick = dueDateTick(dueDate)
  if (tick === null) return null

  const now = todayParts(props.timezone)
  const today = Date.UTC(now.year, now.month - 1, now.day)
  return Math.round((tick - today) / 86_400_000)
}

/* 逾期：有截止日期、已过期、且还没完成。
   取消的任务不算——它已经不做了，不该出现在「赶紧处理」里 */
const overdueCount = computed(
  () =>
    validTasks.value.filter((task) => {
      if (task.status === 'done') return false
      const left = daysLeft(task.due_date)
      return left !== null && left < 0
    }).length,
)

/* ---------- 近期任务 ---------- */
/* 「近期」按最近一次更新排（updated_at 降序），同一秒内用 id 兜底
   （CLAUDE.md 第八节的排序规矩）。取前 3 条 */
const recentTasks = computed(() =>
  [...props.tasks]
    .sort((a, b) => {
      if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? 1 : -1
      return b.id - a.id
    })
    .slice(0, 3),
)

/* ---------- 任务分布 ---------- */
/* 环形图的分界点（百分比）。颜色不在这里拼：分段画法写在 CSS 里，
   用的是 variables.scss 的变量，这里只给两个位置。
   逾期不是第四个扇区——它和「其他 / 进行中」在集合上重叠，
   只在图例里单列一条，不参与环形图的分段 */
const donutStyle = computed((): Record<string, string> => {
  const total = validTasks.value.length
  if (total === 0) return {}

  return {
    '--done-end': `${(doneCount.value / total) * 100}%`,
    '--prog-end': `${((doneCount.value + inProgressCount.value) / total) * 100}%`,
  }
})

interface LegendItem {
  key: string
  label: string
  count: number
  tone: 'success' | 'primary' | 'neutral' | 'danger'
}

/* 数量为 0 的图例行整条不渲染：一排「0」既没有信息量，
   还会把别人的占比衬得看不出来 */
const legendItems = computed<LegendItem[]>(() =>
  [
    { key: 'done', label: '已完成', count: doneCount.value, tone: 'success' as const },
    { key: 'in_progress', label: '进行中', count: inProgressCount.value, tone: 'primary' as const },
    { key: 'other', label: '其他 / 未开始', count: pendingCount.value, tone: 'neutral' as const },
    { key: 'overdue', label: '逾期', count: overdueCount.value, tone: 'danger' as const },
  ].filter((item) => item.count > 0),
)
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 两栏 6.5 : 3.5。Tab 内容占满标题区 / 统计方块 / Tab 栏之外的全部高度，
   左栏两张卡在里面平分——高度不再跟着内容长，多出来的行在卡内滚 */
.plan-tab {
  display: flex;
  flex: 1;
  gap: 16px;
  min-height: 0;

  .left-column {
    display: flex;
    flex: 6.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    /* 两张卡等于「高度确定、内容可溢出」的容器，
       所以子项必须能收缩（min-height: 0），否则内容会把卡撑高 */
    min-height: 0;
  }

  .right-column {
    display: flex;
    flex: 3.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    /* 内容比左栏高时在右栏自己滚，不把整页顶开 */
    overflow-y: auto;
  }
}

/* ---------- 卡片外壳 ---------- */
/* 与 OverviewTab / OverviewView 的 .block 同一套外观，只留这一页要用的部分 */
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

/* 卡内滚动容器：标题栏固定，正文超出就在这一层滚 */
.card-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.card-state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 左栏两张卡：平分高度 ---------- */
/* flex-basis 0 让两张卡对半分，而不是按内容多少分；
   min-height: 0 是内部滚动的开关——少了它，flex 项的最小高度
   会退回内容高度，卡又被撑开了 */
.milestone-card,
.task-card {
  flex: 1 1 0;
  min-height: 0;
}

/* ---------- 卡片 1：里程碑与任务进度 ---------- */
/* 内边距挂在内层，加载 / 错误态复用的 .card-state 已经自带 16px */
.milestone-inner {
  padding: 16px;
}

.milestone-empty {
  font-size: 13px;
  color: $color-text-secondary;
}

/* 名称靠左、状态标签顶到行尾：和下面里程碑列表每行的排法一致，
   标签竖着对齐，扫一眼就能顺着看状态 */
.milestone-title-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.milestone-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.milestone-due {
  margin-top: 4px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 进度条：填充宽度由行内样式给，这一层只管样子（同 OverviewTab） */
.progress {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}

.progress-track {
  flex: 1;
  height: 6px;
  background: $color-hover-bg;
  border-radius: 3px;
  overflow: hidden;
}

.progress-bar {
  height: 100%;
  background: $color-primary;
}

.progress-text {
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 里程碑列表：行与行之间一条内缩的分割线 */
.milestone-list {
  margin-top: 12px;
}

.milestone-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  position: relative;

  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 1px;
    background: $color-border;
  }
}

.milestone-row-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: $color-text-primary;
}

.milestone-row-meta {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 8px;
}

.milestone-row-count {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 卡片 3：近期任务 ---------- */
.task-list {
  padding: 4px 16px;
}

.task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  position: relative;

  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 1px;
    background: $color-border;
  }
}

.task-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

/* 状态色圆点。颜色跟 .tag--* 同一套，但不依赖标签存在 */
.task-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;

  &--done {
    background: $color-success;
  }

  &--in_progress {
    background: $color-primary;
  }

  &--not_started,
  &--cancelled {
    background: $color-text-secondary;
  }

  &--blocked {
    background: $color-danger;
  }
}

.task-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: $color-text-primary;
}

.task-meta {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 8px;
}

.task-due {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 状态标签（药丸形） ---------- */
/* 文字色和浅底色成对出现，键名跟后端 status 枚举一致（铁律 10）。
   底色用状态色调透明度，和中性的 $color-hover-bg 分开：
   灰色那一档不是「坏」，只是还没轮到 */
.tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  padding: 1px 8px;
  font-size: 12px;
  line-height: 18px;
  border-radius: 9px;

  &--done {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  &--in_progress {
    color: $color-primary;
    background: $color-primary-light;
  }

  &--not_started {
    color: $color-text-secondary;
    background: $color-hover-bg;
  }

  &--blocked {
    color: $color-danger;
    background: rgba($color-danger, 0.1);
  }

  &--cancelled {
    color: $color-text-secondary;
    background: $color-hover-bg;
  }
}

/* ---------- 卡片 4：项目计划 ---------- */
/* 这张卡里的两个标题（项目计划 / 任务分布）都不画底线：
   上下两段本来就没有分割线，标题再来一条会把卡片切成三块 */
.plan-card .card-header {
  border-bottom: none;
}

.plan-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  /* 下面紧接任务分布，不再有分割线；底部留 16px 和 .distribution-body 的
     16px 内边距对齐，两段之间的空隙不至于叠成 40px */
  padding: 16px;
  text-align: center;
}

/* 图标用主色：它是这个入口唯一的视觉重心，灰掉后整块像禁用态 */
.plan-placeholder-icon {
  font-size: 32px;
  color: $color-primary;
}

.plan-placeholder-text {
  margin: 0;
  font-size: 11px;
  color: $color-text-secondary;
}

/* ---------- 卡片 4：任务分布 ---------- */
.distribution-body {
  padding: 16px;
}

.distribution {
  display: flex;
  align-items: center;
  gap: 20px;
}

/* 环形图。用 conic-gradient 画三段：已完成 → 进行中 → 其余。
   两个分界点由 JS 写进自定义属性（--done-end / --prog-end），
   颜色仍然只在 SCSS 里出现 */
.donut {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background: conic-gradient(
    $color-success 0 var(--done-end, 0),
    $color-primary var(--done-end, 0) var(--prog-end, 0),
    $color-hover-bg var(--prog-end, 0) 100%
  );

  /* 一条任务都没有：整个圆是中性灰，不摆三段颜色 */
  &--empty {
    background: $color-hover-bg;
  }
}

/* 中间挖空，露出卡片白底。比外圈小一圈，形成环宽 */
.donut-hole {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 68px;
  height: 68px;
  border-radius: 50%;
  background: $color-bg-page;
}

.donut-value {
  font-size: 16px;
  font-weight: 600;
  color: $color-text-primary;
}

.donut-label {
  font-size: 11px;
  color: $color-text-secondary;
}

.legend {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.legend-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.legend-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;

  &--success {
    background: $color-success;
  }

  &--primary {
    background: $color-primary;
  }

  &--neutral {
    background: $color-text-secondary;
  }

  &--danger {
    background: $color-danger;
  }
}

.legend-label {
  min-width: 0;
  color: $color-text-secondary;
}

.legend-count {
  margin-left: auto;
  padding-left: 12px;
  font-weight: 600;
  color: $color-text-primary;
}

/* ---------- 卡片 5：风险提示 ---------- */
/* 浅橙底 + 左侧感叹号。整块不是 .block：它是一条提醒，
   套上卡片外壳会和上下两张真的卡片抢分量 */
.risk-card {
  flex: 0 0 auto;
  background: $color-warning-light;
  border: 1px solid rgba($color-warning, 0.25);
  border-radius: 6px;
}

.risk-body {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  font-size: 12px;
}

.risk-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  font-weight: 700;
  color: $color-warning-light;
  background: $color-warning;
  border-radius: 50%;
}

.risk-text {
  min-width: 0;
  color: $color-warning;
}

.risk-action {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 0;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  white-space: nowrap;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* ---------- NoteTip ---------- */
/* 右栏最后一块，不参与伸缩；行距沿用 NoteTip 的 --prose */
.note-tip--prose {
  flex: 0 0 auto;
}

/* ---------- 窄屏：两栏堆叠 ---------- */
/* 和详情页其他 Tab 同一个断点：≤ $breakpoint-lg 放弃并排，
   整页滚动（高度交还内容，理由见 OverviewTab 的同一档媒体查询） */
@media (max-width: $breakpoint-lg) {
  .plan-tab {
    flex: none;
    flex-direction: column;
    min-height: 0;

    .left-column,
    .right-column {
      flex: none;
      width: 100%;
      /* 堆叠后高度由内容决定，`overflow-y: auto` 会变成永远不触发的空壳 */
      overflow: visible;
    }

    /* 左栏两张卡退回内容高度：外层高度已经不确定了，
       再留着 flex-basis 0 会被压成一条线 */
    .left-column .milestone-card,
    .left-column .task-card {
      flex: 0 0 auto;
    }

    .left-column .card-body {
      overflow: visible;
    }
  }
}
</style>
