<template>
  <!-- 报告页「证据」卡片右上角「原始快照」的弹窗。
       回答的是铁律 6 的前半句：AI 的每条结论都要能回到当时采到的原始数据。
       两块内容：
       1. Git 采集数据 —— snapshots 表那条记录（分支 / HEAD / 工作区 / 提交）；
       2. 计划快照 —— reviews.plan_snapshot，当次真正发给模型的任务与里程碑。
       数据只读，不在这里做任何重算：完成率、任务计数都是当时服务端算好写进
       快照的，界面照着显示，不拿现在的库重新推一遍 -->
  <van-popup
    :show="visible"
    position="center"
    round
    :style="{ width: 'min(820px, calc(100vw - 32px))' }"
    @update:show="handleVisibleChange"
  >
    <div class="raw-panel">
      <header class="raw-header">
        <div class="raw-heading">
          <h2 class="raw-title">本次审查原始数据快照</h2>
          <p class="raw-meta">
            快照 #{{ snapshotId }}
            <template v-if="snapshot !== null">
              · {{ formatInProject(snapshot.created_at) }}</template
            >
          </p>
        </div>
        <!-- × 用文本而不是 van-icon：省一次按需引入（同 ScheduleConfigModal） -->
        <button type="button" class="raw-close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="raw-body">
        <p class="raw-note">此数据为本次审查采集瞬间的定格，反映的是当时的真实状态。</p>

        <div v-if="loading" class="raw-state">正在读取快照…</div>

        <div v-else-if="error !== ''" class="raw-state raw-state--error">
          <span>{{ error }}</span>
          <button type="button" class="raw-retry" @click="load">重试</button>
        </div>

        <template v-else-if="snapshot !== null">
          <!-- 采集失败时那条记录没有 Git 数据。原因放在最上面，
               下面的「—」才不会被读成「工作区干净」 -->
          <p v-if="snapshot.status !== 'success'" class="raw-alert">
            本次采集失败<template v-if="snapshot.error_message"
              >：{{ snapshot.error_message }}</template
            >
          </p>

          <!-- ---------- 1. Git 采集数据 ---------- -->
          <section class="raw-section">
            <h3 class="raw-section-title">Git 采集数据</h3>

            <dl class="raw-kv">
              <div v-for="row in gitRows" :key="row.label" class="raw-kv-row">
                <dt class="raw-key">{{ row.label }}</dt>
                <dd class="raw-value" :class="{ 'raw-value--mono': row.mono }">{{ row.value }}</dd>
              </div>
            </dl>

            <h4 class="raw-label">
              未提交文件<template v-if="changedFiles !== null"
                >（{{ changedFiles.length }}）</template
              >
            </h4>
            <p v-if="changedFiles === null" class="raw-empty">本次没有采集到工作区数据。</p>
            <p v-else-if="changedFiles.length === 0" class="raw-empty">
              工作区干净，没有未提交的变更。
            </p>
            <ul v-else class="raw-code-list">
              <li v-for="(file, index) in changedFiles" :key="index">{{ file }}</li>
            </ul>

            <h4 class="raw-label">
              最近提交<template v-if="commitRows !== null && commitRows.length > 0"
                >（{{ commitRows.length }} 条）</template
              >
            </h4>
            <p v-if="commitRows === null" class="raw-empty">本次没有采集到提交记录。</p>
            <p v-else-if="commitRows.length === 0" class="raw-empty">采集时该分支还没有提交。</p>
            <ul v-else class="raw-commit-list">
              <li
                v-for="(commit, index) in commitRows"
                :key="`${commit.hash}-${index}`"
                class="raw-commit"
              >
                <code class="raw-hash">{{ commit.hash }}</code>
                <span class="raw-commit-main">
                  <span class="raw-subject">{{ commit.subject || '（无提交信息）' }}</span>
                  <span class="raw-author">
                    {{ commit.author ?? '作者未记录' }}
                    <template v-if="commit.time !== null"> · {{ commit.time }}</template>
                  </span>
                </span>
              </li>
            </ul>
          </section>

          <!-- ---------- 外部平台数据 ---------- -->
          <!-- 外部项目的一次审查不跑 git，上面那几行全是「—」。
               这里把当时拉到的 PR 原样列出来，否则整块 Git 数据看起来
               像什么都没采到，实际是这类项目本来就没有 Git 字段 -->
          <section v-if="external !== null" class="raw-section">
            <h3 class="raw-section-title">外部平台数据</h3>
            <p class="raw-platform">{{ external.platform }} · {{ external.repo }}</p>

            <p v-if="prRows.length === 0" class="raw-empty">本次没有拉到 PR。</p>
            <ul v-else class="raw-pr-list">
              <li v-for="pr in prRows" :key="pr.key" class="raw-pr">
                <code class="raw-hash">#{{ pr.number }}</code>
                <span class="raw-commit-main">
                  <span class="raw-subject">{{ pr.title }}</span>
                  <span class="raw-author">{{ pr.status }} · {{ pr.author }}</span>
                </span>
              </li>
            </ul>
          </section>

          <!-- ---------- 2. 计划快照 ---------- -->
          <section class="raw-section">
            <h3 class="raw-section-title">计划快照</h3>
            <!-- 计划快照存的是「这份报告生成时发给模型的计划」。普通审查
                 和采集几乎同时，反馈重评则记录重评那一刻的状态——不说这句，
                 读者会把反馈报告里的计划和当时那条快照当成同一时刻 -->
            <p class="raw-hint">
              计划数据来自这份报告生成时发给模型的输入；反馈重评的报告记录的是重评那一刻的计划状态。
              其中的时间字段按当时项目的时区记录，事后改时区不会重算。
            </p>

            <!-- 报告可能还在加载：这时说「没有保存」是在陈述一个还没得到的结果。
                 报告回来后 plan_snapshot 会跟着响应更新，这一句自动换成内容 -->
            <p v-if="planLoading" class="raw-empty">AI 报告还在加载，稍后这里会显示计划快照。</p>
            <p v-else-if="plan === null" class="raw-empty">
              这份报告没有保存计划快照（还没有 AI 评估、本次未分享计划，或记录来自更早的版本）。
            </p>

            <template v-else>
              <!-- 大盘统计：当时全项目有效任务的计数，取消的不计入 -->
              <div v-if="statItems.length > 0" class="raw-stats">
                <div v-for="stat in statItems" :key="stat.label" class="raw-stat">
                  <span class="raw-stat-value">{{ stat.value }}</span>
                  <span class="raw-stat-label">{{ stat.label }}</span>
                </div>
              </div>
              <p v-else class="raw-empty">这份报告生成较早，没有保存任务总量统计。</p>

              <dl v-if="rateText !== null" class="raw-kv">
                <div class="raw-kv-row">
                  <dt class="raw-key">完成率</dt>
                  <dd class="raw-value">{{ rateText }}</dd>
                </div>
              </dl>

              <h4 class="raw-label">
                核心任务<template v-if="taskRows.length > 0">（{{ taskRows.length }}）</template>
              </h4>
              <p v-if="taskRows.length === 0" class="raw-empty">
                本次没有筛出核心任务（当时可能没有逾期、受阻、进行中或近期到期的任务）。
              </p>
              <ul v-else class="raw-plan-list">
                <li v-for="row in taskRows" :key="row.key" class="raw-plan-item">
                  <code class="raw-ref">{{ row.ref }}</code>
                  <span class="raw-plan-main">
                    <span class="raw-plan-title">{{ row.title }}</span>
                    <span class="raw-plan-meta">{{ row.meta || '无附加信息' }}</span>
                  </span>
                  <span class="raw-badge" :class="`raw-badge--${row.tone}`">{{ row.status }}</span>
                </li>
              </ul>
              <!-- tasks 是漏斗筛出的子集，不是全量。这句必须留着：
                   否则用户会把它当成「项目当时只有这些任务」 -->
              <p class="raw-hint">
                任务列表只包含当时发给模型的核心任务（逾期 / 受阻 / 进行中 / 7
                天内到期），不是全量；全量计数看上方统计。
              </p>

              <h4 class="raw-label">
                里程碑<template v-if="milestoneRows.length > 0"
                  >（{{ milestoneRows.length }}）</template
                >
              </h4>
              <p v-if="milestoneRows.length === 0" class="raw-empty">当时没有未完成的里程碑。</p>
              <ul v-else class="raw-plan-list">
                <li v-for="row in milestoneRows" :key="row.key" class="raw-plan-item">
                  <code class="raw-ref">{{ row.ref }}</code>
                  <span class="raw-plan-main">
                    <span class="raw-plan-title">{{ row.title }}</span>
                    <span class="raw-plan-meta">{{ row.meta || '无附加信息' }}</span>
                  </span>
                  <span class="raw-badge" :class="`raw-badge--${row.tone}`">{{ row.status }}</span>
                </li>
              </ul>

              <!-- 本周期完成的项：首次审查时为空，整块不出现 -->
              <template v-if="completedTasks.length > 0 || completedMilestones.length > 0">
                <h4 class="raw-label">本周期完成</h4>
                <ul class="raw-plan-list raw-plan-list--done">
                  <li
                    v-for="row in [...completedTasks, ...completedMilestones]"
                    :key="row.key"
                    class="raw-plan-item"
                  >
                    <code class="raw-ref">{{ row.ref }}</code>
                    <span class="raw-plan-main">
                      <span class="raw-plan-title">{{ row.title }}</span>
                      <span class="raw-plan-meta">{{ row.meta }}</span>
                    </span>
                    <span class="raw-badge raw-badge--success">已完成</span>
                  </li>
                </ul>
              </template>
            </template>
          </section>
        </template>
      </div>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Popup as VanPopup } from 'vant'
