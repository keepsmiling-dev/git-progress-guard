<template>
  <!-- 项目详情页。标题区 → 四个统计方块 → Tab 栏 → 当前 Tab 的内容。
       四个 Tab 各自一个组件（components/DetailTabs/）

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
        <!-- 标题 + 停用标签。标签跟在标题后面而不是放进副标题：
             副标题那行是「仓库 · 分支 · 最近审查」，扫过去是一串技术信息，
             一个状态词混在里面看不见。灰底白字的 Tag 一眼就能认出
             「这个项目已经不监控了」 -->
        <div class="page-title-group">
          <h1 class="page-title">{{ project === null ? '—' : project.name }}</h1>
          <van-tag v-if="project !== null && !isEnabled" type="default" class="project-off-tag">
            已停用
          </van-tag>
        </div>

        <div class="page-header-actions">
          <!-- 前两个按钮跳出本页，去各自独立的页面：
               「编辑计划」→ /projects/:id/plan，「查看审查报告」→ /projects/:id/report
               （审查历史列表）。项目 id 从地址里带过去，目标页面自己会再拉一遍数据。
               「删除项目」是这一页里唯一的破坏性操作，用红色区分；
               点开之后还要输入项目名才放行（见下面的 BaseDialog） -->
          <!-- 编辑项目：名称 / 路径 / 分支 / 时区 / 说明。
               外部项目不显示本地路径输入（见 ProjectEditModal） -->
          <button
            type="button"
            class="btn btn--ghost"
            :disabled="project === null"
            @click="editDialogVisible = true"
          >
            编辑项目
          </button>
          <button type="button" class="btn btn--ghost" @click="goPlan">编辑计划</button>
          <button type="button" class="btn btn--primary" @click="goReport">查看审查报告</button>
          <button
            type="button"
            class="btn btn--danger"
            :disabled="project === null"
            @click="openDeleteDialog"
          >
            删除项目
          </button>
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
        <template v-else-if="project.external_platform !== null"
          >外部仓库
          <a
            v-if="externalRepoUrl"
            class="repo-link"
            :href="externalRepoUrl"
            target="_blank"
            rel="noopener noreferrer"
            >{{ externalRepoUrl }}</a
          >
          <span v-else>{{ project.repo_path }}</span>
          · 观察分支 {{ project.branch }} · 最近审查 {{ lastReviewText }}</template
        >
        <template v-else
          >本地仓库 {{ project.repo_path }} · 观察分支 {{ project.branch }} · 最近审查
          {{ lastReviewText }}</template
        >
      </p>

      <!-- 第三行：项目启停开关。停用只暂停「定时审查」，计划、历史报告和
           手动审查都不受影响，所以文案不说「停用审查」——那会让人以为
           手动点「立即审查」也会被拦下。
           开关是受控的（:model-value 绑 project.enabled），请求失败时状态
           不会自己跳变，不需要额外的回滚逻辑 -->
      <div v-if="project !== null" class="lifecycle">
        <div class="lifecycle-text">
          <span class="lifecycle-title">项目监控</span>
          <span class="lifecycle-hint">
            {{
              isEnabled
                ? '监控中：计划、审查与提醒正常记录'
                : '已停用：定时审查不再执行，计划与历史数据保留'
            }}
          </span>
        </div>
        <van-switch
          :model-value="isEnabled"
          :loading="enabledUpdating"
          @update:model-value="handleToggleEnabled"
        />
      </div>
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

    <!-- ---------- Tab 内容 ---------- -->
    <!-- 数据这一层统一加载，组件里不再发重复请求。
         概览和计划共用里程碑、任务；概览还额外用快照和最新报告。
         切换 Tab 只是换组件，不会再等一次接口 -->
    <OverviewTab
      v-if="activeTab === 'overview'"
      :project-id="projectId"
      :timezone="project?.timezone"
      :milestones="milestones"
      :milestones-loading="milestonesLoading"
      :milestones-error="milestonesError"
      :tasks="tasks"
      :tasks-loading="tasksLoading"
      :tasks-error="tasksError"
      :review="review"
      :review-loading="reviewLoading"
      :review-error="reviewError"
      :snapshot="latest"
      :snapshot-loading="snapshotLoading"
      :snapshot-error="snapshotError"
    />

    <PlanTab
      v-else-if="activeTab === 'tasks'"
      :project-id="projectId"
      :timezone="project?.timezone"
      :milestones="milestones"
      :milestones-loading="milestonesLoading"
      :milestones-error="milestonesError"
      :tasks="tasks"
      :tasks-loading="tasksLoading"
      :tasks-error="tasksError"
    />

    <!-- GitTab 自己拉两个接口：提交趋势（trends）和
         分支 / 仓库状态 / 近期活动（git-dashboard） -->
    <GitTab v-else-if="activeTab === 'git'" :project-id="projectId" />

    <!-- ReportTab 自己拉报告列表和选中报告的完整内容；任务 / 里程碑沿用
         这一层已经拉过的数据，用来把证据里的 source_id 落成真实记录名 -->
    <ReportTab v-else :project-id="projectId" :tasks="tasks" :milestones="milestones" />

    <!-- 删除确认。不用 ConfirmDialog：那个只有「取消 / 删除」两颗按钮，
         误触一下就删掉了。这里要求用户把项目名原样敲一遍，
         确认按钮在名字对上之前一直禁用。
         外壳（遮罩、标题、底栏、手机端底部弹出）来自 BaseDialog，
         和其他页面的弹窗保持同一套 -->
    <!-- 编辑项目。v-if 保证每次打开都是最新的一份表单，
         项目被删 / 还没加载完时不会挂一个没有数据的弹窗 -->
    <ProjectEditModal
      v-if="project !== null"
      v-model="editDialogVisible"
      :project="project"
      @saved="handleProjectSaved"
    />

    <BaseDialog v-model="deleteDialogVisible" title="删除项目">
      <p class="delete-message">
        删除后，该项目的任务、里程碑、快照、审查报告、提醒和纠错记录都会一起删除，且无法恢复。
      </p>

      <label class="delete-field">
        <span class="delete-hint">
          请输入项目名称 <strong>{{ project?.name ?? '' }}</strong> 以确认：
        </span>
        <input
          v-model="deleteInput"
          class="delete-input"
          type="text"
          autocomplete="off"
          :placeholder="project?.name ?? ''"
          @keyup.enter="handleDeleteProject"
        />
      </label>

      <template #footer>
        <button
          type="button"
          class="btn btn--ghost"
          :disabled="deleting"
          @click="deleteDialogVisible = false"
        >
          取消
        </button>
        <button
          type="button"
          class="btn btn--danger"
          :disabled="!canConfirmDelete || deleting"
          @click="handleDeleteProject"
        >
          {{ deleting ? '删除中...' : '确认删除' }}
        </button>
      </template>
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
/* 项目启停用 Vant 的开关（和设置页同一套组件，靠尺寸变量适配桌面 / 移动端） */
import { Switch as VanSwitch, Tag as VanTag } from 'vant'
import 'vant/es/switch/style/index'
import 'vant/es/tag/style/index'
import 'vant/es/toast/style/index'
/* 统计方块的形状也跟着组件走：四个方块拼出来的东西直接喂给 StatsCard，
   字段名只在那一个地方定义 */
