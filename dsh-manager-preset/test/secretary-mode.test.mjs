/**
 * 回归测试：秘书模式作为经理模式包内可独立启停的高级组件。
 *
 * 零第三方依赖，使用 node:test + node:assert/strict。
 * 运行：node --test dsh-manager-preset/test/secretary-mode.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { apply, ensureSubagentDepth, inject, name } from '../secretary-preset/index.js'
import { inject as managerInject, name as managerName } from '../manager-preset/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(here, '..')
const patch = readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8')
const summary = JSON.parse(readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
const readme = readFileSync(path.join(pluginDir, 'README.md'), 'utf8')

const managerRowStart = patch.indexOf('    - id: preset-manager\n')
const secretaryRowStart = patch.indexOf('    - id: preset-manager-secretary\n')
const managerBlock = patch.slice(managerRowStart, secretaryRowStart)
const secretaryComponentBlock = patch.slice(secretaryRowStart)
const decisionStart = secretaryComponentBlock.indexOf('          - id: manager-decision\n')
const secretaryPresetBlock = secretaryComponentBlock.slice(0, decisionStart)
const decisionBlock = secretaryComponentBlock.slice(decisionStart)

function componentRows() {
  return [...patch.matchAll(/^    - id: (preset-[^\s]+)$/gm)].map(match => match[1])
}

function readLocale(relative) {
  return JSON.parse(readFileSync(path.join(pluginDir, relative), 'utf8'))
}

test('一个经理模式插件包内有两个组件，秘书模式是第二个且默认开启', () => {
  assert.deepEqual(componentRows(), ['preset-manager', 'preset-manager-secretary'])
  assert.match(managerBlock, /^      name: 'dsh-manager-preset\/manager-preset'$/m)
  assert.match(secretaryComponentBlock, /^      name: 'dsh-manager-preset\/secretary-preset'$/m)
  assert.doesNotMatch(secretaryComponentBlock, /^      disabled: true$/m, '秘书模式组件默认不关闭')
  assert.match(secretaryComponentBlock, /^        hiddenPresets:\n          - manager-decision$/m)
  assert.match(secretaryComponentBlock, /^        presets:$/m)
  assert.equal((secretaryComponentBlock.match(/^          - id: manager-/gm) ?? []).length, 2)
})

test('秘书组件同时注册用户入口和内部决策角色，关闭组件时两者一起卸载', async () => {
  const registered = []
  const disposers = []
  let cleanup
  let warnings = []
  const ctx = {
    agentPresets: {
      register: async (definition) => {
        registered.push(definition.id)
        return async () => { disposers.push(definition.id) }
      },
      list: async () => [{ id: 'standard' }, { id: 'manager-secretary' }, { id: 'manager-decision' }],
    },
    effect: (callback) => {
      cleanup = callback()
      return cleanup
    },
    logger: { warn: (message) => { warnings = [...warnings, message] } },
  }

  apply(ctx, {
    hiddenPresets: ['manager-decision'],
    presets: [
      { id: 'manager-secretary', plugins: [] },
      { id: 'manager-decision', plugins: [] },
    ],
  })
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(registered, ['manager-secretary', 'manager-decision'])
  assert.deepEqual(warnings, [])
  assert.equal(typeof cleanup, 'function')
  assert.deepEqual((await ctx.agentPresets.list()).map(row => row.id), ['standard', 'manager-secretary'])

  await cleanup()
  assert.deepEqual(disposers, ['manager-secretary', 'manager-decision'])
  assert.deepEqual((await ctx.agentPresets.list()).map(row => row.id), ['standard', 'manager-secretary', 'manager-decision'])
})

test('内部决策预设只从预设名册隐藏，仍可被注册和按 id 解析', async () => {
  const registered = []
  const resolved = []
  const ctx = {
    agentPresets: {
      register: async (definition) => {
        registered.push(definition.id)
        return async () => {}
      },
      resolve: async (id) => {
        resolved.push(id)
        return { id }
      },
      list: async () => [{ id: 'standard' }, { id: 'manager-secretary' }, { id: 'manager-decision' }],
    },
    effect: (callback) => callback(),
  }

  apply(ctx, {
    hiddenPresets: ['manager-decision'],
    presets: [
      { id: 'manager-secretary', plugins: [] },
      { id: 'manager-decision', plugins: [] },
    ],
  })
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(registered, ['manager-secretary', 'manager-decision'])
  assert.deepEqual((await ctx.agentPresets.list()).map(row => row.id), ['standard', 'manager-secretary'])
  assert.deepEqual(await ctx.agentPresets.resolve('manager-decision'), { id: 'manager-decision' })
  assert.deepEqual(resolved, ['manager-decision'])
})

test('自动调整递归深度：仅当前值为 1 时改为 2，>=2 或 0 保持不动', async () => {
  const makeSettings = (depth, options = {}) => {
    const calls = []
    let current = depth
    return {
      calls,
      describe: () => [{ ns: 'subagent', revision: options.revision ?? 7, value: { maxDepth: current } }],
      update: async (ns, patch, revision) => {
        calls.push({ ns, patch, revision })
        if (options.conflictOnce && calls.length === 1) {
          const error = new Error('changed')
          error.name = 'SettingsConflictError'
          current = 1
          throw error
        }
        current = patch.maxDepth
      },
    }
  }

  const one = makeSettings(1)
  assert.equal(await ensureSubagentDepth(one), 'updated')
  assert.deepEqual(one.calls, [{ ns: 'subagent', patch: { maxDepth: 2 }, revision: 7 }])

  for (const depth of [0, 2, 3, 5]) {
    const settings = makeSettings(depth)
    assert.equal(await ensureSubagentDepth(settings), 'unchanged')
    assert.deepEqual(settings.calls, [], `maxDepth=${depth} 不应被改写`)
  }

  const conflicted = makeSettings(1, { conflictOnce: true, revision: 7 })
  assert.equal(await ensureSubagentDepth(conflicted), 'updated')
  assert.equal(conflicted.calls.length, 2)
})

test('自动调整递归深度遇到设置服务缺失或读失败时不抛出也不阻塞预设注册', async () => {
  const warnings = []
  assert.equal(await ensureSubagentDepth(undefined), 'unavailable')
  assert.equal(
    await ensureSubagentDepth({ describe: () => { throw new Error('read failed') }, update: async () => {} }, (level, message) => warnings.push([level, message])),
    'error',
  )
  assert.equal(warnings.length, 1)
  assert.match(warnings[0][1], /cannot read subagent.maxDepth: read failed/)
})

test('设置服务尚未列出 subagent 时返回 missing，让调用方继续等待', async () => {
  const settings = {
    describe: () => [],
    update: async () => { throw new Error('must not update a missing row') },
  }
  assert.equal(await ensureSubagentDepth(settings), 'missing')
})

test('组件重载的 HMR 事务尚未结束时返回 retry，交给延迟轮询补做', async () => {
  const settings = {
    describe: () => [{ ns: 'subagent', revision: 1, value: { maxDepth: 1 } }],
    update: async () => { throw new Error('HMR transactions cannot be nested') },
  }
  assert.equal(await ensureSubagentDepth(settings), 'retry')
})

test('组件在注册完成前被卸载时也会释放迟到的预设注册', async () => {
  let release
  let disposed = false
  const pendingRegistration = new Promise((resolve) => { release = resolve })
  let cleanup
  const ctx = {
    agentPresets: { register: () => pendingRegistration },
    effect: (callback) => { cleanup = callback() },
  }

  apply(ctx, { presets: [{ id: 'manager-secretary', plugins: [] }] })
  const disposal = cleanup()
  release(() => { disposed = true })
  await disposal

  assert.equal(disposed, true)
})

test('组件跳过非法预设定义并记录警告，不影响同组其它预设', async () => {
  const registered = []
  const warnings = []
  const ctx = {
    agentPresets: {
      register: async (definition) => {
        registered.push(definition.id)
        return async () => {}
      },
    },
    effect: () => {},
    logger: { warn: (message) => { warnings.push(message) } },
  }

  apply(ctx, {
    presets: [
      null,
      { id: '   ', plugins: [] },
      { id: 'manager-secretary', plugins: [] },
    ],
  })
  await new Promise(resolve => setImmediate(resolve))

  assert.deepEqual(registered, ['manager-secretary'])
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /skipping a preset without a non-empty id/)
})

test('包装模块不引入 @deepseek-ai 依赖，并声明 agentPresets 注入', () => {
  const sources = [
    readFileSync(path.join(pluginDir, 'preset-host.js'), 'utf8'),
    readFileSync(path.join(pluginDir, 'secretary-preset', 'index.js'), 'utf8'),
    readFileSync(path.join(pluginDir, 'manager-preset', 'index.js'), 'utf8'),
  ].join('\n')
  assert.equal(name, 'manager-secretary-preset')
  assert.equal(managerName, 'manager-preset-host')
  assert.deepEqual(inject, ['agentPresets'])
  assert.deepEqual(managerInject, ['agentPresets'])
  assert.doesNotMatch(sources, /@deepseek-ai\//)
})

test('经理模式组件支持单预设配置，与秘书组件的 presets 数组配置并存', async () => {
  const registered = []
  const ctx = {
    agentPresets: {
      register: async (definition) => {
        registered.push(definition.id)
        return async () => {}
      },
    },
    effect: () => {},
  }

  apply(ctx, { id: 'manager', plugins: [] })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(registered, ['manager'])
})

test('秘书模式只能创建经理和决策子代理，不能再创建秘书或执行型子代理', () => {
  assert.match(secretaryPresetBlock, /agentPreset: manager/)
  assert.match(secretaryPresetBlock, /allowedAgentPresets:\n\s+- manager\n\s+- manager-decision/)
  assert.match(secretaryPresetBlock, /maxDepth: 2/)
  assert.doesNotMatch(secretaryPresetBlock, /\n\s+- standard\b/)
  assert.doesNotMatch(secretaryPresetBlock, /\n\s+- ptc\b/)
  assert.doesNotMatch(secretaryPresetBlock, /\n\s+- minimal\b/)
  assert.doesNotMatch(secretaryPresetBlock, /\n\s+- chat\b/)
  assert.doesNotMatch(secretaryPresetBlock, /\n\s+- cordis\b/)
})

test('经理模式保留原非经理子代理白名单，并显式允许两级委派', () => {
  const allow = managerBlock.match(/allowedAgentPresets:\n([\s\S]*?)maxDepth:/)
  assert.ok(allow, '经理模式应保留 allowedAgentPresets')
  for (const preset of ['standard', 'ptc', 'minimal', 'chat', 'cordis']) {
    assert.match(allow[1], new RegExp(`^\\s+- ${preset}$`, 'm'))
  }
  assert.doesNotMatch(allow[1], /manager-secretary|manager-decision/)
  assert.match(managerBlock, /maxDepth: 2/)
  assert.match(managerBlock, /作为秘书模式的经理子代理时/)
  assert.match(managerBlock, /不要自行拍板/)
})

test('秘书主代理没有文件读写、终端或联网工具，只通过委派和协调工具工作', () => {
  for (const excluded of [
    'tool-fs', 'tool-fs-search', 'tool-pwsh', 'tool-bash', 'tool-web',
    'tool-cordis', 'tool-document', 'tool-plugin-manager', 'tool-plugin-market',
  ]) {
    assert.doesNotMatch(secretaryPresetBlock, new RegExp(`- id: ${excluded}\\n`), `${excluded} 不应挂载在秘书主代理`)
  }
  assert.match(secretaryPresetBlock, /- id: delegation\n/)
  assert.match(secretaryPresetBlock, /- id: tool-subagent\n/)
  assert.match(secretaryPresetBlock, /- id: manager-context-tool\n/)
  assert.match(secretaryPresetBlock, /- id: tool-ask-user\n/)
  assert.match(secretaryPresetBlock, /- id: present\n/)
  assert.doesNotMatch(secretaryPresetBlock, /- id: tool-todo\n/)
})

test('决策子代理是工具层只读：仅文件读取、搜索与联网，不挂载写入、终端或委派', () => {
  for (const excluded of ['tool-bash', 'tool-pwsh', 'tool-subagent', 'delegation']) {
    assert.doesNotMatch(decisionBlock, new RegExp(`- id: ${excluded}\\n`), `${excluded} 不应挂载在决策子代理`)
  }
  assert.doesNotMatch(decisionBlock, /\b(write|edit|applyPatch): true\b/)
  assert.match(
    decisionBlock,
    /- id: tool-fs\n\s+name: '@deepseek-ai\/dsh-tool-fs'\n\s+config:\n\s+read: true\n\s+readImage: true\n\s+write: false\n\s+edit: false\n\s+applyPatch: false/,
  )
  assert.match(decisionBlock, /- id: tool-fs-search\n/)
  assert.match(decisionBlock, /- id: tool-web\n/)
})

test('人设文案把实质取舍交给决策子代理，并规定异步委派和不得自行拍板', () => {
  assert.match(secretaryPresetBlock, /你是「经理模式」的高级组件——「秘书模式」的主智能体/)
  assert.match(secretaryPresetBlock, /实质取舍必须交给 `manager-decision`，不得自己拍板/)
  assert.match(secretaryPresetBlock, /拿不准是否属于实质取舍时，也交给决策子代理/)
  assert.match(secretaryPresetBlock, /不改写结论，也不自行换用备选/)
  assert.match(secretaryPresetBlock, /不要调用 wait_agent/)
  assert.match(decisionBlock, /你是「经理模式」高级组件「秘书模式」的专职决策子代理/)
  assert.match(decisionBlock, /你只能只读调研/)
  assert.match(decisionBlock, /## 裁决/)
  assert.match(decisionBlock, /暂不能裁决/)
  assert.match(decisionBlock, /不要在输出中假装已经执行/)
})

test('经理 persona 明确交付对象：只有根 Agent 直接向用户汇报，子代理必须完整回执给父级', () => {
  assert.match(managerBlock, /## 交付对象：先确认自己是不是根 Agent/)
  assert.match(managerBlock, /仅当用户直接开启「经理模式」、你是本次会话的根 Agent 时，你才直接向用户汇报并交付成果/)
  assert.match(managerBlock, /首要交付对象是父级 Agent，而不是用户/)
  assert.match(managerBlock, /最终回执或 send_message 完整、自包含地交给父级/)
  assert.match(managerBlock, /包含结果、证据.*以及遗留项和风险/)
  assert.match(managerBlock, /只有进度通知或“已收到”不算完成/)
  assert.match(managerBlock, /不得把终稿只留在自己的会话里/)
  assert.match(managerBlock, /由父级向用户转达/)
  // 根视角的旧措辞应改为“向交付对象”，不再无条件写“向用户汇报”。
  assert.doesNotMatch(managerBlock, /并据此向用户汇报/)
  assert.doesNotMatch(managerBlock, /向用户汇报要简洁自然/)
  assert.doesNotMatch(managerBlock, /再汇总结果向用户汇报/)
  assert.match(managerBlock, /并据此向交付对象汇报/)
})

test('秘书 persona 明确自己是根、负责向用户转达，经理成果交付给秘书', () => {
  assert.match(secretaryPresetBlock, /在秘书链中你是根 Agent，负责向用户转达；经理子代理的成果交付给你，而不是直接面向用户/)
})

test('秘书根代理在子代理因权限受阻时可视情况自行代做，以保障用户体验为原则', () => {
  assert.match(secretaryPresetBlock, /当子代理因权限问题无法完成某些工作时，你作为秘书模式根代理/)
  assert.match(secretaryPresetBlock, /在自己现有工具与权限允许的范围内、视实际情况决定是否自己来代做/)
  assert.match(secretaryPresetBlock, /以保障用户体验为重要工作原则/)
  assert.match(secretaryPresetBlock, /不要强行要求子代理越权，也不得绕过工具权限或安全限制/)
  assert.match(readme, /当子代理因权限问题无法完成某些工作时，秘书作为根代理/)
  assert.match(readme, /视实际情况决定是否自己来代做/)
  assert.match(readme, /以保障用户体验为重要工作原则/)
})

test('重要任务独立验收：保留一般任务默认采信自验，重要任务必须由未参与执行的独立子代理按约定标准验收', () => {
  // 经理人设
  assert.match(managerBlock, /一般任务默认采信它已经完成的写入、回读、测试或其他自验/)
  assert.match(managerBlock, /不要为了“再确认”另派一个重复核验任务/)
  assert.match(managerBlock, /重要任务、高风险或高难度任务必须安排独立验收/)
  assert.match(managerBlock, /未参与执行的独立子智能体/)
  assert.match(managerBlock, /按事先约定的验收标准验收关键交付/)
  assert.match(managerBlock, /只针对关键交付，不要求每个小改动都另派/)
  assert.match(managerBlock, /独立验收不是重复核验/)
  // 秘书人设
  assert.match(secretaryPresetBlock, /一般任务默认采信经理及其执行子代理的自验/)
  assert.match(secretaryPresetBlock, /也不为了再确认另派重复核验/)
  assert.match(secretaryPresetBlock, /对重要任务、高风险或高难度任务，明确要求经理安排一名未参与执行的独立子代理，按事先约定的验收标准做独立验收/)
  assert.match(secretaryPresetBlock, /不要求每个小改动都另派/)
  // README
  assert.match(readme, /一般任务默认采信子智能体自验/)
  assert.match(readme, /重要任务独立验收/)
  assert.match(readme, /未参与执行的独立子智能体/)
  assert.match(readme, /不要求每个小改动都另派/)
  assert.match(readme, /独立验收不同于“重复核验”/)
})

test('Timeline 取代 todo：经理/秘书预设不挂载 tool-todo，根维护共享树、worker 只向父级提交', () => {
  assert.doesNotMatch(managerBlock, /- id: tool-todo\n/)
  assert.doesNotMatch(secretaryPresetBlock, /- id: tool-todo\n/)
  assert.doesNotMatch(patch, /@deepseek-ai\/dsh-tool-todo/)
  assert.doesNotMatch(managerBlock, /用 todo 记录/)
  assert.doesNotMatch(secretaryPresetBlock, /用 todo 记录/)
  // 秘书（根）用 Timeline 维护共享树
  assert.match(secretaryPresetBlock, /你是根 Agent，用 `timeline_tree` \/ `timeline_tasks` 维护共享计划树/)
  assert.match(secretaryPresetBlock, /在里程碑、阻塞和完成时记录进展和阻塞/)
  // 秘书链中的经理是 worker
  assert.match(secretaryPresetBlock, /秘书链中的经理是 worker，不能直接修改共享树/)
  assert.match(secretaryPresetBlock, /通过最终回执或消息交给你，由你维护共享树/)
  assert.match(managerBlock, /当你是根 Agent（用户直接开启「经理模式」）时，由你负责用 timeline_tree \/ timeline_tasks 维护共享计划树/)
  assert.match(managerBlock, /当你是秘书链中的经理子代理（worker）时，你不能直接修改共享树/)
  assert.match(managerBlock, /通过最终回执或 send_message 向父级提交进展、建议新增或调整的节点、阻塞/)
  // README
  assert.match(readme, /规划与进度：Timeline，而不是 todo/)
  assert.match(readme, /经理与秘书预设都不挂载 `tool-todo`/)
  assert.match(readme, /Timeline 未启用时，经理\/秘书模式不提供 `todo_write` 规划工具/)
  assert.match(readme, /需要它时改用 `standard` 预设，或在 DSH 中启用 Timeline/)
  assert.match(readme, /秘书链中的经理子代理是 worker，不能直接修改共享树/)
  assert.match(readme, /由父级维护共享树/)
})

test('README 说明 get_subagent_context 默认直属下级与可选 scope=tree', () => {
  assert.match(readme, /默认只查看你的\*\*直属下级\*\*/)
  assert.match(readme, /`scope=tree` 查看你名下的全部后代/)
  assert.match(readme, /不含父级、兄弟或自己/)
  assert.match(readme, /「直属下级」或「全树」/)
  assert.match(readme, /不包含调用者的父级、兄弟或调用者自己/)
  assert.match(readme, /范围仅限调用者名下/)
})

