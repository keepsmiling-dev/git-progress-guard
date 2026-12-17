<template>
  <!-- 手动审查结果弹窗：Git 审查页「立即审查」和总览页「手动审查」共用。
       只展示核心结论（状态 / 标题或摘要截断 / 可选一句话建议），
       风险、行动项、证据都留在完整报告页。
       采集失败和评估不可用展示原因；只有评估不可用时才给「重新评估」 -->
  <van-popup
    :show="show"
    position="center"
    round
    :style="{ width: 'min(420px, calc(100vw - 32px))' }"
    :close-on-click-overlay="!busy"
    @update:show="handleVisibleChange"
  >
    <div class="result-panel">
      <header class="result-header">
        <h2 class="result-heading">审查结果</h2>
        <button
          type="button"
          class="result-close"
          aria-label="关闭"
          :disabled="busy"
          @click="close"
        >
          ×
        </button>
      </header>

      <div class="result-body">
        <div v-if="loading" class="result-state">正在读取评估结果…</div>

        <template v-else-if="result !== null">
          <div class="result-meta">
            <span class="result-status" :class="`result-status--${resultTone}`">
              <span class="result-status-dot"></span>
              {{ result.status }}
            </span>
            <span v-if="resultTimeText !== ''" class="result-time">{{ resultTimeText }}</span>
          </div>

          <template v-if="result.kind === 'review'">
            <p class="result-title">{{ result.title }}</p>
            <p v-if="result.advice !== ''" class="result-advice">
              <strong>建议：</strong>{{ result.advice }}
            </p>
          </template>
          <p
            v-else
            class="result-reason"
            :class="{ 'result-reason--danger': result.kind === 'collect-failed' }"
          >
            {{ result.reason }}
          </p>

          <p v-if="reevaluateError !== ''" class="result-error" role="alert">
            {{ reevaluateError }}
          </p>
        </template>
      </div>

      <footer class="result-footer">
        <button type="button" class="btn btn--ghost" :disabled="busy" @click="close">关闭</button>
        <button
          v-if="result?.kind === 'review'"
          type="button"
          class="btn btn--primary"
          :disabled="busy"
          @click="goReport"
        >
          查看完整报告
        </button>
        <button
          v-else-if="result?.kind === 'ai-unavailable'"
          type="button"
          class="btn btn--primary"
          :disabled="busy"
          @click="handleReevaluate"
        >
          {{ reevaluating ? '重新评估中…' : '重新评估' }}
        </button>
      </footer>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Popup as VanPopup } from 'vant'
import 'vant/es/popup/style/index'
import { getReviewBySnapshot, reevaluateProject, type Review } from '@/api/reviews'
import type { Snapshot } from '@/api/snapshots'
import {
  clockText,
  dateText,
  daysBetween,
  parseUtc,
  zoneDateTime,
} from '@/utils/datetime'

/* 弹窗打开时由父页面把本次 runReview 返回的快照传进来：
   采集成功 → 再取这条快照最新的 AI 评估；采集失败 → 直接用快照里的原因。
   关闭 / 跳转报告前调用 beforeLeave 刷新父页面数据，避免看到旧快照和历史 */
const props = withDefaults(
  defineProps<{
    show: boolean
    projectId: number
    /* 项目时区（IANA），弹窗内时间按它展示（铁律 9） */
    timezone: string
    snapshot: Snapshot | null
    /* 采集失败时的状态文案；本地是「本次采集失败」，外部平台是「本次拉取失败」 */
    failureLabel?: string
    /* 关闭或跳转报告前刷新父页面数据 */
    beforeLeave?: () => Promise<void> | void
  }>(),
  { failureLabel: '采集失败', beforeLeave: undefined },
)

const emit = defineEmits<{
  'update:show': [value: boolean]
}>()

const router = useRouter()

type ResultKind = 'review' | 'ai-unavailable' | 'collect-failed'

interface ResultView {
  kind: ResultKind
  status: string
  snapshotId: number
  reviewId: number | null
  title: string
  advice: string
  reason: string
  /* 后端原始 UTC 时间文本，展示时按项目时区排版 */
  createdAt: string
}

const loading = ref(false)
const result = ref<ResultView | null>(null)
const reevaluating = ref(false)
const reevaluateError = ref('')
const leaving = ref(false)

const busy = computed(() => leaving.value || reevaluating.value)

