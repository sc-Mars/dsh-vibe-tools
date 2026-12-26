# dsh-manager-preset — 经理模式

当前版本：**0.2.0**（npm 与 GitHub 插件索引、源码均已发布）

为 DeepSeek Harness（DSH）新增一个名为「经理模式」的智能体预设（preset id：`manager`）：主智能体只负责拆解任务、委派、验收与汇总，具体动手的工作交给子智能体完成。

## 功能要点

- **只派活、不动手**：主智能体被要求不直接用读文件、搜索、编辑、终端等工具完成工程任务，而是先理解目标、约束与验收标准，把工作拆成边界清晰、可验收的子任务交给子智能体。
- **子智能体按任务选模式**：可从 `standard`（默认）、`ptc`、`minimal`、`chat`、`cordis` 中选择，不能选 `manager`。
- **显式指定子智能体模型与推理等级**：每次调用 `subagent` 都要求同时显式传 `provider`、`model`、`reasoning_effort`；推理等级按任务难度分档（`off` / `low`、`high`、`max`）。
- **异步委派**：派完子任务后主智能体立刻简短回复并结束本轮，不调用 `wait_agent` 等待；子智能体完成时由系统通知开启新回合再汇总。
- **看上下文决定续用还是换新**：附带只读工具 `get_subagent_context`，可查看名下子代理的上下文使用率、已压缩次数、空闲时长和预计自动压缩线；上下文计算已内置在本插件中，不依赖上下文洞察等其他上下文插件。
- **以 standard 为基础，但有两处故意差异**：文件读写与搜索、终端、计划模式、压缩、`subagent` 委派、待办、联网、插件管理等与 standard 相同。相对 standard 的故意差异为：① `subagent` 增加 `agent_preset` 白名单（不含 `manager`）；② **未挂载** `subagent_fork`（`tool-subagent-fork`）、`workflow`（`tool-workflow`）和 `workflow-ptc`——经理只用 `subagent` 委派自包含任务，不提供 fork 子代理与脚本化多子代理编排，需要这些工具时改用 `standard` 预设。此外额外挂载了上面那个 `get_subagent_context` 上下文工具。

## 系统要求

- 支持插件（bundle）的 DeepSeek Harness（DSH）桌面版。
- 预设依赖 DSH 内置的一系列 `@deepseek-ai/*` 组件（如 `dsh-agent-preset`、`dsh-persona`、`dsh-tool-subagent`、`dsh-token-meter` 等）；DSH 版本过旧时相关组件可能缺失或行为不一致。
- `get_subagent_context` **不依赖上下文洞察插件（`dsh-context`）**：未安装或未启用上下文洞察时也能完整返回使用率、压缩次数与预计压缩线。本插件也不内置网页端 `/context` 看板弹窗命令——`/context` 属于上下文洞察插件自带的浏览器界面；如果你仍想要那个弹窗看板，可自行安装上下文洞察插件，两者可同时使用、互不冲突。
- 终端工具按平台自动切换：Windows 上用 `pwsh`，其他平台用 `bash`。目前只在 Windows 桌面版上实际验证过，其他平台未实测。

## 安装方式（三种任选其一）

