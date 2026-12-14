<template>
  <!-- 容器：只管「现在在第几步」和跨步骤要留的两样东西（表单内容、
       建好的项目 id）。每一步长什么样、要发什么请求，都在
       components/AddProject/ 下面那个组件里。
       这样改第 1 步不用读第 2 步的代码，加第 5 步也只用动这一个文件 -->
  <div class="add-project">
    <!-- 标题在左、取消在右，同一行垂直居中 -->
    <header class="page-header">
      <!-- 标题和副标题要各自成行，所以多包这一层：
           .page-header 是横排的，两个文字元素直接放进来会并排 -->
      <div class="page-header-text">
        <h1 class="page-title">添加项目</h1>
        <p class="page-subtitle">连接一个本地 Git 仓库，或接入 GitHub 等托管平台。</p>
      </div>

      <button type="button" class="btn btn--ghost" @click="handleCancel">取消</button>
    </header>

    <!-- 用 ol / li 而不是 div：四步是有先后顺序的，读屏也会念出条目编号。
         flex 让四个步骤等宽，圆圈因此自动等距，不需要为间距写数字 -->
    <ol class="stepper">
      <li
        v-for="(step, index) in steps"
        :key="step"
        class="stepper-item"
        :class="{
          'stepper-item--active': index + 1 === currentStep,
          'stepper-item--done': index + 1 < currentStep,
          'stepper-item--reached': index + 1 <= currentStep,
        }"
      >
        <span class="stepper-circle">
          <!-- 走完的步骤，圆圈里的数字换成勾：数字只说「第几步」，
               有没有走完看颜色和形状，不用回头去数 -->
          <van-icon v-if="index + 1 < currentStep" name="success" class="stepper-check" />
          <template v-else>{{ index + 1 }}</template>
        </span>
        <span class="stepper-label">{{ step }}</span>
      </li>
    </ol>

    <!-- 原先这里套着 <transition name="fade" mode="out-in">：旧的先淡出、
         新的再淡入，两步不会同时挂在页面上。切到第 2 步时整页会抖一下，
         原因还没找到，先把它去掉——.fade-* 那几条样式还留在文件末尾，
         要恢复就把两层重新包上，样式不用动。

         这里仍是一串 v-else-if 而不是几个独立的 v-if：同一时刻只该有
         一个步骤挂在页面上，独立的 v-if 在中间状态下会凑出两个
         （这条也是 transition 的要求，所以去掉它之后照旧留着） -->
    <Step1Connect
      v-if="currentStep === 1"
      v-model:form="form"
      :project-id="createdProjectId"
      @created="onCreated"
    />
    <Step2Plan
      v-else-if="currentStep === 2"
      :project-id="createdProjectId"
      @back="currentStep = 1"
      @next="currentStep = 3"
    />
    <Step3Review
      v-else-if="currentStep === 3"
      :project-id="createdProjectId"
      @back="currentStep = 2"
      @next="finishWizard"
    />
    <Step4Done
      v-else
      :project-id="createdProjectId"
      :project-name="finishedProject.name"
      :repo-path="finishedProject.repoPath"
      :branch="finishedProject.branch"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Icon as VanIcon } from 'vant'
// Vant 按需引入：组件的样式要自己带进来，同 MainLayout.vue / GitView.vue
import 'vant/es/icon/style/index'
import Step1Connect from '@/components/AddProject/Step1Connect.vue'
import Step2Plan from '@/components/AddProject/Step2Plan.vue'
import Step3Review from '@/components/AddProject/Step3Review.vue'
import Step4Done from '@/components/AddProject/Step4Done.vue'
import {
  DEFAULT_BRANCH,
  DEFAULT_PROJECT_TIMEZONE,
  type ProjectForm,
} from '@/components/AddProject/form'
import { useProjectStore } from '@/stores/project'
// import type test from 'node:test';

const projectStore = useProjectStore()

