<template>
  <!-- 添加项目第 1 步：左栏填项目信息，右栏回显连接检查的结果。
       表单内容不在这里存（走 v-model 拿容器的那份）：从第 2 步退回来时
       这个组件是 v-if 卸掉重建的，存自己身上会被清空 -->
  <div class="form-columns">
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">项目信息</h2>
      </div>

      <!-- 字段按接入方式分组：项目名称 / 观察分支 / 说明两种方式共用，
           仓库路径和「已授权平台」各自一套。共用字段不复制两份——
           复制之后两边的 v-model 会分别绑到不同的 ref 上，切换时值就分叉了 -->
      <div class="panel-body">
        <!-- 接入方式放最上面：它决定下面显示哪一套字段。
             用原生 button 拼单选组而不是 van-radio-group：Vant 按需引入
             要额外带一份组件样式，而这里只有两个选项，视觉也简单。
             role=radio + aria-checked 让读屏仍然能当成单选组来念 -->
        <div class="field">
          <span id="source-type-label" class="field-label">接入方式</span>
          <div class="source-switch" role="radiogroup" aria-labelledby="source-type-label">
            <button
              v-for="option in SOURCE_OPTIONS"
              :key="option.value"
              type="button"
              class="source-option"
              :class="{ 'source-option--active': sourceType === option.value }"
              role="radio"
              :aria-checked="sourceType === option.value"
              :disabled="locked"
              @click="switchSourceType(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <!-- 项目名称：两种接入方式共用 -->
        <div class="field">
          <!-- label 的 for 和 input 的 id 一一对应，点文字就能聚焦到输入框。
               星号写在 label 文字后面、中间不留空格：那个间距交给
               .field-required 的 margin-left，免得又碰上模板空白被压缩的问题 -->
          <label class="field-label" for="project-name"
            >项目名称<span class="field-required">*</span></label
          >
          <input
            id="project-name"
            v-model="form.name"
            class="field-control"
            type="text"
            placeholder="请输入项目名称"
            :disabled="locked"
          />
          <!-- 固定 16px 的提示位，没错误时是空的但一直占着位置，
               所以错误出现和消失都不会推动下面的内容 -->
          <p class="field-error" role="alert">{{ errors.name }}</p>
        </div>

        <!-- 已授权平台：仅外部托管平台。选项来自设置页的全局授权
             （GET /api/settings/credentials），没授权就没得选。
             空状态给出明确提示和「立即授权」入口；已有平台时右上角保留
             低调的「管理/添加授权」，都会弹窗完成授权而不跳走丢表单 -->
        <div v-if="sourceType === 'external'" class="field">
          <div class="field-label-row">
            <label class="field-label" for="platform"
              >已授权平台<span class="field-required">*</span></label
            >
            <button
              v-if="!platformsLoading && !platformsError && authorizedPlatforms.length > 0"
              type="button"
              class="field-link field-link--muted platform-manage-link"
              :disabled="locked"
              @click="openAuthModal()"
            >
              管理/添加授权
            </button>
          </div>
          <select
            id="platform"
            v-model="platform"
            class="field-control"
            :disabled="locked || platformsLoading || authorizedPlatforms.length === 0"
          >
            <option value="">{{ platformPlaceholder }}</option>
            <option v-for="item in authorizedPlatforms" :key="item.value" :value="item.value">
              {{ item.label }}
            </option>
          </select>
          <p v-if="platformsLoading" class="field-hint">正在读取已授权平台...</p>
          <p v-else-if="platformsError" class="field-hint">
            <button
              type="button"
              class="field-link field-link--muted"
              @click="loadAuthorizedPlatforms"
            >
              授权列表加载失败，点击重试
            </button>
          </p>
          <div v-else-if="authorizedPlatforms.length === 0" class="auth-empty">
            <p class="auth-empty-text">尚未授权任何外部平台，请先授权后再检测仓库</p>
            <button
              type="button"
              class="field-button field-button--primary auth-empty-button"
              :disabled="locked"
              @click="openAuthModal()"
            >
              立即授权
            </button>
          </div>
          <p v-else class="field-error" role="alert">{{ errors.platform }}</p>

          <!-- 授权成功后明确告诉用户连的是哪个账号 -->
          <p
            v-if="
              !platformsLoading &&
              !platformsError &&
              authorizedPlatforms.length > 0 &&
              !errors.platform &&
              selectedAccount
            "
            class="field-hint"
          >
            已连接账号：{{ selectedAccount }}
          </p>

          <!-- 保存的 Token 解不开 / 远端 401/403：在授权选择区直接给重新授权入口 -->
          <div
            v-if="!platformsLoading && !platformsError && expiredCredentialPlatforms.length > 0"
            class="auth-alert"
            role="alert"
          >
            <p class="auth-alert-text">平台授权已失效，请重新授权</p>
            <div class="auth-alert-actions">
              <button
                v-for="expiredPlatform in expiredCredentialPlatforms"
                :key="expiredPlatform"
                type="button"
                class="auth-alert-button"
                :disabled="locked"
                @click="openAuthModal(expiredPlatform, true)"
              >
                重新授权 {{ platformLabel(expiredPlatform) }}
              </button>
            </div>
          </div>
        </div>

        <!-- 本地仓库路径：仅本地仓库 -->
        <div v-if="sourceType === 'local'" class="field">
          <label class="field-label" for="repo-path"
            >本地仓库路径<span class="field-required">*</span></label
          >
          <!-- input 和「浏览」并排。包一层 .field-row 而不是改 .field 的
               flex-direction——另外几个字段仍然是上下排列的 -->
          <div class="field-row">
            <input
              id="repo-path"
              v-model="form.repoPath"
              class="field-control"
              type="text"
              placeholder="例如 C:/Users/xxx/repo"
              :disabled="locked"
              @blur="handleRepoPathBlur"
            />
            <!-- 浏览器沙箱拿不到本地绝对路径，交给后端调系统原生对话框
                 （POST /api/system/browse-folder，见 handleBrowse）。
                 请求在途时禁用：再点一次会在桌面上叠出第二个系统窗口 -->
            <button
              type="button"
              class="field-button"
              :disabled="locked || isBrowsing"
              @click="handleBrowse"
            >
              {{ isBrowsing ? '选择中...' : '浏览' }}
            </button>
          </div>
          <!-- 提示位在 .field-row 外面、和它平级：这一行是「输入框 + 按钮」，
               错误属于整个字段，不该被算进那一行的 flex 里 -->
          <p class="field-error" role="alert">{{ errors.repoPath }}</p>
        </div>

        <!-- 外部仓库：所有者和仓库名分开两栏。合成 owner/repo 只发生在
             点「检测仓库」的那一刻（handleCheckRepo），表单里始终是两段，
             用户不用再去记斜杠和整条链接的写法 -->
        <div v-else class="field">
          <div class="repo-split">
            <div class="field">
              <label class="field-label" for="repo-owner"
                >仓库所有者 (Owner)<span class="field-required">*</span></label
              >
              <input
                id="repo-owner"
                v-model="form.repoOwner"
                class="field-control"
                type="text"
                placeholder="如 keepsmiling"
                :disabled="locked"
              />
              <p class="field-error" role="alert">{{ errors.repoOwner }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="repo-name"
                >仓库名 (Repo)<span class="field-required">*</span></label
              >
              <input
                id="repo-name"
                v-model="form.repoName"
                class="field-control"
                type="text"
                placeholder="如 git-progress-guard"
                :disabled="locked"
              />
              <p class="field-error" role="alert">{{ errors.repoName }}</p>
            </div>
          </div>
          <!-- 检测按钮单独一行：两栏各占一半，再挤进一个按钮
               三栏就都太窄了。左对齐，和上面的输入框同一条左边缘。
               检测在途时禁用并换文案：光变灰说明不了「已经点到了」。
               点击后真实请求 POST /api/projects/check-remote（见 handleCheckRepo） -->
          <div class="repo-actions">
            <button
              type="button"
              class="field-button field-button--primary"
              :disabled="locked || isChecking || selectedPlatformExpired"
              @click="handleCheckRepo"
            >
              {{ isChecking ? '检测中...' : '检测仓库' }}
            </button>
          </div>
        </div>

        <!-- 观察分支：共用。选项只能来自仓库真实分支（本地 check / 外部
             check-remote 返回的 branches），不再放任何硬编码候选，也不允许手写。
             读取失败时列表保持为空，只给重试入口 -->
        <div class="field">
          <label class="field-label" for="branch"
            >观察分支<span class="field-required">*</span></label
          >
          <!-- 用原生 select 而不是自己搭下拉：键盘、读屏、移动端的
               选择器都是浏览器白送的，自己搭要一件件补回来。
               样式直接复用 .field-control，和上面两个 input 完全同款 -->
          <select
            id="branch"
            v-model="form.branch"
            class="field-control"
            :disabled="locked || branchSelectDisabled"
          >
            <option v-if="branchOptions.length === 0" value="">{{ branchPlaceholder }}</option>
            <option v-for="branchName in branchOptions" :key="branchName" :value="branchName">
              {{ branchName }}
            </option>
          </select>
          <p v-if="sourceType === 'local' && localBranchesLoading" class="field-hint">
            正在读取仓库分支...
          </p>
          <p v-else-if="sourceType === 'local' && localBranchesError" class="field-hint">
            <button type="button" class="field-link field-link--muted" @click="loadLocalBranches">
              {{ localBranchesError }}，点击重试
            </button>
          </p>
          <p v-else class="field-error" role="alert">{{ errors.branch }}</p>
        </div>

        <!-- 项目时区：共用。用 input + datalist 而不是纯 select：
             常用时区可以直接选，也允许手填其他 IANA 时区名。
             保存前用 Intl 校验，非法值钉在下面的提示位里 -->
        <div class="field">
          <label class="field-label" for="project-timezone"
            >项目时区<span class="field-required">*</span></label
          >
          <input
            id="project-timezone"
            v-model="form.timezone"
            class="field-control"
            type="text"
            list="project-timezone-options"
            placeholder="Asia/Shanghai"
            autocomplete="off"
            :disabled="locked"
          />
          <datalist id="project-timezone-options">
            <option v-for="zone in COMMON_TIMEZONES" :key="zone" :value="zone"></option>
          </datalist>
          <!-- 提示位同时兼错误位：合法时显示 UTC 偏移，非法时变红 -->
          <p class="field-hint" :class="{ 'field-hint--error': errors.timezone }" role="alert">
            {{ errors.timezone || timezoneHint }}
          </p>
        </div>

        <!-- 说明：共用 -->
        <div class="field">
          <label class="field-label" for="description">说明</label>
          <!-- textarea 只多一个 --tall（72px），其余样式和上面三个共用 -->
          <textarea
            id="description"
            v-model="form.description"
            class="field-control field-control--tall"
            placeholder="选填"
            :disabled="locked"
          ></textarea>
        </div>

        <!-- 卡片底部的操作行：左边提示、右边主按钮。
             放进 .panel-body 里是为了白拿 16px 的行间距，
             不用再给这一行单独写 margin-top -->
        <div class="panel-actions">
          <!-- 这一行兼「提交失败」的位置：提示和错误都是 12px 的单行，
               换文案不换高度，出错时卡片不会跳。
               role="alert" 让读屏在它从提示变成错误时念出来 -->
          <p class="panel-hint" :class="{ 'panel-hint--error': submitError }" role="alert">
            {{ hintText }}
          </p>
          <!-- 请求期间禁用，防连点发出多个 POST。
               唯一约束虽然挡得住重复，但会多出几条没必要的报错。
               按钮文字同时换成「提交中...」：光禁用不够，变灰只是个颜色，
               换文案才说明这次点击确实生效了。
               代价是它比「下一步」宽十几像素——按钮在 space-between 里
               靠右对齐，所以是左边缘往左撑开、右边缘不动。
               想让它一动不动，把文案改成同样三个字的「提交中」即可。
               建完之后那 1.5 秒（advancing）也走这条禁用：文案不跟着换，
               还是「下一步」——绿框已经说了「正在进入下一步」，
               按钮这里是系统在替你按 -->
          <!-- 外部模式的条件（平台、路径格式、检测结果）由 canGoNext 统一判断，
               缺哪条就把按钮灰在那儿，原因写在左边那行提示里 -->
          <button
            type="button"
            class="btn btn--primary"
            :disabled="submitting || advancing || !canGoNext"
            @click="handleNext"
          >
            {{ submitting ? '提交中...' : '下一步' }}
          </button>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">连接检查</h2>
      </div>

      <!-- 用 ul / li：这四项是并列的检查结果，读屏会念出条数。
           点击「下一步」之前四项全是灰色的「未检测」，回来后每项各自
           变成绿或红——圆点、文字两处的颜色一起变（圆点走 currentColor） -->
      <ul class="check-list">
        <li v-for="item in checkItems" :key="item.label" class="check-row">
          <!-- 标题在左、状态在右，靠 .check-head 的 space-between 撑开。
               圆点和状态文字写在同一个 span 里，颜色只由这一个类给出，
               两者用 gap 分开——圆点靠 currentColor 跟着文字变色。
               statusClass 在 idle 时是空串，灰色写在基类上 -->
          <div class="check-head">
            <span class="check-label">{{ item.label }}</span>
            <span class="check-status" :class="item.statusClass">
              <span class="check-dot"></span>{{ item.text }}
            </span>
          </div>
          <div class="check-detail-row">
            <p class="check-detail">{{ item.detail }}</p>
            <button
              v-if="item.action"
              type="button"
              class="check-action"
              @click="item.action?.onClick()"
            >
              {{ item.action.label }}
            </button>
          </div>
        </li>
      </ul>

      <!-- 卡片最底部的一行说明。和检查项同一层级、不属于任何一项，
           所以留在 ul 外面，靠自己的上边框和上面那组分开。
           同一块位置兼「检查没通过」的提示：只换底色、竖线色和文字，
           字体和留白都不动，所以出错时卡片不会跳。
           文案整体走插值、不写在标签之间：下面的 white-space: pre-line
           会把缩进里的换行也当成断行，写在标签之间会多出一空行 -->
      <NoteTip
        class="check-note note-tip--panel"
        :class="{ 'note-tip--error': checkError, 'note-tip--success': noteSuccess }"
        >{{ noteText }}</NoteTip
      >
    </section>

    <!-- 授权弹窗挂在过渡组件根节点内部（popup 是 fixed 定位，不占排版空间）。
         保存成功后只刷新授权列表并选中新平台，不改动已填写的表单字段 -->
    <PlatformAuthModal
      v-model:show="authModalVisible"
      :preset-platform="authModalPlatform"
      :lock-platform="authModalLock"
      @saved="handleAuthSaved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { showToast } from 'vant'
/* Toast 的样式按需引入。外观覆盖在文件末尾那段非 scoped 的 style 里
   （Toast 是 teleport 到 body 上的，scoped 选择器够不着它） */
import 'vant/es/toast/style/index'
import { ApiError } from '@/api/error'
import {
  checkProjectRepo,
  checkRemoteRepo,
  createProject,
  type CheckRemoteSuccess,
  type CheckRepoResult,
} from '@/api/projects'
import { getCredentials, type PlatformCredential, type PlatformId } from '@/api/settings'
import { browseFolder } from '@/api/system'
import NoteTip from '@/components/common/NoteTip.vue'
import PlatformAuthModal from '@/components/settings/PlatformAuthModal.vue'
import { PLATFORM_OPTIONS, platformLabel } from '@/components/settings/platformOptions'
import { COMMON_TIMEZONES, formatTimezone, isValidTimezone } from '@/utils/cron'
import { buildExternalRepoUrl } from '@/utils/externalRepo'
import { DEFAULT_BRANCH, type ProjectForm } from './form'

const props = defineProps<{
  /* 第 1 步建出来的项目 id。不为 null 说明用户是从第 2 步退回来的，
     这个项目已经在库里落过一份了（见 locked） */
  projectId: number | null
}>()

const emit = defineEmits<{
  /* 可以进第 2 步了。带 id 是因为只有这个组件知道刚建出来的是哪一条 */
  created: [projectId: number]
}>()

/* 表单内容。存在容器里、这里只负责改它（v-model:form），
   所以退回来重新挂载时那四个字段还是用户填过的值 */
const form = defineModel<ProjectForm>('form', { required: true })

/* 只读。判据是「项目建出来了没有」而不是「表单空不空」：
   退回来时表单当然是有内容的，但能不能改只取决于库里那条记录 */
const locked = computed(() => props.projectId !== null)

/* ---------- 接入方式 ---------- */
/* 本地仓库沿用原有流程；外部托管平台（FR-13）先用
   POST /api/projects/check-remote 探仓库，检测通过后才允许建项目。
   两种方式都走 POST /api/projects，外部多带 platform / repoOwner / repoName
   三个字段，后端在同一行里写入绑定（见 server/src/routes/projects.ts） */
type SourceType = 'local' | 'external'

const SOURCE_OPTIONS: { value: SourceType; label: string }[] = [
  { value: 'local', label: '本地 Git 仓库' },
  { value: 'external', label: '外部托管平台' },
]

/* 存在组件内而不是 ProjectForm：项目一旦建出来（local 分支）表单就锁了，
   这个值不需要跨步骤保留；external 分支也走不到第 2 步 */
const sourceType = ref<SourceType>('local')

/* ---------- 已授权平台（来自设置页的全局凭据） ---------- */
interface PlatformOption {
  label: string
  value: string
  /* 账号名单独存一份：选中平台后要拿它回填仓库所有者。
     从 label 里抠括号属于二次解析，账号名里万一带括号或空格就会抠错 */
  account: string
}

const platform = ref('')

/* 挂载时拉一次。不缓存进 store：用户可能刚在设置页增删过授权，
   进这个页面就该看到最新的那几项 */
const authorizedPlatforms = ref<PlatformOption[]>([])
/* 密文解不开（换过 ENCRYPTION_KEY / 密文损坏）的平台不走下拉，但单独记下来，
   在授权选择区给「重新授权」入口，不当成从来没授权过 */
const invalidCredentials = ref<PlatformCredential[]>([])
/* 远端 401/403 或后端回 CREDENTIAL_DECRYPT_FAILED 时记下失效平台 */
const authExpiredPlatform = ref('')
/* 刚通过弹窗授权的账号名，保证刷新列表偶发失败时页面仍能显示「已连接账号」 */
const lastConnectedAccount = ref<{ platform: string; username: string } | null>(null)
/* 初始为 true：列表还没回来之前，下拉框不能显示成「暂未授权任何平台」，
   那会让用户以为要去配置一遍 */
const platformsLoading = ref(true)
/* 拉取失败的原因。和「空列表」分开存：「还没配 Token」和
   「后端连不上」要用户做的事完全不同 */
const platformsError = ref('')

/* 授权弹窗状态。presetPlatform 为空表示新增授权，非空 + lock 表示重新授权 */
const authModalVisible = ref(false)
const authModalPlatform = ref<PlatformId | null>(null)
const authModalLock = ref(false)

/* label 形如 "GITHUB (paddie)"。账号名允许为空（设置页没填），
   这时候只显示平台名，不拼一个 "(null)" 出来 */
function toPlatformOption(credential: PlatformCredential): PlatformOption {
  const platformName = credential.platform.toUpperCase()
  const account = credential.account_name?.trim()
  return {
    label: account ? `${platformName} (${account})` : platformName,
    value: credential.platform,
    account: account ?? '',
  }
}

async function loadAuthorizedPlatforms(): Promise<void> {
  platformsLoading.value = true
  platformsError.value = ''
  try {
    const credentials = await getCredentials()
    /* 解不开的凭据单独留给失效提示，可用的才进下拉 */
    invalidCredentials.value = credentials.filter((credential) => credential.is_valid === false)
    authorizedPlatforms.value = credentials
      .filter((credential) => credential.is_valid !== false)
      .map(toPlatformOption)

    /* 列表变了之后，选中的平台可能已经不在了（用户回设置页删掉了）。
       留着这个值会让「下一步」以为平台已选，实际拿的是一个失效平台 */
    if (
      platform.value &&
      !authorizedPlatforms.value.some((option) => option.value === platform.value)
    ) {
      platform.value = ''
    }
  } catch (err) {
    /* 拉不到就当作没有授权，失败原因单独存一份给下面那行提示用 */
    authorizedPlatforms.value = []
    invalidCredentials.value = []
    platformsError.value = err instanceof Error && err.message ? err.message : '加载已授权平台失败'
  } finally {
    platformsLoading.value = false
  }
}

onMounted(() => {
  void loadAuthorizedPlatforms()
})

const selectedPlatformOption = computed(() =>
  authorizedPlatforms.value.find((option) => option.value === platform.value),
)

/* 选中平台是否已失效：列表拉回来就是坏的，或检测时远端 401/403 / 解密失败 */
const selectedPlatformExpired = computed(() => {
  if (!platform.value) return false
  if (authExpiredPlatform.value === platform.value) return true
  return invalidCredentials.value.some((credential) => credential.platform === platform.value)
})

/* 所有需要显示「重新授权」的平台：设置页列表里解不开的 + 运行时检测出失效的 */
const expiredCredentialPlatforms = computed(() => {
  const platforms: string[] = []
  for (const credential of invalidCredentials.value) {
    if (!platforms.includes(credential.platform)) platforms.push(credential.platform)
  }
  if (authExpiredPlatform.value && !platforms.includes(authExpiredPlatform.value)) {
    platforms.push(authExpiredPlatform.value)
  }
  return platforms
})

/* 「已连接账号：xxx」里的账号名：优先取授权列表，其次取刚授权成功带回来的 */
const selectedAccount = computed(() => {
  if (!platform.value) return ''
  if (selectedPlatformOption.value?.account) return selectedPlatformOption.value.account
  if (lastConnectedAccount.value?.platform === platform.value) {
    return lastConnectedAccount.value.username
  }
  return ''
})

/* 打开授权弹窗。preset + lock 用于「重新授权」；否则默认选第一个还没授权的平台 */
function openAuthModal(preset?: string, lock = false): void {
  if (locked.value) return

  const presetOption = PLATFORM_OPTIONS.find((option) => option.value === preset)
  if (presetOption) {
    authModalPlatform.value = presetOption.value
    authModalLock.value = lock
  } else {
    const firstFree = PLATFORM_OPTIONS.find(
      (option) => !authorizedPlatforms.value.some((item) => item.value === option.value),
    )
    const current = PLATFORM_OPTIONS.find((option) => option.value === platform.value)
    authModalPlatform.value = firstFree?.value ?? current?.value ?? 'github'
    authModalLock.value = false
  }
  authModalVisible.value = true
}

/* 弹窗保存并验证成功：刷新列表、自动选中刚授权的平台、清掉失效状态。
   只改平台和检查状态，项目名称 / Owner / Repo / 时区 / 说明等表单字段原样保留 */
async function handleAuthSaved(payload: { platform: PlatformId; username: string }): Promise<void> {
  const authedPlatform = payload.platform
  authModalVisible.value = false
  lastConnectedAccount.value = { platform: authedPlatform, username: payload.username }
  if (authExpiredPlatform.value === authedPlatform) {
    authExpiredPlatform.value = ''
  }
  errors.value.platform = ''
  submitError.value = ''
  /* 旧的检测失败结论（可能是授权失效导致的）作废，重新允许检测仓库 */
  resetExternalCheck()

  await loadAuthorizedPlatforms()
  if (authorizedPlatforms.value.some((option) => option.value === authedPlatform)) {
    platform.value = authedPlatform
  }
}

/* 下拉框的空值文案跟着状态走：读取中 / 失败 / 没有授权 / 请选择 */
const platformPlaceholder = computed(() => {
  if (platformsLoading.value) return '正在读取授权信息...'
  if (platformsError.value) return '授权列表加载失败'
  if (authorizedPlatforms.value.length === 0) return '暂未授权任何平台'
  return '请选择已授权平台'
})

/* ---------- 外部仓库探测（真实请求） ---------- */
/* 点击后请求 POST /api/projects/check-remote：后端用设置页保存的 Token
   真的访问所选平台的仓库接口（GitHub / GitLab / Gitee）。
   结果只有两种——成功带回默认分支，失败带回原因。
   这里不造任何结论：失败时右侧面板必须变红，不能摆一个假的「存在」 */
const isChecking = ref(false)
/* 成功时的仓库信息；null 表示还没成功检测过 */
const remoteResult = ref<CheckRemoteSuccess | null>(null)
/* 失败原因，后端原样带回（如「仓库不存在或 Token 无效」） */
const remoteError = ref('')
/* 「检测通过了没有」。模板和校验里多处要用，从成功结果推出来 */
const repoChecked = computed(() => remoteResult.value !== null)

/* 请求序号。用户可能在响应回来前又改了 Owner / Repo 或重新发起检测，
   旧请求的结果必须作废——否则慢的那次后到，会把已经不属于当前输入的
   仓库报成成功。只认最后一次发起的序号，不用 AbortController 也能兜住 */
let checkSeq = 0

/* 回到「没检测过」。适用于切接入方式、改 Owner / Repo 和组件卸载。
   序号一加，在途请求回来时会被识别为过期结果并丢弃 */
function resetExternalCheck(): void {
  checkSeq += 1
  isChecking.value = false
  remoteResult.value = null
  remoteError.value = ''
  /* 卡片底部那块红色说明是这次检测的结论，一起清掉 */
  checkError.value = ''
}

const AUTH_EXPIRED_MESSAGE = '平台授权已失效，请重新授权'

/* 标记当前平台授权失效：授权选择区和连接检查区都显示明确提示，
   并禁用「检测仓库」直到重新授权成功 */
function markAuthExpired(platformId: string): void {
  if (!platformId) return
  authExpiredPlatform.value = platformId
  remoteResult.value = null
  remoteError.value = AUTH_EXPIRED_MESSAGE
  checkError.value = AUTH_EXPIRED_MESSAGE
  if (!locked.value) form.value.branch = ''
}

/* ---------- 浏览本地文件夹 ---------- */
/* 由后端调起系统原生对话框（POST /api/system/browse-folder）：
   浏览器的安全沙箱拿不到本地目录的绝对路径，这件事纯前端做不了。

   请求会一直挂到用户选中目录或关掉系统窗口，期间 isBrowsing 把按钮
   锁住——再点一次会在桌面上叠出第二个对话框，而第一个还关不掉。 */
const isBrowsing = ref(false)

async function handleBrowse(): Promise<void> {
  if (locked.value || isBrowsing.value) return

  isBrowsing.value = true
  try {
    const result = await browseFolder()

    /* 取消：保留输入框里原来的值。用户是主动关掉窗口的，
       清空路径比什么都不做更让人意外 */
    if ('path' in result && result.path) {
      form.value.repoPath = result.path
      /* 上一次「路径必填」的红字已经过期，顺手清掉。
         连接检查结果不在这里复位：和手动输入路径一样，
         下一次点「下一步」时才整体重算 */
      errors.value.repoPath = ''
      submitError.value = ''
      /* 选完目录直接校验并加载真实分支列表，用户不用再点一下输入框失焦 */
      void loadLocalBranches()
    }
  } catch (err) {
    /* 403 / 409 / 501 / 500 的 message 都是后端写给用户看的中文，
       原样展示；只有网络层失败才落到兜底文案 */
    showToast({
      message: err instanceof Error && err.message ? err.message : '打开文件夹选择器失败',
      className: 'repo-check-toast',
    })
  } finally {
    isBrowsing.value = false
  }
}

/* ---------- 项目名称联动 ---------- */
/* 用户是否亲手改过项目名。改过就不再被仓库名覆盖——仓库是他为了
   换个目标才改的，名字可能是他特意起的。
   配合 autoFillingName：自动填充也会触发 form.name 的 watch，
   不打个标记就会被当成「用户改过」，下一次仓库名变化就不再联动了 */
const nameTouched = ref(false)
let autoFillingName = false

/* 同步触发：上面的赋值必须在 autoFillingName 还开着的时候被看到。
   默认的 pre 要等下一个 tick，那时标记已经收回了 */
watch(
  () => form.value.name,
  () => {
    if (autoFillingName) {
      autoFillingName = false
      return
    }
    nameTouched.value = true
  },
  { flush: 'sync' },
)

/* 仓库名有值、项目名又没被手改过时才联动。空的仓库名不清项目名：
   用户可能只是删掉旧的准备重打，这时候把名字一起清掉是在帮倒忙 */
watch(
  () => form.value.repoName,
  (repoName) => {
    if (sourceType.value !== 'external') return
    if (nameTouched.value) return

    const next = repoName.trim()
    if (!next || form.value.name === next) return

    autoFillingName = true
    form.value.name = next
    autoFillingName = false
  },
)

/* 选中平台后把账号名带进仓库所有者，省去用户看着下拉框再手敲一遍。
   只在所有者还是空的时候填：用户自己写过的（哪怕和账号名不同）不覆盖；
   平台被清空（切接入方式）时也什么都不做 */
watch(platform, (value) => {
  if (!value) return
  if (errors.value.platform) errors.value.platform = ''

  const selected = authorizedPlatforms.value.find((option) => option.value === value)
  if (!selected?.account) return
  if (form.value.repoOwner.trim()) return

  form.value.repoOwner = selected.account
})

/* 右侧详情和将来发给后端的完整仓库名。两段都有值才算数，
   只有一段时显示「未检测」，不拼一个缺了半边的 owner/ */
const fullRepoName = computed(() => {
  const owner = form.value.repoOwner.trim()
  const repo = form.value.repoName.trim()
  return owner && repo ? `${owner}/${repo}` : ''
})

async function handleCheckRepo(): Promise<void> {
  if (locked.value) return

  /* 没有平台就没有 Token 可用，后端也只会回 400。在这里先拦住，
     省一次请求也让提示更直接 */
  if (!platform.value) {
    showToast({
      message: '请先选择已授权平台',
      className: 'repo-check-toast',
    })
    return
  }

  /* 两段都填了才检测。拆成两个输入框之后没有「格式」可判：
     斜杠、协议、.git 后缀这些容易写错的部分已经从输入里消失了 */
  if (!form.value.repoOwner.trim() || !form.value.repoName.trim()) {
    showToast({
      message: '请填写完整的 Owner 和 Repo',
      className: 'repo-check-toast',
    })
    return
  }

  /* 连点：前一次还在等结果，不再发第二个请求 */
  if (isChecking.value) return

  /* 开始新一次检测。上一次的结论先收回：否则等待期间右边会同时
     写着「检测中」和上一次留下的绿点 / 红字 */
  const seq = ++checkSeq
  remoteResult.value = null
  remoteError.value = ''
  checkError.value = ''
  isChecking.value = true

  try {
    const result = await checkRemoteRepo({
      platform: platform.value,
      repo_owner: form.value.repoOwner.trim(),
      repo_name: form.value.repoName.trim(),
    })

    /* 过期结果：用户已经改了仓库或切走了。丢弃，连 isChecking 也不要
       动——那已经是下一次检测的状态了 */
    if (seq !== checkSeq) return

    if (result.ok) {
      if (authExpiredPlatform.value === platform.value) {
        authExpiredPlatform.value = ''
      }
      remoteResult.value = result
      /* 分支用远端真实的默认分支；可选列表也只用后端带回的真实分支。
         旧后端没带 branches 时至少保留已确认的默认分支，不摆假候选 */
      form.value.branch = result.default_branch

      /* 项目名兜底：用户把名字清空过的话，上面那个 watch 会因为
         nameTouched 不再联动。这里只在名字确实为空时填，不覆盖任何已有值，
         也不打 nameTouched——这仍然是自动填的，下次换仓库还该跟着变 */
      if (!form.value.name.trim()) {
        autoFillingName = true
        form.value.name = form.value.repoName.trim()
        autoFillingName = false
      }
    } else if (result.auth_failed) {
      /* 远端明确回 401 / 403：不是普通失败，按授权失效引导重新授权 */
      markAuthExpired(platform.value)
    } else {
      /* 后端说不行就是不行，原样展示它的原因（如「仓库不存在或 Token 无效」）。
         绝不在失败时摆出「存在」或任何绿色结论 */
      remoteError.value = result.error
      checkError.value = result.error
      /* 观察分支清空：上一次成功检测可能把它改成了那个仓库的默认分支，
         留着会让用户以为这次检测也读到了分支 */
      form.value.branch = ''
    }
  } catch (err) {
    if (seq !== checkSeq) return

    /* 保存的 Token 解不开（422 + CREDENTIAL_DECRYPT_FAILED）或远端
       401/403：按授权失效处理，不显示成普通检测失败 */
    const isAuthFailure =
      err instanceof ApiError &&
      (err.code === 'CREDENTIAL_DECRYPT_FAILED' ||
        err.status === 401 ||
        err.status === 403 ||
        (err.status === 400 && err.field === 'platform'))
    if (isAuthFailure) {
      markAuthExpired(platform.value)
      return
    }

    /* 请求本身失败（后端没起、500、网络断了）：同样是检测失败，
       不能静默吞掉，否则用户点完什么都没有 */
    const message = err instanceof Error && err.message ? err.message : '检测失败'
    remoteError.value = message
    checkError.value = message
    /* 和 ok: false 同样处理：这次没探到任何分支信息，别留着上次的 */
    form.value.branch = ''
  } finally {
    /* 只有最后一次发起的检测才有资格关掉「检测中」 */
    if (seq === checkSeq) isChecking.value = false
  }
}

/* 所有者或仓库名一改，上一次的检测结论就过期了：右边还绿着「存在」、
   项目名还是旧仓库的，用户却已经准备保存另一个仓库。
   这里只复位检测状态，不动项目名——那可能是用户刚改过的 */
watch(
  [() => form.value.repoOwner, () => form.value.repoName],
  () => {
    if (sourceType.value !== 'external') return
    if (isChecking.value || remoteResult.value || remoteError.value) {
      resetExternalCheck()
      /* 检测结论过期后远端分支列表也没了，清掉选中的分支避免提交一个
         没有真实来源的值 */
      if (!locked.value) form.value.branch = ''
    }
  },
  { flush: 'sync' },
)

/* 切换接入方式：清掉两种来源各自的临时数据，别把本地路径带进
   Owner / Repo 输入框。项目名保留——它是两种方式共用的字段，清掉反而
   要用户重填。连接检查的结果也一起复位，那些红点是上一种方式的结论 */
function switchSourceType(next: SourceType): void {
  if (next === sourceType.value || locked.value) return

  sourceType.value = next
  platform.value = ''
  form.value.repoPath = ''
  form.value.repoOwner = ''
  form.value.repoName = ''
  form.value.branch = ''
  form.value.description = ''
  errors.value = {
    name: '',
    repoPath: '',
    repoOwner: '',
    repoName: '',
    branch: '',
    timezone: '',
    platform: '',
  }
  submitError.value = ''
  connectSuccess.value = false
  resetLocalBranches()
  resetExternalCheck()
  resetCheck()
}

/* ---------- 观察分支 ---------- */
/* 本地分支来自 POST /api/projects/check 返回的真实 refs/heads/，
   外部分支来自 check-remote 返回的 branches。读取失败时列表为空 + 重试，
   绝不回退到硬编码候选 */
const localBranches = ref<string[]>([])
const localBranchesLoading = ref(false)
const localBranchesError = ref('')
/* 成功加载的是哪条路径；路径一变就作废 */
let loadedBranchPath = ''
let branchLoadSeq = 0
let branchLoadPromise: Promise<boolean> | null = null
let branchLoadPromisePath = ''
/* 上次分支列表加载时顺带做过的连接检查结果（路径 + 分支都相同才复用），
   避免点「下一步」时对同一条路径和分支重复请求一次 POST /check */
let lastLocalCheck: { path: string; branch: string; result: CheckRepoResult } | null = null

function resetLocalBranches(): void {
  branchLoadSeq += 1
  branchLoadPromise = null
  branchLoadPromisePath = ''
  localBranches.value = []
  localBranchesError.value = ''
  localBranchesLoading.value = false
  loadedBranchPath = ''
  lastLocalCheck = null
}

function pickDefaultBranch(branches: string[], currentBranch: string | null): string {
  if (currentBranch && branches.includes(currentBranch)) return currentBranch
  if (branches.includes(DEFAULT_BRANCH)) return DEFAULT_BRANCH
  return branches[0] ?? ''
}

async function loadLocalBranches(): Promise<boolean> {
  if (sourceType.value !== 'local' || locked.value) return false
  const path = form.value.repoPath.trim()
  if (!path) {
    resetLocalBranches()
    localBranchesError.value = '请先填写本地仓库路径'
    return false
  }
  if (branchLoadPromise && branchLoadPromisePath === path) {
    return branchLoadPromise
  }

  const seq = ++branchLoadSeq
  branchLoadPromisePath = path
  localBranchesLoading.value = true
  localBranchesError.value = ''

  const promise = (async (): Promise<boolean> => {
    try {
      const checkBranch = form.value.branch || DEFAULT_BRANCH
      const result = await checkProjectRepo({
        repoPath: path,
        branch: checkBranch,
      })
      if (seq !== branchLoadSeq) return false
      lastLocalCheck = { path, branch: checkBranch, result }

      if (!result.pathAccessible) {
        localBranches.value = []
        localBranchesError.value = '路径无效：路径不存在或无法访问'
        errors.value.repoPath = '路径无效：路径不存在或无法访问'
        loadedBranchPath = ''
        return false
      }
      if (!result.isGitRepo) {
        localBranches.value = []
        localBranchesError.value = '路径无效：不是有效的 Git 仓库'
        errors.value.repoPath = '路径无效：不是有效的 Git 仓库'
        loadedBranchPath = ''
        return false
      }

      const branches = (Array.isArray(result.branches) ? result.branches : []).filter(
        (name): name is string => typeof name === 'string' && name.trim() !== '',
      )
      if (branches.length === 0) {
        localBranches.value = []
        localBranchesError.value = '仓库中没有可用的本地分支'
        loadedBranchPath = ''
        return false
      }

      localBranches.value = branches
      loadedBranchPath = path
      localBranchesError.value = ''
      errors.value.branch = ''
      /* 已选分支在仓库里真实存在就保留；否则默认当前分支或 main */
      if (!branches.includes(form.value.branch)) {
        form.value.branch = pickDefaultBranch(branches, result.currentBranch)
      }
      return true
    } catch (err) {
      if (seq !== branchLoadSeq) return false
      localBranches.value = []
      localBranchesError.value =
        err instanceof Error && err.message ? err.message : '读取分支列表失败'
      loadedBranchPath = ''
      return false
    } finally {
      if (seq === branchLoadSeq) {
        localBranchesLoading.value = false
        branchLoadPromise = null
        branchLoadPromisePath = ''
      }
    }
  })()

  branchLoadPromise = promise
  return promise
}

function handleRepoPathBlur(): void {
  if (sourceType.value !== 'local' || locked.value) return
  if (form.value.repoPath.trim()) void loadLocalBranches()
}

/* 可选分支。锁定时（从第 2 步退回来）当前值也要放进选项，否则 select
   找不到匹配项会显示成空白 */
const branchOptions = computed(() => {
  let list: string[]
  if (sourceType.value === 'local') {
    list = localBranches.value
  } else if (remoteResult.value) {
    const remote = Array.isArray(remoteResult.value.branches) ? remoteResult.value.branches : []
    list = remote.length > 0 ? [...remote] : []
    if (!list.includes(remoteResult.value.default_branch)) {
      list.unshift(remoteResult.value.default_branch)
    }
  } else {
    list = []
  }
  if (locked.value && form.value.branch && !list.includes(form.value.branch)) {
    return [form.value.branch, ...list]
  }
  return list
})

const branchSelectDisabled = computed(() => {
  if (branchOptions.value.length === 0) return true
  if (sourceType.value === 'local') return localBranchesLoading.value
  return isChecking.value || !repoChecked.value
})

const branchPlaceholder = computed(() => {
  if (sourceType.value === 'local') {
    if (localBranchesLoading.value) return '正在读取仓库分支...'
    if (localBranchesError.value) return '分支读取失败'
    if (!form.value.repoPath.trim()) return '请先填写并校验仓库路径'
    return '请选择分支'
  }
  if (isChecking.value) return '正在检测仓库...'
  if (!repoChecked.value) return '请先检测仓库'
  return '请选择分支'
})

/* ---------- 表单校验 ---------- */
/* 校验提示，每个字段一条，空串表示通过。
   按字段存而不是存一个字符串数组：错误要显示在各自的输入框下面，
   数组只有一个顺序、对不回字段上去 */
interface FormErrors {
  name: string
  repoPath: string
  repoOwner: string
  repoName: string
  branch: string
  timezone: string
  platform: string
}

const errors = ref<FormErrors>({
  name: '',
  repoPath: '',
  repoOwner: '',
  repoName: '',
  branch: '',
  timezone: '',
  platform: '',
})

/* 后端返回规范化路径时静默同步输入框，不触发下面的「路径变了」复位
   （否则会把已选分支 / 已加载分支列表一起清掉） */
let syncingNormalizedPath = false

/* 本地仓库路径一变，旧的分支列表和选中分支全部作废。flush: 'sync'
   让 handleBrowse 赋值后能立刻接着 loadLocalBranches，不被异步 watch 回滚 */
watch(
  () => form.value.repoPath,
  () => {
    if (syncingNormalizedPath) return
    if (sourceType.value !== 'local' || locked.value) return
    resetLocalBranches()
    form.value.branch = ''
    errors.value.branch = ''
    errors.value.repoPath = ''
  },
  { flush: 'sync', immediate: true },
)

/* 用户重新选择分支时清掉上一次的分支红字 */
watch(
  () => form.value.branch,
  () => {
    if (errors.value.branch) errors.value.branch = ''
  },
)

/* 时区提示：合法时显示 UTC 偏移，非法时留空（错误文案由 errors.timezone 接管） */
const timezoneHint = computed(() =>
  isValidTimezone(form.value.timezone)
    ? formatTimezone(form.value.timezone.trim())
    : '请输入合法的 IANA 时区名，如 Asia/Shanghai',
)

/* 用户重新输入时清掉上一次的时区错误：提示位立刻回到偏移展示，
   而不是一直红着等下一次提交 */
watch(
  () => form.value.timezone,
  () => {
    if (errors.value.timezone) errors.value.timezone = ''
  },
)

/* 逐项校验，返回每个字段的提示文案。纯函数：不改 state，
   也不读 errors——「无错就清空」是下面那句整体赋值顺手做完的，
   不用再单独写一遍重置。

   本地用 repoPath（绝对路径），外部用 repoOwner + repoName 两段，
   两套字段只在各自的分支里出提示 */
function validate(): FormErrors {
  const repoPathMissing = !form.value.repoPath.trim()
  const isExternal = sourceType.value === 'external'

  /* 分支只能选真实列表里存在的值：本地列表读取失败/为空都要拦住，
     外部必须检测通过且所选分支在远端列表内 */
  let branchError = ''
  if (isExternal) {
    if (repoChecked.value && !branchOptions.value.includes(form.value.branch)) {
      branchError = '请选择远端仓库中存在的分支'
    }
  } else if (!repoPathMissing) {
    if (localBranchesLoading.value) branchError = '正在读取仓库分支'
    else if (localBranchesError.value) branchError = '分支列表读取失败，请点击重试'
    else if (!branchOptions.value.includes(form.value.branch)) {
      branchError = '请选择仓库中存在的分支'
    }
  }

  return {
    /* 带 trim：只有空格的名字不算填了。不 trim 的话 '   ' 能过校验，
       存进去就是个没有名字的项目 */
    name: form.value.name.trim() ? '' : '项目名称必填',
    repoPath: isExternal || !repoPathMissing ? '' : '本地仓库路径必填',
    repoOwner: isExternal && !form.value.repoOwner.trim() ? '仓库所有者必填' : '',
    repoName: isExternal && !form.value.repoName.trim() ? '仓库名必填' : '',
    branch: branchError,
    /* 空值也走这一条：提交前必须有一个合法时区 */
    timezone: isValidTimezone(form.value.timezone) ? '' : '项目时区不是合法的 IANA 时区名',
    /* 列表本身为空时下拉是禁用的，用户没法选；这里仍然给一句话，
       避免点「下一步」时只看到下拉在灰着、不知道该去哪儿授权。
       读取中不报「尚未授权」——那时还不知道有没有，按钮也已经灰着了 */
    platform:
      sourceType.value !== 'external'
        ? ''
        : platformsLoading.value
          ? '正在读取已授权平台'
          : platformsError.value
            ? '授权列表加载失败，请检查后端服务'
            : authorizedPlatforms.value.length === 0
              ? '尚未授权任何外部平台，请先授权后再检测仓库'
              : selectedPlatformExpired.value
                ? '平台授权已失效，请重新授权'
                : platform.value
                  ? ''
                  : '请选择已授权平台',
  }
}

/* 有没有任何一条错误。写成函数而不是在别处散着写 ||：
   将来加字段只用改 validate 和这里两处，判断的地方不用动 */
function hasError(list: FormErrors): boolean {
  return Object.values(list).some((message) => message !== '')
}

/* 提交中 / 提交失败。

   和上面那个 errors 分开存，因为两者来源不同：
   errors 是前端自己能判的（空没空），submitError 是后端告诉我们的
   （repoPath 已存在、服务没起）。混在一起的话，
   「下一次点击该不该清掉它」就说不清了 */

const submitting = ref(false)
const submitError = ref('')

/* 连接检查通过、项目也建好了。它管两件事：卡片底部那块说明变绿报信，
   以及按钮在切到第 2 步之前一直点不动——这 1.5 秒里再点一次，
   就会拿着同一个 repoPath 去建第二个项目，换回来一条「已存在」的红字 */
const connectSuccess = ref(false)

/* 底部提示框要不要变绿。本地模式认「项目已建成」，外部模式认
   「仓库检测通过」——两者都表示这一步已经通了，只是没真的落库 */
const noteSuccess = computed(
  () => connectSuccess.value || (sourceType.value === 'external' && repoChecked.value),
)

/* 正卡在上述那 1.5 秒里，还没切步骤 */
const advancing = ref(false)

/* 成功后停多久再切步骤。定成常量而不是把 1500 直接写在 setTimeout 里：
   这个值调的时候是「试着手感」，写在调用处得先翻到那一行才知道调的是它 */
const ADVANCE_DELAY = 1500

/* 切步骤的定时器句柄。存下来是为了组件卸载时清掉：回调抓着 form 和
   props，组件没了它照样会跑，属于典型的泄漏点 */
let advanceTimer: ReturnType<typeof setTimeout> | null = null

onBeforeUnmount(() => {
  if (advanceTimer !== null) {
    clearTimeout(advanceTimer)
    advanceTimer = null
  }
  /* 探测的定时器同理：回调里会改 form，组件没了它照样会跑 */
  resetExternalCheck()
})

/* 外部模式下「还差什么才能点下一步」，空串表示已经齐了。
   按钮是 disabled 的，点不动就发不出 Toast，所以这条原因直接显示在
   按钮左边那行提示里——用户不用点也知道缺的是哪一项。
   顺序按用户填写的先后排：先授权/选平台，再填路径，最后检测 */
const externalBlockReason = computed(() => {
  if (sourceType.value !== 'external') return ''

  if (platformsLoading.value) return '正在读取已授权平台...'
  if (platformsError.value) {
    return '授权列表加载失败，请检查后端服务或前往设置页重试'
  }
  if (authorizedPlatforms.value.length === 0) {
    return '尚未授权任何外部平台，请先授权后再检测仓库'
  }
  if (selectedPlatformExpired.value) return '平台授权已失效，请重新授权'
  if (!platform.value) return '请选择已授权平台'
  if (!selectedPlatformOption.value) return '所选平台未授权，请重新授权'
  if (!form.value.repoOwner.trim() || !form.value.repoName.trim()) {
    return '请填写完整的 Owner 和 Repo'
  }
  if (isChecking.value) return '正在检测仓库...'
  /* 检测失败后提示直接说原因：用户刚点过按钮，再让他「请先点击」是在
     装看不见。原因来自后端，不在这里改写 */
  if (remoteError.value) return `检测失败：${remoteError.value}`
  if (!repoChecked.value) return '请先点击「检测仓库」'
  return ''
})

/* 下一步能不能点。本地仓库保持原样：点下去时才做校验和后端连接检查，
   失败的红字钉在输入框下面；外部模式没有后端兜底，只能在前端把条件摆全 */
const canGoNext = computed(
  () => sourceType.value !== 'external' || externalBlockReason.value === '',
)

/* 卡片底部那一行提示。三个来源按优先级排：后端报的错最优先——
   它说的是「这次点击失败了」，盖过任何别的状态都不会错 */
const hintText = computed(() => {
  if (submitError.value) return submitError.value
  if (locked.value) return '项目已创建，修改请去设置页'
  if (sourceType.value === 'external') {
    /* 条件齐了才说「已连接」——没检测前什么都没查过 */
    return externalBlockReason.value || CONNECTED_NOTE
  }
  return '下一步设置里程碑和任务。'
})

/* 项目落库之后的共同收尾：说明框变绿报个信，停 1.5 秒再进第 2 步。
   立刻切走的话，右边那张卡片连同刚变绿的一行连一眼都来不及看，
   用户看到的只是「点了一下，页面变了」 */
function scheduleAdvance(projectId: number): void {
  connectSuccess.value = true
  advancing.value = true
  advanceTimer = setTimeout(() => {
    /* 先解锁再报信：万一外层没跟着切步骤（被别的地方挡住了），
       按钮也不该永远停在禁用上 */
    advancing.value = false
    advanceTimer = null
    emit('created', projectId)
  }, ADVANCE_DELAY)
}

/* 把 catch 到的错误落到界面上，返回给 Toast 用的文案。
   createProject 抛的是 ApiError，后端 400 带 field，这里按字段名分派
   （见 src/api/error.ts 与 server/src/routes/projects.ts）。

   认字段名而不是认中文文案：字段名是接口约定，
   「repoPath 已存在」这种句子改一个字，认文案的写法就静默失效了 */
function applySubmitError(err: unknown): string {
  /* 不是 Error 的兜底（比如 fetch 内部抛了个普通对象）：
     直接取 .message 会渲染出 "undefined" 给用户看 */
  const message = err instanceof Error && err.message ? err.message : '创建项目失败'

  if (err instanceof ApiError && err.field === 'name') {
    errors.value.name = err.message
    return err.message
  }
  if (err instanceof ApiError && err.field === 'timezone') {
    errors.value.timezone = err.message
    return err.message
  }
  if (err instanceof ApiError && err.field === 'repoPath') {
    /* 本地模式把它钉到路径输入框下面；外部模式没有这个输入框，
       底部提示和 Toast 是唯一能显示它的地方 */
    if (sourceType.value === 'local') {
      errors.value.repoPath = err.message
      return err.message
    }
    submitError.value = '该仓库已经添加过，请勿重复添加'
    return submitError.value
  }
  if (err instanceof ApiError && err.field === 'branch') {
    errors.value.branch = err.message
    return err.message
  }

  /* 其余（服务没起、网关错误、500、platform 未授权）改哪个框都没用，
     留在卡片底部的 submitError 里 */
  submitError.value = message
  return message
}

/* 本地仓库：先检查路径和分支，通过了才建项目。没通过就停在这里：
   继续往下走的话，右边那几行红点用户一眼都看不到就已经跳走了，
   而项目已经建出来——下次进这个页面才发现路径是坏的 */
async function saveLocalProject(): Promise<void> {
  submitting.value = true
  try {
    if (!(await runCheck())) {
      return
    }

    const project = await createProject({
      name: form.value.name.trim(),
      repoPath: form.value.repoPath.trim(),
      branch: form.value.branch,
      timezone: form.value.timezone.trim(),
      /* 空说明传 undefined 而不是空串：少传一个字段更贴近「用户没填」，
         后端两种情况都存 NULL，但这里不替它做转换 */
      description: form.value.description.trim() || undefined,
    })

    /* 回执展示后端规范化后的路径（如统一后的分隔符），不显示用户手写的
       原始写法；用标记跳过路径 watch，避免清掉已选分支 */
    if (project.repo_path) {
      syncingNormalizedPath = true
      form.value.repoPath = project.repo_path
      syncingNormalizedPath = false
    }

    scheduleAdvance(project.id)
  } catch (err) {
    applySubmitError(err)
  } finally {
    /* 放 finally 而不是成功分支里：失败路径必须把按钮解禁，
       否则用户改完路径也点不动。成功那条路上按钮由 advancing 继续管着 */
    submitting.value = false
  }
}

/* 外部托管平台：检测通过后建项目，并在同一次请求里写入平台绑定。
   三个绑定字段一起传，后端要么全部落库、要么整条 INSERT 失败——
   不会留下「项目建了、绑定没写」的半成品 */
async function saveExternalProject(): Promise<void> {
  const repoOwner = form.value.repoOwner.trim()
  const repoName = form.value.repoName.trim()

  submitting.value = true
  try {
    const project = await createProject({
      name: form.value.name.trim(),
      /* 外部项目的 repo_path 是带平台的完整仓库链接，后端也会按
         platform + owner + repo 重新生成；仍按同一工具函数传入，保证两边一致 */
      repoPath:
        buildExternalRepoUrl(platform.value, repoOwner, repoName) || `${repoOwner}/${repoName}`,
      branch: form.value.branch,
      timezone: form.value.timezone.trim(),
      description: form.value.description.trim() || undefined,
      platform: platform.value,
      repoOwner,
      repoName,
    })

    /* 第 4 步的成功回执读的是 form.repoPath。外部模式没有这个输入框，
       这里用后端落库后的完整仓库链接补上 */
    form.value.repoPath =
      project.repo_path ||
      buildExternalRepoUrl(platform.value, repoOwner, repoName) ||
      `${repoOwner}/${repoName}`

    scheduleAdvance(project.id)
  } catch (err) {
    /* 停留在当前页，除了底部那行提示再 Toast 一次：
       外部模式没有本地路径那种「哪里红了看哪里」的落点 */
    showToast({
      message: applySubmitError(err),
      className: 'repo-check-toast',
    })
  } finally {
    submitting.value = false
  }
}

async function handleNext(): Promise<void> {
  /* 退回来时项目已经在库里了：这一步没什么可做的，直接放行。
     重新检查说明不了新问题，重新创建则会撞上「路径已存在」的红字——
     而这次点击本意只是「继续往前走」 */
  if (props.projectId !== null) {
    emit('created', props.projectId)
    return
  }

  /* 本地模式：点「下一步」时先确保当前路径的分支列表已读取（用户可能
     没让输入框失焦，或上次读取失败正在重试）。读取失败就停下来，
     不拿空列表或硬编码分支去创建项目 */
  if (sourceType.value === 'local') {
    const path = form.value.repoPath.trim()
    if (path && (loadedBranchPath !== path || localBranchesError.value)) {
      await loadLocalBranches()
    }
  }

  /* 每次点击整体重算一次：用户把名字补上、路径还空着时，
     上次那两条会一起更新，不会留下已经作废的提示。
     上一次的提交错误也一并清掉——它对应的那次提交已经被新的取代了 */
  errors.value = validate()
  submitError.value = ''
  /* 上一轮的绿框也一起清掉：它说的是上一次创建，已经被这次点击取代了 */
  connectSuccess.value = false

  if (hasError(errors.value)) {
    return
  }

  if (sourceType.value === 'external') {
    /* 兜底：按钮已经按同样几条置灰了，这里再判一次。
       禁用态挡得住鼠标，挡不住脚本触发和将来别的入口。
       检测没通过就不建项目——存一条平台访问不到的记录没有意义 */
    const blocked = externalBlockReason.value
    if (blocked) {
      showToast({ message: blocked, className: 'repo-check-toast' })
      return
    }
    await saveExternalProject()
    return
  }

  await saveLocalProject()
}

/* ---------- 连接检查 ---------- */
/* 三项检查的键，取值就是后端返回体的字段名（server/src/routes/check.ts）。
   第四项「远端连接」不在里面：M1 没有对应的后端检查，它恒为「未检测」 */
type CheckKey = 'pathAccessible' | 'isGitRepo' | 'branchExists'

/* idle 是「还没查过」，和「查过了没通过」是两回事——两者都显示灰色系的话，
   用户会把没查过的当成查过。checking 是外部模式真实请求在途时的状态，
   蓝点、文案「检测中...」，只在外部那三项里出现 */
type CheckStatus = 'idle' | 'checking' | 'pass' | 'fail'

interface CheckState {
  status: CheckStatus
  /* 没通过时的一句话原因；通过和未检测时是空串。
     单独存一份而不是从 status 推：一项检查失败的原因将来不止一种 */
  message: string
}

/* 三项检查的初始状态。分两种：第一次进来是「未检测」，
   从第 2 步退回来时直接摆成通过。

   退回来这一档不重新请求：项目能建出来，说明当时那三项检查是过的，
   再查一遍无非两种结果——要么白跑一趟拿到同样的绿点，要么仓库被挪走了、
   卡片上冒出红点，而旁边那张表单还锁着、按钮还写着「下一步」，
   用户除了往前走没有别的选择。那个红点只会让他以为出了错 */
function initialChecks(): Record<CheckKey, CheckState> {
  const status: CheckStatus = props.projectId === null ? 'idle' : 'pass'
  return {
    pathAccessible: { status, message: '' },
    isGitRepo: { status, message: '' },
    branchExists: { status, message: '' },
  }
}

const checkResults = ref<Record<CheckKey, CheckState>>(initialChecks())

/* 检查没通过时的提示文案（多条用 \n 拼），空字符串表示没有失败。
   它同时就是「卡片底部那个框要不要变红」的开关 */
const checkError = ref('')

/* 卡片上四项的静态部分。key 缺省 = 后端没有这一项检查（目前只有远端连接） */
interface CheckItemConfig {
  key?: CheckKey
  label: string
  /* 通过 / 未通过两种文案随检查项各不相同（路径说「通过」、分支说「识别到」、
     远端说「启用」），两个变体都存下来，改的时候成对看得见。
     颜色不跟着文案走，只跟着 status */
  passText: string
  failText: string
  /* 第二行灰色详情取哪个表单值。不写就显示「未检测」。
     用枚举而不是回调函数：配置数组要能直接比较、直接看，回调会让这里
     多出一堆看不见的依赖。外部模式的仓库名 / platform 各有自己的
     取法（见 externalDetailOf），枚举值相同、来源不同 */
  detail?: 'repoPath' | 'branch' | 'platform'
  /* 没通过时给用户的一句话。

     写在前端，而不是直接用后端返回的 errors：那边给的是 git 的原文
     （"fatal: not a git repository (or any of the parent directories): .git"），
     既是英文，说的也是「这个路径不像仓库」，而不是「哪一项没通过」。
     界面上要的是后者。代价是同一件事有两处文案，后端改措辞时要一起看 */
  failReason: string
}

/* 本地仓库的三项检查（第四项「远端连接」没有后端检查，恒为未检测） */
const LOCAL_CHECK_ITEMS: CheckItemConfig[] = [
  {
    key: 'pathAccessible',
    label: '路径可访问',
    passText: '通过',
    failText: '未通过',
    failReason: '路径不存在或无法访问',
    detail: 'repoPath',
  },
  {
    key: 'isGitRepo',
    label: '有效 Git 仓库',
    passText: '通过',
    failText: '未通过',
    failReason: '不是 Git 仓库',
  },
  {
    key: 'branchExists',
    label: '当前分支',
    passText: '识别到',
    failText: '未识别',
    failReason: '分支不存在',
    detail: 'branch',
  },
  /* 两个文案先摆着：远端检查接上后端时，只要把 key 补上，
     亮起来的文案不用现想 */
  {
    label: '远端连接',
    passText: '启用',
    failText: '未启用',
    failReason: '',
  },
]

/* 外部托管平台的检查项。状态不再恒为「未检测」，而是推出来的：
   授权看全局授权列表，仓库和远端看这一次检测有没有成功（见 externalStatuses）。
   列出来是为了让右侧卡片的布局和本地模式一致，而不是在 external 模式下
   展示「路径可访问」这种本地仓库才有的概念 */
const EXTERNAL_CHECK_ITEMS: CheckItemConfig[] = [
  {
    label: '平台已授权',
    passText: '已授权',
    failText: '未授权',
    failReason: '尚未配置授权平台',
    detail: 'platform',
  },
  {
    label: '仓库可访问',
    passText: '存在',
    failText: '检测失败',
    failReason: '仓库不存在或无权限',
    detail: 'repoPath',
  },
  {
    label: '远端连接',
    passText: '正常',
    failText: '连接失败',
    failReason: '',
  },
]

/* 提示框的固定说明。检查没通过时整条被 checkError 换掉，
   创建成功时换成 SUCCESS_NOTE */
const DEFAULT_NOTE = '没有任何任务或里程碑信息时，系统仅采集 Git 状态，不做进度判断。'

const SUCCESS_NOTE = '连接成功，正在进入下一步...'

/* 外部模式的两句话：没检测时说明该点哪儿；检测通过后交代保存之后会发生
   什么。分开写而不是合并成一句，是因为前者是操作指引、后者是结果说明。
   一句都不提「Token」：token 存不存、怎么存是设置页的事，这里不打扰用户 */
const EXTERNAL_NOTE = '尚未检测：填写 Owner 和 Repo 后点击「检测仓库」。'

const CONNECTED_NOTE =
  '已连接外部托管平台。保存后，系统将只读拉取该仓库的 PR 与 CI 状态，不涉及本地代码。'

/* 按优先级取：报错最优先——它说的是「这次点击失败了」，
   盖过任何别的状态都不会错。checkError 和 connectSuccess 不会同时为真
   （失败路径在建项目之前就 return 了），顺序写出来只是不想留个「万一」 */
const noteText = computed(() => {
  if (checkError.value) return checkError.value
  if (connectSuccess.value) return SUCCESS_NOTE
  if (sourceType.value === 'external') {
    if (isChecking.value) return '正在连接平台检测，请稍候...'
    return repoChecked.value ? CONNECTED_NOTE : EXTERNAL_NOTE
  }
  return DEFAULT_NOTE
})

/* 模板里真正要渲染的一行。status / text / statusClass 都是推出来的，
   模板里就不再摆三元表达式了 */
interface CheckRow {
  label: string
  statusClass: string
  text: string
  detail: string
  /* 行内操作提示（外部模式：去授权 / 重新授权） */
  action?: { label: string; onClick: () => void }
}

/* 状态文字：查过之后才分通过 / 没通过，没查过一律「未检测」，
   在途时说明还在等 */
function textOf(item: CheckItemConfig, status: CheckStatus): string {
  if (status === 'idle') return '未检测'
  if (status === 'checking') return '检测中...'
  return status === 'pass' ? item.passText : item.failText
}

/* 本地模式的第二行灰色详情，显示的是「这一项检查的是哪个值」——
   取值对象由 item.detail 指明，没指的项显示「未检测」。
   原来这里写死了 C:/Users/xxx/repo 这个示例路径：接上真检查之后，
   一个假路径会和真结果并排显示，所以换成表单里实际填的那个 */
function detailOf(item: CheckItemConfig): string {
  if (item.detail === 'repoPath') return form.value.repoPath.trim() || '未检测'
  if (item.detail === 'branch') return form.value.branch || '未检测'
  return '未检测'
}

/* 外部模式第一项「平台已授权」的完整展示状态（文案 + 详情 + 操作提示）。
   未选择平台 / 平台未授权 / 授权失效都要说清楚，而不是笼统的「未检测」 */
const platformCheck = computed<{
  status: CheckStatus
  text: string
  detail: string
  action?: { label: string; onClick: () => void }
}>(() => {
  if (platformsLoading.value) {
    return { status: 'idle', text: '未检测', detail: '正在读取授权信息' }
  }

  if (platformsError.value) {
    return {
      status: 'idle',
      text: '未选择平台',
      detail: '授权列表加载失败，请重试',
      action: { label: '去授权', onClick: () => openAuthModal() },
    }
  }

  if (!platform.value) {
    const firstExpired = invalidCredentials.value[0]?.platform
    if (firstExpired) {
      return {
        status: 'idle',
        text: '未选择平台',
        detail: '平台授权已失效，请重新授权',
        action: { label: '重新授权', onClick: () => openAuthModal(firstExpired, true) },
      }
    }
    return {
      status: 'idle',
      text: '未选择平台',
      detail:
        authorizedPlatforms.value.length === 0
          ? '尚未授权任何外部平台'
          : '请选择已授权平台，或去授权',
      action: { label: '去授权', onClick: () => openAuthModal() },
    }
  }

  if (selectedPlatformExpired.value) {
    return {
      status: 'fail',
      text: '平台未授权',
      detail: '平台授权已失效，请重新授权',
      action: { label: '重新授权', onClick: () => openAuthModal(platform.value, true) },
    }
  }

  if (selectedPlatformOption.value) {
    return {
      status: 'pass',
      text: '已授权',
      detail: selectedPlatformOption.value.label,
    }
  }

  return {
    status: 'fail',
    text: '平台未授权',
    detail: '所选平台未授权',
    action: { label: '去授权', onClick: () => openAuthModal(platform.value, true) },
  }
})

/* 最近推送时间。后端给的是 UTC ISO（带 Z），添加项目时还没有「项目时区」
   可依，先按浏览器本地时区显示；项目建出来之后再按项目时区展示 */
function formatPushTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/* 外部模式的第二行详情。检测成功后显示远端真实信息，
   检测失败时显示后端原话——用户才知道是仓库名写错了还是 Token 不行。
   这里没有任何写死的「默认分支：main，最近提交：2 小时前」 */
function externalDetailOf(item: CheckItemConfig, status: CheckStatus): string {
  if (item.detail === 'repoPath') {
    if (status === 'pass' && remoteResult.value) {
      const push = remoteResult.value.recent_push
        ? `，最近推送：${formatPushTime(remoteResult.value.recent_push)}`
        : ''
      return `默认分支：${remoteResult.value.default_branch}${push}`
    }
    if (status === 'fail' && remoteError.value) return remoteError.value
    return fullRepoName.value || '未检测'
  }

  if (item.detail === 'platform') {
    if (platformsLoading.value) return '正在读取授权信息'
    if (!platform.value) {
      return authorizedPlatforms.value.length === 0 ? '未授权' : '未选择平台'
    }
    const selected = authorizedPlatforms.value.find((option) => option.value === platform.value)
    return selected?.label ?? '所选平台未授权'
  }

  if (status === 'pass') return '只读连接，不会修改仓库'
  if (status === 'fail') return '未能连接远端'
  if (status === 'checking') return '正在连接平台检测...'
  return '未检测'
}

const checkItems = computed<CheckRow[]>(() => {
  if (sourceType.value === 'external') {
    const first = platformCheck.value
    const repoStatus: CheckStatus = isChecking.value
      ? 'checking'
      : remoteResult.value
        ? 'pass'
        : remoteError.value
          ? 'fail'
          : 'idle'

    const [platformItem, repoItem, remoteItem] = EXTERNAL_CHECK_ITEMS as [
      CheckItemConfig,
      CheckItemConfig,
      CheckItemConfig,
    ]
    return [
      {
        label: platformItem.label,
        statusClass: first.status === 'idle' ? '' : `check-status--${first.status}`,
        text: first.text,
        detail: first.detail,
        ...(first.action ? { action: first.action } : {}),
      },
      {
        label: repoItem.label,
        statusClass: repoStatus === 'idle' ? '' : `check-status--${repoStatus}`,
        text: textOf(repoItem, repoStatus),
        detail: externalDetailOf(repoItem, repoStatus),
      },
      {
        label: remoteItem.label,
        statusClass: repoStatus === 'idle' ? '' : `check-status--${repoStatus}`,
        text: textOf(remoteItem, repoStatus),
        detail: externalDetailOf(remoteItem, repoStatus),
      },
    ]
  }

  return LOCAL_CHECK_ITEMS.map((item) => {
    /* 没有 key 的那一项（远端连接）恒为 idle。
       读 checkResults 要带 !：模板里那三行是写死的，但类型上 key 是可选的 */
    const status: CheckStatus = item.key ? checkResults.value[item.key].status : 'idle'

    return {
      label: item.label,
      /* idle 时给空串而不是 check-status--idle：灰色写在基类上，
         修饰类只留给「变了色」的那几档 */
      statusClass: status === 'idle' ? '' : `check-status--${status}`,
      text: textOf(item, status),
      detail: detailOf(item),
    }
  })
})

/* 把一次检查结果落到卡片上。按 LOCAL_CHECK_ITEMS 的顺序走，
   卡片上哪一项在前，错误就按哪个顺序列，两边不会错位。
   只有本地模式会走到这里（外部模式没有后端检查） */
function applyCheckResult(result: CheckRepoResult): void {
  const lines: string[] = []

  LOCAL_CHECK_ITEMS.forEach((item) => {
    if (!item.key) return

    const ok = result[item.key]
    checkResults.value[item.key] = {
      status: ok ? 'pass' : 'fail',
      message: ok ? '' : item.failReason,
    }
    if (!ok) {
      /* 「哪一项：为什么」— 光有后半句，三条错误摆在一起分不清是哪条 */
      lines.push(`${item.label}：${item.failReason}`)
    }
  })

  /* 三个字段全通过、后端却报了错误：说明后端加了前端还不认识的检查项。
     这种情况不能显示「全绿」，宁可把英文原文摆出来 */
  if (lines.length === 0 && result.errors.length > 0) {
    lines.push(...result.errors)
  }

  checkError.value = lines.join('\n')
}

/* 回到「未检测」。用在请求本身没成功的时候（服务没起、500），
   以及切换接入方式的时候：两种来源的检查项不一样，旧结论不能留着。
   那三项确实没被检测过，标红等于替后端编一个结论出来 */
function resetCheck(): void {
  LOCAL_CHECK_ITEMS.forEach((item) => {
    if (item.key) {
      checkResults.value[item.key] = { status: 'idle', message: '' }
    }
  })
  checkError.value = ''
}

/* 调一次连接检查，返回「能不能继续建项目」。请求失败也返回 false——
   查不出结果就不建，否则会建出一个路径是坏的项目。

   失败自己吞掉、写进 checkError，不往上传：外层那个 catch 是按
   err.field 分派的（把错误钉到输入框下面），而这里的失败要显示在右边
   这张卡片里。两条路混在一起，前端会拿着检查失败的字段名去标输入框 */
async function runCheck(): Promise<boolean> {
  const repoPath = form.value.repoPath.trim()
  const branch = form.value.branch

  /* 分支列表加载时刚对同一路径 + 同一分支做过检查：直接复用结果，
     不再发第二次请求。分支被用户改过或路径变了就走下面的真实请求 */
  const cached = lastLocalCheck
  if (cached && cached.path === repoPath && cached.branch === branch) {
    resetCheck()
    applyCheckResult(cached.result)
    if (!cached.result.pathAccessible) {
      errors.value.repoPath = '路径无效：路径不存在或无法访问'
    } else if (!cached.result.isGitRepo) {
      errors.value.repoPath = '路径无效：不是有效的 Git 仓库'
    } else if (!cached.result.branchExists) {
      errors.value.branch = '分支不存在：所选分支在仓库中不存在'
    }
    return checkError.value === ''
  }

  /* 先把上一轮的红点清掉：新结果还没回来，卡片不该留着上一次的结论 */
  resetCheck()

  try {
    const result = await checkProjectRepo({
      repoPath,
      branch,
    })
    applyCheckResult(result)
    /* 三类失败分别钉到对应字段：路径无效 / 分支不存在。提交前校验通过才允许
       建项目（铁律：不能保存不存在的观察分支） */
    if (!result.pathAccessible) {
      errors.value.repoPath = '路径无效：路径不存在或无法访问'
    } else if (!result.isGitRepo) {
      errors.value.repoPath = '路径无效：不是有效的 Git 仓库'
    } else if (!result.branchExists) {
      errors.value.branch = '分支不存在：所选分支在仓库中不存在'
    }
    return checkError.value === ''
  } catch (err) {
    /* 语法无效的路径（C:foo、相对路径）后端回 400 + field: repoPath，
       钉到路径输入框下面而不是只留在右侧卡片里 */
    if (err instanceof ApiError && err.field === 'repoPath') {
      errors.value.repoPath = err.message
      checkError.value = err.message
      return false
    }
    /* 不是 Error 的兜底（比如 fetch 内部抛了个普通对象）：
       直接取 .message 会渲染出 "undefined" 给用户看 */
    checkError.value = err instanceof Error && err.message ? err.message : '连接检查失败'
    return false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

$check-dot-size: 6px;
/* 圆点和状态文字之间的距离 */
$check-dot-gap: 6px;

/* ---------- 两栏区 ---------- */
/* 这个组件就是过渡动画作用的那一层（父级用 <transition> 包着它），
   所以根节点只能有一个：这里就是 .form-columns 本身 */
.form-columns {
  display: flex;
  gap: 16px;
  /* stretch 是 flex 的默认值，写出来是因为「两栏等高」是要求而不是巧合。
     右边只有几行、比左边矮，靠这一条拉齐到和左卡片一样高 */
  align-items: stretch;
}

/* ---------- 卡片 ---------- */
/* 白底 + 1px 边框 + 6px 圆角。第 2 / 3 / 4 步各有一份长得一样的简化版
   （那边只有标题和按钮），改这里的配色时记得一起看 */
.panel {
  display: flex;
  flex-direction: column;
  /* flex: 1 = 1 1 0%，两栏等宽 */
  flex: 1;
  /* 允许被内容挤压，否则长路径会把这一栏撑破、两栏不再等宽 */
  min-width: 0;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  /* 兜住圆角：内部元素是直角的，碰到圆角处会把它顶破。
     这里没问题是因为内容都没贴到底部，属于顺手加的一道保险 */
  overflow: hidden;
}

/* 48px 含底部 1px 分割线（全局 box-sizing: border-box）。
   注意 OverviewView 的 .card-header 是 44px，两处不一致——
   这里按需求给的 48px 走，要对齐的话改那边 */
.panel-header {
  display: flex;
  align-items: center;
  /* 不参与高度分配，固定 48px */
  flex: 0 0 auto;
  height: 48px;
  /* 左右 padding 与 .panel-body 一致，标题才和下方字段左对齐 */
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

/* 字段之间的间距由这里的 gap 给出，底部操作行和「说明」之间的间距
   也是同一条——所以那一行不用自己写 margin-top */
.panel-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
}

/* 卡片底部那一行：提示在左、主按钮在右 */
.panel-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 窄屏下提示文字会和按钮挤在一起，留一道底 */
  gap: 16px;
}

/* 这行提示的灰色比字段标签浅一档：它解释的是整张卡片，不是某个字段。
   同一个位置也用来显示提交失败的原因、以及「项目已创建」，
   只换颜色和文案——字号、行高、所在的那一行高度全都不变，所以不会跳 */
.panel-hint {
  /* p 默认有 margin */
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;

  /* 和 .field-error 同一个 $color-danger：字段级的校验错误和
     后端返回的错误在用户看来都是「这里有问题」，不该有两种红 */
  &--error {
    color: $color-danger;
  }
}

/* ---------- 表单字段 ---------- */
.field {
  display: flex;
  flex-direction: column;
  /* 4px 而不是 8px：加上下面那行 16px 的提示位之后，一个字段从
     「标签 + 输入框」变成三行，间距收紧一档才不至于把卡片拉长太多。
     四个字段都用这个值，标签和输入框之间的距离因此全页一致 */
  gap: 4px;
}

.field-label {
  font-size: 13px;
  color: $color-text-primary;
}

/* 标签和右侧的文字入口同一行 */
.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.platform-manage-link {
  font-size: 12px;
}

/* 授权选择区的空状态：一句明确提示 + 「立即授权」按钮 */
.auth-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: $color-bg-sidebar;
  border: 1px solid $color-border;
  border-radius: 6px;
}

.auth-empty-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-text-secondary;
}

