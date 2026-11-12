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
          <!-- M1 未接后端，暂不绑定点击事件 -->
          <button type="button" class="btn btn--primary">手动审查</button>
        </div>
      </div>

      <!-- 第二行：副标题 -->
      <p class="page-subtitle">
        <!-- 跟着项目表格走同一套三态判断 -->
        <template v-if="loading">正在加载项目...</template>
        <template v-else-if="error">项目列表暂时不可用。</template>
        <template v-else>{{ projects.length }} 个项目正在监控。</template>最近一次定时审查：今天 09:02。<span
          v-if="isFirstReview"
          class="page-subtitle-hint"
        > · 首次审查，暂无趋势</span>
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
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">打开项目列表</button>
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

              <div
                v-for="project in projects"
                :key="project.id"
                class="project-table-row"
              >
                <div>
                  <!-- 项目名可点，进详情页（/projects/:id） -->
                  <button type="button" class="project-name" @click="goDetail(project.id)">
                    {{ project.name }}
                  </button>
                  <!-- 第二行「分支 · 短 sha」。两个值来自同一条快照：
                       从来没审查过时只有分支，不补破折号——分支本身已经把
                       这一格填上了，再挂一个破折号像是本来该有 HEAD 却没采到
                       （同「下一节点」那列的处理）。
                       中间那个点写在 span 里面，和分支之间不能换行，
                       理由同下面 milestone-date 那段 -->
                  <div class="project-branch">
                    {{ project.branch }}<span
                      v-if="project.latest_head !== null"
                    > · {{ shortHead(project.latest_head) }}</span>
                  </div>
                </div>
                <div>
                  <span class="status" :class="`status--${judgeLevel(project.enabled)}`">
                    <span class="status-dot"></span>
                    {{ judgeText[judgeLevel(project.enabled)] }}
                  </span>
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
                    {{ project.next_milestone }}<span
                      v-if="project.next_milestone_due_date !== null"
                      class="milestone-date"
                    > · {{ formatDueDate(project.next_milestone_due_date) }}</span>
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
            <button type="button" class="card-action">全部记录</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 表格」排优先级，同项目卡片。
                 数据源是 GET /api/projects/:id/snapshots（最近 5 条，见 script 的
                 loadReviews）——不是 reviews 表：M1 还没写入 reviews，
                 这一列说的是每次采集本身成没成 -->
            <div v-if="reviewsLoading" class="project-state">加载中...</div>
            <div v-else-if="reviewsError" class="project-state project-state--error">
              {{ reviewsError }}
            </div>
            <div v-else-if="snapshots.length === 0" class="project-state">
              还没有审查记录
            </div>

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

              <div
                v-for="review in reviewRows"
                :key="review.id"
                class="review-table-row"
              >
                <div>{{ review.time }}</div>
                <div>{{ review.project }}</div>
                <div>{{ review.mode }}</div>
                <div>
                  <span class="collect" :class="`collect--${review.collect}`">
                    <span class="collect-dot"></span>
                    {{ review.collectText }}
                  </span>
                </div>
                <div class="review-verdict">{{ review.verdict }}</div>
                <!-- 失败原因摘要。两端都不显示（见 style 里的 .review-error），
                     元素先留着。位置仍然要卡在「进度判断」之后、「操作」之前，
                     不放到行尾：放到行尾的话最后一位就成了它，上面那条
                     `> :last-child` 的 16px 右内边距会从操作列转到它身上——
                     而桌面正是靠那条把操作按钮和卡片右边缘分开的 -->
                <div v-if="review.error" class="review-error">{{ review.error }}</div>
                <div>
                  <!-- M1 未接后端，暂不绑定点击事件：success 要看的报告页、
                       failed 要看的失败原因，两处都还没有落脚的地方 -->
                  <button type="button" class="table-action">{{ review.action }}</button>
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
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 列表」排优先级，同其他卡片。
                 数据来自 GET /api/projects/:id/reminders 的 pending：待处理提醒
                 每次现算、不落表；这里不展示已处理列表。 -->
            <div v-if="remindersLoading" class="project-state">加载中...</div>
            <div
              v-else-if="remindersError"
              class="project-state project-state--error"
            >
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
                  <span
                    class="todo-dot"
                    :class="`todo-dot--${reminder.level}`"
                  ></span>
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
            <button type="button" class="card-action">查看计划</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 时间线」排优先级，同项目卡片 -->
            <div v-if="nodesLoading || loading" class="project-state">加载中...</div>
            <div v-else-if="nodesError" class="project-state project-state--error">
              {{ nodesError }}
            </div>
            <div v-else-if="nodes.length === 0" class="project-state project-state--empty">本周暂无节点</div>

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
      完成率来自任务权重与人工验收；Git 提交只用于说明发生了哪些改动。仓库采集失败时，系统不会生成新的进度判断。
    </NoteTip>

    <!-- 热力图 -->
    <section class="block block--heatmap">
      <header class="card-header">
        <h2 class="card-title">近 14 天活动</h2>
        <button type="button" class="card-action">查看审查记录</button>
      </header>
      <div class="card-body">
        <!-- 四种状态互斥，按「加载 → 失败 → 空 → 网格」排优先级，同其他卡片。
             数据来自 GET /api/heatmap：days 是所有项目共用的日期轴，
             projects 一行一个启用中的项目，row.activities 和 days 下标一一对应 -->
        <div v-if="heatmapLoading" class="project-state">加载中...</div>
        <div v-else-if="heatmapError" class="project-state project-state--error">
          {{ heatmapError }}
        </div>
        <div v-else-if="heatmapProjects.length === 0" class="project-state">
          暂无活动数据
        </div>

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
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getHeatmap, type HeatmapProject } from '@/api/heatmap'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getProjectsOverview, type OverviewItem } from '@/api/projects'
import { getReminders, type Reminder } from '@/api/reminders'
import { getSnapshots, type Snapshot } from '@/api/snapshots'
import { getTasks, type Task } from '@/api/tasks'
import NoteTip from '@/components/common/NoteTip.vue'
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