/* ---------- 步骤条 ---------- */
const steps = ['连接仓库', '建立计划', '审查计划', '完成']

/* 当前第几步，从 1 数起。圆圈颜色、小字颜色、连线颜色全都只由这一个值推出来，
   改它不用动步骤条以外的模板和样式。
   模板里那个 v-for 的下标是从 0 起的，所以判断都写成 index + 1 ——
   这一层差一容易看漏，改的时候两处一起看 */
const currentStep = ref(1)

/* ---------- 跨步骤的数据 ---------- */
/* 空表单。写成函数而不是一个常量对象：常量被两处拿到手时是同一份引用，
   一处改了另一处跟着变；函数每次都新建一个 */
function createEmptyForm(): ProjectForm {
  return {
    name: '',
    repoPath: '',
    repoOwner: '',
    repoName: '',
    /* 默认分支走常量而不是再写一遍 'main'：Step1Connect 的分支下拉列表里
       也有它，两处是同一个值 */
    branch: DEFAULT_BRANCH,
    timezone: DEFAULT_PROJECT_TIMEZONE,
    description: '',
  }
}

/* 表单内容存在容器里、不放 Step1Connect：从第 2 步点「上一步」回来时，
   Step1Connect 是被 v-if 卸掉重建的，存它自己身上会被清空 */
const form = ref<ProjectForm>(createEmptyForm())

/* 走完向导时要摆在第 4 步上的那三项配置。单独抄一份而不是让第 4 步读 form：
   进第 4 步的同时 form 会被清空（见 finishWizard），
   直接绑 form 的话成功页上的项目名和路径会跟着一起变空 */
const finishedProject = ref({
  name: '',
  repoPath: '',
  branch: DEFAULT_BRANCH,
})

/* 第 3 步点「下一步」：向导结束，进成功页。
   先把要展示的值抄下来，再清空表单——「已落库的配置」和「填表过程中的
   临时数据」是两份东西，前者给成功页看，后者到这里就没人用了，
   留着只会让下次进这个页面时（组件重建）多一份说不清来源的值 */
function finishWizard(): void {
  finishedProject.value = {
    name: form.value.name.trim(),
    repoPath: form.value.repoPath.trim(),
    branch: form.value.branch,
  }
  form.value = createEmptyForm()
  currentStep.value = 4
}

/* 第 1 步建出来的项目 id，第 2 步要往这个项目上挂里程碑和任务。
   它同时是「第 1 步的表单能不能改」的开关：有值就说明已经在库里了，
   退回去只能看 */
const createdProjectId = ref<number | null>(null)

/* 下一步要跳转，取消也跳转，两个函数共用这一个 */
const router = useRouter()

/* Step1Connect 说「可以往下走了」的时候调它。
   带 id 过来是因为只有那个组件知道刚建出来的是哪一条 */
function onCreated(projectId: number): void {
  createdProjectId.value = projectId
  currentStep.value = 2

  /* 新项目已经落库，侧栏的仓库列表要立刻多出这一条。
     侧栏不会因为切换步骤重新拉数据，不刷新的话得等下次整页刷新才看得到。
     不切当前项目：用户可能中途取消，留在原来那个项目上更不意外 */
  void projectStore.fetchProjects()
}

/* ---------- 取消 ---------- */
function handleCancel(): void {
  /* 直接离开，不提示「内容会丢失」——现在没有任何已保存的内容可丢，
     等表单接了草稿功能时再说 */
  router.push('/overview')
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$step-circle-size: 18px;
$step-line-width: 2px;

/* 每一步占的宽度（步骤条总宽 = 它 × 4）。圆圈贴在本格的左边缘，
   所以两个圆圈之间空出来的距离就是 $step-width - $step-circle-size
   = 72 - 18 = 54px，连线填的正是这一段。
   要调连线的长短改这个值就行，连线的代码不用动 */
$step-width: 72px;

/* 页面根节点。不写 padding——外层 .content（MainLayout）已经有
   $content-padding 的 24px 内边距，这里再加一次会变成 48px */
.add-project {
  display: flex;
  flex-direction: column;
  /* 标题区、步骤条、当前这一步之间各 24px */
  gap: 24px;
}

/* ---------- 标题区 ---------- */
/* 标题在左、取消在右。align-items: center 让按钮对齐到两行文字的垂直中线，
   而不是顶着标题那一行 */
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 标题很长时不至于贴到按钮上 */
  gap: 16px;
}

