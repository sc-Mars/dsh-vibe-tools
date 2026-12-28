#!/usr/bin/env node
/**
 * dsh-vibe-tools 发布命令包 —— 零第三方依赖（Node >= 18）。
 *
 * 用法：
 *   node scripts/release/release.mjs preflight [--plugin <目录名>] [--version <X.Y.Z>]
 *   node scripts/release/release.mjs prepare   --plugin <目录名> --version <X.Y.Z> [--notes-file <md>] [--apply]
 *   node scripts/release/release.mjs commit    --plugin <目录名> --version <X.Y.Z> [--message <msg>] [--apply] [--push]
 *   node scripts/release/release.mjs verify    --plugin <目录名> [--version <X.Y.Z>] [--dist-tag latest|next]
 *
 * 约定：
 *   - 所有会写文件或执行 git 写操作的子命令默认 dry-run：只打印计划与 diff；
 *     显式传 --apply 才真正落盘/提交/打 tag。
 *   - commit 的 push 默认只打印命令 `git push origin main --tags`；
 *     只有同时传 --apply 与 --push 才执行推送。
 *   - tag 一律为附注 tag `<plugin_dir>-v<X.Y.Z>`，指向代码提交；
 *     index.json 收录另起一条 chore 提交，tag 不指向 index 提交。
 *   - 不做 GitHub Release；npm 发布由 .github/workflows/publish.yml 走
 *     OIDC Trusted Publishing（--provenance --access public），本地不存 token。
 *   - verify 退出码：0=一致；1=不一致/失败；2=外部状态待核实（如 npm 超时）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(HERE, '..', '..');
export const NPM_REGISTRY = 'https://registry.npmjs.org';

export const EXIT_OK = 0;
export const EXIT_FAIL = 1;
export const EXIT_UNVERIFIED = 2;

const NUMERIC = '(?:0|[1-9]\\d*)';
const PRERELEASE_PART = `(?:${NUMERIC}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
const SEMVER_RE = new RegExp(
  `^(${NUMERIC})\\.(${NUMERIC})\\.(${NUMERIC})(?:-(${PRERELEASE_PART}(?:\\.${PRERELEASE_PART})*))?(?:\\+([0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?$`,
);
const TAG_RE = new RegExp(
  `^(dsh-.+)-v(${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-${PRERELEASE_PART}(?:\\.${PRERELEASE_PART})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?)$`,
);
const COMMIT_RE = /^[0-9a-f]{40}$/;

export const HELP = `dsh-vibe-tools 发布命令包（默认 dry-run，显式 --apply 才写文件/执行 git 写操作）

子命令：
  preflight   发布前检查：仓库自检、单测、版本一致性、工作树与远端 tag
  prepare     升 package.json / 补 CHANGELOG / 更新 README（默认打印 diff）
  commit      提交代码 → 打附注 tag → 追加 index.json → chore 提交（默认打印计划）
  verify      核对远端 tag peeled commit、index/README 同步与 npm 状态

常用参数：
  --plugin <目录名>     插件目录名（= npm 包名；preflight 可省略做全仓检查）
  --version <X.Y.Z>     目标版本（prepare/commit 必填；verify 默认取 package.json）
  --apply               真正写文件或执行 git commit/tag（默认 false = dry-run）
  --push                commit 时执行 git push origin main --tags（需同时 --apply）
  --repo-root <路径>    仓库根（默认脚本所在仓库）
  --notes-file <文件>   prepare 时写入 CHANGELOG 的变更说明（Markdown 列表）
  --message <文本>      commit 的代码提交信息（默认 feat(<plugin>): 发布 v<version>）
  --before <ref>        preflight 时传给 check-readme-sync 的推送前提交
  --allow-dirty         preflight 允许已跟踪文件有未提交改动
  --dist-tag <name>     verify 时要求该 dist-tag 指向目标版本
  --json                输出 JSON
`;

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

export function stripV(value) {
  return String(value ?? '').trim().replace(/^v/i, '');
}

export function isExactSemver(value) {
  return SEMVER_RE.test(String(value ?? '').trim());
}

export function parseSemver(value) {
  const text = String(value ?? '').trim();
  const m = SEMVER_RE.exec(text);
  if (!m) return null;
  const [, major, minor, patch, prerelease = '', build = ''] = m;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    prerelease: prerelease ? prerelease.split('.') : [],
    build: build ? build.split('.') : [],
  };
}

function comparePrerelease(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const na = /^\d+$/.test(a[i]);
    const nb = /^\d+$/.test(b[i]);
    if (na && nb) {
      const diff = Number(a[i]) - Number(b[i]);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (a[i] !== b[i]) {
      return a[i] > b[i] ? 1 : -1;
    }
  }
  return 0;
}

export function compareSemver(left, right) {
  const a = parseSemver(stripV(left));
  const b = parseSemver(stripV(right));
  if (!a || !b) throw new Error(`无法比较非法 SemVer：${left} / ${right}`);
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

export function buildTagName(plugin, version) {
  return `${plugin}-v${stripV(version)}`;
}

export function parseTagName(tag) {
  const m = TAG_RE.exec(String(tag ?? '').trim());
  if (!m) return null;
  return { plugin: m[1], version: m[2] };
}

export function isValidTagName(tag) {
  const text = String(tag ?? '');
  if (!text || /[\u0000-\u0020\u007f~^:?*[\\]/u.test(text)) return false;
  if (text.includes('..') || text.includes('@{') || text.startsWith('/') || text.endsWith('/') || text.endsWith('.')) return false;
  return text.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
}

export function todayDate(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mentionsVersion(text, version) {
  const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![0-9A-Za-z.\\-])${escaped}(?![0-9A-Za-z.\\-])`).test(text);
}

export function parseArgs(argv = []) {
  const args = {
    command: '',
    plugin: '',
    version: '',
    apply: false,
    repoRoot: DEFAULT_ROOT,
    notesFile: '',
    message: '',
    push: false,
    before: '',
    allowDirty: false,
    distTag: '',
    timeoutMs: 10000,
    json: false,
    help: false,
  };
  const take = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`参数 ${flag} 缺少值`);
    return argv[i + 1];
  };
  let i = 0;
  if (argv[0] && !argv[0].startsWith('--')) {
    args.command = argv[0];
    i = 1;
  }
  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--plugin') {
      args.plugin = take(i, arg);
      i += 1;
    } else if (arg === '--version') {
      args.version = take(i, arg);
      i += 1;
    } else if (arg === '--apply') {
      args.apply = true;
    } else if (arg === '--repo-root') {
      args.repoRoot = path.resolve(take(i, arg));
      i += 1;
    } else if (arg === '--notes-file') {
      args.notesFile = path.resolve(take(i, arg));
      i += 1;
    } else if (arg === '--message') {
      args.message = take(i, arg);
      i += 1;
    } else if (arg === '--push') {
      args.push = true;
    } else if (arg === '--before') {
      args.before = take(i, arg);
      i += 1;
    } else if (arg === '--allow-dirty') {
      args.allowDirty = true;
    } else if (arg === '--dist-tag') {
      args.distTag = take(i, arg);
      i += 1;
    } else if (arg === '--timeout') {
      const value = Number(take(i, arg));
      if (!Number.isFinite(value) || value <= 0) throw new Error('--timeout 必须是正数（毫秒）');
      args.timeoutMs = value;
      i += 1;
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return args;
}

export function git(repoRoot, args, { timeoutMs = 30000, allowFailure = false } = {}) {
  const result = spawnSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) {
    if (allowFailure) return { ok: false, stdout: result.stdout || '', stderr: result.stderr || '', reason: result.error.message };
    throw new Error(`git ${args.join(' ')} 失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = `${result.stderr || result.stdout || ''}`.trim();
    if (allowFailure) return { ok: false, status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', reason: detail || `exit ${result.status}` };
    throw new Error(`git ${args.join(' ')} 失败（exit ${result.status}）：${detail}`);
  }
  return { ok: true, status: 0, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function summarize(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return '无输出';
  const fails = lines.filter((line) => line.startsWith('FAIL'));
  const picked = fails.length ? fails.slice(0, 4) : lines.slice(-3);
  return picked.join(' | ').slice(0, 600);
}

export function normalizeRepoUrl(remoteUrl) {
  const raw = String(remoteUrl || '').trim();
  if (!raw) return '';
  const normalizeHost = (host) => (host.toLowerCase() === 'ssh.github.com' ? 'github.com' : host);
  let m = /^https?:\/\/([^/]+)\/(.+?)(?:\.git)?\/?$/i.exec(raw);
  if (m) return `https://${normalizeHost(m[1])}/${m[2]}`;
  m = /^(?:ssh:\/\/)?(?:[^@/]+@)?([^:/]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/i.exec(raw);
  if (m) return `https://${normalizeHost(m[1])}/${m[2]}`;
  return '';
}

export function resolveRepoUrl(repoRoot, pluginEntry) {
  const candidates = [
    pluginEntry?.repository?.url,
    pluginEntry?.homepage,
    ...(Array.isArray(pluginEntry?.versions) ? pluginEntry.versions.map((v) => v?.source?.url) : []),
  ];
  for (const candidate of candidates) {
    const normalized = normalizeRepoUrl(candidate);
    if (normalized) return normalized;
  }
  const remote = git(repoRoot, ['remote', 'get-url', 'origin'], { allowFailure: true });
  if (remote.ok) {
    const normalized = normalizeRepoUrl(remote.stdout.trim());
    if (normalized) return normalized;
  }
  throw new Error('无法确定仓库 HTTPS 地址（index.json 条目与 git remote 都没有）');
}

// ---------------------------------------------------------------------------
// index.json
// ---------------------------------------------------------------------------

export function readIndexFile(repoRoot) {
  const file = path.join(repoRoot, 'index.json');
  if (!existsSync(file)) throw new Error('缺少根 index.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`index.json 解析失败：${error.message}`);
  }
}

export function findIndexPlugin(index, name) {
  const plugins = Array.isArray(index?.plugins) ? index.plugins : [];
  return plugins.find((entry) => entry && entry.name === name) || null;
}

export function findIndexVersion(pluginEntry, version) {
  const target = stripV(version);
  const versions = Array.isArray(pluginEntry?.versions) ? pluginEntry.versions : [];
  return versions.find((entry) => entry && stripV(entry.version) === target) || null;
}

export function buildIndexVersionEntry({ plugin, version, commit, url, publishTimestamp }) {
  if (!COMMIT_RE.test(String(commit || ''))) throw new Error('source.commit 必须是 40 位小写十六进制 SHA');
  const timestamp = Math.floor(Number(publishTimestamp));
  if (!Number.isInteger(timestamp) || timestamp < 0 || timestamp >= 1e11) throw new Error('publishTimestamp 必须是 Unix 秒整数');
  return {
    version: stripV(version),
    publishTimestamp: timestamp,
    source: { type: 'git', url, commit, path: plugin },
  };
}

export function appendIndexVersion(index, plugin, entry) {
  const clone = JSON.parse(JSON.stringify(index));
  if (!Array.isArray(clone.plugins)) throw new Error('index.json 缺少 plugins 数组');
  const target = clone.plugins.find((item) => item && item.name === plugin);
  if (!target) throw new Error(`index.json 缺少插件条目 ${plugin}，请先补 plugins[] 基础条目`);
  if (!Array.isArray(target.versions)) target.versions = [];
  if (target.versions.some((item) => item && stripV(item.version) === stripV(entry.version))) {
    throw new Error(`index.json 已收录 ${plugin}@${entry.version}，拒绝覆盖或重复追加`);
  }
  target.versions.push(entry);
  return clone;
}

// ---------------------------------------------------------------------------
// CHANGELOG / README / diff
// ---------------------------------------------------------------------------

export function changelogTopVersion(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (!heading) continue;
    const label = heading[1].replace(/^\[|\]$/g, '').trim();
    if (!label || /^(unreleased|未发布)$/i.test(label)) continue;
    const m = /v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/.exec(label);
    if (m) return m[1];
  }
  return '';
}

export function planChangelogUpdate(text, { version, date, notes = '' }) {
  const v = stripV(version);
  const original = String(text ?? '');
  const lines = original.split(/\r?\n/);
  if (lines.some((line) => /^##\s+/.test(line) && mentionsVersion(line, v))) {
    return { changed: false, text: original, reason: 'changelog-already-has-version' };
  }
  const body = String(notes || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    .map((line) => (line.startsWith('- ') ? line : `- ${line}`));
  if (body.length === 0) body.push('- （待补充变更说明）');
  const block = [`## ${v} — ${date}`, '', ...body, ''];
  const firstH2 = lines.findIndex((line) => /^##\s+/.test(line));
  let out;
  if (firstH2 !== -1) {
    out = [...lines.slice(0, firstH2), ...block, ...lines.slice(firstH2)];
  } else {
    const firstContent = lines.findIndex((line) => line.trim() !== '');
    if (firstContent === -1) out = [...block];
    else out = [...lines.slice(0, firstContent + 1), '', ...block, ...lines.slice(firstContent + 1)];
  }
  return { changed: true, text: `${out.join('\n').replace(/\n*$/, '')}\n` };
}

export function planReadmeUpdate(text, { plugin, oldVersion, newVersion, date }) {
  const lines = String(text ?? '').split(/\r?\n/);
  const rowIndex = lines.findIndex((line) => line.trim().startsWith('|') && (line.includes(`(${plugin}/)`) || line.includes(`(${plugin})`)));
  if (rowIndex === -1) throw new Error(`README.md 工具一览缺少 ${plugin} 的行`);
  const newV = `v${stripV(newVersion)}`;
  const oldV = oldVersion ? `v${stripV(oldVersion)}` : '';
  let row = lines[rowIndex];
  if (oldV && row.includes(oldV)) row = row.replace(oldV, newV);
  else if (/v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.test(row)) row = row.replace(/v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/, newV);
  else throw new Error(`README.md 工具一览 ${plugin} 行没有可替换的版本号`);
  const updated = [...lines];
  updated[rowIndex] = row;

  const headingIndex = updated.findIndex((line) => /^##\s+最近更新\s*$/.test(line.trim()));
  const entry = `- ${date}：${plugin} ${newV} 发布`;
  if (headingIndex === -1) {
    const base = updated.join('\n').replace(/\n*$/, '');
    return { changed: true, text: `${base}\n\n## 最近更新\n\n${entry}\n` };
  }
  let end = updated.length;
  for (let i = headingIndex + 1; i < updated.length; i += 1) {
    if (/^##\s+/.test(updated[i])) {
      end = i;
      break;
    }
  }
  const section = updated.slice(headingIndex + 1, end);
  const entries = section.filter((line) => /^-\s+/.test(line.trim()));
  const others = section.filter((line) => line.trim() && !/^-\s+/.test(line.trim()));
  const kept = [entry, ...entries.filter((line) => line.trim() !== entry)].slice(0, 5);
  const newSection = [...others, '', ...kept, ...(end < updated.length ? [''] : [])];
  const out = [...updated.slice(0, headingIndex + 1), ...newSection, ...updated.slice(end)];
  return { changed: true, text: `${out.join('\n').replace(/\n*$/, '')}\n` };
}

export function bumpPackageVersionText(text, version) {
  const obj = JSON.parse(text);
  obj.version = stripV(version);
  const trailing = String(text).endsWith('\n') ? '\n' : '';
  return JSON.stringify(obj, null, 2) + trailing;
}

function diffOps(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: a[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ type: 'del', text: a[i++] });
  while (j < m) ops.push({ type: 'add', text: b[j++] });
  return ops;
}

export function unifiedDiff(beforeText, afterText, oldLabel = 'a', newLabel = 'b', context = 3) {
  if (beforeText === afterText) return '';
  const a = String(beforeText).split(/\r?\n/);
  const b = String(afterText).split(/\r?\n/);
  const ops = diffOps(a, b);
  let oldNo = 1;
  let newNo = 1;
  for (const op of ops) {
    if (op.type === 'same') {
      op.oldNo = oldNo;
      op.newNo = newNo;
      oldNo += 1;
      newNo += 1;
    } else if (op.type === 'del') {
      op.oldNo = oldNo;
      oldNo += 1;
    } else {
      op.newNo = newNo;
      newNo += 1;
    }
  }
  const ranges = [];
  ops.forEach((op, index) => {
    if (op.type === 'same') return;
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length - 1, index + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  });
  const lines = [`--- ${oldLabel}`, `+++ ${newLabel}`];
  for (const range of ranges) {
    const slice = ops.slice(range.start, range.end + 1);
    const oldLines = slice.filter((op) => op.type !== 'add');
    const newLines = slice.filter((op) => op.type !== 'del');
    const oldStart = oldLines.length ? oldLines[0].oldNo : 1;
    const newStart = newLines.length ? newLines[0].newNo : 1;
    lines.push(`@@ -${oldStart},${oldLines.length} +${newStart},${newLines.length} @@`);
    for (const op of slice) {
      lines.push(`${op.type === 'same' ? ' ' : op.type === 'del' ? '-' : '+'}${op.text}`);
    }
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 远端 tag / 本地命令
// ---------------------------------------------------------------------------

export function checkRemoteTag(repoRoot, tag, { timeoutMs = 8000, remote = 'origin' } = {}) {
  const res = git(repoRoot, ['ls-remote', '--tags', remote, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], { timeoutMs, allowFailure: true });
  if (!res.ok) return { status: 'unknown', reason: (res.reason || 'ls-remote 失败').split(/\r?\n/)[0] };
  const lines = res.stdout.split(/\r?\n/).filter(Boolean);
  let tagObject = '';
  let peeled = '';
  for (const line of lines) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (ref === `refs/tags/${tag}`) tagObject = sha;
    if (ref === `refs/tags/${tag}^{}`) peeled = sha;
  }
  if (!tagObject) return { status: 'absent' };
  return { status: 'present', tagObject, peeled };
}

function runNodeScript(repoRoot, scriptRel, args = [], { timeoutMs = 180000 } = {}) {
  const scriptPath = path.join(repoRoot, scriptRel);
  if (!existsSync(scriptPath)) return { ok: false, missing: true, output: `${scriptRel} 不存在` };
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  const output = `${res.stdout || ''}${res.stderr || ''}`.trim();
  return { ok: res.status === 0, status: res.status, output, error: res.error ? res.error.message : '' };
}

function listTestFiles(repoRoot) {
  const files = [];
  for (const dir of ['scripts/ci', 'scripts/release']) {
    const abs = path.join(repoRoot, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).sort()) {
      if (name.endsWith('.test.mjs')) files.push(path.join(dir, name));
    }
  }
  return files;
}

function flattenExports(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const member of Object.values(value)) flattenExports(member, out);
  }
  return out;
}

function collectEntryFiles(repoRoot, plugin, pkg) {
  const candidates = new Set();
  for (const target of flattenExports(pkg.exports)) {
    if (typeof target === 'string' && target.startsWith('./')) candidates.add(target.slice(2));
  }
  if (typeof pkg.main === 'string') candidates.add(pkg.main.replace(/^\.\//, ''));
  if (existsSync(path.join(repoRoot, plugin, 'index.js'))) candidates.add('index.js');
  const files = [];
  for (const rel of [...candidates].sort()) {
    if (!/\.(?:js|mjs|cjs)$/.test(rel)) continue;
    if (rel.includes('..')) continue;
    if (!existsSync(path.join(repoRoot, plugin, rel))) continue;
    files.push(`${plugin}/${rel}`);
  }
  return files;
}

// ---------------------------------------------------------------------------
// preflight
// ---------------------------------------------------------------------------

export function runPreflight(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_ROOT);
  const plugin = String(options.plugin || '').trim();
  const targetVersion = options.version ? stripV(options.version) : '';
  const checks = [];
  const notes = [];
  const add = (name, ok, detail) => {
    checks.push({ name, ok: Boolean(ok), detail });
    return Boolean(ok);
  };

  const inRepo = git(repoRoot, ['rev-parse', '--is-inside-work-tree'], { allowFailure: true });
  if (!add('git-repo', inRepo.ok && inRepo.stdout.trim() === 'true', inRepo.ok ? repoRoot : (inRepo.reason || '不是 git 仓库'))) {
    return finishPreflight(checks, notes);
  }

  const statusRes = git(repoRoot, ['status', '--porcelain'], { allowFailure: true });
  const statusLines = statusRes.ok ? statusRes.stdout.split(/\r?\n/).filter(Boolean) : [];
  const trackedDirty = statusLines.filter((line) => !line.startsWith('??'));
  const untracked = statusLines.filter((line) => line.startsWith('??'));
  if (untracked.length > 0) {
    notes.push(`工作树有未跟踪文件（${untracked.length} 个）：${untracked.slice(0, 5).map((line) => line.slice(3)).join(', ')}${untracked.length > 5 ? ' …' : ''}`);
  }
  const worktreeOk = trackedDirty.length === 0 || Boolean(options.allowDirty);
  add(
    'worktree-clean',
    worktreeOk,
    trackedDirty.length === 0
      ? '已跟踪文件无未提交改动'
      : `已跟踪文件有未提交改动：${trackedDirty.slice(0, 5).map((line) => line.trim()).join('; ')}${options.allowDirty ? '（--allow-dirty 放行）' : ''}`,
  );

  let pkg = null;
  if (plugin) {
    const pkgPath = path.join(repoRoot, plugin, 'package.json');
    if (!existsSync(pkgPath)) {
      add('plugin-manifest', false, `缺少 ${plugin}/package.json`);
    } else {
      try {
        pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        const issues = [];
        if (pkg.name !== plugin) issues.push(`package.json name=${JSON.stringify(pkg.name)} 应等于目录名 ${plugin}`);
        if (!isExactSemver(pkg.version)) issues.push(`package.json version 不是精确 SemVer：${JSON.stringify(pkg.version)}`);
        add('plugin-manifest', issues.length === 0, issues.length ? issues.join('；') : `${plugin}@${pkg.version}`);
      } catch (error) {
        add('plugin-manifest', false, `package.json 解析失败：${error.message}`);
      }
    }
  }

  if (targetVersion) {
    const issues = [];
    if (!isExactSemver(targetVersion)) issues.push(`--version 不是精确 SemVer：${targetVersion}`);
    if (pkg && isExactSemver(pkg.version) && isExactSemver(targetVersion)) {
      if (compareSemver(targetVersion, pkg.version) <= 0) {
        issues.push(`目标版本 ${targetVersion} 必须高于当前 package.json 版本 ${pkg.version}`);
      }
    }
    if (issues.length === 0 && plugin) {
      const tag = buildTagName(plugin, targetVersion);
      const localTag = git(repoRoot, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFailure: true });
      if (localTag.ok) issues.push(`本地已存在 tag ${tag}`);
      try {
        const index = readIndexFile(repoRoot);
        const entry = findIndexPlugin(index, plugin);
        if (entry && findIndexVersion(entry, targetVersion)) issues.push(`index.json 已收录 ${plugin}@${targetVersion}`);
      } catch (error) {
        issues.push(error.message);
      }
      const remote = checkRemoteTag(repoRoot, tag, { timeoutMs: options.remoteTimeoutMs || 8000 });
      if (remote.status === 'present') issues.push(`远端已存在 tag ${tag}`);
      else if (remote.status === 'unknown') notes.push(`远端 tag ${tag} 状态待核实：${remote.reason || '网络不可用'}`);
    }
    add('target-version', issues.length === 0, issues.length ? issues.join('；') : `${plugin}@${targetVersion} 可用于新发布`);
  }

  if (pkg && isExactSemver(pkg.version)) {
    const version = pkg.version;
    const issues = [];
    const changelogPath = path.join(repoRoot, plugin, 'CHANGELOG.md');
    if (!existsSync(changelogPath)) issues.push('缺少 CHANGELOG.md');
    else {
      const top = changelogTopVersion(readFileSync(changelogPath, 'utf8'));
      if (top !== version) issues.push(`CHANGELOG 最新版本 ${top || '（无）'} 与 package.json ${version} 不一致`);
    }
    try {
      const index = readIndexFile(repoRoot);
      const entry = findIndexPlugin(index, plugin);
      if (!entry) issues.push(`index.json 缺少插件条目 ${plugin}`);
      else if (!findIndexVersion(entry, version)) issues.push(`index.json versions[] 未收录当前版本 ${version}`);
    } catch (error) {
      issues.push(error.message);
    }
    const readmePath = path.join(repoRoot, 'README.md');
    if (!existsSync(readmePath)) issues.push('缺少根 README.md');
    else {
      const row = readFileSync(readmePath, 'utf8').split(/\r?\n/)
        .find((line) => line.trim().startsWith('|') && (line.includes(`(${plugin}/)`) || line.includes(`(${plugin})`)));
      if (!row) issues.push(`README 工具一览缺少 ${plugin} 的行`);
      else if (!row.includes(`v${version}`)) issues.push(`README 工具一览 ${plugin} 行未写当前版本 v${version}`);
    }
    add('version-consistency', issues.length === 0, issues.length ? issues.join('；') : `package.json / CHANGELOG / index.json / README 一致（${version}）`);
  }

  const checkPlugins = runNodeScript(repoRoot, path.join('scripts', 'ci', 'check-plugins.mjs'), ['--root', repoRoot]);
  add('check-plugins', checkPlugins.ok, checkPlugins.ok ? '通过' : summarize(checkPlugins.output || checkPlugins.error || '失败'));

  const readmeArgs = ['--root', repoRoot];
  if (options.before) readmeArgs.push('--before', options.before, '--after', 'HEAD');
  const checkReadme = runNodeScript(repoRoot, path.join('scripts', 'ci', 'check-readme-sync.mjs'), readmeArgs);
  add(
    'check-readme-sync',
    checkReadme.ok,
    checkReadme.ok
      ? (options.before ? `通过（对比 ${options.before}..HEAD）` : '静态检查通过（未传 --before，跳过本次推送 diff 校验）')
      : summarize(checkReadme.output || checkReadme.error || '失败'),
  );

  const testFiles = listTestFiles(repoRoot);
  if (testFiles.length === 0) {
    add('node-tests', false, '未找到 scripts/ci 或 scripts/release 下的 *.test.mjs');
  } else {
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    const res = spawnSync(process.execPath, ['--test', ...testFiles], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: options.testTimeoutMs || 180000,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      env: childEnv,
    });
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    const passMatch = /(?:#|ℹ)\s*pass\s+(\d+)/.exec(out);
    add(
      'node-tests',
      res.status === 0,
      res.status === 0 ? `通过 ${passMatch ? passMatch[1] : '?'} 项（${testFiles.length} 个测试文件）` : summarize(out),
    );
  }

  if (pkg) {
    const entryFiles = collectEntryFiles(repoRoot, plugin, pkg);
    const issues = [];
    for (const rel of entryFiles) {
      const res = spawnSync(process.execPath, ['--check', path.join(repoRoot, rel)], {
        encoding: 'utf8',
        timeout: 30000,
        windowsHide: true,
      });
      if (res.status !== 0) issues.push(`${rel}: ${summarize(`${res.stdout || ''}${res.stderr || ''}`)}`);
    }
    add(
      'node-check-entries',
      issues.length === 0 && entryFiles.length > 0,
      issues.length ? issues.join('；') : (entryFiles.length ? `已检查 ${entryFiles.length} 个入口文件` : '没有可检查的 JS 入口'),
    );
  }

  return finishPreflight(checks, notes);
}

function finishPreflight(checks, notes) {
  const errors = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
  return { ok: errors.length === 0, checks, notes, errors };
}

// ---------------------------------------------------------------------------
// prepare
// ---------------------------------------------------------------------------

export function planPrepare(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_ROOT);
  const plugin = String(options.plugin || '').trim();
  const version = stripV(options.version || '');
  const date = options.date || todayDate(options.now);
  const errors = [];
  const notes = [];
  if (!plugin) errors.push('缺少 --plugin <目录名>');
  if (!isExactSemver(version)) errors.push('缺少或非法 --version <X.Y.Z>');
  if (errors.length) return { ok: false, errors, notes, files: [] };

  const pluginDir = path.join(repoRoot, plugin);
  const pkgPath = path.join(pluginDir, 'package.json');
  if (!existsSync(pkgPath)) return { ok: false, errors: [`缺少 ${plugin}/package.json`], notes, files: [] };
  const pkgText = readFileSync(pkgPath, 'utf8');
  let pkg;
  try {
    pkg = JSON.parse(pkgText);
  } catch (error) {
    return { ok: false, errors: [`package.json 解析失败：${error.message}`], notes, files: [] };
  }
  if (pkg.name !== plugin) errors.push(`package.json name=${JSON.stringify(pkg.name)} 应等于目录名 ${plugin}`);
  if (!isExactSemver(pkg.version)) errors.push(`package.json 当前 version 非法：${JSON.stringify(pkg.version)}`);
  if (isExactSemver(pkg.version) && compareSemver(version, pkg.version) <= 0) {
    errors.push(`目标版本 ${version} 必须高于当前版本 ${pkg.version}`);
  }

  const tag = buildTagName(plugin, version);
  if (!isValidTagName(tag)) errors.push(`tag 名不合法：${tag}`);
  if (git(repoRoot, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFailure: true }).ok) {
    errors.push(`本地已存在 tag ${tag}`);
  }
  const remote = checkRemoteTag(repoRoot, tag, { timeoutMs: options.remoteTimeoutMs || 8000 });
  if (remote.status === 'present') errors.push(`远端已存在 tag ${tag}`);
  else if (remote.status === 'unknown') notes.push(`远端 tag ${tag} 状态待核实：${remote.reason || '网络不可用'}`);

  let indexEntry = null;
  try {
    const index = readIndexFile(repoRoot);
    indexEntry = findIndexPlugin(index, plugin);
    if (!indexEntry) errors.push(`index.json 缺少插件条目 ${plugin}（需先补 plugins[] 基础条目）`);
    else if (findIndexVersion(indexEntry, version)) errors.push(`index.json 已收录 ${plugin}@${version}`);
  } catch (error) {
    errors.push(error.message);
  }

  const changelogPath = path.join(pluginDir, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) errors.push(`缺少 ${plugin}/CHANGELOG.md`);
  const readmePath = path.join(repoRoot, 'README.md');
  if (!existsSync(readmePath)) errors.push('缺少根 README.md');
  if (errors.length) return { ok: false, errors, notes, files: [] };

  let notesText = '';
  if (options.notesFile) {
    const notesPath = path.resolve(options.notesFile);
    if (!existsSync(notesPath)) return { ok: false, errors: [`--notes-file 不存在：${notesPath}`], notes, files: [] };
    notesText = readFileSync(notesPath, 'utf8');
  }

  const files = [];
  const newPkgText = bumpPackageVersionText(pkgText, version);
  files.push({
    rel: `${plugin}/package.json`,
    before: pkgText,
    after: newPkgText,
    diff: unifiedDiff(pkgText, newPkgText, `a/${plugin}/package.json`, `b/${plugin}/package.json`),
  });

  const oldChangelog = readFileSync(changelogPath, 'utf8');
  const changelogPlan = planChangelogUpdate(oldChangelog, { version, date, notes: notesText });
  if (changelogPlan.changed) {
    files.push({
      rel: `${plugin}/CHANGELOG.md`,
      before: oldChangelog,
      after: changelogPlan.text,
      diff: unifiedDiff(oldChangelog, changelogPlan.text, `a/${plugin}/CHANGELOG.md`, `b/${plugin}/CHANGELOG.md`),
    });
  } else {
    notes.push('CHANGELOG 已包含该版本标题，跳过改动');
  }

  const oldReadme = readFileSync(readmePath, 'utf8');
  let readmePlan;
  try {
    readmePlan = planReadmeUpdate(oldReadme, { plugin, oldVersion: pkg.version, newVersion: version, date });
  } catch (error) {
    return { ok: false, errors: [error.message], notes, files: [] };
  }
  files.push({
    rel: 'README.md',
    before: oldReadme,
    after: readmePlan.text,
    diff: unifiedDiff(oldReadme, readmePlan.text, 'a/README.md', 'b/README.md'),
  });

  let url = '';
  try {
    url = resolveRepoUrl(repoRoot, indexEntry);
  } catch (error) {
    notes.push(`仓库地址待 commit 阶段确定：${error.message}`);
  }
  const publishTimestamp = Math.floor((options.now ? new Date(options.now).getTime() : Date.now()) / 1000);
  const indexPreview = {
    version,
    publishTimestamp,
    source: { type: 'git', url: url || 'https://github.com/<owner>/<repo>', commit: '<代码提交 40 位 SHA>', path: plugin },
  };

  return { ok: true, errors: [], notes, files, indexPreview, tag, plugin, version, date, repoRoot };
}

export function applyPrepare(plan, { repoRoot } = {}) {
  if (!plan.ok) throw new Error('prepare 计划无效');
  const root = path.resolve(repoRoot || plan.repoRoot || DEFAULT_ROOT);
  for (const file of plan.files) writeFileSync(path.join(root, file.rel), file.after, 'utf8');
}

export function runPrepare(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_ROOT);
  const plan = planPrepare({ ...options, repoRoot });
  plan.repoRoot = repoRoot;
  if (plan.ok && options.apply) {
    applyPrepare(plan, { repoRoot });
    plan.applied = true;
  } else {
    plan.applied = false;
  }
  return plan;
}

// ---------------------------------------------------------------------------
// commit
// ---------------------------------------------------------------------------

export function planCommit(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_ROOT);
  const plugin = String(options.plugin || '').trim();
  const version = stripV(options.version || '');
  const errors = [];
  const notes = [];
  if (!plugin) errors.push('缺少 --plugin <目录名>');
  if (!isExactSemver(version)) errors.push('缺少或非法 --version <X.Y.Z>');
  if (errors.length) return { ok: false, errors, notes };

  const pluginDir = path.join(repoRoot, plugin);
  const pkgPath = path.join(pluginDir, 'package.json');
  let pkg = null;
  if (!existsSync(pkgPath)) errors.push(`缺少 ${plugin}/package.json`);
  else {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch (error) {
      errors.push(`package.json 解析失败：${error.message}`);
    }
  }
  if (pkg) {
    if (pkg.name !== plugin) errors.push(`package.json name=${JSON.stringify(pkg.name)} 应等于目录名 ${plugin}`);
    if (stripV(pkg.version) !== version) errors.push(`package.json version=${JSON.stringify(pkg.version)} 与 --version ${version} 不一致（先执行 prepare --apply）`);
  }

  const changelogPath = path.join(pluginDir, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) errors.push(`缺少 ${plugin}/CHANGELOG.md`);
  else {
    const top = changelogTopVersion(readFileSync(changelogPath, 'utf8'));
    if (top !== version) errors.push(`CHANGELOG 最新版本 ${top || '（无）'} 与目标 ${version} 不一致`);
  }

  const readmePath = path.join(repoRoot, 'README.md');
  if (!existsSync(readmePath)) errors.push('缺少根 README.md');
  else {
    const row = readFileSync(readmePath, 'utf8').split(/\r?\n/)
      .find((line) => line.trim().startsWith('|') && (line.includes(`(${plugin}/)`) || line.includes(`(${plugin})`)));
    if (!row) errors.push(`README 工具一览缺少 ${plugin} 的行`);
    else if (!row.includes(`v${version}`)) errors.push(`README 工具一览 ${plugin} 行未写目标版本 v${version}（先执行 prepare --apply）`);
  }

  const tag = buildTagName(plugin, version);
  if (!isValidTagName(tag)) errors.push(`tag 名不合法：${tag}`);
  if (git(repoRoot, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFailure: true }).ok) {
    errors.push(`本地已存在 tag ${tag}，拒绝覆盖`);
  }
  const remote = checkRemoteTag(repoRoot, tag, { timeoutMs: options.remoteTimeoutMs || 8000 });
  if (remote.status === 'present') errors.push(`远端已存在 tag ${tag}，拒绝覆盖`);
  else if (remote.status === 'unknown') notes.push(`远端 tag ${tag} 状态待核实：${remote.reason || '网络不可用'}`);

  let repoUrl = '';
  try {
    const index = readIndexFile(repoRoot);
    const entry = findIndexPlugin(index, plugin);
    if (!entry) errors.push(`index.json 缺少插件条目 ${plugin}`);
    else if (findIndexVersion(entry, version)) errors.push(`index.json 已收录 ${plugin}@${version}（避免重复提交）`);
    if (entry) repoUrl = resolveRepoUrl(repoRoot, entry);
  } catch (error) {
    errors.push(error.message);
  }

  const statusRes = git(repoRoot, ['status', '--porcelain'], { allowFailure: true });
  const statusLines = statusRes.ok ? statusRes.stdout.split(/\r?\n/).filter(Boolean) : [];
  const changed = statusLines.map((line) => line.slice(3).replace(/^"|"$/g, '').replace(/\\/g, '/'));
  const disallowed = changed.filter((rel) => rel !== 'README.md' && rel !== plugin && !rel.startsWith(`${plugin}/`));
  if (disallowed.length > 0) errors.push(`工作树有发布范围外的改动：${disallowed.slice(0, 5).join(', ')}`);
  const releaseChanges = changed.filter((rel) => rel === 'README.md' || rel === plugin || rel.startsWith(`${plugin}/`));
  if (releaseChanges.length === 0) errors.push('没有可提交的发布改动（package.json / CHANGELOG / README 或插件源码）');

  if (errors.length) return { ok: false, errors, notes };

  const message = String(options.message || '').trim() || `feat(${plugin}): 发布 v${version}`;
  const indexMessage = `chore: index.json 收录 ${plugin} ${version}`;
  const publishTimestamp = Math.floor((options.now ? new Date(options.now).getTime() : Date.now()) / 1000);
  return {
    ok: true,
    errors: [],
    notes,
    repoRoot,
    plugin,
    version,
    tag,
    message,
    indexMessage,
    repoUrl,
    publishTimestamp,
    releaseChanges,
    pushCommand: 'git push origin main --tags',
    indexEntryPreview: {
      version,
      publishTimestamp,
      source: { type: 'git', url: repoUrl, commit: '<代码提交 40 位 SHA>', path: plugin },
    },
  };
}

export function applyCommit(plan, options = {}) {
  if (!plan.ok) throw new Error('commit 计划无效');
  const repoRoot = plan.repoRoot;
  const steps = [];

  git(repoRoot, ['add', '--', plan.plugin, 'README.md']);
  const staged = git(repoRoot, ['diff', '--cached', '--name-only']).stdout.split(/\r?\n/).filter(Boolean);
  if (staged.length === 0) throw new Error('git add 后没有暂存任何改动');
  git(repoRoot, ['commit', '-m', plan.message]);
  const codeCommit = git(repoRoot, ['rev-parse', 'HEAD']).stdout.trim();
  steps.push({ step: 'code-commit', commit: codeCommit, message: plan.message, files: staged });

  git(repoRoot, ['tag', '-a', plan.tag, '-m', `${plan.plugin} v${plan.version}`, codeCommit]);
  steps.push({ step: 'tag', tag: plan.tag, target: codeCommit });

  const indexPath = path.join(repoRoot, 'index.json');
  const indexText = readFileSync(indexPath, 'utf8');
  const index = JSON.parse(indexText);
  const entry = buildIndexVersionEntry({
    plugin: plan.plugin,
    version: plan.version,
    commit: codeCommit,
    url: plan.repoUrl,
    publishTimestamp: plan.publishTimestamp,
  });
  const nextIndex = appendIndexVersion(index, plan.plugin, entry);
  const trailing = indexText.endsWith('\n') ? '\n' : '';
  writeFileSync(indexPath, JSON.stringify(nextIndex, null, 2) + trailing, 'utf8');
  git(repoRoot, ['add', '--', 'index.json']);
  git(repoRoot, ['commit', '-m', plan.indexMessage]);
  const indexCommit = git(repoRoot, ['rev-parse', 'HEAD']).stdout.trim();
  steps.push({ step: 'index-commit', commit: indexCommit, message: plan.indexMessage, entry });

  if (options.push) {
    git(repoRoot, ['push', 'origin', 'main', '--tags'], { timeoutMs: 120000 });
    steps.push({ step: 'push', command: plan.pushCommand, executed: true });
  } else {
    steps.push({ step: 'push', command: plan.pushCommand, executed: false, note: '默认不推送；确认后手动执行，或同时传 --apply --push' });
  }
  return { ok: true, codeCommit, indexCommit, tag: plan.tag, entry, steps };
}

export function runCommit(options = {}) {
  const plan = planCommit(options);
  if (!plan.ok) return plan;
  if (options.apply) {
    try {
      return { ...plan, applied: true, result: applyCommit(plan, { push: Boolean(options.push) }) };
    } catch (error) {
      return { ...plan, ok: false, applied: true, errors: [...plan.errors, error.message] };
    }
  }
  return {
    ...plan,
    applied: false,
    plan: [
      { step: 'stage', command: `git add -- ${plan.plugin} README.md`, files: plan.releaseChanges },
      { step: 'code-commit', command: `git commit -m ${JSON.stringify(plan.message)}` },
      { step: 'tag', command: `git tag -a ${plan.tag} -m "${plan.plugin} v${plan.version}" <代码提交 SHA>` },
      { step: 'index-update', note: `向 index.json 的 plugins[name=${plan.plugin}].versions[] 末尾追加`, entry: plan.indexEntryPreview },
      { step: 'index-commit', command: `git commit -m ${JSON.stringify(plan.indexMessage)}` },
      { step: 'push', command: plan.pushCommand, note: '默认只打印；同时传 --apply --push 才执行' },
    ],
  };
}

// ---------------------------------------------------------------------------
// verify
// ---------------------------------------------------------------------------

async function fetchWithTimeout(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await fetchImpl(url, { headers: { accept: 'application/json' }, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function checkNpm({ plugin, version, distTag = '', fetchImpl = fetch, timeoutMs = 8000, retries = 1 }) {
  const url = `${NPM_REGISTRY}/${encodeURIComponent(plugin)}`;
  let lastErr = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      if (res.status === 404) return { status: 'fail', detail: `npm registry 没有包 ${plugin}` };
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
      } else {
        const doc = await res.json();
        const versions = doc && doc.versions ? doc.versions : {};
        const distTags = doc && doc['dist-tags'] ? doc['dist-tags'] : {};
        const target = versions[version];
        const tagHits = Object.entries(distTags).filter(([, v]) => v === version).map(([key]) => key);
        if (!target) {
          return { status: 'fail', detail: `npm 缺少版本 ${version}（dist-tags：${JSON.stringify(distTags)}）` };
        }
        const provenance = Boolean(target.dist && target.dist.attestations);
        const issues = [];
        if (!provenance) issues.push('缺少 provenance 证明（dist.attestations）');
        if (distTag) {
          if (distTags[distTag] !== version) issues.push(`dist-tag ${distTag}=${distTags[distTag] ?? '（无）'} 未指向 ${version}`);
        } else if (tagHits.length === 0) {
          issues.push(`没有任何 dist-tag 指向 ${version}`);
        }
        return issues.length
          ? { status: 'fail', detail: issues.join('；') }
          : { status: 'ok', detail: `npm 已发布 ${plugin}@${version}（dist-tags 命中：${tagHits.join(', ')}；provenance：有）` };
      }
    } catch (error) {
      lastErr = error && error.message ? error.message : String(error);
    }
    if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { status: 'unverified', detail: `npm 状态待核实：${lastErr || '请求失败'}` };
}

export async function runVerify(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_ROOT);
  const plugin = String(options.plugin || '').trim();
  const checks = [];
  const notes = [];
  const add = (name, status, detail) => checks.push({ name, status, detail });
  if (!plugin) {
    return { ok: false, status: 'mismatch', exitCode: EXIT_FAIL, errors: ['缺少 --plugin'], checks, notes };
  }

  const pkgPath = path.join(repoRoot, plugin, 'package.json');
  let pkg = null;
  if (!existsSync(pkgPath)) add('package', 'fail', `缺少 ${plugin}/package.json`);
  else {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    } catch (error) {
      add('package', 'fail', `package.json 解析失败：${error.message}`);
    }
  }
  const version = stripV(options.version || (pkg && pkg.version) || '');
  if (!isExactSemver(version)) add('version', 'fail', `非法版本：${version || '（空）'}`);
  if (pkg) {
    add(
      'package-version',
      pkg.name === plugin && stripV(pkg.version) === version ? 'ok' : 'fail',
      `package.json name=${pkg.name} version=${pkg.version}，期望 ${plugin}@${version}`,
    );
  }

  const changelogPath = path.join(repoRoot, plugin, 'CHANGELOG.md');
  if (!existsSync(changelogPath)) add('changelog', 'fail', '缺少 CHANGELOG.md');
  else {
    const top = changelogTopVersion(readFileSync(changelogPath, 'utf8'));
    add('changelog', top === version ? 'ok' : 'fail', `CHANGELOG 最新版本 ${top || '（无）'}，期望 ${version}`);
  }

  const readmePath = path.join(repoRoot, 'README.md');
  if (!existsSync(readmePath)) add('readme', 'fail', '缺少根 README.md');
  else {
    const row = readFileSync(readmePath, 'utf8').split(/\r?\n/)
      .find((line) => line.trim().startsWith('|') && (line.includes(`(${plugin}/)`) || line.includes(`(${plugin})`)));
    if (!row) add('readme', 'fail', `README 工具一览缺少 ${plugin} 的行`);
    else add('readme', row.includes(`v${version}`) ? 'ok' : 'fail', row.includes(`v${version}`) ? `README 工具一览已写 v${version}` : `README 工具一览 ${plugin} 行未写 v${version}`);
  }

  let indexEntry = null;
  try {
    const index = readIndexFile(repoRoot);
    const pluginEntry = findIndexPlugin(index, plugin);
    if (!pluginEntry) add('index', 'fail', `index.json 缺少插件条目 ${plugin}`);
    else {
      indexEntry = findIndexVersion(pluginEntry, version);
      if (!indexEntry) add('index', 'fail', `index.json 未收录 ${plugin}@${version}`);
      else {
        const issues = [];
        if (indexEntry.source?.type !== 'git') issues.push('source.type 不是 git');
        if (indexEntry.source?.path !== plugin) issues.push(`source.path=${JSON.stringify(indexEntry.source?.path)} 应等于 ${plugin}`);
        if (!COMMIT_RE.test(indexEntry.source?.commit || '')) issues.push('source.commit 不是 40 位小写 SHA');
        add(
          'index',
          issues.length ? 'fail' : 'ok',
          issues.length ? issues.join('；') : `index.json 已收录 ${version}（commit ${String(indexEntry.source?.commit).slice(0, 12)}…）`,
        );
      }
    }
  } catch (error) {
    add('index', 'fail', error.message);
  }

  const tag = buildTagName(plugin, version);
  const remote = options.gitLsRemote ? options.gitLsRemote(tag) : checkRemoteTag(repoRoot, tag, { timeoutMs: options.timeoutMs || 10000 });
  if (remote.status === 'unknown') add('remote-tag', 'unverified', `远端 tag 待核实：${remote.reason || '网络不可用'}`);
  else if (remote.status === 'absent') add('remote-tag', 'fail', `远端缺少 tag ${tag}`);
  else {
    const issues = [];
    if (!remote.peeled) issues.push(`tag ${tag} 不是附注 tag 或缺少 peeled commit`);
    const expected = indexEntry?.source?.commit;
    if (remote.peeled && expected && remote.peeled !== expected) {
      issues.push(`远端 tag peeled commit ${remote.peeled.slice(0, 12)}… 与 index source.commit ${expected.slice(0, 12)}… 不一致`);
    }
    add('remote-tag', issues.length ? 'fail' : 'ok', issues.length ? issues.join('；') : `远端附注 tag ${tag} peeled=${remote.peeled.slice(0, 12)}… 与 index 对齐`);
  }

  const npm = await checkNpm({
    plugin,
    version,
    distTag: options.distTag || '',
    fetchImpl: options.fetchImpl || fetch,
    timeoutMs: options.timeoutMs || 8000,
    retries: options.npmRetries ?? 1,
  });
  add('npm', npm.status, npm.detail);

  const errors = checks.filter((c) => c.status === 'fail').map((c) => `${c.name}: ${c.detail}`);
  const hasUnverified = checks.some((c) => c.status === 'unverified');
  const status = errors.length ? 'mismatch' : hasUnverified ? 'unverified' : 'consistent';
  const exitCode = errors.length ? EXIT_FAIL : hasUnverified ? EXIT_UNVERIFIED : EXIT_OK;
  return { ok: errors.length === 0, status, exitCode, plugin, version, tag, checks, errors, notes };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function printChecks(checks) {
  for (const check of checks) {
    const label = check.ok === true ? 'ok' : check.ok === false ? 'FAIL' : check.status === 'ok' ? 'ok' : check.status === 'fail' ? 'FAIL' : '待核实';
    console.log(`  ${label.padEnd(6)} ${check.name}: ${check.detail}`);
  }
}

async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    return EXIT_FAIL;
  }
  if (args.help || !args.command) {
    console.log(HELP);
    return args.help ? EXIT_OK : EXIT_FAIL;
  }
  if (args.command === 'preflight') {
    const res = runPreflight(args);
    if (args.json) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`preflight（${args.repoRoot}）${args.apply ? '' : ' · 只读检查'}`);
      printChecks(res.checks);
      for (const note of res.notes) console.log(`  note   ${note}`);
      console.log(`\n结果：通过 ${res.checks.filter((c) => c.ok).length} 项，失败 ${res.errors.length} 项`);
    }
    return res.ok ? EXIT_OK : EXIT_FAIL;
  }
  if (args.command === 'prepare') {
    const res = runPrepare(args);
    if (args.json) console.log(JSON.stringify(res, null, 2));
    else if (!res.ok) {
      for (const error of res.errors) console.log(`  FAIL   ${error}`);
      for (const note of res.notes || []) console.log(`  note   ${note}`);
    } else {
      console.log(`prepare ${res.plugin}@${res.version}（${res.applied ? '--apply 已写入' : 'dry-run，未写任何文件'}）`);
      for (const file of res.files) {
        console.log(`\n=== ${file.rel} ===`);
        console.log(file.diff);
      }
      console.log(`\nindex.json 待追加项（commit 阶段回填代码提交 SHA）：`);
      console.log(JSON.stringify(res.indexPreview, null, 2));
      for (const note of res.notes) console.log(`  note   ${note}`);
      if (!res.applied) console.log('\n提示：确认 diff 后加 --apply 才会写文件。');
    }
    return res.ok ? EXIT_OK : EXIT_FAIL;
  }
  if (args.command === 'commit') {
    const res = runCommit(args);
    if (args.json) console.log(JSON.stringify(res, null, 2));
    else if (!res.ok) {
      for (const error of res.errors) console.log(`  FAIL   ${error}`);
      for (const note of res.notes || []) console.log(`  note   ${note}`);
    } else if (res.applied) {
      console.log(`commit ${res.plugin}@${res.version} 已执行`);
      for (const step of res.result.steps) console.log(`  - ${JSON.stringify(step)}`);
      if (!args.push) console.log('\n下一步（人工确认后执行一次）：' + res.pushCommand);
    } else {
      console.log(`commit ${res.plugin}@${res.version}（dry-run，未执行任何 git 写操作）`);
      for (const step of res.plan) console.log(`  - ${JSON.stringify(step)}`);
      for (const note of res.notes) console.log(`  note   ${note}`);
      console.log('\n提示：确认计划后加 --apply 才会提交并打 tag（push 需再加 --push 或手动执行）。');
    }
    return res.ok ? EXIT_OK : EXIT_FAIL;
  }
  if (args.command === 'verify') {
    const res = await runVerify(args);
    if (args.json) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`verify ${res.plugin || ''}${res.version ? `@${res.version}` : ''}（${args.repoRoot}）`);
      printChecks(res.checks);
      for (const note of res.notes) console.log(`  note   ${note}`);
      console.log(`\n结果：status=${res.status}，exit=${res.exitCode}`);
    }
    return res.exitCode;
  }
  console.error(`未知子命令：${args.command}\n${HELP}`);
  return EXIT_FAIL;
}

const invokedDirectly =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`执行失败：${error && error.stack ? error.stack : error}`);
    process.exitCode = EXIT_FAIL;
  });
}
