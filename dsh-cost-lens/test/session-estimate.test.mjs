/**
 * 单测/集成：按会话费用估算、GET 路由、SSE 推送与事件驱动更新。
 * DSH_HOME 指向临时目录，不读真实会话，也不改真实缓存。
 * Run: node test/session-estimate.test.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'cc-session-home-'));
process.env.DSH_HOME = home;
process.env.CONTEXT_COST_PRICES = '';

mkdirSync(join(home, 'context-cost'), { recursive: true });
writeFileSync(join(home, 'context-cost', 'cache.json'), JSON.stringify({
  version: 1,
  sessions: {},
  archive: {
    'session-a': {
      lastAt: 1796810000000,
      maxSeq: 9,
      buckets: [
        { p: 'deepseek', m: 'deepseek-flash', d: '2026-12-09', pk: true, hit: 1_000_000, miss: 1_000_000, out: 1_000_000, n: 1 },
        { p: 'deepseek', m: 'deepseek-flash', d: '2026-12-09', pk: false, hit: 2_000_000, miss: 500_000, out: 250_000, n: 2 },
        { p: 'deepseek', m: 'deepseek-chat', d: '2026-12-09', pk: true, hit: 100_000, miss: 200_000, out: 50_000, n: 1 },
      ],
    },
    'session-b': {
      lastAt: 1796810000000,
      maxSeq: 4,
      buckets: [
        { p: 'other', m: 'deepseek-v4-pro', d: '2026-12-09', pk: false, hit: 1_000_000, miss: 1_000_000, out: 1_000_000, n: 1 },
      ],
    },
    'session-c': {
      lastAt: 1796810000000,
      maxSeq: 6,
      buckets: [
        { p: 'other', m: 'mystery-model', d: '2026-12-09', pk: true, hit: 1_000, miss: 2_000, out: 500, n: 1 },
        { p: 'deepseek', m: 'deepseek-flash', d: '2026-12-09', pk: false, hit: 1_000_000, miss: 0, out: 0, n: 1 },
      ],
    },
  },
}), 'utf8');

const { apply, _internal } = await import('../index.js');
const { computeSessionEstimate, handleSessionEvent, isPeak } = _internal;

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

let streamAbort = null;
let streamReader = null;
try {
  // ---- 纯函数/缓存读取：一个会话的累计估算 ----
  const a = computeSessionEstimate('session-a');
  ok('session-a 金额 12.384（峰 + 谷 + 别名）', a.cost === 12.384);
  ok('session-a tokens = 6.1M', a.total === 6_100_000);
  ok('session-a 命中/未命中/输出分项', a.hit === 3_100_000 && a.miss === 1_700_000 && a.out === 1_300_000);
  ok('session-a 请求次数 = 4', a.calls === 4);
  ok('session-a 全定价', a.costKnown === true && a.unpricedTokens === 0);
  ok('返回 hostVersion / generatedAt / sessionId', a.hostVersion === '0.6.2'
    && Number.isFinite(a.generatedAt) && a.sessionId === 'session-a');

  const b = computeSessionEstimate('session-b');
  ok('session-b 独立计价 18.15', b.cost === 18.15 && b.total === 3_000_000);
  ok('session-a 与 session-b 不串账', a.cost !== b.cost && b.sessionId === 'session-b');

  const c = computeSessionEstimate('session-c');
  ok('未定价模型不计金额但计 token', c.cost === 0.02 && c.costKnown === false && c.unpricedTokens === 3_500);
  ok('混合定价桶的 token 总数完整', c.total === 1_003_500 && c.calls === 2);

  const missing = computeSessionEstimate('session-does-not-exist');
  ok('空会话返回 0 且不报错', missing.cost === 0 && missing.total === 0 && missing.costKnown === true);

  // ---- 路由 + SSE ----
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
  ok('注册了会话 GET 路由', routes.has('/api/context-cost/session'));
  ok('注册了会话 SSE 路由', routes.has('/api/context-cost/session-stream'));
  ok('注册了 session/event 监听', typeof onSessionEvent === 'function');

  const snapshotRoute = routes.get('/api/context-cost/session');
  const snapRes = await snapshotRoute.fetch({
    url: 'http://localhost/api/context-cost/session?id=session-a',
    signal: new AbortController().signal,
  });
  const snap = await snapRes.json();
  ok('GET session 返回完整数据', snapRes.status === 200 && snap.ok === true
    && snap.data.sessionId === 'session-a' && snap.data.cost === 12.384);
  const badSnap = await snapshotRoute.fetch({
    url: 'http://localhost/api/context-cost/session',
    signal: new AbortController().signal,
  });
  ok('GET session 缺 id 返回 400', badSnap.status === 400);

  streamAbort = new AbortController();
  const streamRoute = routes.get('/api/context-cost/session-stream');
  const streamRes = await streamRoute.fetch({
    url: 'http://localhost/api/context-cost/session-stream?id=session-live',
    signal: streamAbort.signal,
  });
  ok('SSE content-type', streamRes.headers.get('content-type')?.includes('text/event-stream'));
  ok('SSE no-cache 头', streamRes.headers.get('cache-control')?.includes('no-cache'));
  streamReader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  const nextFrame = async () => {
    const deadline = Date.now() + 2000;
    while (!pending.includes('\n\n')) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('等待 SSE 帧超时');
      let timer = null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待 SSE 帧超时')), left);
        timer.unref?.();
      });
      let part;
      try { part = await Promise.race([streamReader.read(), timeout]); }
      finally { if (timer) clearTimeout(timer); }
      if (part.done) throw new Error('SSE 流提前结束');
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

  const initial = await nextFrame();
  ok('SSE 首帧给出空会话的 0 估算', initial.ok === true && initial.data.sessionId === 'session-live'
    && initial.data.cost === 0 && initial.data.total === 0);

  const peakTime = Date.parse('2026-12-09T10:00:00+08:00');
  ok('测试时间戳处于峰时（周三 10:00 北京时间）', isPeak(peakTime));
  onSessionEvent('session-live', {
    type: 'model/selection', seq: 1, time: peakTime,
    data: { provider: 'deepseek', model: 'deepseek-flash' },
  });
  onSessionEvent('session-live', {
    type: 'assistant/message', seq: 2, time: peakTime,
    data: { usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 } },
  });
  const firstUsage = await nextFrame();
  ok('usage 事件即时推送 10.00', firstUsage.ok === true && firstUsage.data.cost === 10
    && firstUsage.data.total === 2_000_000 && firstUsage.data.calls === 1);
  ok('推送帧带宿主版本', firstUsage.data.hostVersion === '0.6.2');

  const offTime = Date.parse('2026-12-09T20:00:00+08:00');
  onSessionEvent('session-live', {
    type: 'assistant/message', seq: 3, time: offTime,
    data: { usage: { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 500_000 } },
  });
  const secondUsage = await nextFrame();
  ok('第二次 usage 累加到 13.02', secondUsage.ok === true && secondUsage.data.cost === 13.02
    && secondUsage.data.total === 4_500_000 && secondUsage.data.calls === 2);
  ok('重复 seq 不重复计费', (() => {
    handleSessionEvent('session-live', {
      type: 'assistant/message', seq: 3, time: offTime,
      data: { usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 } },
    });
    const after = computeSessionEstimate('session-live');
    return after.cost === 13.02 && after.calls === 2;
  })());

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
