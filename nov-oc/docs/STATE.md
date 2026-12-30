# nov-oc 状态

更新：2026-12-30

## 已定决策

- [ADR-0001](adr/0001-data-upstream-and-authority.md)：数据上游用 Torn 官方快照定名（OC 名 + 岗位 label），TornProbability `GetRoleWeights` 定权重，飞书退役。
- [ADR-0002](adr/0002-policy-and-generated-data-split.md)：人工策略单独放 `nov-oc/data/policy.json`，`nov-oc/data.json` 只由 `nov-oc/tools/build-data.mjs` 写入。

## 当前状态（P1–P2 已入仓，数据管线执行前）

- 生产脚本：`nov-oc/nov-oc.user.js`，版本 1.6.11，读取 `cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json`。
- `nov-oc/data.json` 仍是旧快照：34 个 OC、无生成器、含 `updatedAt`，与官方快照存在名称大小写、岗位拼写、权重错配与缺失等差异。
- 33 条 jsdom 回归测试已迁入 `nov-oc/tests/`：`cd nov-oc && npm ci && npm test` 全绿。
- 参考仓库 `tz-org/Nov.OC-Script` 仍存在且未归档（P3 待办）。

## 执行清单

- [x] P1 文档入仓：`nov-oc/docs/`（GLOSSARY、ADR 0001/0002、STATE、1.7 文档）+ 最小 `nov-oc/README.md`
- [x] P2 迁移 33 条 jsdom 测试到 `nov-oc/tests/` 并全绿；新增 `nov-oc/package.json`
- [ ] P3 归档 `Nov.OC-Script`
- [ ] P4 添加 `.github/workflows/nov-oc-ci.yml`，把 `nov-oc tests` 设为 `main` 必需检查
- [ ] P5 数据管线基建 PR：`data/policy.json` + 官方快照 + `tools/build-data.mjs` + 生成器离线测试
- [ ] P6 数据刷新 PR：重新生成 `nov-oc/data.json`
- [ ] 之后：B 阶段（Action 自动提数据 PR）

## 已知缺口

- `Caught in the Crossfire` 官方已有、TornProbability 暂无权重：生成后为 5 个岗位 0 占位，等上游补齐。
- TornProbability 无 SLA，生成器校验失败必须不发布。
- jsDelivr `@main` 缓存可能导致数据合并后最长约 12 小时才生效。
