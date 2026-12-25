import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MarketIndexError,
  PRIVATE_WORDS,
  collectPatchNames,
  globToRegExp,
  mentionsVersion,
  parseMarketIndex,
  patchNamesMatchPackage,
  scanSensitiveText,
} from './check-plugins.mjs';

const GIT_INDEX_URL = 'git+https://github.com/owner/repo.git';

function validIndex() {
  return {
    format: 1,
    title: { en: 'demo', zh: '示例' },
    plugins: [
      {
        name: 'dsh-demo',
        versions: [
          {
            version: '0.1.0',
            publishTimestamp: 1798103957,
            source: { type: 'git', url: 'https://github.com/owner/repo', commit: 'a'.repeat(40), path: 'dsh-demo' },
          },
        ],
      },
    ],
  };
}

test('parseMarketIndex 接受最小合法索引并归一化 metadata', () => {
  const out = parseMarketIndex(validIndex(), GIT_INDEX_URL);
  assert.equal(out.format, 1);
  assert.equal(out.plugins[0].name, 'dsh-demo');
  assert.deepEqual(out.plugins[0].metadata.keywords, []);
  assert.equal(out.plugins[0].versions[0].version, '0.1.0');
});

test('parseMarketIndex 拒绝 format !== 1 与缺少 en 的标题', () => {
  const badFormat = validIndex();
  badFormat.format = 2;
  assert.throws(() => parseMarketIndex(badFormat, GIT_INDEX_URL), MarketIndexError);

  const noEnglish = validIndex();
  noEnglish.title = { zh: '示例' };
  assert.throws(() => parseMarketIndex(noEnglish, GIT_INDEX_URL), /must contain en/);
});

test('parseMarketIndex 拒绝 git 索引下的相对 icon，接受内联 base64 与超限拒绝', () => {
  const relative = validIndex();
  relative.plugins[0].icon = 'icon.svg';
  assert.throws(() => parseMarketIndex(relative, GIT_INDEX_URL), /Git indexes require/);

  const inline = validIndex();
  inline.plugins[0].icon = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;
  assert.equal(parseMarketIndex(inline, GIT_INDEX_URL).plugins[0].icon, inline.plugins[0].icon);

  const tooBig = validIndex();
  tooBig.plugins[0].icon = `data:image/png;base64,${Buffer.alloc(32 * 1024 + 1).toString('base64')}`;
  assert.throws(() => parseMarketIndex(tooBig, GIT_INDEX_URL), /must not exceed/);
});

test('parseMarketIndex 拒绝非法 commit、重复版本、未声明 category 与非法 engines', () => {
  const badCommit = validIndex();
  badCommit.plugins[0].versions[0].source.commit = 'A'.repeat(40);
  assert.throws(() => parseMarketIndex(badCommit, GIT_INDEX_URL), /lowercase 40-hex-digit/);

  const dup = validIndex();
  dup.plugins[0].versions.push({ ...dup.plugins[0].versions[0] });
  assert.throws(() => parseMarketIndex(dup, GIT_INDEX_URL), /duplicates 0\.1\.0/);

  const undeclared = validIndex();
  undeclared.plugins[0].metadata = { category: 'desktop' };
  assert.throws(() => parseMarketIndex(undeclared, GIT_INDEX_URL), /undeclared id/);

  const badEngines = validIndex();
  badEngines.plugins[0].versions[0].engines = { dsh: 'workspace:*' };
  assert.throws(() => parseMarketIndex(badEngines, GIT_INDEX_URL), /workspace:/);

  const goodEngines = validIndex();
  goodEngines.plugins[0].versions[0].engines = { dsh: '>=0.2.2-rc.1 <0.3.0' };
  assert.equal(parseMarketIndex(goodEngines, GIT_INDEX_URL).plugins[0].versions[0].engines.dsh, '>=0.2.2-rc.1 <0.3.0');
});

test('scanSensitiveText 命中内部词与任务号样式，且不回显词本身', () => {
  const word = PRIVATE_WORDS[0];
  const fakeTask = ['T', '1234'].join('-');
  const fakeProd = ['P', '567'].join('-');
  const hits = scanSensitiveText(`line one\npath ${word}/x ${fakeTask} ${fakeProd}`);
  assert.equal(hits.length, 3);
  assert.deepEqual(hits[0], { kind: 'word', wordIndex: 1, line: 2 });
  assert.equal(hits[1].kind, 'pattern');
  assert.equal(hits[1].label, 'T-####（任务号样式）');
  assert.equal(hits[2].kind, 'pattern');
  assert.deepEqual(scanSensitiveText('clean text 0.1.0'), []);
});

test('mentionsVersion 按版本边界匹配，不把 0.1.0-dev 当成 0.1.0', () => {
  assert.equal(mentionsVersion('当前版本：**0.1.0**', '0.1.0'), true);
  assert.equal(mentionsVersion('0.1.0-dev', '0.1.0'), false);
  assert.equal(mentionsVersion('## 0.1.0 — 2026-12-24', '0.1.0'), true);
});

test('globToRegExp 匹配 files / exports 的常见写法', () => {
  assert.equal(globToRegExp('locale/*.json').test('locale/zh.json'), true);
  assert.equal(globToRegExp('locale/*.json').test('locale/sub/zh.json'), false);
  assert.equal(globToRegExp('docs/*.md').test('docs/bundle-README.md'), true);
  assert.equal(globToRegExp('scripts/**').test('scripts/nested/a.ps1'), true);
});

test('patchNamesMatchPackage 接受单插件补丁、预设类补丁，拒绝未引用自身包名的补丁', () => {
  const single = "- insert:\n    - id: dsh-autostart-win\n      name: 'dsh-autostart-win'\n";
  assert.equal(collectPatchNames(single).length, 1);
  assert.equal(patchNamesMatchPackage(single, 'dsh-autostart-win').ok, true);

  const preset = [
    '- insert:',
    '    - id: preset-manager',
    "      name: '@deepseek-ai/dsh-agent-preset'",
    '      plugins:',
    '        - id: manager-context-tool',
    "          name: 'dsh-manager-preset/context-tool'",
    '',
  ].join('\n');
  assert.equal(patchNamesMatchPackage(preset, 'dsh-manager-preset').ok, true);

  const wrong = "- insert:\n    - id: other\n      name: 'other-plugin'\n";
  assert.equal(patchNamesMatchPackage(wrong, 'dsh-demo').ok, false);
});