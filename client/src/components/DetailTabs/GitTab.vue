<template>
  <!-- 项目详情页的「Git 状态」Tab：2×2 卡片。
       提交趋势走 GET /api/projects/:projectId/trends；
       分支、仓库状态、近期活动走同一个聚合接口
       GET /api/projects/:projectId/git-dashboard（一次请求拿三块）。 -->
  <div class="git-tab">
    <!-- ---------- 分支概览 ---------- -->
    <!-- 分支来自请求时现采的 git for-each-ref，当前分支由后端判定：
         detached HEAD 时没有「当前分支」，这里也就不显示标记 -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">分支概览</h2>
      </header>

      <div class="card-body">
        <div v-if="dashboardLoading && !dashboard" class="card-state">加载中...</div>
        <!-- 采集失败和「确实没有分支」对界面是同一个结果：没东西可列。
             后端已经回 500 区分了这两件事，这里不必再编两套文案 -->
        <div
          v-else-if="!dashboard || branches.length === 0"
          class="card-state"
          :title="dashboardError || undefined"
        >
          暂无数据
        </div>

        <template v-else>
          <div v-for="branch in branches" :key="branch.name" class="branch-row">
            <span class="branch-dot" :class="{ 'branch-dot--current': branch.is_current }"></span>
            <span class="branch-name" :class="{ 'branch-name--current': branch.is_current }">
              {{ branch.name }}
            </span>
            <span v-if="branch.is_current" class="branch-tag">当前分支</span>
            <span class="branch-latest"
              >最新提交：{{ latestCommitText(branch.last_commit_time) }}</span
            >
          </div>
        </template>
      </div>
    </section>

    <!-- ---------- 提交趋势 ---------- -->
    <!-- 数据来自项目自己的仓库：后端跑一次只读的 git log，按项目时区
         把作者时间归到每一天（server/src/routes/trends.ts）。
         切换范围只换数据，图表实例一直是同一个（CommitTrendChart 内部
         用 setOption 更新，不重建） -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">提交趋势</h2>

        <div class="range-picker">
          <!-- 原生 select：一个三选项的小下拉，用不到 Vant 的弹层。
               v-model 绑定的是数字 7 / 14 / 30（值来自 :value 的绑定），
               接口参数直接拿它用 -->
          <select v-model="selectedDays" class="range-select" aria-label="提交趋势统计范围">
            <option :value="7">近7天</option>
            <option :value="14">近14天</option>
            <option :value="30">近30天</option>
          </select>
          <van-icon name="arrow-down" class="range-caret" aria-hidden="true" />
        </div>
      </header>

      <div class="card-body chart-body">
        <!-- 图表常驻，加载 / 失败只用一层覆盖文字，不卸载图表：
             卸载后再挂载就得重新 init，动画和已经画好的坐标轴都会丢 -->
        <CommitTrendChart :dates="trendDates" :counts="trendCounts" />

        <div v-if="initialTrendLoading" class="chart-state">加载中...</div>
        <div v-else-if="trendError" class="chart-state chart-state--error">
          {{ trendError }}
        </div>
      </div>
    </section>

    <!-- ---------- 仓库状态 ---------- -->
    <!-- 未提交变更数读最新快照；未推送 / 未拉取由后端跑
         git rev-list 对比上游引用（只读）。没配远程时后两项按 0 计 -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">仓库状态</h2>
      </header>

      <div class="card-body">
        <div v-if="dashboardLoading && !dashboard" class="card-state">加载中...</div>
        <div v-else-if="!dashboard" class="card-state" :title="dashboardError || undefined">
          暂无数据
        </div>

        <template v-else>
          <div v-for="item in repoStats" :key="item.label" class="repo-row">
            <span class="repo-icon">
              <van-icon :name="item.icon" aria-hidden="true" />
            </span>
            <span class="repo-label">{{ item.label }}</span>
            <span class="repo-value" :class="{ 'repo-value--active': item.active }">{{
              item.value
            }}</span>
          </div>
        </template>
      </div>
    </section>

    <!-- ---------- 近期活动 ---------- -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">近期活动</h2>
        <!-- 跳全局「Git 审查」页（/projects/:id/git），那边有完整的工作区和分支明细 -->
        <button type="button" class="card-action" @click="goGit">查看更多 →</button>
      </header>

      <div class="card-body">
        <div v-if="dashboardLoading && !dashboard" class="card-state">加载中...</div>
        <div
          v-else-if="!dashboard || activities.length === 0"
          class="card-state"
          :title="dashboardError || undefined"
        >
          暂无数据
        </div>

        <!-- 时间线：圆点绝对定位在左边，竖线画在每条记录的 ::before 上，
             最后一条不画，免得线条拖出列表之外 -->
        <div v-else class="timeline">
          <!-- hash 天然唯一，同一天同标题的两条提交也不会撞 key -->
          <div v-for="item in activities" :key="item.hash" class="timeline-item">
            <span class="timeline-dot"></span>

            <div class="activity-body">
              <span class="activity-time">{{ relativeTime(item.time) }}</span>
              <div class="activity-text">
                <span class="activity-message">{{ item.message }}</span>
                <span class="activity-author">由 {{ item.author }} 提交</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
