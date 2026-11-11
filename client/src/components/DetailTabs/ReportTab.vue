<template>
  <!-- 项目详情页的「审查报告」Tab：左侧时间线（固定约 320px）+ 右侧预览。
       列表走 GET /api/projects/:id/reviews，只带索引列；选中某条之后再按
       快照 id + review id 取完整报告（summary / evidence 那些大块 JSON）。
       两跳是后端接口本来的形状，不在这里改契约 -->
  <div class="report-tab">
    <!-- 列表这一路的三态占满整个 Tab：没有报告时左右两栏都没什么可预览的，
         分成两个空状态反而让人以为两栏各自出了问题 -->
    <div v-if="listLoading" class="pane-state">加载中...</div>
    <div v-else-if="listError" class="pane-state pane-state--error">{{ listError }}</div>
    <div v-else-if="reviews.length === 0" class="pane-state">
      还没有审查报告，完成一次审查后会出现在这里。
    </div>

    <div v-else class="report-columns">
      <!-- ---------- 左栏：审查报告时间线 ---------- -->
      <!-- 没有白底卡片：时间线直接落在页面上，竖线由 .timeline::before 画 -->
      <aside class="timeline-column">
        <ul class="timeline">
          <!-- 默认只渲染前 10 条。列表接口按 id 倒序，
               所以这里拿到的就是最新的 10 份报告 -->
          <li v-for="item in visibleReviews" :key="item.id" class="timeline-item">
            <button
              type="button"
              class="timeline-button"
              :class="[
                `timeline-tone--${toneOf(item.ai_status)}`,
                { 'timeline-button--active': item.id === selectedId },
              ]"
              :aria-pressed="item.id === selectedId"
              @click="select(item)"
            >
              <span class="timeline-dot"></span>
              <span class="timeline-text">
                <span class="timeline-title">审查报告 #{{ item.id }}</span>
                <span class="timeline-sep">·</span>
                <span class="timeline-status">{{ statusText(item.ai_status) }}</span>
              </span>
            </button>
          </li>
        </ul>

        <!-- 超过 10 条时的出口。放在列表外面，竖线因此只贯穿这 10 条；
             文字左边距对齐上面各条的主标题 -->
        <button v-if="hasMore" type="button" class="timeline-more" @click="goReportList">
          查看更多审查报告 →
        </button>
      </aside>

      <!-- ---------- 右栏：报告预览 ---------- -->
      <section class="preview-column">
        <!-- 结论卡片 -->
        <section class="block block--conclusion">
          <header class="card-header">
            <h2 class="card-title">审查报告 #{{ selectedId }}</h2>
            <button type="button" class="card-action" @click="goReportDetail">
              报告详情 →
            </button>
          </header>

          <div class="card-body">
            <div v-if="detailLoading" class="card-state">加载中...</div>
            <div v-else-if="detailError" class="card-state card-state--error">
              {{ detailError }}
            </div>
            <div v-else-if="detail === null" class="card-state">这份报告没有可用内容。</div>

            <!-- 正文版式照搬报告详情页（ReportDetailView）的结论卡片：
                 状态行 → 大字标题 → 正文 → 建议块。
                 卡片标题栏仍保留报告编号和「报告详情 →」入口，这一页
                 需要它来定位左栏选中的是哪份报告 -->
            <div v-else class="conclusion-body">
              <!-- 第一行：状态 + 置信度。状态点三档色同报告详情页
                   （绿 = 顺利，红 = 有问题，灰 = 没有结论 / 证据不足） -->
              <div class="conclusion-meta">
                <span class="status" :class="`status--${statusTone}`">
                  <span class="status-dot"></span>
                  {{ detail.ai_status ?? '结论待生成' }}
                </span>
                <span
                  v-if="detail.trigger_type === 'feedback'"
                  class="feedback-tag"
                >
                  基于用户反馈重新评估
                </span>
                <span v-if="detail.confidence" class="meta-item">
                  置信度：{{ detail.confidence.level }}
                </span>
              </div>

              <p class="conclusion-headline">{{ headlineText }}</p>

              <p v-if="summaryText !== ''" class="conclusion-text">
                {{ summaryText }}
              </p>

              <!-- 建议块：模型给的一句话方向。老报告没有这一列时整块不出现 -->
              <div v-if="adviceText !== ''" class="conclusion-tip">
                <strong>建议</strong>：{{ adviceText }}
              </div>
            </div>
          </div>
        </section>

        <!-- 证据卡片。证据多了由卡片内容区自己滚动，两张卡片的总高度
             仍然贴着 Tab 内容区 -->
        <section class="block block--evidence">
          <header class="card-header">
            <h2 class="card-title">证据</h2>
          </header>

          <div class="card-body">
            <div v-if="detailLoading" class="card-state">加载中...</div>
            <div v-else-if="detailError" class="card-state card-state--error">
              {{ detailError }}
            </div>
            <div v-else-if="evidence.length === 0" class="card-state">没有证据记录。</div>

            <div v-else class="evidence-list">
              <!-- 中间列和 M3 报告页（ReportDetailView）的证据卡一致：
                   任务 / 里程碑优先显示本地查到的真实记录名（evidence-name），
                   查不到的提交 / 快照等退回模型原文（evidence-text）。
                   不渲染 source_id 和 subtext：这一栏只回答「AI 读了哪条数据」，
                   原始 id 和审计元信息留给报告详情页 -->
              <div
                v-for="row in evidenceRows"
                :key="row.key"
                class="evidence-row"
              >
                <span class="evidence-label">{{ row.label }}</span>
                <span class="evidence-title">
                  <span v-if="row.name !== null" class="evidence-primary">
                    <span class="evidence-name">{{ row.name }}</span>
                    <span
                      v-if="row.status"
                      class="evidence-status"
                      :class="`evidence-status--${row.status.tone}`"
                    >
                      {{ row.status.text }}
                    </span>
                  </span>

                  <!-- 没有真实对象名时，content 是这一行仅有的信息 -->
                  <span v-else class="evidence-content">
                    <span class="evidence-text">{{ row.content }}</span>
                  </span>
                </span>
              </div>
            </div>
          </div>
        </section>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  getProjectReviews,
  getReviewBySnapshot,
  type Review,
  type ReviewEvidence,
  type ReviewListItem,
} from '@/api/reviews'
import type { Task } from '@/api/tasks'
import type { Milestone } from '@/api/milestones'

