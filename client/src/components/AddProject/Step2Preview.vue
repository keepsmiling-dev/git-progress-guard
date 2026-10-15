<template>
  <!-- 第 2 步的右栏：只读回显已经点过「完成」的里程碑。

       只读是对的一半——真正提交给后端要等「下一步」，所以这一栏
       显示的是「待提交的内容」而不是「已保存的内容」，
       标题就按这个叫「待提交预览」 -->
  <section class="panel">
    <div class="panel-header">
      <h2 class="panel-title">待提交预览</h2>
    </div>

    <div class="panel-body">
      <!-- 一条都没有时不摆空列表，换成一句提示 -->
      <p v-if="milestones.length === 0" class="preview-empty">还没有添加里程碑</p>

      <!-- 用 ul / li：它们是并列的几条，读屏会念出条数 -->
      <ul v-else class="preview-list">
        <li v-for="milestone in milestones" :key="milestone.tempId" class="preview-item">
          <!-- 图钉是装饰，对读屏没有信息量，用 aria-hidden 摘掉——
               不然会念成「pushpin 第一阶段」 -->
          <p class="preview-title">
            <span class="preview-pin" aria-hidden="true">📌</span>{{ milestone.title }}
          </p>
          <!-- 日期没填时写「未设置」而不是留空：留空看着像这一行没渲染出来 -->
          <p class="preview-meta">目标 {{ milestone.dueDate || '未设置' }}</p>
          <p class="preview-meta">{{ milestone.tasks.length }} 个任务</p>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { DraftMilestone } from './plan'

defineProps<{
  /* 容器里那份待提交的里程碑。这一栏不改它，所以是普通 props 而不是 v-model */
  milestones: DraftMilestone[]
}>()
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角，和左栏同一套外观 */
.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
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

.panel-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
}

.preview-empty {
  /* p 默认有 margin */
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;
}

.preview-list {
  display: flex;
  flex-direction: column;
  /* 两条之间 8px。比 .panel-body 的 6px 大一档：
     每个方块自己有底色，间距小了会糊成一片 */
  gap: 8px;
  /* ul 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 一个里程碑一个方块。用浅灰底而不是再套一层边框：
   这一栏本来就是卡片里的卡片，再描一圈线会有三层框 */
.preview-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  background: $color-bg-sidebar;
  border-radius: 4px;
}

.preview-title {
  display: flex;
  /* 图钉和标题的第一行对齐，不参与收缩 */
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13px;
  color: $color-text-primary;
  /* 标题长了折行，不省略：预览这一栏要能看清用户填的是什么 */
  overflow-wrap: anywhere;
}

.preview-pin {
  /* 不参与收缩，也不被压扁 */
  flex: 0 0 auto;
}

.preview-meta {
  /* 两条 meta 左边缘对齐在标题文字下（图钉宽 + 6px 的 gap）之外，
     这里不加缩进：方块已经够窄，缩进会把「目标 2026-10-01」挤折行 */
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;
}
</style>
