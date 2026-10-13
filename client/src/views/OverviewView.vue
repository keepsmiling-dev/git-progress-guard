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
          <!-- 用 useRouter 跳转，不换成 <RouterLink>：设计稿上这是个按钮，
               换成链接要重新处理 .btn 的样式和语义（链接不该长成按钮） -->
          <button type="button" class="btn btn--ghost" @click="goAddProject">添加项目</button>
          <!-- M1 未接后端，暂不绑定点击事件 -->
          <button type="button" class="btn btn--primary">手动审查</button>
        </div>
      </div>

      <!-- 第二行：副标题。前半句跟着项目表格走同一套三态判断——
           表格还在转圈时这里说「0 个项目」是错的，请求失败时说「0 个」也是错的，
           两者的原因不一样（一个还没问到，一个没问到）。
           <template v-if> 不产生额外元素，三段文案和后面的正文仍然同属
           一个 <p> 的行内流，不会各占一行。

           最后一行不能拆：三个 </template> 和「最近一次定时审查」之间必须首尾相接。
           Vue 默认的 whitespace: 'condense' 会把含换行的空白压成一个空格，
           拆行就会渲染出「监控。 最近一次定时审查」——句号后面多一个空格 -->
      <p class="page-subtitle">
        <template v-if="loading">正在加载项目...</template>
        <template v-else-if="error">项目列表暂时不可用。</template>
        <template v-else>{{ projects.length }} 个项目正在监控。</template>最近一次定时审查：今天 09:02。
      </p>
    </header>

    <!-- 两栏区：两栏总高相等，卡片按 flex 比例分高度并各自内部滚动。
         左栏 6:4，右栏 180:260（两栏的卡片边界不对齐） -->
    <div class="two-columns">
      <div class="left-column">
        <section class="block project-card">
          <header class="card-header">
            <h2 class="card-title">项目</h2>
            <!-- M1 未接后端，暂不绑定点击事件 -->
            <button type="button" class="card-action">打开项目列表</button>
          </header>
          <div class="card-body">
            <!-- 四种状态互斥，按「加载 → 失败 → 空 → 表格」排优先级。
                 注释写在这一行上面、不写进分支之间：v-if / v-else-if 必须
                 是紧邻的兄弟节点 -->
            <div v-if="loading" class="project-state">加载中...</div>
            <div v-else-if="error" class="project-state project-state--error">{{ error }}</div>
            <div v-else-if="projects.length === 0" class="project-state">还没有项目</div>

            <!-- 表头行和数据行套用同一套列宽（$project-table-columns），
                 五列才会上下对齐。后端 projects 表只有 name / branch 这些字段，
                 后三列还没有数据源，统一显示破折号占位 -->
            <div v-else class="project-table">
              <div class="project-table-head">
                <div>项目 / 分支</div>
                <div>判断</div>
                <div>计划完成</div>
                <div>下一节点</div>
                <div>最后审查</div>
              </div>

              <div
                v-for="project in projects"
                :key="project.id"
                class="project-table-row"
              >
                <div>
                  <!-- 项目名可点，进详情页（/projects/:id）。
                       用 button 而不是 div + @click：只有 button 自带键盘
                       焦点和回车触发，不用自己补 tabindex 和 keydown。
                       也不是 <RouterLink>——设计稿上这是表格里的一行文字，
                       不是带下划线的链接排版 -->
                  <button type="button" class="project-name" @click="goDetail(project.id)">
                    {{ project.name }}
                  </button>
                  <div class="project-branch">{{ project.branch }}</div>
                </div>
                <div>
                  <span class="status" :class="`status--${judgeLevel(project.enabled)}`">
                    <span class="status-dot"></span>
                    {{ judgeText[judgeLevel(project.enabled)] }}
                  </span>
                </div>
                <div class="project-placeholder">—</div>
                <div class="project-placeholder">—</div>
                <div class="project-placeholder">—</div>
              </div>
            </div>
          </div>
        </section>

        <section class="block review-card">
          <header class="card-header">
            <h2 class="card-title">审查记录</h2>
            <button type="button" class="card-action">全部记录</button>
          </header>
          <div class="card-body">
            <!-- M1 未接后端：先用 script 里的 mockReviews 假数据。
                 表头行和数据行套用同一套列宽（$review-table-columns），
                 六列才会上下对齐 -->
            <div class="review-table">
              <div class="review-table-head">
                <div>时间</div>
                <div>项目</div>
                <div>方式</div>
                <div>采集</div>
                <div>进度判断</div>
                <!-- 操作列没有表头文字，设计稿上留空 -->
                <div></div>
              </div>

              <div
                v-for="review in mockReviews"
                :key="review.id"
                class="review-table-row"
              >
                <div>{{ review.time }}</div>
                <div>{{ review.project }}</div>
                <div>{{ review.mode }}</div>
                <div>
                  <span class="collect" :class="`collect--${review.collect}`">
                    <span class="collect-dot"></span>
                    {{ collectText[review.collect] }}
                  </span>
                </div>
                <div>{{ review.verdict }}</div>
                <div>
                  <!-- M1 未接后端，暂不绑定点击事件 -->
                  <button type="button" class="table-action">{{ review.action }}</button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <aside class="right-column">
        <section class="block todo-card">
          <!-- 这张卡片设计稿上没有右侧按钮 -->
          <header class="card-header">
            <h2 class="card-title">需要处理 · 2</h2>
          </header>
          <div class="card-body">
            <!-- M1 未接后端：先用 script 里的 mockTodos 假数据。
                 一行提醒 = 标题行（圆点 + 标题 + 右侧按钮）+ 下方提示文字。
                 三个元素的顺序不能改：网格按 DOM 顺序自动落格，
                 标题占第一行第一列、按钮第一行第二列、提示文字第二行第一列 -->
            <div v-for="todo in mockTodos" :key="todo.id" class="todo-item">
              <div class="todo-title">
                <span class="todo-dot" :class="`todo-dot--${todo.level}`"></span>
                {{ todo.title }}
              </div>
              <!-- M1 未接后端，暂不绑定点击事件 -->
              <button type="button" class="todo-action">{{ todo.action }}</button>
              <div class="todo-hint">{{ todo.hint }}</div>
            </div>
          </div>
        </section>

        <section class="block milestone-card">
          <header class="card-header">
            <h2 class="card-title">本周节点</h2>
            <button type="button" class="card-action">查看计划</button>
          </header>
          <div class="card-body">
            <!-- M1 未接后端：先用 script 里的 mockMilestones 假数据。
                 每条 = 左侧标记区（竖线 + 圆点）+ 右侧内容。
                 竖线是一条独立元素线，不是条目的边框——它要跨过条目间距
                 连到下一个圆点，挂在边框上做不到 -->
            <div class="timeline">
              <div
                v-for="milestone in mockMilestones"
                :key="milestone.id"
                class="timeline-item"
              >
                <div class="timeline-marker">
                  <span class="timeline-dot"></span>
                </div>
                <div class="timeline-content">
                  <div class="timeline-title">{{ milestone.title }}</div>
                  <div class="timeline-meta">{{ milestone.meta }}</div>
                  <div class="timeline-meta">{{ milestone.date }}</div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </aside>
    </div>

    <!-- 说明：原先在左栏内。左栏现在的规则是「两张卡片按 6:4 分配」，
       放进左栏会以 auto 高度挤占比例，导致左栏卡片比右栏矮、边缘错位，
       所以移到两栏之外。视觉顺序不变，仍在审查记录下方、热力图上方 -->
    <p class="note">
      完成率来自任务权重与人工验收；Git 提交只用于说明发生了哪些改动。仓库采集失败时，系统不会生成新的进度判断。
    </p>

    <!-- 热力图 -->
    <section class="block block--heatmap">
      <header class="card-header">
        <h2 class="card-title">近 14 天活动</h2>
        <button type="button" class="card-action">查看审查记录</button>
      </header>
      <div class="card-body">
        <!-- M1 未接后端：先用 script 里的 mockActivity 假数据。
             表头行和三条数据行套用同一套列宽（$heatmap-columns），
             15 列才会上下对齐 -->
        <div class="heatmap">
          <div class="heatmap-grid">
            <!-- 表头：左上角是月份，后面 14 列是日期。
                 月份和日期都是写死的展示文案，不做时间计算 -->
            <div class="heatmap-month">{{ activityMonth }}</div>
            <div v-for="day in activityDays" :key="day" class="heatmap-day">{{ day }}</div>

            <!-- 每个仓库一行：仓库名 + 14 个活动方块。
                 15 个子元素按顺序落格，正好铺满一行 -->
            <template v-for="repo in mockActivity" :key="repo.name">
              <div class="heatmap-repo">{{ repo.name }}</div>
              <div
                v-for="(count, index) in repo.counts"
                :key="index"
                class="heatmap-cell"
                :class="`heat-level--${activityLevel(count)}`"
              ></div>
            </template>
          </div>

          <div class="heatmap-foot">
            <span class="heatmap-note">颜色表示提交或任务更新次数，不参与完成率计算。</span>
            <span class="heatmap-legend">
              <span class="heatmap-legend-text">少</span>
              <span
                v-for="level in legendLevels"
                :key="level"
                class="heatmap-swatch"
                :class="`heat-level--${level}`"
              ></span>
              <span class="heatmap-legend-text">多</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getProjects, type Project } from '@/api/projects'

