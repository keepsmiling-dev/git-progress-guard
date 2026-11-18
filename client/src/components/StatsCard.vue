<template>
  <!-- 统计方块：一张卡片，内部四等分，相邻两份之间一条竖线。
       不是四个方块各一张卡：这四个数是一组，拆开会被拉散。

       原来是三个页面各写一份（项目详情页 / 项目计划页 / Git 审查页），
       结构和样式完全一样，只有高度由各页自己的版面决定（见下面 .stats-card 的注释） -->
  <div class="stats-card">
    <div v-for="item in items" :key="item.label" class="stat">
      <div class="stat-label">{{ item.label }}</div>
      <div class="stat-value" :class="{ 'stat-value--text': item.compact }">
        {{ item.value }}
      </div>
      <!-- 没传 sub 就整行不渲染，不留一个空盒子占位。
           传了空串反而会渲染出一个空行——那种写法在调用处看着像「有说明」，
           这里照它的字面意思执行 -->
      <div v-if="item.sub !== undefined" class="stat-note">{{ item.sub }}</div>
    </div>
  </div>
</template>

<script lang="ts">
/* 统计方块的形状。定义在这里、导出给调用方共用：
   三个页面各自拼自己的 items，但字段只有这一个来源，
   拼错了 type-check 会当场报出来。

   放在普通 <script> 里而不是 <script setup> 里，是因为后者不允许 export */
export interface StatsItem {
  label: string
  value: string
  sub?: string
  /* 文字值（节点名、分支名、提交号）比数字小一档。
     用一个标志位而不是去比 label 文案——文案是会被改的展示层内容，
     拿它当判断条件，改一个字就静默失效 */
  compact?: boolean
}
</script>

<script setup lang="ts">
defineProps<{ items: StatsItem[] }>()
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 一张卡片，内部四等分。边框和圆角在外层，内部分割靠 .stat 之间的竖线。
   高度给 104px 这个定值，是详情页和 Git 审查页要的：那两页拿不到一个稳定的
   比例参照（项目计划页有 Tab 内容区的高度可用）。项目计划页是百分比高度，
   在那一页覆盖——它是 13.5% 加上下限，见 TasksMilestonesTab 的 .stats */
.stats-card {
  display: flex;
  /* shrink 写 0 而不是默认的 1：空间紧张时这一块不许被压扁，
     要被压的是下面的卡片 */
  flex: 0 0 auto;
  height: 104px;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.stat {
  /* basis 为 0：四份平分整宽，和各自内容多长无关。
     不写 0% 的话（即 flex: 1）basis 是 auto，会先按内容宽度分配余量，
     说明文字最长的那份会被撑得比另外三份宽 */
  flex: 1 1 0%;
  /* min-width: 0 不能省：flex 项的最小宽度默认是 auto（= 内容宽度），
     不加的话下面 .stat-value 的单行省略号不会生效，方块被长文本顶宽 */
  min-width: 0;
  padding: 16px;

  /* 相邻两份之间的 1px 竖线。
     用 & + & 而不是每份都加 border-left：第一份不用再抹掉自己的左边线，
     「只有相邻之间才有线」这条规则本身就写在选择器里了 */
  & + & {
    border-left: 1px solid $color-border;
  }
}

.stat-label {
  font-size: 12px;
  color: $color-text-secondary;
}

.stat-value {
  margin-top: 8px;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
  color: $color-text-primary;
  /* 单行 + 省略号：22px 的数值一旦折行，那一段会明显比旁边两块臃肿，
     而且下面的说明会被顶下去 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  /* 文字值那一档。只改字号，字重和颜色和数字保持一致 */
  &--text {
    font-size: 16px;
  }
}

.stat-note {
  margin-top: 4px;
  font-size: 11px;
  color: $color-text-secondary;
}

/* 移动端（CLAUDE.md 第六点五节）：四等分在 375px 上放不下——减掉页面内边距
   和边框后每份只剩约 74px，「功能联调」这三个字连同左右各 16px 内边距都装不进去。
   改成 2×2，去掉分割线、改用 gap 分开 */
@media (max-width: $breakpoint-md) {
  .stats-card {
    display: grid;
    grid-template-columns: 1fr 1fr;
    /* 2×2 之后 104px 装不下两行（每行含内边距约 97px），高度交还内容。
       这一条要盖住上面那个定值：媒体查询本身不加特异性，
       靠的是源码顺序在后。

       项目计划页那一档（≤1200px）自己也把高度改成了 auto、并解除 max-height，
       它那条特异性更高、已经赢在这里，这里对它来说只是多余但无害的一层 */
    height: auto;
  }

  .stat {
    border-right: 1px solid $color-border;
    border-bottom: 1px solid $color-border;

    &:nth-child(2n) {
      border-right: none;
      border-left: none;
    }
    &:nth-last-child(-n + 2) {
      border-bottom: none;
    }
  }
}
</style>
