# AGENTS.md — dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。在本仓库动手前先读本文件。

## 仓库约定

- 一个子目录 = 一个插件 = 一个 bundle；**子目录名 = 包名 = 插件名**：全小写、短横线、`dsh-` 前缀（如 `dsh-autostart-win`）。
- 子目录根就是 bundle 根（`package.json` 含 `dsh.bundle.patch`），不要再套 `bundle/` 子层；保持平铺，不设分组目录。
- 根目录文件（`README.md`、`AGENT_INSTALL.md`、`LICENSE`、`.gitignore`、`.gitattributes`、`index.json`、`AGENTS.md`）以及 `scripts/ci/`（仓库自检）、`.github/workflows/`（CI）由维护者统一维护；执行单个插件任务时只改自己的子目录。**例外**：单插件发版的执行 agent 可在任务写域明确包含时，更新根 `README.md` 的「最近更新」/本插件在工具表的那一行、`AGENT_INSTALL.md` 中本插件的版本与安装地址行，以及 `index.json` 中本插件的条目（不改其他插件，不改 README 方式四固定提示词，不改模板/脚本/工作流）。
- 不要把 `node_modules/`、日志、`runtime/`、`*.bak*` 提交进来；公开文件里不要出现个人绝对路径、内部项目名或内部任务编号。
- 插件运行期数据（缓存/状态/日志）写到 `~/.dsh` 下按插件建的目录，不写源码树。

## 开发与发布流程（开源目录是唯一源）

1. 直接在本仓库对应子目录开发；本机用 `plugin_manager install_bundle` 的 `link:<本地克隆路径>/<plugin>` 加载调试（开发前先卸载旧副本）。端到端验证通过才提交。
2. **发布**：`package.json` 升 `version` + `CHANGELOG.md` 补条目 → commit（`feat(<plugin>): …` / `fix(<plugin>): …`）→ 在该提交打附注 tag `<plugin>-v<version>`（如 `dsh-autostart-win-v0.2.0`；tag 指向代码提交，不是 index 提交）→ 更新根 `index.json`（`version`、`publishTimestamp` 取当前整数 Unix 秒、`source.commit` = 代码提交的 40 位小写 SHA、`source.path` = 子目录名）→ commit（`chore: index.json 收录 <plugin> <version>`）→ **一次** `git push origin main --tags`。
3. **每次 push 前同步改根 `README.md`**：末尾「最近更新」栏顶部加一条（`- YYYY-MM-DD：一句话`，从新到旧，最多 5 条）；发版或插件状态变化时同步改「工具一览」的「状态 / 版本」列与顶部状态句。`check-readme-sync` 比对本次推送前后的「最近更新」文本——**修复性 push 也要再动一次该栏**，不能只改代码。
4. 已 push 的 tag / 已发布版本不改写：不 amend、不 force push；出问题发下一个 patch 版本，`index.json` 的 `versions` 末尾追加、旧条不动。
5. 每个插件首版发布后做一次公开源安装验证：「插件 → 发现」能搜到（索引约 10 分钟刷新）→ 卸载旧 link 副本 → 从索引源安装 → 新会话冒烟 → 结果记入发布记录或任务证据。只有从 Git 提交安装的副本支持原地「更新」。

## 版本

- 每个插件独立 SemVer（`major.minor.patch`）；`package.json`、`CHANGELOG.md`、`index.json` 三处版本号必须一致。
- 版本号与 tag 由维护者统一分配并登记，执行 agent 不要自行发明版本号；发版前先向维护者确认。

## 发布前检查

在仓库根一次跑完（Node ≥ 18，零依赖）：

```sh
node --check <plugin>/<入口>.js
node scripts/ci/check-plugins.mjs
node scripts/ci/check-readme-sync.mjs --before <推送前提交> --after HEAD
node --test scripts/ci/check-plugins.test.mjs scripts/ci/check-readme-sync.test.mjs
```

- `check-plugins.mjs`：清单/包名/脱敏/版本/语法、根 `index.json` 与提交/tag/图标对齐（`--root <路径>` 可指向任意克隆；本机有 PowerShell 时一并解析 .ps1）。脱敏词表以 base64 内嵌（`PRIVATE_WORDS_B64`）：增删禁区词或任务号样式时改它并跑上面的单测，别把明文词表提交进仓库。
- `check-readme-sync.mjs`：README「最近更新」格式（1–5 条、从新到旧、位于文末）、工具表版本与 `package.json` 一致；带 `--before/--after` 时还检查本次区间改过「最近更新」。
- 每个 JS/MJS/CJS 入口过 `node --check`；`package.json` 可解析，`name` 与 `cordis.patch.yml` 的引用一致；不含个人绝对路径或内部信息；`git status` 只含自己该改的文件。
- CI：`.github/workflows/plugin-ci.yml` 在 push 到 `main` 与 PR 时跑同一脚本 + 单测 + README 同步校验，并在 Windows runner 上冒烟开机自启脚本（注册表写读删，仅 `CI=true` 时运行）。CI 是推送后报警、不是拦截；红了先修再推（记得按第 3 条再动「最近更新」）。