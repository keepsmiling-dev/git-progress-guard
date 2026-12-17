<template>
  <!-- 设置页外壳：标题、保存入口、Tab 栏，两屏内容各自是一个组件。
       「常规设置」的业务状态留在这里——「保存更改」在标题栏里，属于两屏
       共用的外壳；「平台集成」是账号级的，完全由组件自己管理。
       字段的通用结构（label + 小字说明 + 控件）见两个 Tab 组件的样式 -->

  <div class="settings">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐（同 OverviewView / PlanView / GitView） -->
      <div class="page-header-row">
        <h1 class="page-title">设置</h1>

        <!-- 平台集成 Tab 有自己的保存入口，这里的「保存更改」只属于
             常规设置，切过去就收起来，免得看成一个按钮能存两样东西 -->
        <div v-if="activeTab !== 'platform'" class="page-header-actions">
          <!-- 保存结果就地显示在按钮左边，不用 Toast：
               这一页只有一处提交入口，写在这里不会被别的提示挤掉 -->
          <span v-if="saveError" class="save-status save-status--error">
            {{ saveError }}
          </span>
          <span v-else-if="saveMessage" class="save-status">{{ saveMessage }}</span>

          <!-- 「保存更改」是常规设置唯一的提交入口。加载中 / 保存在途时禁用：
               配置还没读回来就保存，会用默认值把库里的值盖掉 -->
          <button
            type="button"
            class="btn btn--primary"
            :disabled="loading || saving || !!loadError"
            @click="handleSave"
          >
            {{ saving ? '保存中…' : '保存更改' }}
          </button>
        </div>
      </div>

      <!-- 第二行：副标题。当前项目固定为 1（M1 单项目占位，同 GitView /
           项目计划页），项目名和配置都从这个项目的接口数据来。
           平台授权是账号级的，副标题要跟着说清楚它不随项目变 -->
      <p v-if="activeTab === 'platform'" class="page-subtitle">
        全局平台账号凭证。授权一次，所有项目复用；Token 加密保存在本机。
      </p>
      <p v-else-if="loadError" class="page-subtitle page-subtitle--error">
        读取项目配置失败：{{ loadError }}
      </p>
      <p v-else class="page-subtitle">
        项目级审查计划与数据范围。当前项目：{{ projectName || '加载中…' }}。
      </p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 下划线是 .tab--active 的 ::after，不是这个容器的 border-bottom：
           容器上那条 1px 灰线是两个 Tab 共用的分割线，贯穿整宽，
           蓝色的激活下划线压在它上面（见 style 里的 bottom: -1px）。
           和项目计划页的 .tabs 是同一套外观 -->
    <div class="tabs">
      <!-- 两个 Tab 是互斥的两屏：「常规设置」放全部项目级卡片，
           「平台集成」是账号级凭证，点它整块换掉。
           切换走 activeTab，不做锚点滚动——两屏内容互斥，滚过去也没有东西 -->
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        class="tab"
        :class="{ 'tab--active': activeTab === tab.name }"
        @click="selectTab(tab.name)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 两屏都保持挂载，用 v-show 切换：切走再回来不会丢掉未保存的编辑，
         也不会因为重新挂载再拉一次授权列表。display: none 不参与 flex 布局，
         所以同一时刻只有一块占据标题区和 Tab 栏之外的剩余高度 -->
    <GeneralSettingsTab
      v-show="activeTab === 'general'"
      v-model:schedule-enabled="scheduleEnabled"
      v-model:frequency="frequency"
      v-model:run-time="runTime"
      v-model:catch-up-enabled="catchUpEnabled"
      :custom-cron="customCron"
      v-model:timezone="timezone"
      v-model:milestone-reminder-days="milestoneReminderDays"
      v-model:task-stale-days="taskStaleDays"
      v-model:review-failed-reminder="reviewFailedReminder"
      v-model:reminder-milestone-deadline="reminderMilestoneDeadline"
      v-model:reminder-stale-task="reminderStaleTask"
      v-model:reminder-overdue-task="reminderOverdueTask"
      v-model:reminder-many-changes="reminderManyChanges"
      v-model:reminder-ai-failed="reminderAiFailed"
      v-model:retention-days="retentionDays"
      v-model:ai-data-scope="aiDataScope"
      @export-reviews="openExportDialog"
    />

    <PlatformSettingsTab v-show="activeTab === 'platform'" />

    <!-- 周期报告导出（FR-11）：起止日期按项目时区自然日解释，默认最近 30 天 -->
    <BaseDialog v-model="exportDialogVisible" title="导出审查记录">
      <div class="export-field">
        <label class="export-label" for="export-from">开始日期</label>
        <input id="export-from" v-model="exportFrom" class="export-control" type="date" />
      </div>
      <div class="export-field">
        <label class="export-label" for="export-to">结束日期</label>
        <input id="export-to" v-model="exportTo" class="export-control" type="date" />
      </div>
      <p class="export-hint">
        按项目时区（{{ exportTimezone }}）的自然日计算，起止两天都包含；导出为 Markdown 文件。
      </p>
      <p v-if="exportRangeError" class="export-error" role="alert">{{ exportRangeError }}</p>
      <p v-else-if="exportError" class="export-error" role="alert">{{ exportError }}</p>

      <template #footer>
        <button
          type="button"
          class="export-btn"
          :disabled="exportLoading"
          @click="exportDialogVisible = false"
        >
          取消
        </button>
        <button
          type="button"
          class="export-btn export-btn--primary"
          :disabled="exportLoading || exportRangeError !== ''"
          @click="handleExportReviews"
        >
          {{ exportLoading ? '导出中…' : '导出' }}
        </button>
      </template>
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
/* 常规设置的项目级配置由本页负责加载和保存：
   GET 取全量项目列表再按 id 筛，PUT 一次提交定时配置、提醒阈值和数据范围。
   字段展示在 GeneralSettingsTab 里，通过具名 v-model 共用这一份状态。 */
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getProjects, updateProject } from '@/api/projects'
import { exportProjectReviews } from '@/api/reviews'
import {
  DEFAULT_AI_DATA_SCOPE,
  toAiDataScope,
  toAiDataScopePatch,
  type AiDataScope,
} from '@/api/dataScope'
import BaseDialog from '@/components/common/BaseDialog.vue'
import GeneralSettingsTab from '@/components/settings/GeneralSettingsTab.vue'
import PlatformSettingsTab from '@/components/settings/PlatformSettingsTab.vue'
import { useProjectStore } from '@/stores/project'
import {
  buildCron,
  DEFAULT_TIMEZONE,
  isValidTimezone,
  toFormState,
  type FrequencyKey,
} from '@/utils/cron'
import { defaultExportRange } from '@/utils/exportRange'

