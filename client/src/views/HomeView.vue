<template>
  <div class="home">
    <!-- 左侧导航 -->
    <aside class="sidebar">左侧导航</aside>

    <!-- 右侧主区域 -->
    <div class="main">
      <!-- 顶部栏 -->
      <header class="topbar">顶部栏</header>

      <!-- 内容区 -->
      <div class="content">
        <!-- 左栏 -->
        <section class="content-left">内容区 · 左栏</section>

        <!-- 右栏 -->
        <aside class="content-right">右栏</aside>
      </div>

      <!-- 底部区 -->
      <footer class="footer">底部区</footer>
    </div>
  </div>
</template>

<script setup lang="ts"></script>

<style scoped>
/* 项目暂无全局样式重置。默认 content-box 下 padding 和 border 会把
   240px / 320px / 60px 撑大（240px 实渲染成 290px），先在本组件内兜住 */
.home,
.home *,
.home *::before,
.home *::after {
  box-sizing: border-box;
}

.home {
  display: flex;
  width: 100%;
  min-height: 100vh;

  /* 占位文字颜色，向后代继承 */
  color: #9ca3af;
}

/* ---------- 左侧导航：240px 固定，不收缩 ---------- */
.sidebar {
  flex: 0 0 240px;
  padding: 24px;
  background: #f7f8fa;
  border: 1px solid #e5e7eb;
}

/* ---------- 右侧主区域：纵向 flex ---------- */
.main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;

  /* 抵消与 sidebar 相邻边框的叠加，让分割线保持 1px */
  margin-left: -1px;
}

/* ---------- 顶部栏：60px 固定 ---------- */
.topbar {
  display: flex;
  align-items: center;
  flex: 0 0 60px;
  padding: 0 24px;
  border: 1px solid #e5e7eb;
}

/* ---------- 内容区：横向 flex ---------- */
.content {
  display: flex;
  flex: 1;
  min-height: 0;

  /* 抵消与 topbar 底边的叠加 → 1px 分割线 */
  margin-top: -1px;
}

/* ---------- 左栏：flex 1 ---------- */
.content-left {
  flex: 1;
  min-width: 0;
  padding: 24px;
  border: 1px solid #e5e7eb;
}

/* ---------- 右栏：320px 固定 ---------- */
.content-right {
  flex: 0 0 320px;
  padding: 24px;
  border: 1px solid #e5e7eb;

  /* 抵消与左栏相邻边框的叠加 → 1px 分割线 */
  margin-left: -1px;
}

/* ---------- 底部区 ---------- */
.footer {
  flex: 0 0 auto;
  padding: 24px;
  border: 1px solid #e5e7eb;

  /* 抵消与 content 底边的叠加 → 1px 分割线 */
  margin-top: -1px;
}
</style>
