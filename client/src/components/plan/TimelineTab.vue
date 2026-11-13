<template>
  <!-- 「时间线」Tab：以里程碑为核心、按截止日期全局排序的竖向时间线。

       排序分五个梯队：逾期 → 进行中 → 未开始 → 已完成 → 没有截止日期。
       不按月分组——月分组会在月份交界处打断那条竖线，读起来是好几段，
       而这里想要的是从上到下一条线看完整个计划。

       任务不单独成列，收在所属里程碑的折叠面板里：
       时间线回答「什么时候要交付什么」，任务展开才看细节。

       数据自己拉：里程碑 + 任务两个接口，和 TasksMilestonesTab 一样。
       projectId 由 PlanView 从地址的 /projects/:id 取出来传进来，
       本组件不读全局 store。 -->
  <div class="timeline-tab">
    <div v-if="loading" class="tab-state">加载中...</div>
    <div v-else-if="error" class="tab-state tab-state--error">{{ error }}</div>
    <div v-else-if="entries.length === 0" class="tab-state">
      还没有里程碑。先到「任务与里程碑」里建一个，这里会按截止日期排成时间线。
    </div>

    <div v-else class="timeline">
      <!-- 每条 = 左日期 + 中轴 + 右卡片。
           竖线不是一条绝对定位的大线，而是每行自己画一段、
           向下多伸一个行距接住下一行（同 OverviewView 的时间线）：
           折叠面板一展开，行高变了线也跟着变，不用重新量整条列表 -->
      <article
        v-for="entry in entries"
        :key="entry.milestone.id"
        class="timeline-item"
        :class="{
          'timeline-item--overdue': entry.tone === 'overdue',
          'timeline-item--done': entry.milestone.status === 'done',
        }"
      >
        <!-- ---------- 左：日期 ---------- -->
        <div
          class="timeline-date"
          :class="{ 'timeline-date--overdue': entry.tone === 'overdue' }"
        >
          <span class="timeline-date-day">{{ entry.dateText }}</span>
          <span class="timeline-date-week">{{ entry.weekdayText }}</span>
          <span v-if="entry.dueSoon" class="timeline-due-soon">即将到期</span>
        </div>

        <!-- ---------- 中：轴 ---------- -->
        <div class="timeline-axis">
          <span class="timeline-dot" :class="`timeline-dot--${entry.tone}`"></span>
        </div>

        <!-- ---------- 右：里程碑卡片 ---------- -->
        <div class="milestone-card">
          <div class="milestone-head">
            <div class="milestone-main">
              <h3 class="milestone-title">{{ entry.milestone.title }}</h3>

              <!-- 标题旁只放一个标签，两个字二选一：
                   逾期了就说逾期几天（比「进行中」更该被看到），
                   没逾期就是状态本身 -->
              <span v-if="entry.overdueDays > 0" class="tag tag--overdue">
                已逾期 {{ entry.overdueDays }} 天
              </span>
              <span v-else class="tag" :class="`tag--${entry.milestone.status}`">
                {{ statusLabel(entry.milestone.status) }}
              </span>
            </div>

            <div class="milestone-side">
              <!-- 悬浮卡片才出现，鼠标移进来以前它占着位置但不显形，
                   所以不会把右边的展开箭头挤动 -->
              <button type="button" class="milestone-detail" @click="viewDetail">
                查看详情 →
              </button>
              <button
                type="button"
                class="milestone-toggle"
                :aria-expanded="isExpanded(entry.milestone.id)"
                :aria-label="`${isExpanded(entry.milestone.id) ? '收起' : '展开'} ${entry.milestone.title} 的任务`"
                @click="toggle(entry.milestone.id)"
              >
                <VanIcon
                  name="arrow-down"
                  class="milestone-toggle-icon"
                  :class="{ 'milestone-toggle-icon--open': isExpanded(entry.milestone.id) }"
                />
              </button>
            </div>
          </div>

          <!-- 进度按任务条数算，和右边「X / Y 项任务」同一套口径；
               按权重的完成率是另一个问题（在任务与里程碑 Tab 的统计方块里），
               两者权重不一时会分开，这是有意的 -->
          <div class="milestone-progress">
            <div class="progress-track">
              <div class="progress-bar" :style="{ width: `${entry.percent}%` }"></div>
            </div>
            <span class="progress-text">{{ entry.doneCount }} / {{ entry.totalCount }} 项任务</span>
          </div>

          <!-- 验收标准。选填，没填就不占这一行；
               表单里是 textarea，保留换行（white-space: pre-wrap），
               长句在卡片宽度内折行，不截断——它就是要对着读的 -->
          <p v-if="entry.milestone.done_criteria" class="milestone-criteria">
            验收标准：{{ entry.milestone.done_criteria }}
          </p>

          <!-- 折叠面板：未完成在前、已完成在后 -->
          <ul v-if="isExpanded(entry.milestone.id)" class="task-list">
            <li v-for="task in entry.tasks" :key="task.id" class="task-row">
              <!-- 圆点档（进行中 / 逾期）不画图标，只剩一个实心点；
                   其余状态仍用状态图标 -->
              <span
                v-if="task.tone"
                class="task-dot"
                :class="`task-dot--${task.tone}`"
              ></span>
              <VanIcon
                v-else
                :name="task.icon"
                class="task-icon"
                :class="`task-icon--${task.status}`"
              />
              <span class="task-title" :class="{ 'task-title--done': task.status === 'done' }">
                {{ task.title }}
              </span>
              <!-- 逾期压过状态本身：一条任务的 status 还是进行中、
                   但已经过了截止日期，这时候「逾期」才是要看的结论，
                   写「进行中」等于把它混进正常的在办里 -->
              <span
                class="tag tag--sm"
                :class="task.tone === 'overdue' ? 'tag--overdue' : `tag--${task.status}`"
              >
                {{ task.tone === 'overdue' ? '逾期' : statusLabel(task.status) }}
              </span>
            </li>
            <li v-if="entry.tasks.length === 0" class="task-empty">
              这个里程碑下还没有任务。
            </li>
          </ul>
        </div>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon as VanIcon } from 'vant'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getTasks, type Task } from '@/api/tasks'