import 'vant/es/popup/style/index'
import type {
  PlanSnapshot,
  PlanSnapshotStats,
  PlanSnapshotTask,
  PlanSnapshotMilestone,
  PlanSnapshotCompletedItem,
} from '@/api/reviews'
import {
  getSnapshot,
  type ExternalSnapshotData,
  type SnapshotDetail,
  type StoredPullRequest,
} from '@/api/snapshots'
import { splitCommitLine, type SplitCommitLine } from '@/utils/commitLine'
import { formatDateTimeIn, parseGitDate, parseUtc } from '@/utils/datetime'

/* 父组件用 v-if 控制挂载：每次打开都是全新的一份，不用管「关闭时清空」。
   plan_snapshot 跟着 review 一起传进来（报告接口已经返回），
   Git 数据按快照 id 现拉——它不在报告响应里，也不该顺手塞进去：
   一条快照可能挂多份报告，报告页只用自己的那份数据 */
const props = defineProps<{
  snapshotId: number
  /* 这份报告落库时保存的计划快照。还没评估（review 为 null）时传 null */
  planSnapshot: PlanSnapshot | null
  /* 报告请求还在路上。区分「还没有结论」和「还在查」：
     两种情况 planSnapshot 都是 null，但文案不一样 */
  planLoading: boolean
}>()

