<template>
  <!-- 审查历史列表页（/report）。数据来自 client/src/api/reviews.ts 的
       GET /api/projects/:id/reviews，取项目最近 100 条**报告**（reviews 表），
       不是快照：一份快照上可能有多条评估（重试、反馈重评都在同一张表上追加行）。

       同一份报告被反馈修正过 N 次时，这些修正是一条单线（父报告的
       parent_review_id 指向被反馈的那一份），列表按家族折叠：
       最新一份当主行，历史版本收在它下面。点主行主体进报告详情，
       点最右侧箭头只展开 / 收起，不跳转 -->

  <div class="reports">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <h1 class="page-title">审查历史</h1>
      <p class="page-subtitle">
        <template v-if="loading">正在加载审查记录...</template>
        <template v-else-if="error">审查记录暂时不可用。</template>
        <template v-else>{{ repoName }} · 本地只读采集 · 最近 {{ reviews.length }} 份报告</template>
      </p>
    </header>

    <!-- ---------- 列表 ---------- -->
    <section class="block list-card">
      <!-- 重评请求级失败（409 / 400 / 500）：在列表内说清原因，
           列表本身保持可读，用户可以换一行再试 -->
      <p v-if="retryError !== ''" class="list-state list-state--error">{{ retryError }}</p>

      <!-- 三态互斥：加载中 / 加载失败 / 空。都占列表的位置，
           不把标题区一起换掉——「审查历史」这个标题跟接口无关 -->
      <div v-if="loading" class="list-state">加载中...</div>
      <div v-else-if="error" class="list-state list-state--error">{{ error }}</div>
      <div v-else-if="groups.length === 0" class="list-state">还没有审查记录</div>

      <ul v-else class="report-list">
        <!-- 一行 = 一个家族。主行是这条反馈链的最新报告（叶子），
             祖先收在展开区里。分隔线挂在 li 上而不是链接上，
             否则 hover 底色会盖住线 -->
        <li v-for="group in groups" :key="group.leaf.id" class="report-group">
          <div class="report-row">
            <!-- 主体是 RouterLink：触控目标覆盖整行（≥ 44px），窄屏也点得中。
                 地址带上 ?review=，指定打开这一条评估——同一快照上的旧版本
                 不带参数会被「取最新」覆盖掉 -->
            <RouterLink
              :to="linkOf(group.leaf)"
              class="report-link"
              :aria-label="`查看报告 #${group.leaf.id}（${group.leaf.time}）`"
            >
              <!-- 左半：编号 + 时间 + 触发方式。编号排最前、颜色最重：
                   用户扫列表时先认「这是哪份报告」，再看时间。
                   历史版本数用灰底小标签跟在后面，它是补充信息，
                   不抢时间的注意力 -->
              <span class="report-when">
                <span class="report-id">#{{ group.leaf.id }}</span>
                <span class="report-time">{{ group.leaf.time }}</span>
                <span class="report-sep">·</span>
                <span class="report-trigger">{{ group.leaf.trigger }}</span>
                <span v-if="group.ancestors.length > 0" class="report-history">
                  含 {{ group.ancestors.length }} 个历史版本
                </span>
              </span>

              <!-- 右半：结论状态 +（采集失败时）采集状态。
                   状态打包成 flags，窄屏换行时箭头仍留在最右 -->
              <span class="report-flags">
                <span class="report-status" :class="`report-status--${group.leaf.tone}`">
                  <span class="report-dot"></span>
                  {{ group.leaf.statusText }}
                </span>

                <!-- 采集失败的那次没有可分析的 Git 数据，
                     和「有结论但结论不好」是两回事，单独标一格 -->
                <span v-if="group.leaf.snapshotFailed" class="report-status report-status--danger">
                  <span class="report-dot"></span>
                  采集失败
                </span>
              </span>
            </RouterLink>

            <!-- 验收场景 6：评估不可用的报告可以在列表里直接重试。
                 不采新快照，只在该项目最新快照上追加一条 review，完成后刷新列表。
                 按钮在链接外面，点它不会跳进那份失败的报告 -->
            <button
              v-if="group.leaf.retryable"
              type="button"
              class="report-retry"
              :disabled="retryingId === group.leaf.id"
              @click="handleRetry(group.leaf.id)"
            >
              {{ retryingId === group.leaf.id ? '重评中…' : '重新评估' }}
            </button>

            <!-- 展开 / 收起。和主行主体是两个独立的点击区：
                 @click.stop 挡住冒泡，绝不触发跳转。
                 没有历史版本时换成静态箭头，占同样的宽度，
                 免得各行的时间列左右错开 -->
            <button
              v-if="group.ancestors.length > 0"
              type="button"
              class="report-toggle"
              :aria-expanded="isExpanded(group.leaf.id)"
              :aria-label="isExpanded(group.leaf.id) ? '收起历史版本' : '展开历史版本'"
              @click.stop="toggle(group.leaf.id)"
            >
              <van-icon :name="isExpanded(group.leaf.id) ? 'arrow-up' : 'arrow-down'" />
            </button>
            <span v-else class="report-chevron">
              <van-icon name="arrow" />
            </span>
          </div>

          <!-- 历史版本：浅灰底 + 左侧竖线标层级。每一条都还能点开，
               祖先报告不是「被删掉的历史」，它自己就是一份完整的报告 -->
          <ul
            v-if="group.ancestors.length > 0 && isExpanded(group.leaf.id)"
            class="report-versions"
          >
            <li v-for="version in group.ancestors" :key="version.id">
              <RouterLink
                :to="linkOf(version)"
                class="report-version"
                :aria-label="`查看历史报告 #${version.id}（${version.time}）`"
              >
                <span class="report-id">#{{ version.id }}</span>
                <span class="report-time">{{ version.time }}</span>
                <span class="report-sep">·</span>
                <span class="report-trigger">{{ version.trigger }}</span>
                <span class="report-status" :class="`report-status--${version.tone}`">
                  <span class="report-dot"></span>
                  {{ version.statusText }}
                </span>
              </RouterLink>
            </li>
          </ul>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'
