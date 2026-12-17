<template>
  <!-- 项目编辑弹窗。只改项目本身的配置，不碰计划 / 快照 / 报告。
       本地项目的仓库路径可编辑（二次确认 + 后端校验）；
       外部项目只读显示远端仓库链接，换仓库请删除后重建 -->
  <BaseDialog v-model="visible" title="编辑项目">
    <div class="edit-form">
      <!-- 项目名称 -->
      <div class="field">
        <label class="field-label" for="edit-project-name"
          >项目名称<span class="field-required">*</span></label
        >
        <input
          id="edit-project-name"
          v-model="form.name"
          class="field-control"
          type="text"
          placeholder="请输入项目名称"
        />
        <p class="field-error" role="alert">{{ errors.name }}</p>
      </div>

      <!-- 仓库路径：本地项目可编辑（带二次确认），外部项目只读显示远端链接。
           外部仓库绑定变化等同于换项目，页面上不提供修改入口 -->
      <div class="field">
        <label class="field-label" for="edit-project-repo-path"
          >仓库路径<span v-if="!isExternal" class="field-required">*</span></label
        >
        <template v-if="isExternal">
          <a
            v-if="externalRepoUrl"
            id="edit-project-repo-path"
            class="field-control field-control--readonly field-link"
            :href="externalRepoUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ externalRepoUrl }}
          </a>
          <!-- owner/repo 缺失或平台未知时回退显示 repo_path -->
          <input
            v-else
            id="edit-project-repo-path"
            class="field-control field-control--readonly"
            type="text"
            :value="form.repoPath"
            readonly
            aria-readonly="true"
          />
          <p class="field-hint">仓库绑定不可在这里修改，如需更换请删除项目后重建。</p>
        </template>
        <template v-else>
          <input
            id="edit-project-repo-path"
            v-model="form.repoPath"
            class="field-control"
            type="text"
            placeholder="例如 C:/Users/xxx/repo"
          />
          <p class="field-error" role="alert">{{ errors.repoPath }}</p>
        </template>
      </div>

      <!-- 观察分支。本地项目只读禁用：切换分支会让前后两次快照的 diff
           建立在两套不同的代码树上，而且本地采集不能 checkout（铁律 5）。
           外部平台走 API 拉 PR，不受本地工作区影响，允许从远端真实分支里选 -->
      <div class="field">
        <label class="field-label" for="edit-project-branch"
          >观察分支<span class="field-required">*</span></label
        >
        <template v-if="isExternal">
          <select
            id="edit-project-branch"
            v-model="form.branch"
            class="field-control"
            :disabled="
              saving || branchesLoading || branchesError !== '' || branchOptions.length === 0
            "
          >
            <option v-if="selectableBranches.length === 0" value="">
              {{ branchPlaceholder }}
            </option>
            <option v-for="name in selectableBranches" :key="name" :value="name">
              {{ name }}
            </option>
          </select>
          <p v-if="branchesLoading" class="field-hint">正在读取远端分支...</p>
          <p v-else-if="branchesError" class="field-hint field-hint--error">
            <button type="button" class="field-link-button" @click="loadBranches">
              {{ branchesError }}，点击重试
            </button>
          </p>
          <p class="field-error" role="alert">{{ errors.branch }}</p>
        </template>
        <template v-else>
          <input
            id="edit-project-branch"
            :value="form.branch"
            class="field-control field-control--readonly"
            type="text"
            disabled
            readonly
            aria-readonly="true"
          />
          <p class="field-hint">
            本地项目为保证历史快照可比性，不支持直接修改观察分支，如需切换请新建项目
          </p>
          <p class="field-error" role="alert">{{ errors.branch }}</p>
        </template>
      </div>

      <!-- 项目时区：常用值可下拉，允许手填其他 IANA 时区名 -->
      <div class="field">
        <label class="field-label" for="edit-project-timezone"
          >项目时区<span class="field-required">*</span></label
        >
        <input
          id="edit-project-timezone"
          v-model="form.timezone"
          class="field-control"
          type="text"
          list="edit-project-timezone-options"
          placeholder="Asia/Shanghai"
          autocomplete="off"
        />
        <datalist id="edit-project-timezone-options">
          <option v-for="zone in COMMON_TIMEZONES" :key="zone" :value="zone"></option>
        </datalist>
        <p class="field-hint" :class="{ 'field-hint--error': errors.timezone }" role="alert">
          {{ errors.timezone || timezoneHint }}
        </p>
      </div>

      <!-- 说明 -->
      <div class="field">
        <label class="field-label" for="edit-project-description">说明</label>
        <textarea
          id="edit-project-description"
          v-model="form.description"
          class="field-control field-control--tall"
          placeholder="选填"
        ></textarea>
      </div>

      <!-- 保存失败（非字段级）原因 -->
      <p v-if="generalError" class="form-error" role="alert">{{ generalError }}</p>
    </div>

    <template #footer>
      <button
        type="button"
        class="btn btn--ghost"
        :disabled="saving || checking || confirming"
        @click="close"
      >
        取消
      </button>
      <button
        type="button"
        class="btn btn--primary"
        :disabled="saving || checking || confirming"
        @click="handleSave"
      >
        {{ checking ? '校验中…' : saving ? '保存中…' : confirming ? '等待确认…' : '保存' }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { showConfirmDialog } from 'vant'
import 'vant/es/dialog/style/index'
import { updateProject, checkProjectRepo, getProjectBranches, type Project } from '@/api/projects'
import { ApiError } from '@/api/error'
import BaseDialog from '@/components/common/BaseDialog.vue'
import { COMMON_TIMEZONES, formatTimezone, isValidTimezone, DEFAULT_TIMEZONE } from '@/utils/cron'
import { externalRepoUrlOf } from '@/utils/externalRepo'

const props = defineProps<{
  /* 当前项目。父级用 v-if 控制挂载，每次打开都是一份新的表单 */
  project: Project
}>()

const emit = defineEmits<{
  /* 保存成功。父级负责更新本页数据和 store */
  saved: [project: Project]
}>()

const visible = defineModel<boolean>('modelValue', { required: true })

const isExternal = computed(() => props.project.external_platform !== null)

/* 外部仓库在平台上的页面地址。GitLab 目前只接了 gitlab.com 的 API，
   自建实例没有配置入口，所以按官方域名拼；Platform 未知或 owner/repo
   不全时返回空串，模板回退显示 repo_path */
const externalRepoUrl = computed(() => externalRepoUrlOf(props.project))

interface EditForm {
  name: string
  repoPath: string
  branch: string
  timezone: string
  description: string
}

/* 每次新建一份普通对象，字段全部是字符串，不存在和 project 共享引用的问题。
   repoPath 对外部项目只用于兜底展示（owner/repo 不全时显示原值） */
function createFormState(project: Project): EditForm {
  return {
    name: project.name,
    repoPath: project.repo_path,
    branch: project.branch,
    timezone: project.timezone || DEFAULT_TIMEZONE,
    description: project.description ?? '',
  }
}

/* 表单初值从项目行复制。保存时只提交这些字段，不碰 enabled / 定时配置 */
const form = ref<EditForm>(createFormState(props.project))

interface FormErrors {
  name: string
  repoPath: string
  branch: string
  timezone: string
}

const errors = ref<FormErrors>({
  name: '',
  repoPath: '',
  branch: '',
  timezone: '',
})

const generalError = ref('')
const saving = ref(false)
const checking = ref(false)
/* 修改本地仓库路径的二次确认在途。挡住重复点击，避免叠出两个确认框 */
const confirming = ref(false)

/* 外部项目的远端真实分支列表（GET /api/projects/:id/branches）。
   本地项目不需要这份列表：观察分支只读展示当前配置值 */
const branchOptions = ref<string[]>([])
const branchesLoading = ref(false)
const branchesError = ref('')
let branchLoadSeq = 0
let branchLoadInFlight: Promise<void> | null = null

function resetBranchState(): void {
  branchLoadSeq += 1
  branchLoadInFlight = null
  branchOptions.value = []
  branchesLoading.value = false
  branchesError.value = ''
}

function loadBranches(): Promise<void> {
  if (!isExternal.value) return Promise.resolve()
  if (branchLoadInFlight) return branchLoadInFlight

  const seq = ++branchLoadSeq
  branchesLoading.value = true
  branchesError.value = ''

  const run = (async () => {
    try {
      const result = await getProjectBranches(props.project.id)
      if (seq !== branchLoadSeq) return
      branchOptions.value = result.branches
      branchesError.value = ''
    } catch (err) {
      if (seq !== branchLoadSeq) return
      branchOptions.value = []
      branchesError.value = err instanceof Error && err.message ? err.message : '读取远端分支失败'
    } finally {
      if (seq === branchLoadSeq) {
        branchesLoading.value = false
        branchLoadInFlight = null
      }
    }
  })()

  branchLoadInFlight = run
  return run
}

/* 下拉选项：远端真实列表；当前保存的分支即使已不在远端列表里也保留一项，
   否则 select 找不到匹配项会显示空白，用户也看不出现在观察的是哪条 */
const selectableBranches = computed(() => {
  const list = [...branchOptions.value]
  if (form.value.branch && !list.includes(form.value.branch)) {
    list.unshift(form.value.branch)
  }
  return list
})

const branchPlaceholder = computed(() => {
  if (branchesLoading.value) return '正在读取远端分支...'
  if (branchesError.value) return '远端分支读取失败'
  return '请选择观察分支'
})

/* 把表单恢复成当前项目的数据，并清掉上一次留下的校验 / 后端错误。
   组件在关闭时不会卸载（v-model 只控制 BaseDialog 的显隐），
   所以必须在这里重置；否则第二次打开看到的是上一次输入的内容 */
function resetForm(): void {
  form.value = createFormState(props.project)
  errors.value = { name: '', repoPath: '', branch: '', timezone: '' }
  generalError.value = ''
  resetBranchState()
  if (isExternal.value) void loadBranches()
}

/* 每次打开都从项目行重新取值：取消过的编辑不应留到下一次 */
watch(
  () => visible.value,
  (open) => {
    if (open) resetForm()
  },
)

/* 父级在同一页面切换到另一个项目时组件实例还在，project 变了也要重置。
   只盯 id：同一项目的后台刷新不应覆盖用户正在输入的内容 */
watch(
  () => props.project.id,
  () => {
    if (visible.value) resetForm()
  },
)

const timezoneHint = computed(() =>
  isValidTimezone(form.value.timezone)
    ? formatTimezone(form.value.timezone.trim())
    : '请输入合法的 IANA 时区名，如 Asia/Shanghai',
)

/* 用户改了分支名就清掉上一次的后端错误：红字说的是旧值，
   继续留在新输入下面会让人误以为新值也有问题 */
watch(
  () => form.value.branch,
  () => {
    if (errors.value.branch) errors.value.branch = ''
  },
)

function validate(): boolean {
  errors.value = {
    name: form.value.name.trim() ? '' : '项目名称必填',
    repoPath: isExternal.value ? '' : form.value.repoPath.trim() ? '' : '仓库路径必填',
    branch: form.value.branch.trim() ? '' : '观察分支必填',
    timezone: isValidTimezone(form.value.timezone) ? '' : '项目时区不是合法的 IANA 时区名',
  }
  return Object.values(errors.value).every((message) => message === '')
}

function close(): void {
  visible.value = false
}

/* 前端判断「路径是否真的变了」的宽松比较：斜杠方向、重复 / 尾部斜杠
   不同但指向同一路径时不算变更，不弹二次确认，也不多发一次检查请求。
   后端落库前仍会用 path.resolve 做权威规范化 */
function isSameLocalPath(a: string, b: string): boolean {
  const normalize = (value: string): string =>
    value.trim().replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase()
  return normalize(a) === normalize(b)
}

/* 修改本地仓库路径的二次确认。返回 true 才继续保存。
   Vant 的确认框在用户点取消时 reject，这里统一吞掉当成「不修改」 */
async function confirmRepoPathChange(): Promise<boolean> {
  confirming.value = true
  try {
    await showConfirmDialog({
      title: '确认修改仓库路径？',
      message:
        '修改路径可能导致历史快照无法对比。如果您是想观察一个全新的项目，强烈建议点击‘取消’并新建项目。确定要修改吗？',
      confirmButtonText: '确定修改',
      cancelButtonText: '取消',
    })
    return true
  } catch {
    return false
  } finally {
    confirming.value = false
  }
}

async function handleSave(): Promise<void> {
  if (saving.value || checking.value || confirming.value) return

  generalError.value = ''
  if (!validate()) return

  const repoPath = form.value.repoPath.trim()
  const branch = form.value.branch.trim()
  const timezone = form.value.timezone.trim()
  const repoPathChanged = !isExternal.value && !isSameLocalPath(repoPath, props.project.repo_path)
  const branchChanged = branch !== props.project.branch

  /* 路径变更可能让历史快照失去可比性，必须先让用户明确确认。
     确认框放在连接检查之前：用户点了取消就不该再发任何请求 */
  if (repoPathChanged && !(await confirmRepoPathChange())) {
    return
  }

  /* 外部项目改分支时，保存前先确认所选分支在远端真实存在。
     列表还没读 / 上次读取失败时先重试读取；读取失败或列表里没有该分支
     就停在弹窗里显示红字，不发 PUT（后端也会再校验一次） */
  if (isExternal.value && branchChanged) {
    if (branchesLoading.value || branchesError.value || branchOptions.value.length === 0) {
      await loadBranches()
    }
    if (branchesError.value) {
      errors.value.branch = `校验远端分支失败：${branchesError.value}`
      return
    }
    if (!branchOptions.value.includes(branch)) {
      errors.value.branch = '该分支在远端不存在，请检查'
      return
    }
  }

  /* 路径或分支变了才做连接检查：没变时原配置已经用过，重复检查只会
     多一次请求，还会在仓库临时不可读时挡住一次本来合理的改名 */
  if (!isExternal.value && (repoPathChanged || branchChanged)) {
    checking.value = true
    try {
      const result = await checkProjectRepo({ repoPath, branch })
      if (!result.pathAccessible || !result.isGitRepo) {
        errors.value.repoPath = '路径无效：路径不存在或不是有效的 Git 仓库'
        return
      }
      if (!result.branchExists) {
        errors.value.branch = '分支不存在：该分支在仓库中不存在'
        return
      }
    } catch (err) {
      if (err instanceof ApiError && (err.field === 'repo_path' || err.field === 'repoPath')) {
        errors.value.repoPath = err.message
        return
      }
      generalError.value = err instanceof Error && err.message ? err.message : '仓库连接检查失败'
      return
    } finally {
      checking.value = false
    }
  }

  /* 空串说明表示清空，后端存 NULL */
  const patch: Partial<Project> = {
    name: form.value.name.trim(),
    branch,
    timezone,
    description: form.value.description.trim(),
  }
  /* 外部项目的 repo_path 是平台仓库完整链接（由平台 + owner + repo 决定），
     页面上只读显示，不随保存提交；本地项目仍然允许改路径 */
  if (!isExternal.value) {
    patch.repo_path = repoPath
  }

  saving.value = true
  try {
    const updated = await updateProject(props.project.id, patch)
    emit('saved', updated)
    visible.value = false
  } catch (err) {
    /* 按后端返回的 field 把错误钉到对应输入框；其余留在弹窗底部 */
    if (err instanceof ApiError) {
      if (err.field === 'repo_path' || err.field === 'repoPath') {
        errors.value.repoPath = err.message
        return
      }
      if (err.field === 'name') {
        errors.value.name = err.message
        return
      }
      if (err.field === 'branch') {
        errors.value.branch = err.message
        return
      }
      if (err.field === 'timezone') {
        errors.value.timezone = err.message
        return
      }
    }
    generalError.value = err instanceof Error && err.message ? err.message : '保存项目失败'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.edit-form {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  font-size: 13px;
  color: $color-text-primary;
}

.field-required {
  margin-left: 4px;
  color: $color-danger;
}

.field-control {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  font-family: inherit;
  font-size: 13px;
  color: $color-text-primary;
  background: $color-bg-page;
  border: 1px solid $color-border;
  border-radius: 6px;

  &:focus {
    border-color: $color-primary;
    outline: none;
  }
}

.field-control--tall {
  height: 72px;
  padding: 8px 12px;
  resize: vertical;
}

/* 只读的分支输入框：灰底表示不可编辑，悬停显示系统禁止光标
   （Windows / macOS 上就是红色禁止符号） */
.field-control--readonly {
  color: $color-text-secondary;
  background: $color-bg-sidebar;
  cursor: not-allowed;
}

/* 外部仓库链接：形态和只读输入框一致，但保留可点击的外观 */
.field-link {
  display: flex;
  align-items: center;
  color: $color-primary;
  text-decoration: none;
  cursor: pointer;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.field-error {
  margin: 0;
  min-height: 16px;
  line-height: 16px;
  font-size: 12px;
  color: $color-danger;
}

.field-hint {
  margin: 0;
  min-height: 16px;
  line-height: 16px;
  font-size: 12px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }
}

.field-link-button {
  padding: 0;
  font: inherit;
  color: inherit;
  background: none;
  border: none;
  text-decoration: underline;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }
}

.form-error {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: $color-danger;
}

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

  &--primary {
    color: #fff;
    background: $color-primary;
    border: 1px solid $color-primary;
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}
</style>