import { calendarDay, parseUtc, zoneDateTime } from '@/utils/datetime'

/* 项目 id 由 PlanView 从地址取出来传进来（同 TasksMilestonesTab）；
   timezone 只给「还剩几天」用——截止日期本身不带时区，
   拿它和「项目当地的今天」相减才对（铁律 9）。
   还没拿到时退回浏览器本地时区 */
const props = defineProps<{
  projectId: number
  timezone?: string
}>()

const emit = defineEmits<{
  /* 「查看详情」的落点是任务与里程碑 Tab：里程碑没有单独的详情页，
     要改它（或看它的验收标准）都在那张表上 */
  viewDetail: []
}>()

function viewDetail(): void {
  emit('viewDetail')
}

/* ---------- 数据 ---------- */
/* 两个接口一起等：时间线离了任何一个都画不出来——没有里程碑就成不了行，
   没有任务就算不出进度和折叠内容。所以这里用一个 Promise.all，
   和 TasksMilestonesTab「各卡各自加载」不同：那边两张表是两块独立区域 */
const milestones = ref<Milestone[]>([])
const tasks = ref<Task[]>([])
const loading = ref(true)
const error = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    const [ms, ts] = await Promise.all([
      getMilestones(props.projectId),
      getTasks(props.projectId),
    ])
    milestones.value = ms
    tasks.value = ts
    /* 这次拉成功了，上一次的失败文案就该消失 */
    error.value = ''
  } catch (err) {
    /* 后端那句话原样透出（「项目不存在」「请求失败：HTTP 500」），
       不自己编一句笼统的「加载失败」 */
    error.value = err instanceof Error ? err.message : '加载时间线失败'
  } finally {
    loading.value = false
  }
}

