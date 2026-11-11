<template>
  <!-- ECharts 只在这一处初始化：父组件换数据时走 setOption，
       不销毁重建实例（重建会丢动画、冲掉用户正在看的 tooltip，
       还要重新量一次容器尺寸）。生命周期跟着本组件走 -->
  <div ref="host" class="commit-trend-chart"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
/* 按需引入，不 import 整个 echarts：这里只用折线 + 坐标系 + tooltip，
   全量包会把其余图表类型一起打进产物 */
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsCoreOption, EChartsType } from 'echarts/core'

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer])

const props = defineProps<{
  /* 项目时区下的日期，'YYYY-MM-DD'，升序 */
  dates: string[]
  /* 与 dates 逐项对应 */
  counts: number[]
}>()

/* 和 styles/variables.scss 的 $color-primary / 文字色保持同值。
   变量表是 SCSS 的，ECharts 的配置在 JS 里读不到，只能在这里写一遍；
   改主题色时两处一起改 */
const COLOR_PRIMARY = '#145B9C'
const COLOR_TEXT_SECONDARY = '#86909c'
const COLOR_BORDER = '#eeeeee'
const COLOR_SPLIT_LINE = '#f2f3f5'

const host = ref<HTMLDivElement | null>(null)
let chart: EChartsType | null = null
let observer: ResizeObserver | null = null

/* 横轴标签密度按点数分档（interval 是「跳过几个索引」）：
   7 天全显示，14 天隔一个显示，30 天每 5 个显示一个。
   卡片宽度有限，30 个日期全排会糊成一片；'auto' 交给 ECharts
   按实际宽度猜，同一张图在侧栏展开 / 收起时标签数量会跳，
   自己定档更稳 */
function labelIntervalFor(count: number): number {
  if (count > 14) return 4
  if (count > 8) return 1
  return 0
}

function buildOption(): EChartsCoreOption {
  const labelInterval = labelIntervalFor(props.dates.length)

  return {
    /* 上下留一点给折线峰值和 x 轴标签；containLabel 让 y 轴数字
       也算进 left，右边才不会贴边 */
    grid: { left: 4, right: 12, top: 12, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis',
      valueFormatter: (value: unknown) => `${String(value)} 次提交`,
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      /* 'YYYY-MM-DD' 只留 'MM-DD'：年份对 7 / 14 天的窗口没有信息量，
         反而把每个标签撑宽一倍 */
      data: props.dates.map((date) => date.slice(5)),
      axisLine: { lineStyle: { color: COLOR_BORDER } },
      axisTick: { show: false },
      axisLabel: {
        color: COLOR_TEXT_SECONDARY,
        fontSize: 11,
        interval: labelInterval,
        /* 横轴标签之间留一点，避免 14 天时相邻两个贴到一起 */
        margin: 8,
      },
    },
    yAxis: {
      type: 'value',
      /* 提交数是整数。不设这个时 ECharts 会给出 0.5 这种刻度 */
      minInterval: 1,
      splitLine: { lineStyle: { color: COLOR_SPLIT_LINE } },
      axisLabel: { color: COLOR_TEXT_SECONDARY, fontSize: 11 },
    },
    series: [
      {
        type: 'line',
        data: props.counts,
        smooth: true,
        showSymbol: false,
        lineStyle: { width: 2, color: COLOR_PRIMARY },
        itemStyle: { color: COLOR_PRIMARY },
        /* 面积阴影：自上而下由浅蓝渐隐到透明，和折线同一个色相 */
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(20, 91, 156, 0.18)' },
              { offset: 1, color: 'rgba(20, 91, 156, 0)' },
            ],
          },
        },
      },
    ],
  }
}

/* 只更新变了的几项。notMerge: false 是默认值，
   xAxis.data / series.data 会就地替换，实例和动画都保留 */
function update(): void {
  chart?.setOption(buildOption())
}

onMounted(() => {
  const el = host.value
  if (el === null) return

  chart = echarts.init(el)
  update()

  /* 卡片在 2×2 栅格里，宽度随窗口和断点变化。ECharts 不会自己
     监听容器，不 resize 的话窄屏下折线会按旧宽度画、右侧被裁掉 */
  observer = new ResizeObserver(() => {
    chart?.resize()
  })
  observer.observe(el)
})

/* dates / counts 是父组件整体替换的新数组，引用变了就重画 */
watch([() => props.dates, () => props.counts], update)

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  chart?.dispose()
  chart = null
})
</script>

<style scoped lang="scss">
/* 高度由父组件决定（提交趋势卡片给 200px），这里只撑满 */
.commit-trend-chart {
  width: 100%;
  height: 100%;
}
</style>