/* 模板里写 <van-icon>，Vue 会把短横线形式解析到这个 PascalCase 导入 */
import { Icon as VanIcon } from 'vant'
import { getGitDashboard, type GitDashboard } from '@/api/gitDashboard'
import { getCommitTrend, type TrendDays } from '@/api/trends'

/* ECharts 体积不小（按需引入后仍约 500KB）。只有切到本 Tab 才需要，
   异步加载把它拆成独立 chunk，详情页其他三个 Tab 不用付这份体积 */
const CommitTrendChart = defineAsyncComponent(() => import('@/components/CommitTrendChart.vue'))

/* 项目 id 由详情页从路由里取，和别的 Tab 一样由父组件传下来 */
const props = defineProps<{ projectId: number }>()

const router = useRouter()

/* 「近期活动」卡片右上角「查看更多」跳 Git 审查页。按 name + params 拼地址，
   和概览 Tab 的「查看仓库状态」是同一个出口（路由名见 router/index.ts） */
function goGit(): void {
  router.push({ name: 'git', params: { id: props.projectId } })
}

/* ---------- Git 状态聚合数据（分支 / 仓库状态 / 近期活动） ----------
   三块卡片共用一次请求：后端一次采完同一个仓库，分开请求会出现
   「分支是新的、提交列表还是旧的」这种彼此矛盾的组合 */
const dashboard = ref<GitDashboard | null>(null)
const dashboardLoading = ref(false)
const dashboardError = ref('')

const branches = computed(() => dashboard.value?.branches ?? [])
const activities = computed(() => dashboard.value?.recent_activities ?? [])

/* 请求序号：和趋势那边同理。项目切得快时先发的请求可能后回来，
   只认最后一次，否则卡片会停在上一个项目的数据上 */
let dashboardSeq = 0

async function loadDashboard(): Promise<void> {
  const seq = (dashboardSeq += 1)
  dashboardLoading.value = true
  /* 先清掉旧项目的数据：留着会让新项目的卡片在加载期间显示别人的
     分支和提交，比空着更误导 */
  dashboard.value = null

  try {
    const data = await getGitDashboard(props.projectId)
    if (seq !== dashboardSeq) return

    dashboard.value = data
    dashboardError.value = ''
  } catch (err) {
    if (seq !== dashboardSeq) return
    dashboardError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === dashboardSeq) dashboardLoading.value = false
  }
}

/* ---------- 时间显示 ---------- */
/* 后端发的是 UTC 文本 'YYYY-MM-DD HH:mm:ss'（铁律 9），这里先按 UTC 解析。
   相对时间只用两个绝对时刻的差，和项目时区无关，所以不需要 timezone。
   格式不对时退回 '—'，不让一条坏数据把整张卡片打崩 */
function parseUtc(text: string | null): Date | null {
  if (text === null) return null
  const ms = Date.parse(`${text.replace(' ', 'T')}Z`)
  return Number.isNaN(ms) ? null : new Date(ms)
}

function relativeTime(text: string | null): string {
  const at = parseUtc(text)
  if (at === null) return '—'

  /* 负数说明本机时钟比提交时间还早，按「刚刚」兜住 */
  const minutes = Math.floor((Date.now() - at.getTime()) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}分钟前`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前`

  return `${Math.floor(hours / 24)}天前`
}

/* 分支还没有提交时，说「暂无提交」比显示一个破折号清楚 */
function latestCommitText(text: string | null): string {
  return text === null ? '暂无提交' : relativeTime(text)
}

/* ---------- 提交趋势 ---------- */
/* 下拉选中的窗口。默认 7 天，选项来自 :value 的数字绑定 */
const selectedDays = ref<TrendDays>(7)

/* 图表数据。日期和计数分开存，形状和接口返回的 dates / counts 一致，
   由 CommitTrendChart 直接画 */
const trendDates = ref<string[]>([])
const trendCounts = ref<number[]>([])
const trendLoading = ref(false)
const trendError = ref('')

/* 第一次拿到数据之前显示「加载中」。之后切换 7 / 14 天时保留旧图，
   只让新数据回来时平滑替换——每次都盖一层「加载中」会闪得很难看 */
