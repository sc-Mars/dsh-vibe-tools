/**
 * Manager-only, read-only view of the context state of the manager's subagents.
 *
 * Occupancy and compaction counts reuse the `contextTimeline` projection
 * registered by the dsh-context plugin (上下文洞察), so the numbers match its
 * Context / Fleet panels without re-tokenizing the conversation here.
 *
 * Default capability depends on that plugin: without the `contextTimeline`
 * projection the tool tells the caller to install/enable 上下文洞察（dsh-context）
 * instead of fabricating estimates from other sources.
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
// different ratios, policies, or output reservations.
const COMPACT_RATIO = 0.8
const COMPACT_HEADROOM = 65536

export const CONTEXT_PLUGIN_HINT = '未检测到上下文洞察插件（dsh-context）的 contextTimeline 投影，请安装并启用「上下文洞察」插件后重试'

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

function readTimeline(ctx, session) {
  try {
    const snapshot = ctx.sessionProjections.getProjections(session, ['contextTimeline'])
    return snapshot?.values?.contextTimeline
  } catch {
    return undefined
  }
}

async function readChildContext(ctx, child, signal) {
  let session = ctx.sessions.get(child.id)
  let observation
  try {
    if (session === undefined) {
      observation = await ctx.sessionQuery.observeSession(child.id, {
        projectionMode: 'all',
        signal,
      })
      session = observation.data
    }

    const events = session.snapshotEvents()
    const timeline = readTimeline(ctx, session)
    const eventCompactions = countCompactions(events)
    const lastTime = lastEventTime(events)
    const idleMs = lastTime === undefined ? undefined : Date.now() - lastTime

    // 默认能力依赖上下文洞察（dsh-context）的 contextTimeline 投影。
    // 缺少该投影时不使用其它投影拼凑数值，而是明确提示安装/启用插件。
    if (timeline === undefined) {
      return {
        row: {
          name: child.path ?? child.name ?? child.label ?? child.id,
          activity: child.activity,
          compactions: eventCompactions,
          idleMs,
          unavailable: true,
          needsContextPlugin: true,
        },
      }
    }

    let pressure
    if (ctx.sessions.get(child.id) !== undefined) {
      try {
        pressure = ctx.tokenMeter?.contextPressure?.(session)
      } catch {
        // Fall back to contextTimeline below.
      }
    }

    const usedTokens = finiteNumber(pressure?.projectedTokens)
      ?? finiteNumber(pressure?.pressureTokens)
      ?? finiteNumber(timeline?.current?.total)
    // 窗口与输出预留优先取 contextTimeline，与上下文洞察面板的预计压缩线同源同口径。
    const contextWindow = finiteNumber(timeline?.contextWindow)
      ?? finiteNumber(pressure?.contextWindow)
    const usagePercent = usedTokens !== undefined && contextWindow !== undefined && contextWindow > 0
      ? Math.round((usedTokens / contextWindow) * 1000) / 10
      : undefined

    const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
    const maxOutputTokens = finiteNumber(timeline?.maxOutputTokens)
      ?? finiteNumber(header?.config?.maxTokens)
    const compactAtPercent = estimateAutoCompactPercent(contextWindow, maxOutputTokens)

    const compactions = finiteNumber(timeline?.counts?.compactions) ?? eventCompactions

    return {
      row: {
        name: child.path ?? child.name ?? child.label ?? child.id,
        activity: child.activity,
        usagePercent,
        usedTokens,
        contextWindow,
        compactions,
        idleMs,
        compactAtPercent,
        unavailable: false,
        needsContextPlugin: false,
      },
    }
  } catch (error) {
    return {
      row: {
        name: child.path ?? child.name ?? child.label ?? child.id,
        activity: child.activity,
        unavailable: true,
        needsContextPlugin: false,
        error: error instanceof Error ? error.message : String(error),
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
  if (row.needsContextPlugin) {
    parts.push(CONTEXT_PLUGIN_HINT)
    if (row.compactions !== undefined) parts.push(`已压缩 ${row.compactions} 次`)
    if (row.idleMs !== undefined) parts.push(`距上次活动：${formatIdle(row.idleMs)}`)
    return parts.join('；')
  }
  if (row.unavailable) {
    parts.push('上下文数据暂不可用')
    if (row.error) parts.push(`(${row.error})`)
    return parts.join('；')
  }
  if (row.usagePercent !== undefined && row.usedTokens !== undefined && row.contextWindow !== undefined) {
    parts.push(`使用率 ${row.usagePercent}%（${formatTokens(row.usedTokens)}/${formatTokens(row.contextWindow)}）`)
  } else if (row.usagePercent !== undefined) {
    parts.push(`使用率 ${row.usagePercent}%`)
  } else {
    parts.push('使用率未知')
  }
  if (row.compactions !== undefined) parts.push(`已压缩 ${row.compactions} 次`)
  if (row.idleMs !== undefined) parts.push(`距上次活动：${formatIdle(row.idleMs)}`)
  if (row.compactAtPercent !== undefined) parts.push(`预计压缩线 ${row.compactAtPercent}%`)
  return parts.join('；')
}

export function renderRows(rows) {
  if (rows.length === 0) return '暂无子代理。'
  const missing = rows.filter((row) => row.needsContextPlugin).length
  const hasTimeline = rows.some((row) => !row.needsContextPlugin && !row.unavailable)
  const lines = [
    hasTimeline
      ? '子代理上下文（只读，来自上下文洞察的 contextTimeline）：'
      : '子代理上下文（只读）：',
    ...rows.map(formatRow),
    '说明：使用率与预计压缩线来自上下文洞察（dsh-context）的 contextTimeline 估算；压缩线取决于当前模型、输出预留和压缩配置，以工具/面板为准。',
  ]
  if (missing > 0) {
    lines.push(`提示：有 ${missing} 个子代理缺少上下文洞察（dsh-context）的 contextTimeline 投影；请安装并启用「上下文洞察」插件后重试。`)
  }
  return lines.join('\n')
}

export function apply(ctx) {
  ctx.tools.register({
    name: 'get_subagent_context',
    host: 'independent',
    description: '只读查看你名下子代理的上下文使用率、累计上下文压缩次数、空闲时长和预计自动压缩线。数据来自上下文洞察插件（dsh-context）的 contextTimeline 投影；未安装或未启用该插件时会提示安装。用于决定复用旧子代理还是换新；不调用模型，也不修改会话。',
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