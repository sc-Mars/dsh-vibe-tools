/**
 * 单元测试：费用统计面板的时间范围记忆。
 * - 从 client.js 抽出 RANGES/readSavedRange 源码直接求值，校验读回逻辑；
 * - 静态校验组件里确实有「惰性初始化 + 切换后落盘」两处接线。
 * Run: node test/range-persist.test.mjs
 */
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = src.indexOf('const RANGES =');
const end = src.indexOf('const CSS =');
if (start < 0 || end <= start) throw new Error('range helper block not found');
const { readSavedRange, RANGE_KEY, RANGE_IDS } = new Function(
  `${src.slice(start, end)}; return { readSavedRange, RANGE_KEY, RANGE_IDS };`,
)();

const mem = (value) => ({ getItem: () => value });
const boom = { getItem: () => { throw new Error('blocked'); } };

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

ok('存储键是 cc.range', RANGE_KEY === 'cc.range');
ok('合法范围集合包含 today/yesterday/7d/30d/month/lastmonth/all',
  ['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'all'].every((id) => RANGE_IDS.has(id)));
ok('记住 30 天', readSavedRange(mem('30d')) === '30d');
ok('记住 今天', readSavedRange(mem('today')) === 'today');
ok('记住 昨天', readSavedRange(mem('yesterday')) === 'yesterday');
ok('记住 本月', readSavedRange(mem('month')) === 'month');
ok('记住 上月', readSavedRange(mem('lastmonth')) === 'lastmonth');
ok('记住 全部', readSavedRange(mem('all')) === 'all');
ok('没存过 → 7 天', readSavedRange(mem(null)) === '7d');
ok('空字符串 → 7 天', readSavedRange(mem('')) === '7d');
ok('非法值 → 7 天', readSavedRange(mem('90d')) === '7d');
ok('没有 storage → 7 天', readSavedRange(null) === '7d');
ok('storage 抛错 → 7 天', readSavedRange(boom) === '7d');

ok('组件用惰性初始化读记忆值', /useState\(\(\) => readSavedRange\(/.test(src));
ok('切换范围后写回 localStorage', /localStorage\.setItem\(RANGE_KEY, range\)/.test(src));
ok('范围同时写服务端偏好', /PREFS_URL[\s\S]*?method: 'POST'/.test(src));
ok('启动读服务端偏好', /fetch\(PREFS_URL\)/.test(src));
ok('用户点过就不被服务端旧值覆盖', /rangeTouched\.current = true/.test(src) && /!rangeTouched\.current/.test(src));
ok('首次挂载不回写（防冲掉服务端值）', /skipFirstPersist\.current/.test(src));

for (const [n, c] of checks) console.log(`${c ? 'PASS' : 'FAIL'}  ${n}`);
process.exit(checks.every(([, c]) => c) ? 0 : 1);