/* ---------- Tab ---------- */
/* Tab 名用英文标识符存、中文放 label，界面只展示 label
   （同 CLAUDE.md 铁律 10 的做法，也同项目计划页）。
   不直接拿中文当判断条件——文案一改，比较就静默失效 */
type TabName = 'general' | 'platform'

interface SettingsTab {
  name: TabName
  label: string
}

const tabs: SettingsTab[] = [
  { name: 'general', label: '常规设置' },
  { name: 'platform', label: '平台集成' },
]

const route = useRoute()
const router = useRouter()

const TAB_NAMES: TabName[] = ['general', 'platform']

/* 合并前三个 Tab 时留下的地址（?tab=plan / scope / reminder）仍然可能
   存在书签或旧链接里，这三种一律落到「常规设置」，不要因为认不出就
   渲染成空白。判断用名字而不是下标，Tab 数量变化不会让激活项错位 */
const LEGACY_GENERAL_TABS = ['plan', 'scope', 'reminder']

/* 从添加项目页的「去设置页面配置 Token」跳过来时带 ?tab=platform
   （见 Step1Connect 的 goSettings），直接停在平台集成那一屏。
   非法值一律落回常规设置，免得地址里随便写个 tab=xx 就把内容弄成空白 */
function initialTab(): TabName {
  const raw = route.query.tab
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return 'general'
  if (LEGACY_GENERAL_TABS.includes(value)) return 'general'
  if ((TAB_NAMES as string[]).includes(value)) return value as TabName
  return 'general'
}

