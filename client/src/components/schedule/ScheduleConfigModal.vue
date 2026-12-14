<template>
  <!-- 定时审查配置弹窗。设置页和 Git 审查页共用同一份字段组件
       （ScheduleConfigFields）：设置页把它内嵌在卡片里，这里把它装在
       居中弹窗里，加载 / 校验 / 保存（PUT /api/projects/:id）只写这一份。

       position="center" 让 Vant 自动带上半透明 Overlay 遮罩；
       保存成功才关，失败留在原地显示原因 -->
  <van-popup
    :show="show"
    position="center"
    round
    :style="{ width: 'min(480px, calc(100vw - 32px))' }"
    :close-on-click-overlay="!saving"
    @update:show="handleVisibleChange"
  >
    <div class="schedule-panel">
      <header class="panel-header">
        <h2 class="panel-title">审查计划</h2>
        <!-- × 用文本而不是 van-icon：省一次按需引入（同 BaseDialog） -->
        <button type="button" class="panel-close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="panel-body">
        <div v-if="loading" class="panel-state">正在读取配置…</div>

        <div v-else-if="loadError" class="panel-state panel-state--error">
          <span>{{ loadError }}</span>
          <button type="button" class="panel-retry" @click="load">重试</button>
        </div>

        <!-- 和设置页卡片里是同一个组件：频率 / 执行时间 / 时区 / 两个开关。
             spacing=plain：字段组之间 16px 由 .panel-body 的 gap 给，
             不画设置页卡片里那种分割线 -->
        <ScheduleConfigFields
          v-else
          v-model:enabled="scheduleEnabled"
          v-model:frequency="frequency"
          v-model:time="runTime"
          v-model:catch-up-enabled="catchUpEnabled"
          :custom="customCron"
          :timezone="timezone"
          spacing="plain"
        />

        <p v-if="saveError" class="panel-error" role="alert">{{ saveError }}</p>
      </div>

      <footer class="panel-footer">
        <button type="button" class="btn btn--ghost" :disabled="saving" @click="close">取消</button>
        <button
          type="button"
          class="btn btn--primary"
          :disabled="loading || saving || loadError !== ''"
          @click="handleSave"
        >
          {{ saving ? '保存中…' : '保存配置' }}
        </button>
      </footer>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { Popup as VanPopup } from 'vant'
import { showToast } from '@/utils/toast'
import { getProjects, updateProject, type Project } from '@/api/projects'
import ScheduleConfigFields from '@/components/schedule/ScheduleConfigFields.vue'
import { useProjectStore } from '@/stores/project'
import { buildCron, toFormState, type FrequencyKey } from '@/utils/cron'
import 'vant/es/popup/style/index'
/* popup 的入口会连带引入 overlay；Toast 是 teleport 到 body 上的，
   外观覆盖写在文件末尾那段非 scoped 的 style 里 */
import 'vant/es/toast/style/index'

const props = defineProps<{
  show: boolean
  /* 配置哪个项目。组件自己按 id 读一次配置，调用方不用先准备好数据 */
  projectId: number
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  /* 保存成功。调用方据此同步自己页面上的计划文案，
     不用再发一次请求（响应里就是整行项目） */
  saved: [project: Project]
}>()

const projectStore = useProjectStore()

/* 界面开关是 boolean，库里是 0 / 1（SQLite 没有布尔类型），
   读回来的那一刻转换一次，模板里不再处理 */
const scheduleEnabled = ref(false)
const frequency = ref<FrequencyKey>('weekdays')
const runTime = ref('09:00')
const timezone = ref('')
/* 错过补跑开关（projects.catch_up_enabled 0 / 1 → boolean） */
const catchUpEnabled = ref(true)
/* 自定义表达式。非空时下拉多出「自定义」一项，保存时原样回传 */
const customCron = ref('')

const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const saveError = ref('')

