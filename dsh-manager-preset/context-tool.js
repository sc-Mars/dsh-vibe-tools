/**
 * Manager-only, read-only view of the context state of the manager's subagents.
 *
 * Built-in estimation: computes context occupancy, compaction counts and the
 * expected auto-compaction line directly from the subagent's session events plus
 * the DSH built-in tokenMeter pressure reading on live sessions. It does NOT read
 * any third-party context projection and never requires installing or enabling
 * another context plugin.
 *
 * The surface token / replacement accounting conventions are independently
 * re-implemented with reference to the formulas in dsh-context (author:
 * bowenliang123, https://github.com/bowenliang123/dsh-context, Apache-2.0).
 * The compaction threshold follows DSH's built-in compaction-basic defaults
 * (0.9 window ratio, 32768 token headroom) and does NOT deduct the routed
 * output reservation. No source code is imported from that package.
 *
 * This module deliberately has no package imports: local link bundles are
 * resolved from their real workspace path, where @deepseek-ai packages are not
 * visible to Node. It registers the same ToolDefinition shape that defineTool
 * produces (plain JSON schema, output schema, render and execute).
 */
export const name = 'manager-context-tool'
export const inject = ['tools', 'subagents', 'sessions', 'tokenMeter', 'sessionQuery']

// Same defaults as @deepseek-ai/dsh-compaction-basic in DSH 0.4:
// threshold = floor(min(window * 0.9, window - 32768)); output reservation is not deducted.
const COMPACT_RATIO = 0.9
const COMPACT_HEADROOM = 32768

const CHARS_PER_TOKEN = 4
const ROLE_OVERHEAD = 4
const BLOCK_OVERHEAD = 4

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function positiveNumber(value) {
  const n = finiteNumber(value)
  return n !== undefined && n > 0 ? n : undefined
}

export function estimateAutoCompactPercent(contextWindow) {
  const windowSize = finiteNumber(contextWindow)
  if (windowSize === undefined || windowSize <= 0) return undefined
  const budget = windowSize - COMPACT_HEADROOM
  if (budget <= 0) return undefined
  const threshold = Math.min(Math.floor(windowSize * COMPACT_RATIO), budget)
  return Math.round((threshold / windowSize) * 1000) / 10
}

function safeJsonLength(value) {
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? text.length : 0
  } catch {
    return 0
  }
}

function estimateTextTokens(text) {
  return Math.ceil((typeof text === 'string' ? text.length : 0) / CHARS_PER_TOKEN) + BLOCK_OVERHEAD
}

// Patch-grid image token estimate (14px patches, 3x downsample, max 1024 tokens).
const IMAGE_PATCH = 14
const IMAGE_CELL = 42
const IMAGE_MIN_PIXELS = 544 * 544
const IMAGE_MAX_TOKENS = 1024

function imageGridCells(padded) {
  return Math.ceil(Math.floor(padded / IMAGE_PATCH) / 3)
}

function imageResizeOnce(width, height) {
  let w = width
  let h = height
  const pixels = w * h
  if (pixels > 0 && pixels < IMAGE_MIN_PIXELS) {
    const scale = Math.sqrt(IMAGE_MIN_PIXELS / pixels)
    w = Math.trunc(w * scale)
    h = Math.trunc(h * scale)
  }
  const pw = Math.ceil(w / IMAGE_PATCH) * IMAGE_PATCH
  const ph = Math.ceil(h / IMAGE_PATCH) * IMAGE_PATCH
  const gh = imageGridCells(ph)
  const gw = imageGridCells(pw)
  if (gh * (gw + 1) + 2 <= IMAGE_MAX_TOKENS) return { bestWidth: pw, bestHeight: ph, numTokens: gh * (gw + 1) + 2 }

  const aspect = height / width
  const idealGridWidth = Math.sqrt((IMAGE_MAX_TOKENS - 2) / aspect + 0.25) - 0.5
  const idealGridHeight = idealGridWidth * aspect
  let bestWidth
  let bestHeight
  if (idealGridWidth < 1) {
    bestWidth = IMAGE_CELL
    bestHeight = Math.floor((IMAGE_MAX_TOKENS - 2)) * IMAGE_CELL
  } else if (idealGridHeight < 1) {
    bestWidth = (Math.floor(IMAGE_MAX_TOKENS - 2) - 1) * IMAGE_CELL
    bestHeight = IMAGE_CELL
  } else {
    const sgw = Math.trunc(idealGridWidth)
    const sgh = Math.trunc(idealGridHeight)
    const scale = Math.min((sgw * IMAGE_CELL) / width, (sgh * IMAGE_CELL) / height)
    bestWidth = Math.trunc((width * scale) / IMAGE_PATCH) * IMAGE_PATCH
    bestHeight = Math.trunc((height * scale) / IMAGE_PATCH) * IMAGE_PATCH
  }
  const rgh = imageGridCells(bestHeight)
  const rgw = imageGridCells(bestWidth)
  return { bestWidth, bestHeight, numTokens: rgh * (rgw + 1) + 2 }
}

