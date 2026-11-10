<template>
  <!-- 第 3 步：把这一项目前攒下的计划摆出来，让用户在跑第一次审查前确认
       「系统会审哪些东西」。左栏是里程碑时间线，右栏是覆盖情况、审查方式和
       一句说明。

       数据在第 2 步点「下一步」时已经逐条落库了（见 Step2Plan 的 handleNext），
       这一层进来就按 projectId 把里程碑和任务重新拉一遍——
       不靠第 2 步的 localMilestones 传上来：那份是「待提交」的暂存区，
       中途断线重试后它和库里实际存下的东西可能对不上，
       而这一页要展示的是审查真正会看到的那份数据 -->
  <div class="review">
    <div class="review-columns">
      <!-- 左栏：里程碑时间线 -->
      <section class="panel review-main">
        <div class="panel-header">
          <h2 class="panel-title">项目计划</h2>
        </div>

        <div class="panel-body">
          <!-- 加载 / 失败 / 空三态。都是 .panel-body 的直接子项：
               成功那一路的 ol 要吃掉剩余高度自己滚，这三种状态不需要 -->
          <p v-if="loading" class="plan-state">正在加载项目计划…</p>

          <div v-else-if="loadError" class="plan-state">
            <p class="plan-state-text">{{ loadError }}</p>
            <button type="button" class="plan-retry" @click="loadPlan">重新加载</button>
          </div>

          <p v-else-if="entries.length === 0" class="plan-state plan-state--empty">
            还没有添加任何计划，请返回上一步建立计划。
          </p>

          <!-- ol / li：里程碑有先后顺序，读屏会念出条目编号 -->
          <ol v-else class="milestone-list">
            <li
              v-for="(entry, index) in entries"
              :key="entry.key"
              class="milestone"
              :class="{ 'milestone--current': entry.status === 'in_progress' }"
            >
              <!-- 圆圈压在那条竖线上。序号直接用 index + 1：
                   数组顺序就是展示顺序，再在数据里存一份编号
                   迟早会和顺序对不上。末尾那个「未归入里程碑」的
                   分组没有序号，圆里画一横 -->
              <span class="milestone-index" :class="`milestone-index--${entry.status}`">
                {{ entry.milestone ? index + 1 : '–' }}
              </span>

              <div class="milestone-content">
                <div class="milestone-head">
                  <!-- 标题后面紧跟任务数：灰点分隔、灰色小字，读起来是
                       「里程碑 · 几个任务」一组，比单独占一行更省高度 -->
                  <p class="milestone-title">
                    {{ entry.milestone?.title ?? '未归入里程碑' }}
                    <span class="milestone-count">{{ entry.tasks.length }} 项任务</span>
                  </p>
                  <!-- 右侧只放目标日期。没填就不渲染整组，
                       不留一块空白；标题长了先折标题，这一组不跟着挤 -->
                  <div v-if="entry.milestone?.due_date" class="milestone-head-right">
                    <span class="milestone-attr">
                      <span class="milestone-attr-label">目标日期：</span>
                      {{ formatDueDate(entry.milestone.due_date) }}
                    </span>
                  </div>
                </div>

                <!-- 完成标准当描述用。没填就整行不渲染，不留一行空白 -->
                <p v-if="entry.milestone?.done_criteria" class="milestone-desc">
                  {{ entry.milestone.done_criteria }}
                </p>

                <!-- 每项任务一行：灰点带出任务名。比顿号连成一句更好扫，
                     一行一个也方便以后往后面挂状态 -->
                <ul v-if="entry.tasks.length > 0" class="milestone-tasks">
                  <li v-for="task in entry.tasks" :key="task.id" class="milestone-task">
                    {{ task.title }}
                  </li>
                </ul>
                <p v-else class="milestone-empty">暂无任务</p>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <!-- 右栏：覆盖情况 + 审查方式 + 说明 -->
      <div class="review-side">
        <section class="panel">
          <div class="panel-header">
            <h2 class="panel-title">审查覆盖情况</h2>
          </div>

          <div class="panel-body">
            <div class="coverage">
              <div class="coverage-item">
                <strong class="coverage-value">{{ milestoneCount }}</strong>
                <span class="coverage-label">里程碑</span>
              </div>
              <div class="coverage-item">
                <strong class="coverage-value">{{ taskCount }}</strong>
                <span class="coverage-label">任务</span>
              </div>
              <div class="coverage-item">
                <strong class="coverage-value">{{ coverageValue }}</strong>
                <span class="coverage-label">覆盖率</span>
              </div>
            </div>

            <!-- 计划为空时这一条转成浅黄底的说明，语气从「已完成」改成
                 「待补充」：绿色勾配 0 个里程碑会让人以为审查已经覆盖完了 -->
            <p class="coverage-hint" :class="{ 'coverage-hint--empty': !hasPlan }">
              <!-- 图标是装饰，读屏没有额外信息，aria-hidden 摘掉 -->
              <van-icon
                :name="hasPlan ? 'passed' : 'info-o'"
                class="coverage-hint-icon"
                aria-hidden="true"
              />
              {{ hasPlan ? '所有里程碑和任务均已纳入审查计划' : EMPTY_PLAN_HINT }}
            </p>
          </div>
        </section>

        <section class="panel">
          <div class="panel-header">
            <h2 class="panel-title">审查方式</h2>
          </div>

          <div class="panel-body">
            <ul class="method-list">
              <li v-for="method in METHODS" :key="method.title" class="method">
                <span class="method-icon">
                  <van-icon :name="method.icon" aria-hidden="true" />
                </span>
                <div class="method-text">
                  <p class="method-title">{{ method.title }}</p>
                  <p class="method-desc">{{ method.desc }}</p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        <!-- 外观由 NoteTip 接管（见 components/common/NoteTip.vue），
             --panel 那档带浅灰底色，正好是设计稿里「小贴士」那一块 -->
        <NoteTip class="note-tip--panel review-tip">
          审查将基于当前项目计划，重点关注里程碑的任务完成情况和潜在风险。
        </NoteTip>
      </div>
    </div>

    <!-- 两栏底下的一排操作。退回在左、往下走在右：
         和 Step2Plan 的分组同一种逻辑，「往前走」的不和「退回去」的挨在一起。
         按钮不参与那两栏的高度分配，所以 .review-columns 的高度上限
         要把这一行连同间距一起让出来 -->
    <div class="review-actions">
      <button type="button" class="btn btn--ghost" @click="emit('back')">上一步</button>
      <button type="button" class="btn btn--primary" @click="emit('next')">下一步</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Icon as VanIcon } from 'vant'