/* 没有 GET /api/projects/:id，取全量再筛（同设置页） */
async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  saveError.value = ''

  try {
    const all = await getProjects()
    const project = all.find((item) => item.id === props.projectId) ?? null

    if (!project) {
      loadError.value = `项目 ${props.projectId} 不存在`
      return
    }

    timezone.value = project.timezone
    scheduleEnabled.value = project.auto_review_enabled === 1
    catchUpEnabled.value = project.catch_up_enabled !== 0

    /* 频率 / 时间 / 自定义三件套由 utils/cron 统一拆，
       和设置页读到同一份 cron 时得到同一组控件值 */
    const form = toFormState(project.cron_expression)
    frequency.value = form.frequency
    runTime.value = form.time
    customCron.value = form.custom
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

/* 每次打开都重新读一次，不缓存上一次的结果：别的页面可能刚改过配置 */
watch(
  () => [props.show, props.projectId] as const,
  ([visible]) => {
    if (visible) void load()
  },
  { immediate: true },
)

function close(): void {
  /* 保存在途时不许关：请求已经发出去了，关掉会让用户以为没保存 */
  if (saving.value) return
  emit('update:show', false)
}

function handleVisibleChange(value: boolean): void {
  emit('update:show', value)
}

async function handleSave(): Promise<void> {
  if (loading.value || saving.value || loadError.value !== '') return

  saveError.value = ''

  const expression = buildCron(runTime.value, frequency.value, customCron.value)
  if (!expression) {
    saveError.value = '请选择执行时间'
    return
  }

  saving.value = true
  try {
    /* 只发这两列。PUT 是补丁式的；后端发现定时配置变化后
       会就地重载调度器（catchUp: false），不用重启 */
    const updated = await updateProject(props.projectId, {
      auto_review_enabled: scheduleEnabled.value ? 1 : 0,
      cron_expression: expression,
      catch_up_enabled: catchUpEnabled.value ? 1 : 0,
    })

    /* 同步 store 里的项目行：设置页和 Git 审查页读的都是那一份，
       不同步的话切走再回来会看到旧计划 */
    projectStore.updateProjectInList(updated)
    emit('saved', updated)

    emit('update:show', false)
    showToast({ message: '审查计划已更新', className: 'schedule-toast' })
  } catch (err) {
    /* 失败留在弹窗里并显示原因：关掉的话用户只看到旧的计划文案，
       不知道自己刚才那次保存没成 */
    saveError.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 面板撑满 popup */
.schedule-panel {
  display: flex;
  flex-direction: column;
  max-height: min(640px, calc(100vh - 64px));
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.panel-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.panel-close {
  width: 32px;
  height: 32px;
  /* 负右边距：符号四周自带空白，不往回挪一点会比标题明显靠里 */
  margin-right: -8px;
  padding: 0;
  font-size: 20px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

/* 内容区自己滚：矮屏时标题栏和底部按钮原地不动 */
.panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 16px;
  padding: 16px;
  overflow-y: auto;
}

.panel-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px 0;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

.panel-retry,
.panel-error {
  font-size: 12px;
}

.panel-retry {
  padding: 0;
  font-family: inherit;
  color: $color-primary;
  background: none;
  border: none;
  cursor: pointer;
}

.panel-error {
  margin: 0;
  line-height: 1.5;
  color: $color-danger;
}

.panel-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid $color-border;
}

/* ---------- 按钮 ---------- */
/* 和页面级 .btn 同一套外观。抽出来的组件不能依赖父页面的 scoped 样式，
   这里自己写一份 */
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
  .panel-header {
    height: 56px;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .panel-close {
    width: 44px;
    height: 44px;
  }

  .panel-footer {
    padding-bottom: calc(12px + env(safe-area-inset-bottom));

    .btn {
      min-height: 44px;
    }
  }
}
</style>

<!-- 保存成功的 Toast。这段不写 scoped：Toast 是 teleport 到 body 上的，
     scoped 选择器要求节点带本组件的 data-v 属性，弹出去的那一块没有。
     外观和 GitView / SettingsView 的 Toast 一致（白底卡片 + 细边框） -->
<style lang="scss">
@use '@/styles/variables' as *;

.van-toast.schedule-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};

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
}
</style>
