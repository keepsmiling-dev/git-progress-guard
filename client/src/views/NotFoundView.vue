<template>
  <!-- 404 页。路由守卫挡下非法 id（/projects/abc/plan），
       未登记的地址由 catch-all 重定向到这里。
       数字但项目不存在（/projects/999/plan）不走这一页：
       那种情况各页面自己显示后端返回的「项目不存在」 -->
  <div class="not-found">
    <p class="not-found-code">404</p>
    <h1 class="page-title">页面不存在</h1>
    <p class="not-found-desc">
      地址里的项目或页面可能已被删除，或者链接本身写错了。
    </p>

    <div class="actions">
      <button type="button" class="btn btn--primary" @click="goOverview">
        返回项目总览
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()

function goOverview(): void {
  router.push({ name: 'overview' })
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距 */
.not-found {
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.not-found-code {
  margin: 0;
  font-size: 48px;
  font-weight: 600;
  line-height: 1;
  color: $color-text-disabled;
}

.page-title {
  margin: 0;
  color: $color-text-primary;
}

.not-found-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: $color-text-secondary;
}

.actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  border-radius: 6px;
  cursor: pointer;

  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

@media (max-width: $breakpoint-md) {
  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .btn {
    height: 44px;
    padding: 0 20px;
  }
}
</style>