import StatsCard, { type StatsItem } from '@/components/StatsCard.vue'
import OverviewTab from '@/components/DetailTabs/OverviewTab.vue'
import PlanTab from '@/components/DetailTabs/PlanTab.vue'
import GitTab from '@/components/DetailTabs/GitTab.vue'
import ReportTab from '@/components/DetailTabs/ReportTab.vue'
import { deleteProject, getProjects, updateProject, type Project } from '@/api/projects'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ProjectEditModal from '@/components/project/ProjectEditModal.vue'
import { showToast } from '@/utils/toast'
import { getProjectStats, type ProjectStats } from '@/api/stats'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getTasks, type Task } from '@/api/tasks'
import { getSnapshots, type Snapshot } from '@/api/snapshots'
import { getProjectReviews, getReviewBySnapshot, type Review } from '@/api/reviews'
import { useProjectStore } from '@/stores/project'
import { externalRepoUrlOf } from '@/utils/externalRepo'

/* ---------- 当前项目 ---------- */
/* 地址是 /projects/:id（见 router/index.ts），项目 id 从路由取。
   写 computed 而不是在 setup 里读一次 Number(route.params.id)：
   读一次的话，同一页从项目 A 换到项目 B（组件被复用、不重新挂载）时
   数据不会跟着换。眼下没有从这一页跳到另一个项目的入口，
   但那是路由的事，不该由这个组件替它兜着 */
const route = useRoute()
const router = useRouter()

const projectId = computed(() => Number(route.params.id))

/* ---------- 标题区两个按钮的出口 ---------- */
/* 都跳到 /projects/:id 下的独立页面（路由名见 router/index.ts）。
   按 name + params 拼地址，不手写模板字符串：路径一改，这里跟着走 */
function goPlan(): void {
  router.push({ name: 'plan', params: { id: projectId.value } })
}

/* 「查看审查报告」落到审查历史列表（name: 'report'），不是单份报告：
   这里只知道自己有报告，不知道要看哪一份，列表页会按 id 倒序列出来 */
function goReport(): void {
  router.push({ name: 'report', params: { id: projectId.value } })
}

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

