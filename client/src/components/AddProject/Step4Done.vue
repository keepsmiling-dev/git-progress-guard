<template>
  <!-- 第 4 步的占位：只摆标题，完成页要显示什么（审查结果、去总览的入口）
       还没定 -->
  <section class="panel">
    <div class="panel-header">
      <h2 class="panel-title">完成</h2>
    </div>
  </section>
</template>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 卡片外观和前面几步一致（白底 + 1px 边框 + 6px 圆角）。
   占位页只有一行标题，所以没有 .panel-body */
.panel {
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  height: 48px;
  padding: 0 16px;
}

.panel-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}
</style>
