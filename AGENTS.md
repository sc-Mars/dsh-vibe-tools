# AGENTS.md — dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。在本仓库动手前先读本文件。

## 仓库约定

- 一个子目录 = 一个插件 = 一个 bundle；**子目录名 = 包名 = 插件名**：全小写、短横线、`dsh-` 前缀（如 `dsh-autostart-win`）。
- 子目录根就是 bundle 根（`package.json` 含 `dsh.bundle.patch`），不要再套 `bundle/` 子层；保持平铺，不设分组目录。
- 根目录文件（`README.md`、`LICENSE`、`.gitignore`、`.gitattributes`、`index.json`、`AGENTS.md`）以及 `scripts/ci/`（仓库自检）、`scripts/release/`（发布命令包）、`.github/workflows/`（CI）由维护者统一维护；执行单个插件任务时只改自己的子目录。**例外**：单插件发版的执行 agent 可在任务写域明确包含时，更新根 `README.md` 的「最近更新」/「工具一览」中本插件的那一行，以及 `index.json` 中本插件的条目（不改其他插件，不改 README 方式四固定提示词，不改模板/脚本/工作流）。
- 不要把 `node_modules/`、日志、`runtime/`、`*.bak*` 提交进来；公开文件里不要出现个人绝对路径、内部项目名或内部任务编号。
- 插件运行期数据（缓存/状态/日志）写到 `~/.dsh` 下按插件建的目录，不写源码树。

## 开发与发布流程（开源目录是唯一源）

1. 直接在本仓库对应子目录开发；本机用 `plugin_manager install_bundle` 的 `link:<本地克隆路径>/<plugin>` 加载调试（开发前先卸载旧副本）。端到端验证通过才提交。
2. **发布**（统一用命令包 `scripts/release/release.mjs`，**默认 dry-run**，显式 `--apply` 才写文件/提交）：
   - `preflight --plugin <目录> --version <X.Y.Z>`：跑仓库自检、单测，核对 `package.json` / `CHANGELOG.md` / `index.json` / 根 `README.md` 版本一致，并确认目标 tag 未被占用；
   - `prepare --plugin <目录> --version <X.Y.Z> [--notes-file <md>] --apply`：升 `package.json` 的 `version`、在 `CHANGELOG.md` 顶部补版本段落、更新根 `README.md` 的「工具一览」版本列与「最近更新」栏（从新到旧、最多 5 条）；
   - `commit --plugin <目录> --version <X.Y.Z> [--message <msg>] --apply`：提交代码（`feat(<plugin>): …` / `fix(<plugin>): …` 或 `--message`）→ 在**代码提交**上打**附注 tag** `<plugin>-v<version>`（如 `dsh-autostart-win-v0.2.0`，严禁轻量 tag；tag 指向代码提交，不是 index 提交）→ 向根 `index.json` 的 `plugins[].versions[]` **末尾追加** `{version, publishTimestamp, source:{type:"git", url, commit, path}}`（`publishTimestamp` 取当前整数 Unix 秒、`source.commit` = 代码提交的 40 位小写 SHA、`source.path` = 子目录名）→ 另起提交 `chore: index.json 收录 <plugin> <version>`；默认只打印一次 `git push origin main --tags`（同时传 `--apply --push` 才执行推送）；
   - `verify --plugin <目录> [--version <X.Y.Z>]`：核对远端附注 tag 的 peeled commit 与 `index.json` 的 `source.commit` 一致、package/CHANGELOG/README/index 四处版本一致、npm registry 的 `versions[version]` / `dist-tags` / provenance；退出码 `0`=一致、`1`=不一致、`2`=外部状态待核实（如 npm 超时，状态 `unverified`）。
   - 逐条手工执行时也按同一顺序：`package.json` 升 `version` + `CHANGELOG.md` 补条目 + README 同步 → 代码 commit → 附注 tag → `index.json` 追加 → chore commit → **一次** `git push origin main --tags`。
