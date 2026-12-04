<template>
  <!-- 编辑当前用户的姓名。入口是侧栏底部的用户信息条。
       表单用组件内的临时副本（draftName），点「取消」或关闭弹窗直接丢弃，
       不会改动 store 里已保存的值。 -->
  <van-popup
    :show="show"
    position="center"
    round
    :style="{ width: 'min(480px, calc(100vw - 32px))' }"
    :close-on-click-overlay="!saving"
    @update:show="handleVisibleChange"
  >
    <div class="profile-panel">
      <header class="panel-header">
        <h2 class="panel-title">编辑个人信息</h2>
        <!-- × 用文本而不是 van-icon：省一次按需引入（同 AiDataScopeModal） -->
        <button type="button" class="panel-close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="panel-body">
        <van-field
          v-model="draftName"
          label="姓名"
          label-width="56px"
          placeholder="请输入姓名"
          maxlength="20"
          show-word-limit
          clearable
          :error-message="nameError"
          @update:model-value="nameError = ''"
        />

        <p v-if="saveError" class="panel-error" role="alert">{{ saveError }}</p>
      </div>

      <footer class="panel-footer">
        <button type="button" class="btn btn--ghost" :disabled="saving" @click="close">取消</button>
        <button type="button" class="btn btn--primary" :disabled="saving" @click="handleSave">
          {{ saving ? '保存中…' : '保存' }}
        </button>
      </footer>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { Field as VanField, Popup as VanPopup } from 'vant'
import 'vant/es/field/style/index'
import 'vant/es/popup/style/index'
import 'vant/es/toast/style/index'

import { useUserStore } from '@/stores/user'
import { showToast } from '@/utils/toast'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  'update:show': [value: boolean]
}>()

const userStore = useUserStore()

/* 临时副本。只有保存成功才会写回 store，取消 / 关闭不污染已有值 */
const draftName = ref('')

const nameError = ref('')
const saveError = ref('')
const saving = ref(false)

/* 每次打开都从 store 重新回显：上次取消后的草稿不会残留 */
watch(
  () => props.show,
  (visible) => {
    if (!visible) return

    draftName.value = userStore.name
    nameError.value = ''
    saveError.value = ''
    saving.value = false
  },
  { immediate: true },
)

function close(): void {
  /* 保存在途时不许关：请求已经发出去了，关掉会让用户以为没保存 */
  if (saving.value) return
  emit('update:show', false)
}

function handleVisibleChange(value: boolean): void {
  if (!value && saving.value) return
  emit('update:show', value)
}

async function handleSave(): Promise<void> {
  if (saving.value) return

  const name = draftName.value.trim()
  if (name === '') {
    nameError.value = '请输入姓名'
    return
  }

  nameError.value = ''
  saveError.value = ''
  saving.value = true

  try {
    /* 由 user store 调 PUT /api/user/profile 落库，成功后才回写内存和缓存；
       失败会抛错，在下面留在弹窗里显示 */
    await userStore.updateName(name)
    emit('update:show', false)
    showToast('修改成功')
  } catch (err) {
    /* 失败留在弹窗里显示原因，用户可以直接重试 */
    saveError.value = err instanceof Error ? err.message : '保存失败，请重试'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.profile-panel {
  display: flex;
  flex-direction: column;
  max-height: min(480px, calc(100vh - 64px));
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

.panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 8px 0;
  overflow-y: auto;

  /* 输入框整体加高，保证触控目标 ≥ 44px（CLAUDE.md 第六点五节）。
     Vant 默认 44px，这里显式写出来，改主题变量时不会掉下去 */
  :deep(.van-field) {
    min-height: 44px;
    padding-top: 10px;
    padding-bottom: 10px;
  }

  :deep(.van-field__label) {
    color: $color-text-primary;
  }
}

.panel-error {
  margin: 0;
  padding: 0 16px;
  font-size: 12px;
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
   这里自己写一份（同 AiDataScopeModal） */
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
