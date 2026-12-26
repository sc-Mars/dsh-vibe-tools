/**
 * context-cost-panel（host）
 *
 * 只做一件事：把 DSH 本地会话日志里的 token 用量，按「渠道 provider」聚合，
 * 并按 DeepSeek 官方峰谷价估算费用，供客户端面板读取。
 *
 * 数据源：<DSH_HOME>/sessions/<cwd编码>/<sessionId>/session.v4.jsonl.zstd
 *   - model/selection / request/header.config → provider + model
 *   - assistant/message.data.usage + compaction/summary.data.usage → token 四类
 *   - 事件 time（ms）→ 峰/谷（北京时间工作日 9-12、14-18 为峰，节假日按工作日近似）
 *
 * 只读：不写 DSH 数据，只读会话日志；缓存与偏好落在 <DSH_HOME>/context-cost/（默认 ~/.dsh/context-cost/）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const name = 'dsh-cost-lens';
export const inject = ['connection'];

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
/** DSH 数据根：遵循 DSH_HOME，默认 ~/.dsh。 */
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
/** 插件运行期数据（缓存 / 偏好 / 渠道别名 / 宿主版本戳）：<DSH_HOME>/context-cost/。 */
const DATA_DIR = path.join(DSH_HOME, 'context-cost');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const ALIAS_FILE = path.join(DATA_DIR, 'aliases.json');
const PREFS_FILE = path.join(DATA_DIR, 'prefs.json');
const HOST_STAMP_FILE = path.join(DATA_DIR, 'host.json');
const HOST_VERSION = '0.6.2';
const RANGE_IDS = ['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'all'];
const CACHE_HIERARCHY_VERSION = 1;

function loadAliases() {
  try {
    const parsed = JSON.parse(fs.readFileSync(ALIAS_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  return {};
}

function saveAliases(aliases) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(ALIAS_FILE, JSON.stringify(aliases || {}, null, 2), 'utf8');
  } catch {}
}

/** 面板偏好（时间范围 + 隐藏渠道列表）。落 <DSH_HOME>/context-cost/prefs.json，跨 DSH 重启/换端口仍有效。 */
function loadPrefs() {
  try {
    const parsed = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  return {};
}

function savePrefs(prefs) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PREFS_FILE, JSON.stringify(prefs || {}, null, 2), 'utf8');
  } catch {}
}

/**
 * 宿主侧版本戳：区分「client 刷新了」和「host 真的重载了」。
 * DSH 刷新页面只换 client bundle；host 的 index.js 不重载时旧范围白名单仍生效
 * （新 range 会被静默按近 7 天算），所以每次 apply 落一个时间戳供面板/排障核对。
 */
function stampHost() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HOST_STAMP_FILE,
      JSON.stringify({ version: HOST_VERSION, pid: process.pid, loadedAt: Date.now() }), 'utf8');
  } catch {}
}

// DeepSeek 官方价（人民币 / 百万 tokens）；[峰时, 谷时]
// 2026-11-21 用官方账单 CSV 核对：命中 0.02/0.04、未命中 1/2、输出 4/8 元/百万 —— 标价正确。
// 之前估算偏低的根因是本地会话日志只留存了部分请求（会话日志会被压缩/清理），不是单价。
const OFFICIAL_PRICES = {
  'deepseek-flash': { hit: [0.04, 0.02], miss: [2, 1], out: [8, 4] },
  'deepseek-v4-pro': { hit: [0.3, 0.15], miss: [9, 4.5], out: [27, 13.5] },
};
function loadPrices() {
  try {
    const custom = JSON.parse(process.env.CONTEXT_COST_PRICES || '{}');
    if (custom && typeof custom === 'object' && Object.keys(custom).length) return custom;
  } catch {}
  return OFFICIAL_PRICES;
}
const PRICES = loadPrices();
const PRICE_NOTE = '单价：deepseek-flash 命中 0.02/0.04、未命中 1/2、输出 4/8 元每百万（谷/峰）；v4-pro 0.15/0.3、4.5/9、13.5/27。峰时=谷时×2。';


function beijing(ms) {
  return new Date(ms + 8 * 3600 * 1000);
}

function dayKey(ms) {
  return beijing(ms).toISOString().slice(0, 10);
}

function isPeak(ms) {
  const d = beijing(ms);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const hour = d.getUTCHours();
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
}

function num(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function decompressFrames(buf) {
  const offsets = [];
  let idx = buf.indexOf(MAGIC);
  while (idx !== -1) {
    offsets.push(idx);
    idx = buf.indexOf(MAGIC, idx + 4);
  }
  let text = '';
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i];
    const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length;
    try {
      text += zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
    } catch {
      // 帧尾不完整或误命中魔数：跳过
    }
  }
  return text;
}

function locateLog(sessionDir) {
  for (const name of ['session.v4.jsonl.zstd', 'session.v3.jsonl.zstd', 'session.jsonl']) {
    const candidate = path.join(sessionDir, name);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
    // 少数布局把日志再套一层同名目录
    const nested = path.join(candidate, name);
    try {
      if (fs.statSync(nested).isFile()) return nested;
    } catch {}
  }
  return '';
}