/* 项目 id 由 DetailView 传进来。Tab 用 v-if 切换，每次进入都是新挂载，
   所以 watch 的 immediate 就是「进入 Tab 时拉一次」。

   任务 / 里程碑也由 DetailView 统一加载后传进来（那一层已经为概览和计划
   拉过一遍），证据行要靠它们把 source_id 落成真实记录名，不再重复请求 */
const props = defineProps<{
  projectId: number
  tasks: Task[]
  milestones: Milestone[]
}>()

const router = useRouter()

/* ---------- 常量 ---------- */
/* 时间线默认渲染的条数。截断和「查看更多」的显示条件共用这一个数 */
const MAX_TIMELINE_ITEMS = 10

/* 列表接口上限就是 100（见 api/reviews.ts），取满即可：
   比 10 大得多，够判断「有没有更多」，也够数清楚总数 */
const REVIEW_LIST_LIMIT = 100

/* ---------- 列表状态 ---------- */
const reviews = ref<ReviewListItem[]>([])
const listLoading = ref(true)
const listError = ref('')

/* ---------- 选中项与完整报告 ---------- */
const selectedId = ref<number | null>(null)
const detail = ref<Review | null>(null)
const detailLoading = ref(false)
const detailError = ref('')

/* 点回来的报告按 id 缓存。来回切换选中项时不用重复请求——
   报告生成后不再变化（反馈重评是另起一份新报告，不是改旧行） */
const cache = new Map<number, Review>()

/* 请求序号：连着点几条时，只认最后一次请求的结果，
   先发后到的旧响应直接丢掉，免得右边显示的是上一条的报告 */
let listSeq = 0
let detailSeq = 0