/* 当前项目换了就重取。immediate 同时顶替首屏加载 */
watch(
  () => props.projectId,
  () => {
    void load()
  },
  { immediate: true },
)

/* ---------- 状态映射 ---------- */
/* 英文枚举存库、界面映射中文（铁律 10）。认不出的状态原样显示，
   不拿「未开始」兜底——那等于替后端编了一个值 */
const STATUS_TEXT: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
}

function statusLabel(status: string): string {
  return STATUS_TEXT[status] ?? status
}

/* 任务行左侧的图标。进行中和逾期改用实心圆点（见 taskToneOf），
   所以这里只剩这几档：完成是对勾、受阻是警告、取消是叉，
   认不出的（含未开始）退回空心圆 */
const TASK_ICONS: Record<string, string> = {
  done: 'success',
  blocked: 'warning-o',
  cancelled: 'cross',
}

function taskIcon(status: string): string {
  return TASK_ICONS[status] ?? 'circle'
}

/* ---------- 时间换算 ---------- */
/* 'YYYY-MM-DD' → 该日期在 UTC 刻度上的零点毫秒数。
   日期本身不带时区，拿 UTC 零点当一根中性的尺子，两个日期相减就是天数；
   格式不对返回 null，由调用方把它当「没有截止日期」处理 */
function dateTick(dueDate: string | null): number | null {
  if (dueDate === null || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null
  return Date.UTC(
    Number(dueDate.slice(0, 4)),
    Number(dueDate.slice(5, 7)) - 1,
    Number(dueDate.slice(8, 10)),
  )
}

/* 项目当地的「今天」，同样拍成 UTC 零点（同 OverviewView / PlanTab 的口径） */
function todayTick(timeZone: string | undefined): number {
  return calendarDay(zoneDateTime(new Date(), timeZone))
}

/* 还剩几天。负数就是已逾期；没有截止日期返回 null（排不出先后） */
function daysLeftOf(dueDate: string | null, today: number): number | null {
  const tick = dateTick(dueDate)
  if (tick === null) return null
  return Math.round((tick - today) / 86_400_000)
}

/* 「MM-DD」。日期部分本身就是这个形状，取后 5 位即可，不用再经 Date 绕一圈 */
function monthDayText(dueDate: string | null): string {
  if (dateTick(dueDate) === null) return '—'
  return (dueDate as string).slice(5)
}

const WEEKDAY_TEXT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function weekdayText(tick: number | null): string {
  if (tick === null) return ''
  return WEEKDAY_TEXT[new Date(tick).getUTCDay()] ?? ''
}

/* completed_at 是 UTC 文本（`YYYY-MM-DD HH:MM:SS`）。用 parseUtc 转成毫秒，
   不直接比字符串：两种写法（带 T / 空格）混在一起时字符串比较会错，
   而这里只关心先后 */
function completedTick(value: string | null): number | null {
  if (value === null) return null
  const date = parseUtc(value)
  return date === null ? null : date.getTime()
}

/* 任务行的展示状态。tone 为空串就按 status 走图标和标签，
   有值就把这一行标成逾期 / 进行中 */
interface TimelineTask {
  id: number
  title: string
  status: string
  icon: string
  /* 左侧图标和右侧标签共用这一档：逾期红点 + 红底「逾期」，
     进行中蓝点。优先级见 taskToneOf */
  tone: '' | 'overdue' | 'active'
}

/* 圆点档：逾期红、进行中蓝。逾期的优先级高于进行中——
   一条已经在拖的任务，首先该看到的是「拖了」（status 还是 in_progress
   也照样按逾期展示）；完成和取消都不催（取消的也不进分母），仍走各自的图标 */
function taskToneOf(task: Task, today: number): TimelineTask['tone'] {
  if (task.status === 'done' || task.status === 'cancelled') return ''
  const due = dateTick(task.due_date)
  if (due !== null && due < today) return 'overdue'
  return task.status === 'in_progress' ? 'active' : ''
}

/* ---------- 排序 ---------- */
/* 五个梯队。数值就是排序优先级，越小越靠前 */
const RANK_OVERDUE = 0
const RANK_IN_PROGRESS = 1
const RANK_NOT_STARTED = 2
const RANK_DONE = 3
const RANK_NO_DUE = 4

/* 「即将到期」的判定窗口：0 <= days_left <= 3 */
const DUE_SOON_DAYS = 3

/* 梯队归属。顺序有讲究：
   1. 没有截止日期的一律垫底，哪怕它已经完成——时间轴上没有位置可放
   2. 已完成排第四，已逾期的已完成不算逾期（都做完了，不该标红催）
   3. 剩下的按逾期 / 进行中 / 未开始分档 */
function rankOf(milestone: Milestone, daysLeft: number | null): number {
  if (daysLeft === null) return RANK_NO_DUE
  if (milestone.status === 'done') return RANK_DONE
  if (daysLeft < 0) return RANK_OVERDUE
  if (milestone.status === 'in_progress') return RANK_IN_PROGRESS
  return RANK_NOT_STARTED
}

interface TimelineEntry {
  milestone: Milestone
  rank: number
  /* 截止日期在 UTC 刻度上的毫秒数，只给排序用，不渲染 */
  dueTick: number | null
  daysLeft: number | null
  /* 逾期几天（正数）。不逾期的都是 0，模板里用它决定要不要出那个标签：
     直接把 -daysLeft 丢给模板的话，那里还得再判一次空和正负 */
  overdueDays: number
  completedTick: number | null
  /* 渲染用的日期文本：第一行 MM-DD，第二行星期几 */
  dateText: string
  weekdayText: string
  dueSoon: boolean
  /* 圆点和日期的颜色档：逾期红、进行中蓝、其余灰 */
  tone: 'overdue' | 'active' | 'idle'
  /* 这个里程碑下的有效任务：取消的不参与任何分母（铁律 4） */
  tasks: TimelineTask[]
  doneCount: number
  totalCount: number
  percent: number
}

/* 折叠面板里：未完成在前、已完成在后。
   sort 是稳定排序，同一组内保持后端给的 id 升序 */
function sortTasksForMilestone(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0),
  )
}

