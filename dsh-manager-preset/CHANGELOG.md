# CHANGELOG — dsh-manager-preset

## 0.3.4 — 2027-01-02

- 修复 IS-0278（P1）：worker 误用 wait_agent 等父级/用户导致循环空转。按方案 B 最小替换：worker 的 wait_agent 只用于等你派出的子代理；没有自己的子代理在运行，或需要上级决定时，把问题、已查事实和结果交回上级并结束本回合即可，新消息会开启新回合。
- 删去“必须在本回合内拿到子代理结果 / 不要提前结束回合 / 否则回合结束、被释放后可能收不到结果 / 不要猜测结果或提前收尾 / 按 DSH 官方指引”等旧措辞；保留 worker 等自己子代理的正常 wait_agent（timedOut:true 只表示暂时没有新输入、不代表子代理失败），根 Agent 异步委派规则原文保留，不回退 0.3.2 一律禁用。
- 仅修改预设提示词、README 与测试，不改运行时机制；README 三处等待说明与子智能体一条同步更新，测试更新旧断言并新增旧威胁式措辞的负向回归。

## 0.3.3 — 2026-12-31

- 秘书模式任务路由：秘书根默认使用 manager 子代理；仅真正小型的整体任务（目标明确、步骤确定、预期一轮完成、无需多轮拆解/协调/深入探究/反复验证）可直接用 standard；路由以完整任务为单位，整体多阶段/跨代理任务必须整体交 manager，禁止拆多个 standard 替代；不要求路由理由、不写“升级经理”。
- 预设提示词按根/worker 区分 wait_agent：经理/秘书作为根 Agent 时继续异步委派、不调用 wait_agent；作为上级委派的子代理（worker）时按 DSH 官方指引用 wait_agent 等待子代理完成或回执，不提前结束回合。
- 决策子代理显示名改为“决策经理”（manager-decision）；提示词明确最终裁决交付给委派它的上级 Agent（通常是秘书）而非用户。
- 仅修改预设提示词、显示名、文档与测试，无运行时机制改动；README 与中英文 locale 文案同步。

## 0.3.2 — 2026-12-31

- 经理作为子代理时明确首要交付对象是父级 Agent：最终成果须通过最终回执或 send_message 完整、自包含地交给父级（结果、证据、遗留项与风险）；只有进度通知或“已收到”不算完成。
- 重要任务、高风险或高难度任务必须安排未参与执行的独立子智能体按事先约定验收标准验收关键交付；一般任务仍默认采信执行子代理的自验，独立验收不是重复核验。
- 经理/秘书预设不再挂载 tool-todo，规划以宿主 Timeline 为准：根 Agent 用 timeline_tree / timeline_tasks 维护共享计划树，worker 只通过最终回执或消息向父级提交进展、节点建议与阻塞；Timeline 未启用时不假设存在 todo_write。
- get_subagent_context 新增 scope 参数：默认 direct 只列直属下级，scope=tree 可查看调用者名下全部后代；两种范围均不含父级、兄弟或调用者自己，输出抬头标注「直属下级」/「全树」。
- 秘书模式根代理在子代理因权限问题无法完成某些工作时，可在自身现有工具与权限允许范围内、视实际情况决定是否自己代做，以保障用户体验为重要原则；不强行要求子代理越权，也不绕过工具权限或安全限制。
- 文档修复与同步：README 更新 issue #4 四项行为、规划与进度改用 Timeline 的说明、上下文工具范围与秘书代做原则；记录 npm 0.2.x→0.3.x 更新后插件页标题可能回退为包名、需完全重启 DSH 刷新根 locale/icon exports 映射，并补充根 locale/icon 导出回归测试；修正固定版本示例与发布状态文案。

## 0.3.1 — 2026-12-31

- 为 `package.json` 补充 `repository` 元数据（GitHub `sc-Mars/dsh-vibe-tools`，子目录 `dsh-manager-preset`），满足 npm Trusted Publishing 与 provenance 对发布仓库一致性的校验；功能与 0.3.0 相同。
- 保留 0.3.0 的全部改动：可独立启停的高级模式「秘书模式」、统一组件图标与显示说明、只读决策子代理、两级委派与递归深度自动补齐，以及对齐 DSH 0.4 `compaction-basic` 的预计压缩线（0.9/32768，不扣输出预留）。

## 0.3.0 — 2026-12-31

