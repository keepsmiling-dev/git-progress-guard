<template>
  <!-- 设置页。M1 只搭布局：所有值都是 script 里的假数据常量，
       控件不绑事件、不调接口，Tab 也还没接锚点滚动。
       字段的通用结构（label + 小字说明 + 控件）见 style 里的 .field -->

  <div class="settings">
    <!-- ---------- 标题区 ---------- -->
    <header class="page-header">
      <!-- 第一行：左标题、右按钮，两端对齐（同 OverviewView / PlanView / GitView） -->
      <div class="page-header-row">
        <h1 class="page-title">设置</h1>

        <div class="page-header-actions">
          <!-- 「保存更改」是整页唯一的提交入口。M1 没有可保存的东西，
               先不绑事件也不做「有改动才可点」的置灰 -->
          <button type="button" class="btn btn--primary">保存更改</button>
        </div>
      </div>

      <!-- 第二行：副标题。当前项目写死，和 GitView / 项目计划页一样是
           M1 单项目的占位，等这一页真的按路由取项目时换成接口返回值 -->
      <p class="page-subtitle">项目级审查计划与数据范围。当前项目：{{ projectName }}。</p>
    </header>

    <!-- ---------- Tab 栏 ---------- -->
    <!-- 下划线是 .tab--active 的 ::after，不是这个容器的 border-bottom：
           容器上那条 1px 灰线是三个 Tab 共用的分割线，贯穿整宽，
           蓝色的激活下划线压在它上面（见 style 里的 bottom: -1px）。
           和项目计划页的 .tabs 是同一套外观 -->
    <div class="tabs">
      <!-- M1 点击暂不滚动，所以这里没有 @click：三个 Tab 指向的是同一页内的三段，
           而这一页现在只有「审查计划」那一屏的内容，绑上去也滚不到别的地方。
           激活态跟着常量走，不引入 ref——没有能改变它的交互，存成响应式是假的 -->
      <button
        v-for="tab in tabs"
        :key="tab.name"
        type="button"
        class="tab"
        :class="{ 'tab--active': activeTab === tab.name }"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- ---------- 两栏区 ---------- -->
    <!-- 左右 7 : 4.5，两栏各自是纵向排列的卡片列，列间距 16px（同详情页）。
         卡片的类名（xxx-card）现在还没有各自的样式规则，留着是给
         「以后某一张要单独调」用的；卡片的几何全由 .block 一处定 -->
    <div class="two-columns">
      <!-- ========== 左栏 ========== -->
      <div class="left-column">
        <!-- ---------- 定时审查 ---------- -->
        <section class="block scheduled-review-card">
          <header class="card-header">
            <h2 class="card-title">定时审查</h2>
          </header>

          <div class="card-body">
            <!-- 频率和执行时间并排：两者是同一次定时设置的两个参数
                 （什么节奏、几点跑），并排读起来是一句话。
                 左右各占一半，不按内容宽窄分——两个控件的宽度不齐
                 会让下一行的「项目时区」看起来是另一种字段 -->
            <div class="field-row">
              <div class="field">
                <label class="field-label" for="settings-frequency">频率</label>
                <select id="settings-frequency" class="field-control">
                  <option
                    v-for="option in frequencyOptions"
                    :key="option"
                    :selected="option === frequency"
                  >
                    {{ option }}
                  </option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="settings-run-time">执行时间</label>
                <!-- 不用 type="time"：那是浏览器自带的时钟控件，
                     外观和旁边的下拉框完全不是一套。M1 先当普通输入框 -->
                <input
                  id="settings-run-time"
                  class="field-control"
                  type="text"
                  :value="runTime"
                />
              </div>
            </div>

            <!-- 项目时区独占一行：它的取值是「城市 · UTC+08:00」这种长串，
                 和旁边挤一半会截断 -->
            <div class="field">
              <label class="field-label" for="settings-timezone">项目时区</label>
              <select id="settings-timezone" class="field-control">
                <option>{{ timezone }}</option>
              </select>
            </div>

            <!-- 开关类字段是横排：左边 label + 小字说明，右边开关。
                 两段文字是一组的（后者在解释前者），所以包成一个 .field-text -->
            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">启用定时审查</div>
                <div class="field-hint">应用运行时按计划执行</div>
              </div>
              <van-switch :model-value="scheduleEnabled" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">错过时补跑一次</div>
                <div class="field-hint">应用关闭或电脑休眠后，在下次启动时执行</div>
              </div>
              <van-switch :model-value="catchUpEnabled" />
            </div>
          </div>
        </section>

        <!-- ---------- 提醒阈值 ---------- -->
        <section class="block threshold-card">
          <header class="card-header">
            <h2 class="card-title">提醒阈值</h2>
          </header>

          <div class="card-body">
            <!-- 两个下拉并排，理由同「频率 / 执行时间」：都是「提前多久提醒」 -->
            <div class="field-row">
              <div class="field">
                <label class="field-label" for="settings-milestone-lead">里程碑提醒</label>
                <select id="settings-milestone-lead" class="field-control">
                  <option
                    v-for="option in milestoneLeadOptions"
                    :key="option"
                    :selected="option === milestoneLead"
                  >
                    {{ option }}
                  </option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="settings-stale-task">任务未更新提醒</label>
                <select id="settings-stale-task" class="field-control">
                  <option
                    v-for="option in staleTaskOptions"
                    :key="option"
                    :selected="option === staleTask"
                  >
                    {{ option }}
                  </option>
                </select>
              </div>
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">审查失败提醒</div>
                <!-- 这句是设计稿上的原文，说的是两件事分开记录。
                     和「提醒」本身的关系等接接口时再确认 -->
                <div class="field-hint">Git 采集与 AI 评估失败分开记录</div>
              </div>
              <van-switch :model-value="alertOnFailure" />
            </div>
          </div>
        </section>
      </div>

      <!-- ========== 右栏 ========== -->
      <aside class="right-column">
        <!-- ---------- AI 数据范围 ---------- -->
        <section class="block ai-data-range-card">
          <header class="card-header">
            <h2 class="card-title">AI 数据范围</h2>
          </header>

          <div class="card-body">
            <!-- 独占一行，理由同项目时区：取值是长串 -->
            <div class="field">
              <label class="field-label" for="settings-api-mode">服务方式</label>
              <select id="settings-api-mode" class="field-control">
                <option
                  v-for="option in apiModeOptions"
                  :key="option"
                  :selected="option === apiMode"
                >
                  {{ option }}
                </option>
              </select>
            </div>

            <!-- 四行开关是这一页最需要交代清楚的一处：它们决定哪些数据会离开本机
                 （铁律 8）。所以每一行都配了小字说明，而不是只留一个开关标签——
                 关着的两项写的是「默认不发送」「默认不连接远端」，
                 说的是默认值，不是当前被谁改过 -->
            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">任务与里程碑</div>
                <div class="field-hint">用于对照计划与完成标准</div>
              </div>
              <van-switch :model-value="shareTasks" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">Git 元数据和文件名</div>
                <div class="field-hint">提交 ID、时间、文件名与变更统计</div>
              </div>
              <van-switch :model-value="shareGitMeta" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">完整代码内容</div>
                <div class="field-hint">默认不发送</div>
              </div>
              <van-switch :model-value="shareCode" />
            </div>

            <div class="field field--switch">
              <div class="field-text">
                <div class="field-label">远端仓库状态</div>
                <div class="field-hint">默认不连接远端</div>
              </div>
              <van-switch :model-value="shareRemote" />
            </div>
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
              <select id="settings-retention" class="field-control">
                <option
                  v-for="option in retentionOptions"
                  :key="option"
                  :selected="option === retention"
                >
                  {{ option }}
                </option>
              </select>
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
              <button type="button" class="btn btn--ghost">导出</button>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
