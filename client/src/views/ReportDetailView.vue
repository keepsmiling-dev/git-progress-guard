<template>
  <!-- 单次审查报告详情页（/report/:id，id 即快照主键，由审查历史列表页传入）。
       结论卡片接的是 GET /api/projects/:projectId/snapshots/:snapshotId/review；
       证据 / 待处理 / 本次使用的数据三块仍是占位内容，等各自的口径定下来再接 -->

  <div class="report">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <div class="page-header-row">
        <div class="page-header-title">
          <h1 class="page-title">审查报告 #{{ reportId }}</h1>
          <p class="page-subtitle">{{ subtitle }}</p>
        </div>

        <div class="page-header-actions">
          <button
            type="button"
            class="btn btn--ghost"
            @click="correctionVisible = true"
          >
            反馈结论
          </button>
          <button type="button" class="btn btn--ghost">导出</button>
        </div>
      </div>
    </header>

    <!-- ---------- 两栏区 ---------- -->
    <div class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 结论 ---------- -->
        <section class="block conclusion-card">
          <header class="card-header">
            <h2 class="card-title">结论</h2>
          </header>

          <div class="card-body">
            <!-- 第一行：状态 + 置信度。状态点分「绿 / 红 / 灰」三档：
                 推进中、已完成是绿的；存在风险、停滞、评估不可用是红的；
                 证据不足（以及将来的未知状态）走中性灰 -->
            <div v-if="review" class="conclusion-meta">
              <span class="status" :class="`status--${statusTone}`">
                <span class="status-dot"></span>
                {{ review.ai_status ?? '结论待生成' }}
              </span>
              <span v-if="review.confidence" class="meta-item">
                置信度：{{ review.confidence.level }}
              </span>
            </div>

            <!-- 大字标题：优先用模型给的 title；老行没有这个值时退回「评估已生成」。
                 还没评估过和评估不可用是另外两种文案，不能让它们也显示成「已生成」 -->
            <p class="conclusion-headline" :class="{ 'conclusion-headline--muted': headlineMuted }">
              {{ headline }}
            </p>

            <p
              v-if="bodyText !== ''"
              class="conclusion-text"
              :class="{ 'conclusion-text--error': error !== '' }"
            >
              {{ bodyText }}
            </p>

            <!-- 建议块：只取第一条建议。浅黄底 + 橙色左边框，
                 和状态色同源（variables.scss 的 $color-warning） -->
            <div v-if="firstAction" class="conclusion-tip">
              <strong>建议</strong>：{{ firstAction.action }}
              <template v-if="firstAction.target">（目标：{{ firstAction.target }}）</template>
            </div>
          </div>
        </section>

        <!-- ---------- 证据 ---------- -->
        <section class="block evidence-card">
          <header class="card-header">
            <h2 class="card-title">证据</h2>
            <button type="button" class="card-action">原始快照</button>
          </header>

          <div class="card-body">
            <div class="evidence-list">
              <div
                v-for="row in evidenceRows"
                :key="row.ref"
                class="evidence-row"
              >
                <span class="evidence-label">{{ row.label }}</span>
                <span class="evidence-title">{{ row.title }}</span>
                <span class="evidence-detail">{{ row.detail }}</span>
                <span class="evidence-ref">{{ row.ref }}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 底部说明：口径固定，不随数据变化 -->
        <NoteTip class="note-tip--loose">
          提交与任务相关 属于模型推断；任务完成状态以人工验收记录为准。
        </NoteTip>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- 待处理 ---------- -->
        <section class="block todo-card">
          <header class="card-header">
            <h2 class="card-title">待处理</h2>
            <button type="button" class="card-action">打开任务</button>
          </header>

          <div class="card-body">
            <div class="todo-item">
              <div class="todo-head">
                <span class="todo-title">完成报告详情页布局</span>
                <span class="todo-tag">今天到期</span>
              </div>
              <p class="todo-desc">
                该任务仍处于「进行中」，没有验收记录。提交里有相关改动，
                但任务状态需要人工确认。
              </p>
            </div>

            <div class="todo-divider"></div>

            <div class="todo-actions">
              <h3 class="todo-subtitle">建议操作</h3>
              <ul>
                <li>
                  <span class="todo-action-dot"></span>
                  <div class="todo-action-body">
                    <p class="todo-action-title">确认任务 #14 是否已满足验收标准</p>
                    <p class="todo-action-meta">负责人 李四 · 今天</p>
                  </div>
                </li>
                <li>
                  <span class="todo-action-dot"></span>
                  <div class="todo-action-body">
                    <p class="todo-action-title">补一条任务进展备注，减少下次评估的推断</p>
                    <p class="todo-action-meta">负责人 李四 · 本周内</p>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <!-- ---------- 本次使用的数据 ---------- -->
        <section class="block sources-card">
          <header class="card-header">
            <h2 class="card-title">本次使用的数据</h2>
            <button type="button" class="card-action">数据设置</button>
          </header>

          <div class="card-body">
            <div class="source-list">
              <div
                v-for="source in sourceRows"
                :key="source.label"
                class="source-row"
              >
                <span>{{ source.label }}</span>
                <span
                  class="source-status"
                  :class="source.read ? 'source-status--read' : 'source-status--not-sent'"
                >
                  <span class="source-dot"></span>
                  {{ source.read ? '已读取' : '未发送' }}
                </span>
              </div>
            </div>
          </div>
        </section>
      </aside>
    </div>

    <!-- ---------- 反馈结论弹窗 ---------- -->
    <!-- v-if 挂载：每次打开都是全新表单，不用管「关闭时清空」 -->
    <CorrectionDialog
      v-if="correctionVisible"
      :project-id="PROJECT_ID"
      @cancel="correctionVisible = false"
      @submitted="handleCorrectionSubmitted"
    />

    <!-- ---------- 提交成功提示 ---------- -->
    <Transition name="toast">
      <div v-if="toastVisible" class="toast" role="status" aria-live="polite">
        反馈已提交，将在后续 AI 评估中参考
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import NoteTip from '@/components/common/NoteTip.vue'
import CorrectionDialog from '@/components/report/CorrectionDialog.vue'
import { getReview, type Review, type ReviewNextAction } from '@/api/reviews'