const visibleReviews = computed(() => reviews.value.slice(0, MAX_TIMELINE_ITEMS))

const hasMore = computed(() => reviews.value.length > MAX_TIMELINE_ITEMS)

const selectedItem = computed(
  () => reviews.value.find((item) => item.id === selectedId.value) ?? null,
)

const evidence = computed<ReviewEvidence[]>(() => detail.value?.evidence ?? [])

/* ---------- 状态文案与颜色 ---------- */
/* ai_status 落库和接口返回都是中文（Agent设计规范 3.1），直接按字面量判。
   老行可能是 null，显示「暂无评估」而不是编一个结论 */
function statusText(status: string | null): string {
  return status ?? '暂无评估'
}

/* 一类颜色只管一处：进度正常绿、有风险红、完成蓝、判断不了（证据不足 /
   评估不可用 / 无结论）灰。认不出的状态也落灰，不替后端猜严重程度 */
type ReviewTone = 'success' | 'danger' | 'primary' | 'muted'

function toneOf(status: string | null): ReviewTone {
  if (status === '推进中') return 'success'
  if (status === '存在风险' || status === '停滞') return 'danger'
  if (status === '已完成') return 'primary'
  return 'muted'
}

/* 结论卡片的状态点用另一套三档色（同报告详情页 ReportDetailView）：
   绿 = 顺利（推进中 / 已完成），红 = 有问题（存在风险 / 停滞 / 评估不可用），
   灰 = 没有结论（证据不足 / 无状态 / 认不出的值）。
   不并进上面的 toneOf：时间线的圆点把「已完成」画成蓝色，
   两处是不同组件各自的口径，混在一起会改错一边 */
type ConclusionTone = 'success' | 'danger' | 'neutral'

function conclusionToneOf(status: string | null): ConclusionTone {
  if (status === '推进中' || status === '已完成') return 'success'
  if (status === '存在风险' || status === '停滞' || status === '评估不可用') {
    return 'danger'
  }
  return 'neutral'
}

const statusTone = computed(() => conclusionToneOf(detail.value?.ai_status ?? null))

/* ---------- 证据行 ---------- */
/* 与报告详情页同一套前缀映射：计划类（任务 / 里程碑）、Git 提交、计划快照 */
const EVIDENCE_LABEL: Record<string, string> = {
  task: '计划记录',
  milestone: '计划记录',
  commit: 'Git 提交',
  snapshot: '计划快照',
  correction: '用户纠错',
}

function evidenceLabel(sourceId: string): string {
  const sep = sourceId.indexOf(':')
  const prefix = sep === -1 ? sourceId : sourceId.slice(0, sep)
  return EVIDENCE_LABEL[prefix] ?? '其他记录'
}

interface EvidenceStatus {
  text: string
  /* 对应 .evidence-status--<tone> 的类名后缀，和报告详情页同一套语义 */
  tone: 'success' | 'primary' | 'danger' | 'neutral'
}

interface EvidenceRow {
  /* source_id + 下标：同一个来源可能在数组里出现多次 */
  key: string
  label: string
  /* 查到真实任务 / 里程碑时为名字，查不到为 null，模板退回 content */
  name: string | null
  status: EvidenceStatus | null
  content: string
}

/* 状态英文枚举 → 中文（铁律 10）。键名和报告详情页的 STATUS_TEXT 一致 */
const STATUS_TEXT: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
}

function statusOf(status: string): EvidenceStatus {
  const text = STATUS_TEXT[status] ?? status

  if (status === 'done') return { text, tone: 'success' }
  if (status === 'in_progress') return { text, tone: 'primary' }
  if (status === 'blocked') return { text, tone: 'danger' }
  return { text, tone: 'neutral' }
}

/* 任务 / 里程碑索引来自 DetailView 传进来的列表。还没加载完或加载失败时
   是空表，describeSource 返回 null，证据行退回模型原文——不编名字 */
const taskById = computed(() => new Map(props.tasks.map((task) => [task.id, task])))

const milestoneById = computed(
  () => new Map(props.milestones.map((milestone) => [milestone.id, milestone])),
)