// Vant 按需引入：组件的样式要自己带进来，同 AddProjectView.vue
import 'vant/es/icon/style/index'
import NoteTip from '@/components/common/NoteTip.vue'
import { getMilestones, type Milestone } from '@/api/milestones'
import { getTasks, type Task } from '@/api/tasks'

const props = defineProps<{
  /* 第 1 步建出来的项目 id。为 null 说明第 1 步没走完——
     正常进不来，兜底给一句提示而不是发一个 /projects/null 的请求 */
  projectId: number | null
}>()

const emit = defineEmits<{
  /* 回第 2 步继续改计划 */
  back: []
  /* 确认这份计划，进第 4 步 */
  next: []
}>()

/* ---------- 拉数据 ---------- */
/* 第 2 步点「下一步」时已经把计划逐条写进库里了，这一层进来重新拉一遍。
   两份数据并行发：它们互不依赖，串行只是白等一个来回 */
const milestones = ref<Milestone[]>([])
const tasks = ref<Task[]>([])

/* 初值是 true：onMounted 在首次渲染之后才跑，初值给 false 的话
   第一帧会闪一下「还没有添加任何计划」，然后才是加载中 */
const loading = ref(true)
const loadError = ref('')

async function loadPlan(): Promise<void> {
  const projectId = props.projectId

  if (projectId === null) {
    loading.value = false
    loadError.value = '项目还没有创建成功，请返回上一步重新建立计划'
    return
  }

  loading.value = true
  loadError.value = ''

  try {
    const [milestoneList, taskList] = await Promise.all([
      getMilestones(projectId),
      getTasks(projectId),
    ])
    /* 两个数组一次性赋值。中间不清空：同一次渲染里不会出现
       「里程碑换了一批、任务还是上一批」的错配 */
    milestones.value = milestoneList
    tasks.value = taskList
  } catch (err) {
    /* 非 Error 的兜底同样给一句人话，免得渲染出 "undefined"
       （同 Step2Plan 的 submitError） */
    loadError.value = err instanceof Error && err.message ? err.message : '加载项目计划失败'
  } finally {
    loading.value = false
  }
}