/* ---------- 当前项目 ---------- */
/* M1 只跑单项目：这里写死项目 1，和 Git 审查页（GitView）、审查历史页
   （ReportView）保持一致。纠错接口挂在项目下，页面拿不到项目 id 时
   就用它。等路由带上项目 id 再统一改成按路由取 */
const PROJECT_ID = 1

const route = useRoute()

/* 标题里的编号直接取路由参数（/report/28 → #28），和列表页显示的 id 一致。
   路由参数按定义是数字串，这里仍然判一次 NaN：不判会把非数字原样拼出来，
   显示成「#abc」比显示占位符更难查 */
const reportId = computed(() => {
  const id = Number(route.params.id)
  return Number.isFinite(id) ? String(id) : '—'
})

/* ---------- AI 结论 ---------- */
/* 三态互斥：加载中 / 出错 / 有结果。结果还要再分两种——null 表示这条快照
   还没评估过（M2 的老快照都是这样），和「评估过但结论不可用」是两回事 */
const review = ref<Review | null>(null)
const loading = ref(true)
const error = ref('')

async function loadReview(): Promise<void> {
  const snapshotId = Number(route.params.id)

  /* 非数字、0、负数直接当错误，不发请求：后端也会拒，但让它先回 404
     就分不清是「编号写错」还是「快照被删了」 */
  if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
    review.value = null
    error.value = '报告编号无效'
    loading.value = false
    return
  }

  loading.value = true
  error.value = ''
  try {
    /* null 是合法返回（还没评估过），不抛错；
       项目或快照不存在、后端 500 才会 reject */
    review.value = await getReview(PROJECT_ID, snapshotId)
  } catch (err) {
    review.value = null
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

/* 监听路由参数，不只在 onMounted 里取一次：/report/1 → /report/2 复用的是
   同一个组件，onMounted 不会再跑，页面会一直显示上一份结论。
   immediate 同时顶替了 onMounted 的首屏加载 */
watch(
  () => route.params.id,
  () => {
    void loadReview()
  },
  { immediate: true },
)

/* ---------- 结论卡片 ---------- */
type StatusTone = 'success' | 'danger' | 'neutral'

/* 状态点三档色：绿=顺利，红=有问题，灰=没结论 / 证据不足。
   直接按中文字面量判，不做中英映射——ai_status 落库和接口返回都是中文
   （Agent设计规范 3.1）。认不出的状态落到中性灰，不染成红色 */
function toneOf(status: string | null): StatusTone {
  if (status === '推进中' || status === '已完成') return 'success'
  if (status === '存在风险' || status === '停滞' || status === '评估不可用') {
    return 'danger'
  }
  return 'neutral'
}

const statusTone = computed(() => toneOf(review.value?.ai_status ?? null))

/* 大字标题。title 是模型单独提炼的一句话；老库里的行没有这个值，
   退回「评估已生成」。剩下两种状态各有各的文案：
   还没有评估不能显示成「已生成」，评估不可用更不能 */
const headline = computed(() => {
  if (loading.value) return '正在加载 AI 结论'
  if (error.value !== '') return 'AI 结论加载失败'

  const current = review.value
  if (current === null) return '结论待生成'
  if (current.ai_status === '评估不可用') return 'AI 评估不可用'
  return current.title ?? '评估已生成'
})

/* 加载中不写正文：这时多一行「请稍候」只会让首屏闪两下 */
const bodyText = computed(() => {
  if (loading.value) return ''
  if (error.value !== '') return error.value

  const current = review.value
  if (current === null) return '点右上角重新评估'
  if (current.ai_status === '评估不可用') {
    return current.error_message ?? '模型没有返回可用结论，可以稍后重试。'
  }
  return current.summary ?? ''
})

/* 「待生成」「加载中」用灰字，和真正有结论的黑色标题拉开层级；
   加载失败保持正常字色，错误信息在正文里用红色 */
const headlineMuted = computed(() => loading.value || (error.value === '' && review.value === null))

/* 建议块只渲染第一条（需求要的是「一句话提示」，不是操作清单） */
const firstAction = computed<ReviewNextAction | null>(() => {
  const actions = review.value?.next_actions
  if (actions === null || actions === undefined || actions.length === 0) return null
  return actions[0] ?? null
})

/* ---------- 标题区副标题 ---------- */
const TRIGGER_TEXT: Record<string, string> = {
  manual: '手动审查',
  scheduled: '定时审查',
}

/* 副标题原来是写死的「定时审查 · 2026-09-28 09:00」，现在跟着结论走。
   认不出的触发方式原样显示，不兜成「定时」——手动审查被标成定时，
   会和用户刚在 Git 审查页点过的事对不上 */
const subtitle = computed(() => {
  if (loading.value) return '正在加载 AI 结论'
  if (error.value !== '') return 'AI 结论暂时不可用'

  const current = review.value
  if (current === null) return '还没有 AI 评估'

  const trigger = TRIGGER_TEXT[current.trigger_type] ?? current.trigger_type
  return `${trigger} · ${formatUtc(current.created_at)}`
})

/* reviews.created_at 是 UTC（SQLite 的 datetime('now') 输出带空格、不带时区），
   补成 T + Z 才是明确的 UTC 时刻（铁律 9），再按浏览器时区显示——
   项目时区要等接口带上项目信息再换，和 ReportView 的 parseUtc 同一套口径 */
function formatUtc(createdAt: string): string {
  const ms = Date.parse(`${createdAt.replace(' ', 'T')}Z`)
  if (Number.isNaN(ms)) return '—'

  const date = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/* ---------- 反馈结论 ---------- */
const correctionVisible = ref(false)
const toastVisible = ref(false)

/* 提示自己两秒半后收掉。存着定时器 id：连着提交两次时，
   第一次的定时器会把第二次刚弹出来的提示提前关掉 */
let toastTimer: ReturnType<typeof setTimeout> | undefined

function handleCorrectionSubmitted(): void {
  /* 先关弹窗再提示：弹窗遮罩 z-index 1000 盖在整页上，
     提示层虽然更高，但关掉之后的下一次交互更干净 */
  correctionVisible.value = false
  toastVisible.value = true

  if (toastTimer !== undefined) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastVisible.value = false
    toastTimer = undefined
  }, 2500)
}

