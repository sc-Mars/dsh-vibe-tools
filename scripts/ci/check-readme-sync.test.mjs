import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_UPDATES,
  checkToolsTable,
  extractRecentUpdates,
  getRecentUpdatesSection,
  isValidDate,
} from './check-readme-sync.mjs';

const ITEMS_5 = [
  '- 2026-12-25：最新一条更新。',
  '- 2026-12-25：第二条更新。',
  '- 2026-12-25：第三条更新。',
  '- 2026-12-24：第四条更新。',
  '- 2026-12-24：第五条更新。',
];

function makeReadme(items, row = '| 开机自启 | [`dsh-autostart-win/`](dsh-autostart-win/) | 已发布 v0.1.1 | 说明 |') {
  return [
    '# repo',
    '',
    '## 工具一览',
    '',
    '| 工具 | 目录 | 状态 / 版本 | 一句话说明 |',
    '| --- | --- | --- | --- |',
    row,
    '',
    '## 许可',
    '',
    '[MIT](LICENSE)',
    '',
    '## 最近更新',
    '',
    ...items,
    '',
  ].join('\n');
}

test('isValidDate 校验日期格式与真实性', () => {
  assert.equal(isValidDate('2026-12-25'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026-13-01'), false);
  assert.equal(isValidDate('2026/12/25'), false);
});

test('最近更新：5 条合法且位于文末', () => {
  const result = extractRecentUpdates(makeReadme(ITEMS_5));
  assert.deepEqual(result.errors, []);
  assert.equal(result.found, true);
  assert.equal(result.isLast, true);
  assert.equal(result.entries.length, MAX_UPDATES);
  assert.equal(result.entries[0].date, '2026-12-25');
  assert.equal(result.entries[0].text, '最新一条更新。');
});

test('最近更新：超过 5 条报错', () => {
  const six = [...ITEMS_5, '- 2026-12-23：第六条更新。'];
  const result = extractRecentUpdates(makeReadme(six));
  assert.ok(result.errors.some((e) => e.includes('最多保留最近 5 条')));
});

test('最近更新：缺失时给明确错误', () => {
  const result = extractRecentUpdates('# repo\n\n## 工具一览\n');
  assert.equal(result.found, false);
  assert.ok(result.errors.some((e) => e.includes('缺少')));
});

test('最近更新：日期倒序与格式校验', () => {
  const unordered = [
    '- 2026-12-24：旧的一条。',
    '- 2026-12-25：新的一条。',
  ];
  const result = extractRecentUpdates(makeReadme(unordered));
  assert.ok(result.errors.some((e) => e.includes('从新到旧')));

  const badLine = extractRecentUpdates(makeReadme(['- 昨天：没有按格式写。']));
  assert.ok(badLine.errors.some((e) => e.includes('格式不对')));
});

test('最近更新：不是最后一个二级标题时报错', () => {
  const text = [
    '# repo',
    '',
    '## 最近更新',
    '',
    '- 2026-12-25：一条更新。',
    '',
    '## 许可',
    '',
    '[MIT](LICENSE)',
  ].join('\n');
  const result = extractRecentUpdates(text);
  assert.equal(result.isLast, false);
  assert.ok(result.errors.some((e) => e.includes('必须放在 README 最后')));
});

test('getRecentUpdatesSection 能区分改前改后', () => {
  const before = makeReadme(ITEMS_5);
  const after = makeReadme(['- 2026-12-25：新增的一条。', ...ITEMS_5.slice(0, 4)]);
  assert.notEqual(getRecentUpdatesSection(before), getRecentUpdatesSection(after));
  assert.equal(getRecentUpdatesSection(before), getRecentUpdatesSection(makeReadme(ITEMS_5)));
});

test('工具表：已落位插件版本未同步会报错', () => {
  const errors = checkToolsTable(makeReadme(ITEMS_5), [{ dir: 'dsh-autostart-win', version: '0.1.2' }]);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('v0.1.2'));

  assert.deepEqual(checkToolsTable(makeReadme(ITEMS_5), [{ dir: 'dsh-autostart-win', version: '0.1.1' }]), []);
});

test('工具表：占位插件与缺行处理', () => {
  assert.deepEqual(checkToolsTable(makeReadme(ITEMS_5), [{ dir: 'dsh-cost-panel', version: null }]), [
    'README.md「工具一览」缺少 dsh-cost-panel 的行',
  ]);
});