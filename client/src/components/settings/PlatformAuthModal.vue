<template>
  <!-- 平台授权弹窗：复用设置页「平台集成」的同一套表单与保存接口。
       保存走 POST /api/settings/credentials，后端先拿 Token 验证远端、
       通过后才加密落库；Token 只在输入框里出现，不落日志、不回显 -->
  <van-popup
    :show="show"
    position="center"
    round
    :style="{ width: 'min(440px, calc(100vw - 32px))' }"
    :close-on-click-overlay="!saving"
    @update:show="handleVisibleChange"
  >
    <div class="auth-panel">
      <header class="panel-header">
        <h2 class="panel-title">{{ lockPlatform ? '重新授权平台' : '平台授权' }}</h2>
        <button
          type="button"
          class="panel-close"
          aria-label="关闭"
          :disabled="saving"
          @click="close"
        >
          ×
        </button>
      </header>

      <form class="panel-body" @submit.prevent="handleSave">
        <div class="field">
          <label class="field-label" for="auth-modal-platform">平台</label>
          <!-- 重新授权时锁住平台：这次保存会覆盖该平台原有凭据，
               允许改选会变成「以为在修 GitHub，实际新存了 GitLab」 -->
          <select
            id="auth-modal-platform"
            v-model="form.platform"
            class="field-control"
            :disabled="saving || lockPlatform"
          >
            <option v-for="option in PLATFORM_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="auth-modal-token">Personal Access Token</label>
          <input
            id="auth-modal-token"
            v-model="form.token"
            class="field-control"
            type="password"
            placeholder="保存后不再显示"
            autocomplete="new-password"
            :disabled="saving"
          />
          <p class="field-hint">
            Token 加密保存在本机，不会显示在页面上，也不会进入发给 AI 的数据。
          </p>
        </div>

        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>

        <div class="form-actions">
          <button type="button" class="btn btn--ghost" :disabled="saving" @click="close">
            取消
          </button>
          <button type="submit" class="btn btn--primary" :disabled="saving">
            {{
              saving
                ? `正在向 ${platformLabel(form.platform)} 验证…`
                : '保存并测试连接'
            }}
          </button>
        </div>
      </form>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { Popup as VanPopup } from 'vant'
import 'vant/es/popup/style/index'
import { saveCredential, type PlatformId } from '@/api/settings'
import { PLATFORM_OPTIONS, platformLabel } from './platformOptions'

const props = withDefaults(
  defineProps<{
    show: boolean
    /* 打开时默认选中的平台（重新授权时就是失效的那个平台） */
    presetPlatform?: PlatformId | null
    /* 重新授权时锁住平台下拉 */
    lockPlatform?: boolean
  }>(),
  { presetPlatform: null, lockPlatform: false },
)

const emit = defineEmits<{
  'update:show': [value: boolean]
  /* 保存并验证成功。带平台和远端确认的账号名，调用方据此刷新并选中 */
  saved: [payload: { platform: PlatformId; username: string }]
}>()

const form = ref({
  platform: 'github' as PlatformId,
  token: '',
})
const formError = ref('')
const saving = ref(false)

function resetForm(): void {
  form.value = {
    platform: props.presetPlatform ?? 'github',
    token: '',
  }
  formError.value = ''
}

watch(
  () => props.show,
  (visible) => {
    if (visible) resetForm()
  },
)

function close(): void {
  /* 验证在途时不许关：请求已经发出去了，关掉会让用户以为没保存 */
  if (saving.value) return
  /* 取消也把 Token 清掉：明文没有理由在内存里多留一份 */
  form.value.token = ''
  formError.value = ''
  emit('update:show', false)
}

function handleVisibleChange(value: boolean): void {
  if (!value && saving.value) return
  if (!value) {
    form.value.token = ''
    formError.value = ''
  }
  emit('update:show', value)
}

async function handleSave(): Promise<void> {
  if (saving.value) return

  const token = form.value.token.trim()
  if (!token) {
    formError.value = '请填写 Personal Access Token'
    return
  }

  const platform = form.value.platform
  saving.value = true
  formError.value = ''
  try {
    /* 后端先向远端验证 Token，通过后才加密落库。
       无效时抛 ApiError，message 是「Token 无效或已过期」这类原因。
       前端不复制任何 Token 加密 / 校验逻辑 */
    const saved = await saveCredential({ platform, access_token: token })

    /* 没有账号名说明没验证通过，不能当成功关闭弹窗 */
    if (!saved.username) {
      formError.value = 'Token 无效或无法获取账号信息，请检查。'
      return
    }

    /* 先清 Token 再通知调用方，即使后续刷新失败明文也不留在内存 */
    form.value.token = ''
    formError.value = ''
    emit('saved', { platform, username: saved.username })
    emit('update:show', false)
  } catch (err) {
    /* 失败留在弹窗里、Token 保留在输入框便于重试；文案用后端给的原因 */
    formError.value = err instanceof Error && err.message ? err.message : String(err)
  } finally {
    saving.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.auth-panel {
  display: flex;
  flex-direction: column;
  max-height: min(560px, calc(100vh - 64px));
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
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.panel-close {
  width: 32px;
  height: 32px;
  margin-right: -8px;
  padding: 0;
  font-size: 20px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* 内容区自己滚：矮屏 / 移动端键盘弹出时标题栏和底部按钮不被挤出屏幕 */
.panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 16px;
  padding: 16px;
  overflow-y: auto;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.field-label {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.field-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
}

.field-control {
  display: block;
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-family: inherit;
  font-size: 13px;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }

  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

.form-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-danger;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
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

/* ---------- 移动端（≤768px） ---------- */
@media (max-width: $breakpoint-md) {
  .auth-panel {
    max-height: calc(100vh - 32px);
  }

  .panel-header {
    height: 56px;
  }

  .panel-close {
    width: 44px;
    height: 44px;
  }

  .field-control {
    height: 44px;
    /* iOS 输入框字号小于 16px 会触发自动缩放，弹窗会被顶歪 */
    font-size: 16px;
  }

  .form-actions {
    padding-bottom: env(safe-area-inset-bottom);

    .btn {
      min-height: 44px;
    }
  }
}
</style>
