/**
 * Manager-only, read-only view of the context state of the manager's subagents.
 *
 * Data sources (all read-only; the tool never calls a model or mutates a
 * session):
 * - `contextPressure` projection registered by dsh-token-meter. It is readable
 *   for both resident Sessions and observed ReadonlySessionData, so idle /
 *   finished subagents keep their last pressure values. For resident sessions
 *   the `tokenMeter.contextPressure(session)` API is tried first.
 * - `contextTimeline` projection registered by the optional dsh-context
 *   plugin; when absent (clean install) the tool still works from the sources
 *   above plus session events.
 * - Session events: `compaction/summary` counts, last activity time, and the
 *   last `request/header` maxTokens for cold sessions (ReadonlySessionData has
 *   no requestHeader() method).
 *
 * This module deliberately has no package imports: local link bundles are
 * resolved from their real workspace path, where @deepseek-ai packages are not
 * visible to Node. It registers the same ToolDefinition shape that defineTool
 * produces (plain JSON schema, output schema, render and execute).
 */
export const name = 'manager-context-tool'
export const inject = ['tools', 'subagents', 'sessions', 'sessionProjections', 'tokenMeter', 'sessionQuery']

// Same defaults as @deepseek-ai/dsh-compaction-basic and the expected-trigger
// display in dsh-context. They are estimates: a deployment can configure
// different ratios, policies, or output reservations, and this tool cannot
// read the compaction config isolated in the preset group.
const COMPACT_RATIO = 0.8
const COMPACT_HEADROOM = 65536

const SOURCE_ORDER = ['contextPressure', 'contextTimeline', 'requestHeader', 'sessionEvents']
const SOURCE_LABELS = {
  contextPressure: 'contextPressure 投影（tokenMeter）',
  contextTimeline: 'contextTimeline 投影（dsh-context）',
  requestHeader: 'request/header 请求头',
  sessionEvents: '会话事件',
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function estimateAutoCompactPercent(contextWindow, maxOutputTokens) {
  const windowSize = finiteNumber(contextWindow)
  if (windowSize === undefined || windowSize <= 0) return undefined
  const outputReserve = Math.min(Math.max(0, finiteNumber(maxOutputTokens) ?? 0), windowSize)
  const budget = windowSize - outputReserve - COMPACT_HEADROOM
  if (budget <= 0) return undefined
  const threshold = Math.min(Math.floor(windowSize * COMPACT_RATIO), budget)
  return Math.round((threshold / windowSize) * 1000) / 10
}

function formatTokens(value) {
  if (value === undefined) return '?'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/0$/, '').replace(/\.$/, '')}k`
  return String(Math.round(value))
}

function formatIdle(elapsedMs) {
  if (elapsedMs === undefined) return '未知'
  const safeMs = Math.max(0, elapsedMs)
  const minutes = Math.floor(safeMs / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}分钟前`
  const hours = safeMs / 3_600_000
  if (hours < 48) return `${hours.toFixed(1)}小时前`
  return `${(hours / 24).toFixed(1)}天前`
}

function countCompactions(events) {
  let count = 0
  for (const event of events ?? []) {
    if (event?.type === 'compaction/summary') count += 1
  }
  return count
}

function lastEventTime(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const time = finiteNumber(events[index]?.time)
    if (time !== undefined) return time
  }
  return undefined
}

function lastHeaderMaxTokens(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'request/header') continue
    const maxTokens = finiteNumber(event?.data?.header?.config?.maxTokens)
    if (maxTokens !== undefined) return maxTokens
  }
  return undefined
}

function readProjection(ctx, session, key) {
  try {
    const snapshot = ctx.sessionProjections.getProjections(session, [key])
    return snapshot?.values?.[key]
  } catch {
    return undefined
  }
}

