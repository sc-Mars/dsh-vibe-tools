import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendIndexVersion,
  buildIndexVersionEntry,
  buildTagName,
  changelogTopVersion,
  checkNpm,
  compareSemver,
  isExactSemver,
  normalizeRepoUrl,
  parseArgs,
  parseTagName,
  planChangelogUpdate,
  planCommit,
  planReadmeUpdate,
  runCommit,
  runPreflight,
  runPrepare,
  runVerify,
  stripV,
  unifiedDiff,
} from './release.mjs';
import { scanSensitiveText } from '../ci/check-plugins.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const PLUGIN = 'dsh-demo';

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function makeFixture({ version = '0.1.0' } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'release-fixture-'));
  cpSync(path.join(REPO_ROOT, 'scripts', 'ci'), path.join(root, 'scripts', 'ci'), { recursive: true });
  mkdirSync(path.join(root, PLUGIN), { recursive: true });
  writeFileSync(path.join(root, PLUGIN, 'package.json'), `${JSON.stringify({
    name: PLUGIN,
    version,
    type: 'module',
    description: 'Demo plugin',
    license: 'MIT',
    exports: { '.': './index.js' },
    files: ['index.js', 'README.md', 'CHANGELOG.md'],
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, null, 2)}\n`);
  writeFileSync(path.join(root, PLUGIN, 'index.js'), `export const pluginName = '${PLUGIN}';\n`);
  writeFileSync(path.join(root, PLUGIN, 'cordis.patch.yml'), `- name: ${PLUGIN}\n  config: {}\n`);
  writeFileSync(path.join(root, PLUGIN, 'README.md'), `# ${PLUGIN}\n\nCurrent version: ${version}\n`);
  writeFileSync(path.join(root, PLUGIN, 'CHANGELOG.md'), `# CHANGELOG — ${PLUGIN}\n\n## ${version} — 2026-12-01\n\n- 初始版本。\n`);
  writeFileSync(path.join(root, 'README.md'), [
    '# dsh-vibe-tools',
    '',
    '## 工具一览',
    '',
    '| 工具 | 目录（= npm 包名） | 状态 / 版本 | 一句话说明 |',
    '| --- | --- | --- | --- |',
    `| 示例 | [\`${PLUGIN}\`](${PLUGIN}/) | npm 已发布 v${version} | 示例插件 |`,
    '',
    '## 最近更新',
    '',
    '- 2026-12-01：初始提交',
    '',
  ].join('\n'));
  git(root, ['init', '-b', 'main']);
  git(root, ['config', 'user.email', 'demo@example.invalid']);
  git(root, ['config', 'user.name', 'demo']);
  git(root, ['add', '.']);
  git(root, ['commit', '-m', 'feat: initial fixture']);
  const codeCommit = git(root, ['rev-parse', 'HEAD']);
  git(root, ['tag', '-a', `${PLUGIN}-v${version}`, '-m', `${PLUGIN} v${version}`]);
  writeFileSync(path.join(root, 'index.json'), `${JSON.stringify({
    format: 1,
    title: { en: 'dsh-vibe-tools', zh: 'dsh-vibe-tools' },
    plugins: [{
      name: PLUGIN,
      title: { en: 'Demo', zh: '示例' },
      description: { en: 'Demo plugin', zh: '示例插件' },
      author: 'demo',
      homepage: 'https://github.com/example/dsh-vibe-tools',
      repository: { url: 'https://github.com/example/dsh-vibe-tools', directory: PLUGIN },
      metadata: { keywords: ['dsh'] },
      versions: [{
        version,
        publishTimestamp: 1798100000,
        source: { type: 'git', url: 'https://github.com/example/dsh-vibe-tools', commit: codeCommit, path: PLUGIN },
      }],
    }],
  }, null, 2)}\n`);
  git(root, ['add', 'index.json']);
  git(root, ['commit', '-m', `chore: index.json 收录 ${PLUGIN} ${version}`]);
  return root;
}

