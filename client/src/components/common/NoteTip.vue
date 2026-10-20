<template>
  <div class="note-tip">
    <slot></slot>
  </div>
</template>

<!-- 页面底部的口径 / 免责说明：左侧一道竖线 + 一段或几段文字。
     原来 OverviewView、GitView、TasksMilestonesTab 各写一份 .note，
     Step1Connect 底部另有一份带底色的 .check-note，四份的竖线颜色
     和字号一致，留白按内容形态各差一档，所以这里留了修饰类，
     由使用方按内容形态选：
       --prose   长段落（总览 / 计划页底部），13px、1.6 行距
       --loose   Git 审查页的三行摘要，行间距 6px
       --fixed   处在定高 flex 列里，不参与伸缩（被压扁就成了半行字）
       --panel   带底色、自成一块的面板（添加项目页的检查结果）
       --error / --success 面板的两种状态色，与 --panel 连用 -->
<script setup lang="ts"></script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.note-tip {
  border-left: 2px solid $color-note-line;
  padding: 6px 0 6px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px; /* 支持多行内容时的间距 */
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
  /* 摘要里可能带上分支名，长度不受控：宁可变高也不撑破右栏 */
  overflow-wrap: break-word;

  &--prose {
    font-size: 13px;
    /* 整段文字，比多行摘要需要更松的行距；不写单位，跟着 font-size 走 */
    line-height: 1.6;
  }

  &--loose {
    gap: 6px;
  }

  &--fixed {
    flex: 0 0 auto;
  }

  /* 面板形态：左右 16px 让它离开卡片边缘，露出卡片自己的圆角。
     行距沿用浏览器默认——这一块是单段短说明，不需要长段落的松行距，
     改了就会比接入前多出几像素 */
  &--panel {
    padding: 12px 16px;
    background: $color-bg-sidebar;
    line-height: normal;
  }

  /* 面板的状态色。底色、竖线、文字三处一起换，字号和留白不动，
     所以状态切换时卡片高度不变。定义在 --panel 之后，底色才能盖住它 */
  &--error {
    color: $color-danger;
    background: rgba($color-danger, 0.08);
    border-left-color: $color-danger;
  }

  &--success {
    color: $color-success;
    background: rgba($color-success, 0.08);
    border-left-color: $color-success;
  }
}
</style>