function listSessionDirs() {
  const root = path.join(DSH_HOME, 'sessions');
  const out = [];
  let groups = [];
  try {
    groups = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return out;
  }
  for (const group of groups) {
    const groupDir = path.join(root, group.name);
    let sessions = [];
    try {
      sessions = fs.readdirSync(groupDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      continue;
    }
    for (const session of sessions) {
      const dir = path.join(groupDir, session.name);
      const file = locateLog(dir);
      if (file) out.push({ id: session.name, cwdGroup: group.name, dir, file });
    }
  }
  return out;
}

function foldLog(file, sessionId) {
  const stat = fs.statSync(file);
  const text = decompressFrames(fs.readFileSync(file));
  let provider = '(未记录渠道)';
  let model = '';
  let lastAt = 0;
  let maxSeq = -1;
  let parentId = '';
  let origin = '';
  const buckets = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.type === 'session') {
      if (typeof ev.parentSession === 'string') parentId = ev.parentSession;
      if (typeof ev.origin === 'string') origin = ev.origin;
      continue;
    }
    const time = typeof ev.time === 'number' ? ev.time : 0;
    if (time > lastAt) lastAt = time;
    if (typeof ev.seq === 'number' && ev.seq > maxSeq) maxSeq = ev.seq;
    if (ev.type === 'model/selection' && ev.data) {
      if (typeof ev.data.provider === 'string') provider = ev.data.provider;
      if (typeof ev.data.model === 'string') model = ev.data.model;
      continue;
    }
    if (ev.type === 'request/header' && ev.data && ev.data.header && ev.data.header.config) {
      const config = ev.data.header.config;
      if (typeof config.provider === 'string' && config.provider) provider = config.provider;
      if (typeof config.model === 'string' && config.model) model = config.model;
      continue;
    }
    let usage = null;
    if (ev.type === 'assistant/message' && ev.data) usage = ev.data.usage;
    else if (ev.type === 'compaction/summary' && ev.data) {
      usage = ev.data.usage;
      if (typeof ev.data.provider === 'string' && ev.data.provider) provider = ev.data.provider;
      if (typeof ev.data.model === 'string' && ev.data.model) model = ev.data.model;
    }
    if (!usage) continue;
    const hit = num(usage.cacheReadTokens);
    const miss = num(usage.inputTokens) + num(usage.cacheWriteTokens);
    const out = num(usage.outputTokens);
    if (!hit && !miss && !out) continue;
    const key = `${provider}\u0000${model}\u0000${dayKey(time)}\u0000${isPeak(time) ? 1 : 0}`;
    const bucket = buckets.get(key) || { hit: 0, miss: 0, out: 0, n: 0 };
    bucket.hit += hit;
    bucket.miss += miss;
    bucket.out += out;
    bucket.n += 1;
    buckets.set(key, bucket);
  }
  return {
    id: sessionId,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    lastAt,
    maxSeq,
    ...(parentId ? { parentId } : {}),
    ...(origin ? { origin } : {}),
    buckets: [...buckets].map(([key, b]) => {
      const [provider, model, day, peak] = key.split('\u0000');
      return { p: provider, m: model, d: day, pk: peak === '1', hit: b.hit, miss: b.miss, out: b.out, n: b.n };
    }),
  };
}

function loadCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.sessions) return parsed;
  } catch {}
  return { version: 1, sessions: {}, archive: {} };
}

let CACHE_INSTANCE = null;
function getCache() {
  if (CACHE_INSTANCE === null) CACHE_INSTANCE = loadCache();
  return CACHE_INSTANCE;
}

let persistTimer = null;
function persistSoon() {
  if (persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      saveCache(getCache());
    } catch {}
  }, 2000);
  persistTimer.unref?.();
}

function saveCache(cache) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');
  } catch {}
}