import { getProjectReviews, reevaluateProject, type ReviewListItem } from '@/api/reviews'
import { useProjectStore } from '@/stores/project'
import { DEFAULT_TIMEZONE, isValidTimezone } from '@/utils/cron'
import { clockText, daysBetween, parseUtc, zoneDateTime } from '@/utils/datetime'

/* ---------- 当前项目 ---------- */
/* 项目 id 从地址的 /projects/:id 取，store 只做兜底。
   项目名按 id 从 store 已拉过的列表里查——直接取 currentProject 的话，
   深链接首次进入时列表还没同步，会短暂显示上一个项目的名字 */
const route = useRoute()
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)
const repoName = computed(
  () => projectStore.projects.find((item) => item.id === projectId.value)?.name ?? '当前项目',
)

/* 列表时间按项目时区展示（铁律 9）。从 store 的项目列表按 id 找；
   找不到、为空或不是合法 IANA 名时退回 DEFAULT_TIMEZONE（Asia/Shanghai），
   不退回浏览器时区。项目列表回来后自动重算 */
const projectTimezone = computed(() => {
  const raw =
    projectStore.projects.find((item) => item.id === projectId.value)?.timezone?.trim() ?? ''
  return raw !== '' && isValidTimezone(raw) ? raw : DEFAULT_TIMEZONE
})

/* 列表条数取后端上限 100。历史页要连整条修正链一起显示，
   20 / 50 条在反馈密集时会把同一家族的祖先截掉 */
const LIST_LIMIT = 100

/* ---------- 状态 ---------- */
const reviews = ref<ReviewListItem[]>([])
/* 初值 true：请求在 onMounted 里发，挂载后到数据回来之前会先渲染一次，
   初值给 false 的话那一次会闪一下「还没有审查记录」 */
const loading = ref(true)
const error = ref('')

/* 正在重评的报告 id（reviews.id）。同一时间只允许一条：
   每次重评都要真实调用模型，并发只会重复烧额度 */
const retryingId = ref<number | null>(null)
/* 重评请求级失败的原因（409 / 400 / 500），显示在列表上方 */
const retryError = ref('')

async function load(): Promise<void> {
  loading.value = true
  try {
    reviews.value = await getProjectReviews(projectId.value, LIST_LIMIT)
    error.value = ''
  } catch (err) {
    /* 后端返回 { error } 时 request 抛 ApiError（中文原文），
       fetch 本身失败（后端没起）抛 TypeError，统一取 message 当界面文案 */
    error.value = err instanceof Error ? err.message : String(err)
    reviews.value = []
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    loading.value = false
  }
}

/* 当前项目变了就重取列表。immediate 同时顶替首屏加载 */
watch(projectId, () => void load(), { immediate: true })

/* ---------- 列表行 ---------- */

/* 状态色三档，和报告页（ReportDetailView 的 toneOf）同一套口径：
   绿=顺利，红=有问题，灰=没结论 / 证据不足。
   直接按中文字面量判——ai_status 落库和接口返回都是中文（Agent设计规范 3.1）。
   认不出的状态落到中性灰，不染成红色 */
