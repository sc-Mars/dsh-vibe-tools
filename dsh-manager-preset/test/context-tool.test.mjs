/**
 * 回归测试：get_subagent_context 依赖上下文洞察插件（dsh-context）的 contextTimeline。
 *
 * 零第三方依赖，使用 node:test + node:assert/strict。
 * 运行：node --test dsh-manager-preset/test/context-tool.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, estimateAutoCompactPercent, renderRows } from '../context-tool.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(here, '..')
const NOW = Date.now()

function makeEvents() {
  return [
    { type: 'compaction/summary', time: NOW - 120_000 },
    {
      type: 'request/header',
      time: NOW - 120_000,
      data: { header: { config: { maxTokens: 393_216 } } },
    },
  ]
}

function makeTimeline(overrides = {}) {
  return {
    ok: true,
    model: 'deepseek-flash',
    contextWindow: 1_048_576,
    maxOutputTokens: 393_216,
    current: { total: 214_000 },
    counts: { compactions: 0 },
    ...overrides,
  }
}

function createHarness(options = {}) {
  const registered = []
  const events = options.events ?? makeEvents()
  const state = {
    projections: options.projections === undefined ? { contextTimeline: makeTimeline() } : options.projections,
    disposeCount: 0,
  }

  const ctx = {
    tools: { register: (def) => registered.push(def) },
    subagents: {
      rootOf: () => ({ id: 'manager-root' }),
      listDescendants: async () => options.children ?? [
        { kind: 'child', id: 'c1', name: '子代理甲', activity: 'inactive' },
      ],
    },
    sessions: {
      get: () => undefined,
    },
    sessionQuery: {
      observeSession: async () => ({
        data: {
          id: 'c1',
          snapshotEvents: () => events,
        },
        dispose() {
          state.disposeCount += 1
        },
      }),
    },
    sessionProjections: {
      getProjections: (_subject, keys) => {
        const values = {}
        for (const key of keys) {
          if (Object.hasOwn(state.projections, key)) values[key] = state.projections[key]
        }
        return { values }
      },
    },
  }

  apply(ctx)
  const tool = registered[0]
  assert.equal(tool.name, 'get_subagent_context')

  async function run() {
    return tool.execute({}, {
      agent: { id: 'manager' },
      signal: new AbortController().signal,
    })
  }

  return { ctx, tool, run, state }
}

test('压缩线公式与上下文洞察一致：1MiB 窗口 + 393216 输出预留 → 56.3%', () => {
  assert.equal(estimateAutoCompactPercent(1_048_576, 393_216), 56.3)
})

test('有 contextTimeline 时：空闲子代理可读，使用率/压缩线与上下文洞察面板同源', async () => {
  const { run } = createHarness()
  const output = await run()

  assert.match(output, /子代理上下文（只读，来自上下文洞察的 contextTimeline）：/)
  assert.match(output, /子代理甲：空闲/)
  assert.match(output, /使用率 20\.4%（214k\/1\.05M）/)
  assert.match(output, /已压缩 0 次/)
  assert.match(output, /距上次活动：2分钟前/)
  assert.match(output, /预计压缩线 56\.3%/)
  assert.doesNotMatch(output, /请安装并启用「上下文洞察」/)
})

test('缺 contextTimeline 时：提示安装上下文洞察插件，不拼凑降级数值', async () => {
  const { run } = createHarness({ projections: {} })
  const output = await run()

  assert.match(output, /子代理上下文（只读）：/)
  assert.match(output, /未检测到上下文洞察插件（dsh-context）的 contextTimeline 投影/)
  assert.match(output, /请安装并启用「上下文洞察」插件后重试/)
  assert.match(output, /已压缩 1 次/)
  assert.match(output, /距上次活动/)
  assert.doesNotMatch(output, /使用率 \d/)
  assert.doesNotMatch(output, /预计压缩线 \d/)
  assert.doesNotMatch(output, /69\.3%/)
  assert.match(output, /有 1 个子代理缺少上下文洞察/)
})

test('无子代理时返回提示，renderRows 仍可独立调用', () => {
  assert.equal(renderRows([]), '暂无子代理。')
})

test('人设保留本机实测经验数字（56.3% 压缩线与缓存经验）', () => {
  const patch = readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /预计压缩线当前模型约 56\.3%/)
  assert.match(patch, /实际经验中约一天后首轮未命中/)
  assert.match(patch, /长期不用通常几小时到几天清空/)
  assert.doesNotMatch(patch, /没有固定数字/)
})

test('README 说明上下文工具依赖上下文洞察插件并在缺失时提示安装', () => {
  const readme = readFileSync(path.join(pluginDir, 'README.md'), 'utf8')
  assert.match(readme, /dsh-context/)
  assert.match(readme, /contextTimeline/)
  assert.match(readme, /提示安装/)
  assert.doesNotMatch(readme, /可选增强/)
})