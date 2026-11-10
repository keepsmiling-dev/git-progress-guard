<template>
  <!-- 项目详情页的「审查报告」Tab。
       报告详情落在审查报告页（/report），这里先不重复实现。 -->
  <div class="placeholder">「审查报告」Tab 还没接入，查看完整报告请前往审查报告页。</div>
</template>

<script setup lang="ts"></script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 同 GitTab：撑满 Tab 栏下方的高度，文字居中 */
.placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: $card-min-height;
  font-size: 13px;
  color: $color-text-secondary;
}
</style>