/* 把 source_id 解析成本地能显示的名字和状态。
   提交 / 快照 / 纠错没有本地名字可查，返回 null（同报告详情页：
   提交内容后端已翻译成中文短句，用 content 比用原始 commit message 好） */
function describeSource(
  prefix: string,
  value: string,
): { name: string; status: EvidenceStatus } | null {
  const id = Number(value)
  /* Number('') 是 0、Number('abc') 是 NaN，都当查不到 */
  const isValidId = Number.isInteger(id) && id > 0

  if (prefix === 'task') {
    const task = isValidId ? taskById.value.get(id) : undefined
    if (task === undefined) return null
    return { name: `#${task.id} ${task.title}`, status: statusOf(task.status) }
  }

  if (prefix === 'milestone') {
    const milestone = isValidId ? milestoneById.value.get(id) : undefined
    if (milestone === undefined) return null
    return { name: milestone.title, status: statusOf(milestone.status) }
  }

  return null
}

/* 证据数组逐项成行（不过滤 type、不合并：这一栏要如实反映报告里的证据条数）。
   有真实对象名的行只显示名字，正文不再重复——名字已经说清指向哪条记录 */
const evidenceRows = computed<EvidenceRow[]>(() =>
  evidence.value.map((item, index) => {
    const sep = item.source_id.indexOf(':')
    const prefix = sep === -1 ? item.source_id : item.source_id.slice(0, sep)
    const value = sep === -1 ? '' : item.source_id.slice(sep + 1)
    const described = describeSource(prefix, value)

    return {
      key: `${item.source_id}:${index}`,
      label: evidenceLabel(item.source_id),
      name: described?.name ?? null,
      status: described?.status ?? null,
      content: item.content,
    }
  }),
)

/* ---------- 右栏文案 ---------- */
/* 大字标题。title 是老报告可能缺失的列（2026-11-03 之前的行），
   退回「评估已生成」；评估不可用的报告不能显示成「已生成」。
   加载中 / 请求失败 / 没评估过由模板上层的 card-state 分别接管，
   不会走到这里 */
const headlineText = computed<string>(() => {
  const current = detail.value
  if (current === null) return '结论待生成'
  if (current.ai_status === '评估不可用') return 'AI 评估不可用'
  return current.title ?? '评估已生成'
})

/* summary 正常直接用；「评估不可用」的报告 summary 是 NULL，
   原因在 error_message 里，显示原因比显示「暂无摘要」有用。
   两者都没有时返回空串，模板整段不渲染（同报告详情页） */
const summaryText = computed<string>(() => {
  const current = detail.value
  if (current === null) return ''

  const text = current.summary
  if (text !== null && text !== '') return text

  if (current.ai_status === '评估不可用' && current.error_message !== null) {
    return current.error_message
  }

  return ''
})

/* 建议块只显示模型给的一句话方向（summary_advice）。
   老报告没有这一列，返回空串，模板整块不出现 */
const adviceText = computed<string>(() => detail.value?.summary_advice?.trim() ?? '')

