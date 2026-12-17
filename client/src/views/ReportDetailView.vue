<template>
  <!-- 单次审查报告详情页（/report/:id，id 即快照主键，由审查历史列表页传入）。
       结论 / 证据 / 待处理 / 本次使用的数据都接
       GET /api/snapshots/:snapshotId/review（按快照打开，不要求先知道项目） -->

  <div class="report">
    <!-- ---------- 历史版本提示 ---------- -->
    <!-- 被反馈修正过的报告仍可打开（历史只追加、不覆盖），但它不再是这条
         反馈链的终点。提示放在整页最上面：用户扫一眼结论就往下翻，
         看不到这条说明会把旧的判断当成当前判断 -->
    <div v-if="historicalLink !== null" class="revision-banner">
      <p class="revision-text">⚠️ 此报告已被修正。已基于用户反馈生成了最新评估。</p>
      <button type="button" class="btn btn--ghost" @click="goToLatest">
        查看最新修正报告 #{{ historicalLink.reviewId }}
      </button>
    </div>

    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <div class="page-header-row">
        <div class="page-header-title">
          <h1 class="page-title">审查报告 #{{ reportId }}</h1>
          <p class="page-subtitle">{{ subtitle }}</p>
        </div>

        <div class="page-header-actions">
          <!-- 历史溯源：反馈重评出来的报告指回它取代的那一份。
               两份报告的地址可能不在同一条快照上，所以要同时带
               parent_snapshot_id 和 parent_review_id。
               首屏生成的报告没有 parent_review_id，整个按钮不出现——
               没有可返回的地方，留一个灰按钮只是噪音 -->
          <button
            v-if="parentLink !== null"
            type="button"
            class="btn btn--ghost"
            @click="goToParent"
          >
            返回原报告 #{{ parentLink.reviewId }}
          </button>
          <!-- 历史版本上置灰：反馈只能提在这条链的终点，后端
               POST /corrections 会以此为由回 400。按钮能点却必然失败，
               不如先把原因说清楚。
               置灰的 button 不派发鼠标事件，浏览器也就不会显示它自己的
               title，所以提示挂在外层 span 的伪元素上 -->
          <span
            v-if="historicalLink !== null"
            class="btn-tooltip"
            data-tooltip="为保证评估连续性，请前往最新报告进行反馈。"
          >
            <button type="button" class="btn btn--ghost" disabled>反馈结论</button>
          </span>
          <button v-else type="button" class="btn btn--ghost" @click="correctionVisible = true">
            反馈结论
          </button>
          <!-- 验收场景 6：AI 评估不可用 / 还没评估过时，提供正式的重评入口。
               不采新快照，只在该项目最新快照上追加一条 review；
               完成后跳到新报告，失败原因由报告页正文展示 -->
          <button
            v-if="canReevaluate"
            type="button"
            class="btn btn--ghost"
            :disabled="reevaluating"
            @click="handleReevaluate"
          >
            {{ reevaluating ? '重新评估中…' : '重新评估' }}
          </button>
          <!-- 导出当前这份报告，两个出口共用一个 review id：Markdown 直接
               下载文件，PDF 打开 /print/:id 由浏览器另存。
               还没有 review（加载中 / 接口失败 / 这条快照没评估过）时没有
               可导出的对象，整个菜单置灰——地址里的快照 id 和后端要的
               review id 不是一回事，拼错了只会下到一份别的报告 -->
          <div ref="exportMenuRef" class="export-menu">
            <button
              ref="exportTriggerRef"
              type="button"
              class="btn btn--ghost"
              :disabled="review === null"
              :aria-expanded="exportMenuOpen"
              aria-haspopup="true"
              @click="toggleExportMenu"
            >
              导出
              <span
                class="export-caret"
                :class="{ 'export-caret--open': exportMenuOpen }"
                aria-hidden="true"
              ></span>
            </button>

            <!-- 原生 popup 而不是 van-dropdown-menu：那个组件是一条自带
                 高度的菜单栏，塞进标题区会和旁边 32px 的 .btn 对不齐 -->
            <div v-if="exportMenuOpen" class="export-menu-list">
              <button type="button" class="export-menu-item" @click="chooseExportMarkdown">
                导出 Markdown
              </button>
              <button type="button" class="export-menu-item" @click="chooseExportPdf">
                导出 PDF
              </button>
            </div>
          </div>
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
              <!-- 反馈重评的标记放在状态旁边：读者要知道这份结论是在
                   用户解释之后重下的，而不是第一次的机器判断 -->
              <span v-if="review.trigger_type === 'feedback'" class="feedback-tag">
                基于用户反馈重新评估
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

            <!-- 手动重评的请求级失败（409 / 400 / 500）：页面内展示原因，
                 不只靠一闪而过的 Toast。模型输出无效的情况会写成一条
                 「评估不可用」的新报告，原因在跳过去之后的正文里 -->
            <p v-if="retryError !== ''" class="conclusion-text conclusion-text--error">
              重新评估失败：{{ retryError }}
            </p>

            <!-- 模型自己标的缺失信息。空数组不渲染；老报告没有 confidence 时整行不出现 -->
            <p v-if="missingInfoText !== null" class="conclusion-missing">
              缺少的信息：{{ missingInfoText }}
            </p>

            <!-- 建议块：模型给的一句话方向（老报告退回第一条行动项）。
                 浅黄底 + 橙色左边框，和状态色同源（variables.scss 的 $color-warning） -->
            <div v-if="adviceText" class="conclusion-tip">
              <strong>建议</strong>：{{ adviceText }}
            </div>
          </div>
        </section>

        <!-- ---------- 证据 ---------- -->
        <section class="block evidence-card">
          <header class="card-header">
            <h2 class="card-title">证据</h2>
            <div class="card-actions">
              <!-- 推断默认折叠：证据卡片先回答「AI 读了哪些原始数据」，
                   推断是 AI 的分析结论；需要看推理依据时再展开 -->
              <button
                v-if="inferenceRows.length > 0"
                type="button"
                class="card-action"
                @click="showInference = !showInference"
              >
                {{ showInference ? '隐藏推断' : `显示推断（${inferenceRows.length}）` }}
              </button>
              <!-- 打开当次采集的原始数据（Git 快照 + 计划快照）。
                   按钮不依赖 review：M2 的老快照没有 AI 报告，
                   但 Git 数据照样能追（计划那半块会说明没有记录） -->
              <button type="button" class="card-action" @click="rawSnapshotVisible = true">
                原始快照
              </button>
            </div>
          </header>

          <div class="card-body">
            <!-- 项目时区变过之后，老报告正文里的时间仍是生成时的时区文本；
                 不改写历史 AI 叙述，只把证据时间按当前项目时区换算并说明 -->
            <p v-if="historyTimeAdjusted" class="evidence-time-note">
              部分历史证据的正文时间按生成时项目时区记录（不自动改写）；证据时间已按当前项目时区（{{
                evidenceTimezone
              }}）换算。
            </p>

            <template v-if="evidenceRows.length > 0 || inferenceRows.length > 0">
              <!-- 每行三部分：来源标签 / 指向的记录 / 友好化的引用。
                   事实行永远展示：这张卡片首先回答「AI 到底读了哪些原始数据」。
                   中间列优先显示查到的真实任务名、里程碑名，查不到才退回模型
                   原文（快照和提交永远用原文，见 describeSource）。
                   最后一行是 subtext——完成人 / 更新时间 / 提交作者，由后端按
                   库里的审计列拼装，模型看不到也改不了。
                   ref 是铁律 6 的那条线索，但原生的 source_id 不直接给人看 -->
              <div v-if="evidenceRows.length > 0" class="evidence-list">
                <div v-for="row in evidenceRows" :key="row.key" class="evidence-row">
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

                    <!-- 查得到真实对象（任务 / 里程碑）时，正文和上一行的名字
                         说的是同一件事，不再重复一遍。没有名字的行（快照 / 提交 /
                         纠错）必须显示：那段文字是这一行仅有的信息 -->
                    <span v-if="row.showContent" class="evidence-content">
                      <span class="evidence-text">{{ row.content }}</span>
                    </span>

                    <!-- 时间按当前项目时区从 time_meta 动态渲染；老报告无元数据时
                         才降级使用落库 subtext，整行为空则不渲染 -->
                    <span v-if="row.timeText !== null" class="evidence-subtext">
                      {{ row.timeText }}
                    </span>
                  </span>

                  <span class="evidence-ref">{{ row.refText }}</span>
                </div>
              </div>

              <!-- 推断默认折叠。content 里已写明依据的是哪条事实，
                   这里不再额外查对象名，避免把推断排版得像一条原始记录 -->
              <div
                v-if="showInference && inferenceRows.length > 0"
                class="evidence-list evidence-list--inference"
              >
                <div v-for="row in inferenceRows" :key="row.key" class="evidence-row">
                  <span class="evidence-label evidence-label--inference">[推断]</span>

                  <span class="evidence-title">
                    <span class="evidence-content">
                      <span class="evidence-text">{{ row.content }}</span>
                    </span>
                    <span v-if="row.timeText !== null" class="evidence-subtext">
                      {{ row.timeText }}
                    </span>
                  </span>

                  <span class="evidence-ref">{{ row.refText }}</span>
                </div>
              </div>

              <p v-if="evidenceRows.length === 0 && !showInference" class="evidence-empty">
                本报告只有推断证据，点击右上角「显示推断」查看。
              </p>
            </template>

            <p v-else class="evidence-empty">{{ evidenceEmptyText }}</p>
          </div>
        </section>

        <!-- 底部说明：口径固定，不随数据变化 -->
        <NoteTip class="note-tip--loose"> 任务完成状态以人工验收记录为准。 </NoteTip>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- 待处理 ---------- -->
        <section class="block todo-card">
          <header class="card-header">
            <h2 class="card-title">待处理</h2>
          </header>

          <div class="card-body">
            <!-- 还没有可判断的结论（加载中 / 请求失败 / 没评估过 /
                 证据不足 / 评估不可用）：不能显示成「运行平稳」，
                 那是在替模型下判断 -->
            <p v-if="todoState === 'pending'" class="todo-pending">
              {{ todoPendingText }}
            </p>

            <!-- 有结论、但风险和行动项都为空：整块给一个平稳态 -->
            <div v-else-if="todoState === 'calm'" class="todo-calm">
              <svg class="todo-calm-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.6" />
                <path
                  d="M7.5 12.2 10.6 15.3 16.6 9"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <p class="todo-calm-text">项目运行平稳，暂无需要处理的风险与后续操作</p>
            </div>

            <template v-else>
              <!-- 上半：风险。没有风险时，只有能下判断的结论才说「无显著风险」 -->
              <div v-if="riskRows.length > 0" class="todo-risks">
                <div v-for="(risk, index) in riskRows" :key="index" class="todo-item">
                  <!-- 头部：风险名 + 该对象在计划里的截止日期。
                       日期是本地查出来的真实 due_date，查不到就整块不显示——
                       宁可少一个标签，也不拿模型的话当日期 -->
                  <div class="todo-head">
                    <span class="todo-title">{{ risk.description }}</span>
                    <span class="todo-head-meta">
                      <!-- 严重度徽标：颜色和文案同时表达（可访问性要求）；
                           老报告没有这个字段时整块不出现 -->
                      <span
                        v-if="risk.severity !== null"
                        class="risk-severity"
                        :class="`risk-severity--${risk.severity.level}`"
                      >
                        {{ risk.severity.text }}风险
                      </span>
                      <span
                        v-if="risk.dueDate !== null"
                        class="todo-due"
                        :class="`todo-due--${risk.dueTone}`"
                      >
                        {{ risk.dueDate }}
                      </span>
                    </span>
                  </div>
                  <p v-if="risk.trigger !== ''" class="todo-desc">{{ risk.trigger }}</p>
                  <!-- 「可能影响」独立一行，放在触发依据下方；老报告缺字段时整行不渲染 -->
                  <p v-if="risk.impact !== ''" class="todo-impact">影响：{{ risk.impact }}</p>
                </div>
              </div>
              <p v-else-if="canJudgeRisks" class="todo-calm-line">系统运行平稳，无显著风险</p>

              <!-- 下半：行动项。没有就整块不出现，不留空标题 -->
              <div v-if="actionRows.length > 0" class="todo-actions">
                <div class="todo-divider"></div>
                <h3 class="todo-subtitle">建议操作</h3>
                <ul>
                  <li v-for="(item, index) in actionRows" :key="index">
                    <span class="todo-action-dot"></span>
                    <div class="todo-action-body">
                      <p class="todo-action-title">{{ item.action }}</p>
                      <p v-if="item.meta !== null" class="todo-action-meta">
                        {{ item.meta }}
                      </p>
                    </div>
                  </li>
                </ul>
              </div>
            </template>
          </div>
        </section>

        <!-- ---------- 本次使用的数据 ---------- -->
        <section class="block sources-card">
          <header class="card-header">
            <h2 class="card-title">本次使用的数据</h2>
            <!-- 打开项目级的 AI 数据范围配置。卡片本身展示的是**这份报告**
                 当时实际发出去的数据，保存配置不会改它——新配置影响下一次审查 -->
            <button type="button" class="card-action" @click="openDataScope">数据设置</button>
          </header>

          <div class="card-body">
            <div class="source-list">
              <div v-for="source in sourceRows" :key="source.label" class="source-row">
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
      :project-id="projectId"
      :review-id="review?.id"
      @cancel="correctionVisible = false"
      @submitted="handleCorrectionSubmitted"
    />

    <!-- ---------- 原始快照弹窗 ---------- -->
    <!-- 计划快照来自 review（报告落库时存的），Git 数据由弹窗按快照 id 现拉。
         v-if 挂载：每次打开重新请求，不缓存上一次的快照 -->
    <RawSnapshotDialog
      v-if="rawSnapshotVisible && snapshotId !== null"
      :snapshot-id="snapshotId"
      :plan-snapshot="review?.plan_snapshot ?? null"
      :plan-loading="loading"
      @close="rawSnapshotVisible = false"
    />

    <!-- ---------- AI 数据范围弹窗 ---------- -->
    <!-- 和设置页共用同一份字段与读写逻辑（components/data-scope）。
         保存只影响下一次审查；这份报告的「本次使用的数据」是当时的记录，
         不能跟着配置变（可追溯性） -->
    <AiDataScopeModal
      v-model:show="dataScopeOpen"
      :project-id="projectId"
      @saved="handleDataScopeSaved"
    />

    <!-- ---------- 提交成功提示 ---------- -->
    <Transition name="toast">
      <div v-if="toastVisible" class="toast" role="status" aria-live="polite">
        {{ toastText }}
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import NoteTip from '@/components/common/NoteTip.vue'
import CorrectionDialog from '@/components/report/CorrectionDialog.vue'
import RawSnapshotDialog from '@/components/report/RawSnapshotDialog.vue'
import AiDataScopeModal from '@/components/data-scope/AiDataScopeModal.vue'
import { API_ORIGIN } from '@/api/config'
import type { CorrectionResult } from '@/api/corrections'
import {
  getReviewBySnapshot,
  reevaluateProject,
  type Review,
  type ReviewEvidence,
} from '@/api/reviews'
import { getTasks, type Task } from '@/api/tasks'
import { getMilestones, type Milestone } from '@/api/milestones'
import { useProjectStore } from '@/stores/project'
import { formatDateTimeIn, parseUtc } from '@/utils/datetime'
import { renderEvidenceTime, resolveEvidenceTimezone } from '@/utils/evidenceTime'

