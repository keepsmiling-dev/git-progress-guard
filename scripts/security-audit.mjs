#!/usr/bin/env node
/**
 * 依赖安全审计闸门（只读，绝不修改依赖）。
 *
 * 为什么不用 `npm audit --audit-level=high` 直接当闸门：
 *   1. npm audit 本身没有 `--ignore` / `.nsprc`，无法对「上游无修复版本」的漏洞做定向豁免；
 *   2. 默认 registry（本机与 CI 常用的 npmmirror）没有实现 audit API，
 *      `npm audit` 会直接报 NOT_IMPLEMENTED 并以非 0 退出，属于误报阻断。
 *
 * 行为：
 *   - 调用 `npm audit --json` 读取依赖树（只读，不会写 package.json / lockfile）；
 *   - High / Critical 默认阻断，除非命中同目录的 `security-audit.allowlist.json`；
 *   - Moderate / Low 只打印报告，不阻断；
 *   - 审计命令本身失败（网络 / registry 不支持 / 输出无法解析）时 fail-closed，退出码 2。
 *
 * 退出码：0 通过；1 存在未豁免的 High/Critical；2 审计无法完成。
 *
 * 环境变量：NPM_AUDIT_REGISTRY 覆盖审计用的 registry（默认官方 registry，
 * 因为镜像站普遍不实现 /-/npm/v1/security/advisories/bulk）。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const REGISTRY = process.env.NPM_AUDIT_REGISTRY || 'https://registry.npmjs.org';
const ALLOWLIST_FILE = 'security-audit.allowlist.json';
const BLOCKING_LEVELS = new Set(['high', 'critical']);
const SEVERITY_ORDER = ['critical', 'high', 'moderate', 'low', 'info'];
const SEVERITY_LABEL = {
  critical: 'Critical',
  high: 'High',
  moderate: 'Moderate',
  low: 'Low',
  info: 'Info',
};

const cwd = process.cwd();
const pkgName = readPackageName(cwd);

function readPackageName(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).name || path.basename(dir);
  } catch {
    return path.basename(dir);
  }
}

function fail(message) {
  console.error(`\n[安全审计] ${message}`);
  process.exit(2);
}

function runNpmAudit() {
  const args = ['audit', '--json', `--registry=${REGISTRY}`];
  const result =
    process.platform === 'win32'
      ? spawnSync('npm', args, { cwd, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
      : spawnSync('npm', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

  if (result.error) fail(`无法执行 npm audit：${result.error.message}`);

  // npm audit 发现漏洞时退出码为 1，属正常，不能据此判定命令失败。
  const stdout = (result.stdout || '').trim();
  if (!stdout) {
    fail(`npm audit 没有输出。stderr：\n${(result.stderr || '').trim()}`);
  }

  try {
    return JSON.parse(stdout);
  } catch {
    const detail = (result.stderr || stdout).trim();
    if (/NOT_IMPLEMENTED|audit endpoint returned an error/i.test(detail)) {
      fail(
        `当前 registry（${REGISTRY}）不支持 npm audit 接口。\n` +
          '请设置 NPM_AUDIT_REGISTRY=https://registry.npmjs.org 后重试。',
      );
    }
    fail(`npm audit 输出无法解析为 JSON：\n${detail.slice(0, 2000)}`);
  }
}

function loadAllowlist(dir) {
  const file = path.join(dir, ALLOWLIST_FILE);
  if (!existsSync(file)) return { entries: [], errors: [] };

  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${ALLOWLIST_FILE} 不是合法 JSON：${error.message}`);
  }

  const raw = Array.isArray(doc) ? doc : Array.isArray(doc.allowlist) ? doc.allowlist : null;
  if (!raw) fail(`${ALLOWLIST_FILE} 格式错误：应为数组或 { "allowlist": [...] }。`);

  const entries = [];
  const errors = [];
  for (const [index, item] of raw.entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`第 ${index + 1} 项不是对象`);
      continue;
    }
    const id = typeof item.id === 'string' ? normalizeAdvisoryId(item.id) : '';
    const reason = typeof item.reason === 'string' ? item.reason.trim() : '';
    if (!id) errors.push(`第 ${index + 1} 项缺少 advisory id`);
    if (!reason) errors.push(`第 ${index + 1} 项（${item.id || '无 id'}）缺少 reason，豁免必须说明原因`);
    if (item.expires && Number.isNaN(Date.parse(item.expires))) {
      errors.push(`第 ${index + 1} 项 expires 不是合法日期`);
    }
    if (id && reason) {
      entries.push({
        id,
        package: item.package || '',
        reason,
        expires: item.expires || null,
      });
    }
  }
  return { entries, errors };
}

function normalizeAdvisoryId(value) {
  const trimmed = value.trim();
  if (/^GHSA-[a-z0-9-]+$/i.test(trimmed)) return trimmed.toUpperCase();
  // 兼容直接粘贴完整 advisory URL
  const match = trimmed.match(/(GHSA-[a-z0-9-]+)/i);
  return match ? match[1].toUpperCase() : trimmed;
}

function advisoryIdFromUrl(url) {
  if (typeof url !== 'string') return '';
  const match = url.match(/(GHSA-[a-z0-9-]+)/i);
  return match ? match[1].toUpperCase() : url;
}

function collectFindings(auditJson) {
  const vulnerabilities = auditJson.vulnerabilities || {};
  const memo = new Map();

  /**
   * 把一条漏洞条目归因到「根 advisory」：
   * 传递依赖的 via 里只有包名字符串（如 vite -> ['picomatch']），
   * 需要顺着引用链往下走到真正携带 advisory 的包，否则无法按 advisory 豁免。
   */
  function rootAdvisories(name, visiting = new Set()) {
    if (memo.has(name)) return memo.get(name);
    if (visiting.has(name)) return [];
    visiting.add(name);

    const vuln = vulnerabilities[name];
    if (!vuln) return [];
    const direct = (vuln.via || [])
      .filter((via) => via && typeof via === 'object')
      .map((via) => ({
        id: advisoryIdFromUrl(via.url),
        title: via.title || '',
        url: via.url || '',
        severity: via.severity || vuln.severity,
      }));

    const result = direct.length
      ? direct
      : (vuln.via || [])
          .filter((via) => typeof via === 'string')
          .flatMap((via) => rootAdvisories(via, visiting));

    // advisory 去重，保留首次出现的完整信息
    const unique = [...new Map(result.map((advisory) => [advisory.id, advisory])).values()];
    memo.set(name, unique);
    return unique;
  }

  const findings = [];
  for (const [name, vuln] of Object.entries(vulnerabilities)) {
    const advisories = rootAdvisories(name);
    findings.push({
      name,
      severity: vuln.severity,
      range: vuln.range || '',
      direct: Boolean(vuln.isDirect),
      advisories,
      // npm 会把子依赖的风险等级向上聚合。判定是否阻断时只看 High/Critical 级别的
      // advisory 本身，避免「moderate advisory 挂在 high 包上」被当阻断项。
      blockingAdvisories: advisories.filter((advisory) => BLOCKING_LEVELS.has(advisory.severity)),
      effects: vuln.effects || [],
      fixAvailable: vuln.fixAvailable,
    });
  }

  return findings;
}

