<!--
  设置页「平台集成」Tab：账号级平台凭证（FR-13）。

  Token 存在 platform_credentials 表里，和当前项目无关，所以这一屏的
  加载 / 保存全部由本组件自己完成，不经过 SettingsView。
  样式全部 scoped，和「常规设置」互不影响。
-->

<template>
  <!-- 整屏一张卡片，不套两栏：授权列表本来就窄，再按 7:4.5 拆开，
       右边的表单会被压成一条 -->
  <section class="block credentials-card">
    <header class="card-header">
      <h2 class="card-title">平台账号授权</h2>
      <!-- 新增入口只在「还有没授权的平台」时出现：三个平台都授权过了，
           再点只会打开一个保存即覆盖的表单，不如不给 -->
      <button
        v-if="!credentialFormVisible && availablePlatforms.length > 0"
        type="button"
        class="btn btn--ghost"
        @click="startCreateCredential"
      >
        添加授权
      </button>
    </header>

    <div class="card-body">
      <div v-if="credentialsLoading" class="platform-state">正在读取授权…</div>

      <div v-else-if="credentialsError" class="platform-state platform-state--error">
        <span>读取授权失败：{{ credentialsError }}</span>
        <button type="button" class="text-button" @click="loadCredentials">重试</button>
      </div>

      <template v-else>
        <ul v-if="credentials.length > 0" class="credential-list">
          <!-- 一行 = 平台 / 账号名 / 状态标 / 操作。账号名由后端验证后写入，
               三个平台都支持。标签跟着账号名走：只有真拿到 username 才算
               「已授权」，没有账号名的老行只能是灰色的「未授权」——
               绿色标签是给人看的结论，不能对一行没验证过的数据也亮着 -->
          <li v-for="item in credentials" :key="item.id" class="credential-row">
            <div class="credential-identity">
              <span class="credential-platform">{{ platformLabel(item.platform) }}</span>
              <span class="credential-account">{{ item.account_name || '账号未验证' }}</span>
            </div>

            <!-- 凭据解不开时优先显示失效标记：哪怕账号名还在，这份密文
                 也已经不能用了，必须重新保存 Token -->
            <span
              v-if="item.is_valid === false"
              class="credential-badge credential-badge--invalid"
            >
              凭据已失效，请重新保存
            </span>
            <span v-else-if="item.account_name" class="credential-badge">已授权</span>
            <span v-else class="credential-badge credential-badge--muted">未授权</span>

            <div class="credential-actions">
              <button type="button" class="text-button" @click="startReauthCredential(item)">
                重新授权 / 更新 Token
              </button>
              <button
                type="button"
                class="text-button text-button--danger"
                :disabled="removingId === item.id"
                @click="removeCredential(item)"
              >
                {{ removingId === item.id ? '移除中…' : '移除' }}
              </button>
            </div>
          </li>
        </ul>

        <!-- 没有授权时直接展开表单：空页面上只剩一个「添加授权」按钮，
             用户还得再点一次才看到能填什么 -->
        <form v-if="credentialFormVisible" class="credential-form" @submit.prevent="handleCredentialSave">
          <div class="field">
            <label class="field-label" for="credential-platform">平台</label>
            <!-- 重新授权时锁住平台：这一次提交会覆盖该平台的那一行，
                 允许改选的话，用户以为在改 GitHub，实际新存了一个 GitLab -->
            <select
              id="credential-platform"
              v-model="credentialForm.platform"
              class="field-control"
              :disabled="credentialSaving || editingPlatform !== null"
            >
              <option v-for="option in PLATFORM_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </div>

          <!-- 没有「账号名」输入框：填什么都证明不了 Token 属于谁。
               保存后由后端请求远端拿真实 username 存进 account_name -->

          <div class="field">
            <label class="field-label" for="credential-token">Personal Access Token</label>
            <!-- 密码框 + autocomplete="new-password"：浏览器不拿它去填别的表单，
                 也不把值留在历史里 -->
            <input
              id="credential-token"
              v-model="credentialForm.token"
              class="field-control"
              type="password"
              placeholder="保存后不再显示"
              autocomplete="new-password"
              :disabled="credentialSaving"
            />
            <p class="field-hint">
              Token 加密保存在本机，不会显示在页面上，也不会进入发给 AI 的数据。
            </p>
          </div>

          <p v-if="credentialFormError" class="form-error" role="alert">
            {{ credentialFormError }}
          </p>

          <div class="form-actions">
            <button
              type="button"
              class="btn btn--ghost"
              :disabled="credentialSaving"
              @click="cancelCredentialForm"
            >
              取消
            </button>
            <!-- 保存期间按钮文案就是进度提示：这一趟要拿 Token 去问远端，
                 几秒没反应用户会以为没点上，容易重复提交 -->
            <button type="submit" class="btn btn--primary" :disabled="credentialSaving">
              {{
                credentialSaving
                  ? `正在向 ${platformLabel(credentialForm.platform)} 验证…`
                  : '保存并测试连接'
              }}
            </button>
          </div>
        </form>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { showToast } from 'vant'