/** 北京时间日期串（YYYY-MM-DD）按 UTC 日历加减，避开本地时区与夏令时。 */
function shiftDayKey(day, delta) {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/**
 * 时间范围 → 允许的「天」集合（北京时间切日）。
 * - today：今天（自然日）
 * - yesterday：昨天一整天
 * - 7d / 30d：含今天在内的最近 N 天（滚动窗口，保持旧口径）
 * - month：本月 1 号 ~ 今天
 * - lastmonth：上一个自然月整月（1 号 ~ 月末）
 * - all：近十年（等同全量，旧「全部」口径）
 * now 可注入，便于单测跨月/跨年/闰月边界。
 */
function allowedDays(range, now = Date.now()) {
  const today = dayKey(now);
  const days = new Set();
  if (range === 'today') {
    days.add(today);
    return days;
  }
  if (range === 'yesterday') {
    days.add(shiftDayKey(today, -1));
    return days;
  }
  if (range === 'month' || range === 'lastmonth') {
    const [y, m] = today.split('-').map(Number); // m: 1-12
    const offset = range === 'month' ? 0 : -1;
    // Date.UTC 会把越界月份自动进位/退位：1 月取「上月」不用特判
    const start = Date.UTC(y, m - 1 + offset, 1);
    const end = Date.UTC(y, m + offset, 1); // 下个月 1 号（不含）
    for (let t = start; t < end; t += 86400000) {
      const key = new Date(t).toISOString().slice(0, 10);
      if (range === 'month' && key > today) break; // 本月只算到「今天」
      days.add(key);
    }
    return days;
  }
  const count = range === '7d' ? 7 : range === '30d' ? 30 : 3650;
  for (let i = 0; i < count; i += 1) days.add(shiftDayKey(today, -i));
  return days;
}

/** 允许天数集合 → 「起 ~ 止」日期串，面板用来显式展示口径边界。 */
function rangeWindow(days) {
  const list = [...days].sort();
  return { from: list[0] || '', to: list[list.length - 1] || '' };
}

const HIDDEN_PROVIDERS = new Set(['(未记录渠道)']);

/**
 * 本次生效的隐藏渠道集合 = 内置通用项 + 面板里点「隐藏」的渠道。
 * 隐藏列表存在 <DSH_HOME>/context-cost/prefs.json 的 hiddenProviders 数组（由面板的隐藏/恢复按钮传入）。
 */
function hiddenProviderSet() {
  const set = new Set(HIDDEN_PROVIDERS);
  try {
    const prefs = loadPrefs();
    if (Array.isArray(prefs.hiddenProviders)) {
      for (const item of prefs.hiddenProviders) {
        const name = String(item || '').trim().toLowerCase();
        if (name) set.add(name);
      }
    }
  } catch {}
  return set;
}
const MODEL_ALIAS = {
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
  'deepseek-chat': 'deepseek-flash',
};

function costOf(model, peak, hit, miss, out) {
  const price = PRICES[model] || PRICES[MODEL_ALIAS[model]];
  if (!price) return null;
  const idx = peak ? 0 : 1;
  return (hit * price.hit[idx] + miss * price.miss[idx] + out * price.out[idx]) / 1e6;
}

/**
 * 某一个会话的累计估算：直接复用归档里的（天/渠道/模型/峰谷）桶与 costOf。
 * 未定价模型仍计入 token，但不计入金额，并用 costKnown=false 明确标出。
 */
function sessionCostFromArchive(entry, sessionId) {
  let hit = 0;
  let miss = 0;
  let out = 0;
  let calls = 0;
  let cost = 0;
  let unpricedTokens = 0;
  let costKnown = true;
  const buckets = Array.isArray(entry?.buckets) ? entry.buckets : [];
  for (const bucket of buckets) {
    if (!bucket || typeof bucket !== 'object') continue;
    const bHit = num(bucket.hit);
    const bMiss = num(bucket.miss);
    const bOut = num(bucket.out);
    const tokens = bHit + bMiss + bOut;
    if (!tokens) continue;
    hit += bHit;
    miss += bMiss;
    out += bOut;
    calls += num(bucket.n);
    const bucketCost = costOf(bucket.m, !!bucket.pk, bHit, bMiss, bOut);
    if (bucketCost === null) {
      costKnown = false;
      unpricedTokens += tokens;
    } else {
      cost += bucketCost;
    }
  }
  return {
    sessionId,
    cost: round4(cost),
    costKnown,
    unpricedTokens,
    hit,
    miss,
    out,
    total: hit + miss + out,
    calls,
    lastAt: Number(entry?.lastAt) || 0,
    maxSeq: Number.isFinite(entry?.maxSeq) ? entry.maxSeq : -1,
  };
}

function computeSessionEstimate(sessionId) {
  const id = String(sessionId || '').trim();
  const archive = getCache().archive || {};
  const entry = Object.prototype.hasOwnProperty.call(archive, id) ? archive[id] : undefined;
  return {
    ...sessionCostFromArchive(entry, id),
    generatedAt: Date.now(),
    hostVersion: HOST_VERSION,
  };
}

/** 多个会话的成本明细求和（金额已是 4 位小数）。 */
function sumSessionCosts(records, sessionId = '') {
  let hit = 0;
  let miss = 0;
  let out = 0;
  let calls = 0;
  let cost = 0;
  let unpricedTokens = 0;
  let costKnown = true;
  let lastAt = 0;
  for (const record of records) {
    if (!record) continue;
    hit += record.hit || 0;
    miss += record.miss || 0;
    out += record.out || 0;
    calls += record.calls || 0;
    cost += Number(record.cost) || 0;
    unpricedTokens += record.unpricedTokens || 0;
    if (record.costKnown === false) costKnown = false;
    if ((record.lastAt || 0) > lastAt) lastAt = record.lastAt || 0;
  }
  return {
    sessionId,
    cost: round4(cost),
    costKnown,
    unpricedTokens,
    hit,
    miss,
    out,
    total: hit + miss + out,
    calls,
    lastAt,
  };
}

/** 递归收集本会话的所有子代理（只沿 origin=subagent 的关系向下走，含多层级）。 */
function subagentIdsOf(sessionId, archive = getCache().archive || {}) {
  const children = new Map();
  for (const [id, entry] of Object.entries(archive || {})) {
    if (!entry || entry.origin !== 'subagent') continue;
    const parentId = typeof entry.parentId === 'string' ? entry.parentId : '';
    if (!parentId) continue;
    const list = children.get(parentId);
    if (list) list.push(id);
    else children.set(parentId, [id]);
  }
  const out = [];
  const seen = new Set([sessionId]);
  const queue = [sessionId];
  for (let i = 0; i < queue.length; i += 1) {
    for (const child of children.get(queue[i]) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push(child);
      queue.push(child);
    }
  }
  return out;
}

/** 某会话的全部父级（用于子代理有新用量时，唤醒所有祖先会话的实时订阅）。 */
function ancestorIdsOf(sessionId, archive = getCache().archive || {}) {
  const out = [];
  const seen = new Set([sessionId]);
  let current = sessionId;
  while (true) {
    const entry = archive[current];
    if (!entry || entry.origin !== 'subagent') break;
    const parentId = typeof entry.parentId === 'string' ? entry.parentId : '';
    if (!parentId || seen.has(parentId)) break;
    seen.add(parentId);
    out.push(parentId);
    current = parentId;
  }
  return out;
}

/** 右上角三态使用的完整口径：本会话、所有子代理、以及二者合计。 */
function computeSessionScope(sessionId) {
  const id = String(sessionId || '').trim();
  const archive = getCache().archive || {};
  const entry = Object.prototype.hasOwnProperty.call(archive, id) ? archive[id] : undefined;
  const self = sessionCostFromArchive(entry, id);
  const subagentIds = subagentIdsOf(id, archive);
  const subagentRecords = subagentIds.map((sid) => sessionCostFromArchive(archive[sid], sid));
  const subagents = sumSessionCosts(subagentRecords, id);
  const all = sumSessionCosts([self, ...subagentRecords], id);
  return {
    ...all,
    sessionId: id,
    self,
    subagents,
    all,
    subagentIds,
    subagentCount: subagentIds.length,
    generatedAt: Date.now(),
    hostVersion: HOST_VERSION,
  };
}

function computeUsage(range = '7d') {
  const cache = loadCache();
  const dirs = listSessionDirs();
  let changed = false;
  const seen = new Set();
  for (const entry of dirs) {
    seen.add(entry.file);
    const record = cache.sessions[entry.file];
    let stat;
    try {
      stat = fs.statSync(entry.file);
    } catch {
      continue;
    }
    if (record && record.size === stat.size && record.mtimeMs === stat.mtimeMs
      && record.hierarchyVersion === CACHE_HIERARCHY_VERSION) continue;
    try {
      cache.sessions[entry.file] = {
        ...foldLog(entry.file, entry.id),
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hierarchyVersion: CACHE_HIERARCHY_VERSION,
      };
      changed = true;
    } catch {
      // 单个会话读失败不影响整体
    }
  }
  for (const file of Object.keys(cache.sessions)) {
    if (!seen.has(file)) {
      delete cache.sessions[file];
      changed = true;
    }
  }
  if (changed) saveCache(cache);

  const days = allowedDays(range);
  const channels = new Map();
  const sessionsByProvider = new Map();
  for (const record of Object.values(cache.sessions)) {
    for (const bucket of record.buckets || []) {
      if (!days.has(bucket.d)) continue;
      const key = bucket.p;
      let channel = channels.get(key);
      if (!channel) {
        channel = {
          provider: key, sessions: 0, hit: 0, miss: 0, out: 0,
          peak: { hit: 0, miss: 0, out: 0, cost: 0 },
          off: { hit: 0, miss: 0, out: 0, cost: 0 },
          cost: 0, costKnown: true, models: {}, lastAt: 0,
        };
        channels.set(key, channel);
      }
      channel.hit += bucket.hit;
      channel.miss += bucket.miss;
      channel.out += bucket.out;
      if (bucket.pk) {
        channel.peak.hit += bucket.hit;
        channel.peak.miss += bucket.miss;
        channel.peak.out += bucket.out;
      } else {
        channel.off.hit += bucket.hit;
        channel.off.miss += bucket.miss;
        channel.off.out += bucket.out;
      }
      const modelCost = costOf(bucket.m, bucket.pk, bucket.hit, bucket.miss, bucket.out);
      if (modelCost === null) channel.costKnown = false;
      else {
        channel.cost += modelCost;
        if (bucket.pk) channel.peak.cost += modelCost;
        else channel.off.cost += modelCost;
      }
      const modelInfo = channel.models[bucket.m || '(未知模型)'] || { hit: 0, miss: 0, out: 0, cost: 0, known: modelCost !== null };
      modelInfo.hit += bucket.hit;
      modelInfo.miss += bucket.miss;
      modelInfo.out += bucket.out;
      if (modelCost !== null) modelInfo.cost += modelCost;
      channel.models[bucket.m || '(未知模型)'] = modelInfo;
      if (record.lastAt > channel.lastAt) channel.lastAt = record.lastAt;
      const set = sessionsByProvider.get(key) || new Set();
      set.add(record.id);
      sessionsByProvider.set(key, set);
    }
  }
  const list = [...channels.values()].map((c) => ({
    ...c,
    sessions: (sessionsByProvider.get(c.provider) || new Set()).size,
    total: c.hit + c.miss + c.out,
    cost: Math.round(c.cost * 10000) / 10000,
    peak: { ...c.peak, cost: Math.round(c.peak.cost * 10000) / 10000 },
    off: { ...c.off, cost: Math.round(c.off.cost * 10000) / 10000 },
    models: Object.fromEntries(Object.entries(c.models).map(([model, info]) => [model, {
      ...info, cost: Math.round(info.cost * 10000) / 10000,
    }])),
  })).sort((a, b) => b.total - a.total);
  const totals = list.reduce((acc, c) => {
    acc.hit += c.hit; acc.miss += c.miss; acc.out += c.out;
    acc.total += c.total; acc.cost += c.cost;
    acc.peak += c.peak.cost; acc.off += c.off.cost;
    acc.sessions += c.sessions;
    return acc;
  }, { hit: 0, miss: 0, out: 0, total: 0, cost: 0, peak: 0, off: 0, sessions: 0 });
  totals.cost = Math.round(totals.cost * 10000) / 10000;
  totals.peak = Math.round(totals.peak * 10000) / 10000;
  totals.off = Math.round(totals.off * 10000) / 10000;
  return {
    range,
    generatedAt: Date.now(),
    scanned: dirs.length,
    priceNote: PRICE_NOTE,
    peakWindow: '高峰：北京时间 周一至周五 9:00-12:00、14:00-18:00（中国法定节假日未单独扣除，按工作日近似）；其余为谷时。',
    channels: list,
    totals,
  };
}

// ---- 官方账单 CSV（DeepSeek 平台导出）----
// 本地会话日志会被压缩/清理，只覆盖部分请求；有官方账单时以账单为准（总额与逐日）。
const BILLING_DIRS = process.env.CONTEXT_COST_BILLING_DIR ? [process.env.CONTEXT_COST_BILLING_DIR] : [];
// 默认不自动读 Downloads；只有显式设置 CONTEXT_COST_BILLING_DIR 时才读该目录的账单 CSV。

function newestCsv(prefix) {
  let best = null;
  for (const dir of BILLING_DIRS) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith(prefix) || !name.endsWith('.csv')) continue;
      const file = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (!best || stat.mtimeMs > best.mtimeMs) best = { file, mtimeMs: stat.mtimeMs };
    }
  }
  return best ? best.file : '';
}

