#!/usr/bin/env node
/**
 * README 同步校验（配合 plugin-ci）—— 零第三方依赖（Node >= 18）。
 *
 * 规则（见仓库 AGENTS.md）：
 *   1. README.md 最后必须有「## 最近更新」栏：1–5 条记录，格式 `- YYYY-MM-DD：一句话`，日期从新到旧。
 *   2. 「工具一览」表：每个已落位插件（目录里有 package.json）所在行必须写当前版本 `v<version>`。
 *   3. 每次 push：本次推送区间（before..after）必须改动 README.md 的「最近更新」栏。
 *      目的：每次改仓库前都得打开 README，顺带发现工具表、状态说明也要同步更新。
 *
 * 用法：
 *   node scripts/ci/check-readme-sync.mjs [--root <仓库路径>] [--before <sha>] [--after <sha>]
 *
 * CI 在 push 到 main 时传入 github.event.before / github.sha；PR 与手动触发没有 before，只做静态校验。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..', '..');

export const MAX_UPDATES = 5;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ITEM_RE = /^-\s+(\d{4}-\d{2}-\d{2})[：:]\s*(\S.*)$/;
const HEADING_RE = /^##\s+最近更新\s*$/;
const LEVEL2_RE = /^##\s+.*$/;

export function isValidDate(text) {
  if (!DATE_RE.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * 解析「## 最近更新」栏。
 * @returns {{ found: boolean, isLast: boolean, entries: {date: string, text: string, line: number}[], errors: string[] }}
 */
export function extractRecentUpdates(readme) {
  const lines = readme.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (HEADING_RE.test(lines[i].trim())) start = i;
  }
  if (start === -1) {
    return { found: false, isLast: false, entries: [], errors: ['README.md 缺少 "## 最近更新" 栏'] };
  }

  let isLast = true;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (LEVEL2_RE.test(lines[i])) {
      isLast = false;
      break;
    }
  }

  const entries = [];
  const errors = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (LEVEL2_RE.test(trimmed)) break;
    const m = ITEM_RE.exec(trimmed);
    if (!m) {
      errors.push(`README.md「最近更新」第 ${i + 1} 行格式不对（应为 "- YYYY-MM-DD：一句话"）`);
      continue;
    }
    entries.push({ date: m[1], text: m[2].trim(), line: i + 1 });
  }

  if (entries.length === 0) errors.push('README.md「最近更新」至少要有 1 条记录');
  if (entries.length > MAX_UPDATES) {
    errors.push(`README.md「最近更新」有 ${entries.length} 条，最多保留最近 ${MAX_UPDATES} 条（删掉最旧的）`);
  }
  for (let i = 0; i < entries.length; i += 1) {
    if (!isValidDate(entries[i].date)) {
      errors.push(`README.md「最近更新」第 ${entries[i].line} 行日期无效：${entries[i].date}`);
    }
    if (i > 0 && entries[i].date > entries[i - 1].date) {
      errors.push(`README.md「最近更新」须按日期从新到旧排列（第 ${entries[i].line} 行）`);
    }
  }
  if (!isLast) errors.push('README.md「最近更新」必须放在 README 最后（后面不能再有二级标题）');

  return { found: true, isLast, entries, errors };
}

/** 取「## 最近更新」栏的规范化文本（找不到返回 null），用于对比前后是否改动。 */
export function getRecentUpdatesSection(readme) {
  const lines = readme.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (HEADING_RE.test(lines[i].trim())) start = i;
  }
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (LEVEL2_RE.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n').trimEnd();
}

/**
 * 校验「工具一览」表里已落位插件的版本是否同步。
 * @param {string} readme
 * @param {{dir: string, version: string|null}[]} plugins version=null 表示占位目录（未发布）
 * @returns {string[]} 错误列表
 */
