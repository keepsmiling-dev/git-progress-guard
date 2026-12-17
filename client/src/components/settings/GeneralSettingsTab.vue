<!--
  设置页「常规设置」Tab：项目级卡片（定时审查 / 提醒阈值 / AI 数据范围 /
  历史记录）。

  业务状态、加载与保存在 SettingsView 里——「保存更改」按钮在页面标题栏，
  属于两屏共用的外壳，所以这里只负责展示，并把编辑回传给父级。
  样式全部 scoped，和「平台集成」互不影响。
-->

<template>
  <div class="two-columns">
    <!-- ========== 左栏 ========== -->
    <div class="left-column">
      <!-- ---------- 定时审查 ---------- -->
      <!-- 字段本身抽到了 components/schedule/ScheduleConfigFields.vue，
           和 Git 审查页的配置弹窗是同一个组件 -->
      <section class="block scheduled-review-card">
        <header class="card-header">
          <h2 class="card-title">定时审查</h2>
        </header>

        <div class="card-body">
          <!-- 项目时区在这里可编辑；ScheduleConfigFields 只读展示同一个值，
               避免同一字段在两处提交。保存时并入父级的 PUT 请求 -->
          <div class="schedule-fields">
            <div class="field">
              <label class="field-label" for="settings-timezone">项目时区</label>
              <input
                id="settings-timezone"
                v-model="timezone"
                class="field-control"
                type="text"
                list="settings-timezone-options"
                placeholder="Asia/Shanghai"
                autocomplete="off"
              />
              <datalist id="settings-timezone-options">
                <option v-for="zone in COMMON_TIMEZONES" :key="zone" :value="zone"></option>
              </datalist>
              <div class="field-hint" :class="{ 'field-hint--error': !timezoneValid }">
                {{ timezoneValid ? formatTimezone(timezone.trim()) : '不是合法的 IANA 时区名' }}
              </div>
            </div>

            <ScheduleConfigFields
              v-model:enabled="scheduleEnabled"
              v-model:frequency="frequency"
              v-model:time="runTime"
              v-model:catch-up-enabled="catchUpEnabled"
              :custom="customCron"
              :timezone="timezone"
            />
          </div>
        </div>
      </section>

      <!-- ---------- 提醒阈值 ---------- -->
      <section class="block threshold-card">
        <header class="card-header">
          <h2 class="card-title">提醒阈值</h2>
        </header>

        <div class="card-body">
          <!-- 两个数字框并排，理由同「频率 / 执行时间」：都是「多少天」。
               用 input[type=number] 而不是设计稿里的下拉：阈值要允许
               用户自己填天数（FR-12），下拉只能选几个预设值 -->
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="settings-milestone-lead"> 里程碑提前提醒 </label>
              <div class="field-with-suffix">
                <input
                  id="settings-milestone-lead"
                  v-model.number="milestoneReminderDays"
                  class="field-control"
                  type="number"
                  min="1"
                  step="1"
                />
                <span class="field-suffix">天</span>
              </div>
            </div>

            <div class="field">
              <label class="field-label" for="settings-stale-task"> 任务未更新提醒 </label>
              <div class="field-with-suffix">
                <input
                  id="settings-stale-task"
                  v-model.number="taskStaleDays"
                  class="field-control"
                  type="number"
                  min="1"
                  step="1"
                />
                <span class="field-suffix">天</span>
              </div>
              <!-- 口径写清楚：后端按自然日做减法，不跳过周末 -->
              <div class="field-hint">按自然日计算，不跳过周末</div>
            </div>
          </div>

          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">审查失败提醒</div>
              <div class="field-hint">关掉后，采集失败只记进审查历史，不再提醒</div>
            </div>
            <van-switch v-model="reviewFailedReminder" />
          </div>

          <!-- 提醒规则单项开关（FR-07）。每个开关只管对应规则，
               关掉后下一次审查不再生成该提醒，已有待处理会被自动关闭 -->
          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">里程碑临期 / 逾期</div>
              <div class="field-hint">关掉后不再生成里程碑相关提醒</div>
            </div>
            <van-switch v-model="reminderMilestoneDeadline" />
          </div>

          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">任务停滞提醒</div>
              <div class="field-hint">关掉后不再提示长时间未更新的进行中任务</div>
            </div>
            <van-switch v-model="reminderStaleTask" />
          </div>

          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">任务逾期提醒</div>
              <div class="field-hint">关掉后不再提示超过目标日期的任务</div>
            </div>
            <van-switch v-model="reminderOverdueTask" />
          </div>

          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">未提交变更提醒</div>
              <div class="field-hint">关掉后工作区变更再多也不生成提醒</div>
            </div>
            <van-switch v-model="reminderManyChanges" />
          </div>

          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">AI 评估不可用提醒</div>
              <div class="field-hint">关掉后 AI 评估失败只记进审查历史</div>
            </div>
            <van-switch v-model="reminderAiFailed" />
          </div>
        </div>
      </section>
    </div>

    <!-- ========== 右栏 ========== -->
    <aside class="right-column">
      <!-- ---------- AI 数据范围 ---------- -->
      <!-- 字段本身抽到了 components/data-scope/AiDataScopeFields.vue，
           和报告页的配置弹窗是同一个组件 -->
      <section class="block ai-data-range-card">
        <header class="card-header">
          <h2 class="card-title">AI 数据范围</h2>
        </header>

        <div class="card-body">
          <AiDataScopeFields v-model="aiDataScope" />
        </div>
      </section>

      <!-- ---------- 历史记录 ---------- -->
      <section class="block history-record-card">
        <header class="card-header">
          <h2 class="card-title">历史记录</h2>
        </header>

        <div class="card-body">
          <div class="field">
            <label class="field-label" for="settings-retention">保留期限</label>
            <select id="settings-retention" v-model.number="retentionDays" class="field-control">
              <option v-for="option in retentionOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
            <div class="field-hint">
              超过期限的历史快照和报告会在每日清理时删除；最新快照与最新成功快照始终保留。
            </div>
          </div>

          <!-- 导出的对象不是「这一页的设置」，所以这里没做成下拉，
               而是一个动作：说明写清导出的内容，右侧给按钮。
               样式上仍套 .field--switch 那套几何（左说明 + 右侧动作），
               免得为一行按钮另起一种排版 -->
          <div class="field field--switch">
            <div class="field-text">
              <div class="field-label">导出审查记录</div>
              <div class="field-hint">包含快照、结论与用户反馈</div>
            </div>
            <button type="button" class="btn btn--ghost" @click="emit('exportReviews')">
              导出
            </button>
          </div>
        </div>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Switch as VanSwitch } from 'vant'