function readBilling() {
  const out = { days: new Map(), costFile: '', amountFile: '' };
  const costFile = newestCsv('cost-');
  const amountFile = newestCsv('amount-');
  if (costFile) {
    try {
      const lines = fs.readFileSync(costFile, 'utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines.slice(1)) {
        const cols = line.split(',');
        const day = String(cols[1] || '').slice(0, 10);
        const cost = Number(cols[6] || 0);
        if (!day || !Number.isFinite(cost)) continue;
        const row = out.days.get(day) || { cost: 0, hit: 0, miss: 0, out: 0 };
        row.cost += cost;
        out.days.set(day, row);
      }
      out.costFile = path.basename(costFile);
    } catch {}
  }
  if (amountFile) {
    try {
      const lines = fs.readFileSync(amountFile, 'utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines.slice(1)) {
        const cols = line.split(',');
        const day = String(cols[1] || '').slice(0, 10);
        const type = String(cols[7] || '');
        const amount = Number(cols[9] || 0);
        if (!day || !Number.isFinite(amount)) continue;
        const row = out.days.get(day) || { cost: 0, hit: 0, miss: 0, out: 0 };
        if (type === 'input_cache_hit_tokens') row.hit += amount;
        else if (type === 'input_cache_miss_tokens') row.miss += amount;
        else if (type === 'output_tokens') row.out += amount;
        out.days.set(day, row);
      }
      out.amountFile = path.basename(amountFile);
    } catch {}
  }
  return out;
}

