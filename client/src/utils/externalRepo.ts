/* 外部托管平台仓库的标准 Web 地址。
   后端在 POST /api/projects 时也按同样规则生成并写入 projects.repo_path，
   这里供详情页 / 编辑弹窗 / 添加成功回执展示和跳转，避免各处手拼域名。
   平台未知或 owner / repo 不完整时返回空串，调用方回退显示原值 */
const EXTERNAL_REPO_ORIGINS: Record<string, string> = {
  github: 'https://github.com',
  gitee: 'https://gitee.com',
  gitlab: 'https://gitlab.com',
}

export function buildExternalRepoUrl(
  platform: string | null | undefined,
  owner: string | null | undefined,
  repo: string | null | undefined,
): string {
  if (!platform || !owner || !repo) return ''
  const origin = EXTERNAL_REPO_ORIGINS[platform]
  const cleanOwner = owner.trim()
  const cleanRepo = repo.trim()
  if (!origin || !cleanOwner || !cleanRepo) return ''
  return `${origin}/${cleanOwner}/${cleanRepo}`
}

/* 从项目行取外部仓库地址。绑定信息不全时退回 repo_path（迁移后的完整链接，
   或是老数据里的 owner/repo 原值），不拼一个点进去 404 的链接 */
export function externalRepoUrlOf(project: {
  external_platform: string | null
  repo_owner: string | null
  repo_name: string | null
  repo_path?: string
}): string {
  const url = buildExternalRepoUrl(project.external_platform, project.repo_owner, project.repo_name)
  if (url) return url
  const fallback = project.repo_path?.trim() ?? ''
  return /^https?:\/\//i.test(fallback) ? fallback : ''
}
