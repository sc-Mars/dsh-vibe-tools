#!/usr/bin/env node
/**
 * dsh-vibe-tools 仓库自检 —— 零第三方依赖（Node >= 18）。
 *
 * 用法：
 *   node scripts/ci/check-plugins.mjs [--root <仓库路径>]
 *
 * 检查内容：
 *   1. 每个 dsh-* 插件目录的 package.json 契约：目录名 = 包名、非 private、精确 SemVer、
 *      dsh.bundle.patch 与 exports 指向存在的文件、files 每一项都能匹配到真实文件、
 *      cordis.patch.yml 的 name 与包名一致、client 入口里出现包名
 *   2. 脱敏：插件目录与仓库其余已跟踪文件（根文档、index.json、工作流、自检脚本）扫描内部敏感词
 *      （词表 base64 存放，避免词表本身进入公开仓库）
 *   3. 文档版本：README.md / CHANGELOG.md 的当前版本与 package.json 一致
 *   4. 语法：所有 .json 可解析；每个 .js/.mjs/.cjs 过 `node --check`；
 *      每个 .ps1 带 UTF-8 BOM 且能被 PowerShell 解析器解析
 *   5. 根 index.json：按 DSH 插件市场索引格式 1 校验；每个版本须与对应提交里的 package.json、
 *      git tag `<插件目录>-v<版本>` 对齐；内联 base64 图标须与库内 icon.svg 一致
 *   6. 所有 tag `dsh-<名>-v<版本>` 指向的提交里，该插件 package.json 版本须与 tag 一致
 *
 * 注意：index.json 里的 source.commit 与 tag 校验需要完整 git 历史与 tag，
 * GitHub Actions 需 `fetch-depth: 0`。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..', '..');

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const PACKAGE_NAME_MAX_LENGTH = 214;
const NUMERIC = '(?:0|[1-9]\\d*)';
const PRERELEASE_PART = `(?:${NUMERIC}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;
const SEMVER = new RegExp(
  `^${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-${PRERELEASE_PART}(?:\\.${PRERELEASE_PART})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`,
);
const COMMIT = /^[0-9a-f]{40}$/;
const PATH_SEGMENT = /^[A-Za-z0-9._@+-]+$/;
const LANGUAGE_ID = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/;
const DATA_ICON = /^data:(?:image\/svg\+xml|image\/png|image\/jpeg|image\/webp);base64,([A-Za-z0-9+/]*={0,2})$/;
const BASE64_BODY = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_INLINE_ICON_BYTES = 32 * 1024;
const MAX_PUBLISH_TIMESTAMP = 1e11;

// 内部敏感词表：base64 编码存放，避免词表本身把内部项目名/用户名带进公开仓库文本。
// 解码后为 JSON 字符串数组（npm 私有 scope、内部工具台名、内部项目名、本机用户名）。
const PRIVATE_WORDS_B64 =
  'WyJAbG9jYWwiLCJWaWJlVG9vbHMiLCJBQUNvZGUiLCJBQVByb2dyYW1zIiwiS25vd1UiLCJtaWRveiJd';
export const PRIVATE_WORDS = JSON.parse(Buffer.from(PRIVATE_WORDS_B64, 'base64').toString('utf8'));

const SENSITIVE_WORD_RE = new RegExp(
  PRIVATE_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'gi',
);
// 内部任务号样式（只报样式名，不回显原文）
const SENSITIVE_PATTERNS = [
  { label: 'T-####（任务号样式）', re: /\bT-\d{4}\b/ },
  { label: 'P-###（任务号样式）', re: /\bP-\d{3}\b/ },
];

const FORBIDDEN_TRACKED = [
  { re: /(^|\/)node_modules\//, label: 'node_modules/' },
  { re: /(^|\/)runtime\//, label: 'runtime/' },
  { re: /(^|\/)__pycache__\//, label: '__pycache__/' },
  { re: /\.log$/, label: '*.log' },
  { re: /\.bak($|_)/, label: '*.bak*' },
  { re: /(^|\/)\.env(\.|$)/, label: '.env' },
  { re: /(^|\/)\.DS_Store$/, label: '.DS_Store' },
  { re: /(^|\/)Thumbs\.db$/, label: 'Thumbs.db' },
];

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function globToRegExp(glob) {
  let out = '^';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
        if (glob[i + 1] === '/') i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return new RegExp(`${out}$`);
}

export function mentionsVersion(text, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![0-9A-Za-z.\\-])${escaped}(?![0-9A-Za-z.\\-])`).test(text);
}

/**
 * 收集 cordis.patch.yml 里的 name 字段值。
 * 单插件补丁一般只有一项（= 包名）；预设类插件的补丁会引用多个上游插件（@deepseek-ai/...）。
 */
export function collectPatchNames(text) {
  return [...text.matchAll(/^\s*-?\s*name:\s*['"]?([^'"#\s]+)['"]?\s*$/gm)].map((m) => m[1]);
}

