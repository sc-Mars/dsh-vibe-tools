# dsh-vibe-tools

DeepSeek Harness（DSH）插件与小工具集合。每个子目录都是一个可单独安装的插件，**子目录名 = npm 包名**。

> **怎么装最省事**：直接用「方式一 · agent 代装」，复制一句话发给 DSH 里的智能体。想自己在界面操作，用「方式二 · 手动安装」；想订阅本库后统一浏览挑选，用「方式三 · 一键订阅本库所有插件」。

## 工具一览

| 工具 | 目录（= npm 包名） | 状态 / 版本 | 一句话说明 |
| --- | --- | --- | --- |
| 开机自启 | [`dsh-autostart-win`](dsh-autostart-win/) | npm / GitHub 已发布 v0.2.0 | 在「设置 → 通用」里放一个开关：登录 Windows 后自动打开 DSH（仅 Windows） |
| 经理模式 | [`dsh-manager-preset`](dsh-manager-preset/) | npm / GitHub 已发布 v0.3.1 | 主智能体只拆解、委派、验收与汇总；内置可独立启停的高级模式「秘书模式」 |
| 费用统计 | [`dsh-cost-lens`](dsh-cost-lens/) | npm / GitHub 已发布 v0.6.2 | 按 API 渠道统计 token 用量与峰谷费用、支持隐藏渠道，会话右上角实时显示 |
| AI 静默审查 | [`dsh-auto-review-unattended`](dsh-auto-review-unattended/) | 整理中（暂不可安装） | 无人值守版 AI 工具审查：不弹人工审批窗，白名单 / 硬拒 / 审计可配 |

## 安装方式（三种任选其一）

方式一交给 agent 代装；方式二在「添加插件」里手动粘贴安装；方式三先订阅本库索引，再在列表里手动挑选安装。**下面给出的包名和地址都是完整内容，直接复制粘贴即可。**

### 方式一：一句话发给 agent 代装（推荐，最省事）

把下面这句话**原样复制**发给 DSH 里的智能体，一个字都不用改：

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools 中的「Agent 代装指引」章节，按其中说明帮我安装插件。
```

agent 会先盘点本仓库插件和你本机已装的版本，再给你按钮或单字符选项点选；你前面已经说过要装哪个的，它会直接装，不重复追问。

### 方式二：手动安装（在「添加插件」里填 npm 包名或 GitHub 地址）

1. 打开 DSH 的「插件」页，点击右上角「+ 添加插件」。
2. 找到想装的插件，**下面两种内容任选一种**复制粘贴进输入框，点「安装」：
   - **npm 包名**（优先推荐）：走 npm 源，网络更稳；默认装最新版，固定版本可写完整形式如 `dsh-autostart-win@0.2.0`。安装源保持默认即可，网络不稳时可选下拉框里的「中国大陆镜像源」。
   - **GitHub 地址**：直接从 GitHub 子目录下载，默认取 `main` 最新提交，需要能正常访问 GitHub。

**开机自启**

npm 包名：

```text
dsh-autostart-win
```

GitHub 地址：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-autostart-win
```

**经理模式**

npm 包名：

```text
dsh-manager-preset
```

GitHub 地址：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-manager-preset
```

**费用统计**

npm 包名：

```text
dsh-cost-lens
```

GitHub 地址：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-cost-lens
```

> AI 静默审查还在整理中，暂不可安装，所以上面不提供它的安装内容。

### 方式三：一键订阅本库所有插件（先开启「自定义插件索引」，再手动添加插件）

适合想一次订阅本库、之后在「发现」页统一浏览和安装本库插件的用户。**「自定义插件索引」是 DSH 内置插件，默认关闭，需先手动打开。**

1. **开启内置索引插件**：打开 DSH 的「插件」页，在「实验性插件」区域找到「自定义插件索引」，打开它的开关。开启后，「插件」页顶部会出现「发现」标签页。
2. **添加本库索引源（订阅只需这一次）**：进入「发现」标签页，点击「添加索引源」，粘贴下面地址并添加（「索引文件路径」「Git 引用」两栏都留空，默认读取仓库根目录的 `index.json`）：

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

3. **手动挑选安装插件**：添加后在「发现」页选中本库索引（左侧索引菜单可切换），就能看到本库已收录的「开机自启」「经理模式」「费用统计」，逐个点击「安装」并确认即可，不会未经确认自动全装。

> - 订阅只针对当前 DSH profile 生效；关闭「自定义插件索引」开关会收起「发现」页，但已保存的索引源不会丢。
> - 索引源读取依赖 GitHub，刚发布如果暂时搜不到，等约 10 分钟缓存刷新后点「刷新」。
> - 从索引源以 Git 方式安装的插件支持在「发现」页原地更新；访问 GitHub 不畅时，装单个插件可改用方式二填 npm 包名。

## Agent 代装指引

> 供「方式一」提示词指过来的 agent 阅读；随本文件「工具一览」同步维护，用户手里的提示词保持不变。

1. **确认可装项并查本地已装**
   - 插件清单只认上方「工具一览」：链接文字即目录名，也等于 npm 包名；`<目录>/README.md` 是该插件的使用文档。
   - 只把状态列标明「npm 已发布」或「GitHub 已发布」的插件列为可装项；「整理中」或未发布渠道严格按状态列标注执行。
   - 调用 `plugin_manager`（`action: "list_bundles"`）查询本机已装插件与版本，给候选标出「未装 / 已装 / 已装旧版」。