**一句话发给 agent 代装**（固定提示词，原样复制即可，链接指向本插件 README）：

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools/blob/main/dsh-manager-preset/README.md 并用官方插件安装工具按其中说明帮我安装并启用经理模式插件。
```

> 挑选建议：只想最快装上或网络不稳时，优先用方式一（npm）；不想加索引源、只想粘一个地址直装，选方式二；想先在「发现」页浏览、以后在 DSH 里点更新，选方式三。装好后在 DSH 里**新建会话**，到模式选择器里选「经理模式」即可使用。

### 方式一：npm 安装（推荐，网络不稳优先用）

1. 打开 DSH 的「插件」页，点「添加插件」。
2. 复制下面包名粘贴进去并安装（想固定版本可写 `dsh-manager-preset@0.2.0`）：

```text
dsh-manager-preset
```

3. 装好后新建会话，在模式（预设）选择器里选择「经理模式」。

> 刚发布后 npm 或网络若有短暂缓存延迟、暂时拉不到 0.2.0，可先用方式二（GitHub 子目录地址）或方式三（插件市场索引源）安装，稍后重试 npm。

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

3. 在「发现」页搜索「经理模式」或 `dsh-manager-preset`（当前索引版本 `0.2.0`），点击安装。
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

- 无参数，只读列出主智能体名下的子代理；每个子代理返回名字、运行 / 空闲状态、上下文使用率（已用 / 窗口）、已压缩次数、距上次活动的时长和当前预计自动压缩线；
- **内置计算，不读取任何第三方投影**：不再依赖 `sessionProjections` 或 `dsh-context` 的任何投影，也不调用模型、不修改会话；
- **已用 token**：当前在线（常驻）会话优先取 DSH 内置 `tokenMeter.contextPressure` 的压力 token；冷会话（非活跃、通过只读观察加载）或压力读数缺席时，直接折叠会话事件估算——包括工具定义 schema、系统提示词、用户消息、注入消息、助手消息与工具结果，并在发生 `surfaceOp.replace`、摘要压缩或工具结果裁剪（按 `shadowedSeqs`）时从当前 surface 中移除被替换部分，避免压缩后重复累计；
- **上下文窗口**：优先取会话 `request/context` 事件里的 `contextWindow`（热冷会话通用），缺席时退回 `tokenMeter` 提供的窗口；
- **输出预留**：取事件流中最近一次 `request/header.config.maxTokens`（冷会话也能直接读到，不再只依赖 `session.requestHeader()` 方法），其次尝试实时会话的请求头访问器；
- **预计自动压缩线**：按内置公式 `min(floor(上下文窗口 × 0.8), 上下文窗口 − 输出预留 − 65536)` 再除以窗口计算百分比（保留一位小数）。示例：窗口 `1,048,576` + 输出预留 `393,216` → **56.3%**；窗口 `1,048,576` + 输出预留 `256,000` → **69.3%**（人设给出的经验参考区间约为 **55%~70%**，具体数值以工具返回为准）；
- **已压缩次数**：会话事件中 `compaction/summary` 的次数（工具结果裁剪 `compaction/prune` 不计入压缩次数）；即使会话事件尚不足以算出窗口，也会保留已压缩次数与空闲时长，并始终释放只读观察句柄。

## 关闭与卸载

- **临时不用**：新建会话时不要再选「经理模式」即可；已经用经理模式创建的会话保持原样。
- **停用 / 卸载插件**：在 DSH 的「插件」页停用或卸载 `dsh-manager-preset`，或用 `plugin_manager` 执行 `remove_bundle`（目标 `dsh-manager-preset`）。停用或卸载后，「经理模式」预设不再可用。
- **修改配置后重载**：编辑 `cordis.patch.yml` 或 `context-tool.js` 后，用 `plugin_manager set_plugin target=include:preset-manager enabled=true`（或重载该 bundle）使其生效。

## 已知限制

1. **人设约束不是硬权限隔离**：经理模式保留 standard 预设的大部分工具能力（未挂载 `tool-subagent-fork`、`workflow-ptc`、`tool-workflow`，见「功能要点」），靠系统提示词要求主智能体优先委派、不亲自操作、不调用 `wait_agent`；并没有在工具层硬性移除或禁用读写、终端、`wait_agent` 等工具。
2. **只影响新会话**：修改或重载预设后，新会话才使用新版本；已存在的旧会话保持创建时的预设内容。
3. **模式、模型与推理等级靠提示词约束**：子代理白名单在工具配置层限制不能选 `manager`；其余“按任务选模式 / 显式传 `provider`、`model`、`reasoning_effort` / 复用还是换新”属于人设规则，不保证每次都被严格遵守。
4. **内置估算的精度边界**：冷会话或非压力读数缺席时的占用估算采用字符启发式（约 4 字符 1 token，加块/角色固定开销与图片网格估算），与模型真实分词结果存在偏差；在线会话取 `tokenMeter` 压力时更接近真实计量。压缩次数直接数 `compaction/summary` 事件，为精确计数。
5. **自动压缩线只是估算**：内置公式固定使用默认比例 0.8 与 65536 token 预留；若部署方修改过 `dsh-compaction-basic` 的比例、策略或输出上限配置，实际触发线可能与工具估算不同，以工具当前返回值及实际触发为准。工具也不读取第三方插件的自定义面板数据。
6. **平台验证范围有限**：终端工具虽按平台在 `pwsh` / `bash` 间切换，但只在 Windows 桌面版上验证过；其他平台和较旧 DSH 版本未实测。

## 许可与第三方致谢

- 本插件整体以 [MIT](../LICENSE) 许可开源。
- 内置上下文占用估算与预计压缩线公式在编写时参考了开源项目 **dsh-context（上下文洞察）** 的算法口径：
  - 作者：`bowenliang123`；源码仓库：`https://github.com/bowenliang123/dsh-context`；许可：**Apache License 2.0**（许可证全文见 `https://www.apache.org/licenses/LICENSE-2.0`）。
  - 说明：本仓库中的实现为按上述公式口径独立编写的 JavaScript 代码，未复制或导入 `dsh-context` 的源文件；相关归属与许可信息在此保留致谢。