/** 判定 cordis.patch.yml 是否合法引用自身包名（或是一个 @deepseek-ai/dsh-agent-preset 预设定义）。 */
export function patchNamesMatchPackage(text, pkgName) {
  const names = collectPatchNames(text);
  if (names.length === 0) return { ok: false, reason: '未找到 name 字段', names };
  const selfRef = names.some((n) => n === pkgName || n.startsWith(`${pkgName}/`));
  const presetDef = names.includes('@deepseek-ai/dsh-agent-preset') && /^\s*-\s*id:\s*preset-/m.test(text);
  if (!selfRef && !presetDef) {
    return { ok: false, reason: `未找到引用自身包名 ${pkgName}（或 ${pkgName}/<子路径>）的 name 字段，也不是预设定义`, names };
  }
  return { ok: true, names };
}

/** 扫描文本里的内部敏感词与任务号样式；只返回位置与序号，不回显敏感词原文。 */
export function scanSensitiveText(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const lineNo = index + 1;
    SENSITIVE_WORD_RE.lastIndex = 0;
    let match;
    while ((match = SENSITIVE_WORD_RE.exec(line)) !== null) {
      const wordIndex = PRIVATE_WORDS.findIndex((w) => w.toLowerCase() === match[0].toLowerCase()) + 1;
      hits.push({ kind: 'word', wordIndex, line: lineNo });
    }
    for (const { label, re } of SENSITIVE_PATTERNS) {
      if (re.test(line)) hits.push({ kind: 'pattern', label, line: lineNo });
    }
  });
  return hits;
}

// ---------------------------------------------------------------------------
// DSH 插件市场索引格式 1 校验（规则对齐 DSH 内置 parseMarketIndex；DSH 升级后需复核）
// ---------------------------------------------------------------------------

export class MarketIndexError extends Error {
  constructor(jsonPath, reason) {
    super(`${jsonPath} ${reason}`);
    this.name = 'MarketIndexError';
    this.jsonPath = jsonPath;
    this.reason = reason;
  }
}

function mfail(jsonPath, reason) {
  throw new MarketIndexError(jsonPath, reason);
}

function objectAt(value, jsonPath) {
  if (!isPlainObject(value)) mfail(jsonPath, 'must be an object');
  return value;
}

function stringAt(value, jsonPath) {
  if (typeof value !== 'string' || value.trim() === '') mfail(jsonPath, 'must be a non-empty string');
  return value;
}

function localizedText(value, jsonPath) {
  if (typeof value === 'string') return stringAt(value, jsonPath);
  const obj = objectAt(value, jsonPath);
  const out = {};
  for (const [lang, member] of Object.entries(obj)) {
    if (!LANGUAGE_ID.test(lang)) mfail(`${jsonPath}.${lang}`, 'must be keyed by a lowercase language id');
    out[lang] = stringAt(member, `${jsonPath}.${lang}`);
  }
  if (!Object.hasOwn(out, 'en')) mfail(jsonPath, 'must contain en');
  return out;
}

function httpUrl(value, jsonPath, protocols) {
  const text = stringAt(value, jsonPath);
  let url;
  try {
    url = new URL(text);
  } catch {
    mfail(jsonPath, 'must be an absolute URL');
  }
  if (!protocols.includes(url.protocol)) mfail(jsonPath, `must use ${protocols.join(' or ')}`);
  if (url.username !== '' || url.password !== '') mfail(jsonPath, 'must not contain credentials');
  if (url.href.includes('?') || url.href.includes('#')) mfail(jsonPath, 'must not contain a query or fragment');
  return url;
}

function gitUrl(value, jsonPath) {
  const url = httpUrl(value, jsonPath, ['https:']);
  if (url.href !== value) mfail(jsonPath, 'must be a canonical URL');
  if (!/^(?:\/[^/]+){2,}$/u.test(url.pathname)) mfail(jsonPath, 'must name a repository with at least two path segments');
  if (/\.(?:tgz|tar\.gz)$/iu.test(url.pathname)) mfail(jsonPath, 'must name a repository, not a tarball');
  return url.href;
}

function packagePath(value, jsonPath) {
  const text = stringAt(value, jsonPath);
  const segments = text.split('/');
  if (segments.some((s) => s === '.' || s === '..' || !PATH_SEGMENT.test(s))) {
    mfail(jsonPath, 'must be a relative directory of letters, digits, and ._@+- segments without . or ..');
  }
  return text;
}

function parseDeclaration(value, jsonPath, withOrder) {
  const obj = objectAt(value, jsonPath);
  const decl = { title: localizedText(obj.title, `${jsonPath}.title`) };
  if (withOrder) {
    if (obj.order !== 'asc' && obj.order !== 'desc') mfail(`${jsonPath}.order`, 'must be "asc" or "desc"');
    decl.order = obj.order;
  }
  return decl;
}

