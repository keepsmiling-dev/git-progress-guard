<template>
  <!-- 项目详情页的「概览」Tab：左右两栏（7 : 4.5）。
       左栏是当前里程碑 + 它下面的任务；右栏是本次审查 + Git 状态。

       数据由 DetailView 统一加载后传进来，这里只做展示和派生计算——
       标题区、统计方块和 Tab 栏都在外面，几个接口已经拉过一遍了，
       这个组件再发一次请求只会多一份可能对不上的数据 -->
  <div class="two-columns">
    <!-- ========== 左栏 ========== -->
    <div class="left-column">
      <!-- ---------- 当前里程碑 ---------- -->
      <section class="block milestone-card">
        <header class="card-header">
          <h2 class="card-title">当前里程碑</h2>
        </header>

        <!-- 四种状态互斥，按「加载 → 失败 → 空 → 内容」排优先级。
             注释写在这一行上面、不写进分支之间：v-if / v-else-if 必须是紧邻的兄弟节点 -->
        <div class="card-body">
          <div v-if="milestonesLoading" class="card-state">加载中...</div>
          <div v-else-if="milestonesError" class="card-state card-state--error">
            {{ milestonesError }}
          </div>
          <div v-else-if="currentMilestone === null" class="card-state">没有未完成的里程碑。</div>

          <div v-else class="milestone-body">
            <div class="milestone-top">
              <div class="milestone-title">{{ currentMilestone.title }}</div>
              <!-- 目标日期。带着「还有 N 天」的那种写法要另一套计算，M1 只显示日期本身 -->
              <span class="milestone-date">{{ formatDueDate(currentMilestone.due_date) }}</span>
            </div>

            <!-- 完成标准。放在标题下面而不是单独一栏：它描述的是上面那个
                 里程碑本身，两者是一句话的上下两半 -->
            <div class="milestone-desc">{{ currentMilestone.done_criteria ?? '—' }}</div>

            <!-- 进度条。percent 为 null 时只画空轨道、不画填充条，
                 文字显示「—」——那表示「算不出来」，不是「一项都没完成」
                 （铁律 7：证据不足时弃判）。
                 percent 是 0 时填充条照画，宽度 0% 看不出来，但那是结论 -->
            <div class="progress">
              <div class="progress-track">
                <div
                  v-if="milestoneProgress.percent !== null"
                  class="progress-bar"
                  :style="{ width: `${milestoneProgress.percent}%` }"
                ></div>
              </div>
              <span class="progress-text">{{ milestoneProgress.text }}</span>
            </div>

            <!-- 催办提示。挑不出该催的任务（没有未完成的，或都没有截止
                 日期）时 milestoneNotice 是 null，整条不渲染，不留空行 -->
            <p v-if="milestoneNotice !== null" class="milestone-notice">
              {{ milestoneNotice }}
            </p>
          </div>
        </div>
      </section>

      <!-- ---------- 当前里程碑的任务 ---------- -->
      <section class="block task-card">
        <header class="card-header">
          <h2 class="card-title">当前里程碑的任务</h2>
        </header>

        <!-- 五种状态互斥，按「加载 → 失败 → 空 → 内容」排优先级（同上，
             注释只写在这一行上面）。

             这一块比原来多依赖一个接口：得先说清「现在是哪个里程碑」，
             才谈得上「它下面有哪些任务」（原来列的是全项目的任务）。
             所以里程碑那一路的加载中和失败也算进来——少了它们，
             里程碑还在路上（或者压根没问到）时 currentMilestone 是 null，
             这里就会写出「没有进行中的里程碑」这句结论，
             而这一刻系统并不知道有没有（铁律 7 的道理：
             没问到和确实没有是两回事） -->
        <div class="card-body">
          <div v-if="tasksLoading || milestonesLoading" class="card-state">加载中...</div>
          <div v-else-if="tasksError" class="card-state card-state--error">{{ tasksError }}</div>
          <div v-else-if="milestonesError" class="card-state card-state--error">
            {{ milestonesError }}
          </div>
          <div v-else-if="currentMilestone === null" class="card-state">没有进行中的里程碑。</div>
          <div v-else-if="milestoneTasks.length === 0" class="card-state">
            该里程碑下还没有任务。
          </div>

          <!-- 表头行和数据行套用同一个 --cols（见 style），四列才对得齐。
               列宽全部用 fr：按剩余空间分配，行里文字长短不改变列宽

               表头贴在滚动容器的最上面、靠 sticky 钉住，行从它下面滑过。
               表头不放在滚动容器外面：那样两者宽度不同——有滚动条时
               容器的内容宽度要减掉滚动条那十几像素，外面的表头却是整卡宽度，
               灰底和列头会比数据行多出那一条（同 TasksMilestonesTab 的两张表） -->
          <div v-else class="task-table">
            <div class="task-table-scroll">
              <div class="task-table-head">
                <div>任务</div>
                <div>负责人</div>
                <div>截止</div>
                <div>状态</div>
              </div>

              <!-- 第 11 条起不渲染：渲染出来也看不见，只是白给浏览器一堆节点，
                   全量留给计划页（同 OverviewView 的出口行） -->
              <div v-for="task in visibleTasks" :key="task.id" class="task-table-row">
                <!-- 编号就是 tasks 表的主键，后面接任务标题 -->
                <div class="task-title">#{{ task.id }} {{ task.title }}</div>
                <!-- 负责人选填，没填时后端存 NULL，显示破折号 -->
                <div>{{ task.assignee ?? '—' }}</div>
                <div>{{ formatDueDate(task.due_date) }}</div>
                <div>
                  <!-- 圆点和文字同色：文字继承 .status--* 的 color，
                       圆点取 currentColor，不会出现只改了一边的情况 -->
                  <span class="status" :class="`status--${task.status}`">
                    <span class="status-dot"></span>
                    {{ statusLabel(task.status) }}
                  </span>
                </div>
              </div>

              <!-- 出口行：只在超过 10 条时出现。整行跳计划页看全量。
                 放在滚动容器**外面**：它说的是「底下还有几条」，
                 跟着数据一起滚走的话，得先滚到底才知道有这回事。
                 代价是它上面那条分隔线得自己画（见 style 里的 .task-more） -->
              <button v-if="hiddenCount > 0" type="button" class="task-more" @click="goPlan">
                还有 {{ hiddenCount }} 条 · 查看全部
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- ========== 右栏 ========== -->
    <aside class="right-column">
      <!-- ---------- 本次审查 ---------- -->
      <section class="block review-card">
        <header class="card-header">
          <h2 class="card-title">本次审查</h2>
          <!-- 不跳页：整份证据和风险从右侧抽屉里看（数据和卡片上那两条同源） -->
          <button type="button" class="card-action" @click="openEvidence">证据详情</button>
        </header>

        <!-- 上半部分（状态行 + 凝练正文）接最新一份报告的 AI 结论；
             下半部分是这份报告的证据列表，只取前两条。

             四种状态互斥，按「加载 → 失败 → 空 → 内容」排优先级。
             失败和「确实没有审查记录」分开说：一个是请求没成，
             一个是请求成了、这个项目还没生成过报告 -->
        <div class="card-body">
          <div v-if="reviewLoading" class="card-state">加载中...</div>
          <div v-else-if="reviewError" class="card-state card-state--error">
            {{ reviewError }}
          </div>
          <div v-else-if="review === null" class="card-state">还没有审查记录</div>

          <div v-else class="review-body">
            <div class="review-head">
              <!-- 结论。后端字段叫 ai_status（推进中 / 存在风险 / 停滞 /
                   已完成 / 证据不足 / 评估不可用），原样展示 -->
              <span class="review-verdict">{{ review.ai_status ?? '—' }}</span>

              <!-- 置信度：蓝点 + 蓝字。评估不可用的报告没有 confidence，整块不渲染 -->
              <span v-if="review.confidence" class="review-confidence">
                <span class="review-confidence-dot"></span>
                置信度 · {{ review.confidence.level }}
              </span>
            </div>

            <!-- 凝练正文：优先用 AI 给的纯事实摘要，老报告没有这一列时回退 summary -->
            <p class="review-summary">{{ conciseText }}</p>

            <!-- 证据列表。铁律 6：每条事实结论都要能指向任务、里程碑、提交或快照。
                 只渲染前两条（设计稿的极简版式），全量点「证据详情」在抽屉里看。

                 第一行是「指的是哪条记录」——按 source_id 查本地任务 / 里程碑拼，
                 不用模型写的 content：那是「这段证据说明了什么」，不是记录名。
                 提交没有本地名字可查，直接显示短 hash（等宽字体）。
                 第二行是这条记录本身的元信息（完成人 / 提交作者 + 时间），
                 由 time_meta 按当前项目时区动态渲染；老报告才退回 subtext -->
            <div v-if="evidenceLines.length > 0" class="evidence">
              <div v-for="line in evidenceLines" :key="line.key" class="evidence-item">
                <div class="evidence-title">
                  <span class="evidence-dot" :class="`evidence-dot--${line.tone}`"></span>
                  <span class="evidence-main" :class="{ 'evidence-main--mono': line.mono }">
                    {{ line.title }}
                  </span>
                </div>
                <p v-if="line.cardSubtext !== null" class="evidence-subtext">
                  {{ line.cardSubtext }}
                </p>
              </div>
            </div>

            <!-- 报告在、但模型没给证据（「证据不足」是合法结论）。
                 留一条破折号占位，不把整块删掉——那会让卡片下半部分凭空消失 -->
            <div v-else class="evidence">
              <div class="evidence-empty">—</div>
            </div>
          </div>
        </div>
      </section>

      <!-- ---------- Git 状态 ---------- -->
      <section class="block git-card">
        <header class="card-header">
          <h2 class="card-title">Git 状态</h2>
          <!-- 跳 Git 审查页（/projects/:id/git），那边有提交趋势和工作区明细 -->
          <button type="button" class="card-action" @click="goGit">查看仓库状态</button>
        </header>

        <div class="card-body">
          <div v-if="snapshotLoading" class="card-state">加载中...</div>
          <div v-else-if="snapshotError" class="card-state card-state--error">
            {{ snapshotError }}
          </div>

          <!-- 没有快照时照样出这四行，值都是破折号（见 gitRows）：
               整块换成一句话反而丢掉了这张卡的形状 -->
          <div v-else class="git-body">
            <!-- label 在左、value 右对齐，一行一件事 -->
            <div v-for="row in gitRows" :key="row.label" class="git-row">
              <span class="git-label">{{ row.label }}</span>
              <span class="git-value">{{ row.value }}</span>
            </div>
          </div>
        </div>
      </section>
    </aside>

    <!-- ---------- 证据详情抽屉 ---------- -->
    <!-- 「证据详情」按钮打开它，不跳页：卡片上只预览两条证据，全量在这里看。
         数据就是本页已拿到的 review，不再发请求——报告落库后不再变化
         （反馈重评是另起一份新报告，不是改这一行）。

         从右侧滑出、占满高度：桌面下是抽屉，窄屏下宽度取 min(480px, 100vw)，
         自然变成一整屏的面板，不用另写一套 -->
    <van-popup
      v-model:show="evidenceOpen"
      position="right"
      round
      class="evidence-popup"
      :style="{ width: 'min(480px, 100vw)', height: '100%' }"
    >
      <div class="evidence-panel">
        <header class="evidence-panel-header">
          <div>
            <h2 class="evidence-panel-title">本次审查证据</h2>
            <!-- 结论原样展示（后端给的中文），和卡片顶部那个大字是同一个值 -->
            <p v-if="review !== null" class="evidence-panel-subtitle">
              {{ review.ai_status ?? '暂无评估' }}
            </p>
          </div>
          <button type="button" class="evidence-panel-close" @click="evidenceOpen = false">
            关闭
          </button>
        </header>

        <div class="evidence-panel-body">
          <!-- 三态和卡片里那一路一致：抽屉可能在数据回来之前就被点开 -->
          <div v-if="reviewLoading" class="card-state">加载中...</div>
          <div v-else-if="reviewError" class="card-state card-state--error">{{ reviewError }}</div>
          <div v-else-if="review === null" class="card-state">还没有审查记录。</div>

          <template v-else>
            <!-- 证据：一条一行，第一行指向哪条记录，下面依次是它说明了什么、
                 以及后端拼的元信息（完成人 / 提交作者） -->
            <section class="panel-section">
              <h3 class="panel-section-title">
                证据<span class="panel-count">{{ allEvidenceLines.length }}</span>
              </h3>

              <div v-if="allEvidenceLines.length === 0" class="panel-empty">
                本次审查没有记录证据。
              </div>
              <ul v-else class="panel-list">
                <li v-for="line in allEvidenceLines" :key="line.key" class="panel-item">
                  <div class="panel-item-head">
                    <span class="evidence-dot" :class="`evidence-dot--${line.tone}`"></span>
                    <span class="panel-item-title" :class="{ 'evidence-main--mono': line.mono }">
                      {{ line.title }}
                    </span>
                    <span class="panel-item-label">{{ line.label }}</span>
                  </div>
                  <p v-if="line.content !== null" class="panel-item-content">{{ line.content }}</p>
                  <p v-if="line.meta !== null" class="panel-item-meta">{{ line.meta }}</p>
                </li>
              </ul>
            </section>

            <!-- 风险：风险名 + 触发依据。严重度不展示（同报告详情页，2026-10-26） -->
            <section class="panel-section">
              <h3 class="panel-section-title">
                风险<span class="panel-count">{{ riskLines.length }}</span>
              </h3>

              <div v-if="riskLines.length === 0" class="panel-empty">本次审查未记录风险。</div>
              <ul v-else class="panel-list">
                <li v-for="risk in riskLines" :key="risk.key" class="panel-item">
                  <div class="panel-item-head">
                    <span class="panel-risk-dot"></span>
                    <span class="panel-item-title">{{ risk.description }}</span>
                  </div>
                  <p v-if="risk.trigger !== ''" class="panel-item-content">{{ risk.trigger }}</p>
                </li>
              </ul>
            </section>
          </template>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Popup as VanPopup } from 'vant'
