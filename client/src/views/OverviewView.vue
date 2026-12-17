<template>
  <div class="content-inner">
    <!-- 标题区 -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐 -->
      <div class="page-header-row">
        <h1 class="page-title">项目总览</h1>

        <div class="page-header-actions">
          <!-- 用 useRouter 跳转，不换成 <RouterLink>：设计稿上这是个按钮，
               换成链接要重新处理 .btn 的样式和语义（链接不该长成按钮） -->
          <button type="button" class="btn btn--ghost" @click="goAddProject">添加项目</button>
          <button type="button" class="btn btn--primary" :disabled="reviewing" @click="handleReview">
            {{ reviewing ? '审查中...' : '手动审查' }}
          </button>
        </div>
      </div>

      <!-- 第二行：副标题 -->
      <p class="page-subtitle">
        <!-- 跟着项目表格走同一套三态判断。
             最近一次定时审查的时间来自接口，没有记录时说「暂无定时审查记录」，
             不再显示写死的「今天 09:02」 -->
        <template v-if="loading">正在加载项目...</template>
        <template v-else-if="error">项目列表暂时不可用。</template>
        <template v-else
          >{{ enabledProjectCount }} 个项目正在监控。{{ lastScheduledText }}<span
            v-if="isFirstReview"
            class="page-subtitle-hint"
          > · 首次审查，暂无趋势</span></template>
      </p>
    </header>

    <!-- 两栏内容区 -->
    <div class="two-columns">
      <!-- 左栏 -->
      <div class="left-column">
        <!-- 项目卡片 -->
        <section class="block project-card">
          <header class="card-header">
            <h2 class="card-title">项目</h2>
            <!-- 这一页本身就是项目列表，「打开项目列表」没有落点，改成刷新：
                 页面上的数据（最后审查时间、热力图、节点）会随时间变旧，
                 给一个手动重取的入口比再点一次侧栏菜单更直接 -->
            <button type="button" class="card-action" :disabled="refreshing" @click="refreshAll">
              {{ refreshing ? '刷新中...' : '刷新数据' }}
            </button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 表格」排优先级 -->
            <div v-if="loading" class="project-state">加载中...</div>
            <div v-else-if="error" class="project-state project-state--error">{{ error }}</div>
            <div v-else-if="projects.length === 0" class="project-state">还没有项目</div>

            <!-- 表头行和数据行套用同一套列宽（$project-table-columns），
                 五列才会上下对齐。数据来自 GET /api/projects/overview：
                 项目名/分支来自 projects 表，后三列是后端算好的数 -->
            <div v-else class="project-table">
              <div class="project-table-head">
                <div>项目 / 分支</div>
                <div>判断</div>
                <div>计划完成</div>
                <div>下一节点</div>
                <div>最后审查</div>
              </div>

              <!-- 停用的项目整行降一档灰度（.project-table-row--disabled），
                   名字后面再挂一个「已停用」小标签：只靠灰度在暖色屏幕上
                   分不出是停用还是「这一行本来就淡」 -->
              <div
                v-for="project in projects"
                :key="project.id"
                class="project-table-row"
                :class="{ 'project-table-row--disabled': project.enabled !== 1 }"
              >
                <div>
                  <!-- 项目名可点，进详情页（/projects/:id） -->
                  <button type="button" class="project-name" @click="goDetail(project.id)">
                    {{ project.name }}
                  </button>
                  <span v-if="project.enabled !== 1" class="project-off-tag">已停用</span>
                  <!-- 第二行「分支 · 短 sha」。两个值来自同一条快照：
                       从来没审查过时只有分支，不补破折号——分支本身已经把
                       这一格填上了，再挂一个破折号像是本来该有 HEAD 却没采到
                       （同「下一节点」那列的处理）。
                       中间那个点写在 span 里面，和分支之间不能换行，
                       理由同下面 milestone-date 那段 -->
                  <div class="project-branch">
                    {{ project.branch
                    }}<span v-if="project.latest_head !== null">
                      · {{ shortHead(project.latest_head) }}</span
                    >
                  </div>
                </div>
                <div>
                  <!-- 审查健康度五档：停用 / 采集失败 / AI 不可用 / 有风险 / 正常。
                       文字和圆点颜色同时表达，不只靠颜色区分 -->
                  <span class="status" :class="`status--${judgeLevel(project)}`">
                    <span class="status-dot"></span>
                    {{ judgeText[judgeLevel(project)] }}
                  </span>
                  <!-- 待处理提醒数挂在同一格下方，不新增第七列：
                       移动端精简列按列号定位，多一格会整体错位 -->
                  <div v-if="project.pending_reminder_count > 0" class="project-reminder-count">
                    {{ project.pending_reminder_count }} 条待处理
                  </div>
                </div>
                <!-- 后三列：有值时用行的主色，值是空的时候挂 .project-placeholder
                     换成次色——破折号跟真实数据一样黑的话，扫一眼分不出
                     哪一列有值。类名写在同一个 div 上而不是拆成 v-if/v-else
                     两个分支：这一行是五列网格，格数必须稳定在 5，
                     移动端的 nth-child 定位也靠它（见文件末尾那一档） -->
                <div>
                  <!-- 这一列只放数字：五列表格里再塞一条 60px 轨道，
                       挤掉的是「下一节点」「最后审查」两列的文字。
                       完成率本身由后端算好（铁律 4），前端不参与计算 -->
                  <div class="progress">
                    <span class="progress-text">{{ project.completion_rate }}%</span>
                  </div>
                </div>
                <!-- 有日期时是「标题 · 日期」，日期走 .milestone-date 换成次色。
                     里程碑没填日期时只显示标题，不补破折号——标题已经把这一格
                     填上了，再挂一个破折号像是本来该有日期却没填上。

                     日期那一整段（含中间的点）写在同一个 <span> 里，不拆成
                     「点 + 日期」两个节点：拆了的话两个内联元素之间会多出一个
                     空白节点，渲染成「M1 可观测 · 10月25日」中间多一个空格。
                     标题和这个 <span> 之间也不能换行——同理 -->
                <div :class="{ 'project-placeholder': project.next_milestone === null }">
                  <template v-if="project.next_milestone === null">—</template>
                  <template v-else>
                    {{ project.next_milestone
                    }}<span v-if="project.next_milestone_due_date !== null" class="milestone-date">
                      · {{ formatDueDate(project.next_milestone_due_date) }}</span
                    >
                  </template>
                </div>
                <div :class="{ 'project-placeholder': project.last_review_at === null }">
                  {{ formatLastReview(project) }}
                </div>
                <!-- 移动端精简列的行末箭头，桌面上 display: none。
                     用 span 而不是 div：桌面这一行是五列网格，多一个 div
                     会多出一格；OverviewView.spec.ts 也按「行内 div 数 = 5」
                     断言 -->
                <span class="project-row-arrow" aria-hidden="true">&gt;</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 审查卡片 -->
        <section class="block review-card">
          <header class="card-header">
            <h2 class="card-title">审查记录</h2>
            <button type="button" class="card-action" @click="goReviews">全部记录</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 表格」排优先级，同项目卡片。
                 数据源和项目表格是同一个请求：GET /api/projects/overview 里的
                 recent_reviews，列的是全部项目里最新的三条报告（reviews 行）。
                 这里不再是「当前项目的快照列表」——判结论要读 ai_status，
                 而它只在报告上，快照上没有 -->
            <div v-if="loading" class="project-state">加载中...</div>
            <div v-else-if="error" class="project-state project-state--error">{{ error }}</div>
            <div v-else-if="reviewRows.length === 0" class="project-state">还没有审查记录</div>

            <!-- 表头行和数据行套用同一套列宽（$review-table-columns），
                 六列才会上下对齐 -->
            <div v-else class="review-table">
              <div class="review-table-head">
                <div>时间</div>
                <div>项目</div>
                <div>方式</div>
                <div>采集</div>
                <div>进度判断</div>
                <!-- 操作列没有表头文字，留空 -->
                <div></div>
              </div>

              <div v-for="review in reviewRows" :key="review.id" class="review-table-row">
                <div>{{ review.time }}</div>
                <div>{{ review.project }}</div>
                <!-- 触发方式只留文字，不加框；颜色沿用行文字的次色 -->
                <div class="review-mode">{{ review.mode }}</div>
                <div>
                  <span class="collect" :class="`collect--${review.collect}`">
                    <span class="collect-dot"></span>
                    {{ review.collectText }}
                  </span>
                </div>
                <!-- 进度判断：只换文字颜色，不加底色（映射见 script 的 AI_STATUS_LEVEL）。
                     表里已经有一列「采集」带圆点和颜色，结论再铺一块色块会过重；
                     没评估过（或老库里的行为空）给破折号，不硬编一个状态 -->
                <div class="review-verdict">
                  <span
                    v-if="review.aiStatus !== null"
                    class="verdict"
                    :class="`verdict--${review.aiType}`"
                  >
                    {{ review.aiStatus }}
                  </span>
                  <template v-else>—</template>
                </div>
                <!-- 操作列：采集成功进报告页，采集失败弹失败原因。
                     两种形态由 review.action 决定，按钮本身只挂一个统一的 handler -->
                <div>
                  <button type="button" class="table-action" @click="handleReviewAction(review)">
                    {{ review.action }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- 右栏 -->
      <aside class="right-column">
        <!-- 待处理卡片 -->
        <section class="block todo-card">
          <header class="card-header">
            <h2 class="card-title">需要处理 · {{ reminders.length }}</h2>
            <!-- 「全部提醒」跳提醒页（/projects/:id/reminder）。
                 这张卡只列 pending，行内不可点——筛选、批量处理、
                 已处理记录都在提醒页。按钮用 .card-action，
                 和「全部记录」「查看计划」是同一套标题栏文字按钮 -->
            <button type="button" class="card-action" @click="goReminders">全部提醒</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 列表」排优先级，同其他卡片。
                 数据来自 GET /api/projects/:id/reminders 的 pending：提醒持久化在
                 reminders 表（待处理与已处理同一张表）；这里不展示已处理列表。 -->
            <div v-if="remindersLoading" class="project-state">加载中...</div>
            <div v-else-if="remindersError" class="project-state project-state--error">
              {{ remindersError }}
            </div>
            <div v-else-if="reminders.length === 0" class="todo-empty">
              一切正常，暂无需要处理的事项
            </div>

            <!-- 一行提醒 = 标题行（圆点 + 标题）+ 下方说明文字。
                 没有操作按钮：提醒指向的是计划页 / 审查记录里的具体对象，
                 这一层做跳转要先知道每条规则的落点，M2 先不接。
                 外面套一层 template v-else：v-if 和 v-for 写在同一个元素上
                 时 v-if 先算，读代码的人得先知道这条规则才看得懂顺序 -->
            <template v-else>
              <!-- key 拼上 type：同一个任务可能同时命中「停滞」和「逾期」两条规则，
                   只拿 source_id 会撞 key，Vue 按重复 key 更新时会认错行 -->
              <div
                v-for="reminder in reminders"
                :key="`${reminder.type}:${reminder.source_id}`"
                class="todo-item"
              >
                <div class="todo-title">
                  <span class="todo-dot" :class="`todo-dot--${reminder.level}`"></span>
                  {{ reminder.title }}
                </div>
                <div class="todo-hint">{{ reminder.message }}</div>
              </div>
            </template>
          </div>
        </section>

        <!-- 节点卡片 -->
        <section class="block node-card">
          <header class="card-header">
            <h2 class="card-title">本周节点</h2>
            <button type="button" class="card-action" @click="goPlan">查看计划</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 时间线」排优先级，同项目卡片 -->
            <div v-if="nodesLoading || loading" class="project-state">加载中...</div>
            <div v-else-if="nodesError" class="project-state project-state--error">
              {{ nodesError }}
            </div>
            <div v-else-if="nodes.length === 0" class="project-state project-state--empty">
              本周暂无节点
            </div>

            <template v-else>
              <!-- 每条 = 左侧标记区（竖线 + 圆点）+ 右侧内容。
                   竖线是一条独立元素线，不是条目的边框——它要跨过条目间距
                   连到下一个圆点，挂在边框上做不到。
                   --capped 由条数决定：超过 10 条时才能限高滚动，
                   见 script 的 hasMore 和 style 里那两条规则 -->
              <div class="timeline" :class="{ 'timeline--capped': hasMore }">
                <div v-for="node in visibleNodes" :key="node.key" class="timeline-item">
                  <div class="timeline-marker">
                    <span class="timeline-dot"></span>
                  </div>
                  <div class="timeline-content">
                    <div class="timeline-title">{{ node.title }}</div>
                    <div class="timeline-meta">{{ node.meta }}</div>
                    <div class="timeline-meta">{{ node.date }}</div>
                  </div>
                </div>
              </div>

              <!-- 出口行：只在超过 10 条时出现。第 11 条起不渲染——
                   渲染出来也看不见，只是白给浏览器一堆节点，全量留给计划页 -->
              <button v-if="hasMore" type="button" class="timeline-more" @click="goPlan">
                还有 {{ hiddenCount }} 条 · 查看计划 →
              </button>
            </template>
          </div>
        </section>
      </aside>
    </div>

    <NoteTip class="note-tip--prose">
      完成率来自任务权重与人工验收；Git
      提交只用于说明发生了哪些改动。仓库采集失败时，系统不会生成新的进度判断。
    </NoteTip>

    <!-- 热力图 -->
    <section class="block block--heatmap">
      <header class="card-header">
        <h2 class="card-title">近 14 天活动</h2>
      </header>
      <div class="card-body">
        <!-- 四种状态互斥，按「加载 → 失败 → 空 → 网格」排优先级，同其他卡片。
             数据来自 GET /api/heatmap：days 是所有项目共用的日期轴，
             projects 一行一个启用中的项目，row.activities 和 days 下标一一对应 -->
        <div v-if="heatmapLoading" class="project-state">加载中...</div>
        <div v-else-if="heatmapError" class="project-state project-state--error">
          {{ heatmapError }}
        </div>
        <div v-else-if="heatmapProjects.length === 0" class="project-state">暂无活动数据</div>

        <div v-else class="heatmap">
          <!-- 项目多时在这里面纵向滚动（只露出 3 行 + 表头），
               底部说明和图例不跟着滚走 -->
          <div class="heatmap-scroll">
            <div class="heatmap-grid">
              <!-- 表头：左上角是月份，后面 14 列是日期 -->
              <div class="heatmap-month">{{ heatmapMonth }}</div>
              <div v-for="day in heatmapDays" :key="day" class="heatmap-day">
                {{ dayLabel(day) }}
              </div>

              <!-- 一行一个项目：仓库名 + 14 个活动方块。
                   15 个子元素按顺序落格，正好铺满一行（$heatmap-columns）；
                   每一行都走同一份 days，所以第一列和后面 14 列天然对齐。
                   v-for 走 days 而不是 activities：两份数组一一对应，
                   activities 少一项时也不会少渲染一个方块、把后面的列整体挪偏 -->
              <template v-for="row in heatmapProjects" :key="row.project_id">
                <div class="heatmap-repo" :title="row.project_name">
                  {{ row.project_name }}
                </div>
                <div
                  v-for="(day, index) in heatmapDays"
                  :key="`${row.project_id}-${day}`"
                  class="heatmap-cell"
                  :class="`heat-level--${activityLevel(row.activities[index] ?? 0)}`"
                  :title="cellTitle(day, row.activities[index] ?? 0)"
                ></div>
              </template>
            </div>
          </div>

          <div class="heatmap-foot">
            <span class="heatmap-note">颜色表示提交或任务更新次数，不参与完成率计算。</span>
            <span class="heatmap-legend">
              <span class="heatmap-legend-text">少</span>
              <span
                v-for="level in legendLevels"
                :key="level"
                class="heatmap-swatch"
                :class="`heat-level--${level}`"
              ></span>
              <span class="heatmap-legend-text">多</span>
            </span>
          </div>
        </div>
      </div>
    </section>

    <!-- ---------- 审查结果弹窗（和 Git 审查页共用） ---------- -->
    <ReviewResultModal
      v-model:show="reviewResultVisible"
      :project-id="projectId"
      :timezone="projectTimezone"
      :snapshot="reviewResultSnapshot"
      :before-leave="refreshAll"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showLoadingToast, showToast } from '@/utils/toast'