const router = useRouter()

/* 「添加项目」跳转。写成具名函数而不是内联 @click="router.push(...)"：
   内联的写法每次渲染都会重新生成一个箭头函数，而且模板里只看得到一个表达式，
   读不出这个动作叫什么、要去哪 */
function goAddProject(): void {
  router.push('/add-project')
}

/* 点项目名进该项目详情页。地址里带项目 id，和侧栏「项目详情」
   指向同一套路由（MainLayout 里先写死 1，见那边的 TODO） */
function goDetail(id: number): void {
  router.push(`/projects/${id}`)
}

/* ---------- 项目表格：接 GET /api/projects ---------- */
const projects = ref<Project[]>([])

/* loading / error 同时被副标题和项目表格使用，有意共用同一份状态，
   保证两处显示一致。不要为其中一处单独维护第二套状态 */
const loading = ref(true)
const error = ref('')

/* loading 初值给 true、不给 false：请求在 onMounted 里发，而组件挂载后
   到数据回来之前会先渲染一次。初值给 false 的话，那一次渲染会先闪一下
   「还没有项目」再跳到表格 */
onMounted(async () => {
  try {
    projects.value = await getProjects()
  } catch (err) {
    /* 两条失败路径都落在这里：后端返回 { error } 时 api 层抛 Error（中文原文），
       fetch 本身失败（后端没起）抛 TypeError。统一取 message 当界面文案，
       不做区分——M1 阶段用户看到「Failed to fetch」也够判断了 */
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    /* 放在 finally：成功和失败都要收掉加载态，
       写成两句会有一条路径漏掉，界面上就永远停在「加载中...」 */
    loading.value = false
  }
})

