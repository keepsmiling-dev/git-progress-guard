<template>
  <!-- Commit / 未提交变更共用的文件明细列表。
       只管三列：路径、状态、增删行数；外层放在什么底色里由调用方决定，
       所以这里不写背景和圆角。 -->
  <ul class="file-list">
    <li v-for="file in files" :key="file.path" class="file-row">
      <span class="file-name">
        <VanIcon name="description-o" class="file-icon" aria-hidden="true" />
        <span class="file-path" :title="file.path">{{ file.path }}</span>
      </span>

      <span class="file-status" :class="`file-status--${file.status}`">
        {{ COMMIT_FILE_STATUS_TEXT[file.status] }}
      </span>

      <!-- 二进制文件 / 没有文本行变化的文件：后端给 0（未提交变更里还可能
           是 null），显示一个「—」。这类文件显示 +0 -0 会被误读成
           「真的统计过，只是没变」，而 — 明确表示这一列没有可展示的行数 -->
      <span v-if="hasNoLineStats(file)" class="file-lines file-lines--none">—</span>
      <span v-else class="file-lines">
        <span class="file-add">{{ additionText(file) }}</span>
        <span class="file-del">{{ deletionText(file) }}</span>
      </span>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { Icon as VanIcon } from 'vant'
import 'vant/es/icon/style/index'
import {
  COMMIT_FILE_STATUS_TEXT,
  type CommitFile,
} from '@/components/plan/commitFiles'

/* 只读展示，不持有状态：展开 / 收起由外层的 Commit 或工作区提示条决定 */
defineProps<{ files: CommitFile[] }>()

/* 两个方向都没有可展示的行数：二进制文件的 0/0、老快照读不到时的 null。
   只要有一边有真实行数，就仍然按 +X / -Y 排两列 */
function hasNoLineStats(file: CommitFile): boolean {
  return (
    (file.insertions === null || file.insertions === 0) &&
    (file.deletions === null || file.deletions === 0)
  )
}

/* 单边为 0 时同理：一个纯删除的文件不该显示 +0，
   那个 0 会被读成「新增了 0 行」而不是「这一列没有数据」 */
function additionText(file: CommitFile): string {
  return file.insertions === null || file.insertions === 0
    ? '—'
    : `+${file.insertions}`
}

function deletionText(file: CommitFile): string {
  return file.deletions === null || file.deletions === 0
    ? '—'
    : `-${file.deletions}`
}
</script>

<style scoped lang="scss">
@use '@/styles/variables' as *;

.file-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 三列：路径吃掉剩余宽度，状态和行数靠右。
   行数给固定宽度，几条路径长度不同时右侧数字仍然竖向对齐 */
.file-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 84px;
  align-items: center;
  gap: 12px;
  min-height: 30px;

  & + & {
    border-top: 1px solid $color-border;
  }
}

.file-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.file-icon {
  flex: 0 0 auto;
  font-size: 13px;
  color: $color-text-secondary;
}

/* 路径用等宽字体，斜杠和文件名扫起来更整齐；
   太长时省略，不把状态和行数挤到下一行 */
.file-path {
  min-width: 0;
  overflow: hidden;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  color: $color-text-primary;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 状态色块和 GitView 的工作区文件表同一套色：
   修改蓝、新增绿、删除红、重命名紫、未跟踪黄、兜底灰 */
.file-status {
  display: inline-block;
  padding: 1px 7px;
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  border-radius: 4px;

  &--modified {
    color: $color-primary;
    background: rgba($color-primary, 0.08);
  }

  &--added {
    color: $color-success;
    background: rgba($color-success, 0.1);
  }

  &--deleted {
    color: $color-danger;
    background: rgba($color-danger, 0.08);
  }

  &--renamed {
    color: $color-purple;
    background: rgba($color-purple, 0.08);
  }

  &--untracked {
    color: $color-warning;
    background: rgba($color-warning, 0.1);
  }

  &--changed {
    color: $color-text-regular;
    background: $color-hover-bg;
  }
}

/* +X / -Y。等宽 + 表格数字，多行并排时数字不会左右抖 */
.file-lines {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 没有行数可展示时只占一个「—」，仍然靠右对齐到行数列 */
.file-lines--none {
  color: $color-text-disabled;
}

.file-add {
  color: $color-success;
}

.file-del {
  color: $color-danger;
}

/* 窄屏：行数列收窄，路径仍然优先省略 */
@media (max-width: $breakpoint-md) {
  .file-row {
    grid-template-columns: minmax(0, 1fr) auto 72px;
    gap: 8px;
  }
}
</style>