import 'vant/es/toast/style/index'
import {
  deleteCredential,
  getCredentials,
  saveCredential,
  type PlatformCredential,
  type PlatformId,
} from '@/api/settings'

const PLATFORM_OPTIONS: { value: PlatformId; label: string }[] = [
  { value: 'github', label: 'GitHub' },
  { value: 'gitlab', label: 'GitLab' },
  { value: 'gitee', label: 'Gitee' },
]

/* 后端存的是英文枚举（铁律 10），界面在这里映射中文名。
   认不出的值原样显示，不吞掉——将来后端加了平台，界面至少看得见 */
function platformLabel(platform: string): string {
  return PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ?? platform
}

const credentials = ref<PlatformCredential[]>([])
const credentialsLoading = ref(true)
const credentialsError = ref('')

/* 表单显隐：没有授权时自动展开（见 loadCredentials），
   「重新授权」也从这里打开 */
const credentialFormVisible = ref(false)
/* 正在重新授权的平台；null 表示新增。用来锁住平台下拉——
   这一次提交会覆盖该平台那一行，允许改选就成了「悄悄新增另一个平台」 */
const editingPlatform = ref<PlatformId | null>(null)

const credentialForm = ref({
  platform: 'github' as PlatformId,
  token: '',
})
const credentialFormError = ref('')
const credentialSaving = ref(false)
const removingId = ref<number | null>(null)

/* 还没授权的平台：决定「添加授权」显不显示、新表单默认选哪个。
   三个都授权过就没什么可新增的了，只剩每行的「重新授权」 */
const availablePlatforms = computed(() =>
  PLATFORM_OPTIONS.filter(
    (option) => !credentials.value.some((item) => item.platform === option.value),
  ),
)

async function loadCredentials(): Promise<void> {
  credentialsLoading.value = true
  credentialsError.value = ''
  try {
    credentials.value = await getCredentials()
    /* 一条都没有就把表单摊开：空页面上只留一个「添加授权」按钮，
       用户还得再点一次才知道这里能填什么 */
    if (credentials.value.length === 0) {
      startCreateCredential()
    }
  } catch (err) {
    credentialsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    credentialsLoading.value = false
  }
}

function resetCredentialForm(platform: PlatformId): void {
  credentialForm.value = { platform, token: '' }
  credentialFormError.value = ''
  editingPlatform.value = null
  credentialFormVisible.value = true
}

function startCreateCredential(): void {
  /* 默认选第一个没授权的平台；全都授权过了（理论上按钮已隐藏）
     退回 github，保存就是覆盖它 */
  const firstFree = availablePlatforms.value[0]?.value ?? 'github'
  resetCredentialForm(firstFree)
}

function startReauthCredential(item: PlatformCredential): void {
  resetCredentialForm(item.platform)
  editingPlatform.value = item.platform
  /* 只带出平台。Token 后端只存密文，前端根本拿不到，必须重新粘一次；
     账号名也不用带——验证通过后由远端返回 */
}

function cancelCredentialForm(): void {
  credentialFormVisible.value = false
  editingPlatform.value = null
  /* 取消也把 Token 清掉：明文没有理由在内存里多留一份 */
  credentialForm.value.token = ''
  credentialFormError.value = ''
}

