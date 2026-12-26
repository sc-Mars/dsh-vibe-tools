/**
 * 三态切换纯逻辑/静态接线：全 → 本会话 → 子代理 → 全；默认全；
 * 无子代理仍用「估」且点击直接 return；按钮和按压动效保持统一。
 * Run: node test/cost-mode.test.mjs
 */
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = src.indexOf('const COST_MODE_LABELS =');
const end = src.indexOf('/** 会话右上角徽标', start);
if (start < 0 || end <= start) throw new Error('cost mode helper block not found');
const { COST_MODE_LABELS, COST_MODE_ORDER, nextCostMode } = new Function(
  `${src.slice(start, end)}; return { COST_MODE_LABELS, COST_MODE_ORDER, nextCostMode };`,
)();

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);

ok('三态标签为 全 / 本会话 / 子代理',
  COST_MODE_LABELS.all === '全' && COST_MODE_LABELS.self === '本会话'
  && COST_MODE_LABELS.subagents === '子代理');
ok('切换顺序为 全 → 本会话 → 子代理 → 全',
  JSON.stringify(COST_MODE_ORDER) === JSON.stringify(['all', 'self', 'subagents'])
  && nextCostMode('all') === 'self' && nextCostMode('self') === 'subagents'
  && nextCostMode('subagents') === 'all');
ok('未知状态回退到 all', nextCostMode('bogus') === 'all');
ok('初始 state 默认 all', /useState\(\{ sessionId: '', mode: 'all' \}\)/.test(src));
ok('无子代理时标签显示「估」', /const label = hasSubagents \? COST_MODE_LABELS\[currentMode\] : '估'/.test(src));
ok('无子代理点击不切换', /const onClick = \(\) => \{\s*if \(!hasSubagents\) return;/.test(src));
ok('有子代理时点击循环切换并记录当前 sessionId',
  /setView\(\(prev\) => \{\s*const from = prev\.sessionId === sessionId \? prev\.mode : 'all';\s*return \{ sessionId, mode: nextCostMode\(from\) \};/.test(src));
ok('无子代理时会把三态状态复位为 all', /if \(!hasSubagents\) \{\s*setView\(\(prev\) =>/.test(src));
ok('框始终是同一个 button（有无子代理都一样）', /return h\('button', \{\s*type: 'button',\s*className: 'cc-topcost'/.test(src));
ok('标记 data-has-subagents 与 data-scope', /'data-has-subagents': hasSubagents \? '1' : '0'/.test(src)
  && /'data-scope': hasSubagents \? currentMode : 'estimate'/.test(src));
ok('统一按压动效（无条件 :active）', /\.cc-topcost:active\{transform:scale\(\.96\)\}/.test(src));
ok('hover / focus-visible 同样作用于同一个框', /\.cc-topcost:hover\{/.test(src)
  && /\.cc-topcost:focus-visible\{/.test(src));
ok('有子代理的 tooltip 提示点击顺序', /点击切换：全 → 本会话 → 子代理/.test(src));
ok('无子代理的 tooltip 说明点击不切换', /无子代理；点击不切换/.test(src));

for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(checks.every(([, pass]) => pass) ? 0 : 1);
