# dsh-manager-preset — 经理模式

当前版本：**0.1.1**

为 DeepSeek Harness（DSH）新增一个名为「经理模式」的智能体预设（preset id：`manager`）：主智能体只负责拆解任务、委派、验收与汇总，具体动手的工作交给子智能体完成。

## 功能要点

- **只派活、不动手**：主智能体被要求不直接用读文件、搜索、编辑、终端等工具完成工程任务，而是先理解目标、约束与验收标准，把工作拆成边界清晰、可验收的子任务交给子智能体。
- **子智能体按任务选模式**：可从 `standard`（默认）、`ptc`、`minimal`、`chat`、`cordis` 中选择，不能选 `manager`。
- **显式指定子智能体模型与推理等级**：每次调用 `subagent` 都要求同时显式传 `provider`、`model`、`reasoning_effort`；推理等级按任务难度分档（`off` / `low`、`high`、`max`）。
- **异步委派**：派完子任务后主智能体立刻简短回复并结束本轮，不调用 `wait_agent` 等待；子智能体完成时由系统通知开启新回合再汇总。
- **看上下文决定续用还是换新**：附带只读工具 `get_subagent_context`，可查看名下子代理的上下文使用率、已压缩次数、空闲时长和预计自动压缩线。
- **以 standard 为基础，但有两处故意差异**：文件读写与搜索、终端、计划模式、压缩、`subagent` 委派、待办、联网、插件管理等与 standard 相同。相对 standard 的故意差异为：① `subagent` 增加 `agent_preset` 白名单（不含 `manager`）；② **未挂载** `subagent_fork`（`tool-subagent-fork`）、`workflow`（`tool-workflow`）和 `workflow-ptc`——经理只用 `subagent` 委派自包含任务，不提供 fork 子代理与脚本化多子代理编排，需要这些工具时改用 `standard` 预设。此外额外挂载了上面那个 `get_subagent_context` 上下文工具。

## 系统要求

- 支持插件（bundle）的 DeepSeek Harness（DSH）桌面版。
- 预设依赖 DSH 内置的一系列 `@deepseek-ai/*` 组件（如 `dsh-agent-preset`、`dsh-persona`、`dsh-tool-subagent`、`dsh-token-meter` 等）；DSH 版本过旧时相关组件可能缺失或行为不一致。`dsh-context` 是可选增强，未安装时上下文工具仍可通过压力投影与会话事件工作。
- `get_subagent_context` 的数据来自 `contextPressure` 投影（`tokenMeter`，运行中与空闲 / 观察会话都可用）、会话事件（压缩次数、最后活动时间、冷会话的 `request/header` 请求头）与请求头；安装了 `dsh-context` 时再补充其 `contextTimeline` 投影。输出抬头按实际来源标注；所有来源都不可用时该行显示“上下文数据暂不可用”，但仍会保留已读到的压缩次数与空闲时长。
- 终端工具按平台自动切换：Windows 上用 `pwsh`，其他平台用 `bash`。目前只在 Windows 桌面版上实际验证过，其他平台未实测。

## 安装方式（三种任选其一）

> 挑选建议：只想最快装上或网络不稳时，优先用方式一（npm）；不想加索引源、只想粘一个地址直装，选方式二；想先在「发现」页浏览、以后在 DSH 里点更新，选方式三。装好后在 DSH 里**新建会话**，到模式选择器里选「经理模式」即可使用。

### 方式一：npm 安装（推荐，网络不稳优先用）

1. 打开 DSH 的「插件」页，点「添加插件」。
2. 复制下面包名粘贴进去并安装（想固定版本可写 `dsh-manager-preset@0.1.1`）：

```text
dsh-manager-preset
```

3. 装好后新建会话，在模式（预设）选择器里选择「经理模式」。

> 若 npm 上暂未出现 0.1.1（维护者尚未同步发布），可先用方式二（GitHub 子目录地址）或方式三（插件市场索引源）安装。

### 方式二：GitHub 子目录地址（复制粘贴即从 GitHub 下载）

在 DSH 的「插件」页点「添加插件」，复制下面完整地址粘贴即可，DSH 会直接从 GitHub 下载：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-manager-preset
```

> 默认取 `main` 分支最新提交；需要固定版本时可用 `github:sc-Mars/dsh-vibe-tools#<40位commit>&path:/dsh-manager-preset`。这种方式依赖能访问 GitHub，网络不稳时优先用方式一（npm）。

