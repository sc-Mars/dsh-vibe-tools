# dsh-autostart-win 技术说明

> 对外使用说明见上级目录的 [`README.md`](../README.md)。

## 结构

本目录根即 bundle 根，不再嵌套 `bundle/` 子层：

| 文件 | 作用 |
|---|---|
| `package.json` | bundle 清单：`name` 为 `dsh-autostart-win`，`dsh.bundle.patch` 指向 `./cordis.patch.yml`；`dsh.client` 声明 Web 半区与注入顺序 |
| `cordis.patch.yml` | 插入一行 Host 插件，行 id 为 `dsh-autostart-win`，`name` 为包名 `dsh-autostart-win` |
| `index.js` | Host 半：`Config`（`mode` 偏好）+ Windows 启动项对齐逻辑 |
| `client.js` | Client 半：模块 id `dsh-autostart-win`，注册 `settings.general.item` 设置行 |
| `locale/{zh,en}.json` | 插件元信息（标题/描述），供插件管理页在不激活插件时读取 |
| `icon.svg` | 插件列表图标 |
| `README.md` | 面向公众的说明文档 |
| `docs/bundle-README.md` | 本技术说明 |
| `scripts/` | 免安装独立使用 PowerShell / cmd 脚本（不随 bundle 运行） |

## 数据流

```
用户拨动开关
   └─ client.js  ctx.configForms.get('dsh-autostart-win').set('mode', 'logon' | 'off')
        └─ Settings 服务写 profile 的 cordis.patch.yml（- id: dsh-autostart-win 的 config.mode）
             └─ 发出 settings/document-updated
                  └─ index.js  reconcile()：读 config.mode.get() → reg add / reg delete
                       └─ 注册表 HKCU\Software\Microsoft\Windows\CurrentVersion\Run 的 DeepSeek Harness 值
```

- `Config` 定义 `mode`（`off` 或 `logon`，默认 `off`），声明为 `.volatile()`：改动**不重载插件**，`apply` 不重跑，因此对齐动作依赖 `settings/document-updated` 事件触发；`app-boot/config-reload` 兜底一次强制对齐。
- 对齐动作串行执行并记录上次已应用模式：`mode` 未变化时跳过，避免无关设置写入触发重复注册表操作。
- `client.js` 中的 `ENTRY_ID` 为 `dsh-autostart-win`（对应 Host 行 id 与 `configForms` 命名空间），`LOCALE_NS` 为 `dsh-autostart-win/settings`，样式标签 `style.dataset.plugin` 为 `dsh-autostart-win`。
- 若注册表写入失败，`reconcile` 会清掉“已应用”标记，下一个设置事件会重试，并向 Host 日志输出 `[dsh-autostart-win] could not update the sign-in entry <reason>`。
- 关闭（`off`）时执行 `reg delete`：若值原本不存在，视为幂等成功（`changed: false`）。

## 主程序定位

按顺序尝试，取第一个存在的路径：

1. `process.execPath`（当它是 `*Harness*.exe`，即 Host 跑在 Electron 主进程里）；
2. `dirname(process.resourcesPath) + "\DeepSeek Harness.exe"`；
3. `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe`。

全部不存在时返回 `{ ok: false, reason: 'desktop-executable-not-found' }`，**不会**写入错误路径。`scripts/enable-autostart.ps1` 支持 `-ExePath` 显式指定路径，未指定时自动探测常见用户/系统安装目录。

## 已知限制

1. **只覆盖“登录后”启动**：登录前没有用户桌面，Electron 窗口无法显示，也不使用 SYSTEM 计划任务强行拉起。
2. **失败不可见于 UI**：Client 通过 `configForms` 只能读到偏好值，读不到 Host 侧注册表写入结果；写入失败只进 Host 日志。
3. **桌面 profile 专属**：在命令行 / headless 等没有桌面壳的 profile 里，第 1、2 项定位通常失败，第 3 项也可能不存在，此时会明确失败而不写入错误路径。

## 依赖与运行期数据

- 依赖声明在 `package.json` 的 `dependencies` 中：`@deepseek-ai/schemastery: ~3.18.5`。
- 通过插件市场 / Git 安装时由 DSH 包管理流程处理依赖；本地 `link:` 调试时需保证插件目录可解析到 `node_modules/`（公开 git 仓库不提交 `node_modules/`）。
- 运行期**无独立数据目录**：运行状态就是“注册表启动项 + profile 中的 `mode` 配置”，不向源码树写缓存、日志或状态文件。