/* onMounted 而不是 onActivated：第 3 步在 AddProjectView 里是 v-if 挂载的，
   每次切进来都会重新走一次生命周期，不需要 keep-alive 那一套 */
onMounted(() => {
  void loadPlan()
})

/* ---------- 组合成时间线 ---------- */
/* 状态沿用全局枚举的语义（铁律 10），只是里程碑只有这三档，
   收窄成这三种，模板里拼 class 时就不会拼出没定义的样式 */
type MilestoneStatus = 'done' | 'in_progress' | 'not_started'

/* 后端白名单之外的意外值统一按未开始显示：颜色不对好过整条圆圈没有样式 */
function normalizeStatus(status: string): MilestoneStatus {
  if (status === 'done' || status === 'in_progress') return status
  return 'not_started'
}

interface ReviewEntry {
  /* v-for 的 key。里程碑用 id，游离任务那组用固定的字符串 */
  key: string
  /* null 表示「不属于任何里程碑」的游离任务——
     里程碑被删时后端会把任务的 milestone_id 置 NULL（ON DELETE SET NULL）。
     这类任务也要摆出来：审查覆盖情况里的任务数是按全部任务算的，
     少显示一组就会出现「写着 5 项、只看见 3 项」 */
  milestone: Milestone | null
  tasks: Task[]
  status: MilestoneStatus
}

const entries = computed<ReviewEntry[]>(() => {
  const result: ReviewEntry[] = milestones.value.map((milestone) => ({
    key: `milestone-${milestone.id}`,
    milestone,
    tasks: tasks.value.filter((task) => task.milestone_id === milestone.id),
    status: normalizeStatus(milestone.status),
  }))

  const orphanTasks = tasks.value.filter((task) => task.milestone_id === null)
  if (orphanTasks.length > 0) {
    result.push({
      key: 'orphan',
      milestone: null,
      tasks: orphanTasks,
      status: 'not_started',
    })
  }

  return result
})

/* ---------- 覆盖情况 ---------- */
/* 两个数从拉回来的数据里算，不另写一份：写死了改数据就得记得改两处，
   两处对不上时界面上会出现「4 个里程碑、16 个任务」这种自相矛盾 */
const milestoneCount = computed(() => milestones.value.length)

/* 一个里程碑都没有时任务数也显示 0：那种情况下右侧整块是「空计划」的
   提示，留一个非零的任务数反而像「有东西被漏掉了」 */
const taskCount = computed(() => (milestones.value.length > 0 ? tasks.value.length : 0))

const hasPlan = computed(() => milestones.value.length > 0)

/* 覆盖率：拉到的里程碑和任务全部都会纳入审查，所以有计划时固定 100%，
   没有里程碑时跟着另外两个数一起显示 0（0/0 按 0 处理，
   写 100% 会读成「空计划也被完整覆盖了」） */
const coverageValue = computed(() => (hasPlan.value ? '100%' : '0%'))