function buildEntry(milestone: Milestone, today: number): TimelineEntry {
  const dueTick = dateTick(milestone.due_date)
  const daysLeft = daysLeftOf(milestone.due_date, today)

  const related: TimelineTask[] = sortTasksForMilestone(
    tasks.value.filter(
      (task) => task.milestone_id === milestone.id && task.status !== 'cancelled',
    ),
  ).map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    icon: taskIcon(task.status),
    tone: taskToneOf(task, today),
  }))
  const doneCount = related.filter((task) => task.status === 'done').length

  const rank = rankOf(milestone, daysLeft)

  return {
    milestone,
    rank,
    dueTick,
    daysLeft,
    /* 只有进了逾期梯队才算逾期：已完成的不催（rankOf 里已经排除掉），
       没截止日期的也谈不上逾期 */
    overdueDays: rank === RANK_OVERDUE && daysLeft !== null ? -daysLeft : 0,
    completedTick: completedTick(milestone.completed_at),
    dateText: monthDayText(milestone.due_date),
    weekdayText: weekdayText(dueTick),
    dueSoon:
      rank !== RANK_DONE &&
      daysLeft !== null &&
      daysLeft >= 0 &&
      daysLeft <= DUE_SOON_DAYS,
    tone:
      rank === RANK_OVERDUE
        ? 'overdue'
        : milestone.status === 'in_progress'
          ? 'active'
          : 'idle',
    tasks: related,
    doneCount,
    totalCount: related.length,
    percent: related.length === 0 ? 0 : Math.round((doneCount / related.length) * 100),
  }
}

/* 同梯队内按截止日期升序：越早到期越靠前。
   没有截止日期（或格式对不上）的那条排后面，两条都没有就按 id 升序。
   同值一律用 id 兜底，否则同一天的两条谁在前由 sort 的实现决定 */