.auth-empty-button {
  height: 32px;
}

/* 授权失效提示：红底细边，和普通字段校验错误区分开 */
.auth-alert {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  background: $color-danger-light;
  border: 1px solid rgba($color-danger, 0.4);
  border-radius: 6px;
}

.auth-alert-text {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-danger;
}

.auth-alert-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.auth-alert-button {
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: $color-danger;
  background: none;
  border: none;
  text-decoration: underline;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-danger;
    outline-offset: 2px;
  }

  &:disabled {
    color: $color-text-disabled;
    cursor: not-allowed;
  }
}

/* 必填星号。label 里星号前不写空格，间距全靠这条 margin——
   写在模板里的空格会被 Vue 的 blank 处理压掉，靠不住 */
.field-required {
  margin-left: 4px;
  color: $color-danger;
}

/* ---------- 接入方式切换 ---------- */
/* 两个选项等宽并排。用 border + 背景区分选中态，而不是只靠文字颜色：
   手机上颜色差一档不容易看出来，整块的底色变化更醒目 */
.source-switch {
  display: flex;
  gap: 8px;
}

.source-option {
  /* 平分宽度，文字长短不同也保持两块一样大 */
  flex: 1;
  height: 36px;
  /* button 默认用系统 UI 字体，中文会跟页面其他文字不一致 */
  font-family: inherit;
  font-size: 13px;
  color: $color-text-regular;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  /* 键盘 Tab 到按钮上时给一个明确的焦点框。鼠标点击不会触发它，
     所以桌面端外观不受影响 */
  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }

  &:disabled {
    color: $color-text-disabled;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 选中态。主色边框 + 浅主色底，和未选中的白底形成一整块的对比 */
.source-option--active {
  color: $color-primary;
  background: $color-primary-light;
  border-color: $color-primary;
  font-weight: 600;
}

/* ---------- 空状态提示 ---------- */
/* 和 .field-error 同高同字号，两者切换时下面的字段不会跳。
   颜色用次级灰而不是红：没授权不是填错，是还没配置 */
.field-hint {
  margin: 0;
  height: 16px;
  line-height: 16px;
  font-size: 12px;
  color: $color-text-secondary;
  white-space: nowrap;
  overflow: hidden;

  /* 时区校验失败时借用同一个提示位，只换颜色 */
  &--error {
    color: $color-danger;
  }
}

/* 整句做成按钮：点哪儿都能跳设置页，而不是只有后半句是链接。
   去掉 button 的默认外观，只保留文字和主轴色 */
.field-link {
  padding: 0;
  font: inherit;
  color: $color-primary;
  background: none;
  border: none;
  text-decoration: underline;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }
}

