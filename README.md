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

把下面这段话原样发给 DSH 里的智能体（也可以发给其他能读写网页并操作本机的 agent）即可，安装弹窗正常点确认：

```text
请阅读 https://raw.githubusercontent.com/sc-Mars/dsh-vibe-tools/main/AGENT_INSTALL.md 并按其中的最新说明，用官方插件安装工具帮我安装并启用经理模式（包名 dsh-manager-preset），装好后告诉我怎么使用。
```

- 这句话和链接是固定通用文案：要装「开机自启」时，只把「经理模式（包名 `dsh-manager-preset`）」换成「开机自启（包名 `dsh-autostart-win`）」即可，其余一个字不用改。
- 版本号、npm 与 GitHub 备选源、具体调用方式都维护在链接指向的 `AGENT_INSTALL.md` 里（随本仓库更新，agent 可直接在线读取纯文本；仓库内文件见 [AGENT_INSTALL.md](AGENT_INSTALL.md)）。若链接网络访问不畅，把文中备选安装地址直接粘贴到「插件 → 添加插件」即可。

## 目录约定

- 一个子目录 = 一个独立工具；子目录名与包名一致（公开包名，不带内部 scope 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置与安装说明见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-26：README 新增方式四「一句话发给 agent 代装」固定通用文案，新增随项目维护的 AGENT_INSTALL.md（纯文本链接供 agent 在线读取版本与安装源）。
- 2026-12-26：经理模式 v0.2.0 同步发布至 npm，npm、GitHub 插件索引与源码三渠道均为 0.2.0，README 安装说明同步更新。
- 2026-12-26：经理模式 v0.2.0：get_subagent_context 改为内置计算上下文占用与预计压缩线（人设参考区间约 55%~70%），不再依赖上下文洞察插件。
- 2026-12-26：经理模式 v0.1.2 修正 v0.1.1：恢复依赖上下文洞察（dsh-context）的 contextTimeline，缺插件时提示安装；恢复人设实测经验数字（压缩线约 56.3% 等）；保留 #3 文档澄清。
- 2026-12-25：README 新增三种安装方式速查（npm 包名 / GitHub 子目录地址 / 插件索引源，均带一键复制块与选型提示）；经理模式 0.1.0 已发布 npm，各插件 README 同步更新安装说明。