const activeTab = ref<TabName>(initialTab())

/* 切 Tab 时同步地址上的 query：刷新后还停在同一个 Tab，
   而不是回到默认的常规设置。general 是默认值，不写进地址 */
function selectTab(name: TabName): void {
  activeTab.value = name
  const query = { ...route.query }
  if (name === 'general') {
    delete query.tab
  } else {
    query.tab = name
  }
  void router.replace({ query })
}

/* ---------- 当前项目 ---------- */
/* 项目 id 从地址的 /projects/:id 取，store 只做兜底。
   改配置前一定读的是地址里那个项目的记录 */
const projectStore = useProjectStore()
const projectId = computed(() => Number(route.params.id) || projectStore.currentProjectId)

/* ---------- 常规设置（GET / PUT /api/projects/:id） ---------- */
/* 字段组件在 GeneralSettingsTab 里；cron 的拼 / 拆在 utils/cron 里，
   和 Git 审查页的配置弹窗共用同一套实现 */

const projectName = ref('')
/* 界面开关是 boolean，库里是 0 / 1（SQLite 没有布尔类型），
   读回来的那一刻转换一次，模板里不再处理 */
const scheduleEnabled = ref(false)
const frequency = ref<FrequencyKey>('weekdays')
const runTime = ref('09:00')
/* 错过补跑开关（projects.catch_up_enabled 0 / 1 → boolean） */
const catchUpEnabled = ref(true)
const timezone = ref('')
/* 自定义表达式。非空时频率下拉多出「自定义」一项并选中它，
   避免这一页把一个界面表达不了的 cron 悄悄改成某个预设频率 */
const customCron = ref('')

/* 频率 + 执行时间最终只对应一个 cron 表达式，保存的就是它。
   时间留空时是空串，保存时据此拦下（原生时间框不会给出非法值） */
const cronExpression = computed(() => buildCron(runTime.value, frequency.value, customCron.value))

/* 把接口返回的表达式写进表单状态。拆的规则在 utils/cron 的 toFormState，
   和弹窗读到同一份 cron 时得到同一组控件值 */
function applyExpression(value: string | null): void {
  const form = toFormState(value)
  frequency.value = form.frequency
  runTime.value = form.time
  customCron.value = form.custom
}

/* 提醒阈值（GET / PUT /api/projects/:id）。
   数字框清空时 v-model.number 给回空串而不是数字，所以类型是 number | string，
   保存前统一走 parseDays 校验 */
const milestoneReminderDays = ref<number | string>(7)
const taskStaleDays = ref<number | string>(5)
const reviewFailedReminder = ref(true)
/* 提醒规则单项开关（FR-07）。库里是 0 / 1，界面用 boolean */
const reminderMilestoneDeadline = ref(true)
const reminderStaleTask = ref(true)
const reminderOverdueTask = ref(true)
const reminderManyChanges = ref(true)
const reminderAiFailed = ref(true)
/* 历史保留天数：0 = 永久。老项目升级后是 0，新项目后端写 90 */
const retentionDays = ref<number>(0)

/* AI 数据范围（FR-10）。字段抽到了 components/data-scope/AiDataScopeFields，
   这里只保留受控状态；读写映射在 api/dataScope.ts，和报告页弹窗共用 */
const aiDataScope = ref<AiDataScope>({ ...DEFAULT_AI_DATA_SCOPE })