test('README 安装方式数量与版本示例不再漂移', () => {
  assert.match(readme, /安装方式（四种任选其一）/)
  assert.doesNotMatch(readme, /安装方式（三种任选其一）/)
  assert.doesNotMatch(readme, /dsh-manager-preset@0\.2\.0/)
  assert.doesNotMatch(readme, /暂时拉不到 0\.2\.0/)
  assert.doesNotMatch(readme, /当前索引版本 `0\.2\.0`/)
  assert.match(readme, new RegExp(`dsh-manager-preset@${summary.version.replace(/\./g, '\\.')}`))
})

test('组件显示元数据：名称不含高级模式，说明写高级模式，并同时提供中英文', () => {
  const en = readLocale('secretary-preset/locale/en.json')
  const zh = readLocale('secretary-preset/locale/zh.json')
  assert.equal(en.meta.title, 'Secretary mode')
  assert.match(en.meta.description, /Advanced mode/)
  assert.match(en.meta.description, /enabled by default/)
  assert.equal(zh.meta.title, '秘书模式')
  assert.doesNotMatch(zh.meta.title, /高级模式/)
  assert.match(zh.meta.description, /高级模式/)
  assert.match(zh.meta.description, /默认开启/)
  assert.match(zh.meta.description, /只读决策子代理/)

  const managerEn = readLocale('manager-preset/locale/en.json')
  const managerZh = readLocale('manager-preset/locale/zh.json')
  assert.equal(managerEn.meta.title, 'Manager mode')
  assert.equal(managerZh.meta.title, '经理模式')
  assert.match(managerEn.meta.description, /advanced Secretary mode/)
  assert.match(managerZh.meta.description, /可选高级模式「秘书模式」/)
  assert.doesNotMatch(managerZh.meta.description, /高级组件/)

  assert.equal(readLocale('locale/zh.json').meta.title, '经理模式')
  assert.match(readLocale('locale/zh.json').meta.description, /高级模式「秘书模式」/)
  assert.doesNotMatch(readLocale('locale/zh.json').meta.description, /高级模式组件/)
})