import type { Milestone } from '@/api/milestones'
import type { Task } from '@/api/tasks'
import type { Snapshot } from '@/api/snapshots'
import type { Review, ReviewRisk } from '@/api/reviews'
import { renderEvidenceTime } from '@/utils/evidenceTime'
/* 样式按需引入（同 MainLayout 的 tabbar）：popup 的入口会连带引入 overlay */
import 'vant/es/popup/style/index'

/* 数据与三态都由 DetailView 传进来。三个接口各自加载，
   各自显示自己的加载中 / 失败，一个挂了不会盖掉另外两块 */
const props = defineProps<{
  projectId: number
  /* 项目时区。催办提示里的「今天」按它算（铁律 9）；
     项目还没回来时是 undefined，退回浏览器本地时区 */
  timezone?: string
  milestones: Milestone[]
  milestonesLoading: boolean
  milestonesError: string
  tasks: Task[]
  tasksLoading: boolean
  tasksError: string
  /* 最新一份 AI 报告（「本次审查」卡片整张） */
  review: Review | null
  reviewLoading: boolean
  reviewError: string
  /* 最近一条快照（Git 状态卡片整张） */
  snapshot: Snapshot | null
  snapshotLoading: boolean
  snapshotError: string
}>()

const router = useRouter()

/* 出口行「查看全部」跳计划页 */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: props.projectId } })
}