import 'vant/es/toast/style/index'
import { ApiError } from '@/api/error'
import { getHeatmap, type HeatmapProject } from '@/api/heatmap'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getProjectsOverview, type OverviewItem, type RecentReview } from '@/api/projects'
import { getReminders, type Reminder } from '@/api/reminders'
import { runReview, type Snapshot } from '@/api/snapshots'
import { getTasks, type Task } from '@/api/tasks'
import NoteTip from '@/components/common/NoteTip.vue'
import ReviewResultModal from '@/components/review/ReviewResultModal.vue'
import { useProjectStore } from '@/stores/project'

const router = useRouter()
const projectStore = useProjectStore()

/* 「添加项目」跳转  */
function goAddProject(): void {
  router.push('/add-project')
}

/* 点项目名进该项目详情页。先选中再跳，侧栏高亮和计划 / Git 等页面
   随后都按这一条走 */
function goDetail(id: number): void {
  projectStore.setCurrentProject(id)
  router.push(`/projects/${id}`)
}

/* ---------- 项目表格：接 GET /api/projects/overview ---------- */
/* 用的是 overview 接口而不是 getProjects：表格后三列（计划完成 / 下一节点 /
   最后审查）要的数都由它一次带回来。原先拿项目列表、再由页面自己去算，
   完成率就得在这里再抄一份规则——和 stats 接口那份迟早对不上 */
const projects = ref<OverviewItem[]>([])

/* 「审查记录」卡片的数据，和项目表格出自同一个 overview 请求（最近三条全局报告）。
   原先这里拉的是当前项目的快照列表，卡片只反映当前项目；现在列全部项目里
   最新的报告——总览本来就是跨项目的页面，别处（侧栏）也没有「切到某个项目
   才看得到最新审查」的说法 */
const recentReviews = ref<RecentReview[]>([])

/* loading / error 同时被副标题和项目表格使用，有意共用同一份状态，
   保证两处显示一致。不要为其中一处单独维护第二套状态 */
const loading = ref(true)
const error = ref('')

/* loading 初值给 true、不给 false：请求在 onMounted 里发，而组件挂载后
   到数据回来之前会先渲染一次。初值给 false 的话，那一次渲染会先闪一下
   「还没有项目」再跳到表格。
   抽成函数而不是留在 onMounted 里：标题栏的「刷新数据」也要走同一条路径 */
async function loadOverview(): Promise<void> {
  loading.value = true
  try {
    const data = await getProjectsOverview()
    projects.value = data.projects
    recentReviews.value = data.recent_reviews
    /* 成功后清掉上一次的错误：不刷新的话，重试成功之后界面上还挂着
       上一轮的错误文字 */
    error.value = ''
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案，
       不做区分——M1 阶段用户看到「Failed to fetch」也够判断了 */
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态，
       写成两句会有一条路径漏掉，界面上就永远停在「加载中...」 */
    loading.value = false
  }
}

onMounted(() => {
  void loadOverview()
})

/* 副标题的「X 个项目正在监控」只数启用中的项目：
   停用的项目不在定时审查里，算进去会把数字说大。
   项目表格本身仍列出全部项目（停用行带「已停用」标签），
   两者口径不同是有意的——表格是清单，副标题说的是监控范围 */
const enabledProjectCount = computed(
  () => projects.value.filter((item) => item.enabled === 1).length,
)

/* 副标题末尾那句「首次审查，暂无趋势」显不显示。

   依据是**所有项目里最大的** review_count：只要还没有哪个项目做过第二次审查，
   这份数据里就没有可比的历史，说一句「暂无趋势」。
   取最大值而不是求和——两个项目各审过一次时求和是 2，会判成「已经有趋势了」，
   而实际两边都只有一次，谁也不比谁多出什么可看的东西。

   项目列表为空时不显示：「0 个项目正在监控。…首次审查，暂无趋势」读不通。
   加载中和失败时 projects 也是空的，于是那句话只在真有数据可判断时才出现
   ——和上面那三态判断是同一条边界 */
const isFirstReview = computed(
  () =>
    projects.value.length > 0 && Math.max(...projects.value.map((item) => item.review_count)) <= 1,
)

/* 「判断」列：审查健康度，不再是「有没有被监控」的两档。
   五档之间互斥，优先级从上到下：
   1. 停用——项目不在监控里，后面几档都不谈；
   2. 采集失败——最新一条快照没采到东西，结论不可信；
   3. AI 不可用——采集成功但评估失败；
   4. 有风险——最新结论是「存在风险 / 停滞」；
   5. 正常——其余（包括还没审查过的新项目）。
   enabled 是 SQLite 的 INTEGER 而不是布尔，只有 1 算启用 */
type JudgeLevel = 'disabled' | 'collect-failed' | 'ai-unavailable' | 'risk' | 'normal'

