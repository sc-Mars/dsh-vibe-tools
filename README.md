# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录都是一个可以单独安装的 DSH 插件（bundle）。

> 已上线：开机自启 v0.2.0、经理模式 v0.1.0；费用统计、AI 静默审查整理中。

## 工具一览

| 工具 | 目录 | 状态 / 版本 | 一句话说明 |
| --- | --- | --- | --- |
| 开机自启 | [`dsh-autostart-win/`](dsh-autostart-win/) | 已发布 v0.2.0 | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DeepSeek Harness |
| 费用统计 | [`dsh-cost-panel/`](dsh-cost-panel/) | 整理中 | 按 API 渠道统计 token 用量、按 DeepSeek 峰谷价估算费用；会话右上角实时显示花费 |
| 经理模式 | [`dsh-manager-preset/`](dsh-manager-preset/) | 已发布 v0.1.0 | 新增「经理模式」智能体预设：主智能体只拆解、委派、验收与汇总，由子智能体动手执行 |
| AI 静默审查 | [`dsh-auto-review-unattended/`](dsh-auto-review-unattended/) | 整理中 | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 目录约定

- 一个子目录 = 一个独立工具；子目录名与包名一致（公开包名，不带内部 scope 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置与安装说明见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-25：开机自启统一更名为 dsh-autostart-win（v0.2.0），目录、包名、索引与 CI 同步更新；旧名 0.1.x 退出索引。
- 2026-12-25：经理模式 v0.1.0 开源首版发布（dsh-manager-preset），index.json 同步收录。
- 2026-12-25：CI 校验兼容预设类插件（`cordis.patch.yml` 可引用多个上游组件）；明确单插件发版可更新 README 对应条目与 index.json。
- 2026-12-25：README 新增「最近更新」栏与 CI 同步校验，工具表补上「状态 / 版本」列（开机自启 v0.1.1 已发布）。
- 2026-12-25：开机自启 v0.1.1 发布（修复缺 HKCU Run 键时无法写入启动项），index.json 同步收录。