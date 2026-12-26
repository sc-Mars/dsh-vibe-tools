# dsh-autostart-win — 开机自启

当前版本：**0.2.0**

为 DeepSeek Harness（DSH）Windows 桌面版提供「登录后自动启动」开关：在「设置 → 通用」里增加一行「开机自启」，打开后登录 Windows 即自动启动 DSH，关闭则取消。

## 适用系统

- **仅支持 Windows**（Windows 10 / 11，64 位桌面环境）。
- 适用于 DSH 桌面版（Electron 桌面壳管理的 `desktop` profile，带 Web 设置页）；不支持 macOS / Linux，也不适用于无桌面壳的命令行 profile。

## 安装方式（三种任选其一）

**一句话发给 agent 代装**（固定提示词，原样复制即可，链接指向本插件 README）：

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools/blob/main/dsh-autostart-win/README.md 并用官方插件安装工具按其中说明帮我安装并启用开机自启插件。
```

> 挑选建议：只想最快装上或网络不稳时，优先用方式一（npm）；不想加索引源、只想粘一个地址直装，选方式二；想先在「发现」页浏览、以后在 DSH 里点更新，选方式三。三种方式装完都在「设置 → 通用 → 开机自启」里使用。

### 方式一：npm 安装（推荐，网络不稳优先用）

1. 打开 DSH 的「插件」页，点「添加插件」。
2. 复制下面包名粘贴进去并安装（想固定版本可写 `dsh-autostart-win@0.2.0`）：

```text
dsh-autostart-win
```

3. 装好后到「设置 → 通用 → 开机自启」打开开关（默认关闭）。

### 方式二：GitHub 子目录地址（复制粘贴即从 GitHub 下载）

在 DSH 的「插件」页点「添加插件」，复制下面完整地址粘贴即可，DSH 会直接从 GitHub 下载：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-autostart-win
```

> 默认取 `main` 分支最新提交；需要固定版本时可用 `github:sc-Mars/dsh-vibe-tools#<40位commit>&path:/dsh-autostart-win`。这种方式依赖能访问 GitHub，网络不稳时优先用方式一（npm）。

### 方式三：插件市场索引源（一次添加，之后在「发现」页浏览安装）

1. 打开 DSH 的「插件 → 发现」。
2. 点击「添加索引源」，复制下面地址粘贴进去（「索引文件路径」「Git 引用」留空）：

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

3. 在「发现」页搜索「开机自启」或 `dsh-autostart-win`（当前版本 `0.2.0`），点击安装。
4. 刚发布如果搜不到，可稍等约 10 分钟后刷新「发现」页（索引缓存约 10 分钟）；从 Git 来源安装的副本可在 DSH 里原地「更新」。

### 方式四：本地 link（开发调试）

先克隆公开仓库：

```
git clone https://github.com/sc-Mars/dsh-vibe-tools.git
```

再通过 DSH 自带的 `plugin_manager` 工具以 link 方式安装（`<本地克隆路径>` 换成你机器上的实际目录，不要在 profile 目录里手工运行 pnpm）：

```
plugin_manager install_bundle  target = "link:<本地克隆路径>/dsh-autostart-win"
```

注意：本地 link 方式下，Node 需要从插件目录向上找到依赖 `@deepseek-ai/schemastery`；仓库不提交 `node_modules/`，本地调试前请先在插件目录安装好依赖（如 `pnpm install --prod` 或使用包管理器构建后的产物）。切换 link 路径前先卸载旧副本。修改 `client.js` 可即时热更新，`index.js` 改动需重启 DSH 生效。

## 使用位置

**设置 → 通用 → 开机自启**（位于界面缩放与开发者工具之间）。

默认状态为关闭（`mode: off`）。拨动开关后立即保存偏好，无需重载插件。

## 实际行为

- 开启时：写入当前用户的注册表启动项

  ```
  键：HKCU\Software\Microsoft\Windows\CurrentVersion\Run
  值名：DeepSeek Harness
  类型：REG_SZ
  内容："C:\...\DeepSeek Harness.exe"（带引号的实际主程序绝对路径）
  ```

- 关闭时：删除上述 `DeepSeek Harness` 值（若原本不存在则视为已满足，不报错）。
- 插件每次激活时以及收到设置变更事件时，会把该启动项与当前保存的 `mode` 偏好对齐一次。
- 主程序路径按以下顺序定位，取第一个真实存在的文件：
  1. `process.execPath`（当前进程本身就是 `*Harness*.exe`）；
  2. `process.resourcesPath` 上一级的 `DeepSeek Harness.exe`；
  3. `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`。
  三处都找不到时不写启动项，并在 Host 日志记录 `desktop-executable-not-found`。
- 安全边界：只改当前用户（HKCU）的这一处启动项，不需要管理员权限；不写 HKLM、不建计划任务、不改系统服务、不改 UAC 或自动登录设置；不读取或修改会话数据；全程离线，只调用本机 `reg.exe`。

## 关闭、回退与卸载

- **临时关闭**：在「设置 → 通用 → 开机自启」关闭开关，或在 Windows「任务管理器 → 启动」里把 `DeepSeek Harness` 禁用。
- **卸载插件**：建议先关闭开关，再到「插件」页卸载（或用 `plugin_manager` 执行 `remove_bundle`，目标 `dsh-autostart-win`）。若未关开关就直接卸载，注册表里的启动项可能仍会保留，可用下面的命令或脚本清理。
- **不装插件直接管理启动项**（仓库内脚本）：
  - 双击 `scripts/开启开机自启.cmd`：开启登录自启。默认自动查找常见安装目录，也可在 PowerShell 里指定路径：
    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\enable-autostart.ps1 -ExePath "C:\你的安装目录\DeepSeek Harness.exe"
    ```
  - 双击 `scripts/关闭开机自启.cmd`：关闭登录自启。
  - 也可直接执行命令：
    ```
    reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "DeepSeek Harness" /f
    ```

## 已知限制

1. **只能做到“登录 Windows 后启动”**，不能做到未登录前启动。Windows 登录前没有用户桌面，Electron 窗口无法显示；强行用 SYSTEM 计划任务在登录前拉起桌面应用，还可能以 SYSTEM 身份写入配置目录（`~/.dsh`），改变文件归属导致桌面端后续读写异常，因此本插件刻意不采用这种方式。需要无人值守开机即用，可配合 Windows 自动登录使用。
2. **写入失败暂不在设置行内提示**：开关反映的是已保存的偏好值；如果注册表写入失败（例如主程序路径未找到），失败原因只输出到 Host 日志，下次设置事件或重载时会重试。
3. **非桌面环境会明确失败**：在没有桌面壳的 profile 中，主程序自动定位通常找不到可执行文件，插件不会写入猜测出来的错误路径。

## 开发说明

- bundle 结构、数据流与依赖说明：[`docs/bundle-README.md`](docs/bundle-README.md)
- 变更记录：[`CHANGELOG.md`](CHANGELOG.md)
- 静态语法自检：

  ```
  node --check index.js
  node --check client.js
  ```

- 目录约定：本子目录根就是 DSH bundle 根（`package.json` 的 `dsh.bundle.patch` 指向 `./cordis.patch.yml`），包名、插件名与目录名统一为 `dsh-autostart-win`。
