# AGENTS.md — dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。在本仓库动手前先读本文件。

## 仓库约定

- 一个子目录 = 一个插件 = 一个 bundle；**子目录名 = 包名 = 插件名**：全小写、短横线、`dsh-` 前缀（如 `dsh-autostart`）。
- 子目录根就是 bundle 根（`package.json` 含 `dsh.bundle.patch`），不要再套 `bundle/` 子层；保持平铺，不设分组目录。
- 根目录文件（`README.md`、`LICENSE`、`.gitignore`、`.gitattributes`、`index.json`、`AGENTS.md`）由维护者统一维护；执行单个插件任务时只改自己的子目录。
- 不要把 `node_modules/`、日志、`runtime/`、`*.bak*` 提交进来；公开文件里不要出现个人绝对路径、内部项目名或内部任务编号。
- 插件运行期数据（缓存/状态/日志）写到 `~/.dsh` 下按插件建的目录，不写源码树。

## 开发与发布流程（开源目录是唯一源）

1. 直接在本仓库对应子目录开发；本机用 `plugin_manager install_bundle` 的 `link:D:/AACodeOpen/dsh-vibe-tools/<plugin>` 加载调试（开发前先卸载旧副本）。
2. 端到端验证通过后提交：升 `package.json` 的 `version`，在 `CHANGELOG.md` 补对应条目。
3. commit（`feat(<plugin>): …` / `fix(<plugin>): …`）→ 打带插件名的 tag：`<plugin>-v<version>`（如 `dsh-autostart-v0.1.0`）→ `git push origin main --tags`。
4. 更新根 `index.json`：写入该版本的 `version`、`publishTimestamp`（整数 Unix 秒）、`source.commit`（= 该版本代码所在 commit 的 40 位小写 SHA）、`source.path`（= 子目录名）→ 再 commit + push。
5. 插件市场索引缓存约 10 分钟，刷新「插件 → 发现」即可；只有从 Git 提交安装的副本支持原地「更新」。

## 版本

- 每个插件独立 SemVer（`major.minor.patch`）；`package.json`、`CHANGELOG.md`、`index.json` 三处版本号必须一致。
- 版本号与 tag 由维护者统一分配并登记，执行 agent 不要自行发明版本号；发版前先向维护者确认。

## 发布前检查

- `node --check` 通过每个 JS/MJS/CJS 入口；`package.json` 可解析，`name` 与 `cordis.patch.yml` 的引用一致。
- 不含个人绝对路径或内部信息；`git status` 只包含自己那个子目录的变更；不 amend、不 force push。