function estimateImageTokens(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  try {
    let result = imageResizeOnce(width, height)
    for (let i = 1; i < 10; i += 1) {
      const next = imageResizeOnce(result.bestWidth, result.bestHeight)
      if (next.bestWidth === result.bestWidth && next.bestHeight === result.bestHeight) return result.numTokens
      result = next
    }
    return null
  } catch {
    return null
  }
}

function estimateBlocks(blocks) {
  if (!Array.isArray(blocks)) return 0
  let tokens = 0
  for (const item of blocks) {
    if (item === null || typeof item !== 'object') {
      tokens += BLOCK_OVERHEAD
      continue
    }
    switch (item.type) {
      case 'text':
      case 'reasoning':
        tokens += estimateTextTokens(item.text)
        break
      case 'tool-call':
        tokens +=
          Math.ceil((typeof item.name === 'string' ? item.name : '').length / CHARS_PER_TOKEN) +
          Math.ceil((typeof item.arguments === 'string' ? item.arguments : '').length / CHARS_PER_TOKEN) +
          BLOCK_OVERHEAD
        break
      case 'image': {
        const ref = item.attachment
        const priced =
          ref !== null && typeof ref === 'object'
            ? estimateImageTokens(ref.width, ref.height)
            : null
        tokens += (priced ?? Math.ceil(safeJsonLength(item) / CHARS_PER_TOKEN)) + BLOCK_OVERHEAD
        break
      }
      default:
        tokens += BLOCK_OVERHEAD + Math.ceil(safeJsonLength(item) / CHARS_PER_TOKEN)
    }
  }
  return tokens
}

function estimateMessage(message, emptyIsZero = false) {
  if (emptyIsZero && (message === null || message === undefined || !Array.isArray(message.content) || message.content.length === 0)) return 0
  return estimateBlocks(message?.content) + ROLE_OVERHEAD
}

function estimateSystemContent(blocks) {
  if (!Array.isArray(blocks)) return 0
  let characters = 0
  for (const block of blocks) {
    const text = block !== null && typeof block === 'object' && block.type === 'text' ? block.text : undefined
    const measured = typeof text === 'string' ? text.trim().length : safeJsonLength(block)
    if (measured === 0) continue
    if (characters > 0) characters += 2
    characters += measured
  }
  return characters === 0 ? 0 : Math.ceil(characters / CHARS_PER_TOKEN) + ROLE_OVERHEAD
}

function estimateToolsTotal(tools) {
  return Array.isArray(tools) && tools.length > 0
    ? Math.ceil(safeJsonLength(tools) / CHARS_PER_TOKEN) + BLOCK_OVERHEAD
    : 0
}

function isInjectionSource(source) {
  if (source === null || typeof source !== 'object') return false
  return (typeof source.kind === 'string' && source.kind !== '' && source.kind !== 'user') || typeof source.form === 'string'
}

function categoryOf(type, message) {
  if (type === 'assistant/message') return 'assistant'
  if (type === 'tool/result') return 'tool'
  if (type === 'developer/message') return 'inject'
  const kind = message?.source?.kind
  if (kind === 'skill-invocation' || kind === 'skill-catalog') return 'skill'
  if (isInjectionSource(message?.source)) return 'inject'
  return 'user'
}

function replaceRangeOf(surfaceOp) {
  if (surfaceOp === null || typeof surfaceOp !== 'object') return null
  if (surfaceOp.op !== 'replace') return null
  const start = finiteNumber(surfaceOp.startSeq)
  const end = finiteNumber(surfaceOp.endSeq)
  if (start === undefined || end === undefined) return null
  return { start, end }
}

function skillNameOf(content) {
  if (!Array.isArray(content)) return ''
  for (const item of content) {
    if (item === null || typeof item !== 'object' || item.type !== 'text' || typeof item.text !== 'string' || item.text === '') continue
    const match = item.text.match(/<skill_content\s+name="([^"]+)"/)
    if (match !== null) return match[1]
  }
  return ''
}

/**
 * Fold session events into current context occupancy and compaction metadata.
 * Pure and synchronous; works for both live sessions and cold read-only snapshots.
 */
