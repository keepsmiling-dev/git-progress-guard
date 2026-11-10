<template>
  <!-- 项目详情页。标题区 → 四个统计方块 → Tab 栏 → 概览 Tab 的两栏内容。
       另外三个 Tab 只有占位。

       数据来自六块接口：项目列表（筛出 id 匹配的那个，后端还没有单条接口）、
       /stats、/milestones、/tasks、/snapshots?limit=1，以及最新一份
       AI 报告（/reviews?limit=1 → /snapshots/:id/review）。
       各块独立加载、各自处理加载中 / 失败 / 空——一个接口挂了，
       只有它自己那块变样，不会把整页盖掉。
       Tab 状态用 ref 存（同 PlanView），不走路由：它是同一页里的显示状态，
       浏览器前进 / 后退键不该记住它 -->

  <div class="detail">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐（同 OverviewView / PlanView / GitView） -->
      <div class="page-header-row">
        <h1 class="page-title">{{ project === null ? '—' : project.name }}</h1>

        <div class="page-header-actions">
          <!-- 两个按钮还没接：「编辑计划」的内容是这一页的第二个 Tab（还没搬过来），
               「查看审查报告」落在审查报告页。M1 暂不绑定点击事件 -->
          <button type="button" class="btn btn--ghost">编辑计划</button>
          <button type="button" class="btn btn--primary">查看审查报告</button>
        </div>
      </div>

      <!-- 第二行：副标题。三段分别来自项目记录和最近一条快照。
           项目那半段是三态：还没问到 / 没问到 / 确实不存在，三者不一样，
           合成一句「—」就看不出区别了。
           最后一段的「最近审查」跟着快照那份状态走（见 lastReviewText），
           和项目是不是加载完无关——两个接口各自回来，谁也不等谁 -->
      <p class="page-subtitle">
        <template v-if="projectLoading">正在加载项目...</template>
        <template v-else-if="projectError">{{ projectError }}</template>
        <template v-else-if="project === null">项目不存在。</template>
        <template v-else>本地仓库 {{ project.repo_path }} · 观察分支 {{ project.branch }} · 最近审查 {{ lastReviewText }}</template>
      </p>
    </header>

    <!-- ---------- 统计方块 ---------- -->
    <!-- 加载中和失败各占一条，高度和上面那个 StatsCard 一样（见 style），
         换上去时下面的内容不会跳一下。
         这四个数分属三个接口：完成率和当前节点来自 /stats，
         仓库来自最近一条快照，本次判断来自最新一份 AI 报告 -->

    <div v-if="statsLoading" class="section-state">加载中...</div>
    <div v-else-if="statsError" class="section-state section-state--error">{{ statsError }}</div>

    <!-- 和项目计划页（TasksMilestonesTab）/ Git 审查页共用 StatsCard。
         第四格的颜色 / 空状态靠 class 透传到它的根元素上，样式在 <style> 里
         穿进去（review-tone--* / review-empty） -->
    <StatsCard v-else :items="stats" :class="reviewToneClass" />

    <!-- 快照那条线自己的提示。统计方块本身还在——完成率和当前节点不依赖快照，
         只有「仓库」那一格跟着变成破折号。失败和「还没有记录」分开说：
         一个是请求没成，一个是请求成了但确实没数据 -->
    <p v-if="!snapshotLoading && snapshotError" class="page-notice page-notice--error">
      {{ snapshotError }}
    </p>
    <p v-else-if="snapshotNotice" class="page-notice">{{ snapshotNotice }}</p>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 和项目计划页同一套：容器底部一条贯穿整宽的灰线，激活态那 2px 蓝色
         下划线是 .tab--active 的 ::after，压在灰线上（见 style） -->
    <div class="tabs">
      <!-- v-for 的 key 用 name 不用 label：label 是会被改的展示文案 -->
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        class="tab"
        :class="{ 'tab--active': activeTab === tab.name }"
        @click="activeTab = tab.name"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- ---------- 概览 Tab：左右两栏（宽度 7 : 4.5） ---------- -->
    <div v-if="activeTab === 'overview'" class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 当前里程碑 ---------- -->
        <section class="block milestone-card">
          <header class="card-header">
            <h2 class="card-title">当前里程碑</h2>
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">完整计划</button>
          </header>

          <!-- 四种状态互斥，按「加载 → 失败 → 空 → 内容」排优先级。
               注释写在这一行上面、不写进分支之间：v-if / v-else-if 必须是紧邻的兄弟节点 -->
          <div class="card-body">
            <div v-if="milestonesLoading" class="card-state">加载中...</div>
            <div v-else-if="milestonesError" class="card-state card-state--error">
              {{ milestonesError }}
            </div>
            <div v-else-if="currentMilestone === null" class="card-state">
              没有未完成的里程碑。
            </div>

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
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">全部任务</button>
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
            <div v-else-if="currentMilestone === null" class="card-state">
              没有进行中的里程碑。
            </div>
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
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">证据详情</button>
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
                   只渲染前两条（设计稿的极简版式），全量点「证据详情」去报告页看。

                   第一行是「指的是哪条记录」——按 source_id 查本地任务 / 里程碑拼，
                   不用模型写的 content：那是「这段证据说明了什么」，不是记录名。
                   提交没有本地名字可查，直接显示短 hash（等宽字体）。
                   第二行是这条记录本身的元信息，由后端按审计列拼好（subtext） -->
              <div v-if="evidenceLines.length > 0" class="evidence">
                <div v-for="line in evidenceLines" :key="line.key" class="evidence-item">
                  <div class="evidence-title">
                    <span class="evidence-dot" :class="`evidence-dot--${line.tone}`"></span>
                    <span class="evidence-main" :class="{ 'evidence-main--mono': line.mono }">
                      {{ line.title }}
                    </span>
                  </div>
                  <p v-if="line.subtext !== null" class="evidence-subtext">{{ line.subtext }}</p>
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
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">查看仓库状态</button>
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
    </div>

    <!-- ---------- 其余三个 Tab 的占位 ---------- -->
    <!-- M1 只做概览。这三块的内容分别落在项目计划页、Git 审查页和审查报告页，
         放在这一页是同一件事的第二个入口，等那几页做完再决定要不要搬过来 -->
    <div v-else class="placeholder">「{{ activeTabLabel }}」还没做，M1 只搭概览。</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