/* loading 初值给 true：请求在 onMounted 里发，组件挂载后到数据回来之前
   会先渲染一次，初值给 false 的话那一次表单会闪一下默认值 */
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
/* 保存结果。成功和失败分开存，界面按优先级显示一种 */
const saveMessage = ref('')
const saveError = ref('')

/* 阈值天数：必须是 >= 1 的整数。空串（清空输入框）、0、负数、小数都算无效。
   后端（projects.ts 的 PUT）也按同一口径校验，两边各拦一次：
   前端给即时提示，后端防绕过界面直接调接口 */
function parseDays(value: number | string): number | null {
  if (typeof value === 'string' && value.trim() === '') return null
  const days = Number(value)
  return Number.isInteger(days) && days >= 1 ? days : null
}

/* ---------- 加载 / 保存 ---------- */
async function load(): Promise<void> {
  loading.value = true
  try {
    /* 没有 GET /api/projects/:id，取全量再筛（同 DetailView） */
    const all = await getProjects()
    const found = all.find((item) => item.id === projectId.value) ?? null

    if (!found) {
      loadError.value = `项目 ${projectId.value} 不存在`
      return
    }

    projectName.value = found.name
    /* 时区列理论上有默认值；读不到时退回默认，不让输入框空着 */
    timezone.value = found.timezone || DEFAULT_TIMEZONE
    /* 0 / 1 → boolean。只认 1，其余（0、NULL）都当关 */
    scheduleEnabled.value = found.auto_review_enabled === 1
    catchUpEnabled.value = found.catch_up_enabled !== 0
    applyExpression(found.cron_expression)
    /* 阈值列是 NOT NULL 且建表时有默认值，老库也已经 ALTER 补过，
       这里拿到的必定是数字；仍然用 ?? 兜一层，防止读到旧版本后端 */
    milestoneReminderDays.value = found.milestone_reminder_days ?? 7
    taskStaleDays.value = found.task_stale_days ?? 5
    reviewFailedReminder.value = found.review_failed_reminder_enabled !== 0
    reminderMilestoneDeadline.value = found.reminder_milestone_deadline_enabled !== 0
    reminderStaleTask.value = found.reminder_stale_task_enabled !== 0
    reminderOverdueTask.value = found.reminder_overdue_task_enabled !== 0
    reminderManyChanges.value = found.reminder_many_changes_enabled !== 0
    reminderAiFailed.value = found.reminder_ai_failed_enabled !== 0
    /* 老项目是 0（永久），新项目是 90；读不到时也按 0 兜底，
       不能默认成 90——那等于替用户开启清理 */
    retentionDays.value = found.retention_days ?? 0
    aiDataScope.value = toAiDataScope(found)
    loadError.value = ''
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

async function handleSave(): Promise<void> {
  /* 配置没读回来就不能保存：表单里是默认值，PUT 会把库里的值盖成默认值 */
  if (loading.value || saving.value || loadError.value) return

  saveMessage.value = ''
  saveError.value = ''

  const expression = cronExpression.value
  if (!expression) {
    saveError.value = '请选择执行时间'
    return
  }

  /* 阈值先校验再发请求：不清空、不小于 1。同样在按钮左边给出原因，
     和「请选择执行时间」走同一条提示路径 */
  const milestoneDays = parseDays(milestoneReminderDays.value)
  if (milestoneDays === null) {
    saveError.value = '里程碑提前提醒需要填写不小于 1 的整数天数'
    return
  }

  const staleDays = parseDays(taskStaleDays.value)
  if (staleDays === null) {
    saveError.value = '任务未更新提醒需要填写不小于 1 的整数天数'
    return
  }

  const timezoneValue = timezone.value.trim()
  if (!isValidTimezone(timezoneValue)) {
    saveError.value = '项目时区不是合法的 IANA 时区名'
    return
  }

  const previousTimezone = timezone.value
  saving.value = true
  try {
    /* 只发改动的两栏。后端收到定时字段会重载调度器，
       下一次触发就用新的 cron / 时区 */
    const updated = await updateProject(projectId.value, {
      auto_review_enabled: scheduleEnabled.value ? 1 : 0,
      cron_expression: expression,
      catch_up_enabled: catchUpEnabled.value ? 1 : 0,
      timezone: timezoneValue,
      milestone_reminder_days: milestoneDays,
      task_stale_days: staleDays,
      review_failed_reminder_enabled: reviewFailedReminder.value ? 1 : 0,
      reminder_milestone_deadline_enabled: reminderMilestoneDeadline.value ? 1 : 0,
      reminder_stale_task_enabled: reminderStaleTask.value ? 1 : 0,
      reminder_overdue_task_enabled: reminderOverdueTask.value ? 1 : 0,
      reminder_many_changes_enabled: reminderManyChanges.value ? 1 : 0,
      reminder_ai_failed_enabled: reminderAiFailed.value ? 1 : 0,
      retention_days: retentionDays.value,
      /* 数据范围和其余项目配置一次提交：两次请求会出现
         「前一半存了、后一半失败」的半保存状态 */
      ...toAiDataScopePatch(aiDataScope.value),
    })

    /* 用响应回写表单：后端会做 trim 之类的处理，以后端为准，
       避免界面上显示的和库里存的不一致 */
    scheduleEnabled.value = updated.auto_review_enabled === 1
    catchUpEnabled.value = updated.catch_up_enabled !== 0
    applyExpression(updated.cron_expression)
    timezone.value = updated.timezone || DEFAULT_TIMEZONE
    milestoneReminderDays.value = updated.milestone_reminder_days ?? 7
    taskStaleDays.value = updated.task_stale_days ?? 5
    reviewFailedReminder.value = updated.review_failed_reminder_enabled !== 0
    reminderMilestoneDeadline.value = updated.reminder_milestone_deadline_enabled !== 0
    reminderStaleTask.value = updated.reminder_stale_task_enabled !== 0
    reminderOverdueTask.value = updated.reminder_overdue_task_enabled !== 0
    reminderManyChanges.value = updated.reminder_many_changes_enabled !== 0
    reminderAiFailed.value = updated.reminder_ai_failed_enabled !== 0
    retentionDays.value = updated.retention_days ?? 0
    aiDataScope.value = toAiDataScope(updated)
    /* 同步 store 里的项目行：顶栏、审查历史、Git 审查页都从 store 取时区。
       不更新的话刚改完时区这些地方还会按旧项目对象显示旧时区 */
    projectStore.updateProjectInList(updated)
    /* 时区变了，后端已重载调度器；提示里说清楚，避免用户以为要重启 */
    saveMessage.value =
      previousTimezone.trim() !== updated.timezone ? '已保存，定时计划已按新配置生效' : '已保存'
  } catch (err) {
    saveError.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}

/* ---------- 周期报告导出（FR-11） ---------- */
const exportDialogVisible = ref(false)
const exportFrom = ref('')
const exportTo = ref('')
const exportLoading = ref(false)
const exportError = ref('')

const exportTimezone = computed(() => {
  const value = timezone.value.trim()
  return value !== '' && isValidTimezone(value) ? value : DEFAULT_TIMEZONE
})

const exportRangeError = computed(() => {
  const from = exportFrom.value.trim()
  const to = exportTo.value.trim()

  if (from === '' || to === '') return '请选择开始日期和结束日期'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return '日期格式不正确'
  }
  if (from > to) return '开始日期不能晚于结束日期'
  return ''
})

/* 默认最近 30 天（含项目时区的今天），日期加减与浏览器/服务端时区无关 */
function openExportDialog(): void {
  const range = defaultExportRange(exportTimezone.value)
  exportFrom.value = range.from
  exportTo.value = range.to
  exportError.value = ''
  exportDialogVisible.value = true
}

async function handleExportReviews(): Promise<void> {
  if (exportLoading.value) return
  exportError.value = ''

  const from = exportFrom.value.trim()
  const to = exportTo.value.trim()
  /* 区间非法时按钮已禁用；这里再挡一次，绝不发出会导出全量的请求 */
  if (exportRangeError.value !== '') return

  exportLoading.value = true
  try {
    const text = await exportProjectReviews(projectId.value, from, to)
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `reviews-${projectId.value}-${from}-${to}.md`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    exportDialogVisible.value = false
  } catch (err) {
    exportError.value = err instanceof Error ? err.message : String(err)
  } finally {
    exportLoading.value = false
  }
}

/* 当前项目变了就重读配置。immediate 同时顶替首屏加载 */
watch(projectId, () => void load(), { immediate: true })
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px */
.settings {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 当前 Tab 之间统一 16px */
  gap: 16px;
  width: 100%;
  /* 和详情 / 计划 / Git 审查页一致：撑满 .content 的确定高度，
     当前 Tab 按份数填充剩余空间，整页不滚 */
  height: 100%;
  min-height: 0;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* header 不该参与伸缩，高度就是内容高度 */
  flex: 0 0 auto;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    /* 「保存更改」只在常规设置出现。不预留高度的话，切到平台集成时
       这一行会从按钮的 32px 缩到标题行高 26px，下面整页往上跳 6px */
    min-height: 32px;
  }

  &-actions {
    display: flex;
    gap: 8px;
  }

  /* 全局 .page-title（index.scss）里颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量 */
  .page-title {
    color: $color-text-primary;
  }

  /* 副标题没有全局样式，得自己写（其余几个页面也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;

    /* 配置读取失败时整条换成错误原因，颜色跟着变 */
    &--error {
      color: $color-danger;
    }
  }
}