import 'vant/es/switch/style/index'
import AiDataScopeFields from '@/components/data-scope/AiDataScopeFields.vue'
import ScheduleConfigFields from '@/components/schedule/ScheduleConfigFields.vue'
import type { AiDataScope } from '@/api/dataScope'
import { COMMON_TIMEZONES, formatTimezone, isValidTimezone, type FrequencyKey } from '@/utils/cron'

defineProps<{
  /* 定时审查的只读配置：自定义 cron 由页面加载后传下来 */
  customCron: string
}>()

/* 导出动作交给父级：起止日期弹窗和下载逻辑属于设置页外壳 */
const emit = defineEmits<{
  exportReviews: []
}>()

/* 项目时区可编辑：父级持有真相，保存时并入现有 PUT */
const timezone = defineModel<string>('timezone', { required: true })

const timezoneValid = computed(() => isValidTimezone(timezone.value))

/* 可编辑字段都走具名 v-model：父级持有真相（保存按钮在父级标题栏里），
   这里改的是同一份状态，不另存一份 */
const scheduleEnabled = defineModel<boolean>('scheduleEnabled', { required: true })
const frequency = defineModel<FrequencyKey>('frequency', { required: true })
const runTime = defineModel<string>('runTime', { required: true })
/* 错过补跑开关（projects.catch_up_enabled 0 / 1 → boolean） */
const catchUpEnabled = defineModel<boolean>('catchUpEnabled', { required: true })
const milestoneReminderDays = defineModel<number | string>('milestoneReminderDays', {
  required: true,
})
const taskStaleDays = defineModel<number | string>('taskStaleDays', { required: true })
const reviewFailedReminder = defineModel<boolean>('reviewFailedReminder', { required: true })
/* 提醒规则单项开关（FR-07）。boolean 进、父级保存时转 0 / 1 */
const reminderMilestoneDeadline = defineModel<boolean>('reminderMilestoneDeadline', {
  required: true,
})
const reminderStaleTask = defineModel<boolean>('reminderStaleTask', { required: true })
const reminderOverdueTask = defineModel<boolean>('reminderOverdueTask', { required: true })
const reminderManyChanges = defineModel<boolean>('reminderManyChanges', { required: true })
const reminderAiFailed = defineModel<boolean>('reminderAiFailed', { required: true })
const aiDataScope = defineModel<AiDataScope>('aiDataScope', { required: true })
/* 历史保留天数：0 是「永久」；父级负责读写 projects.retention_days */
const retentionDays = defineModel<number>('retentionDays', { required: true })