function describeFix(fixAvailable) {
  if (fixAvailable === true) return '可修复（npm audit fix 范围内）';
  if (fixAvailable && typeof fixAvailable === 'object') {
    return `需升级到 ${fixAvailable.name}@${fixAvailable.version}${fixAvailable.isSemVerMajor ? '（major，需人工确认）' : ''}`;
  }
  return '暂无修复版本';
}

function main() {
  console.log(`\n=== 依赖安全审计：${pkgName} (${cwd}) ===`);
  console.log(`registry: ${REGISTRY}`);
  console.log('阻断阈值: High / Critical；Moderate / Low 仅报告\n');

  const audit = runNpmAudit();
  if (audit.error) fail(`npm audit 返回错误：${JSON.stringify(audit.error)}`);

  const counts = audit.metadata?.vulnerabilities || {};
  const summary = SEVERITY_ORDER.filter((level) => counts[level]).map(
    (level) => `${SEVERITY_LABEL[level]} ${counts[level]}`,
  );
  console.log(`统计: ${summary.length ? summary.join(' / ') : '无已知漏洞'}`);

  const findings = collectFindings(audit);
  const blocking = findings.filter((finding) => BLOCKING_LEVELS.has(finding.severity));

  const { entries, errors } = loadAllowlist(cwd);
  if (errors.length) {
    console.error(`\n[安全审计] ${ALLOWLIST_FILE} 存在问题，按失败处理：`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(2);
  }

  const today = new Date().toISOString().slice(0, 10);
  const activeAllowlist = new Map();
  for (const entry of entries) {
    if (entry.expires && entry.expires < today) {
      console.warn(`[豁免已过期] ${entry.id}（${entry.package}）expires=${entry.expires}，重新按阻断处理`);
      continue;
    }
    activeAllowlist.set(entry.id, entry);
  }

  // 豁免以 advisory 为单位：只要该 advisory 在清单里，依赖它的整条传递链一并豁免。
  const advisoryIdsInTree = new Set();
  for (const finding of blocking) {
    for (const advisory of finding.blockingAdvisories) advisoryIdsInTree.add(advisory.id);
  }

  const allowedAdvisories = [];
  const blockedAdvisories = [];
  for (const id of advisoryIdsInTree) {
    (activeAllowlist.has(id) ? allowedAdvisories : blockedAdvisories).push(id);
  }

  // 找不到任何 advisory 归因的 High 包按失败处理（fail-closed），避免静默放行。
  const blockedFindings = blocking.filter(
    (finding) =>
      finding.advisories.length === 0 ||
      finding.blockingAdvisories.some((advisory) => !activeAllowlist.has(advisory.id)),
  );

  if (blockedFindings.length) {
    console.error('\n[阻断] 以下 High/Critical 漏洞未在豁免清单中：');
    for (const finding of blockedFindings) {
      const tag = finding.direct ? '直接依赖' : '传递依赖';
      console.error(`  - ${finding.name} (${finding.severity}, ${tag}, 版本范围 ${finding.range})`);
      for (const advisory of finding.blockingAdvisories) {
        console.error(`      ${advisory.id}: ${advisory.title}`);
        console.error(`      ${advisory.url}`);
      }
      if (finding.advisories.length === 0) {
        console.error(`      由以下包引入：${finding.effects.join(', ') || '未知'}`);
      }
      console.error(`      修复建议：${describeFix(finding.fixAvailable)}`);
    }
  }

  if (allowedAdvisories.length) {
    console.log('\n[豁免] 已豁免的 advisory（来源：security-audit.allowlist.json）：');
    for (const id of allowedAdvisories) {
      const entry = activeAllowlist.get(id);
      console.log(`  - ${id}（${entry.package || '未标注包名'}）`);
      console.log(`      原因：${entry.reason}`);
      if (entry.expires) console.log(`      到期：${entry.expires}`);
    }
  }

  const nonBlocking = findings.filter(
    (finding) => !BLOCKING_LEVELS.has(finding.severity) && finding.severity !== 'info',
  );
  if (nonBlocking.length) {
    console.log('\n[报告] Moderate / Low（不阻断）：');
    for (const finding of nonBlocking) {
      const advisory = finding.advisories[0];
      const detail = advisory ? ` — ${advisory.id} ${advisory.title}` : '';
      console.log(`  - ${finding.name} (${finding.severity})${detail}`);
    }
  }

  if (blockedFindings.length) {
    console.error(
      `\n[安全审计] 失败：${blockedFindings.length} 个 High/Critical 漏洞未豁免（共 ${blockedAdvisories.length} 条 advisory）。`,
    );
    console.error('本项目策略为「只查不改」：不会自动修改依赖，请人工升级或补充带原因的豁免。');
    process.exit(1);
  }

  console.log(
    `\n[安全审计] 通过：无未豁免的 High/Critical 漏洞${
      allowedAdvisories.length ? `（${allowedAdvisories.length} 条 advisory 已豁免）` : ''
    }。`,
  );
  process.exit(0);
}

main();