export function checkToolsTable(readme, plugins) {
  const errors = [];
  const tableRows = readme.split(/\r?\n/).filter((line) => line.trim().startsWith('|'));
  for (const { dir, version } of plugins) {
    const row = tableRows.find((line) => line.includes(`(${dir}/)`) || line.includes(`(${dir})`));
    if (!row) {
      errors.push(`README.md「工具一览」缺少 ${dir} 的行`);
      continue;
    }
    if (typeof version === 'string' && version && !row.includes(`v${version}`)) {
      errors.push(`README.md「工具一览」的 ${dir} 行未写当前版本 v${version}（package.json 已是 ${version}），请同步更新`);
    }
  }
  return errors;
}

function runGit(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
}

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, before: '', after: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) {
      args.root = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === '--before') {
      args.before = argv[i + 1] || '';
      i += 1;
    } else if (argv[i] === '--after') {
      args.after = argv[i + 1] || '';
      i += 1;
    }
  }
  return args;
}

function collectPlugins(root) {
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('dsh-'))
    .map((d) => {
      const pkgPath = path.join(root, d.name, 'package.json');
      let version = null;
      if (existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
          if (typeof pkg.version === 'string') version = pkg.version;
        } catch {
          /* check-plugins.mjs 会单独报 JSON 解析错误 */
        }
      }
      return { dir: d.name, version };
    })
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const readmePath = path.join(args.root, 'README.md');
  let readme;
  try {
    readme = readFileSync(readmePath, 'utf8');
  } catch {
    console.error(`FAIL  读不到 ${readmePath}`);
    process.exit(1);
  }

  const passes = [];
  const notes = [];
  const errors = [];

  const parsed = extractRecentUpdates(readme);
  errors.push(...parsed.errors);
  if (parsed.errors.length === 0) {
    passes.push(`README「最近更新」栏格式正确（${parsed.entries.length} 条，从新到旧，位于文末）`);
  }

  const tableErrors = checkToolsTable(readme, collectPlugins(args.root));
  errors.push(...tableErrors);
  if (tableErrors.length === 0) passes.push('README「工具一览」版本与已落位插件 package.json 一致');

  const before = (args.before || '').trim();
  const after = (args.after || '').trim();
  if (!before || /^0+$/.test(before)) {
    notes.push('未提供有效的 before 提交（首次推送 / PR / 手动触发），跳过“本次推送必须改「最近更新」”校验');
  } else {
    let beforeReadme = null;
    try {
      beforeReadme = runGit(args.root, ['show', `${before}:README.md`]);
    } catch {
      notes.push(`before 提交 ${before.slice(0, 12)}… 不在本地历史（可能为强推或浅克隆），跳过 diff 校验`);
    }
    if (beforeReadme !== null) {
      let afterReadme = readme;
      try {
        afterReadme = after ? runGit(args.root, ['show', `${after}:README.md`]) : readme;
      } catch {
        errors.push(`读不到 after 提交 ${after.slice(0, 12)}… 里的 README.md`);
      }
      const beforeSec = getRecentUpdatesSection(beforeReadme) ?? '';
      const afterSec = getRecentUpdatesSection(afterReadme) ?? '';
      if (beforeSec === afterSec) {
        errors.push(
          '本次推送没有改动 README.md 的「最近更新」栏。每次 push 至少新增一条最近更新（`- YYYY-MM-DD：一句话`），并顺手核对工具表 / 状态说明是否需要同步。',
        );
      } else {
        passes.push(`本次推送（${before.slice(0, 7)}…→${(after || 'HEAD').slice(0, 7)}…）已同步修改 README「最近更新」`);
      }
    }
  }

  for (const message of passes) console.log(`  ok    ${message}`);
  for (const message of notes) console.log(`  note  ${message}`);
  for (const message of errors) console.log(`  FAIL  ${message}`);
  console.log(`\n结果：通过 ${passes.length} 项，失败 ${errors.length} 项`);
  process.exit(errors.length === 0 ? 0 : 1);
}

const invokedDirectly =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();