export function foldSessionEvents(events) {
  let surface = []
  let systems = []
  let toolsTokens = 0
  let contextWindow
  let maxOutputTokens
  let compactions = 0
  let pendingShadowedSeqs
  let lastTime
  const callNames = new Map()

  const applyReplace = (seq, cat, tokens, op) => {
    const shadowed = pendingShadowedSeqs
    pendingShadowedSeqs = undefined
    const node = { seq, cat, tokens }
    if (op !== null) {
      if (Array.isArray(shadowed) && shadowed.length > 0) {
        const claimed = new Set(shadowed)
        systems = systems.filter(n => !claimed.has(n.seq))
        const kept = []
        let insertAt = -1
        for (const n of surface) {
          if (claimed.has(n.seq)) {
            if (insertAt < 0) insertAt = kept.length
          } else {
            kept.push(n)
          }
        }
        if (insertAt < 0) insertAt = kept.length
        kept.splice(insertAt, 0, node)
        surface = kept
        return
      }
      let si = -1
      let ei = -1
      for (let i = 0; i < surface.length; i += 1) {
        if (si < 0 && surface[i].seq === op.start) si = i
        if (surface[i].seq === op.end) {
          ei = i
          break
        }
      }
      if (si >= 0 && ei >= si) {
        surface.splice(si, ei - si + 1, node)
        return
      }
    }
    surface.push(node)
  }

  for (const event of events ?? []) {
    if (event === null || typeof event !== 'object' || typeof event.type !== 'string') continue
    const time = finiteNumber(event.time)
    if (time !== undefined) lastTime = time
    const data = event.data
    const seq = finiteNumber(event.seq) ?? 0

    switch (event.type) {
      case 'request/header': {
        const header = data?.header
        toolsTokens = estimateToolsTotal(header?.tools)
        maxOutputTokens = positiveNumber(header?.config?.maxTokens)
        break
      }
      case 'request/context': {
        const window = positiveNumber(data?.contextWindow)
        if (window !== undefined) contextWindow = window
        break
      }
      case 'system/message': {
        const msg = data?.message
        const tokens = estimateSystemContent(msg?.content)
        const op = replaceRangeOf(event.surfaceOp)
        pendingShadowedSeqs = undefined
        if (op !== null) {
          systems = systems.filter(n => n.seq < op.start || n.seq > op.end)
          surface = surface.filter(n => n.seq < op.start || n.seq > op.end)
        }
        systems.push({ seq, tokens })
        break
      }
      case 'user/message':
      case 'developer/message': {
        const developer = event.type === 'developer/message'
        const msg = developer ? data?.message : data
        if (developer && (msg === null || typeof msg !== 'object' || !Array.isArray(msg.content))) break
        const cat = categoryOf(event.type, msg)
        const tokens = estimateMessage(msg, developer)
        applyReplace(seq, cat, tokens, replaceRangeOf(event.surfaceOp))
        break
      }
      case 'tool/call': {
        if (data && typeof data.callId === 'string' && typeof data.name === 'string') {
          callNames.set(data.callId, data.name)
          while (callNames.size > 8192) {
            const oldest = callNames.keys().next().value
            callNames.delete(oldest)
          }
        }
        break
      }
      case 'tool/result': {
        const msg = data?.message
        const srcId = msg?.source?.callId
        const toolName = typeof srcId === 'string' ? callNames.get(srcId) : undefined
        if (typeof srcId === 'string') callNames.delete(srcId)
        let cat = categoryOf('tool/result', msg)
        if ((toolName === 'skill' || toolName === undefined) && skillNameOf(msg?.content) !== '') cat = 'skill'
        applyReplace(seq, cat, estimateMessage(msg, false), replaceRangeOf(event.surfaceOp))
        break
      }
      case 'assistant/message': {
        const msg = data?.message
        applyReplace(seq, 'assistant', estimateMessage(msg, true), replaceRangeOf(event.surfaceOp))
        break
      }
      case 'compaction/summary':
      case 'compaction/prune': {
        if (event.type === 'compaction/summary') compactions += 1
        if (data && Array.isArray(data.shadowedSeqs)) {
          pendingShadowedSeqs = data.shadowedSeqs.filter(x => typeof x === 'number')
        }
        break
      }
      default:
        break
    }
  }

  let usedTokens = toolsTokens
  for (const n of systems) usedTokens += n.tokens
  for (const n of surface) usedTokens += n.tokens

  return { usedTokens, contextWindow, maxOutputTokens, compactions, lastTime }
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

async function measureChild(ctx, child, signal) {
  let observation
  try {
    let session = ctx.sessions?.get?.(child.id)
    const isLive = session !== undefined
    if (session === undefined) {
      observation = await ctx.sessionQuery.observeSession(child.id, {
        projectionMode: 'all',
        signal,
      })
      session = observation.data
    }

    let events = []
    try {
      if (typeof session?.snapshotEvents === 'function') events = session.snapshotEvents() ?? []
    } catch {
      events = []
    }

    const fold = foldSessionEvents(events)
    let pressure
    if (isLive) {
      try {
        pressure = ctx.tokenMeter?.contextPressure?.(session)
      } catch {
        // Fall back to event-folded estimate below.
      }
    }

    const contextWindow = fold.contextWindow ?? positiveNumber(pressure?.contextWindow)
    const usedTokens =
      finiteNumber(pressure?.projectedTokens) ?? finiteNumber(pressure?.pressureTokens) ?? fold.usedTokens
    const usagePercent = usedTokens !== undefined && contextWindow !== undefined && contextWindow > 0
      ? Math.round((usedTokens / contextWindow) * 1000) / 10
      : undefined
    const compactAtPercent = estimateAutoCompactPercent(contextWindow)
    const idleMs = fold.lastTime === undefined ? undefined : Date.now() - fold.lastTime

    const row = {
      name: child.path ?? child.name ?? child.label ?? child.id,
      activity: child.activity,
      compactions: fold.compactions,
      idleMs,
      unavailable: false,
    }
    if (usagePercent !== undefined) row.usagePercent = usagePercent
    if (usedTokens !== undefined) row.usedTokens = usedTokens
    if (contextWindow !== undefined) row.contextWindow = contextWindow
    if (compactAtPercent !== undefined) row.compactAtPercent = compactAtPercent
    return row
  } catch (error) {
    return {
      name: child.path ?? child.name ?? child.label ?? child.id,
      activity: child.activity,
      unavailable: true,
      error: error instanceof Error ? error.message : String(error),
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
    parts.push('上下文数据暂不可用')
    if (row.error) parts.push(`(${row.error})`)
  } else if (row.usagePercent !== undefined && row.usedTokens !== undefined && row.contextWindow !== undefined) {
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

export function renderRows(rows, scope = 'direct') {
  const label = scope === 'tree' ? '全树' : '直属下级'
  const rangeNote = scope === 'tree'
    ? '范围：只列出你名下的全部后代，不含父级、兄弟或你自己。'
    : '范围：只列出你的直属下级，不含父级、兄弟或你自己。'
  if (rows.length === 0) {
    return [
      `子代理上下文（只读，${label}）：`,
      scope === 'tree' ? '暂无后代子代理。' : '暂无直属下级。',
      rangeNote,
    ].join('\n')
  }
  const lines = [
    `子代理上下文（只读，${label}）：`,
    ...rows.map(formatRow),
    rangeNote,
    '说明：使用率与预计压缩线由经理模式内置计算（实时会话优先取 tokenMeter 压力，其余按会话事件估算；压缩线按 DSH 0.4 默认的 0.9 比例与 32768 token 预留计算，不扣输出预留），随模型窗口和压缩配置变化，以实际触发为准。',
  ]
  return lines.join('\n')
}

export function apply(ctx) {
  ctx.tools.register({
    name: 'get_subagent_context',
    host: 'independent',
    description: '只读查看你名下子代理的上下文使用率、累计上下文压缩次数、空闲时长和预计自动压缩线。默认只列你的直属下级（scope=direct）；传 scope=tree 可查看你名下的全部后代，便于根 Agent 排查整条分支。两种范围都不包含你的父级、兄弟或你自己，也不会越过你看到整棵树。数据由经理模式内置计算，不依赖其他上下文插件；不调用模型，也不修改会话。用于决定复用旧子代理还是换新。',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['direct', 'tree'],
          default: 'direct',
          description: 'direct（默认）：只返回你的直属下级（parentId 等于调用者）；tree：返回你名下的全部后代（任意深度），均不含父级、兄弟或调用者自己。',
        },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const caller = exec.agent
      if (caller === undefined) {
        throw new Error('get_subagent_context 需要一个正在运行的经理 Agent')
      }
      const scope = args?.scope ?? 'direct'
      if (scope !== 'direct' && scope !== 'tree') {
        throw new Error(`get_subagent_context: 不支持的 scope ${JSON.stringify(scope)}（可选 direct 或 tree）`)
      }
      // Start from the caller itself, never from the tree root: direct children are
      // the entries whose parent is the caller, and tree scope is every descendant
      // of the caller. listDescendants(caller.id) excludes the caller, its parent,
      // its siblings and everything above or beside it.
      const descendants = await ctx.subagents.listDescendants(caller.id, exec.signal)
      const children = descendants.filter((entry) =>
        entry?.kind === 'child' && (scope === 'tree' || entry.parentId === caller.id),
      )
      const rows = []
      for (const child of children) {
        rows.push(await measureChild(ctx, child, exec.signal))
      }
      return renderRows(rows, scope)
    },
  })
}