test('清单暴露组件模块、语言和图标资源，并纳入发布文件', () => {
  assert.equal(summary.exports['./preset-host'], './preset-host.js')
  assert.equal(summary.exports['./manager-preset'], './manager-preset/index.js')
  assert.equal(summary.exports['./manager-preset/locale/*.json'], './manager-preset/locale/*.json')
  assert.equal(summary.exports['./manager-preset/icon'], './icon.svg')
  assert.equal(summary.exports['./secretary-preset'], './secretary-preset/index.js')
  assert.equal(summary.exports['./secretary-preset/locale/*.json'], './secretary-preset/locale/*.json')
  assert.equal(summary.exports['./secretary-preset/icon'], './icon.svg')
  assert.equal(summary.exports['./locale/*.json'], './locale/*.json')
  assert.ok(summary.files.includes('manager-preset/'))
  assert.ok(summary.files.includes('secretary-preset/'))
  assert.ok(summary.files.includes('preset-host.js'))
  assert.ok(summary.files.includes('locale/*.json'))
  assert.equal(summary.exports['./manager-preset/icon'], summary.exports['./secretary-preset/icon'])
})

test('包元数据声明来源 GitHub 仓库与插件子目录，满足 npm Trusted Publishing 的来源校验', () => {
  assert.equal(summary.repository?.type, 'git')
  assert.equal(summary.repository?.url, 'https://github.com/sc-Mars/dsh-vibe-tools.git')
  assert.equal(summary.repository?.directory, 'dsh-manager-preset')
})