- 新增经理模式包内独立组件「秘书模式」（preset-manager-secretary，默认开启，可在「插件 → 经理模式 → 组件」单独关闭或开启）；「经理模式」「秘书模式」两个组件统一图标与规范中英文说明，组件名不含“高级模式”，说明中标注「秘书模式」为经理模式的高级模式。
- 秘书主代理只负责协调、记录、转达、催办与进度整理，不挂载文件读写、终端或联网工具；仅可创建经理子代理 manager 与内部只读决策子代理 manager-decision。
- 决策子代理工具层只读（read/read_image/glob/grep/web），不提供写入、终端或委派；实质取舍交给决策子代理。决策角色从预设名册隐藏，不出现在用户可选模式列表，但秘书仍可调用。
- 经理与秘书委派工具均显式设置 maxDepth=2；插件加载后自动检测宿主 subagent.maxDepth，为 1 时改为 2，>=2 或 0 保持不变，并处理 Settings 未就绪和 HMR 事务嵌套。
- `get_subagent_context` 的预计自动压缩线对齐 DSH 0.4：采用 `min(floor(窗口 × 0.9), 窗口 − 32768)`，不扣路由输出预留（1MiB 窗口 → 90%，100,000 窗口 → 67.2%）；同步更新经理人设提示、工具说明、README 与回归测试。
- 模式选择器显示「经理模式」「秘书模式」；新增 31 项单测与文档；DSH 0.4.0-rc.1 Web dev 端到端验证：秘书 → 只读决策子代理/经理子代理 → 执行子代理链路、组件独立开关、隐藏决策角色仍可调用、递归深度自动 1→2。

## 0.2.0 — 2026-12-26

- `get_subagent_context` 不再依赖上下文洞察插件（`dsh-context`）或其投影：删除对 `sessionProjections` 的注入与对第三方投影的读取，移除「请安装并启用上下文洞察」的提示分支；未安装上下文洞察插件时也能正常返回使用率、压缩次数与预计压缩线。
- 插件内置上下文估算（独立重写，公式口径参考 Apache-2.0 许可的 `dsh-context` 项目，详见 README「许可与第三方致谢」）：
  - 上下文占用：实时常驻会话优先取 DSH 内置 `tokenMeter.contextPressure` 压力值；冷会话或压力缺席时，直接折叠会话事件（`request/header` 工具 schema、系统消息、用户/开发者/助手消息、工具结果），按 `surfaceOp.replace`、`compaction/summary` 与 `compaction/prune` 的 `shadowedSeqs` 维护当前 surface 占用，避免压缩或裁剪后重复累计。
  - 上下文窗口：优先取会话 `request/context` 事件的 `contextWindow`，缺席时退回 `tokenMeter` 的窗口值。
  - 输出预留：从事件中的最近 `request/header.config.maxTokens` 读取（冷会话同样适用，不再只依赖 `session.requestHeader()` 方法），其次尝试实时会话请求头访问器。
  - 预计自动压缩线：内置实现 `min(floor(窗口 × 0.8), 窗口 − 输出预留 − 65536) ÷ 窗口`（例如 1MiB 窗口 + 393216 输出预留 → 56.3%，+ 256000 输出预留 → 69.3%）。
  - 压缩次数：按 `compaction/summary` 事件计数（与原有口径一致，`compaction/prune` 裁剪不计入压缩次数）；冷会话仍返回压缩次数与空闲时长，观察句柄始终在 `finally` 中释放。
- 人设文案更新：经理人设中的压缩线提示改为引用 `get_subagent_context` 工具返回的预计压缩线，保留参考区间「约 55%~70%（随模型窗口、输出预留与配置而变）」的实测参考说明，不再写成「上下文洞察显示」。
- 明确不内置网页端 `/context` 看板弹窗命令：该命令属于上下文洞察插件的浏览器 UI；需要完整看板时用户可自行安装上下文洞察插件，与本插件互不冲突。
- 测试：`test/context-tool.test.mjs` 改为覆盖内置估算公式、实时/冷会话读取、压缩与裁剪后的 surface 替换、系统消息替换、56.3% 与 69.3% 压缩线、无 `sessionProjections` 环境下运行、文档与人设防回归。

## 0.1.2 — 2026-12-26