/* Git 状态卡片右上角「查看仓库状态」跳 Git 审查页 */
function goGit(): void {
  router.push({ name: 'git', params: { id: props.projectId } })
}

/* 证据详情抽屉。开关只是界面状态，不进 store，也不跳页 */
const evidenceOpen = ref(false)

function openEvidence(): void {
  evidenceOpen.value = true
}

/* ---------- 时间显示 ---------- */
/* 目标日期 / 截止日期。due_date 在库里就是日期、不含时刻，
   所以直接切字符串，不走 Date——按 UTC 解析再按本地时区取年月日，
   西半球会把 10月3日 显示成 10月2日。
   空串也当没有：写入时后端把空串存成 NULL（见 api/tasks.ts），
   真绕出个空串来也是同一件事 */
function formatDueDate(dueDate: string | null): string {
  if (dueDate === null || dueDate === '') return '—'
  const parts = dueDate.split('-')
  const month = parts[1]
  const day = parts[2]
  /* 不是 YYYY-MM-DD 就把原值摆出来，不猜 */
  if (month === undefined || day === undefined) return dueDate
  return `${Number(month)}月${Number(day)}日`
}

/* 'YYYY-MM-DD' → 那一天在 UTC 刻度上的毫秒数。日期本身不带时区，
   拿这个数当一根中性的尺子：两个日期相减就是天数，和时区无关。

   关键是**不要**对它用 new Date()：'2026-10-05' 会被当成 UTC 零点，
   再按本地时区取年月日，西半球就（又）少一天。格式对不上返回 null——
   不猜（同 formatDueDate） */
function dueDateTick(dueDate: string): number | null {
  /* 正则先把形状钉死，下面按下标切就不会切歪 */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null
  const year = Number(dueDate.slice(0, 4))
  const month = Number(dueDate.slice(5, 7))
  const day = Number(dueDate.slice(8, 10))
  return Date.UTC(year, month - 1, day)
}

/* 某个时刻**在指定时区里**的年月日时分。用 formatToParts 取数字，
   不拼 toLocaleString 的字符串再切——它的输出顺序和分隔符由语言环境定，
   换个环境就可能变（同 GitView 里 formatClock 手写补零的理由）。

   hourCycle 写 'h23'：默认的 hour12: false 在部分实现上会把午夜给成 24。
   timeZone 给 undefined 时不生效、按浏览器本地时区算，那正是这里想要的；
   给一个 Intl 认不出的名字会抛 RangeError，所以兜一层、退回本地时区——
   显示一个时区不太对的时间，也比整页白屏强 */
interface ZoneParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

function zoneParts(date: Date, timeZone: string | undefined): ZoneParts {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }

  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone })
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', options)
  }

  const parts = formatter.formatToParts(date)
  /* 取不到就按 0 算。真走到这一步说明 Intl 的行为和预期不符，
     这时给 0 至少是个能看的时间，不会在界面上渲染出 NaN */
  const pick = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)

  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
  }
}

/* ---------- 本次审查卡片 ---------- */
/* 卡片正文：优先用 concise_evidence（模型给的一段纯事实摘要），
   2026-11-03 之前生成的报告没有这一列，回退到 summary；
   评估不可用的报告两者都是 null，显示「暂无摘要」。
   用 || 而不是 ??：空串在这里和 null 一样，都是一句话都没说出来 */
const conciseText = computed(
  () => props.review?.concise_evidence || props.review?.summary || '暂无摘要',
)

/* ---------- 本次审查卡片：证据列表 ---------- */
/* 设计稿只放两条证据，多了这张卡片就装不下、也不再是「一眼扫过」的东西。
   全量留给标题栏那个「证据详情」抽屉（数据和这里同源） */
const EVIDENCE_PREVIEW_COUNT = 2

interface EvidenceLine {
  /* 同一条证据可能被模型写了多次（后端已合并，老报告没有），这里按下标兜底 */
  key: string
  /* 圆点颜色：计划完成用绿点，提交等代码活动用灰点 */
  tone: 'success' | 'neutral'
  title: string
  /* 提交 hash 用等宽字体 */
  mono: boolean
  /* 来源类别（计划记录 / Git 提交 / 计划快照 / 用户纠错），抽屉里当小标签 */
  label: string
  /* 模型写的「这条证据说明了什么」。与标题重复（查不到记录名时标题就是
     原文）或为空时为 null，抽屉里整行不渲染 */
  content: string | null
  /* 卡片第二行小字。提交那条换成「提交内容，时间」；其余就是后端拼的
     元信息。null 表示没有可说的，整行不渲染 */
  cardSubtext: string | null
  /* 后端拼的元信息原文（完成人 / 提交作者 + 时间），抽屉里单独一行 */
  meta: string | null
}

