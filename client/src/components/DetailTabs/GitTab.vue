<template>
  <!-- 项目详情页的「Git 状态」Tab。
       内容还落在 Git 审查页（/projects/:id/git），这里先不重复实现。 -->
  <div class="placeholder">「Git 状态」Tab 还没接入，查看仓库状态请前往 Git 审查页。</div>
</template>

<script setup lang="ts"></script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* flex: 1 吃掉 Tab 栏之外的高度，文字始终居中；
   min-height 用卡片那一档，免得 Tab 栏下方只剩一条窄缝 */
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
