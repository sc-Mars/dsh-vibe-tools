/**
 * Shared Host wrapper for the Manager and Secretary preset rows.
 *
 * Each independently managed component points at its own small wrapper module
 * (manager-preset / secretary-preset), so Plugin Manager can show its own title,
 * description and icon. This shared module registers the linked preset
 * definitions, hides internal presets from the selectable roster, and raises
 * the Host subagent recursion limit from 1 to 2 when the user left the default
 * at 1. Other limits (including >=2 and 0) are never changed.
 *
 * This module deliberately has no package imports: local link bundles resolve
 * from their real workspace path, where @deepseek-ai packages are not visible.
 */
export const inject = ['agentPresets']

function reasonOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Raise the Host subagent recursion limit from 1 to 2, and leave every other
 * value alone. The Manager and Secretary presets also pin their own delegation
 * tools to depth 2, so a deployment without Settings still gets nested work.
 */
export async function ensureSubagentDepth(settings, log = () => {}) {
  if (
    settings === null ||
    typeof settings !== 'object' ||
    typeof settings.describe !== 'function' ||
    typeof settings.update !== 'function'
  ) {
    return 'unavailable'
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let row
    try {
      const rows = settings.describe()
      row = rows.find(candidate => candidate?.ns === 'subagent')
    } catch (error) {
      log('warn', `manager-secretary-preset: cannot read subagent.maxDepth: ${reasonOf(error)}`)
      return 'error'
    }
    if (row === undefined) return 'missing'
    if (row.value?.maxDepth !== 1) return 'unchanged'
    try {
      await settings.update('subagent', { maxDepth: 2 }, row.revision)
      log('info', 'manager-secretary-preset: raised subagent.maxDepth from 1 to 2')
      return 'updated'
    } catch (error) {
      if (reasonOf(error).includes('HMR transactions cannot be nested')) return 'retry'
      if (error?.name === 'SettingsConflictError' && attempt === 0) continue
      log('warn', `manager-secretary-preset: cannot raise subagent.maxDepth: ${reasonOf(error)}`)
      return 'error'
    }
  }
  return 'error'
}

function definitionsOf(config) {
  if (Array.isArray(config?.presets)) return config.presets
  if (config !== null && typeof config === 'object' && typeof config.id === 'string') return [config]
  return []
}

export function apply(ctx, config) {
  const definitions = definitionsOf(config)
  const hiddenIds = new Set(
    Array.isArray(config?.hiddenPresets)
      ? config.hiddenPresets.filter(id => typeof id === 'string' && id.trim() !== '')
      : [],
  )
  const pending = []
  const disposers = []
  let disposed = false
  let restoreRoster

  if (hiddenIds.size > 0) {
    const originalList = ctx.agentPresets.list
    if (typeof originalList !== 'function') {
      ctx.logger?.warn?.('manager-preset-host: agentPresets.list is unavailable; internal presets cannot be hidden from the roster')
    } else {
      const filteredList = async function (...args) {
        const rows = await Reflect.apply(originalList, this, args)
        return rows.filter(row => !hiddenIds.has(row.id))
      }
      try {
        ctx.agentPresets.list = filteredList
        restoreRoster = () => {
          if (ctx.agentPresets.list === filteredList) ctx.agentPresets.list = originalList
        }
      } catch (error) {
        ctx.logger?.warn?.(`manager-preset-host: cannot hide internal presets from the roster: ${reasonOf(error)}`)
      }
    }
  }

  for (const definition of definitions) {
    if (
      definition === null ||
      typeof definition !== 'object' ||
      typeof definition.id !== 'string' ||
      definition.id.trim() === ''
    ) {
      ctx.logger?.warn?.('manager-preset-host: skipping a preset without a non-empty id')
      continue
    }

    pending.push(
      Promise.resolve()
        .then(() => ctx.agentPresets.register(definition))
        .then(
          (dispose) => {
            if (disposed) {
              return Promise.resolve(dispose()).catch(() => {})
            }
            disposers.push(dispose)
          },
          (error) => {
            if (disposed) return
            ctx.logger?.warn?.(`manager-preset-host: cannot register ${definition.id}: ${reasonOf(error)}`)
          },
        ),
    )
  }

  const optimizeDepth = (scope) => {
    if (typeof scope.effect !== 'function') return
    scope.effect(() => {
      let cancelled = false
      let running = false
      let attempts = 0
      let timer
      const run = () => {
        if (cancelled || running) return
        running = true
        const settings = scope.settings ?? scope.get?.('settings')
        const hmr = scope.get?.('hmr')
        const executing = hmr?.executing
        const check = () => ensureSubagentDepth(settings, (level, message) => {
          if (!cancelled) scope.logger?.[level]?.(message)
        })
        let pendingDepth
        try {
          pendingDepth = executing !== undefined &&
            typeof executing.exit === 'function' &&
            typeof executing.getStore === 'function' &&
            executing.getStore() !== undefined
            ? executing.exit(check)
            : check()
        } catch {
          pendingDepth = check()
        }
        void Promise.resolve(pendingDepth).then((result) => {
          running = false
          if (cancelled || (result !== 'missing' && result !== 'retry') || attempts >= 20) return
          attempts += 1
          timer = setTimeout(run, 500)
        }, () => { running = false })
      }
      timer = setTimeout(run, 250)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    })
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['settings'], optimizeDepth)
  } else if (typeof ctx.get === 'function') {
    if (ctx.get('settings') !== undefined) optimizeDepth(ctx)
  }

  ctx.effect(() => async () => {
    disposed = true
    await Promise.allSettled(pending)
    await Promise.allSettled(
      disposers.splice(0).map(dispose => Promise.resolve().then(dispose).catch(() => {})),
    )
    restoreRoster?.()
  })
}