/* 里程碑列表。概览 Tab 用它挑「当前里程碑」，计划 Tab 用它列进度 */
const milestones = ref<Milestone[]>([])
const milestonesLoading = ref(true)
const milestonesError = ref('')

const tasks = ref<Task[]>([])
const tasksLoading = ref(true)
const tasksError = ref('')

/* 最近一条快照（limit=1）。标题区的「最近审查」、统计方块里的「仓库」
   和概览 Tab 的 Git 状态卡片都取自它 */
const latest = ref<Snapshot | null>(null)
const snapshotLoading = ref(true)
const snapshotError = ref('')

/* 最新一份 AI 报告（概览 Tab 的「本次审查」卡片 + 统计方块第四格）。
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

/* ---------- 项目启停 ---------- */
/* 停用只影响定时审查：调度器注册的是 `enabled = 1 AND auto_review_enabled = 1`
   的项目（jobs/scheduler.ts），后端 PUT 改完会立刻重载调度器。
   计划、历史报告和手动审查都保留，所以界面上不说「停用审查」。 */
const enabledUpdating = ref(false)

/* enabled 是 SQLite 的 INTEGER，只有 1 算启用（同 OverviewView 的判断列） */
const isEnabled = computed(() => project.value?.enabled === 1)

async function handleToggleEnabled(value: boolean | string | number): Promise<void> {
  const current = project.value
  if (current === null || enabledUpdating.value) return

  const next = value ? 1 : 0
  /* 值没变就不发请求：van-switch 每次点击都会发一次 update:model-value，
     和当前值相同时跳过，省掉一次无意义的 PUT 和调度器重载 */
  if (next === current.enabled) return

  enabledUpdating.value = true
  try {
    const updated = await updateProject(current.id, { enabled: next })
    /* 本页的 project 和 store 里的列表都要换：侧栏读的是 store，
       只改本页的话，离开再回来会看到旧状态 */
    project.value = updated
    projectStore.updateProjectInList(updated)
    showToast({
      message: next === 1 ? '已启用项目，定时审查恢复执行' : '已停用项目，定时审查已暂停',
      className: 'detail-toast',
    })
  } catch (err) {
    /* 开关是受控的（:model-value 绑 project.enabled），失败时状态没变，
       界面自然停在原位，不需要手动回滚 */
    showToast({
      message: err instanceof Error ? err.message : String(err),
      className: 'detail-toast',
    })
  } finally {
    enabledUpdating.value = false
  }
}

/* ---------- 编辑项目 ---------- */
/* 弹窗保存成功后，本页的 project 和 store 里的列表一起换：
   侧栏、设置页读的是 store，只改本页的话离开再回来会看到旧值 */
const editDialogVisible = ref(false)

function handleProjectSaved(updated: Project): void {
  const previous = project.value
  const scheduleChanged =
    previous !== null &&
    (updated.branch !== previous.branch || updated.timezone !== previous.timezone)

  project.value = updated
  projectStore.updateProjectInList(updated)

  showToast({
    message: scheduleChanged ? '已保存，定时计划已按新配置生效' : '项目信息已保存',
    className: 'detail-toast',
  })
}

/* ---------- 删除项目 ---------- */
/* 破坏性操作，要求把项目名原样敲一遍才放行。放在这一页而不是设置页：
   删除是「这个项目不要了」的决定，用户在这个项目的首页做决定最直接 */
const deleteDialogVisible = ref(false)
const deleteInput = ref('')
const deleting = ref(false)

/* trim 之后全等比较：空格和大小写都算不同。这是防误触，不是身份校验，
   苛刻一点没有副作用 */
const canConfirmDelete = computed(() => {
  const current = project.value
  return current !== null && deleteInput.value.trim() === current.name
})

function openDeleteDialog(): void {
  /* 每次打开都清空上次输入，避免半截名字留着让人以为已经确认过 */
  deleteInput.value = ''
  deleteDialogVisible.value = true
}

async function handleDeleteProject(): Promise<void> {
  const current = project.value
  if (current === null || deleting.value || !canConfirmDelete.value) return

  deleting.value = true
  try {
    await deleteProject(current.id)
    deleteDialogVisible.value = false

    /* 先刷新 store 再跳：侧栏读的是 store 里的列表，
       不刷新的话被删的项目还挂在左边，点进去才会报不存在 */
    await projectStore.fetchProjects()
    showToast({ message: '项目已删除', className: 'detail-toast' })
    router.push({ name: 'overview' })
  } catch (err) {
    /* 409：该项目有一轮定时审查正在跑，后端不删，等它结束再试 */
    showToast({
      message: err instanceof Error ? err.message : String(err),
      className: 'detail-toast',
    })
  } finally {
    deleting.value = false
  }
}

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

