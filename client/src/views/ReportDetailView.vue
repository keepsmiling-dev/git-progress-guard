<template>
  <!-- 单次审查报告详情页（/report/:id，id 即快照主键，由审查历史列表页传入）。
       结论卡片和证据卡片接的是
       GET /api/projects/:projectId/snapshots/:snapshotId/review；
       待处理 / 本次使用的数据两块仍是占位内容，等各自的口径定下来再接 -->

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
            <div v-if="evidenceRows.length > 0" class="evidence-list">
              <!-- 每行三部分：来源标签 / 指向的记录 / 友好化的引用。
                   中间列优先显示查到的真实任务名、里程碑名、提交信息，
                   查不到才退回模型原文（快照永远用原文，见 describeSource）。
                   ref 是铁律 6 的那条线索，但原生的 source_id 不直接给人看 -->
              <div
                v-for="row in evidenceRows"
                :key="row.key"
                class="evidence-row"
              >
                <span class="evidence-label">{{ row.label }}</span>
                <span class="evidence-title">
                  <template v-if="row.name !== null">
                    <span class="evidence-name">{{ row.name }}</span>
                    <span
                      v-if="row.status"
                      class="evidence-status"
                      :class="`evidence-status--${row.status.tone}`"
                    >
                      {{ row.status.text }}
                    </span>
                  </template>
                  <template v-else>{{ row.content }}</template>
                </span>
                <span class="evidence-ref">{{ row.refText }}</span>
              </div>
            </div>

            <p v-else class="evidence-empty">{{ evidenceEmptyText }}</p>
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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import NoteTip from '@/components/common/NoteTip.vue'
import CorrectionDialog from '@/components/report/CorrectionDialog.vue'
import { getReview, type Review, type ReviewNextAction } from '@/api/reviews'
import { getTasks, type Task } from '@/api/tasks'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getSnapshots, type Snapshot } from '@/api/snapshots'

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

/* ---------- 证据 ---------- */
/* 证据接真实数据：review.evidence 的每一项就是一行。
   source_id 的合法前缀只有 task / milestone / snapshot / correction / commit
   （server/src/agent/schema.ts 的 SOURCE_ID_PATTERN），这里把前缀翻成人话，
   认不出的原样显示，不硬塞进某个分类。

   中间那一列优先显示本地查到的真实对象名，查不到才退回模型的 content：
   模型写的是「一段话」，证据行要的是「指的是哪条记录」，一句话里夹着
   推测和修饰，读起来比任务标题累。快照例外——两次快照之间变没变
   只有模型知道，直接用 content */

interface EvidenceStatus {
  text: string
  /* 对应 .evidence-status--<tone> 的类名后缀，和结论卡片同一套语义 */
  tone: 'success' | 'primary' | 'danger' | 'neutral'
}

interface EvidenceRow {
  key: string
  label: string
  /* 查到真实对象时为名字（任务带 #编号），查不到为 null，模板退回 content */
  name: string | null
  status: EvidenceStatus | null
  content: string
  refText: string
}

/* ---------- 引用对象的本地索引 ---------- */
/* 报告页手上只有 review 一条数据，source_id 里的编号要落到名字上，
   得先把任务、里程碑、提交拉下来。三个请求互不依赖，allSettled 并行发：
   单个失败只让那一类证据退回模型原文，不拖垮整页——证据是辅助信息，
   它没查到不该比结论本身先报错 */
const taskById = ref(new Map<number, Task>())
const milestoneById = ref(new Map<number, Milestone>())
/* 短哈希 → 提交信息 */
const commitByHash = ref(new Map<string, string>())

onMounted(() => {
  void loadEvidenceSources()
})

/* 快照里存的是 `git log --oneline` 的原样行：「短哈希 + 空格 + 信息」。
   取最新 100 条（接口上限）足够覆盖报告引用的提交；
   更早的提交查不到就退回模型原文，不报错 */
