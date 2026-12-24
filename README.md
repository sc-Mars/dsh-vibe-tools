# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录都是一个可以单独安装的 DSH 插件（bundle）。

> 首批四个工具正在整理中：目录与源码已就位，逐项整理与文档完善后发布。

## 工具一览

| 工具 | 目录 | 一句话说明 |
| --- | --- | --- |
| 开机自启 | [`dsh-autostart/`](dsh-autostart/) | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DeepSeek Harness |
| 费用统计 | [`context-cost-panel/`](context-cost-panel/) | 按 API 渠道统计 token 用量、按 DeepSeek 峰谷价估算费用；会话右上角实时显示花费 |
| 经理模式 | [`dsh-manager-preset/`](dsh-manager-preset/) | 新增「经理模式」智能体预设：主智能体只拆解、委派、验收与汇总，由子智能体动手执行 |
| AI 静默审查 | [`dsh-auto-review-unattended/`](dsh-auto-review-unattended/) | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 目录约定

- 一个子目录 = 一个独立工具；子目录名与包名一致（去掉 `@local/` 前缀）。
- 每个子目录的根就是 DSH bundle 根（`package.json` 带 `dsh.bundle.patch`），安装时填这一级地址即可。
- 各工具的配置与安装说明见各自目录下的 `README.md`。

## 许可

[MIT](LICENSE)