test('包根 locale 与 icon 通过 exports 暴露，npm 安装副本可解析到中文标题「经理模式」', () => {
  assert.equal(summary.exports['./locale/*.json'], './locale/*.json')
  assert.equal(summary.exports['./icon'], './icon.svg')
  assert.ok(summary.files.includes('icon.svg'))
  assert.equal(readLocale('locale/en.json').meta.title, 'Manager preset')
  assert.equal(readLocale('locale/zh.json').meta.title, '经理模式')
  assert.match(readLocale('locale/zh.json').meta.description, /高级模式「秘书模式」/)
  const require = createRequire(import.meta.url)
  assert.equal(require.resolve('dsh-manager-preset/locale/en.json'), path.join(pluginDir, 'locale', 'en.json'))
  assert.equal(require.resolve('dsh-manager-preset/locale/zh.json'), path.join(pluginDir, 'locale', 'zh.json'))
  assert.equal(require.resolve('dsh-manager-preset/icon'), path.join(pluginDir, 'icon.svg'))
})

test('README 说明组件默认开启、可独立启停、决策角色不出现在模式选择器', () => {
  assert.doesNotMatch(readme, /秘书模式（高级模式）/)
  assert.match(readme, /模式选择器里选「\*\*秘书模式\*\*」/)
  assert.match(readme, /不会出现在用户的模式选择器里/)
  assert.match(readme, /插件.*经理模式.*组件/s)
  assert.match(readme, /两个组件共用同一图标/)
  assert.match(readme, /默认开启/)
  assert.match(readme, /只读/)
  assert.match(readme, new RegExp(summary.version.replace(/\./g, '\\.')))
  assert.doesNotMatch(readme, /发布待完成/)
  assert.match(readme, /重启 DSH/)
})