const emit = defineEmits<{ close: [] }>()

/* van-popup 要一个受控的 show。组件一挂载就是打开状态，
   Vant 在点遮罩时会把它置 false，这里转成 close 让父组件卸载 */
const visible = ref(true)

function close(): void {
  emit('close')
}

function handleVisibleChange(value: boolean): void {
  if (!value) close()
}

/* ---------- 快照数据 ---------- */
const snapshot = ref<SnapshotDetail | null>(null)
const loading = ref(true)
const error = ref('')

async function load(): Promise<void> {
  loading.value = true
  error.value = ''

  try {
    snapshot.value = await getSnapshot(props.snapshotId)
  } catch (err) {
    /* 后端回 { error } 时是中文原文（「快照不存在」）；断网抛的是
       TypeError（Failed to fetch），不能原样显示 */
    error.value = err instanceof Error ? err.message : '读取快照失败'
    if (error.value.includes('Failed to fetch')) error.value = '读取快照失败，请检查后端是否在运行'
  } finally {
    loading.value = false
  }
}

/* snapshotId 变了就重新拉：同一页面从 /report/1 跳到 /report/2 时
   弹窗一般会先关掉，但组件不一定被卸载，跟着 id 走比假定更稳 */
watch(
  () => props.snapshotId,
  () => {
    void load()
  },
  { immediate: true },
)

