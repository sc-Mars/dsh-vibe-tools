/**
 * 回归测试：get_subagent_context 对空闲 / 已结束子代理的上下文读取。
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

function makeReadonlyData(events) {
  // 模拟观察得到的 ReadonlySessionData：有 snapshotEvents/getState，没有 requestHeader。
  return {
    snapshotEvents: () => events,
    getState: () => ({ status: 'idle' }),
  }
}

function createHarness(options = {}) {
  const registered = []
  const events = options.events ?? makeEvents()
  const state = {
    residentSession: options.residentSession ?? undefined,
    events,
    // key -> projection view value；未提供的 key 模拟未注册 / 未选中，返回空 values。
    projections: options.projections ?? {},
    meter: options.meter === undefined
      ? { pressureTokens: 214_000, contextWindow: 1_048_576 }
      : options.meter,
    includeMeter: options.includeMeter !== false,
    disposeCount: 0,
    children: options.children ?? [
      { kind: 'child', id: 'c1', name: '子代理甲', activity: options.activity ?? 'inactive' },
    ],
  }

  const ctx = {
    tools: { register: (def) => registered.push(def) },
    subagents: {
      rootOf: () => ({ id: 'manager-root' }),
      listDescendants: async () => state.children,
    },
    sessions: {
      get: (id) => (state.residentSession && state.residentSession.id === id ? state.residentSession : undefined),
    },
    sessionQuery: {
      observeSession: async () => ({
        data: makeReadonlyData(state.events),
        events: state.events,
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
  if (state.includeMeter) {
    ctx.tokenMeter = {
      contextPressure: () => {
        if (state.meter === null) throw new Error('tokenMeter contextPressure unavailable')
        return state.meter
      },
    }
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

function rowLine(output) {
  const line = output.split('\n').find((candidate) => candidate.startsWith('- '))
  assert.ok(line, '输出中应包含子代理行')
  return line
}

test('场景1：运行中→空闲后不重新唤醒直接查询，空闲行仍有使用率与预计压缩线', async () => {
  const events = makeEvents()
  const resident = {
    id: 'c1',
    snapshotEvents: () => events,
    requestHeader: () => ({ config: { maxTokens: 393_216 } }),
  }
  const harness = createHarness({
    residentSession: resident,
    activity: 'running',
    events,
    projections: {
      contextPressure: { pressureTokens: 214_000, projectedTokens: 220_000, contextWindow: 1_048_576 },
    },
  })

  // 第一次查询：常驻运行中会话，tokenMeter 可用。
  const runningOutput = await harness.run()
  const runningRow = rowLine(runningOutput)
  assert.match(runningRow, /运行中/)
  assert.match(runningRow, /使用率/)
  assert.match(runningRow, /预计压缩线/)
  assert.doesNotMatch(runningRow, /上下文数据暂不可用/)
  assert.match(runningOutput, /contextPressure/)
  assert.doesNotMatch(runningOutput, /contextTimeline/)

  // 子代理完成并进入空闲：sessions.get 返回 undefined，走 observeSession，不重新唤醒。
  harness.state.residentSession = undefined
  harness.state.children[0].activity = 'inactive'
  const idleOutput = await harness.run()
  const idleRow = rowLine(idleOutput)
  assert.match(idleRow, /空闲/)
  assert.match(idleRow, /使用率 21(?:\.0)?%/)
  assert.match(idleRow, /预计压缩线 56\.3%/)
  assert.doesNotMatch(idleRow, /上下文数据暂不可用/)
  assert.match(idleOutput, /contextPressure 投影（tokenMeter）/)
  assert.doesNotMatch(idleOutput, /contextTimeline/)
  // observation 的 dispose 必须执行。
  assert.equal(harness.state.disposeCount, 1)
})

test('场景2：contextTimeline 投影存在且被使用时，抬头才列出 contextTimeline', async () => {
  const harness = createHarness({
    projections: {
      contextPressure: { pressureTokens: 214_000, projectedTokens: 220_000, contextWindow: 1_048_576 },
      contextTimeline: {
        current: { total: 100_000 },
        counts: { compactions: 2 },
        contextWindow: 1_048_576,
        maxOutputTokens: 393_216,
      },
    },
  })
  const output = await harness.run()
  assert.match(output, /数据来源：[^\n]*contextTimeline 投影（dsh-context）/)
  assert.match(rowLine(output), /已压缩 2 次/)
  assert.match(rowLine(output), /使用率/)
})

test('场景3：所有上下文源都无数据时显示暂不可用，但仍保留事件里的压缩次数与空闲时长', async () => {
  const events = [
    { type: 'compaction/summary', time: Date.now() - 90_000 },
    {
      type: 'request/header',
      time: Date.now() - 90_000,
      data: { header: { config: { maxTokens: 393_216 } } },
    },
  ]
  const harness = createHarness({
    events,
    projections: {},
    includeMeter: false,
  })
  const output = await harness.run()
  const row = rowLine(output)
  assert.match(row, /空闲；上下文数据暂不可用/)
  assert.match(row, /已压缩 1 次/)
  assert.match(row, /距上次活动：/)
  assert.doesNotMatch(row, /使用率/)
  assert.doesNotMatch(row, /预计压缩线/)
  assert.doesNotMatch(output, /contextTimeline/)
  // 压缩线不展示时，request/header 虽被读取也不计入来源抬头。
  assert.doesNotMatch(output, /request\/header 请求头/)
  // 只有会话事件来源时抬头仍正常列出。
  assert.match(output, /数据来源：[^\n]*会话事件/)
})

test('场景3b：没有任何来源且没有事件时，抬头为无来源形式', () => {
  const output = renderRows([{
    name: '子代理乙',
    activity: 'inactive',
    unavailable: true,
    sources: [],
  }])
  assert.ok(output.startsWith('子代理上下文（只读）：\n'))
  assert.doesNotMatch(output.split('\n')[0], /数据来源/)
})

test('场景4：冷会话从 request/header 事件读取 maxTokens；估算纯函数基本用例', async () => {
  assert.equal(estimateAutoCompactPercent(1_048_576, 393_216), 56.3)
  // 输出预留为 0 时，0.8 比例上限先生效。
  assert.equal(estimateAutoCompactPercent(1_048_576, 0), 80.0)
  assert.equal(estimateAutoCompactPercent(0, 100), undefined)
  assert.equal(estimateAutoCompactPercent(undefined, 100), undefined)

  // ReadonlySessionData 没有 requestHeader 方法，maxTokens 只能来自事件。
  const events = [
    { type: 'compaction/summary', time: Date.now() - 60_000 },
    {
      type: 'request/header',
      time: Date.now() - 60_000,
      data: { header: { config: { maxTokens: 393_216 } } },
    },
  ]
  const harness = createHarness({
    events,
    projections: {
      contextPressure: { pressureTokens: 100_000, contextWindow: 1_048_576 },
    },
  })
  const output = await harness.run()
  assert.match(rowLine(output), /预计压缩线 56\.3%/)
  assert.match(output, /request\/header 请求头/)
})

test('场景5：说明行明示压缩线按默认 0.8/65536 估算', async () => {
  const harness = createHarness({
    projections: {
      contextPressure: { pressureTokens: 100_000, contextWindow: 1_048_576 },
    },
  })
  const output = await harness.run()
  const note = output.split('\n').find((line) => line.startsWith('说明：'))
  assert.ok(note, '应包含说明行')
  assert.match(note, /默认 0\.8\/65536/)
  assert.match(note, /实际部署若改过/)
})

test('场景6：人设与文档防回归（无写死百分比/经验数字/fork 挂载；README 澄清裁剪）', () => {
  const patch = readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8')
  assert.ok(!patch.includes('56.3'), '人设不得再写死 56.3%')
  assert.ok(!patch.includes('约一天'), '人设不得再写“约一天”经验数字')
  assert.ok(patch.includes('get_subagent_context'), '人设仍应引用上下文工具')
  assert.ok(!patch.includes('provider: fork'), '不得挂载 provider: fork 的 subagent-fork')

  const readme = readFileSync(path.join(pluginDir, 'README.md'), 'utf8')
  assert.ok(readme.includes('subagent_fork'), 'README 应说明 subagent_fork 差异')
  assert.ok(readme.includes('未挂载'), 'README 应明确写出未挂载')
  assert.ok(readme.includes('0.1.1'), 'README 当前版本应为 0.1.1')

  const changelog = readFileSync(path.join(pluginDir, 'CHANGELOG.md'), 'utf8')
  assert.match(changelog, /^## 0\.1\.1 — 2026-12-26/m)
})