/* 离开页面时收掉定时器：否则组件卸载后回调仍然会跑，
   对一个已经不在的 ref 赋值（不报错，但没必要留着） */
onBeforeUnmount(() => {
  if (toastTimer !== undefined) clearTimeout(toastTimer)
})

/* ---------- 占位数据 ---------- */
/* 结论卡片已经接真实接口（见上面的 loadReview），这一段只剩另外两块
   还没接：证据列表、本次使用的数据。它们对应的字段其实已经在
   Review 里（evidence / data_scope），但展示口径还没定——
   比如 evidence 的 fact / inference 怎么翻译、data_scope 的七个类别
   怎么和这里的四行对齐——所以先留着，接的时候模板要一起改 */

/* 证据列表。四列：灰底标签 / 加粗主文字 / 灰色辅文字 / 右侧 id。
   ref 是铁律 6 要求的那条线索：每条结论都能指回任务、里程碑或快照 */
interface EvidenceRow {
  label: string
  title: string
  detail: string
  ref: string
}

const evidenceRows: EvidenceRow[] = [
  {
    label: '计划记录',
    title: '里程碑 M2 验收通过',
    detail: '计划版本 v8 · 09-28 08:58',
    ref: 'plan#8',
  },
  {
    label: 'Git 提交',
    title: '新增 3 个提交',
    detail: 'feature/report-detail → main · 09-28 08:41',
    ref: 'a3f9c21',
  },
  {
    label: '计划快照',
    title: '2 项任务状态变化',
    detail: '任务 #14、#15 转为「已完成」',
    ref: 'snap#28',
  },
]