/* 提交那条的副文本要拼成「提交内容，今天 08:34」。后端给的 subtext 形如
   「作者，今天 08:34」——作者和标题都是模型 / 库里已有的东西，这里只从
   subtext 里把时间那一截取出来，不重新算日期 */
const SUBTEXT_TIME_PATTERN =
  /(?:今天|昨天|前天|\d{1,2}月\d{1,2}日|\d{4}年\d{1,2}月\d{1,2}日)\s+\d{1,2}:\d{2}/

function takeTime(subtext: string | null): string | null {
  if (subtext === null) return null
  return subtext.match(SUBTEXT_TIME_PATTERN)?.[0] ?? null
}

/* 提交内容截断到 24 个字（按码点切，理由同 truncateTitle）。
   不截断的话 CSS 的 ellipsis 会把后面的时间一起切掉——时间比标题末尾
   更有信息量 */
const COMMIT_TEXT_MAX = 24

function truncateCommitText(text: string): string {
  const chars = Array.from(text)
  return chars.length > COMMIT_TEXT_MAX ? `${chars.slice(0, COMMIT_TEXT_MAX).join('')}…` : text
}

/* 来源类别，和 ReportTab / 报告详情页同一套前缀映射 */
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

/* 全量证据 → 行。卡片上只渲染前两条（evidenceLines 再切一刀），
   抽屉里用全量。规则：
   - task:ID：标题查本地任务列表拼「任务 #24 已完成」；副文本由 time_meta
     按当前项目时区动态渲染（完成人 / 完成时间），没有就不渲染第二行
   - commit:hash：标题是短 hash；卡片副文本是「提交内容，时间」，时间从
     renderEvidenceTime 结果里取，取不到就只显示内容
   - 里程碑 / 快照 / 纠错：标题退回模型原文 content，副文本同样走动态时间
     这两类不是设计稿里的高频形态，不值得为它们再设计一套标题 */
const allEvidenceLines = computed<EvidenceLine[]>(() => {
  const items = props.review?.evidence ?? []

  return items.map((item, index) => {
    const sep = item.source_id.indexOf(':')
    const prefix = sep === -1 ? '' : item.source_id.slice(0, sep)
    const value = sep === -1 ? item.source_id : item.source_id.slice(sep + 1)
    /* 证据时间按当前项目时区从 time_meta 动态渲染；老报告才降级用 subtext */
    const rawMeta = renderEvidenceTime(item, props.timezone, props.review?.created_at ?? '')
    const meta = rawMeta !== null && rawMeta !== '' ? rawMeta : null
    const key = `${item.source_id}:${index}`
    const label = evidenceLabel(item.source_id)

    if (prefix === 'task') {
      const id = Number(value)
      const task = props.tasks.find((entry) => entry.id === id)

      return {
        key,
        /* 绿点只给「已完成」：任务还在进行中时点成绿色，和标题里的状态对不上 */
        tone: task?.status === 'done' ? 'success' : 'neutral',
        /* 任务还没加载完、或加载失败时只显示编号，不猜状态 */
        title: task === undefined ? `任务 #${value}` : `任务 #${value} ${statusLabel(task.status)}`,
        mono: false,
        label,
        content: item.content,
        cardSubtext: meta,
        meta,
      }
    }

    if (prefix === 'commit') {
      const time = takeTime(meta)
      const text = truncateCommitText(item.content)
      return {
        key,
        tone: 'neutral',
        title: value.slice(0, 7),
        mono: true,
        label,
        content: item.content,
        cardSubtext: time === null ? text : `${text}，${time}`,
        meta,
      }
    }

    if (prefix === 'milestone') {
      const id = Number(value)
      const milestone = props.milestones.find((entry) => entry.id === id)
      return {
        key,
        tone: milestone?.status === 'done' ? 'success' : 'neutral',
        title:
          milestone === undefined
            ? `里程碑 #${value}`
            : `里程碑 #${value} ${statusLabel(milestone.status)}`,
        mono: false,
        label,
        content: item.content,
        cardSubtext: meta,
        meta,
      }
    }

    /* 快照 / 纠错 / 认不出的前缀：标题就是模型原文，正文不再重复说一遍 */
    return {
      key,
      tone: 'neutral',
      title: item.content,
      mono: false,
      label,
      content: null,
      cardSubtext: meta,
      meta,
    }
  })
})

/* 卡片上只取前两条（见 EVIDENCE_PREVIEW_COUNT） */
const evidenceLines = computed(() => allEvidenceLines.value.slice(0, EVIDENCE_PREVIEW_COUNT))

/* ---------- 证据详情抽屉：风险 ---------- */
/* 风险和证据同源（同一条 review），只在抽屉里展示。
   严重度不展示（同报告详情页，2026-10-26 起） */
interface RiskLine {
  key: string
  description: string
  trigger: string
}

/* description 是这一行的主句，没有它整条风险没法读，直接跳过 */
const riskLines = computed<RiskLine[]>(() =>
  (props.review?.risks ?? [])
    .filter((risk: ReviewRisk) => risk.description !== '')
    .map((risk, index) => ({
      key: `${index}`,
      description: risk.description,
      trigger: risk.trigger ?? '',
    })),
)

/* ---------- 当前里程碑 ---------- */
/* 里程碑列表里第一个还没完成的。列表按 id 升序（后端 ORDER BY id ASC），
   也就是用户建里程碑的顺序，所以拿到的是「最早建的那个还没做完的」。

   刻意不按 due_date 挑：那是 /stats 的 next_milestone 在做的事，
   口径写在详情页统计方块那一格的小字里。两处各挑各的，不在这里再排一次 */
const currentMilestone = computed<Milestone | null>(
  () => props.milestones.find((item) => item.status !== 'done') ?? null,
)

/* 这个里程碑下面的任务。任务表格、进度条、催办提示要的都是它，
   三处各筛一次就等于把「哪些任务算这个里程碑的」定义了三次，
   改口径时得同时想起三处。

   currentMilestone 为 null 时 `?.id` 给的是 undefined，而 milestone_id
   是 number | null——两个值不相等，筛出来正好是空数组。
   不必再写一次 null 判断（写了反而多一条分支要维护） */
const milestoneTasks = computed(() =>
  props.tasks.filter((task) => task.milestone_id === currentMilestone.value?.id),
)

