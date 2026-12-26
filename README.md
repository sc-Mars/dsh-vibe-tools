# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录都是一个可以单独安装的 DSH 插件（bundle）。

> 已上线：开机自启 v0.2.0（npm 与插件索引均已发布）、经理模式 v0.2.0（npm、插件索引与源码均已发布；内置上下文估算、不再依赖上下文洞察）；费用统计、AI 静默审查整理中。

## 工具一览

| 工具 | 目录 | 状态 / 版本 | 一句话说明 |
| --- | --- | --- | --- |
| 开机自启 | [`dsh-autostart-win/`](dsh-autostart-win/) | 已发布 v0.2.0 | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DeepSeek Harness |
| 费用统计 | [`dsh-cost-panel/`](dsh-cost-panel/) | 整理中 | 按 API 渠道统计 token 用量、按 DeepSeek 峰谷价估算费用；会话右上角实时显示花费 |
| 经理模式 | [`dsh-manager-preset/`](dsh-manager-preset/) | 已发布 v0.2.0 | 新增「经理模式」智能体预设：主智能体只拆解、委派、验收与汇总，由子智能体动手执行 |
| AI 静默审查 | [`dsh-auto-review-unattended/`](dsh-auto-review-unattended/) | 整理中 | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 安装方式（四种任选其一）

下面几种方式挑顺手的即可；前三者在 DSH「插件」页手动操作，方式四直接交给 agent 代装。

- **只想最快装上 / 网络不稳** → 用方式一（npm），优先推荐。
- **不想加索引源、只想粘一个地址直装** → 用方式二（GitHub 子目录地址）。
- **想先在「发现」页逛一逛、以后在 DSH 里点更新** → 用方式三（插件市场索引源）。
- **不想找按钮，直接让 agent 帮我装** → 用方式四（一句话发给 agent）。

### 方式一：npm 安装（推荐，网络不稳优先用）

最省事：不用加索引源，也不依赖能连上 GitHub。

1. 在 DSH「插件」页点「添加插件」。
2. 复制下面对应工具的包名粘贴进去，点安装（想固定版本可加 `@版本号`，如 `dsh-autostart-win@0.2.0`）。

**开机自启**（当前 v0.2.0）

```text
dsh-autostart-win
```

**经理模式**（当前 v0.2.0）

```text
dsh-manager-preset
```

> 提示：npm 走公共 npm 源，通常最稳；如果所在网络或代理导致 npm 拉取失败，再换方式二或方式三试试。

### 方式二：GitHub 子目录地址（复制粘贴即从 GitHub 下载）

1. 在 DSH「插件」页点「添加插件」。
2. 复制下面要装工具的完整地址粘贴进去，DSH 会直接从 GitHub 下载安装。

**开机自启**

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-autostart-win
```

**经理模式**

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-manager-preset
```

> 说明：默认取 `main` 分支最新提交；需要固定版本时可用 `github:sc-Mars/dsh-vibe-tools#<40位commit>&path:/<目录>`。这种方式依赖能访问 GitHub；网络不稳时优先用方式一（npm）。

### 方式三：插件市场索引源（一次添加，之后在「发现」页浏览安装）

适合想先看说明再装、或以后在 DSH 里直接查看版本并更新的用户。

1. 打开 DSH 的「插件 → 发现」，点「添加索引源」。
2. 复制下面地址粘贴进去，「索引文件路径」「Git 引用」都留空：

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

3. 在「发现」页搜索「开机自启」「经理模式」或对应包名，点进卡片安装即可。
   - 刚发布如果搜不到，等约 10 分钟让索引缓存刷新后再刷新「发现」页。
   - 从 Git 来源安装的副本支持在 DSH 里原地「更新」。
   - 索引源读取同样依赖 GitHub，访问不畅时改用方式一（npm）。

### 方式四：一句话发给 agent 代装（固定通用文案）

把下面这句话**原样复制**发给 agent 即可，不用改任何字。链接就是本仓库首页（直接展示本 README），agent 读到下面的「Agent 代装指引」后会自己盘点并让你简单点选。

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools 中的「Agent 代装指引」章节，按其中说明帮我安装插件。
```

## Agent 代装指引

> 写给被「方式四」提示词指过来的 agent，随项目维护；用户手里的提示词保持不变。

1. **盘点库内并查本机已装**：读上方「工具一览」确认已发布的插件（「整理中」或仅占位的未发布项不列作可装项），并用 `plugin_manager`（`action: "list_bundles"`）查用户本地已装插件与版本，标出未装 / 已装 / 已装旧版。
2. **前文提过不重问，问也只让用户轻选**：用户前文已明确说过要装哪个或哪几个的，直接执行不再问；没说清时才问。问的时候给出选项按钮（含「两个都装」等一键组合按钮，单选一次点击即可完成）并注明本地安装状态；环境不支持按钮就给 `1`、`2`、`a`（全装）这类单字符菜单，让用户只回一个字符。不要让用户打长句或手输包名。
3. **按官方工具安装**：用 `plugin_manager`（`action: "install_bundle"`），`target` 优先填下表 npm 包名、失败换 GitHub 地址；无此工具就把地址发给用户请其在「插件 → 添加插件」粘贴，不手改配置文件。已装旧版需移除重装或遇 `incompatible-version` 时先说明并由用户确认；结果以返回的 `application` / `nextStep` 为准。
4. **装后只给精简指导，不盲目说重启**：对照插件子目录 README 给用户 1~3 条核心用法，用户追问细节再展开。`application` 为 `applied`（已热加载生效）或只需新建会话的不说「重启 DSH」，只有返回或文档明确要求重启时才说，并写清重启范围。

### 代装清单（随项目维护）

| 插件（中文名 / 包名） | npm 包名（优先 target） | GitHub 安装地址（备选 target） | 使用说明文档 |
| --- | --- | --- | --- |
| 经理模式（`dsh-manager-preset`） | `dsh-manager-preset` | `github:sc-Mars/dsh-vibe-tools#path:/dsh-manager-preset` | `dsh-manager-preset/README.md` |
| 开机自启（`dsh-autostart-win`） | `dsh-autostart-win` | `github:sc-Mars/dsh-vibe-tools#path:/dsh-autostart-win` | `dsh-autostart-win/README.md` |

## 目录约定

- 一个子目录 = 一个独立工具；子目录名与包名一致（公开包名，不带内部 scope 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置与安装说明见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-26：README 方式四改为指向本文件「Agent 代装指引」章节的免改固定提示词（agent 盘点库内与本地已装后给按钮或单字符选择，前文提过不重问，装完只给精简指导且按热加载结果判断是否重启）。
- 2026-12-26：经理模式 v0.2.0 同步发布至 npm，npm、GitHub 插件索引与源码三渠道均为 0.2.0，README 安装说明同步更新。
- 2026-12-26：经理模式 v0.2.0：get_subagent_context 改为内置计算上下文占用与预计压缩线（人设参考区间约 55%~70%），不再依赖上下文洞察插件。
- 2026-12-26：经理模式 v0.1.2 修正 v0.1.1：恢复依赖上下文洞察（dsh-context）的 contextTimeline，缺插件时提示安装；恢复人设实测经验数字（压缩线约 56.3% 等）；保留 #3 文档澄清。
- 2026-12-25：README 新增三种安装方式速查（npm 包名 / GitHub 子目录地址 / 插件索引源，均带一键复制块与选型提示）；经理模式 0.1.0 已发布 npm，各插件 README 同步更新安装说明。