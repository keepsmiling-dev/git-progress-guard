<template>
  <!-- 提醒页「全部」Tab。提醒不落表，没有历史可列，先做占位 -->
  <section class="block placeholder-card">
    <div class="card-body placeholder-body">
      <span class="placeholder-title">功能开发中</span>
      <span class="placeholder-hint">
        全部提醒的历史记录将在后续版本提供。
      </span>
    </div>
  </section>
</template>

<script setup lang="ts">
// 占位组件：提醒每次请求现算，等提醒持久化后接列表
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 卡片外观同 PendingTab / ReminderView 的 .block */
.block {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* 占满左栏剩余高度：左栏是 flex column，全部 Tab 只有这一张卡片 */
.placeholder-card {
  flex: 1;
}

.card-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.placeholder-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 240px;
  text-align: center;
}

.placeholder-title {
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.placeholder-hint {
  font-size: 12px;
  color: $color-text-secondary;
}

/* 窄屏两栏堆叠后左栏高度由内容决定，占位卡片不再拉伸 */
@media (max-width: $breakpoint-lg) {
  .placeholder-card {
    flex: none;
    min-height: 0;
  }
}
</style>
