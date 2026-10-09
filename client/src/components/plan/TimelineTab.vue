<template>
  <!-- 「时间线」Tab。M1 只搭结构，接了快照接口之后整块换成真实内容 -->
  <div class="placeholder">时间线占位</div>
</template>

<script setup lang="ts">
// M1 占位组件，没有逻辑和假数据
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 撑满 .tab-panel（它的高度由 .plan 的 100% 定死，是个确定高度）。
   这里不用和 TasksMilestonesTab 一样写 min-height: 0 + overflow：
   那个是因为内容会超高、要自己滚，这个是一块固定内容，分到多少高就用多少 */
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