/* 统计方块的形状也跟着组件走：四个方块拼出来的东西直接喂给 StatsCard，
   字段名只在那一个地方定义 */
import StatsCard, { type StatsItem } from '@/components/StatsCard.vue'
import { getProjects, type Project } from '@/api/projects'
import { getProjectStats, type ProjectStats } from '@/api/stats'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getTasks, type Task } from '@/api/tasks'
import { getSnapshots, type Snapshot } from '@/api/snapshots'
import { getProjectReviews, getReviewBySnapshot, type Review } from '@/api/reviews'
import { useProjectStore } from '@/stores/project'

/* ---------- 当前项目 ---------- */
/* 地址是 /projects/:id（见 router/index.ts），项目 id 从路由取。
   写 computed 而不是在 setup 里读一次 Number(route.params.id)：
   读一次的话，同一页从项目 A 换到项目 B（组件被复用、不重新挂载）时
   数据不会跟着换。眼下没有从这一页跳到另一个项目的入口，
   但那是路由的事，不该由这个组件替它兜着 */
const route = useRoute()

/* 出口行「查看全部」跳计划页。这一页目前只有这一处跳转，
   和 route 放在一起——两个都是「这一页怎么和路由打交道」 */
const router = useRouter()

const projectId = computed(() => Number(route.params.id))

/* ---------- 五块数据 ---------- */
/* 每块三样：数据、在途标志、失败原因。
   不合成一份「页面级」的三态：五个接口各管各的区域，
   一个挂了不该让另外四块一起变样（同 OverviewView 两张表各自加载的做法）。

   loading 初值都给 true、不给 false：请求在 onMounted 里发，
   组件挂载后到数据回来之前会先渲染一次，初值给 false 的话那一次
   会闪一下空状态（「还没有任务」这一类），那不是真的 */
const project = ref<Project | null>(null)
const projectLoading = ref(true)
const projectError = ref('')

/* 统计。加载失败时整条换成错误文字（见模板），所以这里留成 null */
const projectStats = ref<ProjectStats | null>(null)
const statsLoading = ref(true)
const statsError = ref('')

/* 里程碑列表。这一页只用它挑「当前里程碑」，不显示整张列表 */
const milestones = ref<Milestone[]>([])
const milestonesLoading = ref(true)
const milestonesError = ref('')

const tasks = ref<Task[]>([])
const tasksLoading = ref(true)
const tasksError = ref('')

/* 最近一条快照（limit=1）。标题区的「最近审查」、统计方块里的「仓库」
   和整张 Git 状态卡片都取自它 */
const latest = ref<Snapshot | null>(null)
const snapshotLoading = ref(true)
const snapshotError = ref('')