/* 标题 + 副标题这一摞，各自成行 */
.page-header-text {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 全局 .page-title 已经给了 20px / 600 的字号和粗细，这里只把颜色
   从写死的 #1f2329 换成变量。选择器编译成 .page-title[data-v-x]，
   优先级高于全局那条，能盖住 */
.page-title {
  color: $color-text-primary;
}

.page-subtitle {
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;
}

/* ---------- 步骤条 ---------- */
.stepper {
  display: flex;
  /* 四步的宽度之和，288px。原先是 600px——那一步 150px、减去 24px 的圆圈，
     两个圆圈之间空 126px，线拉得太长。收窄之后每步 72px，
     圆圈之间只剩 54px，线也跟着变短。
     容器左边缘和标题区一致，第一个步骤没有额外左边距，
     所以第一个圆圈直接落在标题的左边缘上。不加 margin: auto、不居中 */
  max-width: $step-width * 4;
  /* ol 的浏览器默认值 */
  padding: 0;
  list-style: none;
}

.stepper-item {
  /* flex: 1 = 1 1 0%，四步等宽（步骤条总宽 / 4 = 72px），圆圈自然等距 */
  flex: 1;
  display: flex;
  flex-direction: column;
  /* 交叉轴起点：圆圈和下方文字都贴着本格的左边缘。
     于是第一个圆圈的左边缘和「连接仓库」的左边缘都落在步骤条最左边，
     也就是标题的左边缘——两者宽度不同（18px / 44px），
     只有都左对齐才能和标题同时对齐。
     代价：圆圈不再居中于本格，连线的定位跟着换一套算法（见下） */
  align-items: flex-start;
  gap: 8px;
  /* 连线是绝对定位的伪元素，需要这一层当包含块 */
  position: relative;

  /* 连线：只画在两个圆圈之间的空隙里，两端各停在圆圈边缘。
     圆圈贴本格左边缘之后，本圆圈的左边缘就是本格的左边界（x = 0），
     上一个圆圈的右边缘在「往左一整格 + 一个圆圈直径」处。
     用百分比而不是写死 72px：窄屏下每格会被压得比 72px 窄，
     百分比跟着格宽走，写死就错位了 */
  & + &::before {
    content: '';
    position: absolute;
    /* 让 2px 的线以圆心为中线，而不是从圆心往下挂 */
    top: calc(#{$step-circle-size} / 2 - #{$step-line-width} / 2);
    /* 右端 = 本格左边界；左端 = 往左一整格，再让开一个圆圈直径 */
    right: 100%;
    left: calc(-100% + #{$step-circle-size});
    height: $step-line-width;
    background: $color-border;
  }
}

/* 连线颜色跟着它右端的那个圆圈走：线下标 i 只可能属于第 i 步，
   第 i 步已经走到了（--reached）就说明这条线在当前步骤之前，用主色。
   选择器的形状和上面那条一模一样（都是两个类 + ::before），
   优先级打平后靠写在后面取胜；写成单个类会被上面那条盖掉 */
.stepper-item + .stepper-item--reached::before {
  background: $color-primary;
}

/* 不需要 position: relative 了。上一版靠定位元素按树顺序绘制、
   让圆圈盖住伸进来的连线，现在连线压根到不了圆圈底下 */
.stepper-circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $step-circle-size;
  height: $step-circle-size;
  font-size: 11px;
  color: $color-text-secondary;
  /* 不写 background：未激活是空的，默认透明即可。
     圆圈的形状全由这条 1px 边框给出，所以边框色不能太浅——
     $color-border 的 #eeeeee 在白底上几乎看不出是个圈，
     这里用 $color-text-disabled 的 #c9cdd4 */
  border: 1px solid $color-text-disabled;
  border-radius: 50%;
}

.stepper-label {
  /* 四个标签最长的是 4 个字，11px 下约 44px；每一步占 72px，
     放得下。nowrap 是防窄屏被压到折行——真挤不下时它宁可溢出，
     也不会把「连接仓库」拆成两行 */
  white-space: nowrap;
  font-size: 11px;
  color: $color-text-secondary;
}

/* 当前步骤和已完成步骤共用同一个圆圈外观：主色底 + 白色内容。
   两档的差别只在圈里放什么（数字 / 勾）和数字有没有加粗，
   颜色和边框写在这一处，改配色时不用两遍 */
.stepper-item--active,
.stepper-item--done {
  .stepper-circle {
    color: #fff;
    background: $color-primary;
    /* 边框换成主色而不是 border: none。未激活那档的 1px 边框还在，
       两档的圆圈外径和内容盒就完全一样，数字不会因为切换状态挪动半个像素 */
    border-color: $color-primary;
  }
}

/* 当前步骤：数字加粗，下方小字也转主色。
   加粗只写在激活这一档，未激活的数字是常规粗细——
   两者字号一样，靠底色和字重一起拉开区分 */
.stepper-item--active {
  .stepper-circle {
    font-weight: 600;
  }

  .stepper-label {
    color: $color-primary;
  }
}

/* 已完成步骤的圆圈里换成了勾。字号必须显式写：Vant 用 font 简写
   把 .van-icon 定死在 14px，不跟父级走，18px 的圈里会顶满整个圆 */
.stepper-check {
  font-size: 10px;
}

/* ---------- 步骤切换的淡入淡出 ---------- */
/* 200ms。四个类名是 Vue 给的，写在这儿是因为 scoped 也要能选中——
   子组件的根元素会带上父组件的 data-v 属性，所以这些类加在
   Step1Connect 等组件的根节点上时，本文件的选择器选得中 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 200ms ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* ---------- 按钮 ---------- */
/* 按钮基类。这个文件只用得到 --ghost（「取消」），主按钮在
   Step1Connect / Step2Plan 里，那边各有一份同样的。
   scoped 样式不能跨文件复用，所以全项目现在是七个页面各写一份 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 不参与标题行的宽度分配：标题再长也不该把按钮压扁 */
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
}

/* ---------- 窄屏（≤1200px） ---------- */
/* 这一页只动步骤条。标题区在窄屏下本来就排得开（标题 + 一个「取消」），
   步骤条总宽 288px，内容区最窄（320px 视口减去左右各 16px）也是 288px，
   刚好装得下，所以不用退到「隐藏文字只留圆圈」那一档 */
@media (max-width: $breakpoint-lg) {
  /* 圆圈直径从 18px 收到 16px。
     注意下面那条连线规则：它的竖位置是「半个圆圈减半个线宽」，
     而它写在媒体查询外面、早就按 18px 编译完了，所以这里得重写一遍 */
  $step-circle-size-sm: 16px;

  .stepper-circle {
    width: $step-circle-size-sm;
    height: $step-circle-size-sm;
  }

  /* 选择器和外层那条一模一样（都是 .stepper-item + .stepper-item::before，
     见上面用 & 拼出来的那句），靠写在后面取胜。
     顺带说一句：圈小了，上一个圆圈的右边缘往左挪 2px，
     两个圆圈之间那段连线反而长了 2px，这是同一条算法自动跟上的 */
  .stepper-item + .stepper-item::before {
    top: calc(#{$step-circle-size-sm} / 2 - #{$step-line-width} / 2);
  }
}
</style>