/* 评估结论的四档颜色，和 GitView 审查历史 / 报告页同一套口径：
   推进中=绿，存在风险 / 停滞=红，已完成=蓝（主色），证据不足 / 评估不可用=灰 */
type VerdictTone = 'success' | 'danger' | 'info' | 'muted'

const VERDICT_TONE: Record<string, VerdictTone> = {
  推进中: 'success',
  存在风险: 'danger',
  停滞: 'danger',
  已完成: 'info',
  证据不足: 'muted',
  评估不可用: 'muted',
}

const resultTone = computed<VerdictTone>(() => {
  const current = result.value
  if (current === null) return 'muted'
  if (current.kind === 'collect-failed') return 'danger'
  return VERDICT_TONE[current.status] ?? 'muted'
})

/* 标题优先用模型给的一句话结论；没有标题时用摘要截断替代 */
const SUMMARY_FALLBACK_LIMIT = 60

function titleOf(review: Review): string {
  const title = review.title?.trim() ?? ''
  if (title !== '') return title
  const summary = review.summary?.trim() ?? ''
  if (summary === '') return review.ai_status ?? '评估已生成'
  return summary.length > SUMMARY_FALLBACK_LIMIT
    ? `${summary.slice(0, SUMMARY_FALLBACK_LIMIT)}…`
    : summary
}