/* 「判断」列的取值。enabled 是 SQLite 的 INTEGER 而不是布尔
   （SQLite 没有布尔类型），只有 1 算启用。
   两档暂时都用灰色圆点——真正的进度判断（按计划 / 采集失败）
   要等审查接口，那时候再给这两档分色 */
type JudgeLevel = 'enabled' | 'disabled'

/* 界面映射中文（CLAUDE.md 铁律 10）。
   键名同时用于 .status--<level> 的类名后缀 */
const judgeText: Record<JudgeLevel, string> = {
  enabled: '启用',
  disabled: '停用',
}

function judgeLevel(enabled: number): JudgeLevel {
  return enabled === 1 ? 'enabled' : 'disabled'
}

/* M1 未接后端：总览页审查记录表格的假数据。
   id 对应后端 reviews 表的主键，这里只用来当 v-for 的 key——
   时间可能重复，不能拿来当标识 */
interface MockReview {
  id: number
  time: string
  project: string
  mode: string
  collect: 'success' | 'failed'
  verdict: string
  action: string
}

const mockReviews: MockReview[] = [
  {
    id: 1,
    time: '09:02',
    project: 'Moonlight API',
    mode: '定时',
    collect: 'failed',
    verdict: '未生成',
    action: '原因',
  },
  {
    id: 2,
    time: '09:00',
    project: 'Atlas 工作台',
    mode: '定时',
    collect: 'success',
    verdict: '按计划推进',
    action: '报告',
  },
  {
    id: 3,
    time: '昨天 09:00',
    project: 'UI 组件库',
    mode: '定时',
    collect: 'success',
    verdict: '按计划推进',
    action: '报告',
  },
]

/* 采集结果用英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   键名同时用于 .collect--<collect> 的类名后缀 */
const collectText: Record<MockReview['collect'], string> = {
  success: '成功',
  failed: '失败',
}

/* M1 未接后端：总览页「需要处理」卡片的假数据。
   level 是严重程度，只用来定圆点的颜色，界面上不显示这个值本身，
   所以不需要像 statusText / collectText 那样再配一张中文映射表 */
interface MockTodo {
  id: number
  level: 'danger' | 'warning'
  title: string
  hint: string
  action: string
}

const mockTodos: MockTodo[] = [
  {
    id: 1,
    level: 'danger',
    title: 'Moonlight API 仓库不可读',
    hint: '今天 09:02 · 审查失败，当前判断沿用上次结果',
    action: '处理',
  },
  {
    id: 2,
    level: 'warning',
    title: '接口冻结还有 7 天',
    hint: '2 项关键任务未完成；计划日期 10月5日',
    action: '查看',
  },
]