/* ---------- 加载 ---------- */
function readError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function loadDetail(item: ReviewListItem): Promise<void> {
  selectedId.value = item.id
  detailError.value = ''

  /* 序号在查缓存之前就推进：缓存命中时也要让上一次在途的请求作废 */
  const seq = ++detailSeq

  const cached = cache.get(item.id)
  if (cached !== undefined) {
    detail.value = cached
    detailLoading.value = false
    return
  }

  detail.value = null
  detailLoading.value = true

  try {
    const full = await getReviewBySnapshot(item.snapshot_id, item.id)
    if (seq !== detailSeq) return

    detail.value = full
    if (full !== null) cache.set(item.id, full)
  } catch (err) {
    if (seq !== detailSeq) return
    detailError.value = readError(err)
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

async function loadList(): Promise<void> {
  const seq = ++listSeq
  listLoading.value = true

  try {
    const list = await getProjectReviews(props.projectId, REVIEW_LIST_LIMIT)
    if (seq !== listSeq) return

    reviews.value = list
    listError.value = ''

    const first = list[0]
    if (first === undefined) {
      /* 请求成功、确实没有报告：空状态，不是错误 */
      selectedId.value = null
      detail.value = null
      detailError.value = ''
      detailLoading.value = false
      return
    }

    /* 默认选中最新的一条（列表按 id 倒序） */
    void loadDetail(first)
  } catch (err) {
    if (seq !== listSeq) return

    reviews.value = []
    listError.value = readError(err)
    selectedId.value = null
    detail.value = null
    detailLoading.value = false
  } finally {
    if (seq === listSeq) listLoading.value = false
  }
}

function select(item: ReviewListItem): void {
  void loadDetail(item)
}

/* ---------- 跳转 ---------- */
/* 「查看更多」落在系统顶部的审查历史页（/projects/:id/report）。
   这一页的地址里没有项目前缀就拼不出正确的路由 */
function goReportList(): void {
  void router.push({ name: 'report', params: { id: String(props.projectId) } })
}

/* 单份报告的地址由**快照 id** 定位，review id 走 query
   （见 router/index.ts 与 ReportDetailView.vue）。
   不能把 review.id 直接塞进 /report/:id——那是快照主键 */
function goReportDetail(): void {
  const item = selectedItem.value
  if (item === null) return

  void router.push({
    name: 'report-detail',
    params: { id: String(item.snapshot_id) },
    query: { review: String(item.id) },
  })
}

/* ---------- 项目切换 ---------- */
/* 从项目 A 的详情页直接跳到项目 B 时组件被复用、不重新挂载，
   所以监听 props 而不是只靠 onMounted。immediate 同时顶替首屏加载。

   切项目先清掉旧项目的缓存和选中项：缓存按 review id 存，
   两个项目的 id 不会重叠，但留着旧数据没有任何用处，清掉更直观 */
watch(
  () => props.projectId,
  (id) => {
    cache.clear()
    reviews.value = []
    selectedId.value = null
    detail.value = null
    detailError.value = ''

    if (!Number.isInteger(id) || id <= 0) {
      listLoading.value = false
      listError.value = ''
      return
    }

    void loadList()
  },
  { immediate: true },
)
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* Tab 内容占满 Tab 栏之外的全部高度（同 GitTab / PlanTab）。
   overflow: hidden 把这一层钉成一个确定高度：左右两栏都只能在这个高度里
   排版，超出部分各自内部滚动，不会把整页顶高 */
.report-tab {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

/* 整块空 / 加载 / 失败三态。占满整个 Tab，居中一句话 */
.pane-state {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: $card-min-height;
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 两栏 ---------- */
/* 容器仍然占满 Tab 的可用高度（height: 100% 只为让子项能按百分比封顶），
   但两栏本身不再拉满：左栏按内容、右栏卡片按内容，短的时候不会一直
   贴到页面底部。内容多了各自在可用高度内滚动 */
.report-columns {
  display: flex;
  align-items: stretch;
  gap: 16px;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

/* 左栏：固定 320px，高度按内容。align-self: flex-start 让它不跟着右栏
   拉伸；条目多到超过 Tab 可用高度时，由 max-height + overflow 接管滚动 */
.timeline-column {
  display: flex;
  flex: 0 0 320px;
  flex-direction: column;
  align-self: flex-start;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
}

/* 右栏：吃掉剩余宽度。height: 100% 把这一层钉成确定高度，证据卡片的
   max-height / 收缩才有参照；卡片本身按内容，不跟着拉到底 */
.preview-column {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  height: 90%;
  min-width: 0;
  min-height: 0;
}

/* ---------- 左栏：时间线 ---------- */
/* 外层没有任何白底 / 边框。列表按内容高度，不多吃剩余空间 */
.timeline {
  margin: 0;
  padding: 0;
  list-style: none;
}

.timeline-item {
  /* 圆点、竖线段和选中底色都要相对这一行定位 */
  position: relative;

  /* 竖线逐条画：从本条的圆点中心，一直连到下一条的圆点中心。
     最后一条不画（见下），轴线就停在最后一个点上，不会穿过去。
     圆点中心距行顶 = 按钮上内边距 10 + 圆点上外边距 5 + 半径 4 = 19px；
     同理 bottom: -19px 正好落进下一条的圆点中心。
     left 3px 让 2px 线段的中心对齐 8px 圆点的中心（4px） */
  &::before {
    content: '';
    position: absolute;
    top: 19px;
    bottom: -19px;
    left: 3px;
    width: 2px;
    background: $color-border;
  }

  &:last-child::before {
    content: none;
  }
}

.timeline-button {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 0;
  font-family: inherit;
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* 圆点。z-index 让它在竖线之上；mt 5px 让 8px 圆点落在 18px 行高的正中 */
.timeline-dot {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  background: $color-text-secondary;
}

/* 文本块。选中时整块加浅蓝底，圆点和竖线不受影响 */
.timeline-text {
  flex: 1;
  min-width: 0;
  padding: 2px 8px;
  font-size: 13px;
  line-height: 18px;
  color: $color-text-secondary;
  border-radius: 4px;
}

.timeline-title {
  font-weight: 600;
  color: $color-text-primary;
}

/* 标题和状态之间的灰色小点 */
.timeline-sep {
  margin: 0 4px;
  color: $color-text-secondary;
}

.timeline-status {
  color: $color-text-secondary;
}

/* 选中：浅蓝底 + 主色标题。只落在文字块上，时间线的竖线仍然连贯 */
.timeline-button--active {
  .timeline-text {
    background: $color-primary-light;
  }

  .timeline-title {
    color: $color-primary;
  }
}

/* 四种状态色各写一次：圆点用背景，状态文字用前景，
   两者挂在同一个修饰类下，不会出现只改了一边的情况 */
.timeline-tone--success {
  .timeline-dot {
    background: $color-success;
  }

  .timeline-status {
    color: $color-success;
  }
}

.timeline-tone--danger {
  .timeline-dot {
    background: $color-danger;
  }

  .timeline-status {
    color: $color-danger;
  }
}

.timeline-tone--primary {
  .timeline-dot {
    background: $color-primary;
  }

  .timeline-status {
    color: $color-primary;
  }
}

.timeline-tone--muted {
  .timeline-dot {
    background: $color-text-secondary;
  }

  .timeline-status {
    color: $color-text-secondary;
  }
}

/* 「查看更多审查报告 →」：灰色文字按钮，左边距与上面各条主标题对齐
   （圆点 8px + gap 10px = 18px） */
.timeline-more {
  display: block;
  flex: 0 0 auto;
  width: 100%;
  padding: 12px 0 12px 18px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* ---------- 右栏：卡片 ---------- */
/* 白底、圆角、边框。两张卡片都按内容高度，不再拉满右栏：
   证据少时卡片就到证据结束的位置，下面留白。
   证据多的时候 flex-shrink 把它压到 Tab 的可用高度，内容区自己滚 */
.block {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  &--conclusion {
    flex: 0 0 auto;
  }

  &--evidence {
    /* flex-basis auto：先按内容高度；装不下时收缩（min-height: 0 才允许
       收得比内容还矮，否则会撑破右栏） */
    flex: 0 1 auto;
    min-height: 0;
  }
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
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

/* 蓝色无边框文字按钮（同 OverviewTab 的 .card-action） */
.card-action {
  padding: 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

.card-body {
  flex: 1;
  min-height: 0;

  /* 证据卡片内容多了自己滚，卡片本身不动 */
  .block--evidence & {
    overflow-y: auto;
  }
}

.card-state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 结论卡片 ---------- */
/* 字号、间距、配色都照报告详情页（ReportDetailView）的结论卡片，
   两处并排看是同一张卡片的两种宽度 */
.conclusion-body {
  padding: 20px;
}

/* 第一行：状态 + 反馈重评标记 + 置信度 */
.conclusion-meta {
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 13px;
}

/* 状态圆点 + 文字。三档色对应 conclusionToneOf：
   绿 = 顺利，红 = 有问题，灰 = 没有结论 */
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;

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

.status-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

/* 置信度：中性的一个数，用左边框和状态分开 */
.meta-item {
  padding-left: 16px;
  color: $color-text-secondary;
  border-left: 1px solid $color-border;
}

/* 反馈重评标记：浅绿底 + 同色字，比状态文字小一号 */
.feedback-tag {
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  color: $color-success;
  white-space: nowrap;
  background: rgba($color-success, 0.1);
  border-radius: 4px;
}

.conclusion-headline {
  margin: 16px 0 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
  color: $color-text-primary;
  overflow-wrap: anywhere;
}

.conclusion-text {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.75;
  color: $color-text-regular;
  overflow-wrap: anywhere;
}

/* 建议块：浅黄底、橙色左边框，和状态色同源（$color-warning） */
.conclusion-tip {
  margin-top: 16px;
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.7;
  color: $color-text-regular;
  background: rgba($color-warning, 0.08);
  border-left: 3px solid $color-warning;
  border-radius: 2px;

  strong {
    font-weight: 600;
    color: $color-warning;
  }
}

/* ---------- 证据卡片 ---------- */
/* 左右 16px 挂在列表上，行与行之间的分割线才能横贯卡片；最后一行不画线 */
.evidence-list {
  padding: 0 16px;
}

.evidence-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  align-items: start;
  gap: 12px;
  padding: 12px 0;

  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 灰底小标签。和报告详情页的 .evidence-label 同一套观感 */
.evidence-label {
  justify-self: start;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  color: $color-text-regular;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

/* 中间列：真实对象名（任务 / 里程碑）或正文。结构和报告详情页的
   .evidence-title / .evidence-primary / .evidence-name 一样 */
.evidence-title {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

/* 名字那一行：加粗主文字色。flex 为了让状态标签贴住名字、不被长标题挤走 */
.evidence-primary {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  color: $color-text-primary;
  white-space: nowrap;
}

/* 真实对象名（任务 #16 xxx）。flex 子项默认不收缩，
   必须显式 min-width: 0，省略号才会出现在这一层而不是把整行撑破 */
.evidence-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 没有名字时的正文行 */
.evidence-content {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
}

/* 正文加粗、允许换行 */
.evidence-text {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.6;
  color: $color-text-primary;
  overflow-wrap: anywhere;
}

/* 状态标签：浅色底 + 同色字，和报告详情页同一套。
   它是名字的注解，字号比名字小一号 */
.evidence-status {
  flex: 0 0 auto;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  border-radius: 3px;

  &--success {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  &--primary {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }

  &--danger {
    color: $color-danger;
    background: rgba($color-danger, 0.08);
  }

  &--neutral {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
  }
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃固定高度，整页滚动 ---------- */
@media (max-width: $breakpoint-lg) {
  .report-tab {
    flex: none;
    /* 桌面的那个 overflow: hidden 是为了锁高度；堆叠后高度交给内容，
       再裁切会把下面的证据卡切掉 */
    overflow: visible;
  }

  .report-columns {
    /* 左栏 320px 在一千出头的宽度里会把右栏压得太窄，提前改成上下堆叠，
       和详情页其他 Tab 的断点一致 */
    flex-direction: column;
    height: auto;
  }

  .timeline-column {
    flex: none;
    align-self: stretch;
    width: 100%;
    max-height: none;
    height: auto;
    overflow: visible;
  }

  .preview-column {
    /* 堆叠后父级高度是 auto，100% 没有参照；高度交还内容 */
    height: auto;
  }

  .block--evidence {
    /* 堆叠后高度由内容决定，不再受可用高度封顶 */
    flex: none;
  }

  .block--evidence .card-body {
    overflow: visible;
  }
}

/* ---------- 移动端：上下堆叠 + 触控目标 ---------- */
@media (max-width: $breakpoint-md) {
  .preview-column {
    width: 100%;
  }

  /* 每行至少 44px 高（CLAUDE.md 第六点五节） */
  .timeline-button {
    min-height: 44px;
  }

  .timeline-more {
    min-height: 44px;
  }
}
</style>