/* 本次使用的数据。read = false 的一行是「未发送」：
   仓库代码内容不外发（铁律 8），界面上必须能看出这一条没被读过 */
interface SourceRow {
  label: string
  read: boolean
}

const sourceRows: SourceRow[] = [
  { label: '计划与任务', read: true },
  { label: 'Git 提交记录', read: true },
  { label: '工作区文件', read: true },
  { label: '仓库代码内容', read: false },
]
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.report {
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
}

/* ---------- 标题区 ---------- */
.page-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

/* 全局 .page-title（index.scss）里的颜色写死成 #1f2329，值恰好等于
   $color-text-primary，这里改成引用变量（同 OverviewView / GitView） */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 8px 0 0;
  font-size: 13px;
  color: $color-text-secondary;
}

.page-header-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / GitView 里的 .btn 是同一套外观：白底、灰边 */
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
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  align-items: flex-start;
  gap: 16px;

  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
  }
}

/* ---------- 卡片 ---------- */
/* 所有卡片同一套外观：白底、圆角、边框 */
.block {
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

/* 标题栏右侧的蓝色文字按钮 */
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

.card-body {
  padding: 16px;
}

/* ---------- 结论卡片 ---------- */
.conclusion-card .card-body {
  padding: 20px;
}

.conclusion-meta {
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 13px;
}

/* 置信度：中性的一个数，和上面的状态分开放 */
.meta-item {
  padding-left: 16px;
  color: $color-text-secondary;
  border-left: 1px solid $color-border;
}

/* 状态圆点 + 文字。和 OverviewView 里那套几何一致。
   三档色对应脚本里的 toneOf：绿=顺利，红=有问题，灰=没结论 */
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

.conclusion-headline {
  margin: 16px 0 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
  color: $color-text-primary;

  /* 加载中 / 结论待生成：没有结论时不要用黑色大字，
     那会让占位文案看起来像一条真实判断 */
  &--muted {
    font-weight: 600;
    color: $color-text-secondary;
  }
}

.conclusion-text {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.75;
  color: $color-text-regular;

  /* 请求失败：整段是错误原因，用危险色 */
  &--error {
    color: $color-danger;
  }
}

/* 建议块：浅黄底、橙色左边框。底色由 $color-warning 调淡派生，
   和状态色同源，不另加色值变量 */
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

/* ---------- 证据 ---------- */
.evidence-card .card-body {
  padding: 4px 16px;
}

/* 每行四列：标签 / 主文字 / 辅文字 / id。
   四列都允许收缩，长提交信息在桌面端省略，不把 id 挤出卡片 */
.evidence-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1.15fr) minmax(0, 1.35fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px 0;

  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 灰底标签。和 `.file-status` 那类色块同一套观感，但不是状态，
   所以用侧栏灰底 + 常规文字色，不带语义颜色 */
.evidence-label {
  justify-self: start;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-regular;
  white-space: nowrap;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

.evidence-title {
  overflow: hidden;
  font-weight: 600;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.evidence-detail {
  overflow: hidden;
  color: $color-text-secondary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.evidence-ref {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

/* ---------- 待处理 ---------- */
.todo-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.todo-title {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 日期标签：浅黄底、红字。在同一个橙色系里，字色取危险色是因为
   这一条是「今天到期」的提醒 */
.todo-tag {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-danger;
  white-space: nowrap;
  background: rgba($color-warning, 0.12);
  border-radius: 4px;
}

.todo-desc {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: $color-text-secondary;
}

.todo-divider {
  margin: 14px 0;
  border-top: 1px solid $color-border;
}

.todo-subtitle {
  /* 下间距交给每条建议自己的 padding-top，避免和首条之间叠出 20px */
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.todo-actions {
  ul {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 12px 0;
    font-size: 13px;
    line-height: 1.6;
    color: $color-text-regular;
  }

  /* 建议项之间的分隔线。两端内缩 16px 由 .card-body 的内边距提供，
     所以这里只画一条通线，不再自己加左右 margin */
  li + li {
    border-top: 1px solid $color-border;
  }
}

/* 建议标题：加粗、正常文字色，和下一行的灰色副标题拉开层级 */
.todo-action-title {
  margin: 0;
  font-weight: 600;
  color: $color-text-primary;
}

/* 副标题：负责人和时间这类次要信息，比标题小一号、退到灰色 */
.todo-action-meta {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* 操作项前的小圆点。取时间线圆点色：语义一样（列表里的一个标记点），
   不是状态色 */
.todo-action-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  /* 和标题首行（13px × 1.6 ≈ 21px）垂直居中对齐；
     不跟到副标题那一行去 */
  margin-top: 8px;
  background: $color-timeline-dot;
  border-radius: 50%;
}

/* ---------- 本次使用的数据 ---------- */
.sources-card .card-body {
  padding: 4px 16px;
}

.source-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  font-size: 13px;
  color: $color-text-regular;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.source-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  white-space: nowrap;

  &--read {
    color: $color-success;
  }

  &--not-sent {
    color: $color-text-secondary;
  }
}

.source-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  background: currentColor;
  border-radius: 50%;
}

/* ---------- 提交成功提示 ---------- */
/* 自己写而不走 Vant 的 showSuccessToast：那个是深色底 + 白色对勾，
   需求要的是绿色，这里用 $color-success —— 和结论区的「按计划推进」同源。
   固定在视口顶部居中，不占文档流，也不随页面滚动 */
.toast {
  position: fixed;
  top: 24px;
  left: 50%;
  /* 比弹窗的 1000 高一层：提交后弹窗正在卸载，提示不能被它盖住 */
  z-index: 1100;
  max-width: calc(100% - 32px);
  padding: 10px 18px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: #fff;
  text-align: center;
  background: $color-success;
  border-radius: 6px;
  /* 绿色底和白色页面之间加一点投影，避免看着像贴在内容上 */
  box-shadow: 0 4px 12px rgba($color-text-primary, 0.18);
  transform: translateX(-50%);
}

/* 进出各 0.2s：出现时从上方落 8px。位移要连同水平居中的 -50% 一起写，
   只写 translateY 会把提示从「居中」变回「左边缘对齐」 */
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}

/* ---------- 窄屏（≤ $breakpoint-lg）：两栏堆叠 ---------- */
@media (max-width: $breakpoint-lg) {
  .two-columns {
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 标题和两个按钮挤在一行时可能放不下，允许换行 */
  .page-header-row {
    flex-wrap: wrap;
  }

  .page-header-actions {
    /* 换行后按钮贴左，不再被挤到标题右边 */
    width: 100%;
  }

  /* 两栏堆叠后间距收到 12px，和移动端其余页面的密度一致 */
  .two-columns,
  .left-column,
  .right-column {
    gap: 12px;
  }

  /* 证据行从四列改成「标签在左、三行文字在右」。
     标签跨三行，右侧每行各自对齐，信息一条不丢 */
  .evidence-row {
    grid-template-columns: 72px minmax(0, 1fr);
    gap: 4px 12px;
  }

  .evidence-label {
    grid-row: 1 / 4;
    grid-column: 1;
    align-self: start;
  }

  .evidence-title,
  .evidence-detail,
  .evidence-ref {
    grid-column: 2;
    /* 移动端不再单行省略：这里一行只放得下十几个字，
       省略号会吃掉后半句，改成允许折行 */
    overflow: visible;
    white-space: normal;
  }

  .evidence-ref {
    justify-self: start;
  }

  /* 提示贴着顶部，避开刘海 / 状态栏 */
  .toast {
    top: calc(16px + env(safe-area-inset-top));
    /* 窄屏上按钮上方就是标题区，提示占满整行更醒目 */
    width: calc(100% - 32px);
  }
}
</style>
