import type { PlatformId } from '@/api/settings'

/* 平台枚举与界面名称的唯一来源：设置页、添加项目页的授权弹窗共用 */
export const PLATFORM_OPTIONS: { value: PlatformId; label: string }[] = [
  { value: 'github', label: 'GitHub' },
  { value: 'gitlab', label: 'GitLab' },
  { value: 'gitee', label: 'Gitee' },
]

/* 后端存的是英文枚举（铁律 10），界面在这里映射中文名。
   认不出的值原样显示，不吞掉——将来后端加了平台，界面至少看得见 */
export function platformLabel(platform: string): string {
  return PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ?? platform
}