function cleanup(t, root) {
  t.after(() => {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      /* 临时夹具清理失败不影响测试结论 */
    }
  });
}

test('SemVer / tag / 仓库地址工具', () => {
  assert.equal(isExactSemver('0.1.0'), true);
  assert.equal(isExactSemver('v0.1.0'), false);
  assert.equal(isExactSemver('1.2'), false);
  assert.equal(stripV('v1.2.3'), '1.2.3');
  assert.equal(compareSemver('0.2.0', '0.10.0'), -1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0-beta.1', '1.0.0'), -1);
  assert.equal(buildTagName('dsh-demo', 'v0.2.0'), 'dsh-demo-v0.2.0');
  assert.deepEqual(parseTagName('dsh-demo-v0.2.0'), { plugin: 'dsh-demo', version: '0.2.0' });
  assert.equal(parseTagName('not-a-release-tag'), null);
  assert.equal(normalizeRepoUrl('https://github.com/owner/repo.git'), 'https://github.com/owner/repo');
  assert.equal(normalizeRepoUrl('git@github.com:owner/repo.git'), 'https://github.com/owner/repo');
  assert.equal(normalizeRepoUrl('ssh://git@ssh.github.com:443/owner/repo.git'), 'https://github.com/owner/repo');
  assert.equal(normalizeRepoUrl(''), '');
});

test('parseArgs 默认 dry-run，--apply / --push 才打开写操作', () => {
  const dry = parseArgs(['prepare', '--plugin', PLUGIN, '--version', '0.2.0']);
  assert.equal(dry.command, 'prepare');
  assert.equal(dry.apply, false);
  assert.equal(dry.push, false);
  assert.equal(dry.plugin, PLUGIN);

  const wet = parseArgs(['commit', '--plugin', PLUGIN, '--version', '0.2.0', '--apply', '--push']);
  assert.equal(wet.apply, true);
  assert.equal(wet.push, true);

  assert.throws(() => parseArgs(['verify', '--unknown']), /未知参数/);
  assert.throws(() => parseArgs(['verify', '--plugin']), /缺少值/);
});

test('CHANGELOG / README / diff 纯函数', () => {
  assert.equal(changelogTopVersion('# CHANGELOG\n\n## 0.6.2 — 2026-12-26\n\n- x\n'), '0.6.2');
  assert.equal(changelogTopVersion('# CHANGELOG\n\n## Unreleased\n\n## 0.6.1 — 2026-12-01\n'), '0.6.1');

  const changelog = planChangelogUpdate('# CHANGELOG\n\n## 0.1.0 — 2026-12-01\n\n- 初始。\n', {
    version: '0.2.0',
    date: '2026-12-27',
    notes: '新增能力\n- 修缺陷',
  });
  assert.equal(changelog.changed, true);
  assert.match(changelog.text, /## 0\.2\.0 — 2026-12-27\n\n- 新增能力\n- 修缺陷/);
  assert.equal(changelogTopVersion(changelog.text), '0.2.0');

  const readme = [
    '# demo',
    '',
    '| 工具 | 目录 | 状态 / 版本 |',
    '| --- | --- | --- |',
    '| 示例 | [`dsh-demo`](dsh-demo/) | npm 已发布 v0.1.0 |',
    '',
    '## 最近更新',
    '',
    '- 2026-12-05：e5',
    '- 2026-12-04：e4',
    '- 2026-12-03：e3',
    '- 2026-12-02：e2',
    '- 2026-12-01：e1',
    '',
  ].join('\n');
  const updated = planReadmeUpdate(readme, { plugin: 'dsh-demo', oldVersion: '0.1.0', newVersion: '0.2.0', date: '2026-12-27' });
  assert.match(updated.text, /\| 示例 \| \[`dsh-demo`\]\(dsh-demo\/\) \| npm 已发布 v0\.2\.0 \|/);
  const entries = updated.text.split('## 最近更新')[1].split(/\r?\n/).filter((line) => line.startsWith('- '));
  assert.equal(entries.length, 5);
  assert.equal(entries[0], '- 2026-12-27：dsh-demo v0.2.0 发布');
  assert.equal(entries.some((line) => line.includes('e1')), false);

  const diff = unifiedDiff('a\nb\n', 'a\nc\n');
  assert.match(diff, /-b/);
  assert.match(diff, /\+c/);
});

test('prepare 默认 dry-run 只打印计划与 diff，不写文件', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  const before = {
    pkg: readFileSync(path.join(root, PLUGIN, 'package.json'), 'utf8'),
    changelog: readFileSync(path.join(root, PLUGIN, 'CHANGELOG.md'), 'utf8'),
    readme: readFileSync(path.join(root, 'README.md'), 'utf8'),
    index: readFileSync(path.join(root, 'index.json'), 'utf8'),
  };
  const plan = runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', now: new Date('2026-12-27T10:00:00Z') });
  assert.equal(plan.ok, true, plan.errors && plan.errors.join('; '));
  assert.equal(plan.applied, false);
  assert.deepEqual(plan.files.map((file) => file.rel), [`${PLUGIN}/package.json`, `${PLUGIN}/CHANGELOG.md`, 'README.md']);
  assert.match(plan.files[0].diff, /\+  "version": "0\.2\.0"/);
  assert.match(plan.files[1].diff, /\+## 0\.2\.0 — 2026-12-27/);
  assert.match(plan.files[2].diff, /\+- 2026-12-27：dsh-demo v0\.2\.0 发布/);
  assert.equal(plan.indexPreview.version, '0.2.0');
  assert.equal(plan.indexPreview.source.path, PLUGIN);
  assert.equal(plan.indexPreview.source.url, 'https://github.com/example/dsh-vibe-tools');

  assert.equal(readFileSync(path.join(root, PLUGIN, 'package.json'), 'utf8'), before.pkg);
  assert.equal(readFileSync(path.join(root, PLUGIN, 'CHANGELOG.md'), 'utf8'), before.changelog);
  assert.equal(readFileSync(path.join(root, 'README.md'), 'utf8'), before.readme);
  assert.equal(readFileSync(path.join(root, 'index.json'), 'utf8'), before.index);
});

test('prepare --apply 写 package/CHANGELOG/README 并支持 --notes-file', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  const notesFile = path.join(root, 'notes.md');
  writeFileSync(notesFile, '- 新增演示能力\n- 修复边界问题\n');
  const res = runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true, notesFile });
  assert.equal(res.ok, true, res.errors && res.errors.join('; '));
  assert.equal(res.applied, true);

  const pkg = JSON.parse(readFileSync(path.join(root, PLUGIN, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.2.0');
  const changelog = readFileSync(path.join(root, PLUGIN, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, /## 0\.2\.0 — 2026-12-27/);
  assert.match(changelog, /- 新增演示能力/);
  assert.match(changelog, /- 修复边界问题/);
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /npm 已发布 v0\.2\.0/);
  assert.match(readme, /- 2026-12-27：dsh-demo v0\.2\.0 发布/);

  const again = runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27' });
  assert.equal(again.ok, false);
  assert.match(again.errors.join(';'), /必须高于当前版本/);
});

test('index.json 只追加新版本条，不覆盖旧条，拒绝重复版本', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  const index = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'));
  const oldVersions = index.plugins[0].versions;
  const entry = buildIndexVersionEntry({
    plugin: PLUGIN,
    version: '0.2.0',
    commit: 'b'.repeat(40),
    url: 'https://github.com/example/dsh-vibe-tools',
    publishTimestamp: 1798200000,
  });
  const next = appendIndexVersion(index, PLUGIN, entry);
  assert.equal(next.plugins[0].versions.length, oldVersions.length + 1);
  assert.deepEqual(next.plugins[0].versions.slice(0, -1), oldVersions);
  assert.deepEqual(next.plugins[0].versions.at(-1), entry);
  assert.equal(index.plugins[0].versions.length, oldVersions.length);
  assert.throws(() => appendIndexVersion(next, PLUGIN, entry), /已收录/);
  assert.throws(() => buildIndexVersionEntry({ plugin: PLUGIN, version: '0.2.0', commit: 'xyz', url: 'https://x', publishTimestamp: 1 }), /40 位/);
});

test('commit 默认 dry-run：不提交、不打 tag，只给出一次 push 命令', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  assert.equal(runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true }).ok, true);
  const headBefore = git(root, ['rev-parse', 'HEAD']);
  const tagsBefore = git(root, ['tag', '--list']);
  const indexBefore = readFileSync(path.join(root, 'index.json'), 'utf8');

  const plan = runCommit({ repoRoot: root, plugin: PLUGIN, version: '0.2.0' });
  assert.equal(plan.ok, true, plan.errors && plan.errors.join('; '));
  assert.equal(plan.applied, false);
  assert.equal(plan.pushCommand, 'git push origin main --tags');
  assert.equal(plan.plan.some((step) => step.step === 'push' && step.command === 'git push origin main --tags'), true);
  assert.equal(git(root, ['rev-parse', 'HEAD']), headBefore);
  assert.equal(git(root, ['tag', '--list']), tagsBefore);
  assert.equal(readFileSync(path.join(root, 'index.json'), 'utf8'), indexBefore);
});