type Tone = 'success' | 'danger' | 'neutral'

function toneOf(status: string | null): Tone {
  if (status === '推进中' || status === '已完成') return 'success'
  if (status === '存在风险' || status === '停滞' || status === '评估不可用') {
    return 'danger'
  }
  return 'neutral'
}

/* 触发方式。reviews.trigger_type 是英文枚举，界面映射中文（CLAUDE.md 铁律 10）。
   用 Record 而不是联合类型：后端说它是 string，出现第四种时原样显示，
   不硬说成「手动审查」 */
const TRIGGER_TEXT: Record<string, string> = {
  manual: '手动审查',
  scheduled: '定时审查',
  feedback: '反馈重评',
}

function triggerText(triggerType: string): string {
  return TRIGGER_TEXT[triggerType] ?? triggerType
}

interface ReportRow {
  /* reviews 主键，跳详情时作为 ?review= 的值 */
  id: number
  /* 报告挂的快照主键，跳详情时作为路径参数 */
  snapshotId: number
  time: string
  trigger: string
  statusText: string
  tone: Tone
  /* 那次采集失败了。失败也照样跑评估（规范 4.5），
     所以它和 ai_status 是两件独立的事，要分开显示 */
  snapshotFailed: boolean
  /* AI 评估不可用：可以在这条链的最新报告上重试，不必新采一次快照 */
  retryable: boolean
}

function toRow(review: ReviewListItem): ReportRow {
  const status = review.ai_status
  return {
    id: review.id,
    snapshotId: review.snapshot_id,
    time: formatTime(review.created_at),
    trigger: triggerText(review.trigger_type),
    /* 还没有结论（老快照没评估过、评估没落库）时不能显示成某个状态，
       用「结论待生成」占位，和报告页的文案一致 */
    statusText: status ?? '结论待生成',
    tone: toneOf(status),
    snapshotFailed: review.snapshot_status === 'failed',
    retryable: status === '评估不可用',
  }
}

/* 在列表里直接重评：不采新快照，只在该项目最新快照上追加一条 review。
   成功后刷新列表——新报告会出现在最前面；失败（409 / 400 / 500）
   把原因放在列表上方，当前列表保持可读 */
async function handleRetry(reviewId: number): Promise<void> {
  if (retryingId.value !== null) return

  retryingId.value = reviewId
  retryError.value = ''

  try {
    await reevaluateProject(projectId.value)
    await load()
  } catch (err) {
    retryError.value = err instanceof Error ? err.message : String(err)
  } finally {
    retryingId.value = null
  }
}

/* ---------- 按家族分组 ---------- */

interface ReportGroup {
  /* 这条反馈链的最新一份报告。列表里没有其他报告把它当父报告 */
  leaf: ReportRow
  /* 它的祖先，从新到旧。没有祖先就是首版报告，不显示展开按钮 */
  ancestors: ReportRow[]
}

/* 反馈链是单线：一个父报告最多一个子报告（POST /corrections 的防线），
   所以「最新叶子」只看有没有人把它当 parent 就够，不需要向下递归。

   叶子按接口返回的顺序（时间倒序）排，不在这里重排：
   两处都排，改排序口径时只改一处不会报错，两份顺序会悄悄分叉。

   找祖先时顺着 parent_review_id 往上走，每步只认当前这批数据里存在的行：
   limit 截断掉的最老那段会自然断掉，不会因为查不到就瞎接一个。
   visited 防环——外键挡得住不存在的 id，挡不住手工改库造出来的 A→B→A */
const groups = computed<ReportGroup[]>(() => {
  const byId = new Map<number, ReviewListItem>()
  for (const review of reviews.value) byId.set(review.id, review)

  const parentIds = new Set<number>()
  for (const review of reviews.value) {
    if (review.parent_review_id !== null) parentIds.add(review.parent_review_id)
  }

  return reviews.value
    .filter((review) => !parentIds.has(review.id))
    .map((leaf) => {
      const ancestors: ReviewListItem[] = []
      const visited = new Set<number>([leaf.id])
      let cursor = leaf.parent_review_id

      while (cursor !== null && !visited.has(cursor)) {
        const parent = byId.get(cursor)
        if (parent === undefined) break

        visited.add(cursor)
        ancestors.push(parent)
        cursor = parent.parent_review_id
      }

      /* 顺着父指针走出来的顺序天然是「新的在前」，不用再排一次 */
      return { leaf: toRow(leaf), ancestors: ancestors.map(toRow) }
    })
})

/* ---------- 展开 / 收起 ---------- */