/* 界面映射中文（CLAUDE.md 铁律 10）。
   键名同时用于 .status--<level> 的类名后缀 */
const judgeText: Record<JudgeLevel, string> = {
  disabled: '已停用',
  'collect-failed': '采集失败',
  'ai-unavailable': 'AI 不可用',
  risk: '有风险',
  normal: '正常',
}

function judgeLevel(item: OverviewItem): JudgeLevel {
  if (item.enabled !== 1) return 'disabled'
  if (item.latest_snapshot_status === 'failed') return 'collect-failed'
  if (item.latest_ai_status === '评估不可用') return 'ai-unavailable'
  if (item.latest_ai_status === '存在风险' || item.latest_ai_status === '停滞') return 'risk'
  return 'normal'
}

/* ---------- 当前项目：项目表格的下游几张卡片共用 ---------- */
/* 跟着侧栏选中项走（store 是唯一来源），不再写死项目 1。
   审查记录、需要处理、本周节点、热力图都挂在它下面 */
const projectId = computed(() => projectStore.currentProjectId)

/* 项目记录取不到时用的时区，取值和 projects 表的默认值一致
   （见 docs/数据模型.md），不是这里凭空定的 */
const DEFAULT_TIMEZONE = 'Asia/Shanghai'

/* 当前项目。取不到时项目名留空、时区走默认值——不让卡片停在这里等：
   项目名称和时区都是「有更好、没有也能显示」的东西，缺了不该整卡片不显示 */
const project = computed(() => projects.value.find((item) => item.id === projectId.value) ?? null)

/* 项目时区。审查记录的时间、本周节点的周范围都按它算（铁律 9：存 UTC，
   界面按项目时区展示）。时区为空串（后端允许存空）时也走默认值 */
const projectTimezone = computed(() => project.value?.timezone || DEFAULT_TIMEZONE)

/* ---------- 时间换算 ---------- */
/* 后端的时间存的是 UTC，SQLite 的 datetime('now') 输出形如 "2026-10-12 01:23:45"：
   中间是空格、末尾不带时区标记。这种写法不属于 ISO 8601，new Date() 会按
   **本地时间**兜底解析，于是 UTC 的 01:23 会当成 01:23 直接显示出来——
   在东八区差的正是那 8 小时（铁律 9）。把空格换成 T、末尾补 Z 之后
   才是明确带时区标记的时刻，再由下面这几个函数换算到项目时区。
   和 GitView.vue 里的同名函数是同一套做法，两处各留一份是已知的账 */
function parseUtc(createdAt: string): Date | null {
  const ms = Date.parse(`${createdAt.replace(' ', 'T')}Z`)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/* 某个时刻在项目时区里的年月日时分。用 formatToParts 取数字，不拼 toLocaleString
   再切字符串——输出顺序和分隔符由语言环境定，换个环境就可能变。

   时区名 Intl 认不出会抛 RangeError，兜一层退回浏览器本地时区：
   按一个不太对的时区算出的时间，也比整张卡片白屏强 */
function zoneDateTime(
  date: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number } {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    /* hourCycle 用 h23，不用 hour12: false：后者在部分 ICU 版本上会把午夜
       输出成 "24"，h23 明确保证 0～23（GitView.vue 里那段注解说的是同一件事） */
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
     给 0 至少是个能看的值，不会在界面上渲染出 NaN */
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

/* ---------- 审查记录卡片：取 overview 的 recent_reviews ---------- */
/* 「时间」列：今天只给 HH:mm，不是今天就带上日期（「10月13日 09:02」）。

   日期和「今天」都按**项目时区**算（铁律 9），和本周节点同一个口径。
   直接用 new Date() 取「今天」用的是浏览器时区，跨日前后的几小时里
   会把昨天的记录显示成今天 */
function formatReviewTime(at: Date, timeZone: string): string {
  const { year, month, day, hour, minute } = zoneDateTime(at, timeZone)
  const clock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

  const today = zoneDateTime(new Date(), timeZone)
  const isToday = year === today.year && month === today.month && day === today.day
  return isToday ? clock : `${month}月${day}日 ${clock}`
}

/* 副标题里的「最近一次定时审查」：只取启用中、且有 last_scheduled_at 的项目，
   按时间取最新的一条，按**那个项目自己的**时区格式化。
   一条都没有时说「暂无定时审查记录」，不再显示写死的「今天 09:02」。

   不用浏览器时区（铁律 9）：多个项目跨时区时，
   套用页面某个项目的时区会把另一条时间算偏几个小时 */
const lastScheduledText = computed(() => {
  let latest: { at: Date; timezone: string } | null = null

  for (const item of projects.value) {
    if (item.enabled !== 1 || item.last_scheduled_at === null) continue
    const at = parseUtc(item.last_scheduled_at)
    if (at === null) continue
    if (latest === null || at.getTime() > latest.at.getTime()) {
      latest = { at, timezone: item.timezone || DEFAULT_TIMEZONE }
    }
  }

  if (latest === null) return '暂无定时审查记录。'
  return `最近一次定时审查：${formatReviewTime(latest.at, latest.timezone)}。`
})

/* 项目表格「最后审查」列：从来没审查过时是破折号，
   有的话按时间列同一套规则显示（今天给时刻，更早带日期）。

   时区取**这一行项目自己的** timezone，不是上面那个 projectTimezone：
   后者说的是 id=1 那个项目，多项目时会把别的项目的时间按错的时区显示。
   时区为空串（后端允许存空）时也走默认值 */
function formatLastReview(item: OverviewItem): string {
  if (item.last_review_at === null) return '—'

  const at = parseUtc(item.last_review_at)
  /* 解析不出来就给破折号，不把原始 UTC 串摆到界面上：那一串是
     "2026-10-16 08:13:50" 的形式，显示出来像是另一套时间体系 */
  if (at === null) return '—'

  return formatReviewTime(at, item.timezone || DEFAULT_TIMEZONE)
}

/* 项目表格第二行里的 HEAD：库里存的是完整 sha（40 位），界面上只留前 7 位
   ——git 自己显示短 sha 用的就是 7 位，一眼认得出是哪次提交，
   又把这一行控制在「分支 · 7 位」的宽度里。
   截断放在这里而不是后端：截几位是显示的事，接口发原值（见 api/projects.ts） */
function shortHead(head: string): string {
  return head.slice(0, 7)
}

/* 采集结果用英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   键名同时用于 .collect--<key> 的类名后缀。写成 Record<string, string>
   而不是收窄的联合类型：查表用的键是后端给的 status，而它声明成 string
   （见 api/snapshots.ts），前端不替后端保证只有这两个值。
   真出现第三种时下面会原样显示它，而不是因为查不到键就说成「失败」
   ——把一种没见过的状态报成一次明确的失败，比显示原始值更糟（同 GitView） */
const collectText: Record<string, string> = {
  success: '成功',
  failed: '失败',
}

/* 「采集」列的颜色档。非 success 一律按 failed 上色，含后端将来新增的状态 */
type CollectLevel = 'success' | 'failed'

/* 触发方式：reviews.trigger_type 是英文枚举，界面映射中文（铁律 10）。
   feedback 是用户提交纠错后的重评——它也是一份新报告，会出现在最近三条里，
   藏掉它会让卡片停在被修正前的旧结论上 */
const triggerText: Record<string, string> = {
  manual: '手动',
  scheduled: '定时',
  feedback: '反馈',
}

/* AI 结论 → 文字颜色档。键用的是后端 ai_status 的中文原值
   （schema.ts 的 EVALUATION_STATUS），因为这一个字段本来就已经是给人看的
   中文，再转一次英文枚举只是多一处会对不上的映射。
   查不到键（后端将来加了新状态）时按 default 灰色显示原值，不硬塞进某一档 */
type VerdictLevel = 'primary' | 'success' | 'warning' | 'danger' | 'default'

const AI_STATUS_LEVEL: Record<string, VerdictLevel> = {
  推进中: 'success',
  存在风险: 'warning',
  停滞: 'danger',
  已完成: 'primary',
  证据不足: 'default',
  评估不可用: 'default',
}

interface ReviewRow {
  /* reviews 主键，用来当 v-for 的 key。不用快照 id：反馈重评会在同一条
     快照上再插一份报告，两张行会撞 key */
  id: number
  time: string
  project: string
  /* 触发方式的中文（手动 / 定时 / 反馈），原值不认识时原样显示 */
  mode: string
  collect: CollectLevel
  collectText: string
  /* AI 结论原值；没评估过是 null，模板里换成破折号 */
  aiStatus: string | null
  aiType: VerdictLevel
  /* 采集失败的原因，点「原因」时用 Toast 弹出来 */
  error: string | null
  action: '报告' | '原因'
  /* 点「报告」跳转用的快照 id（报告页地址 /report/:id 里是快照主键） */
  snapshotId: number
}

const reviewRows = computed<ReviewRow[]>(() =>
  recentReviews.value.map((review) => {
    const at = parseUtc(review.created_at)

    /* 时间按**这一行自己项目**的时区换算，不是当前选中项目的：
       这张表现在是跨项目的，用当前项目的时区会把别的项目的时间算错几个小时
       （同项目表格「最后审查」列的处理）。项目列表没回来时退回默认值 */
    const timezone =
      projects.value.find((item) => item.id === review.project_id)?.timezone || DEFAULT_TIMEZONE

    return {
      id: review.review_id,
      time: at === null ? '—' : formatReviewTime(at, timezone),
      project: review.project_name,
      mode: triggerText[review.trigger_type] ?? review.trigger_type,
      /* 只有 success 算采集成功，其余一律按失败上色（前端不替后端保证值域） */
      collect: review.snapshot_status === 'success' ? 'success' : 'failed',
      collectText: collectText[review.snapshot_status] ?? review.snapshot_status,
      aiStatus: review.ai_status,
      aiType: AI_STATUS_LEVEL[review.ai_status ?? ''] ?? 'default',
      error: review.error_message,
      action: review.snapshot_status === 'failed' ? '原因' : '报告',
      snapshotId: review.snapshot_id,
    }
  }),
)

/* 操作列：采集成功进报告页；采集失败没有报告可看，把原因弹出来。
   原因来自后端 COALESCE 过的 error_message（采集失败优先，其次是评估失败），
   它可能是 null（老库的行），那时给一句兜底文案，不让 Toast 空着 */
function handleReviewAction(review: ReviewRow): void {
  if (review.action === '原因') {
    showToast({
      message: review.error ?? '本次采集失败，未记录原因',
      className: 'overview-toast',
    })
    return
  }

  router.push({ name: 'report-detail', params: { id: review.snapshotId } })
}

/* ---------- 需要处理卡片：接 GET /api/projects/:id/reminders ---------- */
/* 提醒由后端实时算（逾期里程碑 / 停滞任务 / 采集失败 / 未提交变更较多），
   前端只负责渲染。title 和 message 都是后端拼好的中文，
   这里不再按 type 二次翻译——同一份规则在两处各写一遍，迟早对不上 */
const reminders = ref<Reminder[]>([])

/* 和其他卡片各用一套状态，不共用：四个请求是四条独立的失败路径，
   提醒取不到不该把项目表、审查记录一起变成错误文字。
   loading 初值给 true、不给 false，理由同上面那个 loading
   ——组件挂载后会先渲染一次，初值给 false 会闪一下「一切正常」 */
const remindersLoading = ref(true)
const remindersError = ref('')

async function loadReminders(): Promise<void> {
  remindersLoading.value = true
  try {
    /* 总览只关心待处理；已处理列表不进这张卡片。
       提醒已经落表，这里按 status 直接取 pending 列表 */
    const res = await getReminders(projectId.value, { status: 'pending' })
    reminders.value = res?.reminders ?? []    /* 成功后清掉上一次的错误，理由同 loadOverview */
    remindersError.value = ''
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    remindersError.value = err instanceof Error ? err.message : String(err)
    /* 请求失败时，清空列表数据，防止渲染脏数据导致组件崩溃 */
    reminders.value = [] 
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    remindersLoading.value = false
  }
}

/* ---------- 本周节点卡片：接里程碑和任务两个接口 ---------- */
/* 最多渲染 10 条，多出来的交给下面那行出口指向计划页 */
const MAX_WEEK_NODES = 10

/* 里程碑和任务两个接口的原样结果（含本周之外的、已完成的），
   过滤和合并都在下面的 nodes 里做 */
const milestones = ref<Milestone[]>([])
const tasks = ref<Task[]>([])
const nodesLoading = ref(true)
const nodesError = ref('')

/* 类型行里的项目名。取不到时给空串，由 nodeMeta 过滤掉，
   不会渲染出「 · 里程碑」这种开头吊着一个点的文字 */
const repoName = computed(() => project.value?.name ?? '')

/* 本周一到本周日，两端都是 'YYYY-MM-DD'。

   不拿 new Date() 直接算：那是按**浏览器时区**取「今天」，和项目时区不是
   一回事（铁律 9：存 UTC，界面按项目时区展示）。这里先用 zoneDateTime 把
   「今天」换算到项目时区，再拿这个年月日去定星期一。

   算的时候把当地年月日拼成 UTC 刻度上的整数当一把中性的尺子
   （同 DetailView 的 dueDateTick）：它表示「哪一天」、不含时刻，
   加减天数和取星期几都与时区无关，也不会踩到夏令时那两天一天 23 小时。
   最后用 toISOString 取日期段——刻度本身就是 UTC 零点，
   取出来的正是那一天，不会被本地时区挪走 */
function weekRange(timeZone: string): { from: string; to: string } {
  const today = zoneDateTime(new Date(), timeZone)
  const tick = Date.UTC(today.year, today.month - 1, today.day)

  /* getUTCDay 里 0 是周日。往前退到本周一：周三(3) 退 2 天、周日(0) 退 6 天 */
  const backToMonday = (new Date(tick).getUTCDay() + 6) % 7
  const monday = tick - backToMonday * 86_400_000

  return {
    from: new Date(monday).toISOString().slice(0, 10),
    to: new Date(monday + 6 * 86_400_000).toISOString().slice(0, 10),
  }
}

/* 周范围跟着项目时区走。时区为空串（后端允许存空）时也走默认值。

   注意这一份是**每次计算时现取「现在」**，页面开着不刷新就不会翻周：
   跨过周日 24 点还挂着这一页，看到的仍是上一周。要自动翻得挂个定时器，
   M1 不做——这一页本来就是打开看一眼的场景 */
const week = computed(() => weekRange(projectTimezone.value))

interface WeekNode {
  /* v-for 的 key。任务和里程碑的 id 是两张表各自自增的，会撞
     （任务 3 和里程碑 3 同时落在本周），所以拼个前缀把两套 id 分开 */
  key: string
  title: string
  /* 类型行：「Atlas 工作台 · 里程碑」/「Atlas 工作台 · 任务 #25」 */
  meta: string
  /* 展示用的日期，'10月15日' */
  date: string
  /* 排序用的原值。date 是给人看的文案，比不了大小 */
  dueDate: string
}

/* 类型行。项目名取不到时只留后半段 */
function nodeMeta(kind: string): string {
  return [repoName.value, kind].filter((part) => part !== '').join(' · ')
}

/* 目标日期。due_date 在库里就是日期、不含时刻，所以直接切字符串，不走 Date
   ——按 UTC 解析再按本地时区取年月日，西半球会把 10月15日 显示成 10月14日。
   和 DetailView.vue 里的同名函数是同一套做法，两处各留一份是已知的账：
   抽公共函数要动 DetailView，第三处用到时再抽（同 .btn 在四个页面各一份） */
function formatDueDate(dueDate: string): string {
  const parts = dueDate.split('-')
  const month = parts[1]
  const day = parts[2]
  /* 不是 YYYY-MM-DD 就把原值摆出来，不猜。走到这里时它已经在周范围内，
     形状基本都是对的，这一支只是兜底 */
  if (month === undefined || day === undefined) return dueDate
  return `${Number(month)}月${Number(day)}日`
}

/* 本周的节点：里程碑和任务两个接口的结果合并成一个列表，按日期升序。

   过滤分两层：
   1. 日期落在本周一到本周日之间。due_date 和两个边界都是 'YYYY-MM-DD'，
      长度固定、字典序等于时间序，所以直接比字符串，不用解析成 Date
   2. 任务的 status 不是 done / cancelled，里程碑的 status 不是 done。
      里程碑没有 cancelled 这一档（后端白名单只有三档，见 api/milestones.ts），
      所以这里不比它——多判一个不存在的值，读起来像是它真会出现 */
const nodes = computed<WeekNode[]>(() => {
  const { from, to } = week.value
  const rows: WeekNode[] = []

  for (const milestone of milestones.value) {
    const due = milestone.due_date
    if (milestone.status === 'done') continue
    if (due === null || due < from || due > to) continue
    rows.push({
      key: `milestone-${milestone.id}`,
      title: milestone.title,
      meta: nodeMeta('里程碑'),
      date: formatDueDate(due),
      dueDate: due,
    })
  }

  for (const task of tasks.value) {
    const due = task.due_date
    if (task.status === 'done' || task.status === 'cancelled') continue
    if (due === null || due < from || due > to) continue
    rows.push({
      key: `task-${task.id}`,
      title: task.title,
      meta: nodeMeta(`任务 #${task.id}`),
      date: formatDueDate(due),
      dueDate: due,
    })
  }

  /* 升序。同一天的按上面加入的顺序（里程碑在前）——sort 是稳定的，
     同一天里谁先谁后不影响结论 */
  return rows.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0))
})

