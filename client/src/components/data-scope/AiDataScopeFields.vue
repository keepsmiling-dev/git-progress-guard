<template>
  <!-- AI 数据范围（FR-10）的字段组。设置页的「AI 数据范围」卡片直接内嵌它，
       报告页由 AiDataScopeModal 装在居中弹窗里——一份表单、一套逻辑。

       组件只管显示和回传配置，不加载、不保存：设置页的「保存更改」和
       弹窗的「保存配置」各自决定什么时候调 api/dataScope.ts。

       spacing 决定字段之间怎么留白（同 ScheduleConfigFields）：
       - card：和设置页其余卡片一致的 16px 上下内边距 + 分割线；
       - plain：不留内边距和分割线，交给外层容器的 gap（弹窗这么用） -->
  <div class="data-scope-fields" :class="`data-scope-fields--${spacing}`">
    <!-- 独占一行：取值是长串 -->
    <div class="field">
      <label class="field-label" :for="apiModeId">服务方式</label>
      <select
        :id="apiModeId"
        class="field-control"
        :value="modelValue.api_mode"
        @change="handleApiModeChange"
      >
        <option v-for="option in AI_API_MODES" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
    </div>

    <!-- 四行开关决定哪些数据会离开本机（铁律 8），所以每一行都配小字说明，
         而不是只留一个开关标签 -->
    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">任务与里程碑</div>
        <div class="field-hint">用于对照计划与完成标准</div>
      </div>
      <van-switch
        :model-value="modelValue.share_plan"
        @update:model-value="update('share_plan', $event)"
      />
    </div>

    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">Git 元数据和文件名</div>
        <div class="field-hint">提交 ID、时间、文件名与变更统计</div>
      </div>
      <van-switch
        :model-value="modelValue.share_git_meta"
        @update:model-value="update('share_git_meta', $event)"
      />
    </div>

    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">完整代码内容</div>
        <div class="field-hint">默认不发送</div>
      </div>
      <van-switch
        :model-value="modelValue.share_code_content"
        @update:model-value="update('share_code_content', $event)"
      />
    </div>

    <div class="field field--switch">
      <div class="field-text">
        <div class="field-label">远端仓库状态</div>
        <div class="field-hint">默认不连接远端</div>
      </div>
      <van-switch
        :model-value="modelValue.share_remote_status"
        @update:model-value="update('share_remote_status', $event)"
      />
    </div>

    <!-- 这句是配置保存但尚未生效的如实说明：开关会落库，
         但 Agent 目前仍按固定范围组装 Evidence Pack（见 api/dataScope.ts）。
         不说这句，用户会以为关掉之后就立刻不发了（铁律 8 的预期不能落空） -->
    <p class="data-scope-note">
      配置会保存到当前项目。AI 评估暂未按这些开关裁剪发送内容，接入后才会真正生效。
    </p>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { Switch as VanSwitch } from 'vant'
import 'vant/es/switch/style/index'
import { AI_API_MODES, type AiApiMode, type AiDataScope } from '@/api/dataScope'

const props = withDefaults(
  defineProps<{
    /* 当前配置。父组件决定它从哪来（设置页读整页配置，弹窗按项目 id 现读） */
    modelValue: AiDataScope
    spacing?: 'card' | 'plain'
  }>(),
  { spacing: 'card' },
)

const emit = defineEmits<{
  'update:modelValue': [value: AiDataScope]
}>()

/* 同一个页面可能同时渲染两份（设置页 + 弹窗），id 用 useId 生成，
   不写死成 "settings-api-mode" 撞车 */
const apiModeId = `data-scope-api-mode-${useId()}`

/* 每次改动都回传整份配置：父级只维护一个对象，
   不用为四个开关各接一个 v-model */
function update<K extends keyof AiDataScope>(key: K, value: AiDataScope[K]): void {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

/* select 的 value 是字符串，认不出的值退回 api_key——
   后端只接受两个枚举，界面上也不可能凭空产生第三种 */
function handleApiModeChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  const mode: AiApiMode = value === 'ollama' ? 'ollama' : 'api_key'
  update('api_mode', mode)
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.data-scope-fields {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 设置页卡片里的排布：和 .card-body > * 那套几何逐条一致，
   所以看上去完全没变。外层卡片的 .card-body > * 会给根节点再套一层
   padding，SettingsView 里对这张卡片把它收掉了 */
.data-scope-fields--card {
  > * {
    padding: 16px 0;
  }

  > * + * {
    border-top: 1px solid $color-border;
  }
}

/* 弹窗里：段间距交给 .panel-body 的 gap */
.data-scope-fields--plain {
  gap: 16px;
}

/* 字段样式和设置页其余卡片一套几何。设置页的提醒阈值卡片也用同一套，
   但 scoped 样式跨不了组件，这里自己带一份（同 ScheduleConfigFields） */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

/* 开关类字段横排：左说明、右控件，两端对齐 */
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

/* 下拉外观和设置页其余控件一致 */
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
}

/* 下拉箭头。appearance: none 之后自己画，颜色取次色 #86909c
   （同设置页 / ScheduleConfigFields） */
select.field-control {
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

/* 开关尺寸和打开态底色走 CSS 变量，理由同设置页 */
.field :deep(.van-switch) {
  --van-switch-size: 18px;
  --van-switch-on-background: #{$color-primary};
  flex: 0 0 auto;
}

/* 尚未生效的说明。比字段说明再轻一档，不抢开关的注意力 */
.data-scope-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: $color-text-secondary;
}
</style>