function indexCommits(snapshots: Snapshot[]): Map<string, string> {
  const map = new Map<string, string>()

  for (const snapshot of snapshots) {
    for (const line of snapshot.recent_commits ?? []) {
      const space = line.indexOf(' ')
      if (space === -1) continue

      const hash = line.slice(0, space)
      const message = line.slice(space + 1).trim()
      /* 同一个提交会出现在多条快照里，先到的留着就行（内容相同） */
      if (!map.has(hash) && message !== '') map.set(hash, message)
    }
  }

  return map
}

async function loadEvidenceSources(): Promise<void> {
  const [tasks, milestones, snapshots] = await Promise.allSettled([
    getTasks(PROJECT_ID),
    getMilestones(PROJECT_ID),
    getSnapshots(PROJECT_ID, 100),
  ])

  if (tasks.status === 'fulfilled') {
    taskById.value = new Map(tasks.value.map((task) => [task.id, task]))
  }

  if (milestones.status === 'fulfilled') {
    milestoneById.value = new Map(
      milestones.value.map((milestone) => [milestone.id, milestone]),
    )
  }

  if (snapshots.status === 'fulfilled') {
    commitByHash.value = indexCommits(snapshots.value)
  }
}

/* 状态英文枚举 → 中文（铁律 10）。和 DetailView 的 statusText 同一套口径；
   认不出的状态原样显示，不兜成「未开始」——那是替后端编了一个具体判断 */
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

/* 模型可能给全哈希、也可能给更长的缩写，两边互相 startsWith 都算对上。
   只在精确匹配不到时才做前缀匹配，避免两个短哈希互相误配 */
function lookupCommit(hash: string): string | null {
  const exact = commitByHash.value.get(hash)
  if (exact !== undefined) return exact

  for (const [known, message] of commitByHash.value) {
    if (known.startsWith(hash) || hash.startsWith(known)) return message
  }
  return null
}

/* 把 source_id 解析成本地能显示的名字和状态。
   返回 null 表示「查不到」——快照也走这条，模板据此退回 content */
function describeSource(
  prefix: string,
  value: string,
): { name: string; status: EvidenceStatus | null } | null {
  const id = Number(value)
  /* Number('') 是 0、Number('abc') 是 NaN，都当查不到 */
  const isValidId = Number.isInteger(id) && id > 0

  switch (prefix) {
    case 'task': {
      const task = isValidId ? taskById.value.get(id) : undefined
      if (task === undefined) return null
      return { name: `#${task.id} ${task.title}`, status: statusOf(task.status) }
    }
    case 'milestone': {
      const milestone = isValidId ? milestoneById.value.get(id) : undefined
      if (milestone === undefined) return null
      return { name: milestone.title, status: statusOf(milestone.status) }
    }
    case 'commit': {
      const message = lookupCommit(value)
      if (message === null) return null
      /* 提交没有「状态」，第二列就只是信息 */
      return { name: message, status: null }
    }
    default:
      /* snapshot / correction / 未知前缀：没有本地数据可查，直接用模型原文 */
      return null
  }
}

/* 标签按前缀分三组：计划类（任务 / 里程碑）、Git 提交、计划快照。
   correction 不在需求里，但它也会出现在 source_id 中，给一个如实的标签 */
const EVIDENCE_LABEL: Record<string, string> = {
  task: '计划记录',
  milestone: '计划记录',
  commit: 'Git 提交',
  snapshot: '计划快照',
  correction: '用户纠错',
}

/* 提交不展示 hash，按它在证据里出现的先后编号。同一个提交被引用两次时
   用同一个序号——序号是为了让人读，同一个东西不该有两个编号 */
function formatEvidenceRef(sourceId: string, commitNo: Map<string, number>): string {
  const sep = sourceId.indexOf(':')
  const prefix = sep === -1 ? '' : sourceId.slice(0, sep)
  const value = sep === -1 ? sourceId : sourceId.slice(sep + 1)

  switch (prefix) {
    case 'task':
      return `TASK-${value}`
    case 'milestone':
      return `MS-${value}`
    case 'snapshot':
      return `快照 ${value}`
    case 'commit':
      return `提交 ${commitNo.get(sourceId) ?? '—'}`
    case 'correction':
      return `纠错 ${value}`
    default:
      return sourceId
  }
}