function parseDeclarations(value, jsonPath, withOrder) {
  const out = {};
  for (const [id, member] of Object.entries(objectAt(value, jsonPath))) {
    if (id === '') mfail(jsonPath, 'must not declare an empty id');
    out[id] = parseDeclaration(member, `${jsonPath}.${id}`, withOrder);
  }
  return out;
}

function parseIndexMetadata(value, jsonPath) {
  const obj = value === undefined ? {} : objectAt(value, jsonPath);
  return {
    categories: obj.categories === undefined ? {} : parseDeclarations(obj.categories, `${jsonPath}.categories`, false),
    labels: obj.labels === undefined ? {} : parseDeclarations(obj.labels, `${jsonPath}.labels`, false),
    sortKeys: obj.sortKeys === undefined ? {} : parseDeclarations(obj.sortKeys, `${jsonPath}.sortKeys`, true),
  };
}

function declaredId(value, jsonPath, declared) {
  const id = stringAt(value, jsonPath);
  if (!Object.hasOwn(declared, id)) mfail(jsonPath, `references undeclared id ${JSON.stringify(id)}`);
  return id;
}

function parsePluginMetadata(value, jsonPath, indexMeta) {
  const obj = value === undefined || value === null ? {} : objectAt(value, jsonPath);
  const read = (key) => (obj[key] === undefined || obj[key] === null ? undefined : obj[key]);

  const categoryRaw = read('category');
  const category = categoryRaw === undefined ? undefined : declaredId(categoryRaw, `${jsonPath}.category`, indexMeta.categories);

  const keywordsRaw = read('keywords');
  let keywords = [];
  if (keywordsRaw !== undefined) {
    if (!Array.isArray(keywordsRaw)) mfail(`${jsonPath}.keywords`, 'must be an array');
    keywords = keywordsRaw.map((k, i) => {
      if (typeof k !== 'string') mfail(`${jsonPath}.keywords[${i}]`, 'must be a string');
      return k;
    });
  }

  const labelsRaw = read('labels');
  let labels = [];
  if (labelsRaw !== undefined) {
    if (!Array.isArray(labelsRaw)) mfail(`${jsonPath}.labels`, 'must be an array');
    labels = labelsRaw.map((l, i) => declaredId(l, `${jsonPath}.labels[${i}]`, indexMeta.labels));
    if (new Set(labels).size !== labels.length) mfail(`${jsonPath}.labels`, 'must not repeat a label');
  }

  const sortKeysRaw = read('sortKeys');
  const sortKeys = {};
  if (sortKeysRaw !== undefined) {
    for (const [id, sortValue] of Object.entries(objectAt(sortKeysRaw, `${jsonPath}.sortKeys`))) {
      declaredId(id, `${jsonPath}.sortKeys.${id}`, indexMeta.sortKeys);
      if (sortValue === null) continue;
      if (typeof sortValue !== 'number' || !Number.isFinite(sortValue)) {
        mfail(`${jsonPath}.sortKeys.${id}`, 'must be a finite number');
      }
      sortKeys[id] = sortValue;
    }
  }

  return { ...(category === undefined ? {} : { category }), keywords, labels, sortKeys };
}

function parseIcon(value, jsonPath, indexUrl) {
  const text = stringAt(value, jsonPath);
  if (text.startsWith('data:')) {
    const match = DATA_ICON.exec(text);
    const payload = match?.[1];
    if (payload === undefined || payload === '' || !BASE64_BODY.test(payload)) {
      mfail(jsonPath, 'must be a base64 SVG, PNG, JPEG, or WebP data URL');
    }
    const bytes = (payload.length / 4) * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
    if (bytes > MAX_INLINE_ICON_BYTES) mfail(jsonPath, `must not exceed ${MAX_INLINE_ICON_BYTES / 1024} KiB of decoded bytes`);
    return text;
  }
  if (indexUrl.protocol.startsWith('git+') && !URL.canParse(text)) {
    mfail(jsonPath, 'Git indexes require an absolute HTTPS or inline icon URL');
  }
  let resolved;
  try {
    resolved = new URL(text, indexUrl);
  } catch {
    mfail(jsonPath, 'must be a URL reference');
  }
  if (resolved.protocol !== 'https:' && (resolved.origin === 'null' || resolved.origin !== indexUrl.origin)) {
    mfail(jsonPath, 'must resolve to https or the index origin');
  }
  return resolved.href;
}

function parseHomepage(value, jsonPath) {
  const text = stringAt(value, jsonPath);
  if (!URL.canParse(text)) mfail(jsonPath, 'must be an absolute URL');
  const url = new URL(text);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') mfail(jsonPath, 'must use https: or http:');
  return url.href;
}

function parseRepository(value, jsonPath) {
  const obj = objectAt(value, jsonPath);
  const url = httpUrl(obj.url, `${jsonPath}.url`, ['https:', 'http:']).href;
  const directory = obj.directory === undefined ? undefined : packagePath(obj.directory, `${jsonPath}.directory`);
  return { url, ...(directory === undefined ? {} : { directory }) };
}