/* 最新一份 AI 报告（「本次审查」卡片整张）。
   上半部分用 ai_status / confidence / concise_evidence，
   下半部分的证据列表只取 evidence 前两条（见 evidenceLines）。
   加载失败和「一条报告都没有」分开存，理由同上：一个是请求没成，
   一个是请求成了、项目还没生成过报告 */
const review = ref<Review | null>(null)
const reviewLoading = ref(true)
const reviewError = ref('')

/* ---------- 加载 ---------- */
/* 五个接口各写一个函数、并发跑，不拿 Promise.all 包起来：
   all 在第一处失败时就把其余结果一起丢了，剩下的四块明明拿得到数据，
   却要跟着显示错误。分开写，谁的 catch 管谁那一块 */
async function loadProject(): Promise<void> {
  projectLoading.value = true
  try {
    /* 后端没有 GET /api/projects/:id，只有列表（server/src/routes/projects.ts），
       所以取全量再筛。项目 id 不存在时不是 404、而是列表里没有这一条，
       于是这里得到 null，模板按「项目不存在」显示 */
    const all = await getProjects()
    project.value = all.find((item) => item.id === projectId.value) ?? null
    projectError.value = ''
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 request 抛 ApiError（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案 */
    projectError.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放 finally 而不是 try 的末尾：成功和失败都要收掉加载态，
       写成两句会有一条路径漏掉，界面上就永远停在「加载中...」 */
    projectLoading.value = false
  }
}

async function loadStats(): Promise<void> {
  statsLoading.value = true
  try {
    projectStats.value = await getProjectStats(projectId.value)
    statsError.value = ''
  } catch (err) {
    statsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    statsLoading.value = false
  }
}

async function loadMilestones(): Promise<void> {
  milestonesLoading.value = true
  try {
    milestones.value = await getMilestones(projectId.value)
    milestonesError.value = ''
  } catch (err) {
    milestonesError.value = err instanceof Error ? err.message : String(err)
  } finally {
    milestonesLoading.value = false
  }
}

async function loadTasks(): Promise<void> {
  tasksLoading.value = true
  try {
    tasks.value = await getTasks(projectId.value)
    tasksError.value = ''
  } catch (err) {
    tasksError.value = err instanceof Error ? err.message : String(err)
  } finally {
    tasksLoading.value = false
  }
}

async function loadLatestSnapshot(): Promise<void> {
  snapshotLoading.value = true
  try {
    /* limit=1 拿最新一条。后端只接受 1 到 100 的整数（见 api/snapshots.ts）。
       一条快照都没有时返回的是空数组，不是 404：项目存在但还没审查过，
       和「项目不存在」（404，会抛出进 catch）是两回事 */
    const list = await getSnapshots(projectId.value, 1)
    latest.value = list[0] ?? null
    snapshotError.value = ''
  } catch (err) {
    snapshotError.value = err instanceof Error ? err.message : String(err)
  } finally {
    snapshotLoading.value = false
  }
}

/* 最新一份报告。分两跳：列表接口只带 id / snapshot_id 这些索引列，
   不带 summary、concise_evidence 这些正文；拿到第一条之后，
   再按「快照 id + review id」取完整报告。

   必须带上 review id：列表第一条可能是一条被反馈修正过的旧报告，
   而同一快照上还挂着更新的重评版本。不带 reviewId 时后端取的是
   「这条快照上最新的一条」，会和列表第一条不是同一份 */
async function loadLatestReview(): Promise<void> {
  reviewLoading.value = true
  try {
    const list = await getProjectReviews(projectId.value, 1)
    const item = list[0]

    /* 列表是空的：项目存在，但还没生成过任何报告——这是空状态，
       不是错误（同快照那边「空数组不是 404」的处理） */
    if (item === undefined) {
      review.value = null
      reviewError.value = ''
      return
    }

    review.value = await getReviewBySnapshot(item.snapshot_id, item.id)
    reviewError.value = ''
  } catch (err) {
    reviewError.value = err instanceof Error ? err.message : String(err)
  } finally {
    reviewLoading.value = false
  }
}

/* 地址是这一页的事实来源：/projects/:id 里的 id 变了，先写回 store，
   再重取五块数据。监听而不是只在挂载时取一次——从项目 A 的详情页
   直接跳到项目 B（组件被复用、不重新挂载）时，onMounted 不会再跑。
   immediate 同时顶替了原来的首屏加载。

   写回 store 的作用是让计划 / Git / 审查等页面知道「当前在哪个项目」，
   它们自己不带项目 id（见 stores/project.ts 顶部） */
const projectStore = useProjectStore()

