<template>
  <!-- 公共弹窗外壳：遮罩 + 标题栏 + 内容区 + 底部按钮区。

       遮罩用 position: fixed 铺满视口，包含块永远是视口，所以挂在
       overflow: hidden 的卡片里也盖得住整页。使用方仍然负责用 v-if
       控制挂载（每次打开都是全新的一份表单） -->
  <div v-if="modelValue" class="dialog-mask" @click.self="close">
    <!-- role / aria-modal 交代这是模态框：读屏会把底下的内容当背景隐去。
         aria-labelledby 指向标题，光标进去时念的是标题而不是一堆输入框。
         id 用 useId 生成，同页两个弹窗不会撞 -->
    <div class="dialog" role="dialog" aria-modal="true" :aria-labelledby="titleId">
      <header class="dialog-header">
        <h2 :id="titleId" class="dialog-title">{{ title }}</h2>
        <!-- × 用文本而不是 van-icon：省一次按需引入（同 Step2MilestoneForm）。
             aria-label 是给读屏的——「×」念出来是「乘号」，听不出是关闭 -->
        <button type="button" class="dialog-close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="dialog-body">
        <slot></slot>
      </div>

      <!-- 没有按钮就不留一条空的底边。按钮样式由使用方在插槽里自己写，
           这里只管摆位 -->
      <footer v-if="$slots.footer" class="dialog-footer">
        <slot name="footer"></slot>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{
  /* 控制显示隐藏，支持 v-model */
  modelValue: boolean
  title: string
}>()

const emit = defineEmits<{
  /* 点遮罩 / 关闭按钮 / 取消按钮都走这一条 */
  'update:modelValue': [value: boolean]
}>()

const titleId = `dialog-title-${useId()}`

function close(): void {
  emit('update:modelValue', false)
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 遮罩 ---------- */
.dialog-mask {
  position: fixed;
  inset: 0;
  /* 各页面弹窗统一在这一层 */
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 上下留白是给矮窗口的：对话框的 max-height 取这一层的 100%，
     永远比可视高度矮一截，居中时才不会把上沿顶出屏幕外 */
  padding: 32px 16px;
  /* 没有遮罩色变量，拿文字主色当半透明黑用 */
  background: rgba($color-text-primary, 0.45);
}

/* ---------- 弹窗主体 ---------- */
.dialog {
  display: flex;
  flex-direction: column;
  width: 480px;
  max-width: 100%;
  max-height: 100%;
  /* 圆角不被内容顶破 */
  overflow: hidden;
  background: $color-bg-page;
  border-radius: 6px;
}

.dialog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.dialog-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.dialog-close {
  width: 32px;
  height: 32px;
  /* 负右边距：符号四周自带空白，不往回挪一点会比标题明显靠里 */
  margin-right: -8px;
  padding: 0;
  font-size: 20px;
  line-height: 1;
  color: $color-text-secondary;
  background: none;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

/* 内容区自己滚：矮屏时标题栏和底部按钮原地不动 */
.dialog-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 6px;
  padding: 16px;
  overflow-y: auto;
}

.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: 0 0 auto;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid $color-border;
}

/* ---------- 移动端 ---------- */
/* 断点用 $breakpoint-md（768px）而不是 $breakpoint-lg：1200px 只是
   「两栏堆叠」的分界，1000px 左右的窗口还是桌面形态，不该改成底部弹出 */
@media (max-width: $breakpoint-md) {
  /* 从底部弹出：内容区在下方，拇指够得着 */
  .dialog-mask {
    align-items: flex-end;
    padding: 0;
  }

  .dialog {
    width: 100%;
    /* 留一截遮罩在顶上：还能看出底下是什么页面，也能点遮罩返回 */
    max-height: 85vh;
    border-radius: 12px 12px 0 0;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节） */
  .dialog-close {
    width: 44px;
    height: 44px;
  }

  .dialog-footer {
    /* 底部按钮避开 iPhone 的横条 */
    padding-bottom: calc(12px + env(safe-area-inset-bottom));

    /* 按钮是使用方插槽里的节点，带的是使用方的 scope id，
       scoped 选择器够不到，得用 :deep */
    :deep(button) {
      min-height: 44px;
    }
  }
}
</style>
