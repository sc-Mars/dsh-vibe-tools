# CHANGELOG — dsh-manager-preset

## 0.1.0 — 2026-12-25（开源首版）

- 开源整理：包名统一为公开包名 `dsh-manager-preset`（去掉私有 scope），移除 `private` 标记，版本定稿为 `0.1.0`。
- `package.json` 补齐 `description`、`license`（MIT）与 `files` 发布文件清单；保留 `exports`（`./context-tool`、`./package.json`）、`type: module` 与 `dsh.bundle.patch`。
- `cordis.patch.yml`：把上下文工具组件的引用从私有 scope 改为 `dsh-manager-preset/context-tool`。
- 脱敏经理人设中的推理等级规则：删除写死的 provider / model 具体值，改为中性规则——每次调用 `subagent` 必须同时显式传 `provider`、`model`、`reasoning_effort`；已知当前同模型路由时可直接沿用；模型不确定或切换时调用 `list_subagent_models` 查询后再填；推理等级档位说明保留。
- 新增面向公众的 `README.md`、`CHANGELOG.md` 与 `icon.svg`。
- 插件功能行为未改动：`context-tool.js` 原样保留（`node --check` 通过），预设 id、名称、order、子代理白名单与工具组合保持不变。