/* 第 11 条起不渲染。截断放在这里，模板不用再关心条数 */
const visibleNodes = computed(() => nodes.value.slice(0, MAX_WEEK_NODES))

/* 出口行里的 N：没有渲染出来的那些 */
const hiddenCount = computed(() => Math.max(nodes.value.length - MAX_WEEK_NODES, 0))

/* 两种形态由它分：≤10 条滚动区高度按内容、不出现出口行；
   >10 条滚动区限高内部滚动、下方是固定的出口行（见 style 里的 .timeline--capped） */
const hasMore = computed(() => hiddenCount.value > 0)

/* 「查看计划」和出口行都跳计划页。写成具名函数而不是内联
   @click="router.push(...)"，理由同 goAddProject */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: projectId.value } })
}

/* 「全部记录」跳审查历史页。该页挂在项目前缀下（/projects/:id/report），
   地址里的 id 取当前选中的项目——这张卡片列的本来就是它的快照 */
function goReviews(): void {
  router.push({ name: 'report', params: { id: projectId.value } })
}

/* 「全部提醒」跳提醒页。同样挂在项目前缀下（/projects/:id/reminder），
   没有跨项目的全局提醒页——reminders 按 project_id 存，
   这条卡片列的也只是当前项目的那几条 */
function goReminders(): void {
  router.push({ name: 'reminder', params: { id: projectId.value } })
}

/* 两个接口并发取，各自回来各自赋值——谁先到都不影响结果 */
async function loadWeekNodes(): Promise<void> {
  nodesLoading.value = true
  try {
    const [milestoneList, taskList] = await Promise.all([
      getMilestones(projectId.value),
      getTasks(projectId.value),
    ])
    milestones.value = milestoneList
    tasks.value = taskList
    nodesError.value = ''
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    nodesError.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    nodesLoading.value = false
  }
}

/* ---------- 近 14 天活动卡片：接 GET /api/heatmap ---------- */
/* days 是所有启用项目共用的一套日期轴，projects 一行一个项目；
   row.activities 和 days 下标一一对应。日期怎么切、「提交数 + 任务更新数」
   怎么算都在后端（铁律 9），前端不再自己推日期 */
const heatmapDays = ref<string[]>([])
const heatmapProjects = ref<HeatmapProject[]>([])

/* 和其他卡片各用一套状态，不共用：热力图取不到不该把项目表、
   审查记录一起变成错误文字。loading 初值给 true、不给 false，
   理由同上面那个 loading——组件挂载后会先渲染一次 */
const heatmapLoading = ref(true)
const heatmapError = ref('')

async function loadHeatmap(): Promise<void> {
  heatmapLoading.value = true
  heatmapError.value = ''
  try {
    const data = await getHeatmap()
    heatmapDays.value = data.days
    heatmapProjects.value = data.projects
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    heatmapError.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    heatmapLoading.value = false
  }
}

/* 热力图列的是全部启用项目，和当前选中哪个无关——切换项目时重新拉一次
   只会拿到同一份数据，所以不放进下面那个 projectId 的 watch。
   挂载时取一次；从添加项目页回来会重新挂载，也会跟着刷新 */
onMounted(() => {
  void loadHeatmap()
})

/* ---------- 「刷新数据」：把这一页的请求一起重取 ---------- */
/* 五张卡片各自维护自己的 loading / error，这里不另起一套：按钮只管防重入，
   卡片里的加载态仍然由各自的 load 函数负责。
   项目表格和其余四张都重取——页面上的数本来是一体的，只刷一半会出现
   「表格里是新的、审查记录还是旧的」这种自相矛盾的画面 */
