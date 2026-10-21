<template>
  <!-- 删除确认框：替代 window.confirm，外观和其余弹窗一致，
       手机上同样从底部弹出。外壳全部来自 BaseDialog -->
  <BaseDialog :model-value="true" :title="title" @update:model-value="emit('cancel')">
    <p class="confirm-message">{{ message }}</p>

    <template #footer>
      <button type="button" class="btn btn--ghost" @click="emit('cancel')">取消</button>
      <!-- 用警示色：这一下点下去不可逆，和表格里那个红色「删除」是同一件事 -->
      <button type="button" class="btn btn--danger" @click="emit('confirm')">
        {{ confirmText }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'

withDefaults(
  defineProps<{
    title: string
    /* 说清楚要删的是哪一条——把对象名称写进这句话里 */
    message: string
    confirmText?: string
  }>(),
  { confirmText: '删除' },
)

const emit = defineEmits<{
  confirm: []
  /* 取消、点遮罩、点 × 都走这条：三条路都是「不删了」 */
  cancel: []
}>()
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.confirm-message {
  /* p 默认有上下 margin */
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-primary;
  /* 任务 / 里程碑名字可能很长，允许在任意位置折行，不撑破弹窗 */
  overflow-wrap: break-word;
}

/* 和其余几份 .btn 同一套外观（scoped 样式不能跨文件复用）。
   移动端 44px 的触控高度由 BaseDialog 统一给底栏里的按钮加 */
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

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &--danger {
    color: #fff;
    background: $color-danger;
    border: 1px solid $color-danger;
  }
}
</style>