/* ---------- 当前项目 ---------- */
/* 报告页地址里只有快照 id（/report/:id），不带项目 id。当前项目有两个来源：
   report.project_id（后端按快照反查的，权威）和 store 里的选中项（只是
   「用户上次停在哪」）。直接粘链接或刷新后两者可能不是同一个项目——
   报告回来之前先用 store 的值（纠错、证据索引都要项目 id 才发得出请求），
   回来之后以报告为准并同步回 store，见 loadReview 里的纠偏 */
const projectStore = useProjectStore()

const route = useRoute()
const router = useRouter()

/* ---------- AI 结论 ---------- */
/* 三态互斥：加载中 / 出错 / 有结果。结果还要再分两种——null 表示这条快照
   还没评估过（M2 的老快照都是这样），和「评估过但结论不可用」是两回事 */
const review = ref<Review | null>(null)
const loading = ref(true)
const error = ref('')

/* 当前读的是哪个项目：报告回来之后以 report.project_id 为准，
   回来之前临时用 store 里的选中项。store 的同步在 loadReview 里做 */
const projectId = computed(() => review.value?.project_id ?? projectStore.currentProjectId)

/* 地址里的 id 就是快照主键（/report/:id）。「原始快照」弹窗按它取数，
   不依赖 review：M2 的老快照没有 AI 报告，但那条采集记录还在 */