/* Vant 按需引入：组件的样式要自己带进来，同 MainLayout.vue / GitView.vue。
   开关用 van-switch（移动端和桌面端同一套组件，靠尺寸和媒体查询适配） */
import { Switch as VanSwitch } from 'vant'
import 'vant/es/switch/style/index'

/* ---------- Tab ---------- */
/* Tab 名用英文标识符存、中文放 label，界面只展示 label
   （同 CLAUDE.md 铁律 10 的做法，也同项目计划页）。
   不直接拿中文当判断条件——文案一改，比较就静默失效 */
type TabName = 'plan' | 'scope' | 'reminder'

interface SettingsTab {
  name: TabName
  label: string
}

const tabs: SettingsTab[] = [
  { name: 'plan', label: '审查计划' },
  { name: 'scope', label: '数据范围' },
  { name: 'reminder', label: '提醒规则' },
]

/* M1 停在「审查计划」。写成常量而不是 ref：这一阶段没有任何能改变它的交互
   （点击不滚动），做成响应式等于给一个永远不变的值加了一层状态 */
const activeTab: TabName = 'plan'

/* ---------- 假数据 ---------- */
/* 这一页 M1 只搭布局，下面全部是写死的常量，没有一个接到接口上。
   分成两类：xxxOptions 是下拉的候选项，不带后缀的那个是界面上显示的值。
   接后端时选项来自配置项、当前值来自项目级设置接口，两边分开替换，
   不用为了改一边去动另一边 */
