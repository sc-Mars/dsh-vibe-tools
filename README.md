# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录都是一个可以单独安装的 DSH 插件（bundle）。

> 已上线：开机自启 v0.2.0（npm 与插件索引均已发布）、经理模式 v0.2.0（GitHub 插件索引与源码已发布；npm 尚未同步，当前为 0.1.0；v0.2.0 内置上下文估算、不再依赖上下文洞察）；费用统计、AI 静默审查整理中。

## 工具一览

| 工具 | 目录 | 状态 / 版本 | 一句话说明 |
| --- | --- | --- | --- |
| 开机自启 | [`dsh-autostart-win/`](dsh-autostart-win/) | 已发布 v0.2.0 | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DeepSeek Harness |
| 费用统计 | [`dsh-cost-panel/`](dsh-cost-panel/) | 整理中 | 按 API 渠道统计 token 用量、按 DeepSeek 峰谷价估算费用；会话右上角实时显示花费 |
| 经理模式 | [`dsh-manager-preset/`](dsh-manager-preset/) | 已发布 v0.2.0 | 新增「经理模式」智能体预设：主智能体只拆解、委派、验收与汇总，由子智能体动手执行 |
| AI 静默审查 | [`dsh-auto-review-unattended/`](dsh-auto-review-unattended/) | 整理中 | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 安装方式（三种任选其一）

先打开 DSH 的「插件」页，下面三种方式挑顺手的即可；装完回到「插件」页确认已启用。

- **只想最快装上 / 网络不稳** → 用方式一（npm），优先推荐。
- **不想加索引源、只想粘一个地址直装** → 用方式二（GitHub 子目录地址）。
- **想先在「发现」页逛一逛、以后在 DSH 里点更新** → 用方式三（插件市场索引源）。

### 方式一：npm 安装（推荐，网络不稳优先用）

最省事：不用加索引源，也不依赖能连上 GitHub。

1. 在 DSH「插件」页点「添加插件」。
2. 复制下面对应工具的包名粘贴进去，点安装（想固定版本可加 `@版本号`，如 `dsh-autostart-win@0.2.0`）。

**开机自启**（当前 v0.2.0）

```text
dsh-autostart-win
```

**经理模式**（当前 v0.1.2）

```text
dsh-manager-preset
```

> 提示：npm 走公共 npm 源，通常最稳；如果所在网络或代理导致 npm 拉取失败，再换方式二或方式三试试。
>
> 经理模式若 npm 上暂未出现 0.1.2（维护者尚未同步发布），可先用方式二或方式三安装。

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

## 目录约定

- 一个子目录 = 一个独立工具；子目录名与包名一致（公开包名，不带内部 scope 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置与安装说明见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-26：经理模式 v0.2.0：get_subagent_context 改为内置计算上下文占用与预计压缩线（人设参考区间约 55%~70%），不再依赖上下文洞察插件。
- 2026-12-26：经理模式 v0.1.2 修正 v0.1.1：恢复依赖上下文洞察（dsh-context）的 contextTimeline，缺插件时提示安装；恢复人设实测经验数字（压缩线约 56.3% 等）；保留 #3 文档澄清。
- 2026-12-25：README 新增三种安装方式速查（npm 包名 / GitHub 子目录地址 / 插件索引源，均带一键复制块与选型提示）；经理模式 0.1.0 已发布 npm，各插件 README 同步更新安装说明。
- 2026-12-25：AGENTS.md 收紧发布规范：补发版自检命令、tag 指向代码提交、CI 红了也要再改「最近更新」、首版发布后做安装验证。
- 2026-12-25：经理模式 README 许可链接改指仓库根 LICENSE，package.json 补文件尾换行。