const refreshing = ref(false)

async function refreshAll(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    /* 各 load 函数自己吞掉异常（失败由对应卡片显示错误态），
       Promise.all 不会因为一个失败就跳过其余请求。
       审查记录和项目表格是同一个请求，所以这里没有单独的 loadReviews */
    await Promise.all([loadOverview(), loadReminders(), loadWeekNodes(), loadHeatmap()])
  } finally {
    refreshing.value = false
  }
}

/* ---------- 手动审查 ---------- */
/* 和 GitView 的「立即审查」同一个套路：采一遍仓库、落一条快照、触发 AI 评估，
   整条链路几秒。在途时按钮禁用 + 全屏遮断点击，避免连点产生多条快照 */
const reviewing = ref(false)
/* 审查结果弹窗：和 Git 审查页共用同一个组件，展示本次审查的核心结论 */
const reviewResultVisible = ref(false)
const reviewResultSnapshot = ref<Snapshot | null>(null)

async function handleReview(): Promise<void> {
  if (reviewing.value) return
  reviewing.value = true

  const toast = showLoadingToast({
    message: '正在审查当前项目，预计耗时几秒…',
    duration: 0,
    forbidClick: true,
    className: 'overview-toast',
  })

  /* 结果文案先在 try 里定，等 finally 关掉 Loading 之后再统一弹：
     Vant 的 Toast 默认单实例，先弹再 close 会把刚弹出来的提示一起收掉 */
  let result = ''
  try {
    /* 采集失败也是 201 加一条新快照，Promise 照样 resolve，只有 status 说了算
       （见 api/snapshots.ts）。失败的那条也要出现在审查记录里，所以照常重取 */
    const snapshot = await runReview(projectId.value)
    result = snapshot.status === 'success' ? '审查完成' : '审查完成，但仓库采集失败'
    reviewResultSnapshot.value = snapshot
    reviewResultVisible.value = true
    /* 快照、提醒、完成率、热力图都会变，整页重取——复用「刷新数据」那条路 */
    await refreshAll()
  } catch (err) {
    /* 409：定时任务正在跑同一个项目（后端拦下的）。按状态码判，不比对文案——
       后端改一个字，比对就静默失效 */
    if (err instanceof ApiError && err.status === 409) {
      result = '定时审查正在后台进行，请稍候刷新查看'
    } else {
      result = err instanceof Error ? err.message : String(err)
    }
  } finally {
    /* duration 是 0，任何一条路径漏掉 close，带 forbidClick 的遮罩
       就会一直盖在页面上 */
    toast.close()
    reviewing.value = false
  }

  showToast({ message: result, className: 'overview-toast' })
}

/* 当前项目变了，跟着项目走的两张卡片一起重取。
   immediate 同时顶替原来两处 onMounted。
   项目表格（getProjectsOverview）不在这里：它列的是所有项目，
   和「当前选中哪个」无关；审查记录卡片现在也是全局最近三条报告，
   同样无关；热力图同理，见上面的 onMounted */
watch(
  projectId,
  () => {
    void loadReminders()
    void loadWeekNodes()
  },
  { immediate: true },
)

/* 表头左上角的月份。14 天可能跨两个月，这时写成「10–11月」，
   不挑第一个月冒充整段——跨月后日号会从头再来，
   只写一个月会让人以为那些「1、2、3」是上个月的 */
const heatmapMonth = computed(() => {
  const first = heatmapDays.value[0]
  const last = heatmapDays.value[heatmapDays.value.length - 1]
  if (first === undefined || last === undefined) return ''
  const firstMonth = Number(first.slice(5, 7))
  const lastMonth = Number(last.slice(5, 7))
  return firstMonth === lastMonth ? `${firstMonth}月` : `${firstMonth}–${lastMonth}月`
})

/* 日期列只显示日号：完整日期太长，14 列里放不下；
   年月由左上角那格交代。格式不对时原样显示，不猜 */
function dayLabel(day: string): string {
  const match = /^\d{4}-\d{2}-(\d{2})$/.exec(day)
  const dayPart = match?.[1]
  return dayPart === undefined ? day : String(Number(dayPart))
}

/* 方块悬停提示：完整日期 + 当天的活跃次数。
   颜色分档只有四档，这个提示是核对某一天深浅是否准确的入口 */
function cellTitle(day: string, count: number): string {
  return `${day} · ${count} 次活动`
}

/* 活动量分档，四档对应四个底色。只影响观感，不参与任何计算。
   用固定阈值而不是按窗口内最大值缩放：同一份数据每次打开看到的深浅一致，
   换了项目也不会因为「这几天都比较闲」而把低值也染成深色 */
type ActivityLevel = 'none' | 'low' | 'mid' | 'high'

function activityLevel(count: number): ActivityLevel {
  if (count === 0) return 'none'
  if (count <= 2) return 'low'
  if (count <= 5) return 'mid'
  return 'high'
}

/* 图例按从少到多排，和上面的分档一一对应 */
const legendLevels: ActivityLevel[] = ['none', 'low', 'mid', 'high']
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

// 右栏两张卡片的高度下限，按 180:260 比例设置。
$project-card-min-height: 240px;
$review-card-min-height: 160px;
$todo-card-min-height: 100px;
$node-card-min-height: 145px;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px，
   与设计稿不符。页面级内边距统一由 .content 提供 */
.content-inner {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  /* 撑满 .content 的内容盒高度：视口够高时正好填满，不留富余，
     .content 因此不产生滚动条，两栏靠 flex 拿走剩余高度 */
  height: 100%;
  /* 高度保底。视口矮到 .content 不足 700px 时，min-height 会压过
     height: 100%，这一层被顶到 700px，溢出部分交给 .content 内部滚动，
     卡片不会被压扁。不用写媒体查询：min-height 自动兜住 */
  min-height: $content-min-height;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 标题区与两栏区之间要 24px：.content-inner 的 16px gap 再加这里 8px */
  margin-bottom: 8px;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &-actions {
    display: flex;
    gap: 8px;
  }

  // 全局 .page-title 里的颜色是写死的 #1f2329（值恰好等于
  // $color-text-primary），这里改成引用变量。类名是 .page-title
  // 而非 .page-header-title，拼不出 &-title，只能后代嵌套。
  // scoped 编译成 .page-header .page-title[data-v-x]，优先级
  // 高于全局的 .page-title
  .page-title {
    color: $color-text-primary;
  }

  // 同理，类名是 .page-subtitle 而非 .page-header-subtitle
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }

  // 副标题末尾的「首次审查，暂无趋势」。用主色，和前面那段灰色文字分开：
  // 那一段是「现在到了哪一步」的正文，这一句是「还没有东西可看」的提示，
  // 颜色不同，扫一眼就知道该读哪半句
  .page-subtitle-hint {
    color: $color-primary;
  }
}