- 纠正 0.1.1 的过度降级（用户反馈）：`get_subagent_context` 恢复为依赖上下文洞察插件（`dsh-context`）的 `contextTimeline` 投影；使用率、窗口、输出预留与压缩次数优先取投影数据，与上下文洞察面板同源，不再用 `contextPressure` / 会话事件 / 请求头拼凑替代数值。
- 未安装或未启用上下文洞察插件时，工具行与页脚明确提示安装/启用「上下文洞察」（`dsh-context`）插件，只保留会话事件中的已压缩次数与空闲时长；不再输出误导性的降级预计压缩线。
- 恢复经理人设中的实测经验数字与说明：上下文洞察显示的预计压缩线约 56.3%（来自本机上下文洞察面板实测；随模型/输出预留/配置而变，以工具/面板为准），以及旧子代理缓存约一天后首轮未命中的经验描述（同时保留官方保守口径与实际为准的限定）。实际使用反馈优先保留。
- 保留 0.1.1 对 issue #3 的澄清：README 与 `cordis.patch.yml` 注释说明经理预设有意不挂载 `tool-subagent-fork`、`workflow-ptc`、`tool-workflow`，配置不变。
- 更新 `test/context-tool.test.mjs`：覆盖 contextTimeline 存在时的使用率/预计压缩线 56.3% 与抬头、缺插件时的安装提示与无降级数值、人设经验数字防回归。

## 0.1.1 — 2026-12-26

- 修复 issue #1：空闲 / 已结束的子代理不再整行显示“上下文数据暂不可用”。`get_subagent_context` 现在对常驻会话与观察到的只读会话都读取 `contextPressure` 投影（常驻会话仍优先尝试 `tokenMeter.contextPressure`），并结合会话事件（压缩次数、最后活动时间、冷会话 `request/header` 请求头中的 maxTokens）与可选的 `contextTimeline` 投影；所有数据源都缺失时才标记不可用，且仍会输出已读到的压缩次数与空闲时长。输出抬头改为按本行实际使用的数据来源并集显示，未安装 dsh-context 时不再误称来自 `contextTimeline`。
- 修复 issue #2：经理人设移除写死的预计压缩线 56.3% 与缓存“约一天 / 几小时到几天”等经验数字，改为实际触发线随模型、输出预留和压缩配置而变、以工具当前返回的预计压缩线为准，缓存只保留官方“尽力而为、不保证命中、以实际命中为准”的稳定表述；工具输出的说明行明示压缩线按默认 0.8 比例与 65536 token 预留估算，实际部署改过配置时以实际为准。
- 澄清 issue #3：README 与 `cordis.patch.yml` 注释说明经理预设相对 standard 有意不挂载 `tool-subagent-fork`（`subagent_fork`）、`workflow-ptc` 与 `tool-workflow`，经理只用 spawn 型 `subagent` 委派自包含任务；需要 fork 子代理或脚本化多子代理编排时改用 `standard` 预设。预设结构、插件清单与子代理白名单均未改动，配置行为不变。
- 新增 `test/context-tool.test.mjs`（node:test，零依赖）回归测试，覆盖运行中→空闲不重新唤醒的读取、来源抬头、全源缺失降级、冷会话请求头取值、压缩线估算与文档 / 人设防回归。

## 0.1.0 — 2026-12-25（开源首版）

- 开源整理：包名统一为公开包名 `dsh-manager-preset`（去掉私有 scope），移除 `private` 标记，版本定稿为 `0.1.0`。
- `package.json` 补齐 `description`、`license`（MIT）与 `files` 发布文件清单；保留 `exports`（`./context-tool`、`./package.json`）、`type: module` 与 `dsh.bundle.patch`。
- `cordis.patch.yml`：把上下文工具组件的引用从私有 scope 改为 `dsh-manager-preset/context-tool`。
- 脱敏经理人设中的推理等级规则：删除写死的 provider / model 具体值，改为中性规则——每次调用 `subagent` 必须同时显式传 `provider`、`model`、`reasoning_effort`；已知当前同模型路由时可直接沿用；模型不确定或切换时调用 `list_subagent_models` 查询后再填；推理等级档位说明保留。
- 新增面向公众的 `README.md`、`CHANGELOG.md` 与 `icon.svg`。
- 插件功能行为未改动：`context-tool.js` 原样保留（`node --check` 通过），预设 id、名称、order、子代理白名单与工具组合保持不变。