/* 下拉只列常用值，但接口允许 1～3650 的任意整数。库里是别的值时
   补一个同名选项，避免下拉显示成空白、用户一保存就把原值改成第一项 */
const retentionOptions = computed(() => {
  const options = [
    { value: 30, label: '30 天' },
    { value: 90, label: '90 天' },
    { value: 0, label: '永久' },
  ]

  if (options.some((option) => option.value === retentionDays.value)) {
    return options
  }

  return [...options, { value: retentionDays.value, label: `${retentionDays.value} 天` }]
})
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 两栏区 ---------- */
/* 和详情页（DetailView）的 .two-columns 同一套：flex + 16px 间距。
   这一块吃掉标题区和 Tab 栏之外的剩余高度，两栏里的卡片再按份数分它，
   所以 min-height: 0 不能省：不加的话自动最小高度等于内容高度，
   两栏会被内容顶高、把整页撑出滚动条 */
.two-columns {
  display: flex;
  flex: 1;
  gap: 16px;
  min-height: 0;

  /* 两栏宽度 7 : 4.5，不写固定 px：按剩余空间分配，换个视口宽度比例不变 */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;
    min-height: 0;

    .scheduled-review-card {
      flex: 3;
    }
    .threshold-card {
      flex: 2;
    }
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    min-height: 0;

    .ai-data-range-card {
      flex: 2;
    }
    .history-record-card {
      flex: 1;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，白底 / 1px 边框 / 6px 圆角，同详情页的 .block。
   高度由两栏里的 flex 份数分，卡片自己不锁死高度。
   min-height: 0 不能省：flex 项默认的最小高度等于内容高度，不解除的话
   卡片只涨不缩，内容一多又把整页撑出滚动条 */
.block {
  /* 兜住圆角：字段之间的分割线是通到卡片左右边缘的，
     不裁切会在圆角处露出两个尖角 */
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* ---------- 卡片标题栏 ---------- */
/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   左右 padding 与内容区一致，标题才和下方字段左对齐 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.card-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

/* ---------- 卡片内容区 ---------- */
/* 四周实际都是 16px（同详情页的内容区），只是分两处给：
   左右内边距挂在这里，字段之间的分割线才能顶到卡片左右边缘；
   上下内边距反过来交给字段自己——每个字段组上下各 16px。

   flex: 1 + overflow-y 让字段多于卡片高度时在这里滚，标题栏钉住不动，
   整页不出现滚动条。min-height: 0 同样不能省，理由见 .block */
.card-body {
  flex: 1;
  min-height: 0;
  padding: 0 16px;
  overflow-y: auto;

  > * {
    padding: 16px 0;
  }

  /* 只给「相邻的字段组」之间画线，所以用 > 直接子元素：
     并排那对 .field 是 .field-row 的孩子，隔了一层，不会被命中 */
  > * + * {
    border-top: 1px solid $color-border;
  }
}

/* 定时审查的字段在子组件里（components/schedule/ScheduleConfigFields）。
   父级那条「.card-body > *」会给组件根节点再套一层 16px 上下内边距，
   而组件自己已经按同一套几何给过了——这里把外层收掉，
   卡片外观和抽出去之前完全一致 */
.scheduled-review-card .card-body > * {
  padding: 0;
}

/* 时区字段和 ScheduleConfigFields 共用一个直接子元素，
   两者之间留 16px，和卡片内其他字段组的间距一致 */
.schedule-fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* AI 数据范围的字段同样在子组件里（components/data-scope/AiDataScopeFields）。
   理由同上：外层 .card-body > * 那层 16px 由组件自己的 spacing 给过，
   这里收掉，卡片外观和抽出去之前完全一致 */
.ai-data-range-card .card-body > * {
  padding: 0;
}

/* ---------- 字段 ---------- */
/* 竖排：label、小字说明、控件。说明在 label 下面而不是控件下面——
   它是这句话的补充，先读「启用定时审查」再读解释，顺序才顺 */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* 参与 flex 分配时允许收缩，长文案不会把字段顶宽 */
  min-width: 0;
}

/* 并排两个字段。用 grid 而不是 flex：两列各占一半，
   与各自内容的宽窄无关，两个控件的宽度才会一样 */
.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

/* 开关类字段横排：左说明、右控件，两端对齐。
   导出那一行也用它——右侧换成按钮，几何是一样的 */
.field--switch {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

/* 横排字段左边那一块文字 */
.field-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  /* label 现在是行内元素，撑满宽度才好和控件左对齐 */
  display: block;
  color: $color-text-primary;
}

.field-hint {
  font-size: 12px;
  /* 说明可能比较长，允许换行，不截断 */
  color: $color-text-secondary;

  /* 时区非法时借用同一个提示位，只换颜色 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 控件 ---------- */
/* 下拉和输入框共用一套外观：同一行里两个控件不该长得不一样 */
.field-control {
  display: block;
  width: 100%;
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  /* 控件默认用系统 UI 字体，中文会跟页面其他文字不一致 */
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
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 带单位后缀的数字框：input 和「天」并排，后缀在框外面 */
.field-with-suffix {
  display: flex;
  align-items: center;
  gap: 8px;

  .field-control {
    /* 允许收缩：这一栏是两列网格，窄了先压输入框，不压后缀 */
    flex: 1;
    min-width: 0;
  }
}

.field-suffix {
  flex: 0 0 auto;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 下拉框的箭头。用 appearance: none 关掉系统那套之后，
   箭头得自己画：data URI 的 SVG */
select.field-control {
  /* 右侧多留出箭头的宽度，长选项文字不会顶到箭头上 */
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

/* ---------- 开关（van-switch） ---------- */
/* 两处覆盖都走 CSS 变量，不写死覆盖 background */
.card-body :deep(.van-switch) {
  /* 尺寸。Vant 默认 --van-switch-size: 26px，桌面上比这一页其他控件大一圈 */
  --van-switch-size: 18px;
  /* 打开时的底色。默认取 --van-primary-color，和本页主色不是同一个值 */
  --van-switch-on-background: #{$color-primary};
  /* 横排字段里右侧那一格：不许被左边的长说明挤压变形 */
  flex: 0 0 auto;
}

/* ---------- 按钮 ---------- */
/* 历史记录卡片的「导出」。和页面其他按钮同一套外观 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  border-radius: 6px;
  cursor: pointer;

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }
}

/* ---------- 窄屏（≤ $breakpoint-lg）：两栏堆叠 ---------- */
@media (max-width: $breakpoint-lg) {
  .two-columns {
    flex: none;
    min-width: 0;
    flex-direction: column;

    .left-column,
    .right-column {
      /* 去掉 7 : 4.5 的宽度比例，各自占满整行 */
      flex: none;
      width: 100%;
    }
  }
}
</style>