/* 按钮基类。不用 Vant 的 van-button：设计稿上是 32px 高的小按钮，
   且这里只是空壳，Vant 按钮会带进额外样式需要覆盖 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  /* 两个按钮的文字都加粗。600 与页面其他加粗处
     （.page-title / 菜单高亮 / 用户名）保持一致 */
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  // 白底、灰边、深色字
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  // 蓝底白字，无边框
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: none;
  }

  /* 「手动审查」在途时禁用：整条链路上按钮的文字和外观都在，
     只是淡下去——淡一档比换成灰底更看得出「还是那颗按钮，暂时点不了」 */
  &:disabled {
    opacity: 0.6;
    cursor: default;
  }
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  gap: 16px;
  /* 可取走标题区、说明、热力图之外的高度，但设上限。
     不设 max-height 时它会撑满全部剩余空间，两栏显得过高。
     上限 48vh：比设计稿比例再收一点，窗口变高时也不会超过这个高度 */
  flex: 1;
  /* 这里刻意不写 min-height: 0。写了的话两栏区能被一直压到 0，
     卡片撞到 $card-min-height 下限后无处可去，只能溢出并压住
     下面的说明和热力图。留默认的 auto：两栏区不矮于卡片下限之和，
     压不下时整个内容区变高，交给 .content 滚动 */
  max-height: 48vh;
  min-height: $card-min-height;

  /* 两栏都参与 flex 分配，比例 7 : 4.5（约 700 : 450） */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;

    // 左栏两张卡片按 6:4 分配高度。
    // 注意右栏已改成 180:260，两栏内部的卡片边界不再对齐，
    // 只有整栏高度相等（由 .two-columns 的 align-items: stretch 保证）。
    // min-height 用 $card-min-height 而不是 0：0 时窗口一变矮卡片就
    // 被压成一条，内容看不清。给个下限后，高度先由比例分配，
    // 分到下限为止，剩下的部分交给 .content 滚动
    // 滚动不再挂在卡片上，改由 .card-body 承担，
    // 否则标题栏会跟着内容一起滚出卡片
    .project-card {
      flex: 230;
    }

    .review-card {
      flex: 200;
    }
  }

  /* 宽度改由 flex 比例决定，不再是固定 320px。
     注意这偏离 CLAUDE.md 第六点五节「右侧栏固定 320px」，是有意调整 */
  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    /* 参与 flex 分配后必须允许收缩，理由同左栏 */
    min-width: 0;

    .todo-card {
      flex: 180;
    }

    .node-card {
      flex: 260;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，先用占位文字，M1 未接后端。
   内边距不再整体挂在卡片上，而是分别挂在标题栏和内容区
   （见 .card-header / .card-body），标题栏底部的分割线才能顶到卡片左右边缘 */
.block {
  display: flex;
  flex-direction: column;
  /* 卡片自己不滚动：overflow: hidden 兜住圆角和内容，滚动交给
     .card-body，标题栏才能钉在卡片顶部不跟着滚。这个 overflow
     还有第二个作用——让卡片的自动最小高度变成 0（内容为 visible
     时自动最小高度才等于内容高度），卡片才压得下去 */
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  &--heatmap {
    min-height: 160px;
    /* 固定 160px，不参与伸缩。两栏区被 max-height 压矮后空出来的
       高度留在它下方，不允许被它吸收变高。
       写出来是为了不依赖 flex-grow 默认值 0 这个隐式行为 */
    flex: 0 0 auto;
  }
}

/* ---------- 卡片标题栏 ---------- */
/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   左右 padding 与 .card-body 一致，标题才和下方内容左对齐 */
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

/* 标题栏右侧按钮、表格「操作」列的按钮：只有文字和指针，没有按钮外观。
   不复用 .btn——那是页面级按钮，带高度、边框和圆角。
   「需要处理」卡片只有标题栏的「全部提醒」用这一档，
   行内的提醒条目仍然不可点（处理动作都在提醒页里做） */
.card-action,
.table-action {
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;

  /* 「刷新数据」请求期间禁用，防止连点叠出几个并发的全量请求。
     颜色换次色，让「暂时点不了」看得出来 */
  &:disabled {
    color: $color-text-disabled;
    cursor: default;
  }
}

/* ---------- 卡片内容区 ---------- */
.card-body {
  flex: 1;
  /* min-height: 0 不能省：不加的话自动最小高度等于内容高度，
     内容一多就把卡片顶高，overflow-y: auto 直接失效 */
  min-height: 0;
  // padding: 16px;
  /* 滚动只发生在内容区，标题栏留在原处 */
  overflow-y: auto;
}

/* ---------- 卡片内的表格（项目 / 审查记录，共用外观） ---------- */
/* 不用 table，改用 CSS Grid：表头行和数据行套用同一个列宽变量，
   「上下对齐」只取决于那一处，不会再出现两边各算一次宽度的情况。
   两张表只有列宽和表头对齐方式不同，其余声明合并成组选择器，
   免得各抄一份之后各自漂移 */
/* 最后一列比原先宽一档：这一列接上真实数据后要放得下「10月13日 09:02」，
   1fr 的位置只够「09:02」，带日期就会折成两行（同下面审查记录表第一列）。
   其余各列相应收一点，总和仍是 7.8fr */
$project-table-columns: 2fr 1fr 1.4fr 1.9fr 1.5fr;
/* 第一列比原先宽一档：接了真实数据后「时间」列要放得下「10月13日 09:02」，
   1fr 的位置只够「09:02」，带日期就会折成两行。
   其余各列相应收一点，总和仍是 6.8fr */
$review-table-columns: 1.4fr 1.3fr 0.8fr 0.9fr 1.6fr 0.8fr;

/* 两张表都要填满卡片内容区：三行平分的是「内容区高度减去表头」，
   不填满就没有余量可分，flex 也就无从分配。
   卡片高度是固定的（.block 的 overflow: hidden 让它不被内容撑开），
   所以分行结果只取决于卡片分到多高，和行里放什么无关 */
.project-table,
.review-table {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}

/* 表头行：浅灰底、左对齐 + 底部贯穿整卡的分割线。
   左对齐是必须的：表头文字要和下方数据行同一列的左边缘贴齐，
   居中的话文字左右留白随列宽变化，对不上数据那一列 */
.project-table-head,
.review-table-head {
  display: grid;
  align-items: center;
  column-gap: 12px;
  /* 表头固定占 36px，不许被三行挤矮 */
  flex: 0 0 auto;
  height: 36px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

/* 数据行。两张表只有颜色不同（在下面各自那条规则里），排布完全一致 */
.project-table-row,
.review-table-row {
  display: grid;
  align-items: center;
  column-gap: 12px;
  font-size: 13px;
  border-bottom: 1px solid $color-border;
  /* flex: 1 = 1 1 0%。basis 为 0 意味着余量全由 flex-grow 决定，
     行里文字多少都不改变分行结果。
     刻意不写 min-height: 0：自动最小高度等于内容高度，正好当窄屏的兜底
     ——那时 .card-body 变成 auto 高度、没有余量可分，
     靠它把行托在文字高度上，而不是塌成 0 */
  flex: 1;

  /* 第三行比前两行稍微高一点 */
  &:last-child {
    flex: 1.2;
  }
}

/* 列宽：两张表各自一套，但都只在这一处定义，表头行和数据行同时引用 */
.project-table-head,
.project-table-row {
  grid-template-columns: $project-table-columns;
}

.review-table-head,
.review-table-row {
  grid-template-columns: $review-table-columns;
}

/* 表格左右各内缩 16px，和 .card-header 里的标题左边缘对齐。
   内边距挂在首尾单元格上、不挂表格容器：挂外层会把表头灰底和行分割线
   一起内缩，而这两条要横贯整个卡片。
   表头行也要挂：表头文字左对齐后，首格少了这 16px 就会从卡片边缘起算，
   和下方数据行错开 16px */
.project-table-head,
.project-table-row,
.review-table-head,
.review-table-row {
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 两张表的最后一行都不画底边线：它下面紧挨着卡片下边框
   （.card-body 已无内边距），再画一条会叠成双线 */
.project-table-row:last-child,
.review-table-row:last-child {
  border-bottom: none;
}

/* 项目表：文字主色 */
.project-table-row {
  color: $color-text-primary;
}

/* 审查记录表：文字列整列灰色（只有「采集」和「操作」自带颜色） */
.review-table-row {
  color: $color-text-secondary;
}

/* 项目列第一行：项目名加粗，可点击进详情页。
   它是 button，要先把浏览器默认按钮外观抹掉，再按这行文字本来的
   样子重设——其中 font-size / font-family 必须显式继承：
   button 不继承父级字体，UA 会给一套自己的（13.33px 系统字体）。
   颜色默认跟其他列一样是主色黑，hover 才变蓝，「可点」这件事
   靠手型和变色一起提示，不用下划线——表格里一条下划线的文字
   会显得像页脚链接 */
.project-name {
  padding: 0;
  font-family: inherit;
  font-size: inherit;
  font-weight: 600;
  line-height: 18px;
  /* 按钮文字默认居中，这里要左对齐，才和其他行的文字同一起点 */
  text-align: left;
  color: $color-text-primary;
  background: transparent;
  border: none;
  cursor: pointer;
  /* 只过渡 color：cursor 是瞬间切换的属性，写进 transition 没有意义 */
  transition: color 0.15s;

  &:hover {
    color: $color-primary;
  }
}

/* 「已停用」小标签，跟在项目名后面。用次色描边 + 浅底，
   和「判断」列的文字区分开：那一列是状态描述，这一格是提醒
   「这个项目已经不在监控里了」 */
.project-off-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 16px;
  color: $color-text-secondary;
  background: $color-bg-th;
  border: 1px solid $color-border;
  border-radius: 3px;
  vertical-align: 1px;
}

/* 停用项目的整行灰度。只压文字色，不动背景和边框——
   整行铺一块灰底会在表格里显得像「选中的行」。
   百分比也跟着淡下去：它和项目名描述的是同一个项目，一边灰一边黑会割裂 */
.project-table-row--disabled {
  .project-name,
  .progress-text {
    color: $color-text-secondary;
  }
}

/* 项目列第二行：「分支 · 短 sha」，小字灰色。
   两段同一个大小、同一个颜色——它们讲的是同一件事（当前在哪条线的哪个点），
   不再像上一版那样只显示分支。
   字号 12px、行高 16px：行高和上一版一样，这一列的占位不变，
   项目名那一行不会因为这里变高而被挤压 */
.project-branch {
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 「判断」列下方的「N 条待处理」。挂在同一格里而不是新增一列：
   移动端精简列按列号定位（见文件末尾那一档） */
.project-reminder-count {
  margin-top: 2px;
  font-size: 11px;
  line-height: 14px;
  color: $color-text-secondary;
}

/* 圆点 + 文字标签：项目表的「判断」列（.status）和审查记录表的
   「采集」列（.collect）共用同一套几何，只有颜色后缀不同 */
.status,
.collect {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* 后缀直接来自 mock 数据的枚举值。
   颜色只在这些规则里各写一次：文字继承 color，圆点取 currentColor，
   两者不会出现只改了一边的情况 */
.status--on-track,
.collect--success {
  color: $color-success;
}

.status--collect-failed,
.collect--failed {
  color: $color-danger;
}

/* 「判断」列五档：正常 / 有风险 / AI 不可用 / 采集失败 / 已停用。
   颜色和文案同时表达，不只靠颜色（可访问性）。
   采集失败复用上面那条 danger；已停用用次色——项目不在监控里，
   不该被染成任何「健康」色 */
.status--normal {
  color: $color-success;
}

.status--ai-unavailable,
.status--risk {
  color: $color-warning;
}

.status--disabled {
  color: $color-text-secondary;
}

/* 三处圆点几何完全一样，只有颜色来源不同，所以拆成两条规则：
   上一条管形状，下一条管颜色 */
.status-dot,
.collect-dot,
.todo-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

/* currentColor：跟随 .status--* / .collect--* 设的文字色。
   .todo-dot 不在这条里：它旁边是主色的标题，圆点颜色和文字不同色，
   取 currentColor 会跟着标题变黑，只能自己定色 */
.status-dot,
.collect-dot {
  background: currentColor;
}

/* 下一节点列：中间点和日期灰色，节点名沿用行的 $color-text-primary */
.milestone-date {
  color: $color-text-secondary;
}

/* 最后审查列整列灰色。
   网格版里这个类名挂在行内的 div 上，不再是 td，和 .project-table-row
   不是同一个元素，直接平铺写就行（table 版需要嵌一层压优先级） */
.review-time {
  color: $color-text-secondary;
}

/* 项目表里「没有值」的那两格（下一节点 / 最后审查）显示破折号时用次色。
   破折号跟真实数据一样黑的话，扫一眼分不出哪列有值。
   计划完成不在此列：它由后端算好、恒为数字（没任务时是 0），不存在空值 */
.project-placeholder {
  color: $color-text-secondary;
}

/* 行末箭头只在移动端的精简列里出现（见文件末尾那一档）。
   桌面那张五列表不需要「这一行可点」的提示——项目名自己就是可点的，
   再挂一个箭头是多余的信号 */
.project-row-arrow {
  display: none;
}

/* 「进度判断」列。没结论（没评估过、老库里的行为空）时是一个破折号，
   用 $color-text-disabled —— 一眼能看出这格是「还没有值」而不是一个真的判断 */
.review-verdict {
  color: $color-text-disabled;
}

/* 结论只换文字颜色，不加底色。颜色档与 script 的 AI_STATUS_LEVEL 一一对应，
   色值全部来自 variables.scss：和「采集」列的圆点用同一套语义色 */
.verdict--success {
  color: $color-success;
}

.verdict--warning {
  color: $color-warning;
}

.verdict--danger {
  color: $color-danger;
}

.verdict--primary {
  color: $color-primary;
}

.verdict--default {
  color: $color-text-secondary;
}


/* 卡片的三种非数据状态：加载中 / 请求失败 / 空。
   项目、审查记录、本周节点三张卡片共用——三处的位置、字号、颜色都一样，
   没有第二种外观。类名里的 project 是历史包袱（原先只有项目卡片用），
   要改名的话得连 OverviewView.spec.ts 里的选择器一起改。
   和数据区互斥，所以没必要撑满高度——它就是个贴着
   内容区左上角的普通块。
   内边距挂在这里而不是 .card-body：后者要兜住表格那条横贯整卡的
   表头底线，不能有内边距（见 .card-body 里注释掉的那行） */
.project-state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 失败态的文案是接口给的中文原文（「repoPath 已存在」这类），
   不是固定字符串，所以只改颜色不改成别的话术 */
.project-state--error {
  color: $color-danger;
}

.project-state--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  text-align: center;
}

/* 计划完成列：只有百分比 */
.progress {
  display: flex;
  align-items: center;
}

.progress-text {
  font-size: 13px;
  color: $color-text-primary;
}

/* ---------- 需要处理卡片 ---------- */
/* 每条提醒的高度由内容定，条数多了在 .card-body 里滚（桌面卡片高度固定），
   整页不会被撑破 */
.todo-item {
  /* 上下 12px 是行内留白，左右 16px 和 .card-header 里的标题左边缘对齐。
     高度由内容定，不再像假数据时期那样撑到内容区的一半：
     提醒有 0~4 条不等，按条数铺满会让只有一条时整行空得离谱；
     条数多时超出内容区，由 .card-body 的 overflow-y: auto 接管滚动，
     卡片本身的高度仍由右栏的 180:260 定死，整页不会被撑破 */
  padding: 12px 16px;
  /* 下面那条分割线要绝对定位到行的上边缘 */
  position: relative;

  /* 行与行之间的分割线，最后一行没有（& + & 只命中非首行，末行之后
     没有兄弟节点）。用伪元素画而不是 border-bottom：border 会把每行
     顶高 1px，行数一多累积起来就是一条肉眼可见的偏差，绝对定位不占高度。
     左右各内缩 16px，两端不顶到卡片边缘 */
  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 16px;
    left: 16px;
    height: 1px;
    background: $color-border;
  }
}

/* 标题行：圆点 + 标题 */
.todo-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 圆点颜色只看严重程度，和标题颜色无关，所以两处各写一次 */
.todo-dot--danger {
  background: $color-danger;
}

.todo-dot--warning {
  background: $color-warning;
}

/* 提示文字。左缩进 12px = 圆点 6px + .todo-title 的 gap 6px，
   正好和标题文字的左边缘对齐。改圆点尺寸时这里要跟着改 */
.todo-hint {
  margin-left: 12px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
  /* 和标题之间隔 4px，和本周节点卡片里「标题 + 说明」的间距一致 */
  margin-top: 4px;
}

/* 没有提醒时的一行小字，居中显示。
   height: 100% 能解析成像素的前提是 .card-body 高度确定——卡片高度由外层
   两栏的 flex 比例定死，所以成立。窄屏（≤ $breakpoint-lg）卡片改由内容
   撑开，百分比失去参照，退回内容高度 + 上下 padding，
   那时这行字贴着顶部，不再居中也无妨：整页是滚动的，视觉上不突兀 */
.todo-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 16px;
  font-size: 12px;
  text-align: center;
  color: $color-text-secondary;
}

/* ---------- 本周节点卡片（时间线） ---------- */
/* 竖线颜色。设计稿上给的是 $color-primary-light，但那个值 (#ecf3ff)
   在白底上画 2px 线几乎看不出深浅，成了「没有线」。这里取主色 30% 的一档，
   是白底上看得出、又不抢圆点的最小值。想用回原值只改这一行 */
$timeline-line-color: rgba($color-primary, 0.3);
/* 时间线几何。圆点 6px，标题行高 18px，圆点在这一行里垂直居中，
   圆心距条目顶端 9px。竖线的起止、圆点的位置都以这个圆心量，
   所以单独起个名字，改标题行高时三者一起走 */
$timeline-dot-size: 6px;
$timeline-title-line-height: 18px;
$timeline-dot-center: $timeline-title-line-height * 0.5;

/* 超过 10 条时滚动区的高度上限，按 4 条算：
   一条 = 标题行 18px + 4px + 两行说明各 16px（中间还夹 4px）= 58px，
   4 条再加 3 个 16px 的条目间距 = 280px。
   含时间线上下各 16px 的内边距（全局 box-sizing: border-box），
   所以实际露出约 3 条半，落在「3～4 条」之间。
   改标题行高或条目间距时这个数要跟着重算 */
$timeline-cap-height: 280px;

/* 内容区改成竖向 flex：下面是「滚动区 + 出口行」两段，
   出口行要固定在下沿、不跟着滚（同 GitView 的 .commit-card .card-body）。
   ≤10 条时这层没有实际作用——只有 .timeline 一个孩子，高度就是内容高度 */
.node-card .card-body {
  display: flex;
  flex-direction: column;
}

/* 内边距挂在这里而不是 .card-body：挂外层会把滚动区域一起缩进，
   竖线滚到两端时到不了卡片边缘。
   flex: 0 0 auto：基态是「高度按内容」，在内容区里不参与伸缩
   （超过 10 条时由下面那条改成可收缩） */
.timeline {
  flex: 0 0 auto;
  padding: 16px;
}

/* 超过 10 条（见 script 的 hasMore）：给滚动区限高，内部滚动，
   让出口行固定贴在卡片底部。

   flex: 1 1 auto 而不是写死高度：桌面布局里这张卡片的高度由右栏的 180:260
   定死，内容区比 $timeline-cap-height 还矮时，让滚动区跟着缩到「剩下多少算
   多少」（min-height: 0 是能收缩的前提），出口行才贴得住卡片底部。
   窄屏（≤ $breakpoint-lg）下卡片高度交还内容，那时 max-height 才是真正
   生效的那条：内容再多也只长到 280px，多出来的自己滚 */
.timeline--capped {
  flex: 1 1 auto;
  min-height: 0;
  max-height: $timeline-cap-height;
  overflow-y: auto;
}

/* 出口行：整行可点，跳计划页。
   button 而不是 div + @click：只有 button 自带键盘焦点和回车触发，
   不用自己补 tabindex 和 keydown（同项目表里的项目名）。
   分割线用 border-top 而不是伪元素：这是内容区里一行实打实的内容，
   不是绝对定位的装饰，没必要脱开文档流 */
.timeline-more {
  flex: 0 0 auto;
  /* 左右 16px = .timeline 的内边距，文字才和上方条目标题同一起点。
     上下 8px 让这一行有 44px 上下的可点高度（触控目标 ≥ 44px） */
  padding: 8px 16px;
  font-size: 12px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  /* 按钮文字默认居中，这里要左对齐才和上方条目标题对齐 */
  text-align: left;
  color: $color-primary;
  background: transparent;
  border: none;
  border-top: 1px solid $color-border;
  cursor: pointer;
}

.timeline-item {
  display: flex;
  gap: 8px;

  /* 条目之间留 16px。用 margin 而不是给 .timeline 加 gap，
     是为了让竖线能确定「穿过这段间距」要伸多少（见下面的 bottom） */
  & + & {
    margin-top: 16px;
  }
}

/* 左侧标记区：只放竖线和圆点，宽度固定。flex 的 align-items 默认
   stretch，所以它的高度等于条目内容高度，竖线才有完整的高度可以量 */
.timeline-marker {
  position: relative;
  flex: 0 0 auto;
  width: 16px;
}

/* 竖线。整条贯穿标记区，并向下多伸 16px 穿过条目间距，正好接到
   下一条的顶端；下一条从自己的顶端接着画。两根首尾相接，
   看上去就是一根从第一个圆点连到最后一个圆点的线 */
.timeline-marker::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: -16px;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  background: $timeline-line-color;
}