function compareDueAsc(a: TimelineEntry, b: TimelineEntry): number {
  if (a.dueTick === null || b.dueTick === null) {
    if (a.dueTick === null && b.dueTick === null) return a.milestone.id - b.milestone.id
    return a.dueTick === null ? 1 : -1
  }
  if (a.dueTick !== b.dueTick) return a.dueTick - b.dueTick
  return a.milestone.id - b.milestone.id
}

/* 已完成梯队内按完成时间倒序：刚完成的最靠上。
   没有完成时刻的老数据（completed_at 那一列是后加的）垫底 */
function compareCompletedDesc(a: TimelineEntry, b: TimelineEntry): number {
  if (a.completedTick === null && b.completedTick === null) {
    return b.milestone.id - a.milestone.id
  }
  if (a.completedTick === null) return 1
  if (b.completedTick === null) return -1
  if (a.completedTick !== b.completedTick) {
    return a.completedTick < b.completedTick ? 1 : -1
  }
  return b.milestone.id - a.milestone.id
}

/* 全局比较：先按梯队，再按梯队内的规则。
   - 逾期：整组压在最前（RANK_OVERDUE 是最小的 0），组内严格按截止日期升序——
     逾期日期本来就都早于今天，升序即「拖得最久的在最上面」
   - 进行中 / 未开始：截止日期升序
   - 已完成：完成时间倒序
   - 没有截止日期：按 id 升序，也就是建出来的顺序 */
function compareEntries(a: TimelineEntry, b: TimelineEntry): number {
  if (a.rank !== b.rank) return a.rank - b.rank

  /* 逾期单独写一支，不复用下面那条兜底：
     这一档的 dueTick 不可能是 null（daysLeft < 0 就是从它算出来的），
     所以这里只该比日期，不该退到 id 上去 */
  if (a.rank === RANK_OVERDUE) {
    const aTick = a.dueTick ?? Number.MAX_SAFE_INTEGER
    const bTick = b.dueTick ?? Number.MAX_SAFE_INTEGER
    return aTick - bTick || a.milestone.id - b.milestone.id
  }

  if (a.rank === RANK_DONE) return compareCompletedDesc(a, b)

  return compareDueAsc(a, b)
}

/* 全局排成一列，不按月分组。today 每次重算，
   依赖 props.timezone；数据换了（里程碑 / 任务）也跟着重排 */
const entries = computed<TimelineEntry[]>(() => {
  const today = todayTick(props.timezone)
  return milestones.value.map((milestone) => buildEntry(milestone, today)).sort(compareEntries)
})

/* ---------- 折叠面板 ---------- */
/* 只记「哪些是展开的」，默认全收起：时间线的第一眼是里程碑的节奏，
   任务展开才看细节。用数组而不是 Set，赋值整体替换，响应式不依赖
   Set 的变更追踪 */
const expandedIds = ref<number[]>([])

function isExpanded(id: number): boolean {
  return expandedIds.value.includes(id)
}