/* 空计划时那条提示。放在模板里会把三元表达式拉得很长，
   取个名字，改文案也只动这一处 */
const EMPTY_PLAN_HINT = '当前项目尚未建立里程碑和任务。您可以稍后在项目计划中补充。'

/* 目标日期只取月日。due_date 是 'YYYY-MM-DD'，截出后两段正好是 'MM-DD'；
   不是这个格式（比如历史数据带了时间）就原样显示，不猜。
   日期本身没有时区概念，不做换算（铁律 9 针对的是时刻） */
function formatDueDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return match ? `${match[2]}-${match[3]}` : value
}

/* 审查方式三条。图标名要能在 Vant 的图标集里找到
   （calendar-o / orders-o / description-o） */
const METHODS = [
  {
    icon: 'calendar-o',
    title: '定时采集 Git 状态',
    desc: '按设定的审查周期自动执行',
  },
  {
    icon: 'orders-o',
    title: '对照里程碑与任务',
    desc: '结合项目计划与 Git 活动进行分析',
  },
  {
    icon: 'description-o',
    title: '生成审查报告',
    desc: '提供进度评估、风险提示和建议',
  },
]
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 时间线几何 ---------- */
/* 圆圈尺寸、条目内边距各起一个名字：竖线的起止位置、横向位置
   全由这几个数推出来，改尺寸时不用去两处凑像素 */
$milestone-index-size: 24px;
$milestone-item-padding-y: 10px;
$milestone-item-padding-x: 12px;
$milestone-item-gap: 4px;
$milestone-line-width: 2px;
/* 线的上端贴着圆点底边：距条目顶端 = 上内边距 + 整个圆圈 */
$milestone-line-top: $milestone-item-padding-y + $milestone-index-size;
/* 线横向压着圆心：左边缘 = 左内边距 + 半个圆圈 - 半个线宽 */
$milestone-line-left: $milestone-item-padding-x + $milestone-index-size * 0.5 -
  $milestone-line-width * 0.5;
/* 线的下端要伸到下一个圆点的顶边：先出本条目（下内边距）、
   穿过条目间距、再走进下一条目的上内边距 */
$milestone-line-tail: $milestone-item-gap + $milestone-item-padding-y;

/* 底部按钮行占掉的高度：按钮 32px + 与两栏之间的 16px 间距。
   两栏的高度上限要把它让出来，否则这一行会被顶到视口外面，
   页面级滚动和左栏内滚会同时出现 */
$review-actions-space: 48px;

/* ---------- 两栏 ---------- */
/* 两栏在上、按钮行在下，竖排间距 16px */
.review {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 1.8 : 1。写成 flex 份数而不是百分比：份数不用凑够 100，改比例只动这两个数。

   align-items: stretch（默认值，写明是因为它是「左右等高」的前提）：
   两栏一起长到行高，矮的那栏底部跟着对齐。
   容器再封一个高度上限，超出的部分让左栏列表自己滚，而不是把整页撑长。
   300px ≈ 顶栏 + 页面标题 + 步骤条 + 上下留白，改页面结构时要跟着调；
   底部按钮行的高度从 $review-actions-space 里扣 */
.review-columns {
  display: flex;
  align-items: stretch;
  gap: 16px;
  max-height: calc(100vh - 300px - #{$review-actions-space});
}

/* 左栏：卡片本身就是 flex 列（见 .panel），这里让它吃掉拉伸出来的高度。
   min-height: 0 是「里面能滚」的前提——flex 子项的默认最小高度是内容高度，
   不给这一条，内容再多也只是把卡片撑高，overflow 永远不触发 */
.review-main {
  display: flex;
  flex-direction: column;
  flex: 1.8;
  min-width: 0;
  min-height: 0;
}

/* 卡片内容区接管剩余高度，它自己不滚，滚的是里面的列表——
   这样 16px 的内边距不会跟着滚走，条目不会贴着卡片边缘停住 */
.review-main .panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

/* 右栏：三块竖排，同样拉满高度。
   内容比左栏还高时自己滚，不往页面下面溢出 */
.review-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-thumb {
    background: $color-text-disabled;
    border-radius: 3px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }
}

/* ---------- 卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角，和前面几步同一套外观 */
.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  /* 兜住圆角：内部元素是直角的 */
  overflow: hidden;
}