/* 里程碑进度条那一行要的两样东西：填充条宽度、右侧文字。
   一起算、一起返回——两者的取值条件几乎一样（都要任务加载完、都要有
   未完成的里程碑），拆成两个 computed 就得把同一套条件写两遍

   两个数走两套口径，都是有意的：
   - 百分比按任务权重算（铁律 4）：已完成任务权重之和 ÷ 有效任务权重之和。
     它回答的是「工作量完成了多少」。
   - 右侧文字按任务条数算：已完成数 / 任务总数。它回答的是「几项做完了」。
   权重一致时两者对得上；权重不一致时会分开——例如一条权重 5 的任务完成了、
   另两条权重 1 的没完成，进度条 71%、文字「1 / 3」。这不矛盾，是两个问题
   的答案，所以文字这一格不再拿权重凑数。

   取消的任务两边都不算（铁律 4）：留在分母里，进度永远补不满。
   没关联里程碑的任务也不进：它属于哪个里程碑是未知的，摊到当前这个上是编的 */
const milestoneProgress = computed<{ percent: number | null; text: string }>(() => {
  /* 任务没加载完、或加载失败：什么都不能说。失败时不在这一格再报一次错——
     任务那一段已经把错误文字写在页面上了，同一件事说两遍不解决问题 */
  if (props.tasksLoading || props.tasksError) {
    return { percent: null, text: '—' }
  }

  /* 没有未完成的里程碑就没有进度可言。这里不报错——里程碑那一张卡片
     已经把失败原因写在页面上了，同一件事说两遍不解决问题（同上） */
  if (currentMilestone.value === null) {
    return { percent: null, text: '—' }
  }

  const valid = milestoneTasks.value.filter((task) => task.status !== 'cancelled')
  const done = valid.filter((task) => task.status === 'done')
  /* 右侧文字只数条数：已完成任务的条数 / 有效任务总条数 */
  const text = `${done.length} / ${valid.length}`

  /* 一条任务都没有：「0 / 0」是已知的事实（任务确实加载完了，就是这个数），
     所以不写「—」——「—」的意思是「算不出来」，那是另一回事 */
  if (valid.length === 0) {
    return { percent: null, text }
  }

  const doneWeight = done.reduce((sum, task) => sum + task.weight, 0)
  const totalWeight = valid.reduce((sum, task) => sum + task.weight, 0)

  /* 有任务但权重之和是 0（weight 没有下限约束，默认 1 但可以是 0）：
     分母是 0，比例算不出来，进度条空着；任务条数是已知的，文字照常显示 */
  if (totalWeight <= 0) {
    return { percent: null, text }
  }

  return {
    percent: Math.round((doneWeight / totalWeight) * 100),
    text,
  }
})

/* 任务标题太长时截断。按码点切（Array.from），不按 length——
   length 数的是 UTF-16 编码单元，一个 emoji 或生僻字算两个，
   按它切会切出半个字符 */
const TITLE_MAX = 20

function truncateTitle(title: string): string {
  const chars = Array.from(title)
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX).join('')}…` : title
}

/* 里程碑卡片底下那条黄色提示：挑最该被看到的那一条任务催一下。

   只挑「未完成」的（done 和 cancelled 都不算——一个是做完了、
   一个是不做了，都不需要催），且必须有 due_date：没有截止日期的任务
   在这条提示里排不出先后，也说不清「还有几天」。一条都挑不出来时
   返回 null，整条提示不渲染。

   取最早到期的一条，不是最严重的（逾期的也算「最早」）：
   due_date 是 'YYYY-MM-DD'，位数固定，直接比字符串就是按时间先后比 */
const milestoneNotice = computed<string | null>(() => {
  /* 任务没加载完、或加载失败：先不说。和上面进度条同一条规矩——
     失败时错误文字已经写在任务那一段了，这里再说一遍不解决问题。
     顺带挡住一种情况：换项目时的旧任务还留在 props 里，
     不拦着就会拿着上一个项目的任务催这个项目 */
  if (props.tasksLoading || props.tasksError) return null

  /* 没有未完成的里程碑就没什么可催的，也不用报错（同上） */
  if (currentMilestone.value === null) return null

  const pending = milestoneTasks.value
    .filter((task) => task.status !== 'done' && task.status !== 'cancelled')
    .map((task) => ({
      task,
      tick: task.due_date === null ? null : dueDateTick(task.due_date),
    }))
    .filter((item): item is { task: Task; tick: number } => item.tick !== null)
    /* 同一天到期的按任务 id 排。不写这一句，谁出现在提示里就取决于
       sort 的内部顺序——那是实现细节，不该由它决定界面说什么 */
    .sort((a, b) => a.tick - b.tick || a.task.id - b.task.id)

  const first = pending[0]
  if (first === undefined) return null

  /* 「今天」按项目时区取（铁律 9）。时区取不到（项目还没回来）时退回
     浏览器本地时区——同 formatMoment 的处理。两个刻度都是 UTC 零点，
     相减就是整天数，跨时区、跨夏令时都算不歪 */
  const now = zoneParts(new Date(), props.timezone)
  const days = Math.round((first.tick - Date.UTC(now.year, now.month - 1, now.day)) / 86_400_000)

  /* 任务写法跟任务表格一致（#id 标题）。id 也带上：这条提示是拿去
     对着任务表找人的，只有标题还得再搜一遍。截断只切标题，不切 id */
  const label = `#${first.task.id} ${truncateTitle(first.task.title)}`
  if (days === 0) return `${label} 今天到期，尚未提交验收记录。`
  if (days > 0) return `${label} 距离截止日期还有 ${days} 天，尚未提交验收记录。`
  return `${label} 已逾期 ${-days} 天，尚未提交验收记录。`
})

/* ---------- 任务表格 ---------- */
/* 表格最多显示 10 条。这个数只出现这一次——截断和出口行里的 N
   是从同一个数推出来的，写成两个字面值迟早对不上 */
const MAX_TASK_ROWS = 10

/* 第 11 条起不渲染。渲染出来也看不见，只是白给浏览器一堆节点，
   全量留在计划页（同 OverviewView 的 visibleNodes） */
const visibleTasks = computed(() => milestoneTasks.value.slice(0, MAX_TASK_ROWS))

/* 出口行里的 N：没有渲染出来的那些 */
const hiddenCount = computed(() => Math.max(milestoneTasks.value.length - MAX_TASK_ROWS, 0))

/* 状态用英文枚举、界面映射中文（CLAUDE.md 铁律 10），
   键名同时用于 .status--<status> 的类名后缀。
   写成 Record<string, string> 而不是联合类型：status 在 api/tasks.ts 里
   声明成 string，前端不替后端保证只有这五档 */
const statusText: Record<string, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
}

