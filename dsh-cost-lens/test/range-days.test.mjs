/**
 * 单元测试：费用统计的时间范围口径（host 侧 allowedDays）。
 * 覆盖：今天 / 昨天 / 近 7 天 / 近 30 天 / 本月 / 上月 / 全部，
 * 以及跨月、跨年、1 月取上月、闰年 2 月、月末边界。
 * Run: node test/range-days.test.mjs
 */
import { _internal } from '../index.js';

const { allowedDays, rangeWindow } = _internal;
// 北京时间 → 毫秒（日期串统一 +08:00，避免依赖跑测机器的本地时区）
const at = (local) => Date.parse(`${local}+08:00`);
const days = (range, now) => [...allowedDays(range, now)].sort();
const nextDay = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};
// 升序、无空洞、无重复
const contiguous = (list) => list.every((d, i) => (i === 0 ? true : nextDay(list[i - 1]) === d));

const checks = [];
const ok = (name, cond) => checks.push([name, !!cond]);
const shape = (list, first, last, count) => list[0] === first && list[list.length - 1] === last
  && (count == null || list.length === count) && contiguous(list);

// ---- 基准日：2026-12-05（周五）----
const now = at('2026-12-05T18:00:00');
ok('今天 = 仅今天', shape(days('today', now), '2026-12-05', '2026-12-05', 1));
ok('昨天 = 仅昨天', shape(days('yesterday', now), '2026-12-04', '2026-12-04', 1));
ok('近 7 天 = 含今天的 7 天', shape(days('7d', now), '2026-11-29', '2026-12-05', 7));
ok('近 30 天 = 含今天的 30 天', shape(days('30d', now), '2026-11-06', '2026-12-05', 30));
ok('本月 = 12-01 ~ 今天', shape(days('month', now), '2026-12-01', '2026-12-05', 5));
ok('上月 = 11 月整月（30 天）', shape(days('lastmonth', now), '2026-11-01', '2026-11-30', 30));
ok('全部 = 近十年且止于今天', (() => {
  const list = days('all', now);
  return list.length === 3650 && list[list.length - 1] === '2026-12-05' && contiguous(list);
})());

// ---- 窗口边界回显 ----
{
  const win = rangeWindow(allowedDays('month', now));
  ok('rangeWindow 本月起止', win.from === '2026-12-01' && win.to === '2026-12-05');
  const win2 = rangeWindow(allowedDays('lastmonth', now));
  ok('rangeWindow 上月起止', win2.from === '2026-11-01' && win2.to === '2026-11-30');
}

// ---- 月初：昨天跨到上月 ----
{
  const n = at('2026-12-01T00:30:00');
  ok('12-01 的昨天 = 11-30（跨月）', shape(days('yesterday', n), '2026-11-30', '2026-11-30', 1));
  ok('12-01 的本月 = 仅 1 号', shape(days('month', n), '2026-12-01', '2026-12-01', 1));
}

// ---- 跨年 ----
{
  const n = at('2026-01-01T08:00:00');
  ok('元旦的昨天 = 2025-12-31（跨年）', shape(days('yesterday', n), '2025-12-31', '2025-12-31', 1));
  ok('元旦的上月 = 2025-12 整月（31 天）', shape(days('lastmonth', n), '2025-12-01', '2025-12-31', 31));
}

// ---- 1 月取上月不能掉进 0 月 ----
{
  const n = at('2026-01-15T12:00:00');
  ok('1 月的上月 = 2025-12 整月', shape(days('lastmonth', n), '2025-12-01', '2025-12-31', 31));
  ok('1 月的本月 = 01-01 ~ 01-15', shape(days('month', n), '2026-01-01', '2026-01-15', 15));
}

// ---- 闰年 2 月 ----
{
  const n = at('2024-03-10T09:00:00');
  ok('闰年的上月 = 2024-02 整月（29 天）', shape(days('lastmonth', n), '2024-02-01', '2024-02-29', 29));
  ok('闰年本月 = 03-01 ~ 03-10', shape(days('month', n), '2024-03-01', '2024-03-10', 10));
}

// ---- 月末 ----
{
  const n = at('2026-03-31T23:59:00');
  ok('3-31 的本月 = 整月 31 天', shape(days('month', n), '2026-03-01', '2026-03-31', 31));
  ok('3-31 的上月 = 2 月整月（28 天）', shape(days('lastmonth', n), '2026-02-01', '2026-02-28', 28));
}

// ---- 今天与昨天不重叠、格式统一 ----
{
  const today = days('today', now);
  const yesterday = days('yesterday', now);
  ok('今天/昨天互不重叠', !today.some((d) => yesterday.includes(d)));
  const allKeys = days('lastmonth', now).concat(today, yesterday);
  ok('日期键格式统一 YYYY-MM-DD', allKeys.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));
  ok('没有非法日期（如 11-31）', days('lastmonth', now).every((d) => d.slice(0, 7) === '2026-11' && Number(d.slice(8)) <= 30));
}

for (const [name, pass] of checks) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
process.exit(checks.every(([, pass]) => pass) ? 0 : 1);