/* ---------- 标题区 ---------- */
/* 外部项目的完整仓库链接，详情页副标题里可点击跳转；绑定信息不全时
   退回 repo_path（迁移后的完整链接），返回空串则模板显示原文 */
const externalRepoUrl = computed(() => {
  const current = project.value
  if (current === null || current.external_platform === null) return ''
  return externalRepoUrlOf(current)
})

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
      sub: data === null ? '—' : `${data.done_count} 项已完成 · ${data.in_progress_count} 项进行中`,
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
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px，
   与设计稿不符。页面级内边距统一由 .content 提供 */
.detail {
  display: flex;
  flex-direction: column;
  /* 标题区 / 统计方块 / Tab 栏 / Tab 内容之间统一 24px。
     不用各段单独写 margin：要的间距一样，写成 gap 就不会出现
     「上面 24、下面 16」这种靠 margin 叠出来的不均匀 */
  gap: 24px;
  width: 100%;
  /* 撑满 .content 的内容盒高度，Tab 内容才能拿走剩余空间。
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

    /* 标题和右侧按钮组两端对齐。标题那一组拿走剩余宽度，
       标题过长时折行而不是把按钮挤出去 */
    .page-title-group {
      display: flex;
      align-items: center;
      gap: 8px;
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

  /* 标题右侧的「已停用」。Vant 的 type="default" 给的是灰底白字，
     在白底页面上足够显眼，又不像红色那样读到「出错了」。
     字号和标题差一档：它是一句补语，不该和项目名抢主次 */
  .project-off-tag {
    flex: 0 0 auto;
    padding: 2px 8px;
    font-size: 12px;
    line-height: 18px;
    white-space: nowrap;
    border-radius: 4px;
  }

  /* 副标题没有全局样式，得自己写（OverviewView 也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }

  .repo-link {
    color: $color-primary;
    text-decoration: none;
    overflow-wrap: anywhere;

    &:hover {
      text-decoration: underline;
    }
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

  // 红底白字，只给「删除项目」这类不可逆操作
  &--danger {
    color: $color-bg-page;
    background: $color-danger;
    border: 1px solid $color-danger;
  }

  /* 请求在途时禁用：删除中、启用切换中都要看得出「暂时点不了」 */
  &:disabled {
    opacity: 0.6;
    cursor: default;
  }
}

/* ---------- 项目启停 ---------- */
/* 标题区第三行：左说明、右开关，两端对齐（同设置页 .field--switch 的几何） */
.lifecycle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px;
  background: $color-bg-th;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.lifecycle-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* 说明文字在窄屏上折行，不把开关挤出去 */
  min-width: 0;
}

.lifecycle-title {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.lifecycle-hint {
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 开关几何和设置页一致：18px 的尺寸、打开时用本项目的蓝。
   颜色只改 CSS 变量，组件内部那支默认蓝不会漏出来 */
.lifecycle :deep(.van-switch) {
  --van-switch-size: 18px;
  --van-switch-on-background: #{$color-primary};
  flex: 0 0 auto;
}

/* ---------- 删除确认弹窗 ---------- */
.delete-message {
  /* p 默认有上下 margin */
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-primary;
}

.delete-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 16px;
}

.delete-hint {
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-secondary;
  overflow-wrap: break-word;

  /* 项目名单独加粗：用户要照着抄的就是这几个字 */
  strong {
    font-weight: 600;
    color: $color-text-primary;
  }
}

.delete-input {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  /* input 不继承页面字体，中文会变成另一套 */
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  /* 聚焦时用主色描边，和设置页的输入框同一套表现 */
  &:focus {
    border-color: $color-primary;
    outline: none;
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

/* ---------- 窄屏（≤ $breakpoint-lg） ---------- */
/* 页面高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系。
   各 Tab 组件内部的堆叠规则在各自文件里 */
@media (max-width: $breakpoint-lg) {
  .detail {
    height: auto;
    min-height: 0;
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

  /* 标题 + 三颗按钮在 375px 上放不进一行：按钮组独占第二行右对齐，
     标题拿回整行宽度，不会被挤成一两个字 */
  .page-header-row {
    flex-wrap: wrap;
    gap: 8px;
  }

  .page-header-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
    width: 100%;
  }

  /* 三颗按钮的触控高度都不足 44px（.btn 是 32px，鼠标尺寸） */
  .btn {
    min-height: 44px;
  }
}
</style>

<!-- Toast 是 teleport 到 body 上的，scoped 选择器够不着它，所以这一段不写 scoped。
     外观和 OverviewView / GitView / 提醒页的 Toast 一致：
     白底、细边框、主文字色 -->
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.detail-toast {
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
