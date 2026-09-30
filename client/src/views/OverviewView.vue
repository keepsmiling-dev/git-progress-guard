<template>
  <!-- 这一层同时承担两个角色：
       height: 100% → 视口够高时正好填满 .content，两栏能拿到剩余空间；
       min-height: 700px → 视口不够高时顶到 700px，改由 .content 内部滚动，
       而不是把卡片压扁（见 style 里的 .content-inner） -->
  <div class="content-inner">
    <!-- 标题区 -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐 -->
      <div class="page-header-row">
        <h1 class="page-title">项目总览</h1>

        <div class="page-header-actions">
          <!-- M1 未接后端，暂不绑定点击事件 -->
          <button type="button" class="btn btn--ghost">添加项目</button>
          <button type="button" class="btn btn--primary">手动审查</button>
        </div>
      </div>

      <!-- 第二行：副标题。文案为占位数据，M1 未接后端 -->
      <p class="page-subtitle">3 个项目正在监控。最近一次定时审查：今天 09:02。</p>
    </header>

    <!-- 两栏区：两栏总高相等，卡片按 flex 比例分高度并各自内部滚动。
         左栏 6:4，右栏 180:260（两栏的卡片边界不对齐） -->
    <div class="two-columns">
      <div class="left-column">
        <section class="block project-card">项目表格占位</section>
        <section class="block review-card">审查记录占位</section>
      </div>

      <aside class="right-column">
        <section class="block todo-card">需要处理占位</section>
        <section class="block milestone-card">本周节点占位</section>
      </aside>
    </div>

    <!-- 说明：原先在左栏内。左栏现在的规则是「两张卡片按 6:4 分配」，
       放进左栏会以 auto 高度挤占比例，导致左栏卡片比右栏矮、边缘错位，
       所以移到两栏之外。视觉顺序不变，仍在审查记录下方、热力图上方 -->
    <p class="note">说明占位</p>

    <!-- 热力图 -->
    <section class="block block--heatmap">热力图占位</section>
  </div>
</template>

<script setup lang="ts"></script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

// 右栏两张卡片的高度下限，按 180:260 比例设置。
// 只在本页使用，不放进全局 variables
$project-card-min-height:240px;
$review-card-min-height:160px;
$todo-card-min-height: 100px;
$milestone-card-min-height: 145px;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px，
   与设计稿不符。页面级内边距统一由 .content 提供 */
.content-inner {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  /* 撑满 .content 的内容盒高度：视口够高时正好填满，不留富余，
     .content 因此不产生滚动条，两栏靠 flex 拿走剩余高度 */
  height: 100%;
  /* 高度保底。视口矮到 .content 不足 700px 时，min-height 会压过
     height: 100%，这一层被顶到 700px，溢出部分交给 .content 内部滚动，
     卡片不会被压扁。不用写媒体查询：min-height 自动兜住 */
  min-height: $content-min-height;
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 标题区与两栏区之间要 24px：.content-inner 的 16px gap 再加这里 8px */
  margin-bottom: 8px;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &-actions {
    display: flex;
    gap: 8px;
  }

  // 全局 .page-title 里的颜色是写死的 #1f2329（值恰好等于
  // $color-text-primary），这里改成引用变量。类名是 .page-title
  // 而非 .page-header-title，拼不出 &-title，只能后代嵌套。
  // scoped 编译成 .page-header .page-title[data-v-x]，优先级
  // 高于全局的 .page-title
  .page-title {
    color: $color-text-primary;
  }

  // 同理，类名是 .page-subtitle 而非 .page-header-subtitle
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }
}

/* 按钮基类。不用 Vant 的 van-button：设计稿上是 32px 高的小按钮，
   且这里只是空壳，Vant 按钮会带进额外样式需要覆盖 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  /* 两个按钮的文字都加粗。600 与页面其他加粗处
     （.page-title / 菜单高亮 / 用户名）保持一致 */
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  // 白底、灰边、深色字
  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  // 蓝底白字，无边框
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: none;
  }
}

