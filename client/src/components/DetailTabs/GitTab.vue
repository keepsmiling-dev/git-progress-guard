<template>
  <!-- 项目详情页的「Git 状态」Tab：2×2 卡片。
       后端目前只采到当前分支、HEAD 和未提交文件数（server/src/git/collector.ts），
       分支列表、提交趋势、未推送 / 未拉取数量、提交活动都还没有接口。
       所以这里先按设计图把排版定下来，数据全是 Mock：字段形状照将来
       接口该有的样子取名，接口就绪时只换 script 里那几组常量的来源，
       模板和样式不用动。 -->
  <div class="git-tab">
    <!-- ---------- 分支概览 ---------- -->
    <!-- 只列分支和最近提交时间：与远程同步状态、下拉箭头设计稿里有，
         但这次明确不做，等有真实数据再说 -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">分支概览</h2>
      </header>

      <div class="card-body">
        <div v-for="branch in branches" :key="branch.name" class="branch-row">
          <span class="branch-dot" :class="{ 'branch-dot--current': branch.current }"></span>
          <span class="branch-name" :class="{ 'branch-name--current': branch.current }">
            {{ branch.name }}
          </span>
          <span v-if="branch.current" class="branch-tag">当前分支</span>
          <span class="branch-latest">最新提交：{{ branch.latest }}</span>
        </div>
      </div>
    </section>

    <!-- ---------- 提交趋势 ---------- -->
    <!-- 不引 ECharts（只为一张占位图加一个运行时依赖不划算）。
         真实数据接进来之前放一个虚线框，把「这里还没有图」说清楚，
         比画一条假折线好——后者会被当成真实趋势。 -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">提交趋势</h2>

        <div class="range-picker">
          <!-- 原生 select：一个三选项的小下拉，用不到 Vant 的弹层。
               选中值现在只留在组件里，等图表接数据时拿它去查对应窗口 -->
          <select v-model="trendRange" class="range-select" aria-label="提交趋势统计范围">
            <option value="7">近7天</option>
            <option value="30">近30天</option>
            <option value="90">近90天</option>
          </select>
          <van-icon name="arrow-down" class="range-caret" aria-hidden="true" />
        </div>
      </header>

      <div class="card-body">
        <div class="chart-placeholder">折线图区域（待接入真实数据）</div>
      </div>
    </section>

    <!-- ---------- 仓库状态 ---------- -->
    <!-- 「未推送 / 未拉取」本地只读采集拿不到：要查远端引用，
         而采集脚本不联远程（铁律 5：仓库只读）。等 M2.5 接远程仓库后再补 -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">仓库状态</h2>
      </header>

      <div class="card-body">
        <div v-for="item in repoStats" :key="item.label" class="repo-row">
          <span class="repo-icon">
            <van-icon :name="item.icon" aria-hidden="true" />
          </span>
          <span class="repo-label">{{ item.label }}</span>
          <span class="repo-value">{{ item.value }}</span>
        </div>
      </div>
    </section>

    <!-- ---------- 近期活动 ---------- -->
    <section class="block">
      <header class="card-header">
        <h2 class="card-title">近期活动</h2>
        <button type="button" class="card-action">查看更多 →</button>
      </header>

      <div class="card-body">
        <!-- 时间线：圆点绝对定位在左边，竖线画在每条记录的 ::before 上，
             最后一条不画，免得线条拖出列表之外 -->
        <div class="timeline">
          <div v-for="item in activities" :key="item.message" class="timeline-item">
            <span class="timeline-dot"></span>

            <div class="activity-body">
              <span class="activity-time">{{ item.time }}</span>
              <div class="activity-text">
                <span class="activity-message">{{ item.message }}</span>
                <span class="activity-author">由 {{ item.author }} 提交</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
/* 模板里写 <van-icon>，Vue 会把短横线形式解析到这个 PascalCase 导入 */
import { Icon as VanIcon } from 'vant'

/* ---------- Mock 数据 ---------- */

interface BranchRow {
  name: string
  current: boolean
  /* 已格式化的相对时间。真实接口给的是 UTC 时刻，展示时要按项目时区
     算差值（铁律 9），这里先直接写文案 */
  latest: string
}