function round4(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

/** 优先用官方账单（逐日总额+token）；无账单的日子退回本地折叠估算。 */
function computeUsageBilled(range = '7d', preferBilling = true) {
  const cache = getCache();
  const dirs = listSessionDirs();
  let changed = false;
  const seen = new Set();
  for (const entry of dirs) {
    seen.add(entry.file);
    const record = cache.sessions[entry.file];
    let stat;
    try {
      stat = fs.statSync(entry.file);
    } catch {
      continue;
    }
    if (record && record.size === stat.size && record.mtimeMs === stat.mtimeMs
      && record.hierarchyVersion === CACHE_HIERARCHY_VERSION) continue;
    try {
      cache.sessions[entry.file] = {
        ...foldLog(entry.file, entry.id),
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hierarchyVersion: CACHE_HIERARCHY_VERSION,
      };
      changed = true;
    } catch {}
  }
  for (const file of Object.keys(cache.sessions)) {
    if (!seen.has(file)) {
      delete cache.sessions[file];
      changed = true;
    }
  }
  // 归档：每次折叠结果按 (天,渠道,模型,峰谷) 取最大值合并。
  // 这样 DSH 之后压缩/清理会话日志时，历史用量仍留在本地（只增不减）。
  let archiveChanged = false;
  cache.archive = cache.archive && typeof cache.archive === 'object' ? cache.archive : {};
  for (const record of Object.values(cache.sessions)) {
    const id = record.id || '';
    if (!id) continue;
    const prevEntry = cache.archive[id];
    const prev = prevEntry && Array.isArray(prevEntry.buckets) ? prevEntry.buckets : [];
    const map = new Map(prev.map((b) => [`${b.d}|${b.p}|${b.m}|${b.pk ? 1 : 0}`, b]));
    for (const bucket of record.buckets || []) {
      const key = `${bucket.d}|${bucket.p}|${bucket.m}|${bucket.pk ? 1 : 0}`;
      const old = map.get(key) || { p: bucket.p, m: bucket.m, d: bucket.d, pk: bucket.pk, hit: 0, miss: 0, out: 0, n: 0 };
      const nextHit = Math.max(old.hit, bucket.hit);
      const nextMiss = Math.max(old.miss, bucket.miss);
      const nextOut = Math.max(old.out, bucket.out);
      const nextN = Math.max(old.n, bucket.n);
      if (nextHit !== old.hit || nextMiss !== old.miss || nextOut !== old.out || nextN !== old.n) {
        archiveChanged = true;
      }
      old.hit = nextHit;
      old.miss = nextMiss;
      old.out = nextOut;
      old.n = nextN;
      map.set(key, old);
    }
    const prevParentId = typeof prevEntry?.parentId === 'string' ? prevEntry.parentId : '';
    const nextParentId = typeof record.parentId === 'string' && record.parentId ? record.parentId : prevParentId;
    const prevOrigin = typeof prevEntry?.origin === 'string' ? prevEntry.origin : '';
    const nextOrigin = typeof record.origin === 'string' && record.origin ? record.origin : prevOrigin;
    if (nextParentId !== prevParentId || nextOrigin !== prevOrigin) archiveChanged = true;
    const nextEntry = {
      lastAt: Math.max(record.lastAt || 0, (prevEntry && prevEntry.lastAt) || 0),
      maxSeq: Math.max(record.maxSeq ?? -1, (prevEntry && prevEntry.maxSeq) ?? -1),
      buckets: [...map.values()],
    };
    if (nextParentId) nextEntry.parentId = nextParentId;
    if (nextOrigin) nextEntry.origin = nextOrigin;
    cache.archive[id] = nextEntry;
  }
  if (changed || archiveChanged) {
    saveCache(cache);
    broadcastWatchedSessionEstimates();
    broadcastUsageChange();
  }

  const days = allowedDays(range);
  const bounds = rangeWindow(days);
  const billing = preferBilling ? readBilling() : { days: new Map(), costFile: '', amountFile: '' };
  const localDays = new Map(); // day -> Map(provider -> agg)
  for (const [sessionId, archive] of Object.entries(cache.archive || {})) {
    for (const bucket of archive.buckets || []) {
      if (!days.has(bucket.d)) continue;
      let perDay = localDays.get(bucket.d);
      if (!perDay) {
        perDay = new Map();
        localDays.set(bucket.d, perDay);
      }
      let agg = perDay.get(bucket.p);
      if (!agg) {
        agg = { hit: 0, miss: 0, out: 0, cost: 0, peakCost: 0, offCost: 0,
          peakTokens: 0, offTokens: 0, lastAt: 0, sessions: new Set(), models: {} };
        perDay.set(bucket.p, agg);
      }
      agg.hit += bucket.hit;
      agg.miss += bucket.miss;
      agg.out += bucket.out;
      const bucketCost = costOf(bucket.m, bucket.pk, bucket.hit, bucket.miss, bucket.out);
      if (bucketCost !== null) {
        agg.cost += bucketCost;
        if (bucket.pk) agg.peakCost += bucketCost;
        else agg.offCost += bucketCost;
      }
      if (bucket.pk) agg.peakTokens += bucket.hit + bucket.miss + bucket.out;
      else agg.offTokens += bucket.hit + bucket.miss + bucket.out;
      if ((archive.lastAt || 0) > agg.lastAt) agg.lastAt = archive.lastAt;
      agg.sessions.add(sessionId);
      const modelKey = bucket.m || '(未知模型)';
      const modelInfo = agg.models[modelKey] || { hit: 0, miss: 0, out: 0, cost: 0 };
      modelInfo.hit += bucket.hit;
      modelInfo.miss += bucket.miss;
      modelInfo.out += bucket.out;
      if (bucketCost !== null) modelInfo.cost += bucketCost;
      agg.models[modelKey] = modelInfo;
    }
  }

  const channels = new Map();
  const ensure = (provider) => {
    let channel = channels.get(provider);
    if (!channel) {
      channel = {
        provider, hit: 0, miss: 0, out: 0, cost: 0, costKnown: true,
        peakCost: 0, offCost: 0, peakTokens: 0, offTokens: 0,
        localHit: 0, localMiss: 0, localOut: 0, localCost: 0,
        lastAt: 0, sessions: new Set(), models: {},
      };
      channels.set(provider, channel);
    }
    return channel;
  };
  const billingDays = [];
  for (const day of [...days].sort()) {
    const local = localDays.get(day);
    const official = billing.days.get(day);
    const hasOfficial = official && (official.hit || official.miss || official.out || official.cost);
    if (hasOfficial) {
      billingDays.push({ date: day, cost: round4(official.cost), hit: official.hit, miss: official.miss, out: official.out });
      const entries = local && local.size ? [...local.entries()] : [['(未记录渠道)', null]];
      const weights = entries.reduce((sum, [, agg]) => sum + (agg ? agg.hit + agg.miss + agg.out : 0), 0);
      for (const [provider, agg] of entries) {
        const share = agg ? (weights ? (agg.hit + agg.miss + agg.out) / weights : 1 / entries.length) : 1;
        const channel = ensure(provider);
        channel.hit += official.hit * share;
        channel.miss += official.miss * share;
        channel.out += official.out * share;
        channel.cost += official.cost * share;
        if (agg) {
          channel.localHit += agg.hit;
          channel.localMiss += agg.miss;
          channel.localOut += agg.out;
          channel.localCost += agg.cost;
          channel.peakTokens += agg.peakTokens;
          channel.offTokens += agg.offTokens;
          channel.peakCost += agg.peakCost;
          channel.offCost += agg.offCost;
          if (agg.lastAt > channel.lastAt) channel.lastAt = agg.lastAt;
          for (const sid of agg.sessions) channel.sessions.add(sid);
          for (const [model, info] of Object.entries(agg.models)) {
            const modelRow = channel.models[model] || { hit: 0, miss: 0, out: 0, cost: 0 };
            modelRow.hit += info.hit;
            modelRow.miss += info.miss;
            modelRow.out += info.out;
            if (Number.isFinite(info.cost)) modelRow.cost += info.cost;
            channel.models[model] = modelRow;
          }
        }
      }
    } else if (local) {
      for (const [provider, agg] of local) {
        const channel = ensure(provider);
        channel.hit += agg.hit;
        channel.miss += agg.miss;
        channel.out += agg.out;
        channel.cost += agg.cost;
        channel.localHit += agg.hit;
        channel.localMiss += agg.miss;
        channel.localOut += agg.out;
        channel.localCost += agg.cost;
        channel.peakTokens += agg.peakTokens;
        channel.offTokens += agg.offTokens;
        channel.peakCost += agg.peakCost;
        channel.offCost += agg.offCost;
        if (agg.lastAt > channel.lastAt) channel.lastAt = agg.lastAt;
        for (const sid of agg.sessions) channel.sessions.add(sid);
        for (const [model, info] of Object.entries(agg.models)) {
          const modelRow = channel.models[model] || { hit: 0, miss: 0, out: 0, cost: 0 };
          modelRow.hit += info.hit;
          modelRow.miss += info.miss;
          modelRow.out += info.out;
          if (Number.isFinite(info.cost)) modelRow.cost += info.cost;
          channel.models[model] = modelRow;
        }
      }
    }
  }

  const hiddenSet = hiddenProviderSet();
  const hiddenChannels = [...channels.keys()].filter((p) => hiddenSet.has(String(p).toLowerCase())).length;
  const aliases = loadAliases();
  const list = [...channels.values()].filter((channel) => !hiddenSet.has(String(channel.provider).toLowerCase())).map((channel) => {
    const total = channel.hit + channel.miss + channel.out;
    const localTotal = channel.localHit + channel.localMiss + channel.localOut;
    const scale = localTotal > 0 ? total / localTotal : 1;
    const localCost = channel.localCost || 0;
    const peakShare = localCost > 0 ? channel.peakCost / localCost : 0;
    const peakCost = channel.cost * peakShare;
    const offCost = channel.cost - peakCost;
    return {
      provider: channel.provider,
      label: aliases[channel.provider] || channel.provider,
      sessions: channel.sessions.size,
      hit: channel.hit,
      miss: channel.miss,
      out: channel.out,
      total,
      cost: round4(channel.cost),
      peak: { hit: channel.peakTokens * scale, miss: 0, out: 0, cost: round4(peakCost) },
      off: { hit: channel.offTokens * scale, miss: 0, out: 0, cost: round4(offCost) },
      lastAt: channel.lastAt,
      costKnown: channel.costKnown,
      models: Object.fromEntries(Object.entries(channel.models).map(([model, info]) => [model, {
        hit: info.hit, miss: info.miss, out: info.out, cost: round4(info.cost),
      }])),
    };
  }).sort((a, b) => b.total - a.total);

  const totals = list.reduce((acc, channel) => {
    acc.hit += channel.hit;
    acc.miss += channel.miss;
    acc.out += channel.out;
    acc.total += channel.total;
    acc.cost += channel.cost;
    acc.peak += channel.peak.cost;
    acc.off += channel.off.cost;
    return acc;
  }, { hit: 0, miss: 0, out: 0, total: 0, cost: 0, peak: 0, off: 0, sessions: 0 });
  // 会话数按全局唯一会话去重（同一会话用过多渠道时不重复计）
  const visibleSessionIds = new Set();
  for (const channel of channels.values()) {
    if (hiddenSet.has(String(channel.provider).toLowerCase())) continue;
    for (const sid of channel.sessions) visibleSessionIds.add(sid);
  }
  totals.sessions = visibleSessionIds.size;
  totals.cost = round4(totals.cost);
  totals.peak = round4(totals.peak);
  totals.off = round4(totals.off);
  return {
    range,
    rangeFrom: bounds.from,
    rangeTo: bounds.to,
    hostVersion: HOST_VERSION,
    generatedAt: Date.now(),
    scanned: dirs.length,
    priceNote: PRICE_NOTE,
    peakWindow: '高峰：北京时间 周一至周五 9:00-12:00、14:00-18:00（中国法定节假日未单独扣除，按工作日近似）；其余为谷时。',
    billing: {
      used: billingDays.length > 0,
      costFile: billing.costFile,
      amountFile: billing.amountFile,
      days: billingDays,
    },
    hiddenChannels,
    hiddenProviders: [...hiddenSet],
    channels: list,
    totals,
  };
}

const liveProvider = new Map();
const sessionWatchers = new Map();
const usageWatchers = new Set();

/** 订阅某个会话的估算变化；返回取消订阅的清理函数。 */
function watchSessionEstimate(sessionId, push) {
  let watchers = sessionWatchers.get(sessionId);
  if (!watchers) {
    watchers = new Set();
    sessionWatchers.set(sessionId, watchers);
  }
  watchers.add(push);
  return () => {
    watchers.delete(push);
    if (watchers.size === 0) sessionWatchers.delete(sessionId);
  };
}

function sessionEstimateFrame(sessionId) {
  return JSON.stringify({ ok: true, data: computeSessionScope(sessionId) });
}

function broadcastSessionEstimate(sessionId) {
  const watchers = sessionWatchers.get(sessionId);
  if (!watchers || watchers.size === 0) return;
  const frame = sessionEstimateFrame(sessionId);
  for (const push of [...watchers]) {
    try {
      push(frame);
    } catch {}
  }
}

function broadcastSessionTreeChange(sessionId) {
  broadcastSessionEstimate(sessionId);
  const archive = getCache().archive || {};
  for (const ancestor of ancestorIdsOf(sessionId, archive)) broadcastSessionEstimate(ancestor);
}

function broadcastWatchedSessionEstimates() {
  for (const sessionId of [...sessionWatchers.keys()]) broadcastSessionEstimate(sessionId);
}

/** 费用统计面板的全局刷新通知：只通知“有新 usage”，具体范围仍由面板重新请求 /usage 计算。 */
function watchUsageChanges(push) {
  usageWatchers.add(push);
  return () => usageWatchers.delete(push);
}

function broadcastUsageChange() {
  if (usageWatchers.size === 0) return;
  const frame = JSON.stringify({ ok: true, event: 'usage' });
  for (const push of [...usageWatchers]) {
    try {
      push(frame);
    } catch {}
  }
}

function liveStateOf(id) {
  let state = liveProvider.get(id);
  if (!state) {
    state = { provider: '', model: '' };
    liveProvider.set(id, state);
  }
  return state;
}

/** 事件驱动增量：会话每追加一条事件就折叠一条（不轮询、不重复读整个日志）。 */
function handleSessionEvent(sessionLike, event) {
  const id = typeof sessionLike === 'string' ? sessionLike
    : (sessionLike && (sessionLike.id || sessionLike.sessionId)) || '';
  if (!id || !event || typeof event.type !== 'string') return;
  const cache = getCache();
  const archive = cache.archive || (cache.archive = {});
  const entry = archive[id] || (archive[id] = { lastAt: 0, maxSeq: -1, buckets: [] });
  let hierarchyChanged = false;
  if (sessionLike && typeof sessionLike === 'object' && sessionLike.header) {
    const parentId = typeof sessionLike.header.parentSession === 'string' ? sessionLike.header.parentSession : '';
    const origin = typeof sessionLike.header.origin === 'string' ? sessionLike.header.origin : '';
    if (parentId && entry.parentId !== parentId) {
      entry.parentId = parentId;
      hierarchyChanged = true;
    }
    if (origin && entry.origin !== origin) {
      entry.origin = origin;
      hierarchyChanged = true;
    }
  }
  if (typeof event.seq === 'number' && event.seq <= (entry.maxSeq ?? -1)) {
    if (hierarchyChanged) {
      persistSoon();
      broadcastSessionTreeChange(id);
    }
    return;
  }
  const state = liveStateOf(id);
  if (event.type === 'model/selection' && event.data) {
    if (event.data.provider) state.provider = event.data.provider;
    if (event.data.model) state.model = event.data.model;
  } else if (event.type === 'request/header' && event.data && event.data.header && event.data.header.config) {
    const config = event.data.header.config;
    if (config.provider) state.provider = config.provider;
    if (config.model) state.model = config.model;
  }
  let usage = null;
  if (event.type === 'assistant/message' && event.data) usage = event.data.usage;
  else if (event.type === 'compaction/summary' && event.data) usage = event.data.usage;
  let usageChanged = false;
  if (usage) {
    const time = typeof event.time === 'number' ? event.time : Date.now();
    const hit = num(usage.cacheReadTokens);
    const miss = num(usage.inputTokens) + num(usage.cacheWriteTokens);
    const out = num(usage.outputTokens);
    if (hit || miss || out) {
      const day = dayKey(time);
      const peak = isPeak(time);
      const provider = state.provider || '(未记录渠道)';
      const model = state.model || '';
      let bucket = (entry.buckets || []).find((b) => b.d === day && b.p === provider && b.m === model && !!b.pk === peak);
      if (!bucket) {
        bucket = { p: provider, m: model, d: day, pk: peak, hit: 0, miss: 0, out: 0, n: 0 };
        entry.buckets.push(bucket);
      }
      bucket.hit += hit;
      bucket.miss += miss;
      bucket.out += out;
      bucket.n += 1;
      usageChanged = true;
    }
  }
  if (typeof event.seq === 'number') entry.maxSeq = Math.max(entry.maxSeq ?? -1, event.seq);
  entry.lastAt = Math.max(entry.lastAt || 0, event.time || 0);
  persistSoon();
  if (usageChanged || hierarchyChanged) broadcastSessionTreeChange(id);
  if (usageChanged) broadcastUsageChange();
}

export const _internal = {
  allowedDays, rangeWindow, foldLog,
  computeUsage: computeUsageBilled,
  computeUsageLocal: (range = '7d') => computeUsageBilled(range, false),
  isPeak, dayKey, listSessionDirs, costOf, PRICES, readBilling, handleSessionEvent,
  hiddenProviderSet,
  computeSessionEstimate, computeSessionScope, sessionCostFromArchive,
  subagentIdsOf, ancestorIdsOf, sumSessionCosts,
};


export function apply(ctx) {
  stampHost();
  const route = (routePath, handler, methods = ['GET', 'POST']) => {
    try {
      const connection = ctx.get('connection');
      if (!connection?.fetch?.register) return;
      ctx.effect(() => connection.fetch.register({
        path: routePath, methods, requestBody: 'buffered', fetch: handler,
      }), `context-cost-panel: ${routePath}`);
    } catch (err) {
      ctx.logger?.warn?.(`context-cost-panel: route ${routePath} failed: ${String(err?.message || err)}`);
    }
  };
  // 启动后异步做一次「补账」：折叠现有日志，把 maxSeq 之前的用量灌进 archive；
  // 之后完全事件驱动（session/event），不再定时扫盘、不重复读日志。
  try {
    const seed = setTimeout(() => {
      try {
        computeUsageBilled('30d');
      } catch {}
    }, 0);
    seed.unref?.();
  } catch {}
  try {
    ctx.effect(() => {
      const off = ctx.on('session/event', (sessionLike, event) => {
        try {
          handleSessionEvent(sessionLike, event);
        } catch {}
      });
      return () => { try { off?.(); } catch {} };
    }, 'context-cost-panel: live archive');
  } catch {}
  route('/api/context-cost/alias', async (req) => {
    try {
      let body = {};
      try {
        body = await req.json();
      } catch {}
      const provider = String(body?.provider || '').trim();
      if (!provider) {
        return Response.json({ ok: false, error: { message: 'missing provider' } }, { status: 400 });
      }
      const alias = String(body?.alias || '').trim();
      const aliases = loadAliases();
      if (alias) aliases[provider] = alias;
      else delete aliases[provider];
      saveAliases(aliases);
      return Response.json({ ok: true, data: { provider, alias } });
    } catch (err) {
      return Response.json({ ok: false, error: { message: String(err?.message || err) } }, { status: 500 });
    }
  });
  route('/api/context-cost/prefs', async (req) => {
    try {
      const prefs = loadPrefs();
      let body = null;
      try {
        body = await req.json();
      } catch {}
      if (body && typeof body === 'object') {
        const next = body.range;
        if (next != null) {
          if (!RANGE_IDS.includes(next)) {
            return Response.json({ ok: false, error: { message: `invalid range: ${next}` } }, { status: 400 });
          }
          prefs.range = next;
        }
        if (body.hiddenProviders !== undefined) {
          if (!Array.isArray(body.hiddenProviders)) {
            return Response.json({ ok: false, error: { message: 'hiddenProviders must be an array' } }, { status: 400 });
          }
          const list = [];
          for (const item of body.hiddenProviders) {
            const name = String(item || '').trim();
            if (name && !list.includes(name)) list.push(name);
          }
          prefs.hiddenProviders = list;
        }
        savePrefs(prefs);
      }
      return Response.json({ ok: true, data: {
        range: RANGE_IDS.includes(prefs.range) ? prefs.range : null,
        hiddenProviders: Array.isArray(prefs.hiddenProviders) ? prefs.hiddenProviders : [],
      } }, { headers: { 'cache-control': 'no-store' } });
    } catch (err) {
      return Response.json({ ok: false, error: { message: String(err?.message || err) } }, { status: 500 });
    }
  });
  route('/api/context-cost/session', async (req) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let body = {};
      try {
        body = await req.json();
      } catch {}
      const sessionId = String(url.searchParams.get('id') ?? body?.sessionId ?? body?.id ?? '').trim();
      if (!sessionId) {
        return Response.json({ ok: false, error: { message: 'missing sessionId' } }, { status: 400 });
      }
      return Response.json({ ok: true, data: computeSessionScope(sessionId) },
        { headers: { 'cache-control': 'no-store' } });
    } catch (err) {
      return Response.json({ ok: false, error: { message: String(err?.message || err) } }, { status: 500 });
    }
  });
  route('/api/context-cost/session-stream', (req) => {
    let sessionId = '';
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      sessionId = String(url.searchParams.get('id') || '').trim();
    } catch {}
    if (!sessionId) {
      return Response.json({ ok: false, error: { message: 'missing sessionId' } }, { status: 400 });
    }
    const encoder = new TextEncoder();
    let stop = () => {};
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let heartbeat = null;
        let unwatch = () => {};
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          try { unwatch(); } catch {}
          try { controller.close(); } catch {}
          try { req.signal?.removeEventListener?.('abort', onAbort); } catch {}
        };
        const onAbort = () => cleanup();
        const push = (payload) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
          } catch {
            cleanup();
          }
        };
        stop = cleanup;
        push(sessionEstimateFrame(sessionId));
        unwatch = watchSessionEstimate(sessionId, push);
        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(': keep-alive\n\n'));
          } catch {
            cleanup();
          }
        }, 25000);
        heartbeat.unref?.();
        if (req.signal?.aborted) cleanup();
        else req.signal?.addEventListener?.('abort', onAbort, { once: true });
      },
      cancel() { stop(); },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
    });
  }, ['GET']);
  route('/api/context-cost/usage-stream', (req) => {
    const encoder = new TextEncoder();
    let stop = () => {};
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let heartbeat = null;
        let unwatch = () => {};
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          try { unwatch(); } catch {}
          try { controller.close(); } catch {}
          try { req.signal?.removeEventListener?.('abort', onAbort); } catch {}
        };
        const onAbort = () => cleanup();
        const push = (payload) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
          } catch {
            cleanup();
          }
        };
        stop = cleanup;
        unwatch = watchUsageChanges(push);
        push(JSON.stringify({ ok: true, event: 'ready' }));
        heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(': keep-alive\n\n'));
          } catch {
            cleanup();
          }
        }, 25000);
        heartbeat.unref?.();
        if (req.signal?.aborted) cleanup();
        else req.signal?.addEventListener?.('abort', onAbort, { once: true });
      },
      cancel() { stop(); },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
    });
  }, ['GET']);
  route('/api/context-cost/usage', async (req) => {
    try {
      let body = {};
      try {
        body = await req.json();
      } catch {}
      const range = RANGE_IDS.includes(body?.range) ? body.range : '7d';
      const localOnly = body?.source === 'local';
      return Response.json({ ok: true, data: computeUsageBilled(range, !localOnly) },
        { headers: { 'cache-control': 'no-store' } });
    } catch (err) {
      return Response.json({ ok: false, error: { message: String(err?.message || err) } }, { status: 500 });
    }
  });
}
