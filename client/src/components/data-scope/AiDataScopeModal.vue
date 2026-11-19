<template>
  <!-- AI 数据范围的设置弹窗。设置页把字段组件直接内嵌在卡片里，
       报告页通过这个弹窗打开同一份表单（同 ScheduleConfigFields / Modal）。

       组件自己按 projectId 读写 api/dataScope.ts：调用方只给项目 id，
       不用先准备好配置；保存成功后关闭并回调 -->
  <van-popup
    :show="show"
    position="center"
    round
    :style="{ width: 'min(480px, calc(100vw - 32px))' }"
    :close-on-click-overlay="!saving"
    @update:show="handleVisibleChange"
  >
    <div class="scope-panel">
      <header class="panel-header">
        <h2 class="panel-title">AI 数据范围</h2>
        <!-- × 用文本而不是 van-icon：省一次按需引入（同 ScheduleConfigModal） -->
        <button type="button" class="panel-close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="panel-body">
        <div v-if="loading" class="panel-state">正在读取配置…</div>

        <div v-else-if="loadError" class="panel-state panel-state--error">
          <span>{{ loadError }}</span>
          <button type="button" class="panel-retry" @click="load">重试</button>
        </div>

        <AiDataScopeFields v-else v-model="scope" spacing="plain" />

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
import 'vant/es/popup/style/index'
import {
  DEFAULT_AI_DATA_SCOPE,
  getAiDataScope,
  saveAiDataScope,
  type AiDataScope,
} from '@/api/dataScope'
import AiDataScopeFields from './AiDataScopeFields.vue'

const props = defineProps<{
  show: boolean
  /* 配置哪个项目。组件自己按 id 读写，调用方不用先准备好数据 */
  projectId: number
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
  /* 保存成功。调用方据此同步自己页面上的状态，不用再发一次请求
     （响应里就是整行项目映射出的最新配置） */
  saved: [scope: AiDataScope]
}>()

/* 表单状态。加载完成前用默认值占位，但按钮是禁用的，
   不会把默认值误存回去 */
const scope = ref<AiDataScope>({ ...DEFAULT_AI_DATA_SCOPE })

const loading = ref(false)
const loadError = ref('')
const saving = ref(false)
const saveError = ref('')

/* 每次打开都重新读：别的页面可能刚改过配置 */
async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  saveError.value = ''

  try {
    scope.value = await getAiDataScope(props.projectId)
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

/* 打开时加载；切了项目也重新读（同 ScheduleConfigModal） */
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
  saving.value = true

  try {
    const saved = await saveAiDataScope(props.projectId, scope.value)
    /* 用响应回写：以后端为准，避免界面上显示的和库里存的不一致 */
    scope.value = saved
    /* 提示交给调用方：报告页自己有一套绿色 Toast，
       弹窗再弹一个 Vant Toast 会叠成两层 */
    emit('saved', saved)
    emit('update:show', false)
  } catch (err) {
    /* 失败留在弹窗里显示原因：关掉的话用户只看到旧配置，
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
.scope-panel {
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
   这里自己写一份（同 ScheduleConfigModal） */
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