/* M1 未接后端：总览页「本周节点」时间线的假数据。
   meta 那一行是「仓库 · 任务/里程碑 · 状态」三段拼起来的，三段在
   后端分别来自项目、任务、里程碑，M1 不接后端就先当一个整串，
   不做拼接，也就不拆成三个字段 */
interface MockMilestone {
  id: number
  title: string
  meta: string
  date: string
}

const mockMilestones: MockMilestone[] = [
  {
    id: 1,
    title: '数据看板图表接入',
    meta: 'Atlas 工作台 · 任务 #25 · 进行中',
    date: '9月30日',
  },
  {
    id: 2,
    title: '功能联调',
    meta: 'Atlas 工作台 · 里程碑 · 1/3 任务完成',
    date: '10月3日',
  },
  {
    id: 3,
    title: '接口冻结',
    meta: 'Moonlight API · 里程碑 · 2 项待验收',
    date: '10月5日',
  },
  {
    id: 4,
    title: '接口冻结4',
    meta: 'Moonlight API · 里程碑 · 2 项待验收',
    date: '10月5日',
  },
]

/* M1 未接后端：总览页「近 14 天活动」热力图的假数据。
   counts 是这 14 天里每一天的「提交或任务更新次数」，只用来定方块深浅，
   不参与完成率计算（CLAUDE.md 铁律 1：Git 活动不等于业务进度），
   卡片底部那行说明也是写这件事 */
interface MockActivity {
  name: string
  counts: number[]
}

const mockActivity: MockActivity[] = [
  { name: 'Atlas 工作台', counts: [0, 1, 3, 0, 5, 7, 2, 1, 3, 0, 2, 6, 4, 3] },
  { name: 'Moonlight API', counts: [2, 0, 1, 3, 0, 0, 4, 2, 1, 0, 3, 1, 2, 0] },
  { name: 'UI 组件库', counts: [1, 2, 0, 4, 3, 0, 1, 5, 2, 0, 1, 3, 0, 2] },
]

/* 表头的月份和 14 个日期，M1 写死，不做时间计算。
   接后端后应改成按「今天往前推 14 天」算，并且时间存 UTC、
   界面再按项目时区展示（CLAUDE.md 铁律 9） */
const activityMonth = '9月'
const activityDays = [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]

/* 活动量分档，四档对应四个底色。只影响观感，不参与任何计算 */
type ActivityLevel = 'none' | 'low' | 'mid' | 'high'

function activityLevel(count: number): ActivityLevel {
  if (count === 0) return 'none'
  if (count <= 2) return 'low'
  if (count <= 5) return 'mid'
  return 'high'
}

