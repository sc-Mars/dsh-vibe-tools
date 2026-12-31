/**
 * 回归测试：get_subagent_context 由经理模式内置计算，不依赖第三方上下文投影。
 *
 * 零第三方依赖，使用 node:test + node:assert/strict。
 * 运行：node --test dsh-manager-preset/test/context-tool.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, estimateAutoCompactPercent, foldSessionEvents, renderRows } from '../context-tool.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(here, '..')
const pkg = JSON.parse(readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
const NOW = Date.now()

function textOf(size) {
  return 'a'.repeat(size)
}

// Build a realistic session event log; optional compaction replaces old nodes with a summary.
function buildEvents(options = {}) {
  const maxTokens = options.maxTokens ?? 393_216
  const events = [
    { type: 'request/context', seq: 0, time: NOW - 200_000, data: { provider: 'p', model: 'm', contextWindow: 1_048_576 } },
    { type: 'request/header', seq: 1, time: NOW - 199_000, data: { header: { tools: [{ name: 'read', description: textOf(40) }], config: { model: 'm', maxTokens } } } },
    { type: 'system/message', seq: 2, time: NOW - 198_000, data: { message: { role: 'system', content: [{ type: 'text', text: textOf(400) }] } } },
    { type: 'user/message', seq: 3, time: NOW - 190_000, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: textOf(4000) }] } },
    { type: 'assistant/message', seq: 4, time: NOW - 180_000, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'tool-call', name: 'read', arguments: '{"path":"a.js"}' }] } } },
    { type: 'tool/call', seq: 5, time: NOW - 179_000, data: { callId: 'c1', name: 'read' } },
    { type: 'tool/result', seq: 6, time: NOW - 178_000, data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: textOf(8000) }] } } },
  ]
  if (options.withCompaction) {
    events.push(
      { type: 'compaction/summary', seq: 7, time: NOW - 150_000, data: { shadowedSeqs: [2, 3, 4, 6], shadowedTokenCount: 9999 } },
      { type: 'user/message', seq: 8, time: NOW - 149_000, surfaceOp: { op: 'replace', startSeq: 2, endSeq: 6 }, data: { role: 'user', source: { kind: 'compaction' }, content: [{ type: 'text', text: textOf(400) }] } },
    )
  }
  if (options.withPrune) {
    events.push(
      { type: 'compaction/prune', seq: 9, time: NOW - 130_000, data: { shadowedSeqs: [6], shadowedTokenCount: 100 } },
      { type: 'tool/result', seq: 10, time: NOW - 129_000, surfaceOp: { op: 'replace', startSeq: 6, endSeq: 6 }, data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: textOf(40) }] } } },
    )
  }
  return events
}

function createHarness(options = {}) {
  const registered = []
  const eventsById = options.eventsById ?? { c1: buildEvents(options.eventOptions ?? {}) }
  const callerId = options.callerId ?? 'manager'
  const state = { disposeCount: 0, observed: 0, usedLiveIds: [], listCalls: [], rootOfCalls: 0 }

  const ctx = {
    tools: { register: (def) => registered.push(def) },
    subagents: {
      rootOf: () => {
        state.rootOfCalls += 1
        if (options.rootOfThrows) throw new Error('不应再通过 rootOf 取整棵树')
        return { id: 'root' }
      },
      listDescendants: async (id) => {
        state.listCalls.push(id)
        if (options.descendantsById !== undefined) return options.descendantsById[id] ?? []
        return options.children ?? [{ kind: 'child', id: 'c1', name: '子代理甲', parentId: callerId, activity: 'inactive' }]
      },
    },
    sessions: {
      get: (id) => options.liveSessions?.[id],
    },
    // 刻意不提供 sessionProjections：若代码仍读取第三方投影会直接抛错，证明彻底解耦。
    sessionQuery: {
      observeSession: async (id) => {
        state.observed += 1
        if (options.failObserve) throw new Error('观察失败')
        const events = eventsById[id] ?? []
        return {
          data: {
            id,
            snapshotEvents: () => events,
          },
          dispose() {
            state.disposeCount += 1
          },
        }
      },
    },
  }

  if (options.withTokenMeter !== false) {
    ctx.tokenMeter = {
      contextPressure: (session) => {
        state.usedLiveIds.push(session.id)
        if (options.throwTokenMeter) throw new Error('tokenMeter unavailable')
        return options.pressure ?? { pressureTokens: 400_000, contextWindow: 1_048_576 }
      },
    }
  }

  apply(ctx)
  const tool = registered[0]
  assert.equal(tool.name, 'get_subagent_context')

  async function run(args = {}) {
    return tool.execute(args, { agent: { id: callerId }, signal: new AbortController().signal })
  }

  return { ctx, tool, run, state }
}

test('压缩线公式对齐 DSH 0.4：0.9/32768，不扣输出预留；预算不足不输出', () => {
  assert.equal(estimateAutoCompactPercent(1_048_576), 90)
  assert.equal(estimateAutoCompactPercent(1_048_576, 393_216), 90, '旧调用多传的输出预留参数应被忽略')
  assert.equal(estimateAutoCompactPercent(1_048_576, 256_000), 90)
  assert.equal(estimateAutoCompactPercent(100_000), 67.2)
  assert.equal(estimateAutoCompactPercent(100_000, 90_000), 67.2)
  assert.equal(estimateAutoCompactPercent(32_768), undefined)
  assert.equal(estimateAutoCompactPercent(undefined), undefined)
  assert.equal(estimateAutoCompactPercent(0), undefined)
})

test('插件声明：inject 不包含第三方投影服务', () => {
  // 源码与注入表均不应再引用第三方投影键名。
  const source = readFileSync(path.join(pluginDir, 'context-tool.js'), 'utf8')
  assert.doesNotMatch(source, /contextTimeline/)
  assert.doesNotMatch(source, /sessionProjections/)
})

test('冷会话内置折叠：无第三方投影时也能算出使用率、压缩次数与 90% 压缩线', async () => {
  const { run, state } = createHarness()
  const output = await run()

  assert.equal(state.observed, 1)
  assert.equal(state.disposeCount, 1, '只读观察句柄必须释放')
  assert.match(output, /子代理上下文（只读，直属下级）：/)
  assert.match(output, /子代理甲：空闲/)
  assert.match(output, /使用率 [\d.]+%（/)
  assert.match(output, /已压缩 0 次/)
  assert.match(output, /距上次活动：/)
  assert.match(output, /预计压缩线 90%/)
  assert.doesNotMatch(output, /上下文洞察|请安装/)
  assert.doesNotMatch(output, /请安装并启用/)
})

test('冷会话压缩替换：被压缩消息不再计入当前占用，压缩次数只计 summary', () => {
  const before = foldSessionEvents(buildEvents({}))
  const after = foldSessionEvents(buildEvents({ withCompaction: true }))
  const afterPruneOnly = foldSessionEvents(buildEvents({ withPrune: true }))

  assert.ok(after.usedTokens < before.usedTokens, `压缩后占用应下降：${after.usedTokens} < ${before.usedTokens}`)
  assert.equal(after.compactions, 1)
  assert.equal(afterPruneOnly.compactions, 0, 'compaction/prune 不应计入压缩次数')
  assert.equal(after.contextWindow, 1_048_576)
  assert.equal(after.maxOutputTokens, 393_216)
})

test('冷会话裁剪替换：工具结果裁剪后占用下降，系统提示替换不重复累计', () => {
  const base = foldSessionEvents(buildEvents({}))
  const pruned = foldSessionEvents(buildEvents({ withPrune: true }))
  assert.ok(pruned.usedTokens < base.usedTokens)

  const sysEvents = [
    { type: 'system/message', seq: 1, time: NOW, surfaceOp: { op: 'append' }, data: { message: { content: [{ type: 'text', text: textOf(400) }] } } },
    { type: 'system/message', seq: 2, time: NOW, surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 }, data: { message: { content: [{ type: 'text', text: textOf(40) }] } } },
  ]
  const folded = foldSessionEvents(sysEvents)
  assert.equal(folded.usedTokens, Math.ceil(40 / 4) + 4)
})

test('路由输出预留为 256000 时仍显示 90% 压缩线，不被扣除', async () => {
  const { run } = createHarness({ eventOptions: { maxTokens: 256_000 } })
  const output = await run()
  assert.match(output, /预计压缩线 90%/)
})

test('实时会话：优先使用 tokenMeter 压力值；tokenMeter 抛错时退回事件折叠估算', async () => {
  const liveSession = { id: 'c1', snapshotEvents: () => buildEvents({ withCompaction: true }) }
  const { run, state } = createHarness({ liveSessions: { c1: liveSession } })
  const output = await run()
  assert.deepEqual(state.usedLiveIds, ['c1'])
  assert.equal(state.observed, 0, '在线会话不应走冷会话观察')
  assert.match(output, /使用率 38\.1%（400k\/1\.05M）/)
  assert.match(output, /预计压缩线 90%/)

  const fallback = createHarness({ liveSessions: { c1: liveSession }, throwTokenMeter: true })
  const out2 = await fallback.run()
  assert.match(out2, /使用率 [\d.]+%（/)
  assert.match(out2, /预计压缩线 90%/)
})

test('全新子代理尚无请求上下文时仍显示状态与压缩次数，不提示安装插件', async () => {
  const { run } = createHarness({ eventsById: { c1: [] } })
  const output = await run()
  assert.match(output, /子代理甲：空闲；使用率未知；已压缩 0 次/)
  assert.doesNotMatch(output, /请安装|上下文洞察/)
})

test('观察失败：行级兜底报错且不抛出整个工具', async () => {
  const { run } = createHarness({ failObserve: true })
  const output = await run()
  assert.match(output, /上下文数据暂不可用/)
  assert.match(output, /观察失败/)
})

test('无子代理时返回提示，renderRows 仍可独立调用，并标明范围', () => {
  const direct = renderRows([])
  assert.match(direct, /子代理上下文（只读，直属下级）：/)
  assert.match(direct, /暂无直属下级/)
  assert.match(direct, /不含父级、兄弟或你自己/)
  const tree = renderRows([], 'tree')
  assert.match(tree, /子代理上下文（只读，全树）：/)
  assert.match(tree, /暂无后代子代理/)
})

// 多层树：root → caller(经理甲) → { 直属甲 → 孙代理, 直属乙 }，另有兄弟代理挂在 root 下。
const MULTI_LEVEL = [
  { kind: 'child', id: 'caller', name: '经理甲', parentId: 'root', depth: 1, path: '经理甲', activity: 'inactive' },
  { kind: 'child', id: 'a', name: '直属甲', parentId: 'caller', depth: 2, path: '经理甲/直属甲', activity: 'inactive' },
  { kind: 'child', id: 'a1', name: '孙代理', parentId: 'a', depth: 3, path: '经理甲/直属甲/孙代理', activity: 'inactive' },
  { kind: 'child', id: 'b', name: '直属乙', parentId: 'caller', depth: 2, path: '经理甲/直属乙', activity: 'inactive' },
  { kind: 'child', id: 'sib', name: '兄弟代理', parentId: 'root', depth: 1, path: '兄弟代理', activity: 'inactive' },
]

function multiLevelHarness(options = {}) {
  const descendantsById = {
    root: MULTI_LEVEL,
    caller: MULTI_LEVEL.filter((entry) => entry.id !== 'caller' && entry.id !== 'sib'),
    a: MULTI_LEVEL.filter((entry) => entry.id === 'a1'),
  }
  return createHarness({
    ...options,
    descendantsById,
    eventsById: {
      a: buildEvents(),
      a1: buildEvents(),
      b: buildEvents(),
      caller: buildEvents(),
      sib: buildEvents(),
    },
  })
}

test('scope 参数 schema：可选 direct（默认）与 tree', () => {
  const { tool } = createHarness()
  const scope = tool.parameters.properties.scope
  assert.deepEqual(scope.enum, ['direct', 'tree'])
  assert.equal(scope.default, 'direct')
  assert.match(scope.description, /直属下级/)
  assert.match(scope.description, /全部后代/)
  assert.match(tool.description, /不包含你的父级、兄弟或你自己/)
})

test('默认只返回直属下级：非根调用者不会越过自己看到父级、兄弟或孙级', async () => {
  const { run, state } = multiLevelHarness({ callerId: 'caller', rootOfThrows: true })
  const output = await run()

  assert.match(output, /子代理上下文（只读，直属下级）：/)
  assert.match(output, /直属甲：/)
  assert.match(output, /直属乙：/)
  assert.doesNotMatch(output, /孙代理/)
  assert.doesNotMatch(output, /兄弟代理/)
  assert.doesNotMatch(output, /经理甲：/)
  assert.deepEqual(state.listCalls, ['caller'], '必须从调用者本身开始枚举，而不是 rootOf')
  assert.equal(state.rootOfCalls, 0)
  assert.equal(state.observed, 2, '只测量两个直属下级，不观察孙级或兄弟')
  assert.equal(state.disposeCount, 2)
})

test('scope=tree 返回调用者名下全部后代，仍不包含父级、兄弟或调用者自己', async () => {
  const { run, state } = multiLevelHarness({ callerId: 'caller' })
  const output = await run({ scope: 'tree' })

  assert.match(output, /子代理上下文（只读，全树）：/)
  assert.match(output, /直属甲：/)
  assert.match(output, /直属乙：/)
  assert.match(output, /孙代理：/)
  assert.doesNotMatch(output, /兄弟代理/)
  assert.doesNotMatch(output, /经理甲：/)
  assert.deepEqual(state.listCalls, ['caller'])
  assert.equal(state.observed, 3)
  assert.equal(state.disposeCount, 3)
})

test('顶层根调用者：默认只列直属，scope=tree 才列整棵树', async () => {
  const { run, state } = multiLevelHarness({ callerId: 'root' })

  const direct = await run()
  assert.match(direct, /子代理上下文（只读，直属下级）：/)
  assert.match(direct, /经理甲：/)
  assert.match(direct, /兄弟代理：/)
  assert.doesNotMatch(direct, /直属甲/)
  assert.doesNotMatch(direct, /孙代理/)
  assert.deepEqual(state.listCalls, ['root'])

  const tree = await run({ scope: 'tree' })
  assert.match(tree, /子代理上下文（只读，全树）：/)
  for (const name of ['经理甲', '直属甲', '孙代理', '直属乙', '兄弟代理']) {
    assert.match(tree, new RegExp(`${name}：`))
  }
})

test('非法 scope 明确报错，不静默退回整棵树', async () => {
  const { run } = multiLevelHarness({ callerId: 'caller' })
  await assert.rejects(run({ scope: 'all' }), /不支持的 scope "all"/)
})

test('人设对齐 DSH 0.4 压缩线默认值，并引用内置工具而非上下文洞察', () => {
  const patch = readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /窗口 × 0\.9 与窗口 − 32768 token 取较小值，不扣输出预留/)
  assert.match(patch, /参考值约 90%/)
  assert.match(patch, /get_subagent_context 给出的预计压缩线/)
  assert.match(patch, /实际经验中约一天后首轮未命中/)
  assert.match(patch, /长期不用通常几小时到几天清空/)
  assert.doesNotMatch(patch, /上下文洞察显示的/)
})

test('README 说明内置计算、不依赖第三方上下文插件，标明当前版本，并说明 scope 范围', () => {
  const readme = readFileSync(path.join(pluginDir, 'README.md'), 'utf8')
  assert.match(readme, new RegExp(pkg.version.replace(/\./g, '\\.')))
  assert.match(readme, /内置计算/)
  assert.match(readme, /不依赖上下文洞察/)
  assert.doesNotMatch(readme, /contextTimeline/)
  assert.match(readme, /bowenliang123/)
  assert.match(readme, /Apache License 2\.0|Apache-2\.0/)
  assert.match(readme, /scope/)
  assert.match(readme, /直属下级/)
  assert.match(readme, /scope=tree|`tree`/)
  assert.match(readme, /全树/)
  assert.match(readme, /不含父级、兄弟或自己|不包含父级、兄弟或自己/)
})