const evidenceRows = computed<EvidenceRow[]>(() => {
  const list = review.value?.evidence ?? []

  /* 序号在「只含提交」的子集里计算，不受任务 / 快照证据的插入位置影响 */
  const commitNo = new Map<string, number>()
  for (const item of list) {
    if (item.source_id.startsWith('commit:') && !commitNo.has(item.source_id)) {
      commitNo.set(item.source_id, commitNo.size + 1)
    }
  }

  return list.map((item, index) => {
    const sep = item.source_id.indexOf(':')
    const prefix = sep === -1 ? '' : item.source_id.slice(0, sep)
    const value = sep === -1 ? item.source_id : item.source_id.slice(sep + 1)
    const described = describeSource(prefix, value)

    return {
      /* 同一条证据可能重复引用同一个 source_id，用下标兜底避免 key 撞车 */
      key: `${index}-${item.source_id}`,
      label: EVIDENCE_LABEL[prefix] ?? '其他记录',
      name: described?.name ?? null,
      status: described?.status ?? null,
      content: item.content,
      refText: formatEvidenceRef(item.source_id, commitNo),
    }
  })
})

/* 没有证据的三种情形分开说：加载中、请求失败、模型没给证据 */
const evidenceEmptyText = computed(() => {
  if (loading.value) return '正在加载证据'
  if (error.value !== '') return '证据加载失败'
  return '本次评估没有提供可追溯的证据'
})

/* ---------- 本次使用的数据（占位） ---------- */
/* data_scope 的七个类别和这里的四行还没对齐，先留着假数据 */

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

/* 证据多了卡片不能无限长（左栏下面还有说明条），固定 280px 内部滚动。
   滚动条收细：它是卡片的附属物，不该比证据文字更醒目 */
.evidence-list {
  max-height: 280px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-thumb {
    background: $color-text-disabled;
    border-radius: 3px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }
}

/* 每行三列：标签 / 内容 / 引用。
   内容列允许收缩，长句在桌面端省略，不把右侧引用挤出卡片；
   原文仍可用，只是这一行放不下 */
.evidence-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr) auto;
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

/* 中间列：名字 + 状态标签排一行，整体仍是加粗的主文字。
   写 flex 而不是行内文本，是为了让状态标签贴住名字、不被长标题挤走 */
.evidence-title {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  font-weight: 600;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 真实对象名（任务 #16 xxx / 提交信息）。flex 子项默认不收缩，
   必须显式 min-width: 0，省略号才会出现在这一层而不是把整行撑破 */
.evidence-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 状态标签：浅色底 + 同色字，和结论卡片的状态同源。
   做小一号：它是名字的注解，不该和名字抢视觉重量 */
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

.evidence-ref {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

/* 空态：和列表行同样的上下留白，避免卡片高度塌成一条 */
.evidence-empty {
  margin: 0;
  padding: 12px 0;
  color: $color-text-secondary;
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

  /* 证据行从三列改成「标签在左、文字在右」。
     标签跨两行，右侧内容与引用各自一行，信息一条不丢 */
  .evidence-row {
    grid-template-columns: 72px minmax(0, 1fr);
    gap: 4px 12px;
  }

  .evidence-label {
    grid-row: 1 / 3;
    grid-column: 1;
    align-self: start;
  }

  .evidence-title,
  .evidence-name,
  .evidence-ref {
    grid-column: 2;
    /* 移动端不再单行省略：这里一行只放得下十几个字，
       省略号会吃掉后半句，改成允许折行 */
    overflow: visible;
    white-space: normal;
  }

  /* 折行后状态标签跟在名字末尾；名字太长时单独一行，标签不跟着断 */
  .evidence-title {
    flex-wrap: wrap;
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