function parseSource(value, jsonPath) {
  const obj = objectAt(value, jsonPath);
  if (obj.type === 'npm') {
    const registry = obj.registry === undefined ? undefined : httpUrl(obj.registry, `${jsonPath}.registry`, ['https:', 'http:']).href;
    return { type: 'npm', ...(registry === undefined ? {} : { registry }) };
  }
  if (obj.type === 'git') {
    const commit = stringAt(obj.commit, `${jsonPath}.commit`);
    if (!COMMIT.test(commit)) mfail(`${jsonPath}.commit`, 'must be a lowercase 40-hex-digit commit SHA');
    const dir = obj.path === undefined ? undefined : packagePath(obj.path, `${jsonPath}.path`);
    return { type: 'git', url: gitUrl(obj.url, `${jsonPath}.url`), commit, ...(dir === undefined ? {} : { path: dir }) };
  }
  mfail(`${jsonPath}.type`, 'must be "npm" or "git"');
}

function parseEngines(value, jsonPath) {
  const obj = objectAt(value, jsonPath);
  if (obj.dsh === undefined) return {};
  const range = stringAt(obj.dsh, `${jsonPath}.dsh`);
  if (range.startsWith('workspace:')) mfail(`${jsonPath}.dsh`, 'must not be a workspace: range');
  // 简化版 SemVer range 检查（完整语法由 DSH 的 semver.validRange 把关）
  const comparators = range.split(/\s+/).filter(Boolean).flatMap((part) => part.split('||')).filter(Boolean);
  const comparatorRe = /^(?:[<>=~^]+)?v?(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?$/;
  if (comparators.length === 0 || !comparators.every((c) => comparatorRe.test(c))) {
    mfail(`${jsonPath}.dsh`, 'must be a SemVer range');
  }
  return { dsh: range };
}

function parseMarketVersion(value, jsonPath) {
  const obj = objectAt(value, jsonPath);
  const version = stringAt(obj.version, `${jsonPath}.version`);
  if (!SEMVER.test(version)) mfail(`${jsonPath}.version`, 'must be an exact SemVer version');
  const ts = obj.publishTimestamp;
  if (typeof ts !== 'number' || !Number.isInteger(ts) || ts < 0 || ts >= MAX_PUBLISH_TIMESTAMP) {
    mfail(`${jsonPath}.publishTimestamp`, 'must be an integer number of Unix seconds in [0, 10^11)');
  }
  return {
    version,
    publishTimestamp: ts,
    source: parseSource(obj.source, `${jsonPath}.source`),
    engines: obj.engines === undefined ? {} : parseEngines(obj.engines, `${jsonPath}.engines`),
  };
}

function parseMarketPlugin(value, jsonPath, indexMeta, indexUrl) {
  const obj = objectAt(value, jsonPath);
  const name = stringAt(obj.name, `${jsonPath}.name`);
  if (name.length > PACKAGE_NAME_MAX_LENGTH || !PACKAGE_NAME.test(name)) mfail(`${jsonPath}.name`, 'must be a valid npm package name');

  const title = obj.title === undefined ? undefined : localizedText(obj.title, `${jsonPath}.title`);
  const description = obj.description === undefined ? undefined : localizedText(obj.description, `${jsonPath}.description`);
  const icon = obj.icon === undefined ? undefined : parseIcon(obj.icon, `${jsonPath}.icon`, indexUrl);
  const author = obj.author === undefined ? undefined : stringAt(obj.author, `${jsonPath}.author`);
  const homepage = obj.homepage === undefined ? undefined : parseHomepage(obj.homepage, `${jsonPath}.homepage`);
  const repository = obj.repository === undefined ? undefined : parseRepository(obj.repository, `${jsonPath}.repository`);

  if (!Array.isArray(obj.versions) || obj.versions.length === 0) mfail(`${jsonPath}.versions`, 'must be a non-empty array');
  const seen = new Set();
  const versions = obj.versions.map((member, i) => {
    const at = `${jsonPath}.versions[${i}]`;
    const parsed = parseMarketVersion(member, at);
    if (seen.has(parsed.version)) mfail(`${at}.version`, `duplicates ${parsed.version}`);
    seen.add(parsed.version);
    return parsed;
  });

  return {
    name,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    ...(icon === undefined ? {} : { icon }),
    ...(author === undefined ? {} : { author }),
    ...(homepage === undefined ? {} : { homepage }),
    ...(repository === undefined ? {} : { repository }),
    metadata: parsePluginMetadata(obj.metadata, `${jsonPath}.metadata`, indexMeta),
    versions,
  };
}

/**
 * 校验插件市场索引格式 1。校验通过返回归一化后的对象；不通过抛 MarketIndexError。
 * @param {unknown} value 已 JSON.parse 的索引文档
 * @param {string} indexUrl 索引来源地址（git 索引形如 git+https://host/owner/repo.git）
 */
export function parseMarketIndex(value, indexUrl) {
  if (!URL.canParse(indexUrl)) mfail('$', 'index URL must be an absolute URL');
  const base = new URL(indexUrl);
  const root = objectAt(value, '$');
  if (root.format !== 1) mfail('$.format', 'must be 1');
  const metadata = parseIndexMetadata(root.metadata, '$.metadata');
  if (!Array.isArray(root.plugins)) mfail('$.plugins', 'must be an array');
  const names = new Set();
  const plugins = root.plugins.map((entry, i) => {
    const parsed = parseMarketPlugin(entry, `$.plugins[${i}]`, metadata, base);
    if (names.has(parsed.name)) mfail(`$.plugins[${i}].name`, `duplicates ${parsed.name}`);
    names.add(parsed.name);
    return parsed;
  });
  const title = localizedText(root.title, '$.title');
  const description = root.description === undefined ? undefined : localizedText(root.description, '$.description');
  return { format: 1, title, ...(description === undefined ? {} : { description }), metadata, plugins };
}

// ---------------------------------------------------------------------------
// 仓库检查
// ---------------------------------------------------------------------------

function runGit(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
}

function flattenExports(value, keys = []) {
  if (typeof value === 'string') return [{ keys, target: value }];
  if (isPlainObject(value)) {
    const out = [];
    for (const [key, member] of Object.entries(value)) out.push(...flattenExports(member, [...keys, key]));
    return out;
  }
  return [];
}

function findPowerShell() {
  const names = process.platform === 'win32' ? ['pwsh', 'powershell'] : ['pwsh'];
  for (const name of names) {
    try {
      execFileSync(name, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 20000 });
      return name;
    } catch {
      /* try next */
    }
  }
  return null;
}