/* 图例按从少到多排，和上面的分档一一对应 */
const legendLevels: ActivityLevel[] = ['none', 'low', 'mid', 'high']
</script>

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
    // 滚动不再挂在卡片上，改由 .card-body 承担，
    // 否则标题栏会跟着内容一起滚出卡片
    .project-card {
      flex: 230;
      // min-height: $card-min-height;
    }

    .review-card {
      flex: 200;
      // min-height: $card-min-height;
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
    }

    .milestone-card {
      flex: 260;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，先用占位文字，M1 未接后端。
   内边距不再整体挂在卡片上，而是分别挂在标题栏和内容区
   （见 .card-header / .card-body），标题栏底部的分割线才能顶到卡片左右边缘 */
.block {
  display: flex;
  flex-direction: column;
  /* 卡片自己不滚动：overflow: hidden 兜住圆角和内容，滚动交给
     .card-body，标题栏才能钉在卡片顶部不跟着滚。这个 overflow
     还有第二个作用——让卡片的自动最小高度变成 0（内容为 visible
     时自动最小高度才等于内容高度），卡片才压得下去 */
  overflow: hidden;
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

/* ---------- 卡片标题栏 ---------- */
/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   左右 padding 与 .card-body 一致，标题才和下方内容左对齐 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  height: 44px;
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

/* 标题栏右侧按钮、表格「操作」列的按钮、需要处理卡片的行内按钮：
   只有文字和指针，没有按钮外观。
   不复用 .btn——那是页面级按钮，带高度、边框和圆角 */
.card-action,
.table-action,
.todo-action {
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  color: $color-primary;
  background: transparent;
  border: none;
  cursor: pointer;
}

/* ---------- 卡片内容区 ---------- */
.card-body {
  flex: 1;
  /* min-height: 0 不能省：不加的话自动最小高度等于内容高度，
     内容一多就把卡片顶高，overflow-y: auto 直接失效 */
  min-height: 0;
  // padding: 16px;
  /* 滚动只发生在内容区，标题栏留在原处 */
  overflow-y: auto;
}

/* ---------- 卡片内的表格（项目 / 审查记录，共用外观） ---------- */
/* 不用 table，改用 CSS Grid：表头行和数据行套用同一个列宽变量，
   「上下对齐」只取决于那一处，不会再出现两边各算一次宽度的情况。
   两张表只有列宽和表头对齐方式不同，其余声明合并成组选择器，
   免得各抄一份之后各自漂移 */
$project-table-columns: 2fr 1fr 1.5fr 2fr 1fr;
$review-table-columns: 1fr 1.5fr 1fr 1fr 1.5fr 0.8fr;

/* 两张表都要填满卡片内容区：三行平分的是「内容区高度减去表头」，
   不填满就没有余量可分，flex 也就无从分配。
   卡片高度是固定的（.block 的 overflow: hidden 让它不被内容撑开），
   所以分行结果只取决于卡片分到多高，和行里放什么无关 */
.project-table,
.review-table {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}

/* 表头行：浅灰底、左对齐 + 底部贯穿整卡的分割线。
   左对齐是必须的：表头文字要和下方数据行同一列的左边缘贴齐，
   居中的话文字左右留白随列宽变化，对不上数据那一列 */
.project-table-head,
.review-table-head {
  display: grid;
  align-items: center;
  column-gap: 12px;
  /* 表头固定占 36px，不许被三行挤矮 */
  flex: 0 0 auto;
  height: 36px;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

/* 数据行。两张表只有颜色不同（在下面各自那条规则里），排布完全一致 */
.project-table-row,
.review-table-row {
  display: grid;
  align-items: center;
  column-gap: 12px;
  font-size: 13px;
  border-bottom: 1px solid $color-border;
  /* flex: 1 = 1 1 0%。basis 为 0 意味着余量全由 flex-grow 决定，
     行里文字多少都不改变分行结果。
     刻意不写 min-height: 0：自动最小高度等于内容高度，正好当窄屏的兜底
     ——那时 .card-body 变成 auto 高度、没有余量可分，
     靠它把行托在文字高度上，而不是塌成 0 */
  flex: 1;

  /* 第三行比前两行稍微高一点 */
  &:last-child {
    flex: 1.2;
  }
}

/* 列宽：两张表各自一套，但都只在这一处定义，表头行和数据行同时引用 */
.project-table-head,
.project-table-row {
  grid-template-columns: $project-table-columns;
}

.review-table-head,
.review-table-row {
  grid-template-columns: $review-table-columns;
}

/* 表格左右各内缩 16px，和 .card-header 里的标题左边缘对齐。
   内边距挂在首尾单元格上、不挂表格容器：挂外层会把表头灰底和行分割线
   一起内缩，而这两条要横贯整个卡片。
   表头行也要挂：表头文字左对齐后，首格少了这 16px 就会从卡片边缘起算，
   和下方数据行错开 16px */
.project-table-head,
.project-table-row,
.review-table-head,
.review-table-row {
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 两张表的最后一行都不画底边线：它下面紧挨着卡片下边框
   （.card-body 已无内边距），再画一条会叠成双线 */
.project-table-row:last-child,
.review-table-row:last-child {
  border-bottom: none;
}

/* 项目表：文字主色 */
.project-table-row {
  color: $color-text-primary;
}

/* 审查记录表：文字列整列灰色（只有「采集」和「操作」自带颜色） */
.review-table-row {
  color: $color-text-secondary;
}

/* 项目列第一行：项目名加粗，可点击进详情页。
   它是 button，要先把浏览器默认按钮外观抹掉，再按这行文字本来的
   样子重设——其中 font-size / font-family 必须显式继承：
   button 不继承父级字体，UA 会给一套自己的（13.33px 系统字体）。
   颜色默认跟其他列一样是主色黑，hover 才变蓝，「可点」这件事
   靠手型和变色一起提示，不用下划线——表格里一条下划线的文字
   会显得像页脚链接 */
.project-name {
  padding: 0;
  font-family: inherit;
  font-size: inherit;
  font-weight: 600;
  line-height: 18px;
  /* 按钮文字默认居中，这里要左对齐，才和其他行的文字同一起点 */
  text-align: left;
  color: $color-text-primary;
  background: transparent;
  border: none;
  cursor: pointer;
  /* 只过渡 color：cursor 是瞬间切换的属性，写进 transition 没有意义 */
  transition: color 0.15s;

  &:hover {
    color: $color-primary;
  }
}

/* 项目列第二行：分支，小字灰色。
   原来是「分支 · commit」，改了真实接口后后端还没返回 commit，
   先把 commit 那段从文案里去掉，等有字段了再加回来 */
.project-branch {
  font-size: 11px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 圆点 + 文字标签：项目表的「判断」列（.status）和审查记录表的
   「采集」列（.collect）共用同一套几何，只有颜色后缀不同 */
.status,
.collect {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* 后缀直接来自 mock 数据的枚举值。
   颜色只在这些规则里各写一次：文字继承 color，圆点取 currentColor，
   两者不会出现只改了一边的情况 */
.status--on-track,
.collect--success {
  color: $color-success;
}

.status--collect-failed,
.collect--failed {
  color: $color-danger;
}

/* 「判断」列现在的两档：启用 / 停用。
   都用次色——这两档还只是「这个仓库有没有被监控」，
   不是进度判断，不该像上两条那样分红绿，
   否则一眼看过去会以为绿色=进展顺利 */
.status--enabled,
.status--disabled {
  color: $color-text-secondary;
}

/* 三处圆点几何完全一样，只有颜色来源不同，所以拆成两条规则：
   上一条管形状，下一条管颜色 */
.status-dot,
.collect-dot,
.todo-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

/* currentColor：跟随 .status--* / .collect--* 设的文字色。
   .todo-dot 不在这条里：它旁边是主色的标题，圆点颜色和文字不同色，
   取 currentColor 会跟着标题变黑，只能自己定色 */
.status-dot,
.collect-dot {
  background: currentColor;
}

/* 下一节点列：中间点和日期灰色，节点名沿用行的 $color-text-primary */
.milestone-date {
  color: $color-text-secondary;
}

/* 最后审查列整列灰色。
   网格版里这个类名挂在行内的 div 上，不再是 td，和 .project-table-row
   不是同一个元素，直接平铺写就行（table 版需要嵌一层压优先级） */
.review-time {
  color: $color-text-secondary;
}

/* 项目表后三列的占位破折号（计划完成 / 下一节点 / 最后审查）。
   后端 projects 表还没有这三个字段的数据源，先统一用次色——
   破折号跟真实数据一样黑的话，扫一眼分不出哪列有值 */
.project-placeholder {
  color: $color-text-secondary;
}

/* 表格的三种非数据状态：加载中 / 请求失败 / 还没有项目。
   和 .project-table 互斥，所以没必要撑满高度——它就是个贴着
   内容区左上角的普通块。
   内边距挂在这里而不是 .card-body：后者要兜住表格那条横贯整卡的
   表头底线，不能有内边距（见 .card-body 里注释掉的那行） */
.project-state {
  padding: 16px;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 失败态的文案是接口给的中文原文（「repoPath 已存在」这类），
   不是固定字符串，所以只改颜色不改成别的话术 */
.project-state--error {
  color: $color-danger;
}

/* 计划完成列：百分比 + 60px 进度条 */
.progress {
  display: flex;
  align-items: center;
  gap: 8px;
}

.progress-track {
  flex: 0 0 auto;
  width: 60px;
  height: 6px;
  background: $color-border;
  border-radius: 3px;
  /* 填充条比圆角还窄时不越出轨道 */
  overflow: hidden;
}

.progress-bar {
  /* 轨道不是 flex 容器，这里必须显式 block，
     否则 span 是行内元素，width / height 不生效 */
  display: block;
  height: 100%;
  background: $color-primary;
  border-radius: 3px;
}

.progress-text {
  font-size: 13px;
  color: $color-text-primary;
}

/* ---------- 需要处理卡片 ---------- */
/* 每行的下限是内容区高度的一半：两行正好铺满内容区。
   刻意不用 flex: 1——那是「总量固定、每行分剩下的」，某行文字一多，
   分给它的还是那么多，文字就被压扁。min-height 是下限不是定高，
   内容放不下时行自己长高，不去挤别人；行数超过两行就往下接力，
   总高超出内容区，由 .card-body 的 overflow-y: auto 接管滚动。

   百分比要能解析成像素，前提是 .card-body 高度确定——卡片高度由外层
   两栏的 flex 比例定死，所以成立。窄屏（≤ $breakpoint-lg）那张卡片
   高度改由内容撑开，百分比失去参照退回 0，行就是内容高度，
   正好是窄屏想要的形态，不用额外覆盖 */
.todo-item {
  display: grid;
  /* 第一列吃掉剩余宽度放文字，第二列只装按钮，宽度恰好等于文字宽度 */
  grid-template-columns: 1fr auto;
  /* 标题行 + 提示文字整体在行高里垂直居中：行高约是内容的两倍，
     不居中的话两行内容全挤在顶部，下面空一大块 */
  align-content: center;
  /* 按钮和标题同属第一行，顶对齐后按钮就落在标题那一行上，
     而不是吊在标题和提示文字的正中间 */
  align-items: start;
  row-gap: 4px;
  column-gap: 12px;
  min-height: 50%;
  /* 左右内缩 16px，和 .card-header 里的标题左边缘对齐 */
  padding: 0 16px;
  /* 下面那条分割线要绝对定位到行的上边缘 */
  position: relative;

  /* 行与行之间的分割线。用伪元素画而不是 border-bottom：
     border 会把每行顶高 1px，两行叠起来就比内容区高出 1px，
     min-height: 50% 的两行也不再各占一半。绝对定位不占高度。
     左右各内缩 16px，两端不顶到卡片边缘 */
  & + &::before {
    content: '';
    position: absolute;
    top: 0;
    right: 16px;
    left: 16px;
    height: 1px;
    background: $color-border;
  }
}

/* 标题行：圆点 + 标题 */
.todo-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: $color-text-primary;
}

/* 圆点颜色只看严重程度，和标题颜色无关，所以两处各写一次 */
.todo-dot--danger {
  background: $color-danger;
}

.todo-dot--warning {
  background: $color-warning;
}

/* 提示文字。左缩进 12px = 圆点 6px + .todo-title 的 gap 6px，
   正好和标题文字的左边缘对齐。改圆点尺寸时这里要跟着改 */
.todo-hint {
  margin-left: 12px;
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* ---------- 本周节点卡片（时间线） ---------- */
/* 竖线颜色。设计稿上给的是 $color-primary-light，但那个值 (#ecf3ff)
   在白底上画 2px 线几乎看不出深浅，成了「没有线」。这里取主色 30% 的一档，
   是白底上看得出、又不抢圆点的最小值。想用回原值只改这一行 */
$timeline-line-color: rgba($color-primary, 0.3);
/* 时间线几何。圆点 6px，标题行高 18px，圆点在这一行里垂直居中，
   圆心距条目顶端 9px。竖线的起止、圆点的位置都以这个圆心量，
   所以单独起个名字，改标题行高时三者一起走 */
$timeline-dot-size: 6px;
$timeline-title-line-height: 18px;
$timeline-dot-center: $timeline-title-line-height * 0.5;

/* 内边距挂在这里而不是 .card-body：挂外层会把滚动区域一起缩进，
   竖线滚到两端时到不了卡片边缘 */
.timeline {
  padding: 16px;
}

.timeline-item {
  display: flex;
  gap: 8px;

  /* 条目之间留 16px。用 margin 而不是给 .timeline 加 gap，
     是为了让竖线能确定「穿过这段间距」要伸多少（见下面的 bottom） */
  & + & {
    margin-top: 16px;
  }
}

/* 左侧标记区：只放竖线和圆点，宽度固定。flex 的 align-items 默认
   stretch，所以它的高度等于条目内容高度，竖线才有完整的高度可以量 */
.timeline-marker {
  position: relative;
  flex: 0 0 auto;
  width: 16px;
}

/* 竖线。整条贯穿标记区，并向下多伸 16px 穿过条目间距，正好接到
   下一条的顶端；下一条从自己的顶端接着画。两根首尾相接，
   看上去就是一根从第一个圆点连到最后一个圆点的线 */
.timeline-marker::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: -16px;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  background: $timeline-line-color;
}

/* 第一个圆点上方不画线 */
.timeline-item:first-child .timeline-marker::before {
  top: $timeline-dot-center;
}

/* 最后一个圆点下方不画线：bottom 从下往上量（100% - 9px），
   线的下沿落在距顶端 9px 的圆心处。只有一条时上一条规则同时生效，
   线的上下沿都在 9px 处，高度 0，自动不可见 */
.timeline-item:last-child .timeline-marker::before {
  bottom: calc(100% - #{$timeline-dot-center});
}

/* 圆点是标记区的第一个子元素，竖线是它的 ::before，
   所以圆点画在竖线之上；圆点自带底色，交接处看不出接头 */
.timeline-dot {
  position: absolute;
  /* 圆心在 9px 处，往上退半个圆点 */
  top: $timeline-dot-center - $timeline-dot-size * 0.5;
  left: 50%;
  width: $timeline-dot-size;
  height: $timeline-dot-size;
  transform: translateX(-50%);
  background: $color-timeline-dot;
  border-radius: 50%;
}

.timeline-content {
  flex: 1;
  /* 不能省：右栏本来就窄，这条线内容又长，
     不加的话这一列撑破卡片宽度、把竖线挤扁 */
  min-width: 0;
}

.timeline-title {
  /* 标题和下面第一行说明之间 4px。两段间距不一样，
     所以没用 flex 的 gap（gap 只能给一个值），直接各写各的 */
  margin-bottom: 4px;
  font-size: 13px;
  font-weight: 600;
  line-height: $timeline-title-line-height;
  color: $color-text-primary;
}

/* 两行灰色说明共用一条规则：仓库 · 任务/里程碑 · 状态，以及日期 */
.timeline-meta {
  font-size: 11px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 两行说明是一组，之间只留 2px，比标题那段的 4px 紧，
   读起来「标题 + 一组说明」的两层结构才立得住 */
.timeline-meta + .timeline-meta {
  margin-top: 4px;
}

/* ---------- 近 14 天活动卡片（热力图） ---------- */
/* 15 列：仓库名固定 120px + 14 个日期各 1fr。
   表头行和三条数据行共用这一套，列对齐只取决于这一处 */
$heatmap-columns: 120px repeat(14, 1fr);

/* 四档活动量底色。四档是一组，写在一起才不会改一档漏一档。
   零活动那档 #f2f3f5 和全局的 $color-hover-bg 同值，但语义不同
   （那边是 hover 底色，这边是「这天没动」），所以不借用那个名字：
   以后 $color-hover-bg 调色，热力图不该被牵连改掉 */
$heat-level-none: #f2f3f5;
$heat-level-low: #d9f0e2;
$heat-level-mid: #8ed4a8;
/* 最深一档直接用全局的成功色 */
$heat-level-high: $color-success;

/* 内边距挂在这里而不是 .card-body：热力图不是通栏表格，四周要留白，
   但卡片底部那行说明也该落在这圈留白里 */
.heatmap {
  padding: 12px 16px;
}

.heatmap-grid {
  display: grid;
  grid-template-columns: $heatmap-columns;
  /* 方块之间 4px，行间同样 4px，三行方块才是一组而不是三片 */
  gap: 4px;
}

/* 左上角格：只有月份文字，没有方块 */
.heatmap-month,
.heatmap-day {
  font-size: 12px;
  line-height: 16px;
  color: $color-text-secondary;
}

/* 日期水平居中；月份是仓库名那一列的标签，跟着仓库名左对齐 */
.heatmap-day {
  text-align: center;
}

/* 仓库名。右边留 8px，别和第一个方块贴在一起 */
.heatmap-repo {
  padding-right: 8px;
  font-size: 13px;
  color: $color-text-primary;
}

/* 活动方块。宽度由列宽给（1fr），这里只定高度和圆角 */
.heatmap-cell {
  height: 20px;
  border-radius: 2px;
}

/* 四档底色。方块和图例小色块共用这四个类，颜色只写一遍 */
.heat-level--none {
  background: $heat-level-none;
}

.heat-level--low {
  background: $heat-level-low;
}

.heat-level--mid {
  background: $heat-level-mid;
}

.heat-level--high {
  background: $heat-level-high;
}

/* 底部一行：左边说明、右边图例，两端对齐 */
.heatmap-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 和上方表格之间留 12px */
  margin-top: 12px;
  gap: 16px;
}

.heatmap-note,
.heatmap-legend-text {
  font-size: 12px;
  color: $color-text-secondary;
}

.heatmap-legend {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 图例小色块。底色来自上面的 .heat-level--*，这里只管形状 */
.heatmap-swatch {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border-radius: 2px;
}

/* 整页的免责说明：设计稿里是左侧竖线，不是卡片。
   竖线用 border-left 而不是伪元素，靠上下 padding 让它比文字上下各超出
   6px——竖线长度跟着文字高度走，文字换行变高时它自动变长，
   写死 height 的话换行就会被截断。
   12px 是 padding-left 给的「竖线到文字」的间距 */
.note {
  margin: 0;
  padding: 6px 0 6px 12px;
  font-size: 13px;
  /* 1.6 的行高：整段文字，比表格里那种单行内容需要更松的行距。
     不写单位，跟着 font-size 走 */
  line-height: 1.6;
  color: $color-text-secondary;
  border-left: 2px solid $color-note-line;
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
      /* 撤掉 .block 的 overflow: hidden：卡片高度交给内容，
         不再需要裁切。滚动随之也不会发生在 .card-body 里
         （它没有确定高度，overflow-y: auto 不会生效） */
      overflow: visible;
    }
  }
}
</style>