### 方式三：插件市场索引源（一次添加，之后在「发现」页浏览安装）

1. 打开 DSH 的「插件 → 发现」。
2. 点击「添加索引源」，复制下面地址粘贴进去（「索引文件路径」「Git 引用」留空）：

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

3. 在「发现」页搜索「经理模式」或 `dsh-manager-preset`（当前版本 `0.1.1`），点击安装。
4. 刚发布如果搜不到，可稍等约 10 分钟后刷新「发现」页（索引缓存约 10 分钟）；从 Git 来源安装的副本可在 DSH 里原地「更新」。

### 方式四：本地 link（开发调试）

先克隆公开仓库：

```
git clone https://github.com/sc-Mars/dsh-vibe-tools.git
```

再通过 DSH 自带的 `plugin_manager` 工具以 link 方式安装（`<本地克隆路径>` 换成你机器上的实际目录）：

```
plugin_manager install_bundle  target = "link:<本地克隆路径>/dsh-manager-preset"
```

注意：本插件零包依赖（`context-tool.js` 不 import 任何 `@deepseek-ai/*` 包），本地 link 无需额外安装依赖；切换 link 路径前先卸载旧副本。修改 `cordis.patch.yml` 或 `context-tool.js` 后需重新启用 / 重载该 bundle 才会生效。

## 使用

1. 安装后在 DSH 里**新建会话**，在模式（预设）选择器里选择「**经理模式**」。
2. 直接描述目标即可：主智能体会先把工作拆解成子任务，用 `subagent` 委派给子智能体，收到回执后审阅证据、汇总并回复。
3. 同一会话里可以继续追加要求或聊天；子智能体完成时会自动通知主智能体并开启新回合汇报。

## 行为说明

### 主智能体

- 只做拆解、委派、验收和汇总：不亲自用 `Read`、`Grep`、`Glob`、`edit`、`write`、`apply_patch`、`pwsh`、`bash` 等工具去实现、调查、修改、修复或验证任务内容；只有用户明确要求亲自处理极小杂务时才直接用工具。
- 委派前不自行检查项目文件，把必要的调查也作为一个子任务交给子智能体。
- 每个子任务都带完整、自包含的说明：目的、范围、相关路径、限制、交付物和验收标准。
- 默认采信子智能体回传的写入、回读、测试等自验结果，不亲自重复同一项检查，也不另派重复核验；只有回执缺少关键证据、证据互相矛盾、结果明显异常或任务风险很高时，才用 `send_message` 让原执行子智能体补充证据或返工。
- 不冒领：没有亲自做过的操作不会写成“我已……”。
- 异步委派：`subagent` 启动成功后立刻用一条简短文字回复用户，然后结束本轮；不调用 `wait_agent`，也不轮询或定时等待。收到子智能体的完成通知后自动开启新回合，再汇总结果。
- 能并行的独立子任务可以同一轮一起派出；有依赖的等前一个结果的完成通知到达后再派。

### 子智能体

- 调用 `subagent` 时必须显式填写 `agent_preset`，只能从以下模式中选，不能选 `manager`：
  - `standard`：默认首选。编码、读写文件、调试、跑测试、常规资料分析等通用工程任务；
  - `ptc`：需要批量调用工具后再筛选、整理、去重、统计或汇总的复杂任务；
  - `minimal`：轻量、独立的终端任务或看图类任务；
  - `chat`：只需联网搜索、阅读链接和问答，不读写本地文件的任务；
  - `cordis`：需要开发或修复 DSH 自身插件、界面或组合配置的任务。
- 每次 `subagent` 调用必须同时显式传 `provider`、`model`、`reasoning_effort`（只填 `reasoning_effort` 不填 `provider` / `model` 会被拒绝）：
  - 已知当前子智能体与母智能体同模型路由时，直接沿用当前的 `provider` 和 `model`；
  - 模型不确定或切换了模型时，先调用 `list_subagent_models` 查询可用模型及其支持的 `reasoning_effort` 档位再填；
  - 推理等级按难度选择：简单、机械、低风险的单步任务用 `off` 或 `low`；一般规划、改码、调试或多步分析用 `high`；高难度、长链路、容易出错或需要深度分析用 `max`。