/* 空状态的跳转入口用次级灰：它说的是「还没配」，不是当前该做的动作。
   下划线保留，点得动的暗示还在 */
.field-link--muted {
  color: $color-text-secondary;
}

/* 字段下方的校验提示位。
   关键在高度是固定 16px 而不是「有内容才撑开」：出错和不出错占的位置
   一模一样，所以提示出现时下方内容一像素都不动，没有跳动。
   代价是这 16px 永远占着，卡片比不留提示位时净高 24px：
   两个必填字段各多出 4px 的 gap + 16px 的提示位（+32），
   另外两个没有提示位的字段 label 间距从 8px 收到 4px（−8） */
.field-error {
  /* p 默认有 margin；不清掉的话固定高度 16px 之外还会多出上下 1em，
     提示位就「撑高」了 */
  margin: 0;
  height: 16px;
  /* 12px 的字放在 16px 的格子里，行高跟着格子走，文字才不会顶着上沿 */
  line-height: 16px;
  font-size: 12px;
  /* 和 .field-required 同一个 $color-danger：星号说「这个必填」，
     这里说「为什么没通过」，同色才连得起来 */
  color: $color-danger;
  /* 万一将来文案变长，宁可靠固定高度把它裁掉，也不要折成两行
     顶破这 16px、把下面的字段推下去 */
  white-space: nowrap;
  overflow: hidden;
  /* 不用加左 margin：.field 是 flex 列、交叉轴 flex-start，
     提示和上面的 input 本来就同一条左边缘 */
}

