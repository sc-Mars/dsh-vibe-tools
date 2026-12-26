# dsh-cost-lens — 费用统计

当前版本：**0.6.2**

按 **API 渠道（provider）** 统计 DeepSeek Harness（DSH）会话的 token 用量，并按 **DeepSeek 官方峰谷价**估算费用。独立本地插件：只读本地会话日志，不联网、不改 DSH 数据。面板显示名与侧栏入口为「费用统计」。

## 功能一览

- **费用面板**：侧栏「费用统计」打开主面板，也可在右侧栏标签「费用统计」打开；按渠道列出会话数、输入·命中 / 输入·未命中 / 输出 token、费用（峰 / 谷拆分）与最近活动；10 秒轮询 + 实时刷新。
- **7 个时间范围**：今天 / 昨天 / 近 7 天 / 近 30 天 / 本月 / 上月 / 全部（北京时间切日）；切换后记住选择。
- **渠道改名**：每个渠道可改显示名（留空恢复），不影响统计。
- **隐藏渠道**：面板里每个渠道旁有「隐藏」按钮，点了这个渠道就不再出现在统计里；被隐藏的渠道列在面板底部，点「（恢复）」即可恢复显示（默认只隐藏「(未记录渠道)」）。
- **会话右上角实时估算**：会话头部右侧显示当前会话族的费用徽标；有子代理时点击在「全 → 本会话 → 子代理」间循环切换，无子代理时显示「估」。
- **官方账单对账（可选）**：设 `CONTEXT_COST_BILLING_DIR` 后读取导出的账单 CSV（见「账单对账」）。
- **自动估算价**：内置 DeepSeek 峰谷价；`CONTEXT_COST_PRICES` 可替换价表。
- **界面**：跟随 DSH 明暗主题；窄面板三档自适应（容器宽度 >900 / 660–900 / <660）。

## 数据口径

- **数据源（只读）**：`<DSH_HOME>/sessions/<分组>/<sessionId>/session.v4.jsonl.zstd`（也兼容 `session.v3.jsonl.zstd` / `session.jsonl`）。
- **渠道**：`model/selection` 与 `request/header.config.provider`（发消息时选中的 provider）。
- **用量**：`assistant/message.data.usage` 与 `compaction/summary.data.usage`
  - 输入·命中 = `cacheReadTokens`
  - 输入·未命中 = `inputTokens + cacheWriteTokens`
  - 输出 = `outputTokens`
- **归档（增量）**：启动后先折叠现有会话日志补齐历史，之后监听 `session/event` 每来一条事件折叠一条；归档按「天 / 渠道 / 模型 / 峰谷」取最大值合并，只增不减（DSH 之后压缩或清理日志，历史用量仍在本地）。
- **时间范围口径**（北京时间切日）：

| 范围 | 口径 |
| --- | --- |
| 今天 / 昨天 | 今天 / 昨天整天 |
| 近 7 天 / 近 30 天 | 含今天在内的最近 7 / 30 天（滚动窗口） |
| 本月 | 本月 1 号 ~ 今天 |
| 上月 | 上一个自然月整月 |
| 全部 | 近十年（等同全量） |

## 计费与峰谷

- **峰时**：北京时间 周一至周五 9:00–12:00、14:00–18:00；其余为谷时（法定节假日未单独扣除，按工作日近似）。
- **内置估算价**（人民币 / 百万 tokens，按 峰 / 谷 顺序）：

| 模型 | 输入·命中 | 输入·未命中 | 输出 |
| --- | --- | --- | --- |
| `deepseek-flash` | 0.04 / 0.02 | 2 / 1 | 8 / 4 |
| `deepseek-v4-pro` | 0.3 / 0.15 | 9 / 4.5 | 27 / 13.5 |

- `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`、`deepseek-chat` 等模型名按 `deepseek-flash` 别名计价。
- **未定价模型**只计 token、不编造金额：面板行内标「含未定价模型」，会话徽标显示「未定价」或 `¥x.xx+`。
- **自定义价表**：设环境变量 `CONTEXT_COST_PRICES` 为 JSON 可整表替换：

```text
{"my-model":{"hit":[0.04,0.02],"miss":[2,1],"out":[8,4]}}
```

- **估算偏差提醒**：本地会话日志只留存部分请求（日志会被压缩/清理），估算可能低于官方账单；需要精确对账时用下面的账单 CSV。

## 安装方式（四种任选其一）

**一句话发给 agent 代装**（固定提示词，原样复制即可，链接指向本插件 README）：

```text
请阅读 https://github.com/sc-Mars/dsh-vibe-tools/blob/main/dsh-cost-lens/README.md 并用官方插件安装工具按其中说明帮我安装并启用费用统计插件。
```

> 挑选建议：只想最快装上或网络不稳时，优先用方式一（npm）；不想加索引源、只想粘一个地址直装，选方式二；想先在「发现」页浏览、以后在 DSH 里点更新，选方式三；本地开发调试用方式四（本地 link）。

### 方式一：npm 安装（推荐，网络不稳优先用）

1. 打开 DSH 的「插件」页，点「添加插件」。
2. 复制下面包名粘贴进去并安装（想固定版本可写 `dsh-cost-lens@0.6.2`）：

```text
dsh-cost-lens
```