function toggle(id: number): void {
  expandedIds.value = isExpanded(id)
    ? expandedIds.value.filter((item) => item !== id)
    : [...expandedIds.value, id]
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 外壳和占位时那张卡同一套外观，Tab 切过来不会觉得换了一种页面。
   Tab 面板高度确定（PlanView 的 .tab-panel），这里拿走剩余高度，
   内容多了在自己内部滚，不把整页顶高 */
.timeline-tab {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.tab-state {
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 时间线骨架 ---------- */
/* 每条 = 日期 / 轴 / 卡片三列。列宽和行距写成自定义属性：
   轴上的竖线要按同一个行距往下伸，接住下一行；
   窄屏只改这几个值，三者不会各走各的 */
.timeline-item {
  --date-width: 64px;
  --axis-width: 16px;
  --column-gap: 16px;
  --row-gap: 12px;

  display: grid;
  grid-template-columns: var(--date-width) var(--axis-width) minmax(0, 1fr);
  column-gap: var(--column-gap);

  & + & {
    margin-top: var(--row-gap);
  }
}

/* 轴：只放竖线和圆点。grid 项默认 stretch，
   所以它的高度等于整行（折叠展开时也跟着长） */
.timeline-axis {
  position: relative;
  display: flex;
  justify-content: center;
}

/* 竖线。整条贯穿本行，并向下多伸一个行距接到下一行；
   最后一行不再下伸，线到卡片下沿为止（同 OverviewView 的时间线） */
.timeline-axis::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: calc(var(--row-gap) * -1);
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  background: $color-note-line-neutral;
}

.timeline-item:last-child .timeline-axis::before {
  bottom: 0;
}

/* 圆点。白色描边把竖线在圆点上下断开，看着像「线穿过节点」，
   而不是「线压着节点」 */
.timeline-dot {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  /* 圆心对齐卡片标题行：卡片上内边距 14 + 标题行高 20 / 2 = 24，
     圆点半径 5，所以往下推 19 */
  margin-top: 19px;
  border-radius: 50%;
  box-shadow: 0 0 0 3px $color-bg-page;
  background: $color-text-disabled;

  &--overdue {
    background: $color-danger;
  }

  &--active {
    background: $color-primary;
  }

  &--idle {
    background: $color-text-disabled;
  }
}

/* ---------- 左：日期 ---------- */
.timeline-date {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  /* 和卡片标题同高：标题行高 20、首行 16，往下推 16 就是中心对齐 */
  padding-top: 16px;
  text-align: right;
}

.timeline-date-day {
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  color: $color-text-regular;
}

.timeline-date-week {
  margin-top: 2px;
  font-size: 11px;
  line-height: 14px;
  color: $color-text-secondary;
}

/* 逾期：日期整块变红，扫一眼就知道哪几行要处理 */
.timeline-date--overdue {
  .timeline-date-day,
  .timeline-date-week {
    color: $color-danger;
  }
}

/* 「即将到期」角标：浅黄底 + 深黄字，和风险提示卡同一套配色 */
.timeline-due-soon {
  margin-top: 6px;
  padding: 0 4px;
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
  color: $color-warning;
  background: $color-warning-light;
  border-radius: 3px;
}

/* ---------- 右：里程碑卡片 ---------- */
.milestone-card {
  min-width: 0;
  padding: 14px 16px;
  background: $color-bg-page;
  /* 左边 4px 始终留着，逾期时只换颜色：
     不然逾期卡片的内容会比别的卡片往右挪 3px，整列看着参差 */
  border: 1px solid $color-border;
  border-left: 4px solid $color-border;
  border-radius: 6px;
  transition: box-shadow 0.15s;

  &:hover {
    box-shadow: 0 2px 8px rgba($color-text-primary, 0.08);

    .milestone-detail {
      opacity: 1;
    }
  }
}

/* 逾期高亮：极浅红底 + 左侧红色粗边 */
.timeline-item--overdue .milestone-card {
  background: $color-danger-light;
  border-color: rgba($color-danger, 0.25);
  border-left-color: $color-danger;
}

/* 已完成弱化：整卡降到 0.6。标题不划删除线——
   里程碑标题是这条时间线的主干，划掉反而不好读；
   任务行里的标题仍然划（那是逐项勾掉的清单） */
.timeline-item--done .milestone-card {
  opacity: 0.6;
}

.milestone-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* 标题 + 逾期标签。标题自己按内容宽，标签紧贴标题右边；
   标题太长时由标题让位（min-width: 0 + 省略号），标签不被挤掉 */
.milestone-main {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  gap: 8px;
}

.milestone-title {
  /* 不写 flex: 1：那会把标签推到整行的最右边，和「旁边」不是一回事 */
  flex: 0 1 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 右侧一组：查看详情 / 状态标签 / 展开箭头。
   不许被标题压缩，标签宽度变化时也不跟着跳 */
.milestone-side {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 8px;
}

/* 悬浮才出现。opacity 而不是 display：
   它一直占着位置，出现时不会把右边的标签挤动 */
.milestone-detail {
  padding: 0;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  white-space: nowrap;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}

.milestone-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  border-radius: 4px;
  cursor: pointer;

  &:hover {
    background: $color-hover-bg;
  }
}

.milestone-toggle-icon {
  font-size: 14px;
  transition: transform 0.2s;

  &--open {
    transform: rotate(180deg);
  }
}

/* ---------- 进度 ---------- */
.milestone-progress {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.progress-track {
  flex: 1;
  height: 4px;
  overflow: hidden;
  background: $color-hover-bg;
  border-radius: 2px;
}

.progress-bar {
  height: 100%;
  background: $color-primary;
  border-radius: 2px;
  transition: width 0.2s;
}

/* 已完成换成成功色。整卡已经降到 0.6 且标题带删除线，
   绿色的条仍然留着「这一段做完了」的视觉锚点 */
.timeline-item--done .progress-bar {
  background: $color-success;
}

.progress-text {
  flex: 0 0 auto;
  font-size: 11px;
  color: $color-text-secondary;
}

/* 验收标准：灰色小字，和「X / Y 项任务」同一档辅助信息。
   pre-wrap 保留表单 textarea 里敲的换行；
   overflow-wrap 防止一长串没有空格的路径 / 英文把卡片撑破 */
.milestone-criteria {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: $color-text-secondary;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ---------- 折叠面板：任务列表 ---------- */
.task-list {
  margin: 10px 0 0;
  padding: 8px 0 0;
  list-style: none;
  border-top: 1px solid $color-border;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  font-size: 12px;
}

/* 进行中 / 逾期的实心圆点。8px 的点 + 左右各 3px 外边距 = 14px，
   和一个图标等宽，同一列里换档时任务标题不会左右跳 */
.task-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin: 0 3px;
  border-radius: 50%;

  &--active {
    background: $color-primary;
  }

  &--overdue {
    background: $color-danger;
  }
}

.task-icon {
  flex: 0 0 auto;
  font-size: 14px;
  color: $color-text-secondary;

  &--done {
    color: $color-success;
  }

  &--blocked {
    color: $color-danger;
  }

  &--cancelled {
    color: $color-text-disabled;
  }
}

.task-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;

  &--done {
    color: $color-text-secondary;
    text-decoration: line-through;
  }
}

.task-empty {
  padding: 6px 0;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 状态标签（药丸形） ---------- */
/* 文字色和浅底色成对出现，键名跟后端 status 枚举一致（铁律 10） */
.tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  padding: 1px 8px;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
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

  /* 逾期天数标签。它不是 status 枚举里的一档，是「截止日期已经过了」
     这个派生状态，所以色值和 --blocked 撞了也单独写一条：
     哪天受阻改成橙色，这个红底红字不该跟着动 */
  &--overdue {
    color: $color-danger;
    background: rgba($color-danger, 0.1);
  }
}

/* 任务行里的小一号：这一行宽度本来就紧，标签别和标题抢 */
.tag--sm {
  padding: 0 6px;
  font-size: 11px;
  line-height: 16px;
  border-radius: 8px;
}

/* ---------- 窄屏 ---------- */
/* 左右内边距缩到 16px（CLAUDE.md 第六点五节），
   日期列和列间距一起收窄；三者同改，竖线仍然对得准 */
@media (max-width: $breakpoint-md) {
  .timeline-tab {
    padding: $content-padding-mobile;
  }

  .timeline-item {
    --date-width: 52px;
    --column-gap: 8px;
    --row-gap: 8px;
  }

  .timeline-date-day {
    font-size: 11px;
  }

  .timeline-date-week {
    font-size: 10px;
  }

  .milestone-card {
    padding: 12px;
  }

  /* 触控目标 ≥ 44px。负外边距把多出来的宽度抵掉，
     图标本身仍然贴着卡片的右上角 */
  .milestone-toggle {
    width: 44px;
    height: 44px;
    margin: -10px -8px -10px 0;
  }

  /* 没有 hover，这个入口永远不出现，干脆不占位置 */
  .milestone-detail {
    display: none;
  }
}
</style>