.panel-header {
  display: flex;
  align-items: center;
  /* 不参与高度分配，固定 48px */
  flex: 0 0 auto;
  height: 48px;
  /* 左右 padding 与 .panel-body 一致，标题才和下方内容左对齐 */
  padding: 0 16px;
  border-bottom: 1px solid $color-border;
}

.panel-title {
  /* h2 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
}

.panel-body {
  padding: 16px;
}

/* ---------- 里程碑时间线 ---------- */
/* 列表是左栏唯一的滚动区：吃满卡片剩余高度，条目多了在里面滚。
   卡片标题栏在它外面，不跟着滚 */
.milestone-list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: $milestone-item-gap;
  /* ol 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: $color-text-disabled transparent;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-thumb {
    background: $color-text-disabled;
    border-radius: 3px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }
}

.milestone {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: $milestone-item-padding-y $milestone-item-padding-x;
  border-radius: 6px;

  /* 时间线的每一段由条目自己画：从本条的圆点底边一直伸到下一个圆点的
     顶边。用 top + bottom 两头钉住，中间的高度留给内容自己算——
     条目两行还是三行、以后加了内容，线都会自动跟上，不用写 height。
     线是条目自己的伪元素，所以画在当前项那层浅蓝底色之上，
     不会像挂在列表上的长线那样被底色盖断 */
  &::after {
    content: '';
    position: absolute;
    top: $milestone-line-top;
    /* 负数：越过本条底边，穿过条目间距，正好接上下一个圆点 */
    bottom: -$milestone-line-tail;
    left: $milestone-line-left;
    width: $milestone-line-width;
    background: $color-border;
  }

  /* 最后一个圆点下面不画线——它后面已经没有节点了 */
  &:last-child::after {
    display: none;
  }
}

/* 当前在做的那个：浅蓝底提示「重点看这里」。
   用主色的 5% 而不是 $color-primary-light（#ecf3ff）：那一档留给
   下面的「进行中」标签，两者同色的话标签就沉进底色里了 */
.milestone--current {
  background: rgba($color-primary, 0.05);
}

.milestone-index {
  position: relative;
  /* 圆圈压在竖线上面。线是钉在上下两头的，理论上刚好停在圆的边沿，
     但半像素取整时可能压上 1px，抬一层把接头盖掉 */
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 不参与收缩，也不被压扁 */
  flex: 0 0 auto;
  width: $milestone-index-size;
  height: $milestone-index-size;
  font-size: 12px;
  font-weight: 600;
  /* 已完成 / 进行中两档都是深底白字，颜色写在下面各档里 */
  color: #fff;
  border-radius: 50%;
}

.milestone-index--done {
  background: $color-success;
}

.milestone-index--in_progress {
  background: $color-primary;
}

.milestone-index--not_started {
  /* 灰色的浅一档。不用 $color-border（#eeeeee）：白底上一圈 #eeeeee
     几乎看不出是个圆，和已完成那两档的对比也拉不开 */
  color: $color-text-regular;
  background: #e5e6eb;
}

.milestone-content {
  flex: 1;
  /* 不加这一条，长标题会把圆圈挤扁 */
  min-width: 0;
}

/* 标题在左、状态标签在右 */
.milestone-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.milestone-title {
  /* p 默认有 margin */
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;
  /* 标题长了折行，不省略：这一页就是让人核对内容的 */
  overflow-wrap: anywhere;
}

/* 标题右侧的任务数。灰点用伪元素画：装饰符号不能进 DOM，
   否则读屏会念出「·」。点与数字之间 6px，和标题之间 8px */
