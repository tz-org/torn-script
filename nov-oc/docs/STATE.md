# nov-oc 状态

更新：2027-01-02

## 已定决策索引

- [ADR-0001](adr/0001-data-upstream-and-authority.md)：数据上游用 Torn 官方快照定名（OC 名 + 岗位 label），TornProbability `GetRoleWeights` 定权重，飞书退役。
- [ADR-0002](adr/0002-policy-and-generated-data-split.md)：人工策略单独放 `nov-oc/data/policy.json`，`nov-oc/data.json` 只由 `nov-oc/tools/build-data.mjs` 写入。
- [ADR-0003](adr/0003-unified-rules-and-modular-source.md)：业务规则统一到单一规则配置 + 纯判定函数，脚本源码拆分到 `src/` 并由零依赖构建产出 `nov-oc.user.js`；规则口径见 [docs/RULES.md](RULES.md)。
- [ADR-0004](adr/0004-remove-manager-mode.md)：管理员模式与 `MANAGER_CARE` 全链路移除，数据制品由五张表变四张表。
- [ADR-0005](adr/0005-policy-editor-static-pages.md)：`policy.json` 改由静态网页 **策略编辑器**（GitHub Pages，零 GitHub 凭证）编辑并导出 **待提交文件**；维护者本地跑生成器，把 `policy.json`、官方快照与 `data.json` 放进同一临时分支 PR 合入；PR 上保留只读在线 `--check`，仓库零 secret。

## 当前状态

- 生产脚本：`nov-oc/nov-oc.user.js` 版本 1.6.13（`package.json` 与脚本 `@version` 一致），由 `src/` 经零依赖构建 `tools/build-userscript.mjs` 生成，不手工修改；`@updateURL`/`@downloadURL` 指向 `https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js`，运行时读取 `https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json`。
- 数据管线：人工策略 `nov-oc/data/policy.json` 含 `OC_NOT_DO`、`CPRRange`、`RESTRICTION_OC_LIST` 三张表；官方快照 `nov-oc/data/torn-organizedcrimes.json` 为 Torn 官方 `/torn/organizedcrimes` 原始响应（36 个 OC、161 个岗位，原样保存）；生成器 `nov-oc/tools/build-data.mjs` 合并官方快照、权重源（只取 TornProbability 公开 `GetRoleWeights`，不调用 `GetRoleNames`）与人工策略，校验失败不写制品，`--check` 只读比对并忽略 CRLF/BOM 差异；共享校验模块 `nov-oc/policy-editor/policy-schema.mjs` 由生成器反向引用。
- 数据制品：`nov-oc/data.json` 为四张表（`OC_NOT_DO`、`INFLUENCE`、`CPRRange`、`RESTRICTION_OC_LIST`），无 `updatedAt`；36 个 OC、161 个岗位中 156 个真实权重、`Caught in the Crossfire` 的 5 个岗位为占位 0；`node tools/build-data.mjs --check` 对已提交制品退出 0。
- 策略编辑器：部署于 `https://tz-org.github.io/torn-script/nov-oc/`（GitHub Pages，由 `.github/workflows/nov-oc-pages.yml` 发布到 `nov-oc/` 子路径，站点根路径为其他网页功能预留）；页面为 `nov-oc/policy-editor/` 静态文件（零构建、浏览器原生 ESM、零运行时依赖、无外部 CDN/字体、无任何 GitHub 凭证）；从 `https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/` 只读加载 `data/policy.json`、`data/torn-organizedcrimes.json` 与 `data.json`（仅 `INFLUENCE`，`cache: no-store`）；支持三张策略表可视化编辑与共享校验、Torn API key 刷新官方快照（key 仅存页面内存）并先看差异与策略失效引用再应用、可视化导出确认弹窗与待提交文件 `nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json`（`formatVersion: 1`，可选完整原始 `snapshot`）。
- 协作流程：管理员导出待提交文件 → 维护者以最新 `main` 新建临时分支 `policy-update-<UTC时间戳>`，应用 `policy`（有 `snapshot` 时整体替换官方快照）并运行 `node tools/build-data.mjs` → 只提交有变化的 JSON，向 `main` 开 PR，经 `nov-oc tests` 与人工核对后合并并删除临时分支；不设常驻策略分支；页面只读 `main`、无实时协作，应用前须以最新 `main` 重新校验。
- 测试：`nov-oc/tests/` 下离线测试（不联网）共 267 条，`cd nov-oc && npm ci && npm test` 全绿；`npm test` 先运行 `node tools/build-userscript.mjs --check` 校验 `nov-oc.user.js` 与 `src/` 同步，再运行 `node --test tests/*.test.js tests/*.test.mjs`；覆盖 jsdom 整页回归、规则/排序纯函数、生成器、用户脚本构建、共享校验、真实数据一致性与策略编辑器各纯逻辑模块。
- CI 门禁：`.github/workflows/nov-oc-ci.yml` 在指向 `main` 的 PR 上运行 job `nov-oc tests`（`main` 必需检查）：检测到 `nov-oc/` 有改动才执行 `npm ci && npm test`，随后运行只读在线 `node tools/build-data.mjs --check`（不写仓库、不使用任何 secret）；无 `nov-oc/` 改动时跳过安装与测试但 job 仍报成功；`.github/workflows/nov-oc-pages.yml` 在 `main` 上 `nov-oc/policy-editor/**` 或工作流文件变化及手动触发时发布编辑器（权限仅 `contents: read`、`pages: write`、`id-token: write`，concurrency `nov-oc-pages`）；仓库 Actions secret 数为 0。

## 已知缺口

- `Caught in the Crossfire` 官方已有、TornProbability 暂无权重：生成后为 5 个岗位 0 占位，等上游补齐。
- TornProbability 无 SLA，生成器校验失败必须不发布。
- jsDelivr `@main` 缓存可能导致数据合并后最长约 12 小时才生效。
- 策略编辑器只读加载 `main`、无实时协作；不同管理员各自导出时后提交者会整包覆盖前者，应用待提交文件前须以最新 `main` 重新校验。
- 快照归一化逻辑在多处重复从原始官方快照抽取领域对象（生成器与策略编辑器各模块各自处理），待抽取为共享领域对象；暂不处理。
- 排序工具存在两份重复实现，待合并为一份共享工具；暂不处理。
- 策略编辑器页面脚本 `nov-oc/policy-editor/app.mjs` 过大，待按界面/交互职责拆分；暂不处理。
- 测试夹具与加载辅助存在多份复制，待合并为共享夹具/工具；暂不处理。