watch(
  projectId,
  (id) => {
    if (!Number.isInteger(id) || id <= 0) return
    projectStore.setCurrentProject(id)

    void loadProject()
    void loadStats()
    void loadMilestones()
    void loadTasks()
    void loadLatestSnapshot()
    void loadLatestReview()
  },
  { immediate: true },
)

/* ---------- 时间显示 ---------- */
/* 后端的时间存的是 UTC，SQLite 的 datetime('now') 输出形如 "2026-10-12 01:23:45"：
   中间是空格、末尾不带时区标记。这种写法不属于 ISO 8601，new Date() 会按
   **本地时间**兜底解析，于是 UTC 的 01:23 会当成 01:23 直接显示出来——
   在东八区差的正是那 8 小时（铁律 9：存 UTC，界面按项目时区展示）。
   把空格换成 T、末尾补 Z 之后才是明确带时区标记的时刻 */
function parseUtc(createdAt: string): Date | null {
  const ms = Date.parse(`${createdAt.replace(' ', 'T')}Z`)
  return Number.isNaN(ms) ? null : new Date(ms)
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

/* 「今天 09:00」/「昨天 09:00」/「10月8日 09:00」。
   按**自然日**算差值而不是按 24 小时：昨晚 23:00 到今天 09:00 只差 10 小时，
   但那确实是「昨天」。

   两个时刻都取目标时区里的年月日，再拼成 UTC 零点相减——这样跨时区、
   跨夏令时都不会算歪：相减的是两个「当地零点」，和时刻本身无关。
   差值本来就是整数天，round 只是兜住浮点除法 */
function formatMoment(date: Date, timeZone: string | undefined): string {
  const at = zoneParts(date, timeZone)
  const now = zoneParts(new Date(), timeZone)

  const days = Math.round(
    (Date.UTC(now.year, now.month - 1, now.day) - Date.UTC(at.year, at.month - 1, at.day)) /
      86_400_000,
  )

  const clock = `${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')}`
  if (days === 0) return `今天 ${clock}`
  if (days === 1) return `昨天 ${clock}`
  if (days === 2) return `前天 ${clock}`
  return `${at.month}月${at.day}日 ${clock}`
}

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

/* ---------- 标题区 ---------- */
/* 副标题里的「最近审查」。取**最近一条快照**，不论采集成败——
   它回答的是「上一次审查发生在什么时候」，那次采到没采到是另一回事
   （Git 审查页的「上次成功审查」要的是后者，两处口径不同是有意的）。

   它自己走一遍三态，不并进项目那半段：项目记录和快照是两个接口，
   各自回来，谁也不等谁。时区取不到（项目还没回来）时退回浏览器本地时区 */
const lastReviewText = computed(() => {
  if (snapshotLoading.value) return '加载中'
  if (snapshotError.value) return '—'

  const snapshot = latest.value
  if (snapshot === null) return '暂无'

  const at = parseUtc(snapshot.created_at)
  if (at === null) return '—'
  return formatMoment(at, project.value?.timezone)
})

/* ---------- 本次审查卡片 ---------- */
/* 卡片正文：优先用 concise_evidence（模型给的一段纯事实摘要），
   2026-11-03 之前生成的报告没有这一列，回退到 summary；
   评估不可用的报告两者都是 null，显示「暂无摘要」。
   用 || 而不是 ??：空串在这里和 null 一样，都是一句话都没说出来 */
const conciseText = computed(
  () => review.value?.concise_evidence || review.value?.summary || '暂无摘要',
)

/* ---------- 本次审查卡片：证据列表 ---------- */
/* 设计稿只放两条证据，多了这张卡片就装不下、也不再是「一眼扫过」的东西。
   全量留给报告页（标题栏那个「证据详情」按钮） */
const EVIDENCE_PREVIEW_COUNT = 2

interface EvidenceLine {
  /* 同一条证据可能被模型写了多次（后端已合并，老报告没有），这里按下标兜底 */
  key: string
  /* 圆点颜色：计划完成用绿点，提交等代码活动用灰点 */
  tone: 'success' | 'neutral'
  title: string
  /* 提交 hash 用等宽字体 */
  mono: boolean
  /* 第二行小字；null 表示这条记录没有可说的元信息，整行不渲染 */
  subtext: string | null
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
  return chars.length > COMMIT_TEXT_MAX
    ? `${chars.slice(0, COMMIT_TEXT_MAX).join('')}…`
    : text
}

/* 前两条证据 → 两行展示。规则：
   - task:ID：标题查本地任务列表拼「任务 #24 已完成」；副文本直接用后端
     拼好的 subtext（完成人 / 完成时间），没有就不渲染第二行
   - commit:hash：标题是短 hash；副文本是「提交内容，时间」，时间从 subtext
     里取，取不到就只显示内容
   - 里程碑 / 快照 / 纠错：标题退回模型原文 content，副文本照用 subtext
     这两类不是设计稿里的高频形态，不值得为它们再设计一套标题 */
const evidenceLines = computed<EvidenceLine[]>(() => {
  const items = review.value?.evidence ?? []

  return items.slice(0, EVIDENCE_PREVIEW_COUNT).map((item, index) => {
    const sep = item.source_id.indexOf(':')
    const prefix = sep === -1 ? '' : item.source_id.slice(0, sep)
    const value = sep === -1 ? item.source_id : item.source_id.slice(sep + 1)
    const subtext =
      typeof item.subtext === 'string' && item.subtext !== '' ? item.subtext : null
    const key = `${item.source_id}:${index}`

    if (prefix === 'task') {
      const id = Number(value)
      const task = tasks.value.find((entry) => entry.id === id)

      return {
        key,
        /* 绿点只给「已完成」：任务还在进行中时点成绿色，和标题里的状态对不上 */
        tone: task?.status === 'done' ? 'success' : 'neutral',
        /* 任务还没加载完、或加载失败时只显示编号，不猜状态 */
        title:
          task === undefined
            ? `任务 #${value}`
            : `任务 #${value} ${statusLabel(task.status)}`,
        mono: false,
        subtext,
      }
    }

    if (prefix === 'commit') {
      const time = takeTime(subtext)
      const text = truncateCommitText(item.content)
      return {
        key,
        tone: 'neutral',
        title: value.slice(0, 7),
        mono: true,
        subtext: time === null ? text : `${text}，${time}`,
      }
    }

    if (prefix === 'milestone') {
      const id = Number(value)
      const milestone = milestones.value.find((entry) => entry.id === id)
      return {
        key,
        tone: milestone?.status === 'done' ? 'success' : 'neutral',
        title:
          milestone === undefined
            ? `里程碑 #${value}`
            : `里程碑 #${value} ${statusLabel(milestone.status)}`,
        mono: false,
        subtext,
      }
    }

    return { key, tone: 'neutral', title: item.content, mono: false, subtext }
  })
})

/* ---------- Tab 栏 ---------- */
/* Tab 名用英文标识符存、中文放 label，界面只展示 label
   （同 CLAUDE.md 铁律 10 的做法：值用英文，界面映射中文）。
   不直接拿中文当判断条件——文案一改，比较就静默失效 */
type TabName = 'overview' | 'tasks' | 'git' | 'report'

interface DetailTab {
  name: TabName
  label: string
}

const tabs: DetailTab[] = [
  { name: 'overview', label: '概览' },
  { name: 'tasks', label: '计划与任务' },
  { name: 'git', label: 'Git 状态' },
  { name: 'report', label: '审查报告' },
]

/* 默认停在概览。这里只有界面状态，不进 Pinia——
   刷新即重置是合理的，也不需要跨页面共享 */
const activeTab = ref<TabName>('overview')

/* 占位文案里要显示是哪个 Tab。写成 computed 而不是模板里再 find 一次：
   和标题栏那套「按 name 找 label」只差一个参数，多写一份迟早对不上 */
const activeTabLabel = computed(
  () => tabs.find((tab) => tab.name === activeTab.value)?.label ?? '',
)

/* ---------- 统计方块 ---------- */
/* 第四格「本次判断」。它整格跟着 review 那一路的三态走，和上面三格无关：
   - 加载中：一句话占位，不给结论，也不说没有（那一秒还不知道有没有）
   - 请求失败 / 一条报告都没有 / 后端没给 ai_status：都显示「暂无评估」。
     接口失败的原因不写在这一格——它只有一行的位置，详细信息
     「本次审查」卡片里原样显示，不会丢
   - 有结论：大字是 ai_status 原值，小字是置信度 */
const reviewStat = computed<StatsItem>(() => {
  const label = '本次判断'

  if (reviewLoading.value) {
    return { label, value: '加载中...' }
  }

  const report = review.value
  if (reviewError.value !== '' || report === null || report.ai_status === null) {
    return { label, value: '暂无评估' }
  }

  return {
    label,
    value: report.ai_status,
    /* 老报告 / 评估不可用的报告没有 confidence。用破折号顶位而不是省掉这一行：
       这一格的高度是定死的，少一行字会和旁边三格对不齐 */
    sub: `证据完整度：${report.confidence?.level ?? '—'}`,
    compact: true,
  }
})

/* AI 结论 → 颜色修饰类。键是后端 ai_status 的原值（api/reviews.ts 里那六种），
   不拿「按计划」这类展示文案当条件：文案一改，映射就静默失效。

   「推进中」就是需求里说的「按计划」；两种「没有结论」——
   证据不足和评估不可用——都走灰，它们不是判断结果，是判断不了。
   认不出的状态不查表、不给颜色：那是后端新加的档位，
   前端不替它猜严重程度，原样显示成黑字（同 statusLabel 的处理） */
const REVIEW_TONE_CLASSES: Record<string, string> = {
  推进中: 'review-tone--success',
  存在风险: 'review-tone--danger',
  停滞: 'review-tone--danger',
  已完成: 'review-tone--primary',
  证据不足: 'review-tone--muted',
  评估不可用: 'review-tone--muted',
}

/* 这个类挂在 StatsCard 的根元素上（:class 透传），样式在 <style> 里
   穿进第四格。StatsCard 是三个页面共用的组件，不为这一页加接口。

   空 / 加载中也走同一个口子：这一格只放一句灰字，居中显示 */
const reviewToneClass = computed<string | undefined>(() => {
  if (reviewLoading.value || reviewError.value !== '') return 'review-empty'

  const status = review.value?.ai_status
  if (review.value === null || status == null) return 'review-empty'

  return REVIEW_TONE_CLASSES[status]
})

/* 四个数分属三个来源，各自缺了都回破折号，谁也不顶替谁。
   计划完成率和当前节点来自 /stats，仓库来自最近一条快照，
   本次判断来自最新一份 AI 报告（见 reviewStat） */
const stats = computed<StatsItem[]>(() => {
  const data = projectStats.value
  const snapshot = latest.value
  /* 只有采集成功的那条快照带得动事实。失败的那条里除 error_message 外
     所有字段都是 null（collector.ts 的 failed()），一条快照都没有时更是
     什么都没有。两种情况都不能把缺值当 0 显示：0 是在陈述一个观测结果，
     而这一刻什么都没观测到（铁律 7） */
  const collected = snapshot !== null && snapshot.status === 'success'
  const changed = snapshot?.changed_files ?? null
  const branch = snapshot?.branch ?? null
  const head = snapshot?.head ?? null
  const nextMilestone = data?.next_milestone ?? null

  return [
    {
      label: '计划完成率',
      value: data === null ? '—' : `${data.completion_rate}%`,
      /* 说明只陈述另外两个计数，不拿它们去推上面那个百分比：
         完成率的分子分母都是**权重**之和（铁律 4），
         和任务条数之间本来就不该有算术关系（api/stats.ts 里写了这件事） */
      sub:
        data === null
          ? '—'
          : `${data.done_count} 项已完成 · ${data.in_progress_count} 项进行中`,
    },
    {
      label: '当前节点',
      value: nextMilestone ?? '—',
      /* 口径：未完成的里头 due_date 最早的那个，没填日期的排在最后
         （见 server/src/routes/stats.ts 的 selectNextMilestone）。
         这里不重复显示日期——那要再查一次里程碑列表，
         而两个接口给的可能不是同一个里程碑 */
      sub: nextMilestone === null ? '—' : '未完成里最早到期',
      compact: true,
    },
    {
      label: '仓库',
      /* 空仓库拿得到分支名、拿不到 HEAD，两件事分开判：
         只有这个值真的没有时才显示破折号（同 GitView 的分支那格） */
      value: head === null ? '—' : head.slice(0, 7),
      sub: collected ? `${branch ?? '—'} · 工作区 ${changed?.length ?? 0} 处变更` : '—',
      compact: true,
    },
    reviewStat.value,
  ]
})

/* ---------- 当前里程碑 ---------- */
/* 里程碑列表里第一个还没完成的。列表按 id 升序（后端 ORDER BY id ASC），
   也就是用户建里程碑的顺序，所以拿到的是「最早建的那个还没做完的」。

   刻意不按 due_date 挑：那是 /stats 的 next_milestone 在做的事，
   口径写在上面那一格的小字里。两处各挑各的，不在这里再排一次 */
const currentMilestone = computed<Milestone | null>(
  () => milestones.value.find((item) => item.status !== 'done') ?? null,
)

/* 这个里程碑下面的任务。任务表格、进度条、催办提示要的都是它，
   三处各筛一次就等于把「哪些任务算这个里程碑的」定义了三次，
   改口径时得同时想起三处。

   currentMilestone 为 null 时 `?.id` 给的是 undefined，而 milestone_id
   是 number | null——两个值不相等，筛出来正好是空数组。
   不必再写一次 null 判断（写了反而多一条分支要维护） */
const milestoneTasks = computed(() =>
  tasks.value.filter((task) => task.milestone_id === currentMilestone.value?.id),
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
  if (tasksLoading.value || tasksError.value) {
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
     顺带挡住一种情况：换项目时的旧任务还留在 ref 里，
     不拦着就会拿着上一个项目的任务催这个项目 */
  if (tasksLoading.value || tasksError.value) return null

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
  const now = zoneParts(new Date(), project.value?.timezone)
  const days = Math.round(
    (first.tick - Date.UTC(now.year, now.month - 1, now.day)) / 86_400_000,
  )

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

/* 出口行整行跳计划页。写成具名函数而不是内联 @click="router.push(...)"：
   模板里留一个动词，改跳转目标只动这一处（同 OverviewView 的 goPlan） */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: projectId.value } })
}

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