/* ---------- 通用小工具 ---------- */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/* 脏数据（null、对象、字符串）一律当空数组，遍历时不用再判 */
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/* 这条快照所属项目的时区。单条快照接口 JOIN 出 projects.timezone；
   老库里的项目可能没有，传 undefined 时 formatDateTimeIn 退回浏览器本地时区 */
const projectTimezone = computed(() => snapshot.value?.project_timezone ?? undefined)

/* 库里的时间是 UTC 文本，界面按**项目时区**展示（铁律 9）。
   快照接口把它一起带回来了，不再跟着浏览器默认时区走 */
function formatInProject(utc: string): string {
  const date = parseUtc(utc)
  if (date === null) return '—'
  return formatDateTimeIn(date, projectTimezone.value)
}

/* ---------- Git 采集数据 ---------- */
interface KvRow {
  label: string
  value: string
  mono: boolean
}

const gitRows = computed<KvRow[]>(() => {
  const current = snapshot.value
  if (current === null) return []

  return [
    {
      label: '采集结果',
      value: current.status === 'success' ? '采集成功' : '采集失败',
      mono: false,
    },
    { label: '采集时间', value: formatInProject(current.created_at), mono: false },
    { label: '分支', value: current.branch ?? '—', mono: current.branch !== null },
    { label: '提交头 HEAD', value: current.head ?? '—', mono: current.head !== null },
    {
      label: '未跟踪文件数',
      value: current.untracked_count === null ? '—' : String(current.untracked_count),
      mono: false,
    },
    {
      label: '未提交文件数',
      value: current.changed_files === null ? '—' : String(current.changed_files.length),
      mono: false,
    },
  ]
})

/* null 表示「没采集到」，空数组表示「真的没有变更」——两者不能混成一句 */
const changedFiles = computed<string[] | null>(() => {
  const list = snapshot.value?.changed_files
  if (!Array.isArray(list)) return null
  return list.filter((item): item is string => typeof item === 'string')
})

interface CommitRow extends SplitCommitLine {
  /* 提交时刻，项目时区 'YYYY-MM-DD HH:mm'。
     旧快照没有时间、或时间格式认不出时为 null，模板只显示作者 */
  time: string | null
}

const commitRows = computed<CommitRow[] | null>(() => {
  const list = snapshot.value?.recent_commits
  if (!Array.isArray(list)) return null

  return list
    .filter((item): item is string => typeof item === 'string')
    .map((line) => {
      const parsed = splitCommitLine(line)
      const date = parsed.date === null ? null : parseGitDate(parsed.date)
      return {
        ...parsed,
        time: date === null ? null : formatDateTimeIn(date, projectTimezone.value),
      }
    })
})

const external = computed<ExternalSnapshotData | null>(() => {
  const raw = snapshot.value?.external_data
  return isRecord(raw) ? (raw as unknown as ExternalSnapshotData) : null
})

interface PrRow {
  key: string
  number: number
  title: string
  status: string
  author: string
}