/* 第一个圆点上方不画线 */
.timeline-item:first-child .timeline-marker::before {
  top: $timeline-dot-center;
}

/* 最后一个圆点下方不画线：bottom 从下往上量（100% - 9px），
   线的下沿落在距顶端 9px 的圆心处。只有一条时上一条规则同时生效，
   线的上下沿都在 9px 处，高度 0，自动不可见 */
.timeline-item:last-child .timeline-marker::before {
  bottom: calc(100% - #{$timeline-dot-center});
}

/* 圆点是标记区的第一个子元素，竖线是它的 ::before，
   所以圆点画在竖线之上；圆点自带底色，交接处看不出接头 */
.timeline-dot {
  position: absolute;
  /* 圆心在 9px 处，往上退半个圆点 */
  top: $timeline-dot-center - $timeline-dot-size * 0.5;
  left: 50%;
  width: $timeline-dot-size;
  height: $timeline-dot-size;
  transform: translateX(-50%);
  background: $color-timeline-dot;
  border-radius: 50%;
}

.timeline-content {
  flex: 1;
  /* 不能省：右栏本来就窄，这条线内容又长，
     不加的话这一列撑破卡片宽度、把竖线挤扁 */
  min-width: 0;
}

.timeline-title {
  /* 标题和下面第一行说明之间 4px。两段间距不一样，
     所以没用 flex 的 gap（gap 只能给一个值），直接各写各的 */
  margin-bottom: 4px;
  font-size: 13px;
  font-weight: 600;
  line-height: $timeline-title-line-height;
  color: $color-text-primary;
}

/* 两行灰色说明共用一条规则：仓库 · 任务/里程碑 · 状态，以及日期 */
.timeline-meta {
  font-size: 11px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 两行说明是一组，之间只留 2px，比标题那段的 4px 紧，
   读起来「标题 + 一组说明」的两层结构才立得住 */
.timeline-meta + .timeline-meta {
  margin-top: 4px;
}

/* ---------- 近 14 天活动卡片（热力图） ---------- */
/* 15 列：仓库名固定 120px + 14 个日期各 1fr。
   表头行和下面的每一行共用这一套，列对齐只取决于这一处 */
$heatmap-columns: 120px repeat(14, 1fr);

/* 行高和间距都固定：项目名过长时只省略，不换行撑高某一行，
   否则后面的行会跟着错位 */
$heatmap-cell-height: 20px;
$heatmap-gap: 4px;
$heatmap-head-height: 16px;

/* 卡片内最多露出表头 + 3 行项目，第 4 行起在 .heatmap-scroll 里滚动。
   项目数由用户决定，铺开多少行会把总览页撑长，所以给一个固定上限 */
$heatmap-visible-rows: 3;

/* 内边距挂在这里而不是 .card-body：热力图不是通栏表格，四周要留白，
   但卡片底部那行说明也该落在这圈留白里 */
.heatmap {
  padding: 12px 16px;
}

/* 表头 + 3 行的高度。滚动发生在这里，底部说明和图例不跟着滚走 */
.heatmap-scroll {
  max-height: calc(
    #{$heatmap-head-height} + #{$heatmap-visible-rows} * (#{$heatmap-cell-height} + #{$heatmap-gap})
  );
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

.heatmap-grid {
  display: grid;
  grid-template-columns: $heatmap-columns;
  /* 方块之间 4px，行间同样 4px，三行方块才是一组而不是三片 */
  gap: $heatmap-gap;
}

/* 左上角格：只有月份文字，没有方块。
   表头吸顶：项目多到要滚动时，14 列的日期仍然看得见，
   否则滚到下面几行就分不清哪一列是哪天了 */
.heatmap-month,
.heatmap-day {
  position: sticky;
  top: 0;
  z-index: 1;
  font-size: 12px;
  line-height: $heatmap-head-height;
  color: $color-text-secondary;
  background: $color-bg-page;
}

/* 日期水平居中；月份是仓库名那一列的标签，跟着仓库名左对齐 */
.heatmap-day {
  text-align: center;
}

/* 仓库名。定高 + 单行省略：名字再长也不改行高，14 列才能逐行对齐。
   完整名字挂在 title 上（模板里绑定的 row.project_name） */
.heatmap-repo {
  height: $heatmap-cell-height;
  padding-right: 8px;
  overflow: hidden;
  font-size: 13px;
  line-height: $heatmap-cell-height;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 活动方块。宽度由列宽给（1fr），这里只定高度和圆角 */
.heatmap-cell {
  height: $heatmap-cell-height;
  border-radius: 2px;
}

/* 四档底色。方块和图例小色块共用这四个类，颜色只写一遍；
   色值统一在 variables.scss 里定义 */
.heat-level--none {
  background: $color-heat-none;
}

.heat-level--low {
  background: $color-heat-low;
}

.heat-level--mid {
  background: $color-heat-mid;
}

.heat-level--high {
  background: $color-heat-high;
}

/* 底部一行：左边说明、右边图例，两端对齐 */
.heatmap-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 和上方表格之间留 12px */
  margin-top: 12px;
  gap: 16px;
}

.heatmap-note,
.heatmap-legend-text {
  font-size: 12px;
  color: $color-text-secondary;
}

.heatmap-legend {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 图例小色块。底色来自上面的 .heat-level--*，这里只管形状 */
.heatmap-swatch {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border-radius: 2px;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃「两栏等高 + 卡片内滚动」 ---------- */
/* 默认是「固定视口 + 两栏等高 + 卡片内滚动」的仪表盘形态。窄屏下两栏
   并排会把卡片压得又窄又扁，改成上下堆叠、高度由内容撑开，
   滚动交给整个页面（.layout / .content 的配合见 MainLayout）。
   这些选择器与默认规则的优先级相同，靠源码顺序在后覆盖 */
@media (max-width: $breakpoint-lg) {
  /* 高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系 */
  .content-inner {
    height: auto;
    min-height: 0;
  }

  .two-columns {
    /* 放弃「可伸缩 + 高度上限」与等高两栏 */
    flex: none;
    max-height: none;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }

    // 四张卡片去掉 6:4 / 180:260 的高度比例，改由内容撑高。
    // 下限沿用默认的 $card-min-height，不再单独覆盖
    .left-column .project-card,
    .left-column .review-card,
    .right-column .todo-card,
    .right-column .node-card {
      flex: none;
      height: auto;
      /* 撤掉 .block 的 overflow: hidden：卡片高度交给内容，
         不再需要裁切。滚动随之也不会发生在 .card-body 里
         （它没有确定高度，overflow-y: auto 不会生效） */
      overflow: visible;
    }

    /* 「需要处理」是这一档里唯一条数不由页面控制的卡片：
       提醒有几条取决于项目状态，可能十几条。整页滚动时全铺出来
       会把下面两张卡片推到很远，所以单独给内容区一个上限，
       超出部分在卡片内部滚。桌面那档不用写——卡片高度本来就固定，
       .card-body 的 overflow-y: auto 已经在生效 */
    .right-column .todo-card .card-body {
      max-height: 280px;
      overflow-y: auto;
    }
  }
}

/* ---------- 移动端（≤ $breakpoint-md）：项目表改精简列 ---------- */
/* 桌面那张五列表在 375px 宽的屏上每列只剩几十像素，项目名会折行，
   后几列的破折号也排得零零散散。这一档按 CLAUDE.md 第六点五节改成
   「隐藏表头 + 只留关键列」，不做成卡片——数据表转成卡片后，
   一屏能看的行数掉太多。

   两张表都在这一档里：项目表在上，审查记录表在下半段 */
@media (max-width: $breakpoint-md) {
  /* 表头整条去掉。精简列之后列宽不再由表头定义，
     留着也只剩「项目 / 分支」这种和实际内容对不上的标签 */
  .project-table-head {
    display: none;
  }

  /* 分支收起来（桌面上是项目名下面那行小字），
     下一节点、最后审查两列整体不参与移动端。
     后两列只能按 :nth-child 定位，不能按 .project-placeholder 收：
     那个类名是「这一格没值」时才挂上的，有值的行拿不到它，
     按类名收会漏掉那些行 */
  .project-branch,
  .project-table-row > div:nth-child(4),
  .project-table-row > div:nth-child(5) {
    display: none;
  }

  /* 行从网格改成横向 flex，两端对齐、内容垂直居中 */
  .project-table-row,
  /* :last-child 必须一起写：上面那条 flex: 1.2 多一个伪类，
     优先级高于单类，不覆盖的话最后一行会被拉高成 1fr */
  .project-table-row:last-child {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    /* 定高 56px，不让内容撑：一行一个触控目标（CLAUDE.md 第六点五节
       要求 ≥ 44px），且行高一致，扫一列时不会参差。
       flex: 0 0 auto 同时压掉两个基准——basis 用 height 的值 56px，
       grow 为 0，行不再去分卡片里可能存在的富余高度 */
    flex: 0 0 auto;
    height: 56px;
    /* 「整行可点」那一层的定位参照，见下面 .project-name::after */
    position: relative;
  }

  /* 「判断」贴着项目名留在左半边；「计划完成」推到底部右端。
     单靠 space-between 会把四个元素摊成 0/33/66/100% 四档，
     百分比数字会悬在中间、和右边的箭头之间空出难看的一块。
     改用 auto 外边距：富余空间全被它吃掉，justify-content 不再参与分配 */
  .project-table-row > div:nth-child(3) {
    margin-left: auto;
    text-align: right;
  }

  /* 行末箭头。只有一个字符，不参与伸缩，颜色用次色——
     它提示「这一行能点进去」，但不该和项目名抢眼 */
  .project-row-arrow {
    display: block;
    flex: 0 0 auto;
    /* 行高 1：箭头本身是符号，不跟着 13px 的行高撑出额外高度 */
    font-size: 14px;
    line-height: 1;
    color: $color-text-secondary;
  }

  /* 整行可点。没有在模板里给行加 @click：那会连桌面一起变成可点，
     而桌面上点「判断」那一格不该跳页（那一行有五列，
     点哪一格算点这一行的意图并不成立）。
     改成让项目名这颗按钮的伪元素铺满整行——点击最终落到同一个 button，
     键盘焦点和回车触发都还在，也不用另补 tabindex 和 keydown
     （理由见模板里 .project-name 上面那段注解）。
     铺满之后右侧的百分比和箭头都在它下面，而两者本来也不可点 */
  .project-name::after {
    content: '';
    position: absolute;
    /* 四边贴住 .project-table-row：行是定位元素，中间那层 div 是 static，
       不构成参照 */
    inset: 0;
  }

  /* ---------- 审查记录表：同一档里做精简列 ---------- */
  /* 只留 时间 / 采集 / 进度判断。桌面那张六列表的后三格（项目、方式、操作）
     在 375px 上各自只剩几十像素，留着只会把时间挤到折行 */

  /* 表头整条去掉，理由同项目表 */
  .review-table-head {
    display: none;
  }

  /* 项目这一列 M1 只跑单项目，几行全是同一个项目名，没有信息量；
     方式这一列恒为「定时」（见 script 的 REVIEW_MODE），也是同样的空转。
     这两格都挨着行首，前面没有 v-if 元素，:nth-child 的下标是稳的 */
  .review-table-row > div:nth-child(2),
  .review-table-row > div:nth-child(3) {
    display: none;
  }

  /* 操作那一格按 :last-child 收，不写 :nth-child(6)。
     模板里它前面恰好是 时间/项目/方式/采集/进度判断 五格，第六个正好是它，
     但只要任何一格带上 v-if，下标就整体错位——上一版正是这么错的：
     失败行多出一个失败原因格，第六格变成了原因格，操作格滑到第七格没被隐藏，
     于是失败行底下多出一颗「原因」按钮，三列的对齐也一起被顶掉 */
  .review-table-row > div:last-child {
    display: none;
  }

  /* 行用 grid，不用 flex。
     三格的宽度必须由列定义、而不是由各自的内容撑：flex 里
     「时间」「采集」的宽度各看各的内容，行与行一不一样，
     三列就左边、右边都对不上——这正是这一版要修的对齐问题。
     grid 里 auto auto 1fr 是行与行共用的一套轨道，
     第二行的「采集」永远起在第一行同一个 x 上。
     第三格 1fr 吃掉剩余宽度并贴右端，四行的「进度判断」右边缘齐平。

     :last-child 必须一起写：上面那条 flex: 1.2 多一个伪类，
     优先级高于单类，不覆盖的话最后一行会被拉高 */
  .review-table-row,
  .review-table-row:last-child {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    align-items: center;
    column-gap: 12px;
    /* 下限 56px，一个触控目标的高度（CLAUDE.md 第六点五节要求 ≥ 44px）。
       行只有一行内容，padding 只是给 56px 里的文字留上下余量 */
    min-height: 56px;
    padding: 12px 0;
    flex: 0 0 auto;
  }

  /* 「进度判断」落在第三列。1fr 已经把它推到最右，这里只把文字也右对齐 */
  .review-table-row > div:nth-child(5) {
    text-align: right;
    /* 这一格右边没有别的格子了，但共用那条 `> :last-child` 的
       16px 右内边距落在隐藏的操作格上，不补的话文字顶到卡片右边缘 */
    padding-right: 16px;
  }
}
</style>

<!-- Toast 是 teleport 到 body 上的，scoped 选择器够不着它，所以这一段不写 scoped。
     外观和 GitView 的 .review-toast、提醒页的 .reminder-toast 一致：
     白底、细边框、主文字色 -->
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.overview-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};
  --van-toast-loading-icon-color: #{$color-primary};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}
</style>