/* loading / error 同时被副标题和项目表格使用，有意共用同一份状态，
   保证两处显示一致。不要为其中一处单独维护第二套状态 */
const loading = ref(true)
const error = ref('')

/* loading 初值给 true、不给 false：请求在 onMounted 里发，而组件挂载后
   到数据回来之前会先渲染一次。初值给 false 的话，那一次渲染会先闪一下
   「还没有项目」再跳到表格 */
onMounted(async () => {
  try {
    projects.value = await getProjectsOverview()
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
})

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
    projects.value.length > 0 &&
    Math.max(...projects.value.map((item) => item.review_count)) <= 1,
)

/* 「判断」列的取值。enabled 是 SQLite 的 INTEGER 而不是布尔
   （SQLite 没有布尔类型），只有 1 算启用。
   两档暂时都用灰色圆点——真正的进度判断（按计划 / 采集失败）
   要等审查接口，那时候再给这两档分色 */
type JudgeLevel = 'enabled' | 'disabled'

/* 界面映射中文（CLAUDE.md 铁律 10）。
   键名同时用于 .status--<level> 的类名后缀 */
const judgeText: Record<JudgeLevel, string> = {
  enabled: '启用',
  disabled: '停用',
}

function judgeLevel(enabled: number): JudgeLevel {
  return enabled === 1 ? 'enabled' : 'disabled'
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
const project = computed(
  () => projects.value.find((item) => item.id === projectId.value) ?? null,
)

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

/* ---------- 审查记录卡片：接 GET /api/projects/:id/snapshots ---------- */
/* 只取最近 5 条：这一张是总览上的缩略，完整历史在 Git 审查页（那边取 10 条） */
const REVIEW_LIMIT = 3

/* 触发方式。快照表里没有这一列，reviews 表的 trigger_type 这一阶段也还没写入，
   所以这里恒为「定时」是 M1 的占位。
   注意它和当下的事实是矛盾的：M1 的审查只有「手动审查」一个入口，
   产生的记录其实都是手动触发的。等 reviews 表写入了再换成真实值
   ——Git 审查页对同一件事是留空显示破折号（见那边的 ReviewRow.trigger），
   两页取舍不同是知道的账 */
const REVIEW_MODE = '定时'

const snapshots = ref<Snapshot[]>([])

/* 和项目卡片、本周节点卡片各用一套状态，不共用：
   三个请求是三条独立的失败路径，快照取不到不该把另外两张卡片一起变成错误文字。
   loading 初值给 true、不给 false，理由同上面那个 loading
   ——组件挂载后会先渲染一次，初值给 false 会闪一下「还没有审查记录」 */
const reviewsLoading = ref(true)
const reviewsError = ref('')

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

interface ReviewRow {
  /* 快照主键，用来当 v-for 的 key：时间可能重复（同一秒内连点两次审查），
     不能拿它当标识 */
  id: number
  time: string
  /* 项目名。M1 只跑单项目，六列都指向同一个项目，值取 projects 列表里
     id=1 那条；项目列表还没回来、或者没有这一条时给破折号，不填空串——
     那一列是个独立的格子，空着看不出是「没有数据」还是这一列本来就留空 */
  project: string
  mode: string
  collect: CollectLevel
  collectText: string
  /* 进度判断来自 reviews 表的 AI 评估，M3 才写入，这一阶段恒为破折号。
     不写「未生成」这类文案：现在连评估都还没跑过，说「未生成」
     像是本来该有一份却没生成 */
  verdict: string
  /* 采集失败的原因（snapshots.error_message），只在移动端的精简列里
     以第二行显示（见 style 里那一档）。成功行给 null——那一行没有
     「失败原因」可说，给空串会在行里多出一个空 div，
     把「失败行才有第二行」这件事从样式问题变成结构问题 */
  error: string | null
  action: string
}

const reviewRows = computed<ReviewRow[]>(() =>
  snapshots.value.map((snapshot) => {
    const at = parseUtc(snapshot.created_at)
    return {
      id: snapshot.id,
      time: at === null ? '—' : formatReviewTime(at, projectTimezone.value),
      project: project.value?.name ?? '—',
      mode: REVIEW_MODE,
      collect: snapshot.status === 'success' ? 'success' : 'failed',
      collectText: collectText[snapshot.status] ?? snapshot.status,
      verdict: '—',
      /* 判据和上面 collect 那一行同一处：只有 success 算采集成功，
         其余一律算失败（前端不替后端保证只有这两个值）。
         这样「标红的那一行」和「有第二行失败原因的那一行」永远是同一批——
         两处各写各的判断，将来多出一种状态就会错开 */
      error: snapshot.status === 'success' ? null : snapshot.error_message,
      action: snapshot.status === 'failed' ? '原因' : '报告',
    }
  }),
)

/* 快照和项目列表并发取，不互相等：项目名要等 projects 回来才有值，
   但项目列表失败时这一列显示破折号，比整张表跟着变成错误文字要好 */
async function loadReviews(): Promise<void> {
  reviewsLoading.value = true
  try {
    snapshots.value = await getSnapshots(projectId.value, REVIEW_LIMIT)
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    reviewsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态 */
    reviewsLoading.value = false
  }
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
    reminders.value = (
      await getReminders(projectId.value, { status: 'pending' })
    ).reminders
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    remindersError.value = err instanceof Error ? err.message : String(err)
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

/* 出口行整行跳计划页。写成具名函数而不是内联 @click="router.push(...)"，
   理由同 goAddProject */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: projectId.value } })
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