3. **每次 push 前同步改根 `README.md`**：末尾「最近更新」栏顶部加一条（`- YYYY-MM-DD：一句话`，从新到旧，最多 5 条）；发版或插件状态变化时同步改「工具一览」的「状态 / 版本」列与顶部状态句。`check-readme-sync` 比对本次推送前后的「最近更新」文本——**修复性 push 也要再动一次该栏**，不能只改代码。
4. 已 push 的 tag / 已发布版本不改写：不 amend、不 force push；出问题发下一个 patch 版本，`index.json` 的 `versions` 末尾追加、旧条不动。
5. 每个插件首版发布后做一次公开源安装验证：「插件 → 发现」能搜到（索引约 10 分钟刷新）→ 卸载旧 link 副本 → 从索引源安装 → 新会话冒烟 → 结果记入发布记录或任务证据。只有从 Git 提交安装的副本支持原地「更新」。
6. **npm 发布由 CI 完成**（`.github/workflows/publish.yml`）：tag 推送（`*-v<X.Y.Z>`）或手动 `workflow_dispatch`（校验对应 tag 已存在并检出 peeled commit）双触发；`permissions` 只含 `id-token: write` + `contents: read`；先跑仓库门禁检查（自检 / 单测 / README 同步 / 入口 `node --check`），再在插件目录执行 `npm publish --provenance --access public` 走 **OIDC Trusted Publishing**；npm 已有该版本时**幂等跳过并复核**；**不做 GitHub Release**，不写仓库 commit/tag。本地与仓库都不得写入 `NPM_TOKEN` 等长效发布凭据。CI 内 npm 需 ≥ 11.5.1（workflow 会先升级 npm）。
7. **Trusted Publisher 一次性配置（维护者）**：首次发布前在 npmjs.com 对应包（或组织设置）的 Trusted Publisher 绑定 GitHub 仓库 `sc-Mars/dsh-vibe-tools` 与 workflow 文件名 `publish.yml`；若包尚未在 npm 存在，按 npm 现行规则先建包或配置 Trusted Publisher 入口。

## 版本

- 每个插件独立 SemVer（`major.minor.patch`）；`package.json`、`CHANGELOG.md`、`index.json` 三处版本号必须一致。
- 版本号与 tag 由维护者统一分配并登记，执行 agent 不要自行发明版本号；发版前先向维护者确认。

## 发布前检查

在仓库根一次跑完（Node ≥ 18，零依赖）：

```sh
node --check <plugin>/<入口>.js
node scripts/ci/check-plugins.mjs
node scripts/ci/check-readme-sync.mjs --before <推送前提交> --after HEAD
node --test scripts/ci/check-plugins.test.mjs scripts/ci/check-readme-sync.test.mjs scripts/release/release.test.mjs
node scripts/release/release.mjs preflight --plugin <plugin> --version <X.Y.Z>
```

- `check-plugins.mjs`：清单/包名/脱敏/版本/语法、根 `index.json` 与提交/tag/图标对齐（`--root <路径>` 可指向任意克隆；本机有 PowerShell 时一并解析 .ps1）。脱敏词表以 base64 内嵌（`PRIVATE_WORDS_B64`）：增删禁区词或任务号样式时改它并跑上面的单测，别把明文词表提交进仓库。
- `check-readme-sync.mjs`：README「最近更新」格式（1–5 条、从新到旧、位于文末）、工具表版本与 `package.json` 一致；带 `--before/--after` 时还检查本次区间改过「最近更新」。
- 每个 JS/MJS/CJS 入口过 `node --check`；`package.json` 可解析，`name` 与 `cordis.patch.yml` 的引用一致；不含个人绝对路径或内部信息；`git status` 只含自己该改的文件。
- CI：`.github/workflows/plugin-ci.yml` 在 push 到 `main` 与 PR 时跑同一脚本 + 单测 + README 同步校验，并在 Windows runner 上冒烟开机自启脚本（注册表写读删，仅 `CI=true` 时运行）；`.github/workflows/publish.yml` 负责 tag / 手动触发的 npm 发布。CI 是推送后报警、不是拦截；红了先修再推（记得按第 3 条再动「最近更新」）。
- 发布命令包 `scripts/release/release.mjs` 零第三方依赖（Node ≥ 18），只读写本仓库；不复制任何第三方代码。