/* 认不出的状态原样显示，不落到「未开始」：
   那是个具体判断，拿它兜底等于替后端编了一个值。
   原样显示至少能让人一眼看出接口回来了个没见过的东西
   （同 GitView 的 collectText） */
function statusLabel(status: string): string {
  return statusText[status] ?? status
}

/* ---------- Git 状态 ---------- */
interface GitRow {
  label: string
  value: string
}

/* 四行都取自最近一条快照。和 Git 审查页顶部那四个方块是同一份数据，
   只是这里挑四行、换一种画法。
   失败的那条里除 error_message 外全是 null，null 显示成「—」而不是 0
   （理由同详情页 stats 里的 collected） */
const gitRows = computed<GitRow[]>(() => {
  const snapshot = props.snapshot
  const collected = snapshot !== null && snapshot.status === 'success'
  const changed = snapshot?.changed_files ?? null
  const untracked = snapshot?.untracked_count ?? null
  const head = snapshot?.head ?? null

  return [
    /* 分支名不跟着 collected 走：快照采集失败时它本来就是 null，
       没必要再套一层判断 */
    { label: '当前分支', value: snapshot?.branch ?? '—' },
    /* changed_files 是数组，null 和空数组是两回事：
       null 是没采到，空数组是采到了、工作区干净。空数组要显示 0 */
    { label: '工作区修改', value: collected ? String(changed?.length ?? 0) : '—' },
    { label: '未跟踪文件', value: collected ? String(untracked ?? 0) : '—' },
    { label: '最后提交', value: head === null ? '—' : head.slice(0, 7) },
  ]
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  gap: 16px;
  /* 吃掉标题区、统计方块和 Tab 栏之外的高度。
     这里刻意不写 min-height: 0（同原详情页）：
     写了的话两栏能被一直压到 0，卡片内容无处可去只能溢出 */
  flex: 0 1 auto;
  min-height: $card-min-height;

  /* 两栏都参与 flex 分配，比例 7 : 4.5 */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;

    /* 左栏两张卡片平分高度。两栏的 gap 和各卡片的 flex 值都一样，
       所以四个卡片的上下边界在视觉上是对齐的 */
    .milestone-card,
    .task-card {
      flex: 1;
    }
  }

  /* 宽度由 flex 比例决定，不是固定 320px。
     注意这偏离 CLAUDE.md 第六点五节「右侧栏固定 320px」，是有意调整
     （同 OverviewView / GitView） */
  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    /* 参与 flex 分配后必须允许收缩，理由同左栏 */
    min-width: 0;

    .review-card {
      flex: 5;
    }

    .git-card {
      flex: 4;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区。
   内边距不挂整体、分别挂在标题栏和内容区（见 .card-header / .card-body），
   标题栏底部那条分割线才能顶到卡片左右边缘 */
.block {
  display: flex;
  flex-direction: column;
  /* 卡片自己不滚动：overflow: hidden 兜住圆角和内容，滚动交给 .card-body，
     标题栏才能钉在卡片顶部不跟着滚。这个 overflow 还有第二个作用——
     让卡片的自动最小高度变成 0（内容为 visible 时自动最小高度才等于
     内容高度），卡片才压得下去 */
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* ---------- 卡片标题栏 ---------- */
/* 44px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   左右 padding 与内容区一致，标题才和下方内容左对齐 */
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
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 标题栏右侧的蓝色文字按钮。不复用 .btn——那是页面级按钮，
   带高度、边框和圆角 */
.card-action {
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

/* ---------- 卡片内容区 ---------- */
.card-body {
  flex: 1;
  /* min-height: 0 不能省：不加的话自动最小高度等于内容高度，
     内容一多就把卡片顶高，overflow-y: auto 直接失效 */
  min-height: 0;
  overflow-y: auto;
}

/* 卡片内容区里的加载中 / 加载失败 / 空。
   有的内容区自己带内边距（.milestone-body / .git-body），有的没有
   （任务那张表的左右内缩挂在首尾单元格上）——这一层统一给 16px，
   内容区里那两个带内边距的类因此都改挂在**内层**元素上，
   免得 16px 叠成 32px */
.card-state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;

  /* 同详情页 .section-state--error */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 当前里程碑卡片 ---------- */
/* 内容不是表格，四周要留白，所以内边距挂在这一层（不挂 .card-body：
   那一条要兜住表格那条横贯整卡的表头底线） */
.milestone-body {
  padding: 16px;
}

.milestone-top {
  display: flex;
  align-items: center;
  /* 标题长的时候先挤标题，日期标签不被压缩 */
  justify-content: space-between;
  gap: 8px;
}

.milestone-title {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 目标日期标签：浅黄底黄字。底色和边框都从 $color-warning 派生
   （调透明度），不为这一处新增色值变量——颜色来源仍然只有
   variables.scss 里那几个 */
.milestone-date {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-warning;
  background: rgba($color-warning, 0.1);
  border: 1px solid rgba($color-warning, 0.25);
  border-radius: 4px;
}

.milestone-desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 进度条那一行：左边轨道占满，右边文字不压缩 */
.progress {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}

/* 轨道。用 $color-hover-bg 而不是 $color-border：它是「量」的底，
   比一根分割线显眼一点，但比主色浅得多——没完成的那一段不该
   看起来像已经完成了 */
.progress-track {
  flex: 1;
  height: 6px;
  background: $color-hover-bg;
  border-radius: 3px;
  /* 填充条走满时方角会被裁成圆角，不用自己再算一次 */
  overflow: hidden;
}

/* 填充条。宽度由模板的行内样式给，这一条只管样子 */
.progress-bar {
  height: 100%;
  background: $color-primary;
}

.progress-text {
  flex: 0 0 auto;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 催办提示：浅黄底 + 黄字 + 左侧一道橙色竖条。
   底色和字色从 $color-warning 派生（调透明度），竖条用原色——
   不为这一处新增色值变量，颜色来源仍然只有 variables.scss 里那几个。
   只留左边框、不画整圈：这条不是一张卡片，是一句附带的话，
   整圈描边会把它抬成和上面进度条同级的块。
   M2 做分级时再按严重度换色（逾期转 $color-danger） */
.milestone-notice {
  margin: 12px 0 0;
  padding: 8px 12px;
  font-size: 12px;
  line-height: 18px;
  color: $color-warning;
  background: rgba($color-warning, 0.1);
  border-left: 3px solid $color-warning;
  border-radius: 0 4px 4px 0;
}

/* ---------- 任务表格 ---------- */
/* 不用 table，改用 CSS Grid：表头行和数据行套用同一个 --cols，
   「上下对齐」只取决于那一处，不会再出现两边各算一次宽度的情况。

   --cols 定义在容器上而不是表头/行上：自定义属性会继承，
   子元素直接写 var(--cols)，列宽就只有这一个来源。
   四列全部用 fr——按剩余空间分配，行里文字长短不改变列宽 */
.task-table {
  --cols: 2.6fr 1fr 1fr 1.2fr;
  /* 竖直两块：滚动区（吃掉标题栏之外的全部高度）+ 出口行（自己那一行高）。
     填满卡片内容区是必须的：不留高度就没有余量可分，
     下面滚动区的 flex: 1 也就无从分配 */
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}

/* 出口行之外的高度上限，只在窄屏生效（见文件末尾那一档）。
   窄屏下卡片高度交给内容，十条任务能把它拉到五百多像素，
   整页滚动和表格内滚动缠在一起很难用。320px 是十条任务里大约七行半的高度：
   够看到「底下还有」，剩下的交给出口行 */
$task-table-max-height: 320px;

/* 滚动区：装表头和数据行两部分，行放不下时自己滚。

   桌面下高度是确定的——.card-body 是 flex: 1 且卡片高度由两栏布局定死，
   上面那句 height: 100% 才有参照；窄屏下卡片退回内容高度，
   由文件末尾那一档给个上限。

   用普通块容器而不是 flex 列，是为了让行高是硬的：flex 项默认可收缩，
   空间不够时会被压矮到文字高度，那几行就变形了——要的是
   「行不变形，改由这一层出现滚动条」（同 TasksMilestonesTab 的 .table-scroll）。
   表头是唯一不受这条约束的子元素，它由自己的 sticky 定位 */
.task-table-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 表头行：浅灰底、加粗、左对齐 + 底部贯穿整卡的分割线。
   左对齐是必须的：表头文字要和下方数据行同一列的左边缘贴齐，
   居中的话文字左右留白随列宽变化，对不上数据那一列。

   sticky 钉在滚动区顶部（它是 .task-table-scroll 的第一个子元素）。
   灰底必须是不透明的——行从它下面滑过，半透明的话会从字缝里透出来 */
.task-table-head {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;
  position: sticky;
  top: 0;
  z-index: 1;
  /* 表头固定占 36px，不许被行挤矮 */
  height: 36px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

.task-table-row {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;
  font-size: 13px;
  /* 整行灰色，只有「任务」列和「状态」列自带颜色（在下面两条规则里） */
  color: $color-text-secondary;
  border-bottom: 1px solid $color-border;
  /* 高度由内容决定，不参与分配：行在滚动容器里，容器高度是死的，
     分也分不出余量来。要的是「行不变形，容器出滚动条」 */
  padding: 12px 0;
}

/* 表格左右各内缩 16px，和 .card-header 里的标题左边缘对齐。
   内边距挂在首尾单元格上、不挂表格容器：挂外层会把表头灰底和行分割线
   一起内缩，而这两条要横贯整个卡片。
   表头行也要挂：表头文字左对齐后，首格少了这 16px 就会从卡片边缘起算，
   和下方数据行错开 16px */
.task-table-head,
.task-table-row {
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 最后一行不画底边线：它下面要么是卡片下边框，要么是出口行自己的上边框，
   再画一条会叠成双线 */
.task-table-row:last-child {
  border-bottom: none;
}

/* 任务列：这一行真正的内容，用主色加粗。
   长标题不许把这一列顶宽、把后面三列挤没 */
.task-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: $color-text-primary;
}

/* 出口行：超过 10 条时才有的一行，整行可点跳计划页。
   尺寸和画法与 OverviewView 的 .timeline-more 一致，两处出口行进长一个样。

   它在滚动区**外面**（见 template），所以它上面那条分隔线得自己画。
   最后一条数据行正好是 .task-table-scroll 的 :last-child，上面那条
   .task-table-row:last-child { border-bottom: none } 把它的底边线拿掉了，
   这条 border-top 就是两者之间唯一的那条线 */
.task-more {
  /* 高度由内容决定，不参与行与行之间的余量分配 */
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  /* 左右 16px 与上方数据行的首格起点对齐（表头首格的 padding-left 也是 16px）；
     上下 8px 把可点区域撑高一些 */
  padding: 12px 16px;
  font-size: 12px;
  font-weight: 600;
  width: 100%;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  /* 按钮文字默认居中，左对齐才和上方数据行同一列的起点对齐 */
  text-align: left;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* ---------- 状态标签（圆点 + 文字） ---------- */
/* 后缀直接来自后端的 status 枚举值。
   颜色只在这些规则里各写一次：文字继承 color，圆点取 currentColor，
   两者不会出现只改了一边的情况。

   五档和项目计划页（TasksMilestonesTab）那一套一致，
   后端白名单里就这五个（server/src/routes/tasks.ts 的 TASK_STATUSES） */
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.status--done {
  color: $color-success;
}

/* 进行中用主色，和上面那格「推进中」是同一个意思 */
.status--in_progress {
  color: $color-primary;
}

/* 未开始用次色，不用主色：它和另外两档不是「好 / 坏」的关系，
   只是还没轮到 */
.status--not_started {
  color: $color-text-secondary;
}

/* 受阻：唯一一个「出问题了」的状态，唯一用警示色的一个 */
.status--blocked {
  color: $color-danger;
}

/* 已取消和未开始同为灰：都不是「好 / 坏」，只是这件事不做了 / 还没轮到。
   两条分开写、不合成一个选择器——将来要给取消加个删除线之类的区分，
   改一条不会牵动另一条 */
.status--cancelled {
  color: $color-text-secondary;
}

.status-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

/* ---------- 本次审查卡片 ---------- */
/* 整张卡片（状态行 + 凝练正文 + 证据列表）都接真实报告。
   16px 内边距挂在内容层、不挂 .card-body：加载 / 失败 / 空三态复用
   .card-state，那一层自带 16px，两者叠在一起会变成 32px */
.review-body {
  padding: 16px;
}

.review-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 结论：黑字加粗。M3 不做状态分色——顶部大字只说「是什么」，
   严重程度由下面的正文和右侧风险栏承担 */
.review-verdict {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 置信度：蓝点 + 蓝字，和「证据详情」按钮同色。
   圆点取 currentColor，改字色时圆点跟着走，不会只改一边 */
.review-confidence {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: $color-primary;
}

.review-confidence-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

/* 摘要：整段文字，行距比表格里那种单行内容松（1.6，不写单位跟着字号走） */
.review-summary {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}

/* 证据列表。上面那条 1px 线把列表和摘要分开，是列表自己的上边框——
   挂在列表上而不是摘要的 margin-bottom 上：摘要将来变长变短，
   这条线都跟着列表走 */
.evidence {
  margin-top: 12px;
  border-top: 1px solid $color-border;
}

.evidence-item {
  /* 下面那条分割线要绝对定位到条目的上边缘 */
  position: relative;
  padding: 10px 0;

  /* 条目之间的分割线。用伪元素画而不是 border-top：
     border 会把每个条目顶高 1px，两条加起来和上面那条线的间距就不等了。
     绝对定位不占高度 */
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

/* 第一行：圆点 + 证据标题。min-width: 0 让下面那截文字能自己截断——
   flex 项默认的最小宽度是内容宽度，不写的话长标题会把整行顶宽 */
.evidence-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
}

/* 圆点颜色只看这条证据引用了什么：计划已完成用成功色，
   Git 提交等代码活动用中性灰。6px 与任务表格里的状态圆点同尺寸 */
.evidence-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;

  &--success {
    background: $color-success;
  }

  &--neutral {
    background: $color-text-secondary;
  }
}

/* 主文本。长标题（任务名、模型原文）单行截断，不换行——
   这张卡片是概览，换行会把两条证据撑成四五行 */
.evidence-main {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  /* 提交 hash。系统自带的等宽字体栈，不额外引入字体文件 */
  &--mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
}

/* 第二行小字：完成人 / 完成时间 / 提交内容+时间。
   左边距 12px = 圆点 6px + 间距 6px，和上一行的文字左边缘对齐 */
.evidence-subtext {
  margin: 2px 0 0 12px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 证据为空（「证据不足」）时的占位，沿用条目的上内边距 */
.evidence-empty {
  padding: 10px 0 0;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- Git 状态卡片 ---------- */
/* 四行 label / value，两端对齐。行高靠 padding 撑，行与行之间用伪元素
   画内缩的分割线。不能用 border-bottom：那样会顶到卡片左右边缘，
   而且改不了左右内缩量 */
.git-body {
  padding: 8px 16px;
}

.git-row {
  display: flex;
  align-items: center;
  /* label 长的时候先挤 label，value 不被压缩到换行 */
  justify-content: space-between;
  gap: 12px;
  position: relative;
  padding: 12px 0;
  font-size: 13px;

  /* 内缩分割线。.git-body 已有 16px 左右内边距，这里再各缩 16px，
     实际距卡片边缘 32px */
  &::after {
    content: '';
    position: absolute;
    right: 0px;
    bottom: 0;
    left: 0px;
    height: 1px;
    background: $color-border;
  }

  /* 最后一行不画，否则卡片底部多出一条悬空的线 */
  &:last-child::after {
    display: none;
  }
}

.git-label {
  color: $color-text-secondary;
}

.git-value {
  flex: 0 0 auto;
  color: $color-text-primary;
}

/* ---------- 证据详情抽屉 ---------- */
/* 宽度和高度由模板行内样式给（min(480px, 100vw) / 100%），这里只管排布：
   抽屉自己不滚，标题栏钉住，滚动交给 .evidence-panel-body。
   overflow: hidden 同时兜住圆角（popup 默认 overflow-y: auto） */
.evidence-popup {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.evidence-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  /* flex 项默认最小高度是内容高度，不写 0 的话 body 的 overflow 不生效 */
  min-height: 0;
}

.evidence-panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid $color-border;
}

.evidence-panel-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 结论：和卡片顶部那个大字同源，抽屉里当副标题 */
.evidence-panel-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.evidence-panel-close {
  flex: 0 0 auto;
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）：上下留出可点区域，
     文字本身右对齐，视觉上仍贴着右上角 */
  padding: 11px 0 11px 12px;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

.evidence-panel-body {
  flex: 1;
  min-height: 0;
  padding: 0 20px 24px;
  overflow-y: auto;
}

.panel-section {
  margin-top: 20px;
}

.panel-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-secondary;
}

/* 条数：浅灰底小药丸。和标题区分开，不当成标题的一部分 */
.panel-count {
  padding: 0 6px;
  font-size: 11px;
  font-weight: 400;
  line-height: 18px;
  color: $color-text-secondary;
  background: $color-hover-bg;
  border-radius: 9px;
}

.panel-empty {
  padding: 12px 0;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 列表。上边框和条目之间的分割线用伪元素画（同卡片里的 .evidence），
   不用 border-top：每条都带 border 会让间距不等 */
.panel-list {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid $color-border;
}

.panel-item {
  position: relative;
  padding: 12px 0;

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

.panel-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  color: $color-text-primary;
}

/* 标题可以换行：抽屉里空间足够，不像卡片那样单行截断 */
.panel-item-title {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 来源类别标签，贴在行尾 */
.panel-item-label {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 0 6px;
  font-size: 11px;
  font-weight: 400;
  line-height: 18px;
  color: $color-text-secondary;
  background: $color-hover-bg;
  border-radius: 4px;
}

/* 正文 / 元信息。左边距 12px = 圆点 6px + 间距 6px，和上一行文字左边缘对齐 */
.panel-item-content {
  margin: 4px 0 0 12px;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-regular;
}

.panel-item-meta {
  margin: 2px 0 0 12px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 风险条目前面的圆点：红色，和证据的绿 / 灰点区分开 */
.panel-risk-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: $color-danger;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃「两栏并排 + 卡片内滚动」 ---------- */
/* 默认是「固定视口 + 两栏等高 + 卡片内滚动」的仪表盘形态。窄屏下两栏
   并排会把卡片压得又窄又扁，改成上下堆叠、高度由内容撑开，
   滚动交给整个页面（.layout / .content 的配合见 MainLayout）。
   这些选择器与默认规则优先级相同，靠源码顺序在后覆盖 */
@media (max-width: $breakpoint-lg) {
  .two-columns {
    /* 放弃「可伸缩 + 等高两栏」 */
    flex: none;
    min-height: 0;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }

    /* 四张卡片去掉等分高度，改由内容撑高。
       同时撤掉 .block 的 overflow: hidden：卡片高度交给内容，不再需要裁切，
       滚动也随之不会发生在 .card-body 里（它没有确定高度，overflow-y 不生效） */
    .milestone-card,
    .task-card,
    .review-card,
    .git-card {
      flex: none;
      height: auto;
      overflow: visible;
    }
  }

  /* 表格高度交还内容，由行数撑开卡片——这正是窄屏想要的形态。
     height: 100% 在父级高度不定时本来就退回 auto，写出来是让这件事看得见 */
  .task-table {
    height: auto;
  }

  /* 但撑开得有尽头：十条任务能把卡片拉到五百多像素，
     整页滚动和表格内滚动缠在一起很难用。给滚动区一个上限，
     超过就自己滚。表头仍然 sticky 钉在滚动区顶部——它钉的是这一层，
     和这一层多高无关 */
  .task-table-scroll {
    max-height: $task-table-max-height;
  }
}
</style>
