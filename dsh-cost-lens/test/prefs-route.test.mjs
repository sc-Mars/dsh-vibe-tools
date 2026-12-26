/**
 * 集成测试：/api/context-cost/prefs 路由（读/写/校验），并保证不改坏用户已有偏好。
 * 通过假 ctx 抓 apply() 注册的 route handler，直接调用，不启服务。
 * Run: node test/prefs-route.test.mjs
 */
import { readFileSync, writeFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'cc-prefs-'));
process.env.DSH_HOME = root;

const { apply } = await import('../index.js');
const PREFS = join(root, 'context-cost', 'prefs.json');
const backup = existsSync(PREFS) ? readFileSync(PREFS, 'utf8') : null;

const routes = new Map();
const ctx = {
  get: (name) => (name === 'connection' ? { fetch: { register: (def) => { routes.set(def.path, def); return () => {}; } } } : undefined),
  effect: (fn) => { try { fn(); } catch {} },
  on: () => () => {},
  logger: { warn: () => {} },
};
apply(ctx);

const handler = routes.get('/api/context-cost/prefs')?.fetch;
if (!handler) throw new Error('prefs route not registered');

const call = async (body) => {
  const res = await handler({ json: async () => { if (body === undefined) throw new Error('no body'); return body; } });
  return { status: res.status, body: await res.json() };
};

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

try {
  if (existsSync(PREFS)) rmSync(PREFS);

  const fresh = await call(undefined);
  ok('没有偏好文件时 GET 返回 null（客户端保留本地值）', fresh.status === 200 && fresh.body.ok === true && fresh.body.data.range === null);

  const saved = await call({ range: '30d' });
  ok('POST 30d 成功', saved.status === 200 && saved.body.data.range === '30d');
  ok('落盘后 GET 读回 30d', (await call(undefined)).body.data.range === '30d');
  ok('prefs.json 真的写了', existsSync(PREFS) && JSON.parse(readFileSync(PREFS, 'utf8')).range === '30d');

  const bad = await call({ range: '90d' });
  ok('非法范围 400', bad.status === 400 && bad.body.ok === false);
  ok('非法值不覆盖已存偏好', (await call(undefined)).body.data.range === '30d');

  const today = await call({ range: 'today' });
  ok('再切 today 覆盖成功', today.status === 200 && (await call(undefined)).body.data.range === 'today');

  const yesterday = await call({ range: 'yesterday' });
  ok('yesterday 是合法范围', yesterday.status === 200 && (await call(undefined)).body.data.range === 'yesterday');

  const lastmonth = await call({ range: 'lastmonth' });
  ok('lastmonth 是合法范围', lastmonth.status === 200 && (await call(undefined)).body.data.range === 'lastmonth');

  const month = await call({ range: 'month' });
  ok('month 是合法范围', month.status === 200 && (await call(undefined)).body.data.range === 'month');

  // 隐藏渠道列表：面板点「隐藏 / 恢复」时写这里
  const hid = await call({ hiddenProviders: ['my-personal-provider'] });
  ok('hiddenProviders 可写入并回读',
    hid.status === 200 && JSON.stringify(hid.body.data.hiddenProviders) === JSON.stringify(['my-personal-provider']));
  ok('写 hiddenProviders 不影响已保存的 range', (await call(undefined)).body.data.range === 'month');
  const badHid = await call({ hiddenProviders: 'oops' });
  ok('hiddenProviders 不是数组返回 400', badHid.status === 400 && badHid.body.ok === false);
  const cleared = await call({ hiddenProviders: [] });
  ok('hiddenProviders 可清空（恢复显示）',
    cleared.status === 200 && Array.isArray(cleared.body.data.hiddenProviders) && cleared.body.data.hiddenProviders.length === 0);
} finally {
  if (backup == null) { try { if (existsSync(PREFS)) rmSync(PREFS); } catch {} }
  else writeFileSync(PREFS, backup, 'utf8');
  try { rmSync(root, { recursive: true, force: true }); } catch {}
}

for (const [n, c] of checks) console.log(`${c ? 'PASS' : 'FAIL'}  ${n}`);
process.exit(checks.every(([, c]) => c) ? 0 : 1);