> npm 包发布流程由维护者另行处理；如果 `dsh-cost-lens` 暂时搜不到，请先用方式二或方式三安装。

### 方式二：GitHub 子目录地址（复制粘贴即从 GitHub 下载）

在 DSH 的「插件」页点「添加插件」，复制下面完整地址粘贴即可：

```text
github:sc-Mars/dsh-vibe-tools#path:/dsh-cost-lens
```

> 默认取 `main` 分支最新提交；需要固定版本时可用 `github:sc-Mars/dsh-vibe-tools#<40位commit>&path:/dsh-cost-lens`。依赖能访问 GitHub，网络不稳时优先用方式一（npm）。

### 方式三：插件市场索引源（一次添加，之后在「发现」页浏览安装）

1. 打开 DSH 的「插件 → 发现」，点「添加索引源」，复制下面地址粘贴进去（「索引文件路径」「Git 引用」留空）：

```text
https://github.com/sc-Mars/dsh-vibe-tools
```

2. 在「发现」页搜索「费用统计」或 `dsh-cost-lens`（当前版本 `0.6.2`），点进卡片安装即可。
3. 刚发布如果搜不到，可稍等约 10 分钟后刷新「发现」页（索引缓存约 10 分钟）；从 Git 来源安装的副本可在 DSH 里原地「更新」。

### 方式四：本地 link（开发调试）

先克隆公开仓库：

```text
git clone https://github.com/sc-Mars/dsh-vibe-tools.git
```

再用 DSH 自带的 `plugin_manager` 工具以 link 方式安装（`<本地克隆路径>` 换成你机器上的实际目录）：

```text
plugin_manager install_bundle  target = "link:<本地克隆路径>/dsh-cost-lens"
```

修改 `client.js` 可即时热更新；`index.js`（host 侧）改动需重载插件或重启 DSH 才生效。切换 link 路径前先卸载旧副本。

## 数据位置与环境变量

运行期数据默认写在 `~/.dsh/context-cost/`（遵循 `DSH_HOME`，不写源码树、不写 DSH 会话日志）：

| 文件 | 用途 |
| --- | --- |
| `cache.json` | 会话折叠缓存与历史归档 |
| `prefs.json` | 面板偏好（时间范围、已隐藏的渠道） |
| `aliases.json` | 渠道显示名别名 |
| `host.json` | 宿主版本戳（版本 / pid / 加载时间），用于排查「页面已更新、宿主还是旧版」 |

三个环境变量（都可选）：

| 变量 | 作用 |
| --- | --- |
| `DSH_HOME` | DSH 数据根目录，默认 `~/.dsh`；会话日志读 `<DSH_HOME>/sessions/`，本插件数据写 `<DSH_HOME>/context-cost/` |
| `CONTEXT_COST_BILLING_DIR` | 官方账单 CSV 的导出目录；不设则不读账单 |
| `CONTEXT_COST_PRICES` | JSON 字符串，整表替换内置估算价 |

## 账单对账

本地会话日志只留存部分请求，估算会偏低。需要和官方账单精确对账时，设置 `CONTEXT_COST_BILLING_DIR` 指向账单导出目录（默认**不**自动扫描 Downloads）：

- `cost-*.csv`：按天给出实际扣费（CNY，含 tool-search / tool-fetch 调用费）；
- `amount-*.csv`：按天给出官方 token 数（缓存命中 / 未命中 / 输出 / 请求数）。

有官方账单的日期，面板的「费用 / 合计 tokens」直接用账单数；**渠道拆分**按本地归档的 token 占比分摊。没有设置或没有对应日期账单时，用本地归档估算。

## 隐私

- **只读本地**：只读取 `<DSH_HOME>/sessions/` 下的会话日志（以及你显式指定的 `CONTEXT_COST_BILLING_DIR` 账单目录）；不写 DSH 数据。
- **不联网**：所有聚合、估算与展示都在本机完成，不上传任何数据。
- 只写本插件自己的数据目录 `~/.dsh/context-cost/`。

## 已知限制

- DSH 日志记录 provider，不记录「具体哪把 API Key」：同一 provider 多把 key 无法区分，只能到渠道层。
- 首次加载要扫全部会话日志（数百个会话约几秒），之后按大小 / 修改时间缓存，增量很快。
- 右上角徽标是**当前会话族的全历史累计**，不跟面板时间范围走；面板是**选定时间范围内全部会话**的合计。
- 峰谷按工作日近似，法定节假日未单独扣除。
- 面板页脚与顶部黄字会提示「宿主侧插件版本与页面不一致」：刷新页面只换 client，host 侧 `index.js` 需重载插件或重启 DSH 才生效。
- 未定价模型只显示 token 数，不估算金额。

## 开发说明

- `index.js`：host 侧（读取 / 归档会话日志、按渠道聚合、注册 `/api/context-cost/*` 路由与 `session/event` 监听）。
- `client.js`：client 侧（侧栏 / 右侧栏面板、会话头部右上角费用徽标）。
- `cordis.patch.yml`：bundle 补丁（插件 id 仍为 `context-cost-panel`，面板 id 与路由不变）。
- `test/`：8 个零依赖测试脚本，全部在临时目录运行（通过 `DSH_HOME` 隔离），不会读写真实的 `~/.dsh`。

```text
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

- 版本变更见 [CHANGELOG.md](CHANGELOG.md)。