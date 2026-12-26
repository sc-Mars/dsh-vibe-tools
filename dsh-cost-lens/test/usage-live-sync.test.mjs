/**
 * 端到端一致性：同一条 usage 事件到达后，
 *  - 全局 usage-stream 会发刷新通知；
 *  - /session 与 /usage(today) 都能看到同样的费用增长（含首条高未命中、后续高缓存命中）。
 * 临时根隔离，不读真实会话、不改真实缓存。
 * Run: node test/usage-live-sync.test.mjs
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'cc-usage-sync-home-'));
process.env.DSH_HOME = home;
process.env.CONTEXT_COST_PRICES = '';
process.env.CONTEXT_COST_BILLING_DIR = '';

mkdirSync(join(home, 'context-cost'), { recursive: true });
writeFileSync(join(home, 'context-cost', 'cache.json'),
  JSON.stringify({ version: 1, sessions: {}, archive: {} }), 'utf8');

const { apply, _internal } = await import('../index.js');
const I = _internal;
const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

let streamAbort = null;
let streamReader = null;
try {
  const routes = new Map();
  let onSessionEvent = null;
  const ctx = {
    get: (name) => (name === 'connection'
      ? { fetch: { register: (def) => { routes.set(def.path, def); return () => {}; } } }
      : undefined),
    effect: (fn) => { try { fn(); } catch {} },
    on: (name, fn) => { if (name === 'session/event') onSessionEvent = fn; return () => {}; },
    logger: { warn: () => {} },
  };
  apply(ctx);
  ok('注册 usage-stream 路由', routes.has('/api/context-cost/usage-stream'));
  ok('注册 usage / session 路由', routes.has('/api/context-cost/usage') && routes.has('/api/context-cost/session'));

  const usageRoute = routes.get('/api/context-cost/usage');
  const sessionRoute = routes.get('/api/context-cost/session');
  const usageStreamRoute = routes.get('/api/context-cost/usage-stream');
  const snapshotUsage = async () => {
    const res = await usageRoute.fetch({
      url: 'http://localhost/api/context-cost/usage',
      json: async () => ({ range: 'today', source: 'local' }),
    });
    const body = await res.json();
    return body.data;
  };
  const snapshotSession = async () => {
    const res = await sessionRoute.fetch({
      url: 'http://localhost/api/context-cost/session?id=live-sync',
      signal: new AbortController().signal,
    });
    return (await res.json()).data;
  };

  // 今天北京时间的谷时（20:00），价格固定、与跑测时刻无关。
  const today = I.dayKey(Date.now());
  const at = Date.parse(`${today}T20:00:00+08:00`);
  ok('测试时间处在谷时', I.isPeak(at) === false);

  // ---- 全局 usage 通知流 ----
  streamAbort = new AbortController();
  const streamRes = await usageStreamRoute.fetch({
    url: 'http://localhost/api/context-cost/usage-stream',
    signal: streamAbort.signal,
  });
  ok('usage-stream 是 SSE', streamRes.status === 200
    && streamRes.headers.get('content-type')?.includes('text/event-stream'));
  streamReader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  const nextFrame = async () => {
    const deadline = Date.now() + 2000;
    while (!pending.includes('\n\n')) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('等待 usage-stream 帧超时');
      let timer = null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待 usage-stream 帧超时')), left);
        timer.unref?.();
      });
      let part;
      try { part = await Promise.race([streamReader.read(), timeout]); }
      finally { if (timer) clearTimeout(timer); }
      if (part.done) throw new Error('usage-stream 提前结束');
      pending += decoder.decode(part.value, { stream: true });
    }
    const cut = pending.indexOf('\n\n');
    const block = pending.slice(0, cut);
    pending = pending.slice(cut + 2);
    const payload = block.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
    if (!payload) return nextFrame();
    return JSON.parse(payload);
  };

  const ready = await nextFrame();
  ok('usage-stream 首帧 ready', ready.ok === true && ready.event === 'ready');

  const sessionLike = { id: 'live-sync', header: {} };
  const model = { provider: 'deepseek', model: 'deepseek-flash' };
  onSessionEvent(sessionLike, {
    type: 'model/selection', seq: 1, time: at, data: model,
  });

  // ---- 第一条消息：缓存命中很低（与用户观察“第一轮涨 0.5 元”同类）----
  const firstUsage = { inputTokens: 478218, cacheReadTokens: 10496, outputTokens: 1295 };
  onSessionEvent(sessionLike, { type: 'assistant/message', seq: 2, time: at, data: { usage: firstUsage } });
  const firstNotice = await nextFrame();
  ok('第一条 usage 发出全局刷新通知', firstNotice.ok === true && firstNotice.event === 'usage');

  const firstCost = I.costOf('deepseek-flash', false,
    firstUsage.cacheReadTokens, firstUsage.inputTokens, firstUsage.outputTokens);
  const firstRound = Math.round(firstCost * 10000) / 10000;
  const firstUsageSnap = await snapshotUsage();
  const firstSessionSnap = await snapshotSession();
  ok('首条高未命中费用约 0.48，/usage 与小标一致',
    Math.abs(firstCost - 0.48360792) < 1e-9
    && firstUsageSnap.totals.cost === firstRound
    && firstSessionSnap.cost === firstRound
    && firstSessionSnap.self.cost === firstRound);
  ok('首条 usage 的命中/未命中/输出均计入两边', firstUsageSnap.totals.hit === 10496
    && firstUsageSnap.totals.miss === 478218 && firstUsageSnap.totals.out === 1295
    && firstSessionSnap.self.hit === 10496 && firstSessionSnap.self.miss === 478218
    && firstSessionSnap.self.out === 1295);

  // ---- 第二条消息：高缓存命中（后续轮次，费用涨得慢）----
  const secondUsage = { inputTokens: 5929, cacheReadTokens: 489984, outputTokens: 1447 };
  onSessionEvent(sessionLike, { type: 'assistant/message', seq: 3, time: at, data: { usage: secondUsage } });
  const secondNotice = await nextFrame();
  ok('第二条 usage 也发出全局刷新通知', secondNotice.ok === true && secondNotice.event === 'usage');

  const secondCost = I.costOf('deepseek-flash', false,
    secondUsage.cacheReadTokens, secondUsage.inputTokens, secondUsage.outputTokens);
  const totalRound = Math.round((firstCost + secondCost) * 10000) / 10000;
  const secondUsageSnap = await snapshotUsage();
  const secondSessionSnap = await snapshotSession();
  ok('两条 usage 后 /usage 与小标累计完全一致',
    Math.abs(secondCost - 0.02151668) < 1e-9
    && secondUsageSnap.totals.cost === totalRound
    && secondSessionSnap.cost === totalRound
    && secondSessionSnap.self.cost === totalRound);
  ok('高缓存命中轮仍按命中价计（两边都计入 489984 命中）',
    secondUsageSnap.totals.hit === 10496 + 489984
    && secondSessionSnap.self.hit === 10496 + 489984
    && secondUsageSnap.totals.miss === 478218 + 5929
    && secondSessionSnap.self.miss === 478218 + 5929);

  // ---- 客户端接线静态校验 ----
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  ok('面板订阅 usage-stream 并收到 usage 事件后重取', client.includes("const USAGE_STREAM_URL = '/api/context-cost/usage-stream'")
    && client.includes("body.event === 'usage'") && client.includes('if (alive) void load(rangeRef.current);'));
  ok('面板保留 10s 轮询兜底且防抖 350ms', client.includes('void load(range); }, REFRESH_MS);')
    && client.includes('}, 350);'));
  ok('过期范围/过期请求回包不会覆盖当前结果', client.includes('const seq = ++loadSeq.current;')
    && client.includes('if (seq !== loadSeq.current || nextRange !== rangeRef.current) return;'));

  streamAbort.abort();
  try { await streamReader.cancel(); } catch {}
  streamReader = null;
  streamAbort = null;
} catch (err) {
  checks.push([`测试异常：${err?.stack || err}`, false]);
  try { streamAbort?.abort(); } catch {}
} finally {
  try { rmSync(home, { recursive: true, force: true }); } catch {}
}

for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(checks.every(([, pass]) => pass) ? 0 : 1);