.milestone-count {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
  color: $color-text-secondary;
  /* 点 + 「N 项任务」整体不折行，折也是整组下移 */
  white-space: nowrap;

  &::before {
    content: '';
    display: inline-block;
    width: 4px;
    height: 4px;
    margin-right: 6px;
    /* 竖向上和数字的中线对齐，不贴基线 */
    vertical-align: middle;
    background: $color-text-disabled;
    border-radius: 50%;
  }
}

/* 标题右侧那一组：目前只有目标日期，靠右排、间距 12px。
   留着 flex + gap 而不是直接一行文字：以后要加别的属性时
   往这一组里塞一个 span 就行 */
.milestone-head-right {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 12px;
}

/* 「目标日期：」这类标签用主色（深蓝）点出来，
   值本身保持灰色小字：一眼能扫到在哪，又不至于和标题抢注意力 */
.milestone-attr {
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
}

.milestone-attr-label {
  color: $color-primary;
}

/* 这个里程碑的完成标准，接在标题行下面的一行灰色小字 */
.milestone-desc {
  /* 4px → 6px：上面那行「目标日期」搬走后，这行直接接标题，
     原来的 4px 挨得太近 */
  margin: 6px 0 0;
  font-size: 12px;
  /* 完成标准是用户写的整句，可能很长，折行就好 */
  color: $color-text-secondary;
}

/* 任务清单紧跟 scope，行距 4px：比说明行之间更松一点，
   但不算两组信息，所以不加分割线 */
.milestone-tasks {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 6px 0 0;
  /* ul 的浏览器默认值 */
  padding: 0;
  list-style: none;
}

.milestone-task {
  display: flex;
  align-items: center;
  /* 点与任务名之间 8px */
  gap: 8px;
  font-size: 12px;
  color: $color-text-regular;

  /* 点用伪元素画：装饰不能进 DOM，读屏不念 */
  &::before {
    content: '';
    flex: 0 0 auto;
    width: 4px;
    height: 4px;
    background: $color-text-disabled;
    border-radius: 50%;
  }
}

/* 里程碑下一个任务都没有。和任务行同一档小字、缩进对齐到任务名
   （4px 的点 + 8px 的间距 = 12px） */
.milestone-empty {
  margin: 6px 0 0 12px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 加载 / 失败 / 空计划 ---------- */
/* 三种状态都不需要撑满左栏，按内容高度排在卡片顶部。
   居中偏左读起来像一段说明，不是错误弹窗 */
.plan-state {
  margin: 0;
  padding: 24px 0;
  font-size: 13px;
  color: $color-text-secondary;
  text-align: center;
}

/* 空计划那句是这一栏唯一的正文，比加载中的字大一点、深一点 */
.plan-state--empty {
  font-size: 14px;
  color: $color-text-regular;
}

.plan-state-text {
  /* p 默认有 margin */
  margin: 0;
  color: $color-danger;
  /* 后端的错误信息可能很长，带 URL，不能把它撑出卡片 */
  overflow-wrap: anywhere;
}

/* 重新加载。长得像链接而不是按钮：这一页的主操作是往下走，
   加载失败只是需要再试一次，不该抢视觉重量 */
.plan-retry {
  margin-top: 8px;
  padding: 0;
  font-size: 13px;
  font-family: inherit;
  color: $color-primary;
  background: none;
  border: none;
  cursor: pointer;
}

/* ---------- 审查覆盖情况 ---------- */
/* 三个指标等宽并排，之间用细竖线隔开 */
.coverage {
  display: flex;
  align-items: stretch;
}

.coverage-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;

  /* 分隔线画在右边那一个的左边缘上，第一个左边不画 */
  & + & {
    border-left: 1px solid $color-border;
  }
}

.coverage-value {
  font-size: 24px;
  font-weight: 600;
  line-height: 1.2;
  color: $color-primary;
}

.coverage-label {
  font-size: 12px;
  color: $color-text-secondary;
}