- 复用还是新开子代理，由主智能体按任务阶段、上下文新鲜度和任务性质综合决定，可参考下面 `get_subagent_context` 的输出。

### 只读工具 `get_subagent_context`

经理模式下额外注册一个只读工具 `get_subagent_context`（其他预设不加载它）：

- 无参数，只读列出主智能体名下的子代理；
- 每个子代理返回：名字、运行 / 空闲状态、上下文使用率（已用 / 窗口）、已压缩次数、距上次活动的时长、当前预计自动压缩线；
- 数据来源（按实际可用情况组合，抬头会列出本行实际用到的来源）：
  - `contextPressure` 投影（由 `tokenMeter` 注册，运行中常驻会话与空闲 / 已结束的观察会话都能读；常驻会话优先尝试 `tokenMeter.contextPressure`）；
  - 会话事件：`compaction/summary` 计数（压缩次数）、最后一条事件时间（空闲时长）、冷会话最后一条 `request/header` 事件里的 `maxTokens`（只读会话没有 `requestHeader()` 方法）；
  - 请求头：常驻会话的 `session.requestHeader()`；
  - 安装了 `dsh-context` 时再补充其 `contextTimeline` 投影（用量、窗口、压缩次数、输出预留）；未安装时不影响上述来源工作。
- 所有上下文数据源都不可用时，该行仍会显示“上下文数据暂不可用”，并继续附上已从事件读到的压缩次数与空闲时长；此时不输出使用率与预计压缩线。
- 自动压缩线是估算值：`min(floor(上下文窗口 × 0.8), 上下文窗口 − 输出预留 − 65536)`。工具无法读取预设隔离组里的 compaction 自定义配置，因此输出说明行明示按默认 0.8 / 65536（比例 0.8、预留 65536 token）估算；实际部署若改过压缩比例、预留或策略，以实际为准，工具中标为“预计压缩线”。
- 不重新分词，也不调用模型、不修改会话。

## 关闭与卸载

- **临时不用**：新建会话时不要再选「经理模式」即可；已经用经理模式创建的会话保持原样。
- **停用 / 卸载插件**：在 DSH 的「插件」页停用或卸载 `dsh-manager-preset`，或用 `plugin_manager` 执行 `remove_bundle`（目标 `dsh-manager-preset`）。停用或卸载后，「经理模式」预设不再可用。
- **修改配置后重载**：编辑 `cordis.patch.yml` 或 `context-tool.js` 后，用 `plugin_manager set_plugin target=include:preset-manager enabled=true`（或重载该 bundle）使其生效。

## 已知限制

1. **人设约束不是硬权限隔离**：经理模式保留 standard 预设的大部分工具能力（未挂载 `tool-subagent-fork`、`workflow-ptc`、`tool-workflow`，见「功能要点」），靠系统提示词要求主智能体优先委派、不亲自操作、不调用 `wait_agent`；并没有在工具层硬性移除或禁用读写、终端、`wait_agent` 等工具。
2. **只影响新会话**：修改或重载预设后，新会话才使用新版本；已存在的旧会话保持创建时的预设内容。
3. **模式、模型与推理等级靠提示词约束**：子代理白名单在工具配置层限制不能选 `manager`；其余“按任务选模式 / 显式传 `provider`、`model`、`reasoning_effort` / 复用还是换新”属于人设规则，不保证每次都被严格遵守。
4. **上下文数据依赖 DSH 服务**：`get_subagent_context` 依赖 `subagents`、`sessions`、`sessionQuery`、`sessionProjections`（`contextPressure` 投影）、`tokenMeter` 以及会话事件；`contextTimeline` 投影（`dsh-context`）为可选增强。某个子代理的所有来源都取不到时，该行会标记“上下文数据暂不可用”，但仍可能保留事件中的压缩次数与空闲时长。
5. **自动压缩线只是估算**：工具无法读取预设隔离组里的 compaction 自定义配置，按默认比例 0.8 和 65536 token 预留计算，并在输出说明行明示；实际部署可配置不同比例、策略或输出预留，以工具 / 面板实际显示为准。
6. **平台验证范围有限**：终端工具虽按平台在 `pwsh` / `bash` 间切换，但只在 Windows 桌面版上验证过；其他平台和较旧 DSH 版本未实测。

## 许可

[MIT](../LICENSE)