const prRows = computed<PrRow[]>(() => {
  const list = external.value?.pull_requests
  if (!Array.isArray(list)) return []

  return list.flatMap((raw: StoredPullRequest, index) => {
    if (!isRecord(raw)) return []
    return [
      {
        key: `${String(raw.number)}-${index}`,
        number: readNumber(raw.number) ?? 0,
        title: readString(raw.title) || '（无标题 PR）',
        status: readString(raw.status) || '未知状态',
        author: readString(raw.author) || '作者未知',
      },
    ]
  })
})

/* ---------- 计划快照 ---------- */
const plan = computed<PlanSnapshot | null>(() => {
  const raw = props.planSnapshot
  if (!isRecord(raw)) return null
  /* 老行的形状可能缺字段，但字段级可空已在 PlanSnapshot 里声明，
     这里只需要挡住「不是对象」这一种脏数据 */
  return raw as PlanSnapshot
})

const planStats = computed<PlanSnapshotStats | null>(() => {
  const raw = plan.value?.stats
  return isRecord(raw) ? (raw as PlanSnapshotStats) : null
})

interface StatItem {
  label: string
  value: string
}

/* 只渲染真的存在的数字。老报告没有 stats 时整块统计不出现，
   不把缺失显示成 0——0 是一个具体的判断 */
const statItems = computed<StatItem[]>(() => {
  const stats = planStats.value
  if (stats === null) return []

  const pairs: Array<[string, number | undefined]> = [
    ['任务总数', stats.total_tasks],
    ['已完成', stats.completed_tasks],
    ['进行中', stats.in_progress_tasks],
    ['未开始', stats.not_started_tasks],
    ['逾期', stats.overdue_tasks],
  ]

  return pairs.flatMap(([label, value]) =>
    typeof value === 'number' ? [{ label, value: String(value) }] : [],
  )
})

/* completion_rate 老行是数字、新行是 { current, previous }。
   两种都认，读不出来的部分为 null，不拿 0 顶 */
const rateText = computed<string | null>(() => {
  const raw = plan.value?.completion_rate
  if (typeof raw === 'number') return `当前 ${raw}%`
  if (!isRecord(raw)) return null

  const current = readNumber(raw.current)
  const previous = readNumber(raw.previous)
  if (current === null) return null
  return previous === null ? `当前 ${current}%` : `当前 ${current}%（上一周期 ${previous}%）`
})

/* 状态英文枚举 → 中文（铁律 10）。和报告页 / 详情页同一套说法 */
const STATUS_TEXT: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
}

function statusText(status: string): string {
  return STATUS_TEXT[status] ?? (status === '' ? '—' : status)
}

function statusTone(status: string): string {
  if (status === 'done') return 'success'
  if (status === 'in_progress') return 'primary'
  if (status === 'blocked') return 'danger'
  return 'neutral'
}

interface PlanRow {
  key: string
  /* task:12 / milestone:3，和证据卡片的 source_id 同一个命名空间 */
  ref: string
  title: string
  meta: string
  status: string
  tone: string
}

/* 任务列表：权重和到期日直接取快照里的值。
   tasks 只是漏斗子集，这里数出来的条数不代表项目总量（模板里有提示） */
const taskRows = computed<PlanRow[]>(() => {
  return asArray(plan.value?.tasks).flatMap((raw, index) => {
    if (!isRecord(raw)) return []
    const task = raw as PlanSnapshotTask

    const sourceId = readString(task.source_id) || `task:?${index + 1}`
    const status = readString(task.status)
    const meta: string[] = []

    if (typeof task.weight === 'number') meta.push(`权重 ${task.weight}`)
    if (typeof task.due_date === 'string' && task.due_date !== '')
      meta.push(`到期 ${task.due_date}`)
    if (typeof task.assignee === 'string' && task.assignee !== '') {
      meta.push(`负责人 ${task.assignee}`)
    }

    return [
      {
        key: `${sourceId}#${index}`,
        ref: sourceId,
        title: readString(task.title) || '（无标题任务）',
        meta: meta.join(' · '),
        status: statusText(status),
        tone: statusTone(status),
      },
    ]
  })
})