/* 底部那条「都已纳入」的提示。绿底绿字，和成功状态的语义一致 */
.coverage-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 16px 0 0;
  padding: 8px 12px;
  font-size: 12px;
  color: $color-success;
  background: rgba($color-success, 0.08);
  border-radius: 6px;
}

/* 计划为空：浅黄底 + 警示色，从「已经覆盖完了」改成「还缺东西」。
   和提醒标签同一档浅黄（$color-warning-light），不另配一个黄 */
.coverage-hint--empty {
  color: $color-warning;
  background: $color-warning-light;
}

/* 字号必须显式写：Vant 用 font 简写把 .van-icon 定死在 14px */
.coverage-hint-icon {
  flex: 0 0 auto;
  font-size: 14px;
}

/* ---------- 审查方式 ---------- */
.method-list {
  display: flex;
  flex-direction: column;
  /* ul 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
}

.method {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;

  /* 首尾不留白：上下那 12px 由 .panel-body 的 16px 内边距统一给，
     否则卡片内容会显得贴着边 */
  &:first-child {
    padding-top: 0;
  }

  &:last-child {
    padding-bottom: 0;
  }

  /* 条目之间的细分隔线 */
  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 浅蓝底的方形图标块，和「进行中」标签同一档底色 */
.method-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  font-size: 16px;
  color: $color-primary;
  background: $color-primary-light;
  border-radius: 6px;
}

.method-text {
  flex: 1;
  min-width: 0;
}

.method-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.method-desc {
  margin: 4px 0 0;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 说明条贴到右栏底部。右栏拉满高度后，三块之间会空出一截——
   把这截留给中间那道缝，最后一块仍然落到底边，和左栏对齐 */
.review-tip {
  margin-top: auto;
}

/* ---------- 底部操作 ---------- */
/* 退回在左、往下走在右，分别贴两栏的左右边缘 */
.review-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 按钮基类。和 Step1Connect / Step2Plan 里那份是同一种形状
   （scoped 不能跨文件复用），这里用到 --ghost 和 --primary 两档 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不参与所在行的宽度分配：文字再长也不该把按钮压扁 */
  flex: 0 0 auto;
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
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

  // 主色底、白字。边框不写 none 而写主色：--ghost 那档的 1px 边框还在，
  // 两档的外框尺寸就完全一样，换个档位按钮不会挪动一个像素
  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏（≤1200px） ---------- */
/* 两栏堆叠，右栏落在左栏下面（DOM 顺序就是左栏在前，这里只改方向） */
@media (max-width: $breakpoint-lg) {
  .review-columns {
    flex-direction: column;
    align-items: stretch;
    /* 上游那个高度上限是「两栏并排」时共用的，堆叠之后加上它
       会把整个页面压在这个高度里，这里撤掉，改由左栏自己封顶 */
    max-height: none;
  }

  /* 堆叠之后主轴变成竖直方向，那两个 flex 份数会跑去分「高度」，
     归零按内容高度排 */
  .review-main,
  .review-side {
    flex: 0 0 auto;
  }

  /* 纵向堆叠时右栏不再等高，内容长了由整页滚动兜着，
     不再在卡片旁边多出一根滚动条 */
  .review-side {
    overflow: visible;
  }

  /* 左栏仍然定高内滚，长得再多也不会把「审查方式」挤到两屏之外。
     上限和桌面端同一个数，否则同一条列表在两种布局下滚法不一样 */
  .review-main {
    max-height: calc(100vh - 300px - #{$review-actions-space});
  }

  /* 堆叠后右栏不再等高，说明条不必再贴底 */
  .review-tip {
    margin-top: 0;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。min-height 会盖过基类的
     height: 32px，不去改 height 是为了留住「32 是桌面值」这件事。
     两个按钮仍然一左一右：最窄 320px 视口下各占约 140px，放得下 */
  .btn {
    min-height: 44px;
  }
}
</style>