const snapshotId = computed<number | null>(() => {
  const id = Number(route.params.id)
  return Number.isInteger(id) && id > 0 ? id : null
})

/* 标题里的编号是 reviews.id，不是地址里的快照 id（/report/28 的 28 是快照主键）。
   同一条快照可能被评估多次（重试、反馈重评），快照 id 标不出一份报告。
   还没有 review（加载中 / 接口失败 / 这条快照没评估过）时没有报告编号可显示，
   退回占位符——把快照 id 拼上去就又回到了原来的错误。
   number → 字符串：和原来一样交给模板拼「#」，不在 computed 里写格式 */
const reportId = computed(() => {
  const id = review.value?.id
  return id === undefined ? '—' : String(id)
})

/* ?review= 指定打开哪一条评估，解析成三种结果：
   undefined = 没带（展示这份快照最新的一条）、number = 指定版本、
   null = 带了但不是正整数（当错误，不静默退回最新一条） */
function parseReviewQuery(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return null

  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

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

  /* 带非法 review 参数时同样不发请求：「查看上一版」跳过来却打不开，
     退回最新一条会让用户以为看到的旧报告，实际读的是新的那份 */
  const reviewId = parseReviewQuery(route.query.review)
  if (reviewId === null) {
    review.value = null
    error.value = '报告版本无效'
    loading.value = false
    return
  }

  loading.value = true
  error.value = ''
  try {
    /* null 是合法返回（还没评估过），不抛错；
       快照不存在、指定版本不存在、后端 500 才会 reject。
       按快照打开、不传项目：直接粘链接时手上的当前项目可能不是
       这份报告所属的那个 */
    const data = await getReviewBySnapshot(snapshotId, reviewId)
    review.value = data

    /* 静默纠偏：报告所属项目和侧栏当前项目不一致时，把全局状态切到报告
       这边。不弹提示、不改地址——用户看的还是同一份报告，变的只是侧栏
       高亮，以及接下来点「项目计划」等菜单时落到哪个项目。
       侧栏列表可能还没加载完，但这里的 id 来自报告本身，不依赖列表 */
    if (data !== null) projectStore.setCurrentProject(data.project_id)
  } catch (err) {
    review.value = null
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

/* 监听路由参数，不只在 onMounted 里取一次：/report/1 → /report/2 复用的是
   同一个组件，onMounted 不会再跑，页面会一直显示上一份结论。
   query.review 也要监听：反馈重评后跳转的是同一条快照的不同版本，
   params.id 没变，只看 params 的话页面会停在旧结论上。
   不监听 projectId：报告页以地址里的快照为准，项目由报告自己带回来并写回
   store；把 store 放进依赖，纠偏改 store 会反过来再拉一次同一份报告。
   immediate 同时顶替了 onMounted 的首屏加载 */
watch(
  () => [route.params.id, route.query.review] as const,
  () => {
    void loadReview()
  },
  { immediate: true },
)

/* ---------- 历史溯源 ---------- */
/* 父报告的地址。两个字段缺一不可：只有 review id 拼不出 URL
   （它可能挂在另一条快照上），只有 snapshot id 又打不开指定版本 */
const parentLink = computed<{ reviewId: number; snapshotId: number } | null>(() => {
  const current = review.value
  if (current === null) return null

  const reviewId = current.parent_review_id ?? null
  const snapshotId = current.parent_snapshot_id ?? null
  if (reviewId === null || snapshotId === null) return null

  return { reviewId, snapshotId }
})

function goToParent(): void {
  const link = parentLink.value
  if (link === null) return

  void router.push({
    name: 'report-detail',
    params: { id: String(link.snapshotId) },
    query: { review: String(link.reviewId) },
  })
}

/* ---------- 版本树：这份报告是不是最新版 ---------- */
/* 后端顺着 parent_review_id 一路走到链的终点，把终点发成
   latest_leaf_review_id。等于自己的 id 就是最新版；不等说明后面
   还有由它派生出来的修正报告。

   注意不等于「有没有子报告」：反馈可以连着提，A → B → C 时打开 A，
   直接子报告是 B，但最新版是 C。跳转要一步到 C，不能在中间停一站 */
const historicalLink = computed<{ reviewId: number; snapshotId: number } | null>(() => {
  const current = review.value
  if (current === null) return null
  if (current.latest_leaf_review_id === current.id) return null

  return {
    reviewId: current.latest_leaf_review_id,
    snapshotId: current.latest_leaf_snapshot_id,
  }
})

function goToLatest(): void {
  const link = historicalLink.value
  if (link === null) return

  void router.push({
    name: 'report-detail',
    params: { id: String(link.snapshotId) },
    query: { review: String(link.reviewId) },
  })
}

/* ---------- 导出报告（FR-11） ---------- */
/* 两个出口：Markdown 走后端导出接口直接下载文件；PDF 打开打印页
   /print/:id，由浏览器「打印 → 另存为 PDF」生成。
   两个路径里的 id 都是 review.id（报告主键），不是路由里的快照 id。

   下拉用原生实现而不是 van-dropdown-menu：那个组件是一条自带高度的
   菜单栏，和标题区旁边 32px 的 .btn 不是一套视觉，覆盖变量比手写还长 */

const exportMenuOpen = ref(false)
const exportMenuRef = ref<HTMLElement | null>(null)
const exportTriggerRef = ref<HTMLButtonElement | null>(null)

/* 点空白处收起。挂在 pointerdown 而不是 click：click 会等到鼠标松开，
   期间就点中了菜单下面的元素。菜单和按钮都在 exportMenuRef 里，
   点它们不算「外面」——否则点触发按钮会先被这里关掉，再被 click 打开 */
function handleOutsidePointerDown(event: PointerEvent): void {
  const root = exportMenuRef.value
  if (root !== null && event.target instanceof Node && root.contains(event.target)) {
    return
  }
  exportMenuOpen.value = false
}

/* Esc 收起，并把焦点还给触发按钮，键盘用户不会停在已经消失的菜单里 */
function handleMenuKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  exportMenuOpen.value = false
  exportTriggerRef.value?.focus()
}

function toggleExportMenu(): void {
  if (review.value === null) return
  exportMenuOpen.value = !exportMenuOpen.value
}

/* 监听只在菜单打开期间挂：常驻的话页面其它地方的点击都要走一遍判断 */
watch(exportMenuOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', handleOutsidePointerDown)
    document.addEventListener('keydown', handleMenuKeydown)
  } else {
    document.removeEventListener('pointerdown', handleOutsidePointerDown)
    document.removeEventListener('keydown', handleMenuKeydown)
  }
})

