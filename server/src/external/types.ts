// 统一平台类型，避免多处重复
export type Platform = 'github' | 'gitlab' | 'gitee';

export interface EvidenceSource {
  platform: Platform;
  external_id: string;
  // 可选。约定：若 PR/Issue 内部已提供 url，此处留空，避免重复。
  external_url?: string;
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)
  fetched_at: string;
}

export interface ExternalPR {
  source: EvidenceSource;
  // 补充 PR 的展示信息
  number: number; // PR 编号，如 #123
  title: string;
  // 必须提供完整可点击链接，适配器不可留空。
  url: string;
  status: 'open' | 'merged' | 'closed';
  author: string;
  // 多检查结果取最差：failed > pending > success > none
  ci_status: 'success' | 'failed' | 'pending' | 'none';

  // 关键补充：时间字段，用于评估时间窗口和快照差异
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)
  created_at: string; // 创建时间
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)
  updated_at: string; // 最后更新时间
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)；未合并为 null
  // 不变式：status === 'merged' 等价于 merged_at !== null
  merged_at: string | null; // 合并时间
}

// 预留工单接口（本期不实现）
export interface ExternalIssue {
  source: EvidenceSource;
  number: number;
  title: string;
  url: string;
  status: 'open' | 'closed';
  author: string;
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)
  created_at: string;
  // 必须为 UTC ISO 8601 格式 (如 2026-11-16T08:00:00.000Z)
  updated_at: string;
}

export interface ConnectionResult {
  ok: boolean;
  // 成功时平台返回的真实账号名（GitHub / Gitee 取 login，GitLab 取 username）。
  // 设置页拿它存 account_name，不再让用户手填——手填的值无法证明
  // Token 属于谁，和「已授权」一样是假把戏
  username?: string;
  error?: string; // 失败时返回具体原因，如 "401 Unauthorized"
}

// 远端仓库的基本信息。五个字段和 GET /api/projects/check-remote 的响应
// 一一对应，三个平台都要填全——少一个前端就得按平台分支，
// 而分支逻辑正是这次用工厂函数要消掉的东西
export interface RepoInfo {
  // owner/repo，用平台返回的大小写（仓库的真实写法）
  full_name: string;
  html_url: string;
  // 默认分支名，添加项目时表单直接拿它当 branch 的初值
  default_branch: string;
  // 最后一次推送时间，UTC ISO 8601；空仓库还没推送过是 null
  recent_push: string | null;
  private: boolean;
}

export type RepoCheckResult =
  | ({ ok: true } & RepoInfo)
  | { ok: false; error: string };

export interface IExternalProvider {
  // 返回详细结果而不是简单的 boolean
  testConnection(): Promise<ConnectionResult>;
  // 探一次仓库：存在吗、有权限吗、默认分支是什么（不落库）
  checkRepo(owner: string, repo: string): Promise<RepoCheckResult>;
  fetchPullRequests(limit: number): Promise<ExternalPR[]>;
  // 预留后续扩展
  // fetchIssues(limit: number): Promise<ExternalIssue[]>;
}
