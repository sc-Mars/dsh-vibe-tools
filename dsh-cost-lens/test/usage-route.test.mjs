/**
 * 集成测试：/api/context-cost/usage 对全部时间范围的接受与回显。
 * - DSH_HOME 指向临时目录，隔离真实 ~/.dsh 数据（不碰线上缓存）；
 * - 会话日志只读，不写 DSH 数据；
 * - 校验 7 个范围都被接受、range 原样回显、起止日符合口径、非法值回退 7d。
 * Run: node test/usage-route.test.mjs
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';

const root = mkdtempSync(join(tmpdir(), 'cc-usage-'));
process.env.DSH_HOME = root;

const { apply } = await import('../index.js');

const routes = new Map();
const ctx = {
  get: (name) => (name === 'connection' ? { fetch: { register: (def) => { routes.set(def.path, def); return () => {}; } } } : undefined),
  effect: (fn) => { try { fn(); } catch {} },
  on: () => () => {},
  logger: { warn: () => {} },
};
apply(ctx);

const handler = routes.get('/api/context-cost/usage')?.fetch;
if (!handler) throw new Error('usage route not registered');

const call = async (body) => {
  const res = await handler({ json: async () => body });
  return { status: res.status, body: await res.json() };
};

// 北京时间「今天/昨天/月初/上月初」：独立于被测实现再算一遍（纯 UTC 偏移，不依赖本机时区）
const bj = Date.now() + 8 * 3600 * 1000;
const today = new Date(bj).toISOString().slice(0, 10);
const yesterday = new Date(bj - 86400000).toISOString().slice(0, 10);
const monthFirst = `${today.slice(0, 7)}-01`;
const lastMonthFirst = (() => {
  const [y, m] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
})();

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

try {
  const ranges = ['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'all'];
  const results = {};
  for (const range of ranges) {
    const r = await call({ range, source: 'local' });
    results[range] = r;
    ok(`range=${range} 被接受且原样回显`, r.status === 200 && r.body.ok === true && r.body.data.range === range);
  }
  const d = (key) => results[key].body.data;
  ok('today 起止 = 今天', d('today').rangeFrom === today && d('today').rangeTo === today);
  ok('yesterday 起止 = 昨天一整天', d('yesterday').rangeFrom === yesterday && d('yesterday').rangeTo === yesterday);
  ok('month 起止 = 本月 1 号 ~ 今天', d('month').rangeFrom === monthFirst && d('month').rangeTo === today);
  ok('lastmonth 止于上月最后一天', d('lastmonth').rangeFrom === lastMonthFirst && d('lastmonth').rangeTo < monthFirst);
  ok('7d 止于今天', d('7d').rangeTo === today);
  ok('非法 range 回退 7d', (await call({ range: 'bogus', source: 'local' })).body.data.range === '7d');
  ok('usage 响应带宿主版本', /^\d+\.\d+\.\d+$/.test(d('month').hostVersion || ''));
  ok('totals 字段完整', ['cost', 'total', 'peak', 'off', 'sessions']
    .every((k) => Number.isFinite(d('month').totals[k])));
  // 宿主版本戳：apply() 启动即落盘，面板/排障据此确认 host 是否重载
  const stampFile = join(root, 'context-cost', 'host.json');
  const stamp = existsSync(stampFile) ? JSON.parse(readFileSync(stampFile, 'utf8')) : null;
  ok('apply 写入宿主版本戳', stamp !== null && stamp.version === d('month').hostVersion
    && typeof stamp.pid === 'number' && Number.isFinite(stamp.loadedAt));

  // ---- 隐藏渠道：默认不硬编码个人渠道；面板「隐藏」写 prefs.hiddenProviders 后对应渠道不再出现 ----
  const sessDir = join(root, 'sessions', 'g', 's1');
  mkdirSync(sessDir, { recursive: true });
  const now = Date.now();
  writeFileSync(join(sessDir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from([
    JSON.stringify({ type: 'model/selection', seq: 1, time: now, data: { provider: 'my-personal-provider', model: 'deepseek-flash' } }),
    JSON.stringify({ type: 'assistant/message', seq: 2, time: now, data: { usage: { inputTokens: 1000, outputTokens: 100 } } }),
    JSON.stringify({ type: 'model/selection', seq: 3, time: now, data: { provider: 'deepseek', model: 'deepseek-flash' } }),
    JSON.stringify({ type: 'assistant/message', seq: 4, time: now, data: { usage: { inputTokens: 2000, outputTokens: 200 } } }),
  ].join('\n'))));
  const before = await call({ range: 'today', source: 'local' });
  const providersBefore = before.body.data.channels.map((c) => c.provider);
  ok('默认只隐藏通用项，不硬编码个人渠道',
    providersBefore.includes('my-personal-provider') && before.body.data.hiddenChannels === 0);
  const prefsHandler = routes.get('/api/context-cost/prefs')?.fetch;
  const hideRes = await prefsHandler({ json: async () => ({ hiddenProviders: ['my-personal-provider'] }) });
  const hideBody = await hideRes.json();
  ok('prefs 路由可写入 hiddenProviders', hideRes.status === 200 && hideBody.ok === true
    && JSON.stringify(hideBody.data.hiddenProviders) === JSON.stringify(['my-personal-provider']));
  const after = await call({ range: 'today', source: 'local' });
  const providersAfter = after.body.data.channels.map((c) => c.provider);
  ok('hiddenProviders 里的渠道不出现在统计里',
    !providersAfter.includes('my-personal-provider') && providersAfter.includes('deepseek')
    && after.body.data.hiddenChannels === 1
    && after.body.data.hiddenProviders.includes('my-personal-provider'));
  const showRes = await prefsHandler({ json: async () => ({ hiddenProviders: [] }) });
  const showBody = await showRes.json();
  const afterShow = await call({ range: 'today', source: 'local' });
  ok('清空 hiddenProviders 可恢复显示',
    showRes.status === 200 && showBody.data.hiddenProviders.length === 0
    && afterShow.body.data.channels.some((c) => c.provider === 'my-personal-provider'));
  const clientSrc = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  ok('面板提供逐渠道「隐藏」按钮与面板底部「恢复」入口',
    clientSrc.includes('cc-hidebtn') && clientSrc.includes('changeHidden')
    && clientSrc.includes('hiddenProviders') && clientSrc.includes('（恢复）'));
} finally {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}

for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(checks.every(([, pass]) => pass) ? 0 : 1);