function parsePowerShellFile(psExe, file) {
  const command =
    '$t=$null;$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:CI_PS_FILE,[ref]$t,[ref]$e);' +
    'if($e.Count -gt 0){$e|ForEach-Object{Write-Output $_.Message};exit 1}';
  try {
    execFileSync(psExe, ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, CI_PS_FILE: file },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
    });
    return null;
  } catch (error) {
    const detail = `${error.stdout || ''}${error.stderr || ''}`.trim().split(/\r?\n/)[0] || error.message;
    return detail;
  }
}

export function checkRepo(root = DEFAULT_ROOT) {
  const passes = [];
  const errors = [];
  const notes = [];
  const ok = (message) => passes.push(message);
  const fail = (message) => errors.push(message);
  const note = (message) => notes.push(message);
  const group = (label, fn) => {
    const errs = [];
    try {
      fn(errs);
    } catch (error) {
      errs.push(`${label}：意外错误 ${error && error.message ? error.message : error}`);
    }
    if (errs.length) for (const e of errs) fail(e);
    else ok(label);
  };

  let tracked;
  try {
    tracked = runGit(root, ['ls-files', '-z']).split('\0').filter(Boolean);
  } catch (error) {
    fail(`git ls-files 失败（需要在 git 仓库内运行，且 git 在 PATH 中）：${error.message}`);
    return { ok: false, passes, errors, notes };
  }

  const psExe = findPowerShell();
  if (!psExe) note('未找到 pwsh / powershell，本次跳过 .ps1 解析校验（BOM 检查照常）');

  const topDirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('dsh-'))
    .map((d) => d.name)
    .sort();

  const plugins = [];

  for (const dir of topDirs) {
    const rels = tracked.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1));
    const pkgPath = path.join(root, dir, 'package.json');
    if (!existsSync(pkgPath)) {
      const nonKeep = rels.filter((r) => r !== '.gitkeep');
      if (nonKeep.length > 0) fail(`${dir}: 目录内有已跟踪文件但缺少 package.json`);
      else note(`${dir}: 仅占位（.gitkeep），跳过`);
      continue;
    }
    plugins.push(dir);

    // ---- 清单契约 -------------------------------------------------------
    let pkg = null;
    group(`${dir}: 清单契约（包名 / version / dsh.bundle / exports / files / cordis.patch.yml / client）`, (errs) => {
      try {
        pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      } catch (error) {
        errs.push(`${dir}/package.json 不是合法 JSON：${error.message}`);
        return;
      }
      if (pkg.name !== dir) errs.push(`${dir}: package.json name=${JSON.stringify(pkg.name)}，应等于目录名 ${dir}`);
      if (typeof pkg.name === 'string' && (pkg.name.length > PACKAGE_NAME_MAX_LENGTH || !PACKAGE_NAME.test(pkg.name))) {
        errs.push(`${dir}: package.json name 不是合法 npm 包名`);
      }
      if (pkg.private === true) errs.push(`${dir}/package.json: 公开插件不得带 "private": true`);
      if (typeof pkg.version !== 'string' || !SEMVER.test(pkg.version)) {
        errs.push(`${dir}/package.json: version 不是精确 SemVer（当前 ${JSON.stringify(pkg.version)}）`);
      }
      if (rels.includes('.gitkeep')) errs.push(`${dir}/.gitkeep 仍被跟踪：插件已落位后应删除占位文件`);

      for (const rel of rels) {
        const hit = FORBIDDEN_TRACKED.find((f) => f.re.test(`${dir}/${rel}`));
        if (hit) errs.push(`${dir}/${rel}: 禁止提交的产物被跟踪（${hit.label}）`);
      }

      // dsh.bundle.patch
      const patch = pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch;
      if (typeof patch !== 'string' || patch.trim() === '') {
        errs.push(`${dir}/package.json: 缺少 dsh.bundle.patch`);
      } else {
        const patchRel = patch.replace(/^\.\//, '');
        if (patchRel.startsWith('..') || !rels.includes(patchRel)) errs.push(`${dir}/package.json: dsh.bundle.patch 指向的 ${patch} 不存在`);
      }

      // exports 目标存在
      const flattened = flattenExports(pkg.exports);
      if (flattened.length === 0) errs.push(`${dir}/package.json: 缺少 exports`);
      for (const { keys, target } of flattened) {
        if (!target.startsWith('./')) {
          errs.push(`${dir}/package.json: exports ${keys.join(' > ')} 的目标 ${target} 必须是以 ./ 开头的相对路径`);
          continue;
        }
        const pattern = target.replace(/^\.\//, '');
        if (pattern.includes('..') || !rels.some((r) => globToRegExp(pattern).test(r))) {
          errs.push(`${dir}/package.json: exports ${keys.join(' > ')} 指向的 ${target} 在插件目录中不存在`);
        }
      }

      // files 每项都要匹配到真实文件
      if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
        errs.push(`${dir}/package.json: files 必须是非空数组`);
      } else {
        for (const entry of pkg.files) {
          if (typeof entry !== 'string' || entry.trim() === '') {
            errs.push(`${dir}/package.json: files 含空项或非字符串`);
            continue;
          }
          const pattern = entry.replace(/^\.\//, '');
          const probe = pattern.endsWith('/') ? `${pattern}**` : pattern;
          if (pattern.includes('..') || !rels.some((r) => globToRegExp(probe).test(r))) {
            errs.push(`${dir}/package.json: files 项 ${JSON.stringify(entry)} 没有匹配到任何文件（悬空项）`);
          }
        }
      }

      // cordis.patch.yml 必须引用自身包名（预设类插件允许只定义 @deepseek-ai/dsh-agent-preset 预设）
      const patchRel = typeof patch === 'string' ? patch.replace(/^\.\//, '') : '';
      if (patchRel && rels.includes(patchRel)) {
        const text = readFileSync(path.join(root, dir, patchRel), 'utf8');
        const verdict = patchNamesMatchPackage(text, pkg.name);
        if (!verdict.ok) errs.push(`${dir}/${patchRel}: ${verdict.reason}`);
      }

      // client 入口里出现包名（命名空间/模块 id 不应残留旧名）
      const clientEntry = flattened.find((e) => e.keys.length === 1 && e.keys[0] === './client');
      if (clientEntry && clientEntry.target.startsWith('./')) {
        const clientRel = clientEntry.target.replace(/^\.\//, '');
        if (rels.includes(clientRel)) {
          const text = readFileSync(path.join(root, dir, clientRel), 'utf8');
          if (typeof pkg.name === 'string' && !text.includes(pkg.name)) {
            errs.push(`${dir}/${clientRel}: client 入口里没有出现包名 ${pkg.name}（检查模块 id / locale 命名空间是否漏改）`);
          }
        }
      }
    });

    // ---- 脱敏扫描 -------------------------------------------------------
    group(`${dir}: 脱敏扫描（${rels.length} 个已跟踪文件）`, (errs) => {
      for (const rel of rels) {
        let text;
        try {
          text = readFileSync(path.join(root, dir, rel), 'utf8');
        } catch {
          errs.push(`${dir}/${rel}: 文件在磁盘上不存在或不可读`);
          continue;
        }
        for (const hit of scanSensitiveText(text)) {
          const what = hit.kind === 'word' ? `内部敏感词 #${hit.wordIndex}` : hit.label;
          errs.push(`${dir}/${rel}:${hit.line} 命中${what}`);
        }
      }
    });

    // ---- 文档版本 -------------------------------------------------------
    if (pkg) {
      group(`${dir}: README / CHANGELOG 版本与包名`, (errs) => {
        const readmeRel = 'README.md';
        const changelogRel = 'CHANGELOG.md';
        if (!rels.includes(readmeRel)) {
          errs.push(`${dir}: 缺少 README.md`);
        } else {
          const text = readFileSync(path.join(root, dir, readmeRel), 'utf8');
          if (!mentionsVersion(text, pkg.version)) errs.push(`${dir}/README.md: 未出现当前版本号 ${pkg.version}`);
          if (!text.includes(pkg.name)) errs.push(`${dir}/README.md: 未出现包名 ${pkg.name}`);
        }
        if (!rels.includes(changelogRel)) {
          errs.push(`${dir}: 缺少 CHANGELOG.md`);
        } else {
          const text = readFileSync(path.join(root, dir, changelogRel), 'utf8');
          const heading = /^##[ \t]+(.+)$/m.exec(text);
          if (!heading) errs.push(`${dir}/CHANGELOG.md: 找不到 "## <版本> …" 标题`);
          else if (!mentionsVersion(heading[1], pkg.version)) {
            errs.push(`${dir}/CHANGELOG.md: 最新一条二级标题未包含当前版本 ${pkg.version}（当前标题：${heading[1].trim()}）`);
          }
        }
      });
    }

    // ---- 语法与脚本 -----------------------------------------------------
    group(`${dir}: JSON / JS 语法与 .ps1 编码解析`, (errs) => {
      const jsonFiles = rels.filter((r) => r.endsWith('.json'));
      for (const rel of jsonFiles) {
        try {
          JSON.parse(readFileSync(path.join(root, dir, rel), 'utf8'));
        } catch (error) {
          errs.push(`${dir}/${rel}: JSON 解析失败：${error.message}`);
        }
      }
      const jsFiles = rels.filter((r) => /\.(?:js|mjs|cjs)$/.test(r));
      for (const rel of jsFiles) {
        try {
          execFileSync(process.execPath, ['--check', path.join(root, dir, rel)], {
            stdio: ['ignore', 'pipe', 'pipe'],
            encoding: 'utf8',
            timeout: 30000,
          });
        } catch (error) {
          const detail = `${error.stderr || ''}${error.stdout || ''}`.trim().split(/\r?\n/).slice(0, 3).join(' | ') || error.message;
          errs.push(`${dir}/${rel}: node --check 失败：${detail}`);
        }
      }
      const psFiles = rels.filter((r) => r.endsWith('.ps1'));
      for (const rel of psFiles) {
        const abs = path.join(root, dir, rel);
        const bytes = readFileSync(abs);
        const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
        if (!hasBom) errs.push(`${dir}/${rel}: 缺少 UTF-8 BOM（Windows PowerShell 5.1 会把中文按 ANSI 读坏）`);
        if (psExe) {
          const detail = parsePowerShellFile(psExe, abs);
          if (detail) errs.push(`${dir}/${rel}: PowerShell 解析失败：${detail}`);
        }
      }
    });
  }

  // ---- 全仓库脱敏扫描（插件目录之外：根文档 / index.json / 工作流 / 自检脚本） ----
  group(`全仓库脱敏扫描（插件目录之外的 ${tracked.filter((f) => !f.startsWith('dsh-')).length} 个已跟踪文件）`, (errs) => {
    for (const rel of tracked) {
      if (rel.startsWith('dsh-')) continue; // 插件目录已在上面逐个扫描
      let text;
      try {
        text = readFileSync(path.join(root, rel), 'utf8');
      } catch {
        errs.push(`${rel}: 文件在磁盘上不存在或不可读`);
        continue;
      }
      for (const hit of scanSensitiveText(text)) {
        const what = hit.kind === 'word' ? `内部敏感词 #${hit.wordIndex}` : hit.label;
        errs.push(`${rel}:${hit.line} 命中${what}`);
      }
    }
  });

  // ---- index.json 格式 ---------------------------------------------------
  let indexDoc = null;
  group('根 index.json 格式校验（DSH 插件市场索引格式 1）', (errs) => {
    const indexPath = path.join(root, 'index.json');
    if (!existsSync(indexPath)) {
      errs.push('缺少根 index.json');
      return;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(indexPath, 'utf8'));
    } catch (error) {
      errs.push(`index.json 不是合法 JSON：${error.message}`);
      return;
    }
    try {
      indexDoc = parseMarketIndex(raw, 'git+https://example.invalid/owner/repo.git');
    } catch (error) {
      errs.push(`index.json 不符合格式 1：${error.message}`);
    }
  });

  // ---- index.json 与仓库 / 提交 / tag / 图标对齐 --------------------------
  if (indexDoc) {
    group('index.json 与 package.json / source.commit / tag / 内联图标对齐', (errs) => {
      const byName = new Map(indexDoc.plugins.map((p) => [p.name, p]));
      for (const dir of plugins) {
        if (!byName.has(dir)) errs.push(`${dir}: 插件已落位但未在 index.json 的 plugins 里登记`);
      }
      for (const entry of indexDoc.plugins) {
        const dir = entry.name;
        const pkgPath = path.join(root, dir, 'package.json');
        if (!existsSync(pkgPath)) {
          errs.push(`index.json 条目 ${entry.name}: 仓库里找不到 ${dir}/package.json`);
          continue;
        }
        let curPkg;
        try {
          curPkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        } catch {
          errs.push(`index.json 条目 ${dir}: ${dir}/package.json 无法解析`);
          continue;
        }
        if (!entry.versions.some((v) => v.version === curPkg.version)) {
          errs.push(`${dir}: package.json 当前版本 ${curPkg.version} 未收录进 index.json 的 versions`);
        }
        if (entry.repository && entry.repository.directory !== undefined && entry.repository.directory !== dir) {
          errs.push(`index.json ${dir}: repository.directory=${JSON.stringify(entry.repository.directory)}，应与目录名 ${dir} 一致`);
        }
        if (entry.icon && entry.icon.startsWith('data:')) {
          const match = DATA_ICON.exec(entry.icon);
          const iconFile = path.join(root, dir, 'icon.svg');
          if (match && existsSync(iconFile)) {
            const decoded = Buffer.from(match[1], 'base64');
            if (!decoded.equals(readFileSync(iconFile))) {
              errs.push(`index.json ${dir}: 内联图标解码后与 ${dir}/icon.svg 不一致，请用 icon.svg 重新生成 base64`);
            }
          }
        }
        for (const version of entry.versions) {
          if (version.source.type !== 'git') continue;
          const commit = version.source.commit;
          const shortSha = commit.slice(0, 12);
          try {
            runGit(root, ['cat-file', '-e', `${commit}^{commit}`]);
          } catch {
            errs.push(`index.json ${dir}@${version.version}: source.commit ${shortSha}… 在 git 历史中不存在（CI 需 fetch-depth: 0）`);
            continue;
          }
          const pdir = version.source.path ?? '.';
          try {
            const pkgRaw = runGit(root, ['show', `${commit}:${pdir}/package.json`]);
            const pinned = JSON.parse(pkgRaw);
            if (pinned.name !== dir) errs.push(`index.json ${dir}@${version.version}: 该提交下 package.json 的 name=${JSON.stringify(pinned.name)}`);
            if (pinned.version !== version.version) errs.push(`index.json ${dir}@${version.version}: 该提交下 package.json 的 version=${pinned.version}`);
          } catch {
            errs.push(`index.json ${dir}@${version.version}: 提交 ${shortSha}… 下读不到 ${pdir}/package.json`);
          }
          const tag = `${dir}-v${version.version}`;
          let tagCommit = '';
          try {
            tagCommit = runGit(root, ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`]).trim();
          } catch {
            tagCommit = '';
          }
          if (!tagCommit) errs.push(`index.json ${dir}@${version.version}: 缺少 tag ${tag}（发版需在对应提交打附注 tag 并 push）`);
          else if (tagCommit !== commit) errs.push(`index.json ${dir}@${version.version}: tag ${tag} 指向 ${tagCommit.slice(0, 12)}…，与 source.commit ${shortSha}… 不一致`);
        }
      }
    });
  }

  // ---- git tag 与 package.json 版本对齐 ----------------------------------
  let allTags = [];
  try {
    allTags = runGit(root, ['tag', '--list']).split(/\r?\n/).filter(Boolean);
  } catch {
    allTags = [];
  }
  const pluginTags = allTags.filter((t) => /^dsh-.+-v\d+\.\d+\.\d+/.test(t));
  if (pluginTags.length === 0) {
    note('仓库里还没有 dsh-*-v* tag，跳过 tag 校验');
  } else {
    group(`git tag 与 package.json 版本对齐（${pluginTags.length} 个 tag）`, (errs) => {
      for (const tag of pluginTags) {
        const m = /^(dsh-.+)-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.exec(tag);
        if (!m) {
          errs.push(`tag ${tag}: 名称不符合 <插件目录>-v<版本>`);
          continue;
        }
        const [, dir, ver] = m;
        let commit;
        try {
          commit = runGit(root, ['rev-list', '-n', '1', tag]).trim();
        } catch {
          errs.push(`tag ${tag}: 无法解析到提交`);
          continue;
        }
        let pinned;
        try {
          pinned = JSON.parse(runGit(root, ['show', `${commit}:${dir}/package.json`]));
        } catch {
          errs.push(`tag ${tag}: 指向的提交里读不到 ${dir}/package.json`);
          continue;
        }
        if (pinned.name !== dir) errs.push(`tag ${tag}: 该提交下 package.json 的 name=${JSON.stringify(pinned.name)}，与目录 ${dir} 不一致`);
        if (pinned.version !== ver) errs.push(`tag ${tag}: 该提交下 package.json 的 version=${pinned.version}，与 tag 版本 ${ver} 不一致`);
      }
    });
  }

  return { ok: errors.length === 0, passes, errors, notes };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) {
      args.root = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`仓库自检：${args.root}`);
  const result = checkRepo(args.root);
  for (const message of result.passes) console.log(`  ok    ${message}`);
  for (const message of result.notes) console.log(`  note  ${message}`);
  for (const message of result.errors) console.log(`  FAIL  ${message}`);
  console.log(`\n结果：通过 ${result.passes.length} 组，失败 ${result.errors.length} 项`);
  process.exit(result.ok ? 0 : 1);
}

const invokedDirectly =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();