/* 里程碑：只装未完成的（完成的进 recently_completed_milestones） */
const milestoneRows = computed<PlanRow[]>(() => {
  return asArray(plan.value?.milestones).flatMap((raw, index) => {
    if (!isRecord(raw)) return []
    const milestone = raw as PlanSnapshotMilestone

    const sourceId = readString(milestone.source_id) || `milestone:?${index + 1}`
    const status = readString(milestone.status)
    const meta: string[] = []

    if (typeof milestone.due_date === 'string' && milestone.due_date !== '') {
      meta.push(`到期 ${milestone.due_date}`)
    }

    /* 四个计数是该里程碑下全部有效任务的统计，不是 tasks 子集 */
    const counts: string[] = []
    if (typeof milestone.total_tasks === 'number') counts.push(`任务 ${milestone.total_tasks}`)
    if (typeof milestone.completed_tasks === 'number') {
      counts.push(`已完成 ${milestone.completed_tasks}`)
    }
    if (typeof milestone.in_progress_tasks === 'number') {
      counts.push(`进行中 ${milestone.in_progress_tasks}`)
    }
    if (typeof milestone.not_started_tasks === 'number') {
      counts.push(`未开始 ${milestone.not_started_tasks}`)
    }
    if (counts.length > 0) meta.push(counts.join(' / '))

    return [
      {
        key: `${sourceId}#${index}`,
        ref: sourceId,
        title: readString(milestone.title) || '（无标题里程碑）',
        meta: meta.join(' · '),
        status: statusText(status),
        tone: statusTone(status),
      },
    ]
  })
})

/* 本周期完成的任务 / 里程碑。首次审查恒为空数组，整块都不渲染 */
function toCompletedRows(value: unknown, prefix: string): PlanRow[] {
  return asArray(value).flatMap((raw, index) => {
    if (!isRecord(raw)) return []
    const item = raw as PlanSnapshotCompletedItem

    const sourceId = readString(item.source_id) || `${prefix}:?${index + 1}`
    const completedAt = readString(item.completed_at)

    return [
      {
        key: `${sourceId}#${index}`,
        ref: sourceId,
        title: readString(item.title) || '（无标题）',
        meta: completedAt === '' ? '完成时间未记录' : `完成于 ${completedAt}`,
        status: '已完成',
        tone: 'success',
      },
    ]
  })
}

const completedTasks = computed<PlanRow[]>(() =>
  toCompletedRows(plan.value?.recently_completed, 'task'),
)
const completedMilestones = computed<PlanRow[]>(() =>
  toCompletedRows(plan.value?.recently_completed_milestones, 'milestone'),
)
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 弹窗撑满 Vant 的内容区，正文自己滚：矮屏时标题栏不动 */
.raw-panel {
  display: flex;
  flex-direction: column;
  max-height: min(760px, calc(100vh - 64px));
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
}

.raw-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 16px;
  padding: 16px;
  border-bottom: 1px solid $color-border;
}

.raw-heading {
  min-width: 0;
}

.raw-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: $color-text-primary;
}