/* ---------- 两栏区 ---------- */
.two-columns {
  display: flex;
  gap: 16px;
  /* 可取走标题区、说明、热力图之外的高度，但设上限。
     不设 max-height 时它会撑满全部剩余空间，两栏显得过高。
     上限 48vh：比设计稿比例再收一点，窗口变高时也不会超过这个高度 */
  flex: 1;
  /* 这里刻意不写 min-height: 0。写了的话两栏区能被一直压到 0，
     卡片撞到 $card-min-height 下限后无处可去，只能溢出并压住
     下面的说明和热力图。留默认的 auto：两栏区不矮于卡片下限之和，
     压不下时整个内容区变高，交给 .content 滚动 */
  max-height: 48vh;
  min-height: $card-min-height;

  /* 两栏都参与 flex 分配，比例 7 : 4.5（约 700 : 450） */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;

    // 左栏两张卡片按 6:4 分配高度。
    // 注意右栏已改成 180:260，两栏内部的卡片边界不再对齐，
    // 只有整栏高度相等（由 .two-columns 的 align-items: stretch 保证）。
    // min-height 用 $card-min-height 而不是 0：0 时窗口一变矮卡片就
    // 被压成一条，内容看不清。给个下限后，高度先由比例分配，
    // 分到下限为止，剩下的部分交给 .content 滚动
    .project-card {
      flex: 6;
      // min-height: $card-min-height;
      // 卡内内容仍放不下时自己滚
      overflow-y: auto;
    }

    .review-card {
      flex: 4;
      // min-height: $card-min-height;
      overflow-y: auto;
    }
  }

  /* 宽度改由 flex 比例决定，不再是固定 320px。
     注意这偏离 CLAUDE.md 第六点五节「右侧栏固定 320px」，是有意调整 */
  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    /* 参与 flex 分配后必须允许收缩，理由同左栏 */
    min-width: 0;

    .todo-card {
      flex: 180;
      // min-height: $todo-card-min-height;
      // min-height: $card-min-height;
      overflow-y: auto;
    }

    .milestone-card {
      flex: 260;
      // min-height: $milestone-card-min-height;
      // min-height: $card-min-height;
      overflow-y: auto;
    }
  }
}

/* ---------- 占位区块 ---------- */
/* 每个区块先用占位文字 + 浅灰边框，M1 未接后端。
   这里不再给高度：两栏内的卡片由 flex 比例分配，
   热力图的高度由 .block--heatmap 单独指定 */
.block {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  &--heatmap {
    min-height: 160px;
    /* 固定 160px，不参与伸缩。两栏区被 max-height 压矮后空出来的
       高度留在它下方，不允许被它吸收变高。
       写出来是为了不依赖 flex-grow 默认值 0 这个隐式行为 */
    flex: 0 0 auto;
  }
}

/* 说明占位：设计稿里是左侧竖线，不是卡片。
   用上下 padding 把高度抬高一点（+12px），而不是写死 height：
   padding 会带着左侧竖线一起变长，也不会在文字换行时被截断 */
.note {
  margin: 0;
  padding: 6px 0 6px 12px;
  font-size: 13px;
  color: $color-text-secondary;
  border-left: 2px solid $color-border;
}

/* ---------- 窄屏（≤ $breakpoint-lg）：放弃「两栏等高 + 卡片内滚动」 ---------- */
/* 默认是「固定视口 + 两栏等高 + 卡片内滚动」的仪表盘形态。窄屏下两栏
   并排会把卡片压得又窄又扁，改成上下堆叠、高度由内容撑开，
   滚动交给整个页面（.layout / .content 的配合见 MainLayout）。
   这些选择器与默认规则的优先级相同，靠源码顺序在后覆盖 */
@media (max-width: $breakpoint-lg) {
  /* 高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系 */
  .content-inner {
    height: auto;
    min-height: 0;
  }

  .two-columns {
    /* 放弃「可伸缩 + 高度上限」与等高两栏 */
    flex: none;
    max-height: none;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }

    // 四张卡片去掉 6:4 / 180:260 的高度比例，改由内容撑高。
    // 下限沿用默认的 $card-min-height，不再单独覆盖
    .left-column .project-card,
    .left-column .review-card,
    .right-column .todo-card,
    .right-column .milestone-card {
      flex: none;
      height: auto;
      /* 不再内部滚动 */
      overflow: visible;
    }
  }
}
</style>
