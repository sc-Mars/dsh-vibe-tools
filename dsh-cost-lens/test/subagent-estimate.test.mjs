/**
 * 子代理汇总：多层级归属、all/self/subagents 三态、祖先订阅广播、日志 header 解析。
 * 所有路径都在临时根；用合成缓存与合成的压缩日志，不碰真实会话。
 * Run: node test/subagent-estimate.test.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';

const home = mkdtempSync(join(tmpdir(), 'cc-subagent-home-'));
process.env.DSH_HOME = home;
process.env.CONTEXT_COST_PRICES = '';

const offTime = Date.parse('2026-12-09T20:00:00+08:00'); // 北京时间周三 20:00（谷）
const bucket = (hit) => ({ p: 'deepseek', m: 'deepseek-flash', d: '2026-12-09', pk: false, hit, miss: 0, out: 0, n: 1 });
const entry = (hit, extra = {}) => ({ lastAt: 1, maxSeq: 1, buckets: hit == null ? [] : [bucket(hit)], ...extra });
const sub = (parentId) => ({ parentId, origin: 'subagent' });

mkdirSync(join(home, 'context-cost'), { recursive: true });
writeFileSync(join(home, 'context-cost', 'cache.json'), JSON.stringify({
  version: 1,
  sessions: {},
  archive: {
    root: entry(1_000_000),
    child1: entry(2_000_000, sub('root')),
    grandchild: entry(3_000_000, sub('child1')),
    greatgrand: entry(4_000_000, sub('grandchild')),
    child2: entry(5_000_000, sub('root')),
    side: entry(9_000_000, { parentId: 'root', origin: 'side' }),
    rewind: entry(8_000_000, { parentId: 'child1', origin: 'rewind' }),
    unrelated: entry(7_000_000),
    'live-root': { lastAt: 0, maxSeq: -1, buckets: [] },
    'live-child': { lastAt: 0, maxSeq: -1, buckets: [], ...sub('live-root') },
  },
}), 'utf8');

// 真实日志头里的 parentSession / origin 要能被 foldLog 读出来并写进 archive。
const foldDir = join(home, 'sessions', 'g', 'fold-child');
mkdirSync(foldDir, { recursive: true });
const foldText = [
  JSON.stringify({ type: 'session', version: 4, id: 'fold-child', parentSession: 'fold-root', origin: 'subagent', createdAt: 1 }),
  JSON.stringify({ type: 'model/selection', seq: 1, time: offTime, data: { provider: 'deepseek', model: 'deepseek-flash' } }),
  JSON.stringify({ type: 'assistant/message', seq: 2, time: offTime, data: { usage: { cacheReadTokens: 1_000_000 } } }),
].join('\n');
writeFileSync(join(foldDir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(foldText)));

const { apply, _internal } = await import('../index.js');
const {
  computeSessionScope, subagentIdsOf, ancestorIdsOf, computeUsageLocal, foldLog,
} = _internal;

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

let streamAbort = null;
let streamReader = null;
try {
  // ---- 静态层级：五层树里的所有子代理，只沿 origin=subagent 递归 ----
  const rootScope = computeSessionScope('root');
  ok('root self = 0.02', rootScope.self.cost === 0.02 && rootScope.self.total === 1_000_000);
  ok('root 子代理合计 = 0.28 / 14M tokens', rootScope.subagents.cost === 0.28
    && rootScope.subagents.total === 14_000_000);
  ok('root all = self + 子代理 = 0.30 / 15M tokens', rootScope.all.cost === 0.3
    && rootScope.all.total === 15_000_000 && rootScope.cost === 0.3);
  ok('root 子代理数 = 4（多层级）', rootScope.subagentCount === 4
    && rootScope.all.calls === 5 && rootScope.subagents.calls === 4);
  ok('root 子代理集合正确', JSON.stringify([...subagentIdsOf('root')].sort())
    === JSON.stringify(['child1', 'child2', 'grandchild', 'greatgrand']));
  ok('side / rewind / unrelated 不被计入 root', !rootScope.subagentIds.includes('side')
    && !rootScope.subagentIds.includes('rewind') && !rootScope.subagentIds.includes('unrelated'));

  const childScope = computeSessionScope('child1');
  ok('child1 自己只含两层下级', childScope.subagentCount === 2 && childScope.subagents.cost === 0.14
    && childScope.all.cost === 0.18);
  const greatScope = computeSessionScope('greatgrand');
  ok('最底层子代理：无下级时子代理 = 0，全 = 本会话', greatScope.subagentCount === 0
    && greatScope.subagents.cost === 0 && greatScope.all.cost === 0.08);
  const sideScope = computeSessionScope('side');
  ok('side 非子代理：不沿 parent 汇总', sideScope.subagentCount === 0 && sideScope.cost === 0.18);
  ok('祖先链完整', JSON.stringify(ancestorIdsOf('greatgrand'))
    === JSON.stringify(['grandchild', 'child1', 'root']));
  ok('root 无祖先', ancestorIdsOf('root').length === 0);
  ok('hostVersion 0.6.1', rootScope.hostVersion === '0.6.1');

  // ---- 真实日志头解析 ----
  const folded = foldLog(join(foldDir, 'session.v4.jsonl.zstd'), 'fold-child');
  ok('foldLog 读出 parentSession / origin', folded.parentId === 'fold-root' && folded.origin === 'subagent');
  ok('foldLog 仍正常折叠 usage', folded.buckets.length === 1 && folded.buckets[0].hit === 1_000_000);

  // ---- 路由 / apply 接线 ----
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
  ok('注册 session/event 监听', typeof onSessionEvent === 'function');

  // 补账扫描：合成的真实日志被扫描后，层次进入 archive，祖先可看到子代理。
  computeUsageLocal('all');
  const foldScope = computeSessionScope('fold-root');
  ok('日志扫描补齐祖先层级', foldScope.subagentCount === 1 && foldScope.subagents.cost === 0.02
    && foldScope.cost === 0.02);
  ok('扫描结果包含子代理自身', computeSessionScope('fold-child').self.cost === 0.02);

  const sessionRoute = routes.get('/api/context-cost/session');
  const snapRes = await sessionRoute.fetch({
    url: 'http://localhost/api/context-cost/session?id=root',
    signal: new AbortController().signal,
  });
  const snap = await snapRes.json();
  ok('GET session 返回 all/self/subagents/subagentCount', snapRes.status === 200 && snap.ok
    && snap.data.self.cost === 0.02 && snap.data.subagents.cost === 0.28
    && snap.data.all.cost === 0.3 && snap.data.subagentCount === 4);

  // ---- SSE：root 关心自己与所有后代；后代有更新时 root 订阅收到新帧 ----
  streamAbort = new AbortController();
  const streamRoute = routes.get('/api/context-cost/session-stream');
  const streamRes = await streamRoute.fetch({
    url: 'http://localhost/api/context-cost/session-stream?id=live-root',
    signal: streamAbort.signal,
  });
  ok('SSE 建立', streamRes.status === 200
    && streamRes.headers.get('content-type')?.includes('text/event-stream'));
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
  ok('初始帧带 1 个子代理、成本 0', initial.ok && initial.data.subagentCount === 1
    && initial.data.all.cost === 0 && initial.data.subagentCount !== undefined);

  const grandLike = {
    id: 'live-grand',
    header: { parentSession: 'live-child', origin: 'subagent' },
  };
  onSessionEvent(grandLike, {
    type: 'model/selection', seq: 1, time: offTime,
    data: { provider: 'deepseek', model: 'deepseek-flash' },
  });
  const discovered = await nextFrame();
  ok('孙代理首次事件即更新 root 的子代理数', discovered.data.subagentCount === 2
    && discovered.data.all.cost === 0);

  onSessionEvent(grandLike, {
    type: 'assistant/message', seq: 2, time: offTime,
    data: { usage: { cacheReadTokens: 1_000_000 } },
  });
  const grandFrame = await nextFrame();
  ok('孙代理 usage 同时进入 root 的 all 与 subagents', grandFrame.data.self.cost === 0
    && grandFrame.data.subagents.cost === 0.02 && grandFrame.data.all.cost === 0.02
    && grandFrame.data.subagentCount === 2);

  const liveChild = {
    id: 'live-child',
    header: { parentSession: 'live-root', origin: 'subagent' },
  };
  onSessionEvent(liveChild, {
    type: 'model/selection', seq: 1, time: offTime,
    data: { provider: 'deepseek', model: 'deepseek-flash' },
  });
  onSessionEvent(liveChild, {
    type: 'assistant/message', seq: 2, time: offTime,
    data: { usage: { cacheReadTokens: 2_000_000 } },
  });
  const childFrame = await nextFrame();
  ok('直接子代理 usage 累加到 root 子代理合计', childFrame.data.self.cost === 0
    && childFrame.data.subagents.cost === 0.06 && childFrame.data.all.cost === 0.06
    && childFrame.data.subagentCount === 2);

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
