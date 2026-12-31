# nov-oc 状态

更新：2026-12-31

## 已定决策

- [ADR-0001](adr/0001-data-upstream-and-authority.md)：数据上游用 Torn 官方快照定名（OC 名 + 岗位 label），TornProbability `GetRoleWeights` 定权重，飞书退役。
- [ADR-0002](adr/0002-policy-and-generated-data-split.md)：人工策略单独放 `nov-oc/data/policy.json`，`nov-oc/data.json` 只由 `nov-oc/tools/build-data.mjs` 写入。

## 当前状态（P1–P6 已入仓，待 release PR 合入 `main`）

- 生产脚本：`nov-oc/nov-oc.user.js`，版本 1.6.12，读取 `cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json`。
- 数据管线已落地：人工策略 `nov-oc/data/policy.json`（四张表，从旧 `data.json` 原样迁移）、官方快照 `nov-oc/data/torn-organizedcrimes.json`（36 个 OC、161 个岗位，原样保存）、生成器 `nov-oc/tools/build-data.mjs`（权重只取 TornProbability 公开 `GetRoleWeights`，不调用 `GetRoleNames`）。
- `nov-oc/data.json` 已由生成器重新生成（P6）：36 个 OC、161 个岗位，其中 156 个真实权重、`Caught in the Crossfire` 5 个岗位为占位 0；无 `updatedAt`；`node tools/build-data.mjs --check` 对已提交制品退出 0（比对时忽略 CRLF 与 BOM 差异，`core.autocrlf=true` 的工作区不再误报漂移）。
- 33 条 jsdom 回归测试与 50 条生成器离线测试（不联网）位于 `nov-oc/tests/`：`cd nov-oc && npm ci && npm test` 全绿（共 83 条）。
- 参考仓库 `tz-org/Nov.OC-Script` 已归档、保持 private，历史未改写（P3 完成）。

## 执行清单

- [x] P1 文档入仓：`nov-oc/docs/`（GLOSSARY、ADR 0001/0002、STATE、1.7 文档）+ 最小 `nov-oc/README.md`
- [x] P2 迁移 33 条 jsdom 测试到 `nov-oc/tests/` 并全绿；新增 `nov-oc/package.json`
- [x] P3 归档 `Nov.OC-Script`（已归档，保持 private，历史未改写）
- [x] P4 添加 `.github/workflows/nov-oc-ci.yml`（工作流已入仓；`nov-oc tests` 设为 `main` 必需检查待 release PR 首次跑通后设置）
- [x] P5 数据管线基建 PR：`data/policy.json` + 官方快照 + `tools/build-data.mjs` + 生成器离线测试
- [x] P6 用生成器重新生成 `nov-oc/data.json`（已合入 `dev`；对外发布随 `dev → main` release PR）
- [ ] 之后：B 阶段（Action 自动提数据 PR）

## 已知缺口

- `Caught in the Crossfire` 官方已有、TornProbability 暂无权重：生成后为 5 个岗位 0 占位，等上游补齐。
- TornProbability 无 SLA，生成器校验失败必须不发布。
- jsDelivr `@main` 缓存可能导致数据合并后最长约 12 小时才生效。