/* 组件卸载（跳去别的页面）时菜单可能还开着，监听得跟着撤掉 */
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleOutsidePointerDown)
  document.removeEventListener('keydown', handleMenuKeydown)
})

/* 后端 GET /api/reviews/:id/export 直接回 .md，并带了
   Content-Disposition: attachment——浏览器收到就会下载，不渲染页面。
   前端只负责把请求发出去，不在这一层拼 Markdown：报告的排版、时区换算、
   NULL 字段的兜底都在 server/src/utils/exporter.ts 里，导出件和页面
   看的是同一份数据，不该有两套排版逻辑。

   要点：
   - 路径里的 id 是 review.id（报告主键），不是路由里的快照 id。同一条
     快照可能有多次评估，用快照 id 拼会下到别的报告或 404
   - 动态 <a> + click，不用 window.open：新窗口会被弹窗拦截，
     移动端还可能跳出浏览器
   - download 属性只兜底文件名——跨源请求浏览器会忽略它，
     真正的文件名来自后端的 Content-Disposition */
function handleExport(): void {
  const reviewId = review.value?.id

  /* 按钮在 review 为 null 时已经置灰，这里再挡一次：状态可能在点击的
     瞬间切换（比如加载失败），不能拼出一个 /api/reviews/undefined/export */
  if (reviewId === undefined) {
    showToast('本次审查还没有可导出的报告')
    return
  }

  const link = document.createElement('a')
  link.href = `${API_ORIGIN}/api/reviews/${reviewId}/export`
  link.setAttribute('download', `review-${reviewId}.md`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

/* 选完就收起菜单。两个入口都先关菜单再干活：下载和开新窗口都是异步的，
   菜单留在原地会像没点中 */
function chooseExportMarkdown(): void {
  exportMenuOpen.value = false
  handleExport()
}

/* 打印页（/print/:id）不套 MainLayout，打开就是干净的正文。
   这里不用 <a target="_blank">：那会绕开弹窗拦截的判断，也不便以后
   换成新窗口尺寸。地址用 router.resolve 拼——直接写 '/print/…' 在
   部署到子路径（BASE_URL 不是 /）时会指到站外去 */
function chooseExportPdf(): void {
  exportMenuOpen.value = false

  const reviewId = review.value?.id
  if (reviewId === undefined) {
    showToast('本次审查还没有可导出的报告')
    return
  }

  const { href } = router.resolve({
    name: 'print',
    params: { id: String(reviewId) },
  })
  /* noopener：新窗口拿不到 window.opener，打印页就不必信任来路 */
  window.open(href, '_blank', 'noopener')
}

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

/* 建议块只显示模型给的一句话方向（summary_advice）。
   空值（之前的老报告没有这一列）就整块不显示：拿第一条行动项顶上，
   会让同一句话在下面的「建议操作」里再出现一次 */
const adviceText = computed<string | null>(() => {
  const text = review.value?.summary_advice?.trim()
  return text ? text : null
})

/* 模型自己标注的缺失信息。空数组 / 老报告没有 confidence 时整行不渲染；
   非数组的脏数据同样当没有，不因为一条坏字段让结论卡片白屏 */
const missingInfoText = computed<string | null>(() => {
  const info: unknown = review.value?.confidence?.missing_info
  if (!Array.isArray(info)) return null

  const items = info.filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  )
  return items.length === 0 ? null : items.join('、')
})

/* ---------- 重新评估（验收场景 6） ---------- */
/* 正式重评入口：不采新快照，后端只在该项目最新快照上追加一条 review。
   候选条件严格按需求：还没评估过（review 为 null）或评估不可用。
   加载失败 / 路由参数非法时不给按钮——那不是 AI 的问题，重试也没有意义 */
const reevaluating = ref(false)
const retryError = ref('')

const canReevaluate = computed<boolean>(() => {
  if (loading.value || reevaluating.value || error.value !== '') return false
  const current = review.value
  return current === null || current.ai_status === '评估不可用'
})

async function handleReevaluate(): Promise<void> {
  if (reevaluating.value) return

  reevaluating.value = true
  retryError.value = ''

  try {
    const result = await reevaluateProject(projectId.value)

    /* 跳到刚生成的报告：重评挂在「项目最新快照」上，不一定就是当前地址
       里那条快照。成功后不管结论好坏都带过去——评估不可用时新报告正文
       会显示 error_message，失败原因留在页面里而不是一闪而过的提示 */
    await router.push({
      name: 'report-detail',
      params: { id: String(result.snapshot_id) },
      query: { review: String(result.review_id) },
    })
  } catch (err) {
    /* 409（定时审查 / 另一次重评在跑）、400（项目还没有快照）、500：
       页面内展示原因，保留当前报告 */
    retryError.value = err instanceof Error ? err.message : String(err)
  } finally {
    reevaluating.value = false
  }
}

/* ---------- 待处理 ---------- */
/* 上半是模型给的风险，下半是具体行动项，都来自同一条 review。
   三态互斥：没有可判断的结论（加载中 / 失败 / 未评估 / 证据不足）→ 一句说明；
   有结论但两块都空 → 平稳态；否则按有内容的块渲染。

   数据可能来自老版本（字段缺失、不是数组），一律先判数组再遍历，
   一处脏数据不该让整个右栏白屏 */

type TodoState = 'pending' | 'calm' | 'content'

/* 风险行：上方是风险名 + 严重度 + 截止日期，下方依次是触发依据和可能影响。
   严重度 2026-12-14 恢复展示：需求 4.3 要求风险写清严重度与可能影响，
   只靠日期和一句话读不出「不处理会怎样」 */
interface RiskRow {
  description: string
  trigger: string
  /* high / medium / low；老报告或未知取值时为 null，模板不显示徽标 */
  severity: { level: 'high' | 'medium' | 'low'; text: string } | null
  /* 不处理的后果，2026-12-14 恢复；老报告没有该字段时为空串 */
  impact: string
  /* 风险对象在计划里的截止日期，'YYYY-MM-DD'。查不到（老报告没有
     target_id、对象已删、任务列表没拉下来）时为 null，模板不显示标签 */
  dueDate: string | null
  /* 中性灰是常态，已逾期走浅黄；只是日期的视觉分层，不是替模型下判断 */
  dueTone: 'neutral' | 'warning'
}

const RISK_SEVERITY_TEXT: Record<string, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

function riskSeverityOf(value: unknown): RiskRow['severity'] {
  const level = readString(value)
  const text = RISK_SEVERITY_TEXT[level]
  if (text === undefined) return null
  return { level: level as 'high' | 'medium' | 'low', text }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/* 读字符串字段：不是字符串就当没有，交给调用方决定隐藏还是降级 */
function readString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/* 脏数据（null、对象、字符串）一律当空数组，遍历时不用再判 */
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

/* target_id → 本地任务 / 里程碑的 due_date。前缀或编号任一处不对都算查不到，
   不抛错：日期标签是辅助信息，一条映射失败不该让右栏白屏 */
function riskDueDate(targetId: string): string | null {
  const sep = targetId.indexOf(':')
  if (sep === -1) return null

  const prefix = targetId.slice(0, sep)
  const id = Number(targetId.slice(sep + 1))
  if (!Number.isInteger(id) || id <= 0) return null

  let due: string | null | undefined
  if (prefix === 'task') due = taskById.value.get(id)?.due_date
  else if (prefix === 'milestone') due = milestoneById.value.get(id)?.due_date
  else return null

  return typeof due === 'string' && due !== '' ? due : null
}

/* 浏览器本地日期的 YYYY-MM-DD。due_date 是不带时区的日期，单机使用时
   浏览器时区就是项目时区，比到天足够判断是否逾期 */
function todayYmd(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const riskRows = computed<RiskRow[]>(() => {
  const list = asArray(review.value?.risks)
  const today = todayYmd()

  /* description 是这一行的主句，没有它整条风险没法读，直接跳过。
     日期和 trigger 缺了只是少一块内容，照常显示主句 */
  return list.flatMap((raw): RiskRow[] => {
    if (!isRecord(raw)) return []

    const description = readString(raw.description)
    if (description === '') return []

    const dueDate = riskDueDate(readString(raw.target_id))
    return [
      {
        description,
        trigger: readString(raw.trigger),
        severity: riskSeverityOf(raw.severity),
        impact: readString(raw.impact),
        dueDate,
        dueTone: dueDate !== null && dueDate < today ? 'warning' : 'neutral',
      },
    ]
  })
})

interface ActionRow {
  action: string
  /* 第二行小字。具体任务类显示「负责人：X · 已逾期」，
     宏观流程类显示 detail；三类字段都没有时兜底显示目标 */
  meta: string | null
}

/* 行动项直接遍历整个数组，不做「只取第一条」的截断。
   v3.0 之前的老数据把建议存在 next_actions 列里，后端 parseActionItems
   已经回退到 action_items，响应体不再返回 next_actions，前端只读当前字段 */
const actionRows = computed<ActionRow[]>(() => {
  const current = review.value
  if (current === null) return []

  const list = asArray(current.action_items)

  return list.flatMap((raw): ActionRow[] => {
    if (!isRecord(raw)) return []

    const action = readString(raw.action)
    if (action === '') return []

    /* 老报告只有 target，三个新字段读出来都是空串，会自动落到兜底那一条 */
    const parts = [
      readString(raw.assignee) === '' ? '' : `负责人：${readString(raw.assignee)}`,
      readString(raw.time_hint),
      readString(raw.detail),
    ].filter((part) => part !== '')

    const target = readString(raw.target)
    const meta = parts.length > 0 ? parts.join(' · ') : target === '' ? null : `目标：${target}`

    return [{ action, meta }]
  })
})

/* 证据不足 / 评估不可用时模型并没有下判断，这时说起「无显著风险」是替它下结论。
   这两种状态只在真有风险或行动项时才渲染内容，否则显示一句说明 */
const canJudgeRisks = computed<boolean>(() => {
  const status = review.value?.ai_status
  return review.value !== null && status !== '证据不足' && status !== '评估不可用'
})

const todoState = computed<TodoState>(() => {
  if (loading.value || error.value !== '' || review.value === null) return 'pending'

  if (riskRows.value.length > 0 || actionRows.value.length > 0) return 'content'

  return canJudgeRisks.value ? 'calm' : 'pending'
})

/* pending 态的一句话。加载中和加载失败分开说，不共用「暂无数据」 */
const todoPendingText = computed(() => {
  if (loading.value) return '正在加载待处理事项'
  if (error.value !== '') return '待处理事项加载失败'

  const current = review.value
  if (current === null) return '本次审查还没有 AI 结论，暂无待处理事项'
  if (current.ai_status === '评估不可用') return '本次评估不可用，无法给出风险与行动项'
  return '本次证据不足，无法判断需要处理的事项'
})

/* ---------- 标题区副标题 ---------- */
const TRIGGER_TEXT: Record<string, string> = {
  manual: '手动审查',
  scheduled: '定时审查',
  feedback: '反馈重评',
}

/* 报告页统一使用**当前项目时区**：从 projectStore 里当前项目记录取，
   不用接口返回的 review.project_timezone（那是加载那一刻的快照）。
   设置页保存时区后会同步 store，顶栏、页头、证据时间一起响应式更新 */
const evidenceTimezone = computed(() => {
  const project =
    projectStore.projects.find((item) => item.id === projectId.value) ??
    projectStore.currentProject
  return resolveEvidenceTimezone(project?.timezone)
})

/* 副标题是这份报告的三段身份：哪个项目、审查怎么触发的、什么时候生成的。
   主标题的编号是 review.id（报告），不是地址里的快照 id；快照编号不再
   出现在副标题上——要看它是哪次采集，证据卡片的「原始快照」是入口。
   认不出的触发方式原样显示，不兜成「定时」——手动审查被标成定时，
   会和用户刚在 Git 审查页点过的事对不上 */
const subtitle = computed(() => {
  if (loading.value) return '正在加载 AI 结论'
  if (error.value !== '') return 'AI 结论暂时不可用'

  const current = review.value
  if (current === null) return '还没有 AI 评估'

  const trigger = TRIGGER_TEXT[current.trigger_type] ?? current.trigger_type
  /* 生成时间按报告所属项目的当前时区展示（铁律 9）；时区缺失时
     resolveEvidenceTimezone 退回默认项目时区，不退回浏览器本地时区 */
  return `${current.project_name} · ${trigger} · ${formatUtc(current.created_at, evidenceTimezone.value)}`
})

/* reviews.created_at 是 UTC（SQLite 的 datetime('now') 输出带空格、不带时区），
   parseUtc 补成 T + Z 得到明确的 UTC 时刻，再交给 formatDateTimeIn
   按项目时区排版 */
function formatUtc(createdAt: string, timeZone: string | undefined): string {
  const date = parseUtc(createdAt)
  return date === null ? '—' : formatDateTimeIn(date, timeZone)
}

/* ---------- 反馈结论 ---------- */
const correctionVisible = ref(false)
/* 原始快照弹窗。「证据」卡片的按钮打开它，每次挂载都是新的一份 */
const rawSnapshotVisible = ref(false)

/* AI 数据范围弹窗。「本次使用的数据」卡片右上角的「数据设置」打开它。
   保存成功后只做提示：这张卡片展示的是这份报告落库时记下的 data_scope，
   是当时真正发出去的内容，不能跟着新配置改（可追溯性）。
   新配置从下一次审查开始生效——不过 Agent 目前还没按开关裁剪 pack，
   弹窗里已如实标注 */
const dataScopeOpen = ref(false)

/* 打开前确认项目身份：报告回来之前 projectId 只能靠 store 兜底，
   直接粘链接时可能不是报告所属的项目。数据范围是按项目存的，
   宁可不打开，也不能把 B 项目的配置写进 A 项目 */
function openDataScope(): void {
  if (review.value === null) {
    showToast(loading.value ? '报告还在加载，请稍后再设置' : '这份报告没有关联项目信息，无法设置')
    return
  }
  dataScopeOpen.value = true
}

function handleDataScopeSaved(): void {
  showToast('数据范围已保存，下次审查生效')
}
const toastVisible = ref(false)
const toastText = ref('')

/* 提示自己两秒半后收掉。存着定时器 id：连着提交两次时，
   第一次的定时器会把第二次刚弹出来的提示提前关掉 */
let toastTimer: ReturnType<typeof setTimeout> | undefined
/* 提交成功后先让提示站一会儿再跳转，否则页面一切换，用户根本没看见
   「已重新评估」。两个定时器分开存：收提示和跳转是两件事 */
let navigateTimer: ReturnType<typeof setTimeout> | undefined

function showToast(text: string): void {
  toastText.value = text
  toastVisible.value = true

  if (toastTimer !== undefined) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastVisible.value = false
    toastTimer = undefined
  }, 2500)
}

/* 反馈提交成功：后端已经在同一份证据上重跑了一次评估，
   并落了一条带 parent_review_id 的新报告。这里负责把用户带过去 */
function handleCorrectionSubmitted(result: CorrectionResult): void {
  /* 先关弹窗再提示：弹窗遮罩 z-index 1000 盖在整页上，
     提示层虽然更高，但关掉之后的下一次交互更干净 */
  correctionVisible.value = false

  /* 纠错存下了但没有可跳的报告（项目还没有快照 / 评估落库出错）：
     如实说「已提交、未重评」，不能提示成功然后把用户留在原地干等 */
  if (result.new_review_id === null || result.new_snapshot_id === null) {
    showToast('反馈已提交，本次未能重新评估')
    return
  }

  showToast('已根据反馈重新评估，正在跳转至最新报告')

  if (navigateTimer !== undefined) clearTimeout(navigateTimer)
  navigateTimer = setTimeout(() => {
    navigateTimer = undefined
    void router.push({
      name: 'report-detail',
      /* 同一快照上的另一条评估：地址里的 id 不变，靠 ?review= 指定版本。
         不带这个参数的话，后端取最新一条——正好也就是刚生成的那份，
         但显式写上，跳转目标才和提示里的「最新报告」是同一个东西 */
      params: { id: String(result.new_snapshot_id) },
      query: { review: String(result.new_review_id) },
    })
  }, 700)
}

/* 离开页面时收掉定时器：否则组件卸载后回调仍然会跑，
   对一个已经不在的 ref 赋值（不报错，但没必要留着） */
onBeforeUnmount(() => {
  if (toastTimer !== undefined) clearTimeout(toastTimer)
  if (navigateTimer !== undefined) clearTimeout(navigateTimer)
})

/* ---------- 证据 ---------- */
/* 证据接真实数据：review.evidence 的每一项就是一行。
   source_id 的合法前缀只有 task / milestone / snapshot / correction / commit
   （server/src/agent/schema.ts 的 SOURCE_ID_PATTERN），这里把前缀翻成人话，
   认不出的原样显示，不硬塞进某个分类。

   中间那一列优先显示本地查到的真实对象名，查不到才退回模型的 content：
   模型写的是「一段话」，证据行要的是「指的是哪条记录」，一句话里夹着
   推测和修饰，读起来比任务标题累。快照和提交例外——两次快照之间变没变
   只有模型知道；提交内容后端已经翻译成中文短句（Prompt v1.5），
   本地快照里的英文 message 反而更差，两者都直接用 content。
   最后一行是后端拼的 subtext：完成人、完成入口、更新时间、提交作者。
   谁在什么时候动的记录是库里的审计数据，模型不产出，所以副文本只读取、
   不依赖模型措辞。 */

interface EvidenceStatus {
  text: string
  /* 对应 .evidence-status--<tone> 的类名后缀，和结论卡片同一套语义 */
  tone: 'success' | 'primary' | 'danger' | 'neutral'
}

interface EvidenceRow {
  /* 分组键就是 source_id：同一条记录最多一条（后端按 source_id + type 合并过） */
  key: string
  label: string
  /* 查到真实对象时为名字（任务带 #编号），查不到为 null，模板只显示 content */
  name: string | null
  status: EvidenceStatus | null
  /* 这一行的正文：模型给出的事实 */
  content: string
  /* 要不要渲染 content：有真实对象名时为 false
     （名字已经说清了指向哪条记录，正文是重复的辅助说明） */
  showContent: boolean
  /* 动态渲染后的证据时间文本。优先来自 time_meta + 当前项目时区；
     老报告没有 time_meta 时才降级使用落库 subtext */
  timeText: string | null
  /* 动态换算后的副文本和落库旧文本是否不同：不同说明历史证据是按生成时
     时区写死的，需要在卡片顶部说明 */
  timeAdjusted: boolean
  refText: string
}

/* ---------- 引用对象的本地索引 ---------- */
/* 报告页手上只有 review 一条数据，source_id 里的编号要落到名字上，
   得先把任务、里程碑拉下来。两个请求互不依赖，allSettled 并行发：
   单个失败只让那一类证据退回模型原文，不拖垮整页——证据是辅助信息，
   它没查到不该比结论本身先报错。
   提交不查本地：后端已把 commit 标题翻译成中文短句，直接用模型原文 */
const taskById = ref(new Map<number, Task>())
const milestoneById = ref(new Map<number, Milestone>())

/* 证据索引跟着项目走：换项目后旧的任务 / 里程碑名字不能拿来解释新报告。
   直接粘链接时先按 store 里的项目拉一次，报告回来、projectId 被纠正后
   会再拉一次——两轮请求可能乱序返回，用序号只让最后一轮写结果。
   immediate 顶替原来的 onMounted */
let evidenceRequestId = 0

watch(projectId, () => void loadEvidenceSources(), { immediate: true })

async function loadEvidenceSources(): Promise<void> {
  const requestId = ++evidenceRequestId

  /* 先清空：旧项目的任务名不能拿来解释新报告的证据行。
     拉取失败时保持空表，证据退回显示模型原文 */
  taskById.value = new Map()
  milestoneById.value = new Map()

  const [tasks, milestones] = await Promise.allSettled([
    getTasks(projectId.value),
    getMilestones(projectId.value),
  ])

  /* 先发的那轮可能后到：晚到的结果不能覆盖新项目的索引 */
  if (requestId !== evidenceRequestId) return

  if (tasks.status === 'fulfilled') {
    taskById.value = new Map(tasks.value.map((task) => [task.id, task]))
  }

  if (milestones.status === 'fulfilled') {
    milestoneById.value = new Map(milestones.value.map((milestone) => [milestone.id, milestone]))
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

/* 把 source_id 解析成本地能显示的名字和状态。
   返回 null 表示「查不到」——快照和提交都走这条，模板据此退回 content */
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
      /* 提交内容后端已翻译成中文短句（Prompt v1.5），直接用模型原文；
         本地快照里存的是英文 Conventional Commits 原始信息，显示出来
         反而比 content 差。这里返回 null，模板退回 item.content */
      return null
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

/* 拼一组同源同类型的 content。后端 trim 的是同一 source_id 的重复条目，
   但 v1.x 落库的老报告没走过 mergeDuplicateEvidence，可能带两条一模一样的
   content；拼之前去重，边界标点也去掉，和 validate.ts 的 joinContents 同口径 */
const TRAILING_PUNCTUATION = /[\s。，、；：！？,.;:!?]+$/

function joinTexts(texts: string[]): string {
  const pieces = texts
    .map((text) => text.replace(TRAILING_PUNCTUATION, ''))
    .filter((piece) => piece !== '')

  return [...new Set(pieces)].join('。')
}

/* 把一组同 type 的证据按 source_id 合并成卡片行。
   后端已把「同 source_id + 同 type」合并成一条，这里仍按 source_id 收一层：
   v1.x 落库的老报告没走过 mergeDuplicateEvidence，可能带两条重复条目，
   合并在一行里读，比出现两张一模一样的卡片好。

   时间文本跟着 source_id 走，同一分组里的条目取第一条非空值即可——
   它来自原始记录的 time_meta，与模型写了哪几条 content 无关。

   渲染统一调用 renderEvidenceTime(item, 当前项目时区, 报告生成时刻)：
   有结构化 UTC 元数据时按当前项目时区动态拼装，没有时才降级用老报告
   落库的 subtext。动态结果和旧文本不同（常见于项目时区改过）时标记
   timeAdjusted，卡片顶部会说明历史正文时间没有被改写 */
function groupEvidence(items: ReviewEvidence[], commitNo: Map<string, number>): EvidenceRow[] {
  const timezone = evidenceTimezone.value
  const reference = review.value?.created_at ?? ''
  const bySource = new Map<
    string,
    { contents: string[]; timeText: string | null; timeAdjusted: boolean }
  >()
  for (const item of items) {
    const entry = bySource.get(item.source_id) ?? {
      contents: [],
      timeText: null,
      timeAdjusted: false,
    }
    entry.contents.push(item.content)

    const dynamic = renderEvidenceTime(item, timezone, reference)
    const storedRaw = typeof item.subtext === 'string' ? item.subtext : null
    const stored = storedRaw !== null && storedRaw !== '' ? storedRaw : null

    if (entry.timeText === null && dynamic !== null && dynamic !== '') {
      entry.timeText = dynamic
    }
    if (dynamic !== null && stored !== null && dynamic !== stored) {
      entry.timeAdjusted = true
    }
    bySource.set(item.source_id, entry)
  }

  return [...bySource].map(([sourceId, entry]) => {
    const sep = sourceId.indexOf(':')
    const prefix = sep === -1 ? '' : sourceId.slice(0, sep)
    const value = sep === -1 ? sourceId : sourceId.slice(sep + 1)
    const described = describeSource(prefix, value)

    return {
      key: sourceId,
      label: EVIDENCE_LABEL[prefix] ?? '其他记录',
      name: described?.name ?? null,
      status: described?.status ?? null,
      content: joinTexts(entry.contents),
      /* 没有名字可显示时必须留正文，否则这一行只剩标签和引用 */
      showContent: described === null,
      timeText: entry.timeText,
      timeAdjusted: entry.timeAdjusted,
      refText: formatEvidenceRef(sourceId, commitNo),
    }
  })
}

/* 事实行默认展示：证据卡片首先回答「AI 到底读了哪些原始数据」。
   过滤用「排除 inference」而不是「只要 fact」：认不出的类型宁可正常显示，
   也不能因为一次枚举改动就让整块证据空掉。 */
const evidenceRows = computed<EvidenceRow[]>(() => {
  const facts = (review.value?.evidence ?? []).filter((item) => item.type !== 'inference')

  /* 序号在「只含提交」的子集里计算，不受任务 / 快照证据的插入位置影响。
     按过滤后的列表算：推断被挡掉之后，编号不能出现跳号 */
  const commitNo = new Map<string, number>()
  for (const item of facts) {
    if (item.source_id.startsWith('commit:') && !commitNo.has(item.source_id)) {
      commitNo.set(item.source_id, commitNo.size + 1)
    }
  }

  return groupEvidence(facts, commitNo)
})

/* 推断行默认折叠（2026-12-14）：模型的分析结论也是可追溯的一部分，
   需求 4.3 要求能看到「AI 推出了什么」，但它不能和原始事实混在一起读。
   标签统一为 [推断]，content 里已写明依据的是哪条事实 */
const showInference = ref(false)

const inferenceRows = computed<EvidenceRow[]>(() => {
  const inferences = (review.value?.evidence ?? []).filter((item) => item.type === 'inference')
  return groupEvidence(inferences, new Map()).map((row) => ({ ...row, label: '[推断]' }))
})

/* 只有动态换算结果和旧副文本不一致时才提示，避免新报告徒增噪音 */
const historyTimeAdjusted = computed(() =>
  [...evidenceRows.value, ...inferenceRows.value].some((row) => row.timeAdjusted),
)

/* 没有证据的三种情形分开说：加载中、请求失败、模型没给证据 */
const evidenceEmptyText = computed(() => {
  if (loading.value) return '正在加载证据'
  if (error.value !== '') return '证据加载失败'
  return '本次评估没有提供可追溯的证据'
})

/* ---------- 本次使用的数据 ---------- */
/* 四行固定，绿点 / 灰点由后端推出的 data_scope 决定（server/src/agent/pack.ts
   的 deriveDataScope，顺序与之保持一致）。read = false 的一行是「未发送」：
   代码内容不外发（铁律 8）、远端领先/落后本期未采集，界面上必须能看出
   这两条没被读过。外部平台 PR 元数据归在 git_meta 下 */
interface SourceRow {
  label: string
  read: boolean
}

const SOURCE_ROWS: Array<{ label: string; scope: string }> = [
  { label: '计划与任务', scope: 'plan' },
  { label: 'Git / PR 数据', scope: 'git_meta' },
  { label: '完整代码内容（本期不发送）', scope: 'code_content' },
  { label: '远端状态（未采集）', scope: 'remote_status' },
]

/* 加载中 / 加载失败 / 还没评估过时 data_scope 拿不到，全部显示「未发送」：
   不能拿静态的「已读取」替一次没发生的评估作证。
   老报告的 data_scope 用的是上一版类别名，对不上新六行，同样落在「未发送」 */
const sourceRows = computed<SourceRow[]>(() => {
  const scope = review.value?.data_scope ?? []
  return SOURCE_ROWS.map((row) => ({
    label: row.label,
    read: scope.includes(row.scope),
  }))
})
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

/* ---------- 历史版本提示条 ---------- */
/* 浅黄底 + 橙色左边框，和结论卡片里「建议」那一块同源；整条横在最上面，
   因为它说的是「你正在看的是旧结论」，不能比正文更轻 */
.revision-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-regular;
  background: rgba($color-warning, 0.1);
  border: 1px solid rgba($color-warning, 0.35);
  border-left: 3px solid $color-warning;
  border-radius: 6px;
}

.revision-text {
  margin: 0;
  min-width: 0;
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

  /* 历史版本上的「反馈结论」：置灰但保留可读性，说明文字在提示里 */
  &:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }
}

/* ---------- 导出菜单 ---------- */
/* 外层只负责定位，视觉全在触发按钮（复用 .btn）和菜单项上 */
.export-menu {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
}

/* 下拉箭头：CSS 三角形，跟着 currentcolor 走，不额外引图标 */
.export-caret {
  width: 0;
  height: 0;
  margin-left: 6px;
  border-top: 4px solid currentcolor;
  border-right: 4px solid transparent;
  border-left: 4px solid transparent;
  transition: transform 0.15s ease;

  &--open {
    transform: rotate(180deg);
  }
}

.export-menu-list {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 168px;
  padding: 4px;
  background: #fff;
  border: 1px solid $color-border;
  border-radius: 8px;
  /* 和页面里其他浮层（提示气泡 / 顶部 toast）同一档投影 */
  box-shadow: 0 8px 24px rgba($color-text-primary, 0.12);
}

.export-menu-item {
  display: block;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  /* button 默认用系统 UI 字体，中文会和页面其他文字不一致（同 .btn） */
  font-family: inherit;
  text-align: left;
  color: $color-text-primary;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;

  /* 只在真有指针设备的桌面给悬停反馈；移动端没有 hover（CLAUDE.md 第六点五节） */
  @media (hover: hover) {
    &:hover {
      background: $color-bg-page;
    }
  }

  &:focus-visible {
    outline: 2px solid rgba($color-primary, 0.4);
    outline-offset: -2px;
  }
}

/* 置灰按钮的悬停提示。挂在 span 上而不是 button 上：disabled 的
   button 不派发鼠标事件，它自己的 title 在多数浏览器里弹不出来。
   只在桌面用——移动端没有 hover（CLAUDE.md 第六点五节），
   窄屏上「此报告已被修正」的横幅已经说明了原因 */
.btn-tooltip {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;

  &::after {
    content: attr(data-tooltip);
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 20;
    width: max-content;
    max-width: 240px;
    padding: 6px 10px;
    font-size: 12px;
    line-height: 1.5;
    color: #fff;
    background: rgba($color-text-primary, 0.92);
    border-radius: 4px;
    opacity: 0;
    pointer-events: none;
    transform: translateY(-4px);
    transition:
      opacity 0.15s ease,
      transform 0.15s ease;
  }

  &:hover::after {
    opacity: 1;
    transform: translateY(0);
  }
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  // align-items: flex-start;
  align-items: stretch;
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

/* 标题栏右侧的动作组：证据卡片有「显示推断」和「原始快照」两个入口 */
.card-actions {
  display: inline-flex;
  align-items: center;
  gap: 16px;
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

/* ---------- 右栏高度分配 ---------- */
/* 右栏两张卡片按 5 : 4 分掉整列高度：待处理（风险 + 行动项）篇幅长，
   数据清单固定四行。两栏区是 align-items: stretch，右栏跟着左栏的高度走；
   卡片内部切成竖向 flex，标题栏定高、body 吃掉剩余高度并内部滚动，
   内容再多也不会把卡片撑得比分配到的位置更高 */
.right-column .block {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* 标题栏固定 44px，不参与伸缩 */
.right-column .card-header {
  flex: 0 0 auto;
}

.right-column .card-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.todo-card {
  flex: 5 1 0;
  min-height: 0;
}

.sources-card {
  flex: 4 1 0;
  min-height: 0;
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

/* 反馈重评标签：和证据卡片的状态标签同一套观感（浅绿底 + 同色字），
   比状态文字小一号——它标注的是这份结论的来源，不是结论本身 */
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

/* 缺失信息：比正文小一号、退到灰色。它是结论的限定条件，
   不是又一段判断，不能和 summary 抢重量 */
.conclusion-missing {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: $color-text-secondary;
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

/* 历史报告证据时间换算说明：不抢正文，但要让人知道正文里的旧时区文本
   和下面按当前项目时区换算的副文本为什么不同 */
.evidence-time-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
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

/* 一条 source_id 一行，分隔线画在行与行之间 */
.evidence-row + .evidence-row {
  border-top: 1px solid $color-border;
}

/* 每行三列：标签 / 内容 / 引用。
   内容列允许收缩，长句在桌面端省略，不把右侧引用挤出卡片；
   原文仍可用，只是这一行放不下。
   align-items: start：内容可能折成两三行（名字 + 正文），
   标签和引用贴着第一行，不跟着纵向居中 */
.evidence-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr) auto;
  align-items: start;
  gap: 12px;
  padding: 12px 0;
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

  /* 推断标签用主色浅底：它和事实不是一回事，展开后要一眼看出来 */
  &--inference {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }
}

/* 推断列表跟事实列表之间留一点呼吸，但不另画分隔线——
   每条推断行自己的上边线已经把两组分开 */
.evidence-list--inference {
  margin-top: 4px;
}

/* 中间列最多三段：真实对象名 / 正文 / 灰色副文本。
   有名字的证据行不显示正文（见 row.showContent），
   没有对象名时只剩正文，不会再留一个空的名字行。
   副文本为空（老报告 / 快照没有窗口）时整行不渲染 */
.evidence-title {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

/* 名字那一行：加粗主文字色。flex 是为了让状态标签贴住名字、不被长标题挤走 */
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

/* 正文那一行 */
.evidence-content {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
}

/* 正文：常规文字色、允许折行。原文可能 200 字，桌面端省略在
   最外层的 .evidence-title 上，这里只负责排版 */
.evidence-text {
  min-width: 0;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.65;
  color: $color-text-regular;
  overflow-wrap: anywhere;
}

/* 副文本：完成人 / 完成时间 / 提交作者。
   比正文小一号、退到灰色，说明的是「这条记录本身」，不是结论 */
.evidence-subtext {
  min-width: 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
  overflow-wrap: anywhere;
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

/* 引用列：引用文字。top 对齐到第一行，不随多行正文下沉 */
.evidence-ref {
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
/* 风险和行动项加起来的篇幅不可控（风险最多 5 条、行动项最多 3 条），
   高度由右栏的 5 : 4 分配定死（见上方「右栏高度分配」），超出部分在这里滚动 */
.todo-card .card-body {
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

.todo-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

/* 多条风险之间画一条分隔线；只在块内画，第一条上面不留线 */
.todo-item + .todo-item {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid $color-border;
}

/* 风险名允许收缩换行，长标题不会把右侧日期挤出卡片 */
.todo-title {
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 截止日期标签：浅灰底 + 同色字，和证据卡片的标签同一套做法。
   已逾期用浅黄，提示时间已经过了；颜色只标注日期，不表示严重度 */
.todo-due {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
  white-space: nowrap;
  background: $color-bg-sidebar;
  border-radius: 4px;

  &--warning {
    color: $color-warning;
    background: rgba($color-warning, 0.12);
  }
}

/* 风险名右侧的徽标组：严重度 + 截止日期，靠右对齐 */
.todo-head-meta {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}

/* 严重度徽标：浅色底 + 同色字。颜色和文字同时表达，
   不只靠颜色区分（可访问性）。三档和 .status 同一套语义色 */
.risk-severity {
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  border-radius: 4px;

  &--high {
    color: $color-danger;
    background: rgba($color-danger, 0.1);
  }

  &--medium {
    color: $color-warning;
    background: rgba($color-warning, 0.12);
  }

  &--low {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
  }
}

.todo-desc {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: $color-text-secondary;
}

/* 「可能影响」：比触发依据重一档（常规文字色），因为它是这条风险
   对项目的实际后果，也是用户决定先处理哪条的依据 */
.todo-impact {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: $color-text-regular;
}

/* 有行动项但没有风险：一行绿字，不占一个空区块 */
.todo-calm-line {
  margin: 0;
  padding: 4px 0;
  color: $color-success;
}

/* 风险和行动项都为空时的平稳态：绿色对勾居中 */
.todo-calm {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 200px;
  padding: 24px 8px;
  text-align: center;
}

.todo-calm-icon {
  width: 40px;
  height: 40px;
  color: $color-success;
}

.todo-calm-text {
  max-width: 260px;
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: $color-text-regular;
}

/* 不可判断 / 加载中：一行灰字，不用平稳态的绿色 */
.todo-pending {
  margin: 0;
  padding: 8px 0;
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
  // flex: 1;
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
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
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

  /* 堆叠后右栏高度由内容撑开，5 : 4 的分配和卡片内滚动一起撤掉：
     窄屏上把内容关进一个定高小框里滚，不如让整页滚 */
  .todo-card,
  .sources-card {
    flex: none;
  }

  .right-column .card-body {
    flex: none;
    overflow-y: visible;
  }
}

/* ---------- 移动端（≤ $breakpoint-md） ---------- */
@media (max-width: $breakpoint-md) {
  /* 标题和两个按钮挤在一行时可能放不下，允许换行 */
  .page-header-row {
    flex-wrap: wrap;
  }

  .page-header-actions {
    /* 换行后按钮贴左，不再被挤到标题右边。
       重评 / 反馈 / 导出可能同时出现，窄屏放不下时允许折行 */
    flex-wrap: wrap;
    width: 100%;
  }

  /* 下拉项按在手指上，触控目标抬到 44px（CLAUDE.md 第六点五节）。
     触发按钮沿用页面统一的 32px .btn，不单独改 */
  .export-menu-item {
    height: 44px;
  }

  /* 窄屏上说明和按钮挤不进一行，上下排；按钮贴左，
     不跟着文字一起拉满整行 */
  .revision-banner {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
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
  .evidence-primary {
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