const branches: BranchRow[] = [
  { name: 'main', current: true, latest: '2小时前' },
  { name: 'develop', current: false, latest: '1天前' },
  { name: 'feature/ai-review', current: false, latest: '3天前' },
  { name: 'feature/bugfix', current: false, latest: '3天前' },
]

/* 下拉的范围值。图表还没接，先只保存选择状态：
   等真实数据到了，用它去决定查哪一段窗口 */
const trendRange = ref('7')

interface RepoStat {
  /* Vant 图标名。三种状态分别用文档 / 上行箭头 / 下行箭头 */
  icon: string
  label: string
  value: string
}

const repoStats: RepoStat[] = [
  { icon: 'records-o', label: '未提交的更改', value: '2 个文件' },
  { icon: 'arrow-up', label: '未推送的提交', value: '3 次提交' },
  { icon: 'arrow-down', label: '未拉取的远程更新', value: '0 个' },
]

interface ActivityRow {
  time: string
  message: string
  author: string
}

/* 按时间倒序：最近的在最上面。凑够 10 条，超出卡片高度的部分
   在卡内滚动（.card-body 已经是滚动容器，见样式） */
const activities: ActivityRow[] = [
  { time: '2 小时前', message: 'feat: 优化数据加载逻辑', author: 'Alex' },
  { time: '1 天前', message: 'fix: 修复列表渲染问题', author: 'Alex' },
  { time: '3 天前', message: 'chore: 更新依赖版本', author: 'Alex' },
  { time: '4 天前', message: 'test: 补充审查规则单元测试', author: '小林' },
  { time: '5 天前', message: 'feat: 接入审查报告接口', author: 'Alex' },
  { time: '6 天前', message: 'docs: 更新接口清单', author: '小林' },
  { time: '8 天前', message: 'fix: 修正完成率计算口径', author: 'Alex' },
  { time: '10 天前', message: 'feat: 添加审查历史列表', author: '小林' },
  { time: '12 天前', message: 'style: 统一移动端断点变量', author: 'Alex' },
  { time: '14 天前', message: 'chore: 初始化 Git 采集模块', author: 'Alex' },
]
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 2×2。第一行高度由内容决定（分支 4 行 / 图表 200px），
   第二行吃掉剩余高度——四张卡的下沿和栅格对齐，不留一条空白。
   和 PlanTab 一样，Tab 内容占满 Tab 栏之外的全部高度 */
.git-tab {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 16px;
  flex: 1;
  min-height: 0;
}

/* ---------- 卡片外壳 ---------- */
/* 和 PlanTab / OverviewTab 的 .block 同一套外观，只保留这一页用到的部分。
   标题栏下沿一条横线，把标题和内容分开 */
.block {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: 0 0 auto;
  min-height: 48px;
  padding: 0 20px;
  border-bottom: 1px solid $color-border;
}

/* 标题：左边一条 3×10 的蓝竖线，紧跟文字。
   竖线用 ::before 画，不需要额外 DOM */
.card-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: $color-text-primary;

  &::before {
    content: '';
    flex: 0 0 auto;
    width: 3px;
    height: 10px;
    background: $color-primary;
    border-radius: 1px;
  }
}

.card-body {
  flex: 1;
  min-height: 0;
  padding: 0 20px 16px;
  font-size: 13px;
  color: $color-text-secondary;
  overflow-y: auto;
}

/* ---------- 卡片 1：分支概览 ---------- */
/* 行高固定 44px，每行底部一条浅灰线。最后一行不画：
   线是行与行之间的分隔，画在收尾处会像还有内容没显示。
   右边那列时间用 margin-left: auto 推到底，名字再长也只截断名字 */
.branch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;

  &:not(:last-child) {
    border-bottom: 1px solid $color-border;
  }
}

.branch-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: $color-text-disabled;

  /* 当前分支用主色；其余分支只做「存在」的标记 */
  &--current {
    background: $color-primary;
  }
}

.branch-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: $color-text-primary;

  &--current {
    font-weight: 600;
  }
}

