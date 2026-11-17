<template>
  <!-- 迷你柱状图：纯 div + CSS，不引图表库。
       原先写死在 Git 审查页「最近提交」卡片底部，抽出给 PR 活跃度复用。
       只负责「按数值画 14 根柱子 + 首尾日期」，不做坐标轴刻度、不做 tooltip -->
  <div class="mini-bar-chart">
    <!-- 柱子贴着容器下沿排（align-items: flex-end），
         容器下沿那条 1px 线就是基线 -->
    <div class="mini-bar-chart-plot" :style="{ height: `${plotHeight}px` }">
      <div
        v-for="(bar, index) in bars"
        :key="index"
        class="mini-bar-chart-bar"
        :class="`mini-bar-chart-bar--${bar.level}`"
        :style="{ height: `${bar.height}%` }"
      ></div>
    </div>

    <!-- 横轴：左起始日期、右「今天」，两端对齐 -->
    <div class="mini-bar-chart-axis">
      <span>{{ fromLabel }}</span>
      <span>{{ toLabel }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

/* 柱子只分三档深浅，都从主色派生，不新增色值变量。
   深浅和柱高一样由数值决定：相对最大值看比例，高 > 70%、中 > 45%。
   阈值沿用原「最近提交」柱状图的观感，两处图看起来是同一套语言 */
type BarLevel = 'low' | 'mid' | 'high'

interface Bar {
  level: BarLevel
  height: number
}

interface Props {
  /* 每个数对应一根柱子，顺序即时间顺序 */
  values: number[]
  /* 横轴左端日期，如 '11月4日' */
  fromLabel: string
  /* 横轴右端，默认「今天」 */
  toLabel?: string
  /* 作图区高度（不含下面那行日期），单位 px。
     原卡片是 56px，右侧窄栏里这个高度刚好不挤 */
  plotHeight?: number
}

/* withDefaults 让可选 prop 在类型里仍是必填（string / number），
   模板里不用再写 ?? 兜底 */
const props = withDefaults(defineProps<Props>(), {
  toLabel: '今天',
  plotHeight: 56,
})

/* 归一化：最高的一根撑满作图区，其余按比例缩。
   最大值是 0（全是 0 / 空数组）时全部零高，避免除零，
   也让「这段时间没有活动」如实显示成一条空基线 */
const bars = computed<Bar[]>(() => {
  const max = Math.max(...props.values, 0)
  if (max <= 0) {
    return props.values.map(() => ({ level: 'low' as const, height: 0 }))
  }

  return props.values.map((value) => {
    /* 负数没有意义（活动次数不可能为负），脏值按 0 处理 */
    const ratio = Math.max(0, value) / max
    return {
      height: Math.round(ratio * 100),
      level: ratio >= 0.7 ? 'high' : ratio >= 0.45 ? 'mid' : 'low',
    }
  })
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 宽度撑满父容器。窄卡片里靠 flex 平分柱宽，组件自己不设固定宽度 */
.mini-bar-chart {
  width: 100%;
}

.mini-bar-chart-plot {
  display: flex;
  align-items: flex-end;
  /* 柱子之间 4px。和原图一致，14 根在 ~280px 宽的栏里也不至于贴成一片 */
  gap: 4px;
  border-bottom: 1px solid $color-border;
}

/* 柱子：宽度由 flex 平分（basis 0，和内容无关），高度由行内 style 给百分比。
   min-width: 0 不能省，否则柱子会被 gap 挤出容器 */
.mini-bar-chart-bar {
  flex: 1 1 0%;
  min-width: 0;
  /* 只有上方两个角是圆的：下面两条直角贴着基线，
     画成圆角会在基线上露出两个缺口 */
  border-radius: 2px 2px 0 0;

  &--low {
    background: rgba($color-primary, 0.28);
  }

  &--mid {
    background: rgba($color-primary, 0.58);
  }

  &--high {
    background: $color-primary;
  }
}

.mini-bar-chart-axis {
  display: flex;
  justify-content: space-between;
  /* 和基线之间留 6px */
  margin-top: 6px;
  font-size: 11px;
  color: $color-text-secondary;
}
</style>