/* 记的是叶子报告的 review id（主键），不是数组下标：
   下标会在重新拉取后错位，用户展开的那一行会莫名其妙变成另一行 */
const expandedIds = ref<Set<number>>(new Set())

function isExpanded(id: number): boolean {
  return expandedIds.value.has(id)
}

/* 换一个新的 Set 而不是原地 add/delete：ref 里装 Set 时，
   原地修改要靠 Vue 的深层响应式代理兜底，换新值在两边都确定会触发刷新 */
function toggle(id: number): void {
  const next = new Set(expandedIds.value)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  expandedIds.value = next
}

/* ---------- 跳转 ---------- */

/* 地址是 /report/:snapshotId?review=:reviewId。
   两个都要：路径里的 id 是快照主键（后端按快照校验归属），
   ?review= 指定打开哪一条评估——父子报告可能挂在同一条快照上，
   不带参数会被「取最新一条」顶掉，点历史版本却打开了最新那份 */
function linkOf(row: ReportRow): {
  name: 'report-detail'
  params: { id: number }
  query: { review: string }
} {
  return {
    name: 'report-detail',
    params: { id: row.snapshotId },
    query: { review: String(row.id) },
  }
}

/* ---------- 时间显示 ---------- */
/* 后端存 UTC，SQLite 的 datetime('now') 输出 "2026-10-12 01:23:45"：
   中间是空格、不带时区标记，解析统一走 utils/datetime 的 parseUtc
   （补 T 和 Z 按 UTC 解析，铁律 9），再按**项目时区**排版 */
function formatTime(createdAt: string): string {
  const at = parseUtc(createdAt)
  return at === null ? '—' : formatListTime(at)
}

/* 列表里的时刻：今天 / 昨天 / "10-20 14:30"，按项目时区。
   只到分钟：列表是拿来扫视的，秒没有意义，
   也正好让同一秒内的两条记录不至于长得一模一样。

   按项目时区的**自然日**算差值而不是按 24 小时：昨晚 23:00 到今天 09:00
   只差 10 小时，但那确实是「昨天」。跨日边界也以项目时区的当天为准 */