.branch-tag {
  flex: 0 0 auto;
  padding: 1px 8px;
  font-size: 12px;
  line-height: 18px;
  color: $color-primary;
  background: $color-primary-light;
  border-radius: 4px;
}

.branch-latest {
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 12px;
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 卡片 2：提交趋势 ---------- */
/* 下拉：外观画在外层 select 上，箭头单独用 van-icon 定位。
   appearance: none 去掉各浏览器原生箭头，换成一个和页面一致的 */
.range-picker {
  position: relative;
  flex: 0 0 auto;

  .range-select {
    height: 28px;
    padding: 0 26px 0 10px;
    font-size: 12px;
    font-family: inherit;
    color: $color-text-regular;
    background: $color-bg-page;
    border: 1px solid $color-border;
    border-radius: 4px;
    appearance: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid $color-primary;
      outline-offset: 1px;
    }
  }

  .range-caret {
    position: absolute;
    top: 50%;
    right: 9px;
    font-size: 10px;
    color: $color-text-secondary;
    transform: translateY(-50%);
    /* 箭头只是装饰，点击要落到底下的 select 上 */
    pointer-events: none;
  }
}

/* 图表占位。高度对齐设计稿里折线图区的高度（约 200px） */
.chart-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  font-size: 12px;
  color: $color-text-secondary;
  border: 1px dashed $color-border;
  border-radius: 4px;
}

/* ---------- 卡片 3：仓库状态 ---------- */
/* 行与行之间一条横线，线只铺内容宽度（左右靠 card-body 的内边距缩进） */
.repo-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 8px 0;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.repo-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  color: $color-text-regular;
  background: $color-hover-bg;
  border-radius: 6px;

  /* Vant 用 font 简写把 .van-icon 定死在 14px，这里显式再写一次
     （同 Step3Review），尺寸跟着图标底框走 */
  .van-icon {
    font-size: 14px;
  }
}

.repo-label {
  min-width: 0;
  color: $color-text-primary;
}

.repo-value {
  flex: 0 0 auto;
  margin-left: auto;
  padding-left: 12px;
  font-weight: 600;
  color: $color-text-primary;
}

/* ---------- 卡片 4：近期活动 ---------- */
.card-action {
  flex: 0 0 auto;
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

.timeline {
  padding-top: 8px;
}

.timeline-item {
  position: relative;
  padding-left: 18px;

  & + & {
    margin-top: 20px;
  }

  /* 竖线：从圆点下沿连到下一个圆点上方。最后一条不画，
     否则线条会拖出列表之外，看上去像还有内容 */
  &:not(:last-child)::before {
    content: '';
    position: absolute;
    top: 12px;
    bottom: -16px;
    /* 圆点 8px 宽、左贴 0，中心在 4px，1px 的线取 3.5px 才对齐 */
    left: 3.5px;
    width: 1px;
    background: $color-border;
  }
}

.timeline-dot {
  position: absolute;
  top: 4px;
  left: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: $color-primary;
}

/* 时间占固定宽度的一列，提交说明和作者挤在右边一列：
   两行的左边缘因此对齐，不随文案长短漂移 */
.activity-body {
  display: flex;
  gap: 12px;
  min-width: 0;
}

.activity-time {
  flex: 0 0 56px;
  font-size: 12px;
  color: $color-text-secondary;
}

.activity-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.activity-message {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
  /* 提交说明可能很长，允许在任意位置换行，不顶破卡片 */
  overflow-wrap: anywhere;
}

.activity-author {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 窄屏 ---------- */
/* ≤ $breakpoint-lg 放弃 2×2，改成一列整页滚动（同 PlanTab 的断点）。
   768 到 1200 之间侧栏还在，两列各只剩 300px 上下，
   分支名和时间会挤成一团，不如提前堆叠 */
@media (max-width: $breakpoint-lg) {
  .git-tab {
    flex: none;
    grid-template-columns: 1fr;
    /* 堆叠后高度交给内容，别再让最后一行吃掉剩余高度 */
    grid-template-rows: none;
  }
}
</style>