const projectName = 'Atlas 工作台'

/* 定时审查。频率和执行时间拆成两个字段，不合成「每个工作日 09:00」一个串：
   设计稿上是两个控件，而且合成之后还得在某一侧再拆回来 */
const frequencyOptions = ['每个工作日', '每天', '每周']
const frequency = '每个工作日'
const runTime = '09:00'
/* 时区串带上 UTC 偏移一起显示：光有城市名，看的人还得自己换算
   （铁律 9：时间存 UTC，界面按项目时区展示） */
const timezone = 'Asia/Shanghai · UTC+08:00'

/* 开关初值。都是布尔常量，不参与任何计算 */
const scheduleEnabled = true
const catchUpEnabled = true

/* 提醒阈值 */
const milestoneLeadOptions = ['提前 3 天', '提前 7 天', '提前 14 天']
const milestoneLead = '提前 7 天'
const staleTaskOptions = ['3 个工作日', '5 个工作日', '10 个工作日']
const staleTask = '5 个工作日'
const alertOnFailure = true

/* AI 数据范围。第二项是 CLAUDE.md 技术栈里预留的本地模型（M3 的适配器） */
const apiModeOptions = ['用户自备 API Key', '本地模型（Ollama）']
const apiMode = '用户自备 API Key'

/* 四项的初值按设计稿：任务和元数据默认发，代码内容和远端默认不发 */
const shareTasks = true
const shareGitMeta = true
const shareCode = false
const shareRemote = false

/* 历史记录 */
const retentionOptions = ['30 天', '90 天', '永久']
const retention = '90 天'
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* 注意：这里不写 padding。外层的 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，本组件再加一次会变成 48px */
.settings {
  display: flex;
  flex-direction: column;
  /* 标题区 / Tab 栏 / 两栏区之间统一 16px，和两栏内部的卡片间距一致：
     这一页每一段的疏密只有一档，不用记「段间 24、卡间 16」 */
  gap: 16px;
  width: 100%;
  /* 刻意不写 height: 100% / min-height：整页高度交还内容，由 .content
     自己滚（它是唯一的滚动容器，overflow-y: auto 且有确定高度）。
     总览页 / 详情页那种「固定视口 + 卡片内滚动」的仪表盘形态在这里不适用——
     这是表单页，撑满视口只会在字段少的那一栏底部留一大片空白 */
}

/* ---------- 标题区 ---------- */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  /* header 不该参与伸缩，高度就是内容高度 */
  flex: 0 0 auto;

  &-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  &-actions {
    display: flex;
    gap: 8px;
  }

  /* 全局 .page-title（index.scss）里颜色写死成 #1f2329，值恰好等于
     $color-text-primary，这里改成引用变量 */
  .page-title {
    color: $color-text-primary;
  }

  /* 副标题没有全局样式，得自己写（其余几个页面也是这么做的） */
  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: $color-text-secondary;
  }
}

/* ---------- 按钮 ---------- */
/* 和 OverviewView / PlanView / AddProjectView / GitView 里的 .btn 是同一套外观。
   五份重复是已知的账：抽成公共组件要动五个页面，现在先按页面各写一份，
   改样式时五处一起改 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不许被 flex 压缩：文字长的按钮才不会被挤变形 */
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

  // 蓝底白字
  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- Tab 栏 ---------- */
/* 和项目计划页的 .tabs 逐条一致，只是这里还没有「切换内容」这件事 */
.tabs {
  display: flex;
  /* Tab 之间 24px。不给 .tab 加左右 padding：下划线要正好等于文字宽度 */
  gap: 24px;
  /* 三个 Tab 共用的分割线，贯穿整宽 */
  border-bottom: 1px solid $color-border;
  flex: 0 0 auto;
}

.tab {
  /* ::after 要贴着这个按钮的下沿定位 */
  position: relative;
  flex: 0 0 auto;
  /* 只留下边距，把文字和分割线之间撑开 12px */
  padding: 0 0 12px;
  font-size: 14px;
  font-weight: 400;
  font-family: inherit;
  color: $color-text-secondary;
  background: transparent;
  border: none;
  cursor: pointer;

  &--active {
    font-weight: 600;
    color: $color-primary;

    /* 激活态的 2px 下划线。bottom: -1px 让下划线的下沿和分割线的下沿齐平，
       看上去是「一条 2px 蓝线压在分割线上」而不是叠成 3px */
    &::after {
      content: '';
      position: absolute;
      right: 0;
      bottom: -1px;
      left: 0;
      height: 2px;
      background: $color-primary;
    }
  }
}