async function handleCredentialSave(): Promise<void> {
  if (credentialSaving.value) return

  const token = credentialForm.value.token.trim()
  if (!token) {
    credentialFormError.value = '请填写 Personal Access Token'
    return
  }

  credentialSaving.value = true
  credentialFormError.value = ''
  try {
    const platform = credentialForm.value.platform

    /* 保存接口自己就会拿 Token 去问远端，通过了才落库。
       不通过时 request() 抛 ApiError，走下面的 catch：红色 Toast 报
       「保存失败：Token 无效或已过期」，表单原地留着，列表不动。
       GitHub / GitLab / Gitee 都走同一条验证路径，前端不按平台分支 */
    const saved = await saveCredential({ platform, access_token: token })

    /* 没有账号名就等于没验证通过。后端现在对这种情况回 400，走到这里
       还缺 username 只可能是前后端版本不一致——不能先清表单再说
       「授权已保存」，那是在替一次失败的保存圆谎 */
    if (!saved.username) {
      showToast({
        message: '保存失败：Token 无效或无法获取账号信息，请检查。',
        className: 'settings-toast settings-toast--error',
        duration: 3000,
      })
      return
    }

    /* 先清 Token 再刷新：即使后面刷新列表失败，
       明文也不会留在表单状态里 */
    credentialForm.value.token = ''
    credentialFormVisible.value = false
    editingPlatform.value = null
    showToast({
      /* 账号名是后端从远端拿回来的，不是用户填的——
         「已绑定账号」这句话只有在真拿到 username 时才成立 */
      message: `授权成功！已绑定账号：${saved.username}`,
      className: 'settings-toast',
    })

    await loadCredentials()
  } catch (err) {
    /* 404/400 都在这里：后端 400 的 message 就是给用户看的原因
       （「Token 无效或已过期」），原样接在「保存失败：」后面；
       没配 ENCRYPTION_KEY、网络失败同样透出原因，不吞成一句「失败」。

       失败时停在表单里、Token 留着不动：重新粘一遍才能保存，
       清掉反而让用户再去找一次 Token。列表和 Toast 都不会显示成功 */
    showToast({
      message: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      className: 'settings-toast settings-toast--error',
      /* 失败信息比「已保存」需要更多时间读完，2 秒不够 */
      duration: 3000,
    })
  } finally {
    credentialSaving.value = false
  }
}

async function removeCredential(item: PlatformCredential): Promise<void> {
  if (removingId.value !== null) return

  /* 删掉就得重新输 Token，先确认一次。用浏览器原生 confirm：
     这一页没有别的地方需要对话框，不值得为它引一套弹窗组件 */
  const label = platformLabel(item.platform)
  if (!window.confirm(`移除 ${label} 授权？保存的 Token 会一并删除。`)) {
    return
  }

  removingId.value = item.id
  try {
    await deleteCredential(item.id)
    if (editingPlatform.value === item.platform) {
      cancelCredentialForm()
    }
    showToast({ message: '授权已移除', className: 'settings-toast' })
    await loadCredentials()
  } catch (err) {
    /* 删除失败不能写进 credentialsError：那会把整张列表换成错误页，
       用户刚点的那一行反而看不见了 */
    showToast({
      message: `移除失败：${err instanceof Error ? err.message : String(err)}`,
      className: 'settings-toast',
    })
  } finally {
    removingId.value = null
  }
}

/* 挂载就读一次：授权列表是全局的，不依赖当前项目。
   失败只影响这一屏，常规设置照常可用 */
void loadCredentials()
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

/* ---------- 卡片 ---------- */
/* 每张卡片 = 标题栏 + 内容区，白底 / 1px 边框 / 6px 圆角。
   这一屏只有一张卡：吃掉标题区和 Tab 栏之外的剩余高度，内容多了在卡片
   内容区里滚，整页不动 */
.block {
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

.credentials-card {
  flex: 1;
  min-height: 0;
}

/* ---------- 卡片标题栏 ---------- */
/* 48px 含底部那条 1px 分割线（全局 box-sizing: border-box） */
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
/* 左右内边距挂在这里，字段之间的分割线才能顶到卡片左右边缘；
   上下内边距交给直接子元素（每个 16px）。
   flex: 1 + overflow-y 让内容多于卡片高度时在这里滚 */
.card-body {
  flex: 1;
  min-height: 0;
  padding: 0 16px;
  overflow-y: auto;

  > * {
    padding: 16px 0;
  }

  > * + * {
    border-top: 1px solid $color-border;
  }
}

/* ---------- 按钮 ---------- */
/* 和页面标题栏的「保存更改」同一套外观 */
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

  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  &--ghost {
    color: $color-text-primary;
    background: $color-bg-page;
    border: 1px solid $color-border;
  }

  &--primary {
    color: $color-bg-page;
    background: $color-primary;
    border: 1px solid $color-primary;
  }
}

/* ---------- 字段 ---------- */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  display: block;
  color: $color-text-primary;
}

.field-hint {
  font-size: 12px;
  color: $color-text-secondary;
}

/* ---------- 控件 ---------- */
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

  /* 重新授权时平台下拉锁住：灰底表示「这里改不了」 */
  &:disabled {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    cursor: not-allowed;
  }
}

/* 下拉框的箭头。appearance: none 之后自己画，理由同常规设置里的控件 */
select.field-control {
  padding-right: 32px;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 5l3 3 3-3' stroke='%2386909c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 12px 12px;
  cursor: pointer;
}