function formatListTime(date: Date): string {
  const zone = projectTimezone.value
  const days = daysBetween(zoneDateTime(new Date(), zone), zoneDateTime(date, zone))
  const parts = zoneDateTime(date, zone)
  const clock = clockText(parts)

  if (days === 0) return `今天 ${clock}`
  if (days === 1) return `昨天 ${clock}`

  const mm = String(parts.month).padStart(2, '0')
  const dd = String(parts.day).padStart(2, '0')
  return `${mm}-${dd} ${clock}`
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.reports {
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
}

/* ---------- 标题区 ---------- */
/* 全局 .page-title（index.scss）的颜色写死成 #1f2329，这里改成引用变量，
   和 OverviewView / GitView 一致 */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 8px 0 0;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 列表卡片 ---------- */
.block {
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.list-card {
  /* 圆角处裁掉行的 hover 底色和最后一条的下边线 */
  overflow: hidden;
}

/* ---------- 加载中 / 加载失败 / 空 ---------- */
.list-state {
  padding: 48px 16px;
  font-size: 13px;
  text-align: center;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 列表 ---------- */
.report-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 家族之间画线，主行和历史版本之间不画：
   那两行是同一份报告的两个版本，加了线反而像两条独立记录 */
.report-group + .report-group {
  border-top: 1px solid $color-border;
}

/* 主行：主体链接 + 右侧 44px 的展开按钮 / 静态箭头。
   两段分开是这次改动的核心——按钮在链接外面，
   点它不会触发导航，也就不用靠事件修饰符去拦默认行为 */
.report-row {
  display: flex;
  align-items: stretch;
}

/* 整行可点。两列：左边「时间 · 触发」，右边「状态」。
   左右分组而不是四五个独立列：历史版本标签只在有祖先时出现，
   独立列会让没有祖先的行整行左移、和上面几行对不齐 */
.report-link {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  min-width: 0;
  /* 高度 56px 保证触控目标 ≥ 44px（CLAUDE.md 第六点五节）。
     右侧内边距留 8px：展开按钮自己占 44px 宽，不重复加 16 */
  min-height: 56px;
  padding: 0 8px 0 16px;
  color: $color-text-primary;
  text-decoration: none;

  &:hover {
    background: $color-hover-bg;
  }
}

/* 左半：时间、触发方式、历史版本标签排一行，超出时整体省略，
   不许把右半的状态挤出卡片 */
.report-when {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* 报告编号：扫列表时的第一眼锚点。字号比时间大一档、加粗、用正文主色，
   和后面的时间隔 12px——flex 的 6px gap 之外再用 margin-right 补 6px，
   同一行的其他内容仍保持原来的 6px 疏密 */
.report-id {
  flex: 0 0 auto;
  /* 定宽 + 右对齐：#9 和 #125 位数不同，不定宽的话所有行的时间列会左右错开；
     右对齐又让文字到时间的间距恒为 12px，不会因编号短而变宽 */
  min-width: 44px;
  margin-right: 6px;
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: $color-text-primary;
}

/* 时刻：等宽数字，扫视时各行的小时和分钟能上下对齐 */
.report-time {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

/* 时间和触发方式之间的中点。最浅一档，只当分隔符，不参与阅读 */
.report-sep {
  color: $color-text-disabled;
}

/* 触发方式：次色小字。它是补充信息，字号比时间小一档 */
.report-trigger {
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  text-overflow: ellipsis;
}

/* 历史版本数：灰底小标签，和结论占位同一套观感。
   它不是可点击的入口，可点击的是右边的展开按钮 */
.report-history {
  flex: 0 0 auto;
  padding: 1px 6px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
  white-space: nowrap;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

/* 右半：状态固定在一组里，行与行之间各自上下对齐 */
.report-flags {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

/* 结论状态：圆点 + 文字，和 GitView 的 .collect 同一套几何；
   颜色只在这些规则里各写一次，文字继承 color、圆点取 currentColor */
.report-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  white-space: nowrap;

  &--success {
    color: $color-success;
  }

  &--danger {
    color: $color-danger;
  }

  &--neutral {
    color: $color-text-secondary;
  }
}

.report-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

/* 行内重试按钮：评估不可用时的补救入口。白底细边，
   视觉上和展开按钮分开——它是操作，不是「这行还有下文」 */
.report-retry {
  flex: 0 0 auto;
  align-self: center;
  height: 32px;
  margin-right: 4px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  color: $color-primary;
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  border: 1px solid $color-border;
  border-radius: 4px;

  &:disabled {
    cursor: wait;
    opacity: 0.6;
  }
}

/* 展开 / 收起按钮：只有图标，但整块 44px 见方，
   和主行一样高，手指点得到。颜色比正文浅——它是操作入口，不是内容 */
.report-toggle {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 44px;
  min-height: 44px;
  padding: 0;
  font-size: 14px;
  color: $color-text-secondary;
  cursor: pointer;
  background: transparent;
  border: 0;

  &:hover {
    color: $color-text-primary;
  }
}

/* 没有历史版本时的静态箭头，占住和按钮相同的宽度。
   它只提示「这行可以点进去」，自己不响应点击（整行已经是链接） */
.report-chevron {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 44px;
  font-size: 14px;
  color: $color-text-disabled;
}

/* ---------- 历史版本 ---------- */
/* 浅灰底把子行和主行分开，左侧竖线再标一次层级：
   只靠缩进的话，长列表滚到一半分不清哪几行属于谁 */
.report-versions {
  margin: 0;
  padding: 0;
  list-style: none;
  background: $color-bg-sidebar;

  li + li {
    border-top: 1px solid $color-border;
  }
}

.report-version {
  /* 竖线用定位画，不占 flex 空间：内容仍然从 48px 起排 */
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 16px 0 48px;
  font-size: 13px;
  color: $color-text-regular;
  text-decoration: none;

  &::before {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 24px;
    content: '';
    border-left: 1px solid $color-note-line-neutral;
  }

  &:hover {
    background: $color-hover-bg;
  }
}

/* 版本行的时间字号跟着这一行走（13px），比主行小一档：
   主行是「现在」，历史版本是参照 */
.report-version .report-time {
  font-size: 13px;
}

/* 状态推到最右，长标题被截断时它也不会跟着缩 */
.report-version .report-status {
  margin-left: auto;
  font-size: 12px;
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  .reports {
    gap: 16px;
  }

  /* 窄屏一行放不下「时间 · 触发」+「状态」：
     拆成上下两行，第一行时间，第二行状态，箭头仍钉在最右。
     左右内边距保持 16px，和 .content 的页面内边距对齐 */
  .report-link {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 4px;
    padding: 10px 8px 10px 16px;
  }

  .report-time {
    font-size: 13px;
  }

  .report-flags {
    flex-wrap: wrap;
    gap: 8px;
  }

  /* 展开按钮在窄屏上单独成列，和两行文字整体垂直居中 */
  .report-toggle,
  .report-chevron {
    align-self: center;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .report-retry {
    min-height: 44px;
  }

  .report-version {
    padding-right: 16px;
  }
}
</style>