/* ---------- 快照提示 ---------- */
/* 统计方块下面那行提示。三种情况互斥，按「没有快照 → 最近一次没采到」
   取第一个成立的；请求失败那一种不在这里，它在模板里单独一条（带错误色）。
   写成 computed 而不是模板里串 v-if：三者之间的关系只在这一处交代 */
const snapshotNotice = computed(() => {
  if (snapshotLoading.value || snapshotError.value !== '') return ''

  const snapshot = latest.value
  if (snapshot === null) return '还没有审查记录，去 Git 审查页点一次「立即审查」生成第一条。'
  if (snapshot.status !== 'success') return '最近一次审查没采到数据，仓库相关的值显示「—」。'
  return ''
})

/* ---------- Git 状态 ---------- */
interface GitRow {
  label: string
  value: string
}

/* 四行都取自最近一条快照。和 Git 审查页顶部那四个方块是同一份数据，
   只是这里挑四行、换一种画法。
   失败的那条里除 error_message 外全是 null，null 显示成「—」而不是 0
   （理由同上面 stats 里的 collected） */
const gitRows = computed<GitRow[]>(() => {
  const snapshot = latest.value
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

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px，
   与设计稿不符。页面级内边距统一由 .content 提供 */
.detail {
  display: flex;
  flex-direction: column;
  /* 标题区 / 统计方块 / Tab 栏 / 两栏区之间统一 24px。
     不用各段单独写 margin：要的间距一样，写成 gap 就不会出现
     「上面 24、下面 16」这种靠 margin 叠出来的不均匀 */
  gap: 24px;
  width: 100%;
  /* 撑满 .content 的内容盒高度，两栏才能拿走剩余空间。
     .content 是唯一的滚动容器（overflow-y: auto）且高度确定，
     所以这个百分比有参照，不会退回 auto */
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
  /* 不参与伸缩，高度就是内容高度 */
  flex: 0 0 auto;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;

    > :first-child {
      flex: 1;
      min-width: 0;
    }
  }

  &-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }

  /* 全局 .page-title（index.scss）里的颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量。类名是 .page-title 而非
     .page-header-title，拼不出 &-title，只能后代嵌套。
     scoped 编译成 .page-header .page-title[data-v-x]，
     优先级高于全局那条 .page-title */
  .page-title {
    color: $color-text-primary;
    overflow-wrap: anywhere;
  }

  /* 副标题没有全局样式，得自己写（OverviewView 也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / PlanView / GitView 里的 .btn 是同一套外观。
   四份重复是已知的账：抽成公共组件要动四个页面，现在先按页面各写一份，
   改样式时四处一起改 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不许被 flex 压缩：文字长的按钮才不会被挤变形 */
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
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

  // 蓝底白字
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- 统计方块 ---------- */
/* 外观和内部排布都在 StatsCard 里（三个页面共用），这里只留这一页的加载态。
   它换掉的就是 StatsCard 那一块，所以高度、边框、圆角都照它抄一遍：
   尺寸一样，数据到的瞬间下面的内容才不会跳一下。
   104px 是 StatsCard 的默认高度，两边要一起改 */
.section-state {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 104px;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  /* 失败态用的是接口给的中文原文，不是固定文案，所以只改颜色 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 统计方块：第四格「本次判断」 ---------- */
/* StatsCard 是三个页面共用的组件，不为这一页加字段：颜色和空状态用修饰类
   挂在它的根元素上（见模板的 :class="reviewToneClass"），这里穿进去只改
   最后一格。:last-child 就是「本次判断」——四项的顺序由本页的 stats 定死 */
.review-tone--success :deep(.stat:last-child .stat-value) {
  color: $color-success;
}

.review-tone--danger :deep(.stat:last-child .stat-value) {
  color: $color-danger;
}

.review-tone--primary :deep(.stat:last-child .stat-value) {
  color: $color-primary;
}

.review-tone--muted :deep(.stat:last-child .stat-value) {
  color: $color-text-secondary;
}

/* 没有报告 / 接口失败 / 还在加载：这一格只放一句话，灰字、居中。
   第四格改成纵向 flex，标签留在顶部，文字占掉剩下的高度再居中 */
.review-empty :deep(.stat:last-child) {
  display: flex;
  flex-direction: column;
}

.review-empty :deep(.stat:last-child .stat-value) {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  margin-top: 8px;
  font-size: 13px;
  font-weight: 400;
  color: $color-text-secondary;
}

/* ---------- 提示行 ---------- */
/* 「还没有审查记录」/「最近一次采集失败」那一行。外观和标题下的副标题一致，
   夹在统计方块和 Tab 栏之间，不参与伸缩 */
.page-notice {
  flex: 0 0 auto;
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;

  /* 请求失败那一条：和「确实没有数据」分开配色，
     一条是异常，一条是正常状态 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- Tab 栏 ---------- */
.tabs {
  display: flex;
  /* Tab 之间 24px。刻意不给 .tab 加左右 padding：
     下划线要正好等于文字宽度，加了 padding 就得再加一层内层元素
     去量文字，多此一举 */
  gap: 24px;
  /* 四个 Tab 共用的分割线，贯穿整宽。它和 .detail 同宽，不受 gap 影响 */
  border-bottom: 1px solid $color-border;
  /* 分割线是 Tab 栏的下沿，本身高度由 .tab 撑出来 */
  flex: 0 0 auto;
}

.tab {
  /* ::after 要贴着这个按钮的下沿定位 */
  position: relative;
  flex: 0 0 auto;
  /* 只留下边距，把文字和分割线之间撑开 12px。
     实际高度 = 14px 文字行高 + 12px ≈ 26px */
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 激活态的 2px 下划线。
       左右都贴 0：按钮没有左右 padding，所以这个宽度就等于文字宽度，
       也就不需要额外做「居中对齐文字」——它本来就只覆盖文字。
       bottom: -1px 让下划线的下沿和分割线的下沿齐平：
       于是它上面那 1px 盖住灰色的分割线、下面 1px 露在分割线之下，
       整体看上去是「一条 2px 蓝线压在分割线上」。
       写成 bottom: 0 的话它整个叠在分割线之上，两者加起来变 3px 高，
       分割线下方还会露出 1px 灰边 */
    &::after {
      content: '';
      position: absolute;
      right: 0;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: $color-primary;
    }
  }
}

/* ---------- 没做的那三个 Tab 的占位 ---------- */
/* flex: 1 吃掉 Tab 栏之外的高度——视口越高，中间压着的空白越多，文字始终居中。
   min-height 用卡片那一档，免得 Tab 栏下方只剩一条窄缝 */
.placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: $card-min-height;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  gap: 16px;
  /* 吃掉标题区、统计方块和 Tab 栏之外的高度。
     这里刻意不写 min-height: 0（OverviewView / GitView 也留了默认的 auto）：
     写了的话两栏能被一直压到 0，卡片内容无处可去只能溢出 */
  // flex: 1;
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

    .review-card{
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

  /* 同 .section-state--error */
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

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃「两栏并排 + 卡片内滚动」 ---------- */
/* 默认是「固定视口 + 两栏等高 + 卡片内滚动」的仪表盘形态。窄屏下两栏
   并排会把卡片压得又窄又扁，改成上下堆叠、高度由内容撑开，
   滚动交给整个页面（.layout / .content 的配合见 MainLayout）。
   这些选择器与默认规则优先级相同，靠源码顺序在后覆盖 */
@media (max-width: $breakpoint-lg) {
  /* 高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系 */
  .detail {
    height: auto;
    min-height: 0;
  }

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

/* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。默认那条约 26px 高，
   是给鼠标的尺寸，手指点起来太窄 */
@media (max-width: $breakpoint-md) {
  .tab {
    /* 去掉下边距、改用 min-height 撑高：文字因此在 44px 里垂直居中，
       而不是贴着顶部、下面留一大块空白。
       ::after 仍然贴按钮下沿，位置不受影响 */
    padding-bottom: 0;
    min-height: 44px;
  }
}
</style>