/* 当前项目变了，三张跟着项目走的卡片一起重取。
   immediate 同时顶替原来三处 onMounted。
   项目表格本身（getProjectsOverview）不在这里：它列的是所有项目，
   和「当前选中哪个」无关；热力图同理，见上面的 onMounted */
watch(
  projectId,
  () => {
    void loadReviews()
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
$project-card-min-height:240px;
$review-card-min-height:160px;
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
   「需要处理」卡片接上提醒接口后没有行内按钮了（提醒只读，点不了） */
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

/* 「判断」列现在的两档：启用 / 停用。
   都用次色——这两档还只是「这个仓库有没有被监控」，
   不是进度判断，不该像上两条那样分红绿，
   否则一眼看过去会以为绿色=进展顺利 */
.status--enabled,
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

/* 「进度判断」列。AI 评估要 M3 才写入（见 script 的 reviewRows），
   这一列现在恒为破折号。比同一行的其他文字再淡一档
   ——一眼能看出这是「还没有值」而不是一个真的判断。
   用 $color-text-disabled，不另配色值（同 GitView 的 .history-empty） */
.review-verdict {
  color: $color-text-disabled;
}

/* 失败原因摘要：两端都不显示，桌面本来就不显示（它不占那六列网格的位置），
   移动端的精简列里也不再铺它——失败行和成功行外观保持一致，
   行里只有三格，不加第二行。模板里的 v-if 和 ReviewRow.error 暂时留着 */
.review-error {
  display: none;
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
    #{$heatmap-head-height} + #{$heatmap-visible-rows} *
      (#{$heatmap-cell-height} + #{$heatmap-gap})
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