async function readChildContext(ctx, child, signal) {
  const sources = new Set()
  const childName = child.path ?? child.name ?? child.label ?? child.id
  let session = ctx.sessions.get(child.id)
  const resident = session !== undefined
  let observation
  try {
    if (!resident) {
      observation = await ctx.sessionQuery.observeSession(child.id, {
        projectionMode: 'all',
        signal,
      })
      session = observation.data
    }

    // observation.events is available on observed sessions; resident Sessions
    // expose snapshotEvents(). Either call can throw, which falls into catch.
    const events = observation?.events ?? session.snapshotEvents()

    const timeline = readProjection(ctx, session, 'contextTimeline')
    const pressure = readProjection(ctx, session, 'contextPressure')

    let meterPressure
    if (resident) {
      try {
        meterPressure = ctx.tokenMeter?.contextPressure?.(session)
      } catch {
        // Fall back to the contextPressure projection below.
        meterPressure = undefined
      }
    }

    // Used-token priority: resident tokenMeter pressureTokens, then the
    // projection's projectedTokens / pressureTokens, then timeline totals.
    const meterTokens = finiteNumber(meterPressure?.pressureTokens)
    const projectedTokens = finiteNumber(pressure?.projectedTokens)
    const pressureTokens = finiteNumber(pressure?.pressureTokens)
    const timelineTotal = finiteNumber(timeline?.current?.total)
    let usedTokens
    if (meterTokens !== undefined) usedTokens = meterTokens
    else if (projectedTokens !== undefined) usedTokens = projectedTokens
    else if (pressureTokens !== undefined) usedTokens = pressureTokens
    else if (timelineTotal !== undefined) usedTokens = timelineTotal

    const meterWindow = finiteNumber(meterPressure?.contextWindow)
    const projectionWindow = finiteNumber(pressure?.contextWindow)
    const timelineWindow = finiteNumber(timeline?.contextWindow)
    const contextWindow = meterWindow ?? projectionWindow ?? timelineWindow

    if (meterTokens !== undefined || meterWindow !== undefined
      || projectedTokens !== undefined || pressureTokens !== undefined || projectionWindow !== undefined) {
      sources.add('contextPressure')
    }
    const timelineMaxOutput = finiteNumber(timeline?.maxOutputTokens)
    const timelineCompactions = finiteNumber(timeline?.counts?.compactions)
    if (timelineTotal !== undefined || timelineWindow !== undefined
      || timelineMaxOutput !== undefined || timelineCompactions !== undefined) {
      sources.add('contextTimeline')
    }

    // maxOutputTokens: timeline first, then the resident requestHeader() API,
    // then the last request/header event (cold ReadonlySessionData has no
    // requestHeader() method). The requestHeader source is only recorded when
    // the compact line it feeds is actually rendered below.
    const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
    const headerMaxTokens = finiteNumber(header?.config?.maxTokens)
    const eventHeaderMaxTokens = lastHeaderMaxTokens(events)
    const maxOutputTokens = timelineMaxOutput ?? headerMaxTokens ?? eventHeaderMaxTokens

    const usagePercent = usedTokens !== undefined && contextWindow !== undefined && contextWindow > 0
      ? Math.round((usedTokens / contextWindow) * 1000) / 10
      : undefined

    const compactAtPercent = estimateAutoCompactPercent(contextWindow, maxOutputTokens)

    let compactions
    if (timelineCompactions !== undefined) {
      compactions = timelineCompactions
    } else {
      compactions = countCompactions(events)
      sources.add('sessionEvents')
    }
    const lastTime = lastEventTime(events)
    const idleMs = lastTime === undefined ? undefined : Date.now() - lastTime
    if (lastTime !== undefined) sources.add('sessionEvents')

    // Unavailable only when every context data source is absent. Event stats
    // (compactions / idle time) may still be available and are rendered.
    const unavailable = timeline === undefined && meterPressure === undefined && pressure === undefined
    if (!unavailable && compactAtPercent !== undefined
      && timelineMaxOutput === undefined
      && (headerMaxTokens !== undefined || eventHeaderMaxTokens !== undefined)) {
      sources.add('requestHeader')
    }

    return {
      row: {
        name: childName,
        activity: child.activity,
        usagePercent,
        usedTokens,
        contextWindow,
        compactions,
        idleMs,
        compactAtPercent,
        unavailable,
        sources: [...sources],
      },
    }
  } catch (error) {
    return {
      row: {
        name: childName,
        activity: child.activity,
        unavailable: true,
        error: error instanceof Error ? error.message : String(error),
        sources: [],
      },
    }
  } finally {
    try {
      observation?.dispose?.()
    } catch {
      // Read-only observation disposal must not hide a successful measurement.
    }
  }
}

export function formatRow(row) {
  const status = row.activity === 'running' ? '运行中' : row.activity === 'inactive' ? '空闲' : String(row.activity ?? '未知')
  const parts = [`- ${row.name}：${status}`]
  if (row.unavailable) {
    parts.push(row.error ? `上下文数据暂不可用（${row.error}）` : '上下文数据暂不可用')
  } else if (row.usagePercent !== undefined && row.usedTokens !== undefined && row.contextWindow !== undefined) {
    parts.push(`使用率 ${row.usagePercent}%（${formatTokens(row.usedTokens)}/${formatTokens(row.contextWindow)}）`)
  } else if (row.usagePercent !== undefined) {
    parts.push(`使用率 ${row.usagePercent}%`)
  } else {
    parts.push('使用率未知')
  }
  if (row.compactions !== undefined) parts.push(`已压缩 ${row.compactions} 次`)
  if (row.idleMs !== undefined) parts.push(`距上次活动：${formatIdle(row.idleMs)}`)
  if (!row.unavailable && row.compactAtPercent !== undefined) parts.push(`预计压缩线 ${row.compactAtPercent}%`)
  return parts.join('；')
}

export function renderRows(rows) {
  if (rows.length === 0) return '暂无子代理。'
  const usedSources = new Set()
  for (const row of rows) {
    for (const source of row.sources ?? []) usedSources.add(source)
  }
  const sources = SOURCE_ORDER.filter((source) => usedSources.has(source))
  const header = sources.length === 0
    ? '子代理上下文（只读）：'
    : `子代理上下文（只读；数据来源：${sources.map((source) => SOURCE_LABELS[source]).join('、')}）：`
  return [
    header,
    ...rows.map(formatRow),
    '说明：使用率与压缩线是估算；压缩线按默认 0.8/65536（比例 0.8、预留 65536 token）估算，实际部署若改过压缩比例/预留/策略，以实际为准。',
  ].join('\n')
}

export function apply(ctx) {
  ctx.tools.register({
    name: 'get_subagent_context',
    host: 'independent',
    description: '只读查看你名下子代理的上下文使用率、累计上下文压缩次数、空闲时长和预计自动压缩线。数据来自 contextPressure 压力投影（运行中与空闲/观察会话均可读）、会话事件（压缩次数、最后活动时间、冷会话请求头）与 request/header；安装 dsh-context 时补充 contextTimeline 投影，输出抬头按实际来源标注。用于决定复用旧子代理还是换新；不调用模型，也不修改会话。',
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      const caller = exec.agent
      if (caller === undefined) {
        throw new Error('get_subagent_context 需要一个正在运行的经理 Agent')
      }
      const root = ctx.subagents.rootOf(caller)
      const descendants = await ctx.subagents.listDescendants(root.id, exec.signal)
      const children = descendants.filter((entry) => entry?.kind === 'child')
      const rows = []
      for (const child of children) {
        const measured = await readChildContext(ctx, child, exec.signal)
        rows.push(measured.row)
      }
      return renderRows(rows)
    },
  })
}
