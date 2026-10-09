<template>
  <!-- 「变更记录」Tab。M1 只搭结构，接了审查记录接口之后整块换成真实内容 -->
  <div class="placeholder">变更记录占位</div>
</template>

<script setup lang="ts">
// M1 占位组件，没有逻辑和假数据
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 同 TimelineTab：分到多少高就用多少，不需要自己滚 */
.placeholder {
  flex: 1;
  padding: 24px;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}
</style>