const initialTrendLoading = computed(() => trendLoading.value && trendDates.value.length === 0)

/* 请求序号：连着切 7 → 14 → 7 时，先发的请求可能后回来。
   只认最后一次请求的结果，否则图会停在中途某一档上，和下拉框对不上 */
let trendSeq = 0

async function loadTrend(): Promise<void> {
  const seq = (trendSeq += 1)
  trendLoading.value = true

  try {
    const trend = await getCommitTrend(props.projectId, selectedDays.value)
    /* 过期的响应直接丢掉，连错误状态也不写：它对应的已经不是
       用户当前选中的那一档了 */
    if (seq !== trendSeq) return

    trendDates.value = trend.dates
    trendCounts.value = trend.counts
    trendError.value = ''
  } catch (err) {
    if (seq !== trendSeq) return
    trendError.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === trendSeq) trendLoading.value = false
  }
}

/* 换范围只重新取数，图表实例跟着组件活着，内部走 setOption */
watch(selectedDays, () => {
  void loadTrend()
})

/* 详情页从项目 A 换到项目 B 时组件可能被复用，id 变了要重取 */
watch(
  () => props.projectId,
  () => {
    void loadTrend()
    void loadDashboard()
  },
)

onMounted(() => {
  void loadTrend()
  void loadDashboard()
})

/* ---------- 卡片 3：仓库状态 ---------- */
interface RepoStat {
  /* Vant 图标名。三种状态分别用文档 / 上行箭头 / 下行箭头 */
  icon: string
  label: string
  value: string
  /* true 用主色（数量大于 0），false 用灰色（0 或未知） */
  active: boolean
}

function countStat(icon: string, label: string, count: number | null, unit: string): RepoStat {
  /* 未知（最新快照采集失败 / 还没审查过）时不写成 0：
     0 是在说「工作区是干净的」，而那时根本没读到数据 */
  if (count === null) {
    return { icon, label, value: '暂无数据', active: false }
  }
  return { icon, label, value: `${count} ${unit}`, active: count > 0 }
}

const repoStats = computed<RepoStat[]>(() => {
  const status = dashboard.value?.status
  return [
    countStat('records-o', '未提交的更改', status?.uncommitted ?? null, '个文件'),
    countStat('arrow-up', '未推送的提交', status?.unpushed ?? null, '次提交'),
    countStat('arrow-down', '未拉取的远程更新', status?.unpulled ?? null, '个'),
  ]
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 2×2，四张卡等宽等高：两行按 1fr 平分剩余高度，不跟着内容
   长短变形（分支少的时候第一行不会被压扁）。minmax(0, 1fr)
   允许行内收缩，卡片内容超了走 card-body 自己的滚动。
   和 PlanTab 一样，Tab 内容占满 Tab 栏之外的全部高度 */
.git-tab {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 16px;
  flex: 1;
  min-height: 0;
}

/* ---------- 卡片外壳 ---------- */
/* 和 PlanTab / OverviewTab 的 .block 同一套外观，只保留这一页用到的部分。
   标题栏下沿一条横线，把标题和内容分开 */
.block {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: 0 0 auto;
  min-height: 48px;
  padding: 0 20px;
  border-bottom: 1px solid $color-border;
}

/* 标题：左边一条 3×10 的蓝竖线，紧跟文字。
   竖线用 ::before 画，不需要额外 DOM */
.card-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;

  &::before {
    content: '';
    flex: 0 0 auto;
    width: 3px;
    height: 10px;
    background: $color-primary;
    border-radius: 1px;
  }
}

.card-body {
  flex: 1;
  min-height: 0;
  padding: 0 20px 16px;
  font-size: 13px;
  color: $color-text-secondary;
  overflow-y: auto;
}

/* 加载 / 空状态。内边距只给纵向：横向由 .card-body 统一提供，
   两边都加会变成双倍缩进（同 PlanTab 的 .card-state） */
.card-state {
  padding: 16px 0;
  font-size: 13px;
  color: $color-text-secondary;
  overflow-wrap: anywhere;
}

/* ---------- 卡片 1：分支概览 ---------- */
/* 行高固定 44px，每行底部一条浅灰线。最后一行不画：
   线是行与行之间的分隔，画在收尾处会像还有内容没显示。
   右边那列时间用 margin-left: auto 推到底，名字再长也只截断名字 */
.branch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;

  &:not(:last-child) {
    border-bottom: 1px solid $color-border;
  }
}

.branch-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: $color-text-disabled;

  /* 当前分支用主色；其余分支只做「存在」的标记 */
  &--current {
    background: $color-primary;
  }
}

