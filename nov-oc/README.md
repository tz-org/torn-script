# nov-oc

Torn 派系犯罪卡片简化显示脚本（Tampermonkey userscript）及其数据管线。

## 目录结构

当前已存在：

- `nov-oc.user.js`：脚本本体，保持固定文件名（jsDelivr `@updateURL`/`@downloadURL` 依赖）。
- `data.json`：脚本读取的 **数据制品**；目前仍是旧快照，P6 起由 **生成器** 重新生成，不手工修改。
- `docs/GLOSSARY.md`：领域术语表（OC、岗位、岗位 label、标准 OC 名、官方快照、权重、权重源、人工策略、数据制品、生成器、占位权重等）。
- `docs/adr/`：架构决策记录，[ADR-0001](docs/adr/0001-data-upstream-and-authority.md)（数据上游与命名权威）、[ADR-0002](docs/adr/0002-policy-and-generated-data-split.md)（人工策略与生成制品分离）。
- `docs/STATE.md`：当前状态、P1–P6 执行清单与已知缺口。
- `docs/1.7/`：1.7 历史需求文档（[文件1-功能需求文档](docs/1.7/文件1-功能需求文档.md)、[文件2-优化建议文档](docs/1.7/文件2-优化建议文档.md)、[文件3-后续工作计划文档](docs/1.7/文件3-后续工作计划文档.md)）及 `界面元素参考/` 下的两份页面存档。属历史资料，与现行决策冲突处以 `docs/adr/` 为准；`文件3` 中的 `file:///...1.6.5.user.js#L...` 链接指向旧版脚本的本地绝对路径，仅作历史留档。
- `docs/agents/`：Agent 工作约定（issue 跟踪、分类标签、领域文档）。
- `tests/`：jsdom 回归测试（33 条，`tests/harness.js`、`tests/oc.test.js`、`tests/fixtures/oc-page.html`）。
- `package.json` / `package-lock.json`：仅测试期依赖（jsdom），提供 `npm ci` / `npm test`。

目标形态（P5 落地后新增，当前尚不存在）：

- `data/policy.json`：**人工策略**（`OC_NOT_DO`、`CPRRange`、`RESTRICTION_OC_LIST`、`MANAGER_CARE`），唯一手工数据源。
- `data/torn-organizedcrimes.json`：**官方快照**（Torn 官方 `/faction/crimes` 响应），**标准 OC 名** 与 **岗位 label** 的命名权威。
- `tools/build-data.mjs`：**生成器**；其离线测试加入 `tests/`。

## 开发约定

- 所有本项目内容只放在 `nov-oc/` 内；唯一例外是仓库根 `.github/workflows/nov-oc-ci.yml`（P4 新增，GitHub 强制位置）。
- 日常改 `dev`，合入 `main` 一律走 PR；`main` 的必需检查将设为 `nov-oc tests`（P4 落地后生效）。
- 改动前先读 `docs/GLOSSARY.md` 与相关的 `docs/adr/`，术语使用 GLOSSARY 的定义。
- 数据更新：改 `data/policy.json` 或整体替换官方快照，运行生成器后提交 `data.json`，不要手改 `data.json`（P5/P6 落地后生效）。
- 脚本本体改动沿用原版本策略：内部/数据变更不单独升 `@version`。

## 命令

```bash
cd nov-oc
npm ci                              # 安装测试期依赖（仅 jsdom）
npm test                            # 运行 jsdom 回归测试（当前 33 条）
```

生成器命令占位（P5 落地后生效）：

```bash
node tools/build-data.mjs           # 拉取权重、校验并生成 data.json
node tools/build-data.mjs --check   # 只取数校验并与已提交制品比对，不写文件
```

官方新增 OC 或调整岗位后，用新的 `/faction/crimes` 响应整体替换 `data/torn-organizedcrimes.json`，再运行 `node tools/build-data.mjs`；若权重源出现快照里没有的 OC，生成器会报错提示先更新快照（P5 落地后生效）。

详见 `docs/` 与 ADR。

## CI

- 仓库根 `.github/workflows/nov-oc-ci.yml` 在指向 `main` 的 PR 上运行 job `nov-oc tests`：只有改动涉及 `nov-oc/` 时才 `npm ci && npm test`，无改动则跳过安装与测试但 job 仍报成功；`main` 的必需检查上下文为 `nov-oc tests`。
- 多项目扩展约定：其他项目按同样的「项目前缀」模式各自新增 `.github/workflows/<项目>-ci.yml`，文件名、顶层 `name`、job 展示名都带项目前缀，互不覆盖；必需检查按 job 展示名配置。