/* 窄屏下平台集成的副标题（「全局平台账号凭证…」）比常规设置多一行。
   不给两行的高度，切换 Tab 时下面的 Tab 栏和内容会跟着上下跳；
   这里按 13px 字号两行（各 17px）预留 */
@media (max-width: $breakpoint-md) {
  .page-subtitle {
    min-height: 34px;
  }
}

/* ---------- 保存结果 ---------- */
/* 按钮左边的一行小字。成功用状态绿，失败用状态红 */
.save-status {
  font-size: 13px;
  color: $color-success;

  &--error {
    color: $color-danger;
  }
}

/* ---------- 按钮 ---------- */
/* 只在标题栏用（「保存更改」）。两个 Tab 组件各自带一份自己的按钮样式：
   scoped 样式不会跨组件生效，拆开之后各管各的间距 */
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

  /* 加载中 / 保存在途。只降透明度、不换颜色 */
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  // 蓝底白字
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- Tab 栏 ---------- */
/* 和项目计划页的 .tabs 逐条一致 */
.tabs {
  display: flex;
  /* Tab 之间 24px。不给 .tab 加左右 padding：下划线要正好等于文字宽度 */
  gap: 24px;
  /* 两个 Tab 共用的分割线，贯穿整宽 */
  border-bottom: 1px solid $color-border;
  flex: 0 0 auto;
}

.tab {
  /* ::after 要贴着这个按钮的下沿定位 */
  position: relative;
  flex: 0 0 auto;
  /* 只留下边距，把文字和分割线之间撑开 12px */
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 激活态的 2px 下划线。bottom: -1px 让下划线的下沿和分割线的下沿齐平，
       看上去是「一条 2px 蓝线压在分割线上」而不是叠成 3px */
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

/* ---------- 周期导出弹窗 ---------- */
.export-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.export-label {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.export-control {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }
}

.export-hint {
  margin: 4px 0 0;
  font-size: 12px;
  color: $color-text-secondary;
}

.export-error {
  margin: 4px 0 0;
  font-size: 12px;
  color: $color-danger;
}

.export-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  &--primary {
    color: #fff;
    background: $color-primary;
    border-color: $color-primary;
  }
}
</style>