/* ---------- 两栏区 ---------- */
/* 和详情页（DetailView）的 .two-columns 同一套：flex + 16px 间距 +
   align-items: flex-start。最后那一条是关键——两栏各自的高度独立，
   一栏长一栏短，谁也不把谁拉齐。默认的 stretch 会把字段少的那一栏
   拉到和高的一样，底部就是一大片空卡片 */
.two-columns {
  display: flex;
  gap: 16px;
  // align-items: flex-start;
  flex: 0 1 auto;
  min-height: $card-min-height;

  /* 两栏宽度 7 : 4.5，不写固定 px：按剩余空间分配，换个视口宽度比例不变 */
  .left-column {
    display: flex;
    flex: 7;
    flex-direction: column;
    gap: 16px;
    /* 允许被右栏挤压，否则长内容会把两栏撑破 */
    min-width: 0;
    
    .scheduled-review-card{
      flex: 3;
    }
    .threshold-card{
      flex: 2;
    }
  }

  .right-column {
    display: flex;
    flex: 4.5;
    flex-direction: column;
    gap: 16px;
    min-width: 0;

    .ai-data-range-card{
      flex: 2;
    }
    .history-record-card{
      flex: 1;
    }
  }
}

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，白底 / 1px 边框 / 6px 圆角，同详情页的 .block。
   高度由字段数量撑开：这里刻意不给 flex（既不是 flex: 1 平分，也没有固定高度）。
   flex: 0 0 auto 就是这件事的写法——不伸不缩，占内容那么高。
   卡片之间 16px 由两栏各自的 gap 给（见 .two-columns） */
.block {
  /* 兜住圆角：字段之间的分割线是通到卡片左右边缘的，
     不裁切会在圆角处露出两个尖角 */
  display: flex;
  flex-direction: column;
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
   左右内边距挂在这里，字段之间的分割线才能顶到卡片左右边缘（设计稿上
   那几条线是通到卡片边的）；上下内边距反过来交给字段自己——每个字段组
   上下各 16px，于是「第一条字段到表头」「最后一条到卡片下沿」和「两条之间」
   都是 16px，不用为首尾单独补规则。
   也刻意不写 flex / overflow-y: 卡片高度由内容撑开、整页滚动，
   内容区没有确定高度，写了 overflow-y 也不会生效（详情页要那一条是因为
   它的卡片在固定视口里等高） */
.card-body {
  padding: 0 16px;

  > * {
    padding: 16px 0;
  }

  /* 只给「相邻的字段组」之间画线，所以用 > 直接子元素：
     并排那对 .field 是 .field-row 的孩子，隔了一层，不会被命中 */
  > * + * {
    border-top: 1px solid $color-border;
  }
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
  /* 说明可能比较长（「应用关闭或电脑休眠后，在下次启动时执行」），
     允许换行，不截断 */
  color: $color-text-secondary;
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
}

/* 下拉框的箭头。用 appearance: none 关掉系统那套之后，
   箭头得自己画：data URI 的 SVG，省掉一个绝对定位的图标元素
   （那种写法要靠 pointer-events: none 才点得下去）。
   颜色是 $color-text-secondary 的 #86909c，写成 %23 转义 */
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
/* 两处覆盖都走 CSS 变量，不写死覆盖 background：
   组件内部是 background: var(--van-switch-on-background)，
   改了变量连加载态那支颜色一起跟着走 */
.card-body :deep(.van-switch) {
  /* 尺寸。Vant 默认 --van-switch-size: 26px，桌面上比这一页其他控件大一圈；
     宽高都是 em 派生的，改这一个值三处一起变（设计稿约 36 × 22） */
  --van-switch-size: 18px;
  /* 打开时的底色。默认取 --van-primary-color，那支蓝和本页主色不是同一个值，
     放任它这一页就有两套蓝。不写组件自带的 active-color 属性，
     是因为那个值只能写死在模板里，颜色来源会多出一处 */
  --van-switch-on-background: #{$color-primary};
  /* 横排字段里右侧那一格：不许被左边的长说明挤压变形 */
  flex: 0 0 auto;
}

@media(max-width:$breakpoint-lg){
  /* 高度交还内容，并取消 700px 保底：整页滚动，内容高一点没关系 */
  .settings {
    height: auto;
    min-width: 0;
  }

  .two-columns{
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