.branch-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: $color-text-primary;

  &--current {
    font-weight: 600;
  }
}

.branch-tag {
  flex: 0 0 auto;
  padding: 1px 8px;
  font-size: 12px;
  line-height: 18px;
  color: $color-primary;
  background: $color-primary-light;
  border-radius: 4px;
}

.branch-latest {
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 12px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 卡片 2：提交趋势 ---------- */
/* 下拉：外观画在外层 select 上，箭头单独用 van-icon 定位。
   appearance: none 去掉各浏览器原生箭头，换成一个和页面一致的。
   选中值变的是图表的查询窗口，不是本地过滤 */
.range-picker {
  position: relative;
  flex: 0 0 auto;

  .range-select {
    height: 28px;
    padding: 0 26px 0 10px;
    font-size: 12px;
    font-family: inherit;
    color: $color-text-regular;
    background: $color-bg-page;
    border: 1px solid $color-border;
    border-radius: 4px;
    appearance: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid $color-primary;
      outline-offset: 1px;
    }
  }

  .range-caret {
    position: absolute;
    top: 50%;
    right: 9px;
    font-size: 10px;
    color: $color-text-secondary;
    transform: translateY(-50%);
    /* 箭头只是装饰，点击要落到底下的 select 上 */
    pointer-events: none;
  }
}

/* 图表区。高度对齐设计稿里折线图区的高度（约 200px）。
   position: relative 给「加载中 / 失败」那层覆盖文字做定位参照 */
.chart-body {
  position: relative;
  height: 200px;
  /* 覆盖层贴着卡片内边距之内，不出到卡片外 */
  overflow: hidden;
}

/* 加载 / 失败的文字盖在图上。半透明白底让底下的旧折线淡下去，
   但又不至于把整块区域挖成一个洞 */
.chart-state {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: $color-text-secondary;
  background: rgba(255, 255, 255, 0.85);

  &--error {
    color: $color-danger;
  }
}

/* ---------- 卡片 3：仓库状态 ---------- */
/* 行与行之间一条横线，线只铺内容宽度（左右靠 card-body 的内边距缩进） */
.repo-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 8px 0;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.repo-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  color: $color-text-regular;
  background: $color-hover-bg;
  border-radius: 6px;

  /* Vant 用 font 简写把 .van-icon 定死在 14px，这里显式再写一次
     （同 Step3Review），尺寸跟着图标底框走 */
  .van-icon {
    font-size: 14px;
  }
}

.repo-label {
  min-width: 0;
  color: $color-text-primary;
}

/* 0 和未知用灰色：那是「没事」的状态，不该抢注意力；
   大于 0 才用主色提醒 */
.repo-value {
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 12px;
  font-weight: 600;
  color: $color-text-secondary;

  &--active {
    color: $color-primary;
  }
}

/* ---------- 卡片 4：近期活动 ---------- */
.card-action {
  flex: 0 0 auto;
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

.timeline {
  padding-top: 8px;
}

.timeline-item {
  position: relative;
  padding-left: 18px;

  & + & {
    margin-top: 20px;
  }

  /* 竖线：从圆点下沿连到下一个圆点上方。最后一条不画，
     否则线条会拖出列表之外，看上去像还有内容 */
  &:not(:last-child)::before {
    content: '';
    position: absolute;
    top: 12px;
    bottom: -16px;
    /* 圆点 8px 宽、左贴 0，中心在 4px，1px 的线取 3.5px 才对齐 */
    left: 3.5px;
    width: 1px;
    background: $color-border;
  }
}

.timeline-dot {
  position: absolute;
  top: 4px;
  left: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: $color-primary;
}

/* 时间占固定宽度的一列，提交说明和作者挤在右边一列：
   两行的左边缘因此对齐，不随文案长短漂移 */
.activity-body {
  display: flex;
  gap: 12px;
  min-width: 0;
}

.activity-time {
  flex: 0 0 56px;
  font-size: 12px;
  color: $color-text-secondary;
}

.activity-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.activity-message {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
  /* 提交说明可能很长，允许在任意位置换行，不顶破卡片 */
  overflow-wrap: anywhere;
}

.activity-author {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 窄屏 ---------- */
/* ≤ $breakpoint-lg 放弃 2×2，改成一列整页滚动（同 PlanTab 的断点）。
   768 到 1200 之间侧栏还在，两列各只剩 300px 上下，
   分支名和时间会挤成一团，不如提前堆叠 */
@media (max-width: $breakpoint-lg) {
  .git-tab {
    flex: none;
    grid-template-columns: 1fr;
    /* 堆叠后高度交给内容，别再让最后一行吃掉剩余高度 */
    grid-template-rows: none;
  }
}
</style>
