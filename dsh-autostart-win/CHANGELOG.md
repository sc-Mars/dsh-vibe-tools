# CHANGELOG — dsh-autostart-win

## 0.2.0 — 2026-12-25

- 包名、子目录名与插件名由 `dsh-autostart` 统一更名为 `dsh-autostart-win`（`dsh-autostart` 已被 npm 上他人占用），版本升至 0.2.0；`cordis.patch.yml` 行 id、`client.js` 模块 id / `ENTRY_ID` / `LOCALE_NS` / 设置行 id、日志前缀同步更新。
- 根 `index.json` 的条目改为 `dsh-autostart-win`，只保留新名下的版本；旧名 `dsh-autostart` 的 0.1.0 / 0.1.1 提交与 tag 保留在 Git 历史中。
- 已安装旧名副本（`dsh-autostart`）的机器需先卸载旧插件，再安装 `dsh-autostart-win`。

## 0.1.1 — 2026-12-25

- 修复 `scripts/enable-autostart.ps1` 在全新或精简的 Windows 用户配置下的报错：当前用户注册表里还没有 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 键时，先建键再写入启动项（原来直接 `Set-ItemProperty` 会以 “Cannot find path” 退出）。
- CI：去掉 Windows 冒烟测试里“先替脚本建好 Run 键”的临时绕过，改为直接回归缺键场景；缺键的 `-ExePath` 失败分支仍保持退出码 1 且不写注册表。

## 0.1.0 — 2026-12-24（开源首版）

- 包名由内部私有名称统一为公开包名 `dsh-autostart`，去掉私有标记，版本定稿为 `0.1.0`。
- 目录调整为标准公开 bundle 平铺结构（`package.json` 等位于子目录根），技术说明移至 `docs/bundle-README.md`。
- 清理文档与脚本中的本机私有路径：`scripts/enable-autostart.ps1` 支持 `-ExePath` 参数与常见安装目录自动探测。
- 补齐面向公众的安装（插件市场索引源 / 本地 link）、使用、关闭回退、卸载与已知限制说明；插件功能本身未改动。

## 历史预发布记录（0.1.0-dev）

### 2026-11-12（开关与宿主对齐）

- 自绘开关改为复制**宿主内置开关的真实样式**：`36×20`、`padding:2px`、`border-radius:999px`、
  16px 滑块、`translate(16px)`、关闭态轨道 `--dsw-alias-border-l3`、滑块 `--dsw-alias-switch-thumb`、
  开启态滑块 `--dsw-alias-label-primary-foreground`（依据 `app.asar` 内宿主开关 CSS `._switch_*` / `._thumb_*`）。
- 删除多余的状态行、`.dabs_state` 样式与 `enabled`/`disabled`/`loading` 三个语言键——内置布尔行只有标题+描述两行。

### 2026-11-12（安装后修正）

- **修正开关配色**：开启态原用 `--dsw-alias-interactive-primary`，该 token 在主题中不存在（`app.asar` 内 0 命中），
  导致开关打开后颜色不对。改用真实 token：`--dsw-alias-brand-primary`（开启轨道）、
  `--dsw-alias-bg-module-platform`（关闭轨道）；补 `:focus-visible` 焦点环。
- 安装与端到端验证记录：`install_bundle` → `application: applied` / `warnings: []`；
  `settings.general.item` 出现 `dsh-autostart`（order 14，active）；拨开开关后注册表出现
  `DeepSeek Harness = "<DeepSeek Harness.exe 实际路径>"`，profile patch 落 `mode: logon`。

### 2026-11-12

- 初版：在 DSH「设置 → 通用」增加「开机自启」一行开关。
- Host 半：`Config.mode`（`off` / `logon`，`volatile()` 免重载）在插件激活时与每次 Settings 写入后，
  把 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的 `DeepSeek Harness` 值对齐到偏好；
  自动按 `process.execPath` / `process.resourcesPath` 定位 `DeepSeek Harness.exe`，找不到时明确失败而非写错误路径。
- Client 半：注册 `settings.general.item`（id `dsh-autostart`，order 14，位于界面缩放之后、开发者工具之前），
  通过 `ctx.configForms` 读写同一配置，含 `role="switch"` / `aria-checked` 无障碍语义。
- 附赠免安装脚本 `scripts/`：开启/关闭登录启动项，带 BOM 的 UTF-8，自己双击即可，不依赖插件。
- 记录技术边界：桌面 profile 被 Electron 壳独占，登录前无法引导；SYSTEM 计划任务会破坏 `~/.dsh` 归属，故不采用。