test('commit --apply：代码提交 → 附注 tag → index chore 提交，tag 不指向 index 提交', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  assert.equal(runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true }).ok, true);

  const res = runCommit({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', apply: true });
  assert.equal(res.ok, true, res.errors && res.errors.join('; '));
  assert.equal(res.applied, true);
  assert.equal(res.result.ok, true);

  const tag = `${PLUGIN}-v0.2.0`;
  const indexCommit = git(root, ['rev-parse', 'HEAD']);
  const codeCommit = git(root, ['rev-parse', 'HEAD~1']);
  assert.equal(git(root, ['log', '-1', '--format=%s', 'HEAD']), `chore: index.json 收录 ${PLUGIN} 0.2.0`);
  assert.equal(git(root, ['log', '-1', '--format=%s', 'HEAD~1']), `feat(${PLUGIN}): 发布 v0.2.0`);
  assert.equal(git(root, ['cat-file', '-t', `refs/tags/${tag}`]), 'tag');
  assert.equal(git(root, ['rev-parse', `${tag}^{commit}`]), codeCommit);
  assert.notEqual(codeCommit, indexCommit);

  const index = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'));
  const versions = index.plugins[0].versions;
  assert.equal(versions.length, 2);
  assert.equal(versions[0].version, '0.1.0');
  const added = versions[1];
  assert.equal(added.version, '0.2.0');
  assert.equal(added.source.type, 'git');
  assert.equal(added.source.commit, codeCommit);
  assert.equal(added.source.path, PLUGIN);
  assert.equal(added.source.url, 'https://github.com/example/dsh-vibe-tools');
  assert.equal(Number.isInteger(added.publishTimestamp), true);
  const pushStep = res.result.steps.find((step) => step.step === 'push');
  assert.equal(pushStep.executed, false);
});