.raw-meta {
  margin: 4px 0 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.raw-close {
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  margin: -4px -8px 0 0;
  padding: 0;
  font-size: 20px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

.raw-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 20px;
  padding: 16px;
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

.raw-note {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-regular;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

.raw-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px 0;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

.raw-retry {
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  color: $color-primary;
  background: none;
  border: none;
  cursor: pointer;
}

/* 采集失败的原因。左侧色条和报告页「建议」块同一套做法 */
.raw-alert {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.7;
  color: $color-text-regular;
  background: rgba($color-danger, 0.06);
  border-left: 3px solid $color-danger;
  border-radius: 2px;
}

/* ---------- 分区 ---------- */
.raw-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 分区之间画一条通线，把两块数据分开 */
.raw-section + .raw-section {
  padding-top: 20px;
  border-top: 1px solid $color-border;
}

.raw-section-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.raw-label {
  margin: 8px 0 0;
  font-size: 12px;
  font-weight: 600;
  color: $color-text-regular;
}

.raw-empty {
  margin: 0;
  padding: 8px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

.raw-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* ---------- 标签 + 值 ---------- */
.raw-kv {
  display: flex;
  flex-direction: column;
  margin: 0;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.raw-kv-row {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 12px;
  padding: 9px 12px;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.raw-key {
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.raw-value {
  margin: 0;
  min-width: 0;
  color: $color-text-primary;
  overflow-wrap: anywhere;

  /* 分支名 / HEAD / 文件路径这类原生数据用等宽字体，
     和正文拉开「机器原始数据」的观感 */
  &--mono {
    font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
    font-size: 12px;
  }
}

/* ---------- 文件列表 ---------- */
.raw-code-list {
  display: flex;
  flex-direction: column;
  max-height: 180px;
  margin: 0;
  padding: 8px 12px;
  overflow-y: auto;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  line-height: 1.8;
  color: $color-text-regular;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  list-style: none;
  background: $color-bg-sidebar;
  border-radius: 6px;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;
}

/* ---------- 提交列表 ---------- */
/* 提交和文件一样，整块用等宽字体：这两块是「机器采到的原始行」，
   和上面的标签值、下面的计划条目不是一类内容 */
.raw-commit-list {
  display: flex;
  flex-direction: column;
  max-height: 240px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  list-style: none;
  border: 1px solid $color-border;
  border-radius: 6px;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;
}

.raw-commit {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 12px;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.raw-hash {
  flex: 0 0 auto;
  padding: 1px 6px;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 11px;
  line-height: 16px;
  color: $color-primary;
  background: rgba($color-primary, 0.08);
  border-radius: 3px;
}

.raw-commit-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.raw-subject {
  min-width: 0;
  color: $color-text-primary;
  overflow-wrap: anywhere;
}

.raw-author {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 外部平台 ---------- */
.raw-platform {
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.raw-pr-list {
  display: flex;
  flex-direction: column;
  max-height: 200px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  border: 1px solid $color-border;
  border-radius: 6px;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;
}

.raw-pr {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 12px;

  & + & {
    border-top: 1px solid $color-border;
  }
}

/* ---------- 计划统计 ---------- */
.raw-stats {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.raw-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 10px 6px;
  background: $color-bg-sidebar;
  border-radius: 6px;
}

.raw-stat-value {
  font-size: 18px;
  font-weight: 700;
  color: $color-text-primary;
}

.raw-stat-label {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 计划列表 ---------- */
.raw-plan-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.raw-plan-list--done {
  background: rgba($color-success, 0.04);
}

.raw-plan-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 12px;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.raw-ref {
  flex: 0 0 auto;
  padding: 1px 6px;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 11px;
  line-height: 16px;
  color: $color-text-regular;
  background: $color-bg-sidebar;
  border-radius: 3px;
}

.raw-plan-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.raw-plan-title {
  color: $color-text-primary;
  overflow-wrap: anywhere;
}

.raw-plan-meta {
  font-size: 12px;
  color: $color-text-secondary;
  overflow-wrap: anywhere;
}

/* 状态标签：和证据卡片 / 报告页同一套语义色 */
.raw-badge {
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

/* ---------- 移动端 ---------- */
@media (max-width: $breakpoint-md) {
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .raw-close {
    width: 44px;
    height: 44px;
    margin-right: -12px;
  }

  /* 五项统计在 375px 屏上一行放不下，折成三列 */
  .raw-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  /* 标签和值从两列改成上下排：120px 的标签列在窄屏上太浪费 */
  .raw-kv-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
}
</style>
