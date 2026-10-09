<template>
  <!-- 「任务与里程碑」Tab 的完整内容：
       统计方块 → 里程碑卡片 → 任务卡片 → 底部说明。
       M1 只搭布局，数据写死在 script 里，不接后端 -->
  <div class="tab-content">
    <!-- ---------- 一、四个统计方块 ---------- -->
    <!-- 一张卡片内部四等分，相邻两份之间一条竖线。
         不是四个方块各一张卡：这四个数是一组，拆成四张卡会把它们拉散 -->
    <div class="stats">
      <div v-for="stat in stats" :key="stat.label" class="stat">
        <div class="stat-label">{{ stat.label }}</div>
        <div class="stat-value" :class="{ 'stat-value--text': stat.compact }">
          {{ stat.value }}
        </div>
        <div class="stat-note">{{ stat.note }}</div>
      </div>
    </div>

    <!-- ---------- 二、里程碑卡片 ---------- -->
    <section class="card">
      <header class="card-header">
        <h2 class="card-title">里程碑</h2>
        <!-- M1 未接后端，暂不绑定点击事件 -->
        <button type="button" class="card-action">编辑</button>
      </header>

      <!-- 表头和数据行分成两个兄弟节点：表头固定，只有 .table-scroll 滚。
           列宽由 .milestone-table 上的 --cols 提供，表头和行都读它，
           所以五列一定对得齐 -->
      <div class="card-body milestone-table">
        <div class="table-header">
          <div>里程碑</div>
          <div>验收标准</div>
          <div>目标日期</div>
          <div>任务完成</div>
          <div>状态</div>
        </div>

        <div class="table-scroll">
          <div v-for="milestone in milestones" :key="milestone.id" class="table-row">
            <div class="cell-name">{{ milestone.name }}</div>
            <div>{{ milestone.acceptance }}</div>
            <div>{{ milestone.target }}</div>
            <div>{{ milestone.progress }}</div>
            <div>
              <!-- 圆点和文字同色：文字继承 .status--* 的 color，
                   圆点取 currentColor，不会出现只改了一边的情况 -->
              <span class="status" :class="`status--${milestone.status}`">
                <span class="status-dot"></span>
                {{ statusText[milestone.status] }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ---------- 三、任务卡片 ---------- -->
    <section class="card">
      <header class="card-header">
        <h2 class="card-title">任务</h2>
        <!-- M1 未接后端，暂不绑定点击事件 -->
        <button type="button" class="card-action">权重设置</button>
      </header>

      <!-- 同上：--cols 在 .task-table 上定义，表头和行共用，六列对得齐 -->
      <div class="card-body task-table">
        <div class="table-header">
          <div>任务</div>
          <div>里程碑</div>
          <div>负责人</div>
          <div>截止</div>
          <div>状态</div>
          <div>验收</div>
        </div>

        <div class="table-scroll">
          <div v-for="task in tasks" :key="task.id" class="table-row">
            <div class="cell-name">{{ task.name }}</div>
            <div>{{ task.milestone }}</div>
            <div>{{ task.owner }}</div>
            <div>{{ task.due }}</div>
            <div>
              <span class="status" :class="`status--${task.status}`">
                <span class="status-dot"></span>
                {{ statusText[task.status] }}
              </span>
            </div>
            <div>{{ task.acceptance }}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- ---------- 四、底部说明 ---------- -->
    <!-- 整页的免责说明，和 OverviewView 的 .note 同一套外观。
         内容对应 CLAUDE.md 铁律 3（完成只能由用户确认，AI 只能建议）。
         固定高度、不参与伸缩：它是注释不是内容，不能被两张卡片挤掉 -->
    <p class="note">
      任务完成状态由用户确认，AI 可以建议更新任务，但不会自动改变进度。
    </p>
  </div>
</template>

<script setup lang="ts">
/* 状态值用英文枚举、界面映射中文（CLAUDE.md 铁律 10）。
   键和 CSS 后缀 .status-- 用的是同一批字符串，不另起一套命名。

   里程碑和任务共用这一份：两处的三档语义完全相同，
   只是发生在不同的对象上。接了后端之后 status 会分别来自
   milestones / tasks 表，那时这个类型该挪到 shared/ 去 */
type Status = 'done' | 'in_progress' | 'not_started'

const statusText: Record<Status, string> = {
  done: '已完成',
  in_progress: '进行中',
  not_started: '未开始',
}

interface PlanStat {
  label: string
  value: string
  /* 数值下面那行小字：交代这个数的口径或来历。
     是给人解释用的，不是数值的重复 */
  note: string
  /* 里程碑名是文字不是数字，字号要小一档。
     用一个标志位而不是去比 label 文案——文案是会被改的展示层内容，
     拿它当判断条件，改一个字就静默失效（同 PlanView 里 Tab 名的处理） */
  compact?: boolean
}

/* M1 假数据，不接后端。

   注意 68% 不能由下面两个数推出来：11 / (11 + 3) 是 78.6%。
   完成率只按任务权重算（CLAUDE.md 铁律 4），只统计「已完成任务的权重之和
   ÷ 有效任务的权重之和」，取消的任务不进分母，也不看任务条数。
   所以这四个方块之间本来就不该存在算术关系 */
const stats: PlanStat[] = [
  { label: '计划完成率', value: '68%', note: '按任务权重计算' },
  /* 「用户已验收」这个口径来自铁律 3：完成只能由用户确认，
     系统不能自己把任务标成完成。下面任务表的「验收」列
     （已确认 / 待确认）是同一件事在单条任务上的样子 */
  { label: '已完成', value: '11', note: '用户已验收' },
  { label: '进行中', value: '3', note: '其中1项本周到期' },
  // 值要和下面「进行中」的那个里程碑对得上
  { label: '下一里程碑', value: '10月3日', note: '功能联调', compact: true },
]

interface Milestone {
  id: number
  name: string
  /* 验收标准：什么算做完。里程碑是否完成由用户确认，不由系统推断 */
  acceptance: string
  /* 目标日期。M1 假数据直接写 'YYYY-MM-DD' 字符串；
     接了后端之后这里存的是 UTC（铁律 9），展示时按项目时区换算 */
  target: string
  /* 「已完成任务数 / 任务总数」，已算好的展示文案，不是两个数 */
  progress: string
  status: Status
}

/* 「功能联调」同时是上面「下一里程碑」的值和下面两条任务的归属，
   三处对得上；改的时候一起改 */
const milestones: Milestone[] = [
  {
    id: 1,
    name: '功能联调',
    acceptance: '全部任务完成并验收',
    target: '2026-10-03',
    progress: '4 / 4',
    status: 'done',
  },
  {
    id: 2,
    name: '接口冻结',
    acceptance: '接口文档评审通过',
    target: '2026-10-05',
    progress: '2 / 5',
    status: 'in_progress',
  },
  {
    id: 3,
    name: '接口冻结3',
    acceptance: '接口文档评审通过',
    target: '2026-10-05',
    progress: '2 / 5',
    status: 'in_progress',
  },
  {
    id: 4,
    name: '接口冻结4',
    acceptance: '接口文档评审通过',
    target: '2026-10-05',
    progress: '2 / 5',
    status: 'in_progress',
  },
]

interface Task {
  id: number
  /* 编号直接拼在名字里，是假数据的写法。
     真实接口上任务 id 是独立字段，展示时再拼 */
  name: string
  /* 所属里程碑名。接了后端之后这里是 milestone_id，
     和 milestones 表关联（删里程碑时置 NULL，见 CLAUDE.md 第五节） */
  milestone: string
  owner: string
  /* 截止日期，同上：真数据存 UTC，展示按时区换算 */
  due: string
  status: Status
  /* 验收文案。三种值的背后其实是两件事：
     任务是否已完成、完成是否被用户确认（铁律 3：完成只能用户确认，
     系统不能自动标记）。任务没完成时无从验收，显示破折号 */
  acceptance: string
}

const tasks: Task[] = [
  {
    id: 24,
    name: '#24 用户登录功能优化',
    milestone: '功能联调',
    owner: '林远',
    due: '2026-10-03',
    status: 'done',
    acceptance: '已确认',
  },
  {
    id: 25,
    name: '#25 数据看板图表接入',
    milestone: '功能联调',
    owner: '林远',
    due: '2026-09-30',
    status: 'in_progress',
    acceptance: '待确认',
  },
  {
    id: 26,
    name: '#26 接口文档评审',
    milestone: '接口冻结',
    owner: '林远',
    due: '2026-10-05',
    status: 'not_started',
    /* 破折号表示「还没有可验收的东西」，和 OverviewView 里
       缺数据源的列用同一个占位符 */
    acceptance: '—',
  },
]
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 四块内容纵向排列，各占多高由下面各自的 flex / height 决定。
   不写 padding：外层 .content（MainLayout）已经有 $content-padding 的
   24px 内边距，这里再加一次会变成 48px，与设计稿不符 */
.tab-content {
  display: flex;
  flex-direction: column;
  /* 四块之间 16px。比页面级的 24px 紧一档：
     这几块是同一件事的几个切面，挨近一点更像一组 */
  gap: 16px;
  /* 高度锁在 .tab-panel 给的那一格上，不随内容变高。
     .tab-panel 的高度来自 .plan 的 100%（再往上是 .content），
     是个确定高度，所以这个百分比有参照。

     这一条是下面两个百分比高度成立的前提：百分比要有一个「按谁的百分之几」
     才谈得上计算，这个 100% 就是那个参照物。容器高度不定（比如窄屏下
     .content 退回 auto）时，子项的百分比高度一律失效、退回内容高度 */
  height: 100%;
  /* 不能省：不加的话自动最小高度等于内容高度，内容一多就把外层顶高，
     固定高度当场失效 */
  min-height: 0;
  /* 刻意不写 overflow：这一层不滚。
     滚动条只出现在两张卡片的表格区里，否则会变成
     「外层先滚一段、再在卡片里滚一段」的两重滚动 */
}

/* ---------- 一、统计方块 ---------- */
/* 一张卡片，内部四等分。边框和圆角在外层，内部分割靠 .stat 之间的竖线 */
.stats {
  display: flex;
  /* 高度是定值、不参与伸缩。shrink 写 0 而不是默认的 1：
     空间紧张时这一块不许被压扁，要被压的是下面两张卡的表格区 */
  flex: 0 0 auto;
  /* 高度按容器高度的百分比算（.tab-content 有确定的 100%）。
     上下限的作用是「两头兜底」：窗口矮时不低于 80px，高时不超过 110px，
     中间那段区间里就按 13.5% 走。
     注意下限 80px < 内容实际需要的约 102px（标签 12px + 数值 22px +
     说明 11px + 上下各 16px 内边距）。窗口矮到这个下限时说明那行会被裁掉，
     这是「高度必须有界」换来的一致性，见交付说明 */
  height: 13.5%;
  min-height: 80px;
  max-height: 110px;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.stat {
  /* basis 为 0：四份平分整宽，和各自内容多长无关。
     不写 0% 的话（即 flex: 1）basis 是 auto，会先按内容宽度分配余量，
     「功能联调」那份会被撑得比另外三份宽 */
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

  /* 「下一里程碑」的值。只改字号，字重和颜色保持和数字一致 */
  &--text {
    font-size: 16px;
  }
}

/* 说明。字号比标签再小一档，让它明显是附注而不是第二个数值。
   这行允许折行：四份等高由 align-items 的默认 stretch 保证，
   某一份的说明长到两行，其余的数值仍然和它对齐（各段顺序一样，
   都从顶部开始排） */
.stat-note {
  margin-top: 4px;
  font-size: 11px;
  color: $color-text-secondary;
}

/* ---------- 二、三、卡片 ---------- */
/* 两张卡片外观完全一样，规则只写一份 */
.card {
  display: flex;
  flex-direction: column;
  /* 高度按容器高度的百分比算，两张卡取同一个值、所以一样高。
     这里不能留 flex: 1：flex: 1 的意思是 flex-basis: 0%，而 flex 主轴尺寸
     优先取 basis、不看 height——留着它，下面这行 height 会被无声忽略，
     卡片又变回「等分剩余」。所以这里不写 flex，让 flex-basis 保持默认的
     auto，height 才有话语权。
     下限 160px／上限 260px 同样是两头兜底；
     这里写了显式的 min-height，就不再触发「自动最小尺寸 = 内容高」那条规则，
     卡片可以被压到比内容矮，于是滚动条落在下面的 .table-scroll 上（要的就是这个）。
     overflow: hidden 兜住圆角，并让标题栏底部的分割线能顶到卡片左右边缘 */
  height: 30%;
  min-height: 160px;
  max-height: 260px;
  overflow: hidden;
  font-size: 13px;
  color: $color-text-secondary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box）。
   flex: 0 0 auto 就是 flex-shrink: 0：卡片被压矮时标题栏不许跟着缩，
   缩下去的只能是下面的表格区——标题和「编辑」按钮被压扁会很难看 */
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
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

/* 标题栏右侧的「编辑」/「权重设置」：只有文字和指针，没有按钮外观。
   不复用 .btn——那是页面级按钮，带高度、边框和圆角 */
.card-action {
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

/* ---------- 卡片内容区：固定表头 + 可滚数据 ---------- */
/* 表头和数据行拆成两个兄弟节点，而不是「表头当第一个子元素跟大家一起滚」。
   这样表头天生就在滚动容器外面，不需要 position: sticky 去和层叠上下文
   打配合，也不会出现「滚动时表头底下的行透出来」那种半透明问题 */
.card-body {
  display: flex;
  flex-direction: column;
  /* 吃掉卡片里标题栏之外的高度。
     这一条不能省：不写 flex 的话 basis 是 auto，本层高度就等于自身内容高，
     里面 .table-scroll 的 flex: 1 没有确定高度可分，会塌成 0 高，
     行全被 overflow: hidden 吃掉 */
  flex: 1;
  /* 同 .card：不加的话自动最小高度等于内容高度，滚动区撑不出来 */
  min-height: 0;
  /* 兜住下面 .table-scroll 可能溢出的边缘（圆角由最外层 .card 负责） */
  overflow: hidden;
}

/* 列宽用 CSS 自定义属性挂在表根（.card-body）上，表头和数据行都读同一个
   --cols。自定义属性会被继承，所以 .table-scroll 里的行也读得到——
   「表头和数据行共用一套列宽」这件事因此只有这一个来源。
   换成 SCSS 变量也行，用自定义属性是为了将来列宽能由 JS 按配置改 */
.milestone-table {
  --cols: 1.2fr 2fr 1fr 1fr 0.9fr;
}

.task-table {
  --cols: 2fr 1.2fr 0.8fr 1fr 0.9fr 0.9fr;
}

/* 表头和数据行的排布规则完全一致，只有列宽来源不同，所以共用这一组 */
.table-header,
.table-row {
  display: grid;
  grid-template-columns: var(--cols);
  align-items: center;
  column-gap: 12px;

  /* 每个单元格单行 + 省略号。行高写死 64px，一旦某个格子折行，
     内容就会溢出到下一行去。验收标准那列将来可能很长 */
  > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 表格左右各内缩 16px，和标题栏里的标题左边缘对齐。
     内边距挂在首尾单元格上、不挂 .table-scroll：挂外层会把表头灰底和
     行分割线一起内缩，而这两条要横贯整个卡片 */
  > :first-child {
    padding-left: 16px;
  }

  > :last-child {
    padding-right: 16px;
  }
}

/* 表头行：浅灰底、底部贯穿整卡的分割线。
   flex-shrink: 0 就是这里「不滚动」的全部机制——它在滚动容器之外，
   数据行在下面那个 .table-scroll 里滑过它，所以灰底必须是不透明的，
   否则行会从字缝里透出来 */
.table-header {
  flex: 0 0 auto;
  height: 27px;
  font-size: 12px;
  font-weight: 600;
  color: $color-text-secondary;
  background: $color-bg-th;
  border-bottom: 1px solid $color-border;
}

/* 数据区：吃掉 .card-body 里表头之外的高度，行放不下时自己滚。
   卡片高度是算出来的定值（.card 不随内容撑高），所以这里分到的是
   确定高度，overflow-y: auto 才有东西可滚。

   用普通块容器而不是 flex 列，是为了让行高 64px 是硬的：
   flex 项默认 flex-shrink: 1，空间不够时会被压矮到文字高度，
   那两行就变形了——要的是「行不变形，改由这一层出现滚动条」 */
.table-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

/* 数据行：中间几列（验收标准、目标日期、任务完成 / 里程碑、负责人、
   截止、验收）共用行上的次色，只有「名称」列（.cell-name）
   和「状态」列自带颜色 */
.table-row {
  height: 35px;
  font-size: 13px;
  color: $color-text-secondary;
  border-bottom: 1px solid $color-border;

  /* 最后一行不画底边线：它下面紧挨着卡片下边框，再画一条会叠成双线 */
  &:last-child {
    border-bottom: none;
  }
}

/* 里程碑名 / 任务名：主色加粗 */
.cell-name {
  font-weight: 600;
  color: $color-text-primary;
}

/* 圆点 + 文字标签，几何和 OverviewView 的 .status 一致 */
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.status-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  /* 跟随 .status--* 设的文字色 */
  background: currentColor;
}

.status--done {
  color: $color-success;
}

.status--in_progress {
  color: $color-primary;
}

/* 未开始用次色，不用主色：它和另外两档不是「好 / 坏」的关系，
   只是还没轮到 */
.status--not_started {
  color: $color-text-secondary;
}

/* ---------- 四、底部说明 ---------- */
/* 整页的免责说明，和 OverviewView 的 .note 同一套外观：左侧 2px 竖线。
   竖线用 border-left 而不是伪元素，靠上下 padding 让它比文字上下各超出
   6px——竖线长度跟着文字高度走，文字换行变高时它自动变长，
   写死 height 的话换行就会被截断。
   12px 是 padding-left 给的「竖线到文字」的间距。

   与 OverviewView 唯一的不同是多了 flex: 0 0 auto：那边 .note 是普通
   文档流里的块，这里是 .tab-content 这个定高 flex 列的第四个子项，
   不写 shrink: 0 的话空间紧张时会被压扁（这一行是注释，不该被挤没） */
.note {
  flex: 0 0 auto;
  margin: 0;
  padding: 6px 0 6px 12px;
  font-size: 13px;
  /* 1.6 的行高：整段文字，比表格里那种单行内容需要更松的行距 */
  line-height: 1.6;
  color: $color-text-secondary;
  border-left: 2px solid $color-note-line;
}

/* ---------- 窄屏 ---------- */
/* 上面这套「百分比高度 + 卡片内滚动」只在 ≥1201px 成立。
   MainLayout 在 max-width: 1200px 时把 .content 改成 height: auto，
   于是 .plan 的 100%、.tab-content 的 100% 一路失去参照、退回内容高度，
   三块的百分比高度也跟着失效——正是 CLAUDE.md 第六点五节
   给窄屏定的「两栏堆叠、整页滚动」。

   但 min-height / max-height 是绝对值，不依赖参照物，不会跟着失效：
   高度退回 auto 之后 max-height 照样生效，会把三块硬夹在上下限之间，
   卡片里的行被直接切掉。所以这一档要专门把它们解除掉 */
@media (max-width: $breakpoint-lg) {
  .stats,
  .card {
    /* height: auto 在这里其实是多余的一层保险（百分比本来就已失效），
       写出来是为了让「这一档回到内容高度」这件事在代码里看得见 */
    height: auto;
    min-height: 0;
    max-height: none;
  }
}

@media (max-width: $breakpoint-mobile) {
  /* 四等分在窄屏放不下：375px 减掉页面内边距和边框，每份只有约 74px，
     「功能联调」这三个字连同左右 16px 内边距都装不进去。
     改成一行一列（CLAUDE.md 第六点五节），卡片结构不变。
     竖排后四份加起来约 400px，比上面那一档的最小高度大得多，
     高度完全由内容决定（那一档已经把高度和上限都解除了） */
  .stats {
    flex-direction: column;
  }

  .stat + .stat {
    /* 竖排之后相邻两份是上下关系，分割线跟着从竖线改成横线。
       只换边框方向，不去动 .stats 的边框和圆角 */
    border-left: none;
    border-top: 1px solid $color-border;
  }

  /* 触控目标 ≥ 44px（CLAUDE.md 第六点五节）。默认那条约 18px 高，
     是给鼠标的尺寸 */
  .card-action {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }

  /* 两张表的「几列网格转卡片布局」是另一件事，M1 没做：
     ≤768px 这两张表会挤 */
}
</style>
