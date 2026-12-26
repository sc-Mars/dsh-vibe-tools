# Agent 代装说明（随仓库维护）

给收到用户「一句话代装」指令的 agent 阅读。版本、包名与安装地址如有变化，只更新本文件；用户手里的提示词和链接保持不变。

> 纯命令行读取提示：`blob` 链接返回 HTML 页面；若只有 `curl` / `fetch` 没有网页读取工具，可请求 `https://api.github.com/repos/sc-Mars/dsh-vibe-tools/contents/AGENT_INSTALL.md`（带请求头 `Accept: application/vnd.github.raw`）拿到本文纯文本。

## 怎么做

1. 优先用 DSH 自带的 `plugin_manager` 工具安装：`action` 填 `"install_bundle"`，`target` 填下表里的 **npm 包名**（网络更稳，优先）。安装过程中出现的确认弹窗由用户按正常流程处理。
2. 如果 npm 拉取失败（网络或源异常），把 `target` 换成下表里的 **GitHub 安装地址** 重试（需要能访问 GitHub）。
3. 如果当前环境没有 `plugin_manager` 工具：不要手改 profile 的 `package.json` 或 `cordis.patch.yml`，直接把下表对应地址发给用户，请其在 DSH「插件 → 添加插件」里粘贴安装。

## 当前可安装插件

| 插件 | npm 包名（优先 target） | GitHub 安装地址（备选 target） | 装好后怎么用 |
| --- | --- | --- | --- |
| 经理模式 | `dsh-manager-preset`（当前 0.2.0） | `github:sc-Mars/dsh-vibe-tools#path:/dsh-manager-preset` | 新建会话，在模式（预设）选择器里选「经理模式」 |
| 开机自启 | `dsh-autostart-win`（当前 0.2.0） | `github:sc-Mars/dsh-vibe-tools#path:/dsh-autostart-win` | 在「设置 → 通用」里打开开机自启开关 |

## 执行时注意

- 以 `plugin_manager` 返回结果里的 `application` 和 `nextStep` 为准：`applied` 表示已生效；其他值按 `nextStep` 照做或转告用户，不要提前宣称已装好可用。
- 遇到 `incompatible-version`（DSH 版本要求不满足）不要自行放行版本豁免，如实告诉用户所需版本。
- 已安装旧版本导致 `already-installed` 时，先告诉用户并确认后再移除旧副本重装，不要自行卸载覆盖。