test('commit 拒绝已存在 tag 与发布范围外的改动', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  assert.equal(runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true }).ok, true);
  git(root, ['tag', '-a', `${PLUGIN}-v0.2.0`, '-m', 'exists']);
  const tagged = planCommit({ repoRoot: root, plugin: PLUGIN, version: '0.2.0' });
  assert.equal(tagged.ok, false);
  assert.match(tagged.errors.join(';'), /本地已存在 tag/);

  const root2 = makeFixture();
  cleanup(t, root2);
  assert.equal(runPrepare({ repoRoot: root2, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true }).ok, true);
  writeFileSync(path.join(root2, 'stray.txt'), 'outside scope\n');
  const stray = planCommit({ repoRoot: root2, plugin: PLUGIN, version: '0.2.0' });
  assert.equal(stray.ok, false);
  assert.match(stray.errors.join(';'), /发布范围外/);
});

test('verify：一致返回 0；tag/README 不一致返回 1；npm 超时返回 2', async (t) => {
  const root = makeFixture();
  cleanup(t, root);
  assert.equal(runPrepare({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', date: '2026-12-27', apply: true }).ok, true);
  assert.equal(runCommit({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', apply: true }).ok, true);
  const codeCommit = git(root, ['rev-parse', `${PLUGIN}-v0.2.0^{commit}`]);
  const packument = {
    name: PLUGIN,
    'dist-tags': { latest: '0.2.0' },
    versions: {
      '0.2.0': { name: PLUGIN, version: '0.2.0', dist: { attestations: { url: 'https://registry.npmjs.org/-/npm/v1/attestations/x' } } },
    },
  };
  const okFetch = async () => ({ status: 200, ok: true, json: async () => packument });
  const okRemote = () => ({ status: 'present', tagObject: 'c'.repeat(40), peeled: codeCommit });

  const good = await runVerify({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', gitLsRemote: okRemote, fetchImpl: okFetch, timeoutMs: 500 });
  assert.equal(good.status, 'consistent', JSON.stringify(good.checks));
  assert.equal(good.exitCode, 0);

  const badTag = await runVerify({
    repoRoot: root,
    plugin: PLUGIN,
    version: '0.2.0',
    gitLsRemote: () => ({ status: 'present', tagObject: 'c'.repeat(40), peeled: 'd'.repeat(40) }),
    fetchImpl: okFetch,
    timeoutMs: 500,
  });
  assert.equal(badTag.status, 'mismatch');
  assert.equal(badTag.exitCode, 1);
  assert.match(badTag.errors.join(';'), /peeled commit/);

  const noProvenance = await runVerify({
    repoRoot: root,
    plugin: PLUGIN,
    version: '0.2.0',
    gitLsRemote: okRemote,
    fetchImpl: async () => ({ status: 200, ok: true, json: async () => ({ name: PLUGIN, 'dist-tags': { latest: '0.2.0' }, versions: { '0.2.0': { name: PLUGIN, version: '0.2.0' } } }) }),
    timeoutMs: 500,
  });
  assert.equal(noProvenance.status, 'mismatch');
  assert.match(noProvenance.errors.join(';'), /provenance/);

  const timeout = await runVerify({
    repoRoot: root,
    plugin: PLUGIN,
    version: '0.2.0',
    gitLsRemote: () => ({ status: 'unknown', reason: 'ls-remote timeout' }),
    fetchImpl: async () => { throw new Error('fetch timeout'); },
    timeoutMs: 200,
    npmRetries: 0,
  });
  assert.equal(timeout.status, 'unverified');
  assert.equal(timeout.exitCode, 2);

  const readmePath = path.join(root, 'README.md');
  writeFileSync(readmePath, readFileSync(readmePath, 'utf8').replaceAll('v0.2.0', 'v0.1.0'));
  const badReadme = await runVerify({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', gitLsRemote: okRemote, fetchImpl: okFetch, timeoutMs: 500 });
  assert.equal(badReadme.status, 'mismatch');
  assert.match(badReadme.errors.join(';'), /README/);
});

test('checkNpm 区分 404、缺版本与网络失败', async () => {
  const notFound = await checkNpm({ plugin: PLUGIN, version: '0.2.0', fetchImpl: async () => ({ status: 404, ok: false }), retries: 0, timeoutMs: 200 });
  assert.equal(notFound.status, 'fail');

  const missingVersion = await checkNpm({
    plugin: PLUGIN,
    version: '0.2.0',
    fetchImpl: async () => ({ status: 200, ok: true, json: async () => ({ name: PLUGIN, 'dist-tags': {}, versions: { '0.1.0': {} } }) }),
    retries: 0,
    timeoutMs: 200,
  });
  assert.equal(missingVersion.status, 'fail');
  assert.match(missingVersion.detail, /缺少版本/);

  const network = await checkNpm({ plugin: PLUGIN, version: '0.2.0', fetchImpl: async () => { throw new Error('socket hang up'); }, retries: 0, timeoutMs: 200 });
  assert.equal(network.status, 'unverified');
  assert.match(network.detail, /待核实/);
});

test('preflight 在合规临时仓通过，并报告版本一致性与单测数', (t) => {
  const root = makeFixture();
  cleanup(t, root);
  const res = runPreflight({ repoRoot: root, plugin: PLUGIN, version: '0.2.0', remoteTimeoutMs: 500, testTimeoutMs: 60000 });
  assert.equal(res.ok, true, res.errors.join('; '));
  const names = res.checks.map((check) => check.name);
  for (const name of ['worktree-clean', 'plugin-manifest', 'target-version', 'version-consistency', 'check-plugins', 'check-readme-sync', 'node-tests', 'node-check-entries']) {
    assert.equal(names.includes(name), true, `缺少检查项 ${name}`);
  }
  const tests = res.checks.find((check) => check.name === 'node-tests');
  assert.match(tests.detail, /通过 \d+ 项/);
  assert.equal(res.checks.every((check) => check.ok), true);

  writeFileSync(path.join(root, PLUGIN, 'index.js'), `export const pluginName = '${PLUGIN}';\n// dirty\n`);
  const dirty = runPreflight({ repoRoot: root, plugin: PLUGIN, remoteTimeoutMs: 500, testTimeoutMs: 60000 });
  assert.equal(dirty.ok, false);
  assert.equal(dirty.checks.find((check) => check.name === 'worktree-clean').ok, false);
  const allowed = runPreflight({ repoRoot: root, plugin: PLUGIN, allowDirty: true, remoteTimeoutMs: 500, testTimeoutMs: 60000 });
  assert.equal(allowed.checks.find((check) => check.name === 'worktree-clean').ok, true);
});

test('CLI 帮助与 dry-run 退出码', () => {
  const help = spawnSync(process.execPath, [path.join(HERE, 'release.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /preflight/);

  const bad = spawnSync(process.execPath, [path.join(HERE, 'release.mjs'), 'prepare', '--plugin', PLUGIN], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(`${bad.stdout}${bad.stderr}`, /--version/);
});

test('公开文件脱敏与工作流契约：OIDC Trusted Publishing、无 token、无 GitHub Release', () => {
  const files = [
    path.join(HERE, 'release.mjs'),
    path.join(HERE, 'release.test.mjs'),
    path.join(REPO_ROOT, '.github', 'workflows', 'publish.yml'),
  ];
  for (const file of files) {
    assert.equal(existsSync(file), true, `缺少 ${file}`);
    assert.deepEqual(scanSensitiveText(readFileSync(file, 'utf8')), [], `${path.basename(file)} 命中内部敏感词`);
  }
  for (const file of [path.join(HERE, 'release.mjs'), path.join(HERE, 'release.test.mjs')]) {
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
  }
  const workflow = readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'publish.yml'), 'utf8');
  assert.match(workflow, /id-token:\s*write/);
  assert.match(workflow, /contents:\s*read/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /\*-v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+\*/);
  assert.match(workflow, /npm publish --provenance --access public/);
  assert.match(workflow, /git cat-file -t/);
  assert.equal(/NPM_TOKEN|NODE_AUTH_TOKEN/.test(workflow), false, '不得依赖长效 npm token');
  assert.equal(/gh release|action-gh-release|actions\/create-release/.test(workflow), false, '不得创建 GitHub Release');
  assert.equal(workflow.includes('contents: write'), false);
});