2. **前文提过不重问；要问就只让用户轻选**
   - 用户前文已明确要装哪个或哪几个，直接执行，不再询问。
   - 未指明时才列出可装项与本地状态供选择：环境支持按钮就给一键选项（含「全部安装」及必要组合按钮）；不支持按钮就给 `1`、`2`、`a`（全装）这类单字符菜单。不要让用户手输长句或包名。
3. **用官方工具安装，失败再换源**
   - 有 `plugin_manager` 时调用 `install_bundle`：`target` 对「npm 已发布」的插件优先填 npm 包名；npm 拉取失败、或该插件仅 GitHub 已发布时，填 `github:sc-Mars/dsh-vibe-tools#path:/<目录>`（`<目录>` 取工具表目录名）。
   - 当前环境没有 `plugin_manager`：把对应的完整 npm 包名或 GitHub 地址发给用户，请其在「插件 → 添加插件」粘贴；不要手改 profile 配置文件。
   - 已装旧版需移除重装、或返回 `incompatible-version` 时，先说明影响并由用户确认，不自行覆盖或放行版本豁免。安装结果以返回的 `application` / `nextStep` 为准。
4. **装后给精简用法，不盲目让重启**
   - 对照该插件目录下的 `README.md` 给用户 1–3 条核心用法（例如装后去哪里打开开关、是否新建会话），用户追问细节再展开。
   - `application` 为 `applied` 或只需新建会话时，不要说「重启 DSH」；只有返回的 `nextStep` 或插件文档明确要求时才提示重启，并写清重启范围。

## 目录约定

- 一个子目录 = 一个独立插件 bundle；子目录根直接包含 `package.json`（带 `dsh.bundle.patch`）与 `cordis.patch.yml`，安装地址指到这一级。
- 各插件的配置项、限制与详细说明见各自子目录的 `README.md`；开发、发版与仓库自检规则见 [`AGENTS.md`](AGENTS.md)。

## 发布与维护（维护者）

发版统一走命令包 `scripts/release/release.mjs`（零第三方依赖，Node ≥ 18；**默认 dry-run**，显式 `--apply` 才写文件/提交）：

```sh
# 1. 发布前检查（仓库自检 / 单测 / 四处版本一致 / 目标 tag 未占用）
node scripts/release/release.mjs preflight --plugin dsh-cost-lens --version 0.6.3

# 2. 升 package.json、补 CHANGELOG、更新根 README（先看 diff 再加 --apply）
node scripts/release/release.mjs prepare --plugin dsh-cost-lens --version 0.6.3 --notes-file notes.md

# 3. 提交代码 → 在代码提交上打附注 tag → 追加 index.json → chore 提交（默认只打印一次 push 命令）
node scripts/release/release.mjs commit --plugin dsh-cost-lens --version 0.6.3 --apply
git push origin main --tags

# 4. 发布后核对（远端 tag peeled commit / index / README / npm 与 provenance；2 = 外部待核实）
node scripts/release/release.mjs verify --plugin dsh-cost-lens --version 0.6.3
```

- tag 固定为 `<插件目录>-v<X.Y.Z>` 的**附注 tag**，指向代码提交；`index.json` 的 `plugins[].versions[]` 只追加不覆盖旧版本条，收录提交另起 `chore: index.json 收录 <plugin> <version>`。
- npm 发布由 [`.github/workflows/publish.yml`](.github/workflows/publish.yml) 在 tag 推送或手动 `workflow_dispatch`（校验对应 tag 已存在）时执行：先跑仓库门禁，再在插件目录执行 `npm publish --provenance --access public`，走 **OIDC Trusted Publishing**（本地与仓库都不保存 `NPM_TOKEN` 等长效凭据）；npm 已有该版本时幂等跳过并复核；**不做 GitHub Release**。CI 内 npm 需 ≥ 11.5.1，workflow 会先升级 npm。
- 首次发布前，维护者需在 npmjs.com 对应包（或组织设置）的 **Trusted Publisher** 绑定 GitHub 仓库 `sc-Mars/dsh-vibe-tools` 与 workflow 文件名 `publish.yml`。
- 已推送的 tag 与已发布版本不改写：不 amend、不 force push；出问题发下一个 patch 版本。

## 许可

[MIT](LICENSE)

## 最近更新

- 2026-12-31：经理模式（dsh-manager-preset）：补充 npm 安装副本标题回退为包名的排查说明（0.2.x→0.3.x 新增根 locale/icon exports，运行中的 DSH 需重启刷新），并补充根元数据导出回归测试；本改动仅入 main，随下一个版本统一发布 npm。
- 2026-12-31：经理模式 v0.3.1（dsh-manager-preset）已发布至 npm 并成为 `latest`，provenance 核验通过；`repository` 元数据补齐，GitHub 与 npm 双渠道发布完成。
- 2026-12-31：经理模式 v0.3.1（dsh-manager-preset）推送 GitHub 并收录插件索引（npm 发布待完成）：补齐 `repository` 元数据以满足 npm Trusted Publishing 来源校验，功能与 v0.3.0 相同。
- 2026-12-31：经理模式 v0.3.0（dsh-manager-preset）推送 GitHub 并收录插件索引（npm 发布待完成）：新增可独立启停的高级模式「秘书模式」；修复发布门禁，tag 发布时从 main 读取 index 登记，npm 仍发布 tag 对应内容。
- 2026-12-27：新增发布命令包 `scripts/release/release.mjs`（preflight / prepare / commit / verify，默认 dry-run）与 `.github/workflows/publish.yml`（tag / 手动触发，OIDC Trusted Publishing 发布 npm，幂等跳过、不做 GitHub Release）。
