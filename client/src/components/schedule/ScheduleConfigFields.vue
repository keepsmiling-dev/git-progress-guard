<template>
  <!-- 定时审查的四个字段组。设置页的「定时审查」卡片直接内嵌它，
       Git 审查页由 ScheduleConfigModal 装在居中弹窗里——一份表单、一套逻辑。

       组件只管显示和回传字段值，不加载、不保存：两边各自的提交入口
       （设置页的「保存更改」、弹窗的「保存配置」）决定什么时候发请求。

       spacing 决定字段之间怎么留白：
       - card：和设置页其余卡片一致的 16px 上下内边距 + 字段间分割线，
         由组件自己给（父页面的 .card-body 规则进不了子组件）；
       - plain：不留内边距和分割线，交给外层容器的 gap（弹窗就是这么用的） -->
  <div class="schedule-fields" :class="`schedule-fields--${spacing}`">
    <div class="field-row">
      <div class="field">
        <label class="field-label" for="schedule-frequency">频率</label>
        <select id="schedule-frequency" v-model="frequencyProxy" class="field-control">
          <option v-for="option in frequencyChoices" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>

      <div class="field">
        <label class="field-label" for="schedule-run-time">执行时间</label>
        <!-- 用浏览器原生的时间选择器：它只产 00:00–23:59 的合法值
             （或空串），不可能输入 09:66，也就不需要正则校验和错误提示 -->
        <input
          id="schedule-run-time"
          v-model="timeProxy"
          class="field-control"
          type="time"
          :disabled="frequency === 'custom'"
        />
      </div>
    </div>

    <!-- 项目时区独占一行：它的取值是「城市 · UTC+08:00」这种长串。
         时区跟着项目走，只展示、不提供修改 -->
    <div class="field">
      <div class="field-label">项目时区</div>
      <div class="field-control field-control--static">{{ timezoneText }}</div>
    </div>

    <!-- 开关类字段是横排：左边 label + 小字说明，右边开关 -->
    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">启用定时审查</div>
        <div class="field-hint">应用运行时按计划执行</div>
      </div>
      <van-switch v-model="enabledProxy" />
    </div>

    <!-- 错过补跑开关对应 projects.catch_up_enabled，由父级保存时一起提交。
         自定义计划无法可靠判断错过几次，后端不自动补跑，这里禁用并说明 -->
    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">错过时补跑一次</div>
        <div class="field-hint">{{ catchUpHint }}</div>
      </div>
      <van-switch v-model="catchUpProxy" :disabled="frequency === 'custom'" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Switch as VanSwitch } from 'vant'
import 'vant/es/switch/style/index'
import { formatTimezone, FREQUENCIES, type FrequencyKey } from '@/utils/cron'

/* 字段值用 v-model 双向绑定。父组件决定这些值从哪来
   （设置页读的是整页配置，弹窗读的是按项目 id 拉回来的那一行） */
const props = withDefaults(
  defineProps<{
    enabled: boolean
    frequency: FrequencyKey
    /* HH:mm。频率是 custom 时原生时间框禁用，保存时用的是 custom 表达式 */
    time: string
    /* 自定义表达式原文。为空时下拉里没有「自定义」这一项 */
    custom: string
    /* IANA 时区名，组件自己加上 UTC 偏移显示 */
    timezone: string
    /* 错过补跑开关（projects.catch_up_enabled 的 1 / 0 转成 boolean） */
    catchUpEnabled: boolean
    spacing?: 'card' | 'plain'
  }>(),
  { spacing: 'card' },
)

const emit = defineEmits<{
  'update:enabled': [value: boolean]
  'update:frequency': [value: FrequencyKey]
  'update:time': [value: string]
  'update:catchUpEnabled': [value: boolean]
}>()

/* 原生控件和 Vant 开关都走 v-model，这里用可写 computed 把 prop
   转成 v-model 能用的双向值，模板里不用手动接事件 */
const enabledProxy = computed({
  get: () => props.enabled,
  set: (value: boolean) => emit('update:enabled', value),
})

const frequencyProxy = computed({
  get: () => props.frequency,
  set: (value: FrequencyKey) => emit('update:frequency', value),
})

const timeProxy = computed({
  get: () => props.time,
  set: (value: string) => emit('update:time', value),
})

/* 自定义时临时追加一项，label 带上原始表达式，
   否则用户只看「自定义」三个字，不知道库里到底存的是什么 */
const frequencyChoices = computed<{ value: FrequencyKey; label: string }[]>(() => {
  const options = FREQUENCIES.map(({ value, label }) => ({
    value: value as FrequencyKey,
    label,
  }))
  if (!props.custom) return options
  return [...options, { value: 'custom', label: `自定义（${props.custom}）` }]
})

/* 时区串带上 UTC 偏移一起显示：光有城市名，看的人还得自己换算
   （铁律 9：时间存 UTC，界面按项目时区展示） */
const timezoneText = computed(() => formatTimezone(props.timezone))

const catchUpProxy = computed({
  get: () => props.catchUpEnabled,
  set: (value: boolean) => emit('update:catchUpEnabled', value),
})

/* 自定义计划不自动补跑：提示里写清楚，避免用户以为开了开关就会补 */
const catchUpHint = computed(() =>
  props.frequency === 'custom'
    ? '自定义计划不自动补跑，需手动审查'
    : '应用关闭或电脑休眠后，在下次启动时执行',
)
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.schedule-fields {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 设置页卡片里的排布：每段上下 16px、相邻两段之间一条分割线，
   和 .card-body > * 的那套几何逐条一致（所以看起来完全没变）。
   外层卡片的 .card-body > * 会给这个根节点再套一层 padding，
   SettingsView 里对这张卡片把它收掉了 */
.schedule-fields--card {
  > * {
    padding: 16px 0;
  }

  > * + * {
    border-top: 1px solid $color-border;
  }
}

/* 弹窗里：段间距交给 .panel-body 的 gap，这里不加内边距和分割线 */
.schedule-fields--plain {
  gap: 16px;
}

/* 字段样式和设置页其余卡片一套几何。设置页的提醒阈值卡片也用同一套，
   但 scoped 样式跨不了组件，这里自己带一份 */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

/* 并排两个字段。用 grid：两列各占一半，与内容宽窄无关 */
.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

/* 开关类字段横排：左说明、右控件 */
.field--switch {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.field-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-label {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.field-hint {
  font-size: 12px;
  color: $color-text-secondary;
}

/* 下拉和输入框共用一套外观：同一行里两个控件不该长得不一样 */
.field-control {
  display: block;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  font-family: inherit;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  outline: none;

  &:focus {
    border-color: $color-primary;
  }

  /* 项目时区那一栏是只读的：灰底表示「这里改不了」 */
  &--static {
    display: flex;
    align-items: center;
    color: $color-text-secondary;
    background: $color-bg-sidebar;
  }
}

/* 原生时间选择器：收拾它自带的时钟图标，
   免得图标紧贴数值、显得两行控件的内边距不一样 */
input[type='time'].field-control {
  &:not(:disabled) {
    cursor: pointer;
  }

  &::-webkit-calendar-picker-indicator {
    margin-left: 4px;
    opacity: 0.6;
    cursor: pointer;
  }
}

/* 下拉箭头。appearance: none 之后自己画，颜色取次色 #86909c */
select.field-control {
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

/* 开关尺寸和打开态底色走 CSS 变量，理由同设置页：
   组件内部就是 background: var(--van-switch-on-background) */
.field :deep(.van-switch) {
  --van-switch-size: 18px;
  --van-switch-on-background: #{$color-primary};
  flex: 0 0 auto;
}
</style>