/* 外部仓库的两栏（Owner / Repo）。不复用 .field-row：
   那个类里的 .field-control 规则是给「输入框 + 行内按钮」准备的，
   套到这一层会把输入框的 flex 主轴搞错。
   两栏各占一半；min-width: 0 允许被内容压窄，否则长 placeholder
   会把其中一栏撑得比另一半宽 */
.repo-split {
  display: flex;
  /* 两栏都有 label + input + 提示位，高度一致；用 flex-start 是为了
     将来一边多出一行时两栏各自贴顶，而不是互相拉齐 */
  align-items: flex-start;
  gap: 8px;

  > .field {
    flex: 1 1 0;
    min-width: 0;
  }
}

/* 检测按钮自己一行，左对齐 */
.repo-actions {
  display: flex;
}

/* 三个控件共用：两个 input、说明的 textarea、观察分支的 select。
   尺寸和边框只写这一处，四处的边框粗细因此不可能对不上。
   width: 100% 不靠 .field 的 align-items: stretch（那是默认值，
   哪天人给 .field 加个 align-items 就会塌），写死更稳。
   注意没有 appearance: none——select 的下拉箭头就靠浏览器原生那一个，
   自己画一个要连点击区域和键盘行为一起补回来 */
.field-control {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  /* 表单控件默认用系统 UI 字体，中文会和页面其余部分不一致 */
  font-family: inherit;
  font-size: 13px;
  color: $color-text-primary;
  border: 1px solid $color-border;
  border-radius: 6px;

  /* 退回来时表单是锁的（项目已经建出来了）。
     不加这一档的话，禁用的输入框和能编辑的长得一模一样，
     用户会先在框里改半天、再发现改不动 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 说明字段：多行文本，高度翻倍。
   padding 上下要另外给：单行 input 靠固定高度就能把字垂直居中，
   上下 padding 留 0 没问题；textarea 的第一行会直接顶在边框上 */
.field-control--tall {
  height: 72px;
  padding: 8px 12px;
}

/* 输入框 + 行内按钮并排的一行（本地「浏览」、外部「检测仓库」都用它）。
   align-items: center 现在是兜底不是必需——两边都是 36px，
   center 和 stretch 结果一样；留着是为了哪天某一侧高度变了
   仍能对齐中线，而不是把矮的那个拉变形 */
.field-row {
  display: flex;
  align-items: center;
  gap: 8px;

  /* 输入框吃掉剩余宽度。flex-basis 是 0%，会盖过 .field-control 上的
     width: 100%，不冲突；min-width: 0 是必需的——flex 项默认
     min-width: auto，输入框的固有宽度会有个一百多像素的下限，
     不放开的话它不肯被压窄，长路径下这一行会溢出 */
  .field-control {
    flex: 1;
    min-width: 0;
  }
}

/* 输入框旁边的行内按钮（「浏览」）。
   不套 .btn 基类：那套是 32px 高、左右 16px 内边距，为的是撑出一个
   独立按钮块。这里的按钮要和输入框一样高、边框一样细，共用的部分
   只剩「圆角 6px」，套上去反而要覆盖两处，不如单写。
   尺寸是照着 .field-control 来的：36px / 1px $color-border / 6px / 12px。
   两边必须一致——改输入框高度时记得同步改这里 */
.field-button {
  /* 不参与宽度分配，两个字不被压 */
  flex: 0 0 auto;
  height: 36px;
  padding: 0 12px;
  /* 表单控件默认用系统 UI 字体，中文会和页面其余部分不一致 */
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
  /* 显式写白色而不是 transparent：卡片就是白底，两者看起来一样，
     但写死能保证按钮不会透出后面万一变了的东西 */
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
  cursor: pointer;

  /* 和 .field-control:disabled 同一档：表单锁着，这个按钮也不可能有用 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 深蓝主按钮（外部模式的「检测仓库」）。尺寸和「浏览」完全一样，
   只换配色：两个按钮出现在同一种行里，高度、圆角、字号不该有差别 */
.field-button--primary {
  color: #fff;
  background: $color-primary;
  border-color: $color-primary;

  /* 检测在途：保留主色底、压暗表示点不动。
     灰掉会像「这个功能不可用」，和「正在查」是两回事。
     这里必须写在基类之后，两条选择器优先级相同，靠顺序取胜 */
  &:disabled {
    color: #fff;
    background: $color-primary;
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 连接检查 ---------- */
.check-list {
  /* ul 的浏览器默认值 */
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 一项 = 上面一行「标题 + 状态」，下面一行灰色详情。
   padding 上下 12px，所以两项之间隔着 24px、分割线正好落在中间 */
.check-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 16px;
  /* 第一项带「去授权 / 重新授权」操作时内容会略高，用 min-height 而不是固定高度 */
  min-height: 60px;

  /* 分割线只画在「有上一项」的项上：第一项没有，最后一项下面也不会有，
     不用再写 :last-child 去抵消 */
  & + & {
    border-top: 1px solid $color-border;
  }
}

/* 标题在左、状态在右。gap 是兜底：标签变长时状态块不会被标题顶上，
   两者之间至少留 8px */
.check-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 普通字重。这里不写 font-weight：全站没有加粗的正文基准，
   不写就是 normal，写 400 只是把同一个值重复一遍 */
.check-label {
  font-size: 13px;
  color: $color-text-primary;
}

/* 圆点 + 状态文字。颜色只在这一个类上给，圆点靠 currentColor 跟着走——
   状态一换，圆点和文字同时变色，不会出现只改了一处的情况。
   灰色写在基础规则上而不是加个 --idle 修饰类：未检测是默认态，
   修饰类只留给「查出了结果」的那两档，模板里也就是状态类给空串 */
.check-status {
  display: flex;
  align-items: center;
  /* 不参与收缩：标题再长也不该把状态挤变形 */
  flex: 0 0 auto;
  gap: $check-dot-gap;
  font-size: 12px;
  color: $color-text-secondary;
}

.check-status--pass {
  color: $color-success;
}

.check-status--fail {
  color: $color-danger;
}

/* 蓝点：外部仓库检测在途。和绿 / 红分开，用户一眼能看出系统还在等，
   而不是已经给出了结论 */
.check-status--checking {
  color: $color-primary;
}

.check-dot {
  flex: 0 0 auto;
  width: $check-dot-size;
  height: $check-dot-size;
  background: currentColor;
  border-radius: 50%;
}

/* 详情恒为灰色小字，和上面那行的状态无关——状态色现在只加在
   .check-status 上，这里本来不会被染到，写死颜色是为了不依赖那个前提。
   左边缘和标题对齐，不缩进 */
.check-detail {
  margin: 0;
  font-size: 12px;
  color: $color-text-secondary;
}

/* 详情和行内操作同一行：详情可收缩，操作不换行 */
.check-detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;

  .check-detail {
    min-width: 0;
  }
}

.check-action {
  flex: 0 0 auto;
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: $color-primary;
  background: none;
  border: none;
  text-decoration: underline;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }
}

/* 卡片最底部的说明：浅灰底的提示框 + 左侧一条竖线。
   底色、竖线、内边距和三种状态色（默认灰 / 没通过变红 / 创建成功变绿）
   都由 NoteTip 的 --panel / --error / --success 接管
   （见 components/common/NoteTip.vue）。这里只剩位置和断行。
   左右 16px 让提示框离开卡片边缘、露出卡片自己的圆角；
   下 16px 不给的话灰底会贴着卡片底边。 */
.check-note {
  margin: 12px 16px 16px;

  /* 多条失败原因是用 \n 拼成一个字符串传进来的，靠这一条才真的断行。
     不用把每条拆成一个 <p>：拆开就得给每条写间距，而这里
     pre-line 的换行间距正好是行高本身，和单个 <p> 里换行长得一样 */
  white-space: pre-line;
}

/* ---------- 按钮 ---------- */
/* 按钮基类。其他六个页面里各有一份同样的（scoped 样式不能跨文件复用），
   这里只用到 --primary 那一档——「取消」在容器里，用的是 --ghost */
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

  // 主色底、白字。边框不写 none 而写主色：--ghost 那档的 1px 边框还在，
  // 两档的外框尺寸就完全一样，换个档位按钮不会挪动一个像素
  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  // 提交期间。按钮还是那个按钮、还是那个位置，只是点不动了——
  // 光写 cursor 不够，不压暗的话它看着仍像能点
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
}

/* ---------- 窄屏（≤1200px） ---------- */
/* 「项目信息」和「连接检查」两张卡片改成上下排。1200px 以下每栏分不到
   570px，左边那四个字段开始被压成窄条；堆叠之后正好是「填完表单往下看
   检查结果」的顺序，比并排更顺。

   只在下面这一档里覆盖，上面的桌面样式一行没动 */
@media (max-width: $breakpoint-lg) {
  .form-columns {
    /* 主轴由横变竖。DOM 顺序本来就是「项目信息」在前，这里只改方向，
       不用调换两个 section 的位置 */
    flex-direction: column;
  }

  /* flex: 1 是横排时平分宽度的份数。竖排下它跑去分「高度」，
     两张卡片会按份数瓜分一个由内容撑开的容器，高度变成说不清的值，
     所以归零、各按自己的内容排 */
  .panel {
    flex: 0 0 auto;
    /* 横排时两栏等宽靠的是 flex: 1，竖排后它归零，宽度改由容器默认的
       align-items: stretch 拉满。这一条是把它写明——以后有人把容器改成
       align-items: flex-start 时，卡片宽度不至于悄悄缩成内容宽 */
    width: 100%;
  }

  /* 表单控件（input / select / textarea，36px）和「浏览」按钮的高度、
     以及两者之间 8px 的间距，本来就是窄屏要的值，这里不覆盖。
     36px 低于 CLAUDE.md 说的 44px 触控下限，但输入框点中之后走的是
     键盘，不是反复点按的按钮，保持 36px 更省竖向空间 */
}

/* ---------- 移动端（≤768px） ---------- */
@media (max-width: $breakpoint-md) {
  /* 接入方式是纯点按的切换按钮，按 CLAUDE.md 的触控下限放到 44px。
     两个并排仍然放得下：320px 视口下每个约 140px，六个字在 13px 字号下
     不到 90px */
  .source-option {
    height: 44px;
  }

  /* 「浏览」「检测仓库」都是纯点按按钮（输入框点中之后走键盘，不在此列），
     按 CLAUDE.md 的触控下限放到 44px。和同行的输入框不等高，
     但这一档本来就允许控件高度不同，手感优先。
     --primary 也带这个基类，两条不用分别写 */
  .field-button {
    height: 44px;
  }

  /* 移动端授权区的按钮 / 文字入口按触控下限放大，提示框允许换行 */
  .auth-empty {
    flex-wrap: wrap;
  }

  .auth-empty-button {
    height: 44px;
  }

  .platform-manage-link,
  .auth-alert-button,
  .check-action {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
}
</style>

<!-- 仓库路径为空时的提示。这一段不写 scoped：Toast 是 teleport 到 body 上的，
     scoped 选择器要求节点带本组件的 data-v 属性，弹到 body 上的那一块没有，
     永远匹配不上。类名带 repo-check 前缀，不会波及页面上的其他元素。
     （样式本身按需引入，见 script 顶部的 vant/es/toast/style） -->
<style lang="scss">
@use '@/styles/variables' as *;

/* 和 GitView / Step4Done 的 Toast 同一套外观：白底、细边框、主文字色。
   选择器写成 .van-toast.xxx（两个类）而不是单独的 .repo-check-toast：
   Vant 的 .van-toast 也是单类，谁覆盖谁取决于样式注入的先后，
   那样会在打包顺序变化时悄悄失效 */
.van-toast.repo-check-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};

  /* 默认是 88×88 的方块，这句提示塞进去要折行。
     改由文字撑开，只给一个上限：窄屏下不超过一屏宽减两侧留白 */
  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;
}
</style>
