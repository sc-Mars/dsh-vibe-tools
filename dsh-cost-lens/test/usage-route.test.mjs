/**
 * 集成测试：/api/context-cost/usage 对全部时间范围的接受与回显。
 * - DSH_HOME 指向临时目录，隔离真实 ~/.dsh 数据（不碰线上缓存）；
 * - 会话日志只读，不写 DSH 数据；
 * - 校验 7 个范围都被接受、range 原样回显、起止日符合口径、非法值回退 7d。
 * Run: node test/usage-route.test.mjs
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
} finally {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}

for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(checks.every(([, pass]) => pass) ? 0 : 1);
