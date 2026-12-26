# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录就是一个可单独安装的 DSH 插件（bundle），**子目录名 = npm 包名**。

## 工具一览

| 工具 | 目录（= npm 包名） | 状态 / 版本 | 一句话说明 |
| --- | --- | --- | --- |
| 开机自启 | [`dsh-autostart-win/`](dsh-autostart-win/) | 已发布 v0.2.0 | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DeepSeek Harness |
| 经理模式 | [`dsh-manager-preset/`](dsh-manager-preset/) | 已发布 v0.2.0 | 新增「经理模式」智能体预设：主智能体只拆解、委派、验收与汇总，由子智能体动手执行 |
| 费用统计 | [`dsh-cost-lens/`](dsh-cost-lens/) | 已发布 v0.6.2 | 按 API 渠道统计 token 用量、按 DeepSeek 峰谷价估算费用；会话右上角实时显示花费 |
| AI 静默审查 | [`dsh-auto-review-unattended/`](dsh-auto-review-unattended/) | 整理中 | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 安装方式（四种任选其一）

- **方式一 · npm（推荐，网络不稳优先用）**：DSH「插件」页 →「添加插件」，粘贴上表对应的包名安装；固定版本写 `包名@版本号`（如 `dsh-autostart-win@0.2.0`）。
- **方式二 · GitHub 子目录地址**：同一入口粘贴 `github:sc-Mars/dsh-vibe-tools#path:/<目录>`（`<目录>` 取上表目录名；固定版本用 `github:sc-Mars/dsh-vibe-tools#<40位commit>&path:/<目录>`）。依赖能访问 GitHub，访问不稳时改用方式一。
- **方式三 · 插件市场索引源（一次添加，之后在「发现」页浏览安装与更新）**：DSH「插件 → 发现」→「添加索引源」，粘贴下面地址（「索引文件路径」「Git 引用」留空），然后在「发现」页搜工具名安装。刚发布搜不到时等约 10 分钟缓存刷新；同样依赖 GitHub。

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

- **方式四 · 一句话发给 agent 代装**：把下面这句**原样复制**发给 agent 即可，不用改任何字；agent 会按下方「Agent 代装指引」盘点并让你简单点选。

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools 中的「Agent 代装指引」章节，按其中说明帮我安装插件。
```

## Agent 代装指引

> 写给被「方式四」提示词指过来的 agent，随项目维护；用户手里的提示词保持不变。

1. **盘点库内并查本机已装**：读上方「工具一览」确认已发布的插件（「整理中」的未发布项不列作可装项），并用 `plugin_manager`（`action: "list_bundles"`）查用户本地已装插件与版本，标出未装 / 已装 / 已装旧版。
2. **前文提过不重问，问也只让用户轻选**：用户前文已明确说过要装哪个或哪几个的，直接执行不再问；没说清时才问。问的时候给出选项按钮（含「两个都装」等一键组合按钮，单选一次点击即可完成）并注明本地安装状态；环境不支持按钮就给 `1`、`2`、`a`（全装）这类单字符菜单，让用户只回一个字符。不要让用户打长句或手输包名。
3. **按官方工具安装**：用 `plugin_manager`（`action: "install_bundle"`），`target` 优先填包名（即上表目录名），失败换 `github:sc-Mars/dsh-vibe-tools#path:/<目录>`；无此工具就把地址发给用户请其在「插件 → 添加插件」粘贴，不手改配置文件。已装旧版需移除重装或遇 `incompatible-version` 时先说明并由用户确认；结果以返回的 `application` / `nextStep` 为准。
4. **装后只给精简指导，不盲目说重启**：对照该插件目录下的 `README.md` 给用户 1~3 条核心用法，用户追问细节再展开。`application` 为 `applied`（已热加载生效）或只需新建会话的不说「重启 DSH」，只有返回或文档明确要求重启时才说，并写清重启范围。

## 目录约定

- 一个子目录 = 一个独立工具；子目录名 = npm 包名（公开包名，不带内部 scope 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置、用法与限制见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-26：费用统计 v0.6.2：新增「隐藏渠道」（渠道旁点「隐藏」、面板底部点「恢复」）；dsh-cost-lens 同步发布 npm 0.6.2 与 GitHub 插件索引。
- 2026-12-26：费用统计 v0.6.1 开源发布为公开插件 dsh-cost-lens（GitHub 源码与插件索引已收录，npm 待发布）：按渠道统计 token 与峰谷费用、会话右上角实时估算（全 / 本会话 / 子代理）；数据目录改为 ~/.dsh/context-cost。
- 2026-12-26：根 README 精简去重：工具一览合并目录与包名，「代装清单」表删除（改用上表与目录约定推得），安装方式合并为 4 条短说明。
- 2026-12-26：README 方式四改为指向本文件「Agent 代装指引」章节的免改固定提示词（agent 盘点库内与本地已装后给按钮或单字符选择，前文提过不重问，装完只给精简指导且按热加载结果判断是否重启）。
- 2026-12-26：经理模式 v0.2.0 同步发布至 npm，npm、GitHub 插件索引与源码三渠道均为 0.2.0，README 安装说明同步更新。