/* ---------- 平台集成 ---------- */
/* 一行四项：平台名 / 账号名 / 绿标 / 操作。用 flex 而不是 grid：
   账号名长度不定，操作区靠 margin-left: auto 顶到右边 */
.credential-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.credential-row {
  display: flex;
  align-items: center;
  gap: 12px;

  /* 分割线只画在「有上一行」的行上 */
  & + & {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid $color-border;
  }
}

.credential-identity {
  display: flex;
  align-items: baseline;
  gap: 8px;
  /* 账号名过长时省略，不把右侧的操作区挤出去 */
  min-width: 0;
}

.credential-platform {
  font-size: 13px;
  font-weight: 600;
  color: $color-text-primary;
}

.credential-account {
  font-size: 13px;
  color: $color-text-secondary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 「已授权」绿标。浅绿底 + 深绿字 */
.credential-badge {
  flex: 0 0 auto;
  padding: 2px 8px;
  font-size: 12px;
  color: $color-success;
  background: rgba($color-success, 0.08);
  border: 1px solid rgba($color-success, 0.3);
  border-radius: 999px;

  /* 没有账号名的行：灰标「未授权」。灰是「这里没有结论」的颜色 */
  &--muted {
    color: $color-text-secondary;
    background: $color-bg-sidebar;
    border-color: $color-border;
  }

  /* 密文无法用当前 ENCRYPTION_KEY 解密：红标提示重新保存 Token */
  &--invalid {
    color: $color-danger;
    background: $color-danger-light;
    border-color: rgba($color-danger, 0.4);
  }
}

.credential-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 12px;
  /* 顶到最右边：平台名和账号名占多宽都无所谓 */
  margin-left: auto;
}

/* 行内文字按钮。不套 .btn：那套是 32px 的块，
   一行塞两个会让列表看起来像另一张表单 */
.text-button {
  padding: 0;
  font-family: inherit;
  font-size: 13px;
  color: $color-primary;
  background: none;
  border: none;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $color-primary;
    outline-offset: 2px;
  }

  &:disabled {
    color: $color-text-disabled;
    cursor: not-allowed;
  }

  /* 移除是破坏性操作，用红字和「重新授权」分开 */
  &--danger {
    color: $color-danger;

    &:disabled {
      color: $color-text-disabled;
    }
  }
}

/* 表单里的字段间距和卡片内其他字段组一致 */
.credential-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.platform-state {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  font-size: 13px;
  color: $color-text-secondary;

  &--error {
    color: $color-danger;
  }

  /* 错误态里那个「重试」回到主色，不跟着整行变红 */
  .text-button {
    color: $color-primary;
  }
}

.form-error {
  margin: 0;
  font-size: 12px;
  color: $color-danger;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ---------- 移动端（≤768px） ---------- */
@media (max-width: $breakpoint-md) {
  /* 一行放不下四项：绿标留在右侧，操作区换到第二行靠右。
     文字按钮按 CLAUDE.md 的触控下限放到 44px */
  .credential-row {
    flex-wrap: wrap;
  }

  .credential-identity {
    flex: 1 1 auto;
  }

  .credential-badge {
    margin-left: auto;
  }

  .credential-actions {
    width: 100%;
    justify-content: flex-end;

    .text-button {
      min-height: 44px;
      padding: 0 8px;
    }
  }
}
</style>

<!-- 平台授权的 Toast。这段不写 scoped：Toast 是 teleport 到 body 上的，
     scoped 选择器要求节点带本组件的 data-v 属性，弹出去的那一块没有。
     类名带 settings 前缀，不会波及页面上的其他元素 -->
<style lang="scss">
@use '@/styles/variables' as *;

/* 和 Step1Connect / GitView 的 Toast 同一套外观。选择器写两个类，
   理由同那边：Vant 的 .van-toast 也是单类，谁覆盖谁取决于注入顺序 */
.van-toast.settings-toast {
  --van-toast-background: #{$color-bg-page};
  --van-toast-text-color: #{$color-text-primary};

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

/* 保存失败：和成功提示同尺寸，只换配色。白底深字的提示用户容易
   扫一眼就当成「保存好了」，失败必须一眼能分辨。
   写在基础规则之后，同一优先级别下后者生效 */
.van-toast.settings-toast--error {
  --van-toast-background: #{$color-danger-light};
  --van-toast-text-color: #{$color-danger};

  width: max-content;
  max-width: min(300px, calc(100vw - 48px));
  min-height: 0;
  padding: 16px 20px;
  font-size: 13px;
  line-height: 1.5;
  color: $color-danger;
  background: $color-danger-light;
  border: 1px solid $color-danger;
  border-radius: 6px;
}
</style>