function applyReview(review: Review): void {
  if (review.ai_status === null || review.ai_status === '评估不可用') {
    result.value = {
      kind: 'ai-unavailable',
      status: review.ai_status ?? '评估不可用',
      snapshotId: review.snapshot_id,
      reviewId: review.id,
      title: '',
      advice: '',
      reason: review.error_message?.trim() || '模型没有返回可用结论，可以稍后重试。',
      createdAt: review.created_at,
    }
    return
  }

  result.value = {
    kind: 'review',
    status: review.ai_status,
    snapshotId: review.snapshot_id,
    reviewId: review.id,
    title: titleOf(review),
    advice: review.summary_advice?.trim() ?? '',
    reason: '',
    createdAt: review.created_at,
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/* 加载序号：弹窗关掉或快照换了之后，旧请求回来不再覆盖当前结果 */
let loadSeq = 0

async function loadResult(): Promise<void> {
  const snapshot = props.snapshot
  reevaluateError.value = ''
  result.value = null
  loading.value = false

  if (snapshot === null) return

  if (snapshot.status !== 'success') {
    result.value = {
      kind: 'collect-failed',
      status: props.failureLabel,
      snapshotId: snapshot.id,
      reviewId: null,
      title: '',
      advice: '',
      reason: snapshot.error_message ?? '原因未记录',
      createdAt: snapshot.created_at ?? '',
    }
    return
  }

  const seq = ++loadSeq
  loading.value = true
  try {
    const review = await getReviewBySnapshot(snapshot.id)
    if (seq !== loadSeq) return

    if (review === null) {
      result.value = {
        kind: 'ai-unavailable',
        status: '评估不可用',
        snapshotId: snapshot.id,
        reviewId: null,
        title: '',
        advice: '',
        reason: '本次审查未生成 AI 评估结论，可尝试重新评估。',
        createdAt: snapshot.created_at ?? '',
      }
      return
    }

    applyReview(review)
  } catch (err) {
    if (seq !== loadSeq) return
    result.value = {
      kind: 'ai-unavailable',
      status: '评估不可用',
      snapshotId: snapshot.id,
      reviewId: null,
      title: '',
      advice: '',
      reason: `获取评估结果失败：${errorText(err)}`,
      createdAt: snapshot.created_at ?? '',
    }
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

watch(
  () => [props.show, props.snapshot?.id ?? null] as const,
  ([visible]) => {
    if (visible) {
      void loadResult()
    } else {
      /* 关掉后让在途请求作废，下次打开重新取 */
      loadSeq++
      loading.value = false
    }
  },
  { immediate: true },
)

/* ---------- 时间展示（按项目时区） ---------- */
function formatClock(date: Date): string {
  return clockText(zoneDateTime(date, props.timezone))
}

function formatDay(date: Date): string {
  const days = daysBetween(zoneDateTime(new Date(), props.timezone), zoneDateTime(date, props.timezone))
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  if (days === 2) return '前天'
  return dateText(zoneDateTime(date, props.timezone))
}

const resultTimeText = computed(() => {
  const raw = result.value?.createdAt ?? ''
  if (raw === '') return ''
  const at = parseUtc(raw)
  return at === null ? '' : `${formatDay(at)} ${formatClock(at)}`
})

/* ---------- 重新评估 ---------- */
async function handleReevaluate(): Promise<void> {
  if (busy.value) return

  reevaluating.value = true
  reevaluateError.value = ''

  try {
    const res = await reevaluateProject(props.projectId)

    let review: Review | null = null
    try {
      review = await getReviewBySnapshot(res.snapshot_id, res.review_id)
    } catch {
      review = null
    }

    if (review !== null) {
      applyReview(review)
      return
    }

    /* 重评已成功落库但回读失败：用接口返回的状态兜底，至少让用户看到新结果 */
    if (res.ai_status === '评估不可用') {
      result.value = {
        kind: 'ai-unavailable',
        status: res.ai_status,
        snapshotId: res.snapshot_id,
        reviewId: res.review_id,
        title: '',
        advice: '',
        reason: res.error_message ?? '模型没有返回可用结论，可以稍后重试。',
        createdAt: '',
      }
    } else {
      result.value = {
        kind: 'review',
        status: res.ai_status,
        snapshotId: res.snapshot_id,
        reviewId: res.review_id,
        title: '评估已生成',
        advice: '',
        reason: '',
        createdAt: '',
      }
    }
  } catch (err) {
    reevaluateError.value = errorText(err)
  } finally {
    reevaluating.value = false
  }
}

/* ---------- 关闭 / 跳转 ---------- */
async function refreshBeforeLeave(): Promise<void> {
  if (props.beforeLeave === undefined) return
  try {
    await props.beforeLeave()
  } catch {
    /* 父页面刷新失败由各自的错误态展示，不挡住关闭 / 跳转 */
  }
}

async function close(): Promise<void> {
  if (busy.value) return
  leaving.value = true
  try {
    await refreshBeforeLeave()
  } finally {
    leaving.value = false
    emit('update:show', false)
  }
}

async function goReport(): Promise<void> {
  const current = result.value
  if (current === null || current.kind !== 'review' || current.reviewId === null || busy.value) {
    return
  }

  leaving.value = true
  try {
    await refreshBeforeLeave()
    emit('update:show', false)
    await router.push({
      name: 'report-detail',
      params: { id: String(current.snapshotId) },
      query: { review: String(current.reviewId) },
    })
  } finally {
    leaving.value = false
  }
}

function handleVisibleChange(value: boolean): void {
  if (value) {
    emit('update:show', true)
    return
  }
  void close()
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.result-panel {
  display: flex;
  flex-direction: column;
  max-height: min(640px, calc(100vh - 64px));
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
}

.result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.result-heading {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.result-close {
  width: 32px;
  height: 32px;
  margin-right: -8px;
  padding: 0;
  font-size: 20px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
}

.result-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 12px;
  padding: 16px;
  overflow-y: auto;
}

.result-state {
  padding: 12px 0;
  text-align: center;
  color: $color-text-secondary;
}

.result-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* 状态标签：和审查历史 / 报告页同一套状态色 */
.result-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  border-radius: 4px;

  &-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }

  &--success {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  &--danger {
    color: $color-danger;
    background: rgba($color-danger, 0.08);
  }

  &--info {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }

  &--muted {
    color: $color-info;
    background: $color-hover-bg;
  }
}

.result-time {
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-text-secondary;
}

.result-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  color: $color-text-primary;
}

/* 一句话建议只占一行，长文本省略，完整内容留给报告页 */
.result-advice {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-regular;

  strong {
    font-weight: 600;
    color: $color-text-primary;
  }
}

.result-reason {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-regular;
  white-space: pre-wrap;
  word-break: break-word;

  &--danger {
    color: $color-danger;
  }
}

.result-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-danger;
}

.result-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid $color-border;
}

/* 和页面级 .btn 同一套外观；组件不依赖父页面的 scoped 样式 */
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

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- 移动端 ---------- */
@media (max-width: $breakpoint-md) {
  .result-header {
    height: 56px;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .result-close {
    width: 44px;
    height: 44px;
  }

  .result-footer {
    padding-bottom: calc(12px + env(safe-area-inset-bottom));

    .btn {
      min-height: 44px;
      flex: 1;
    }
  }
}
</style>
