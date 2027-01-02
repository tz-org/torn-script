# nov-oc

Torn 派系犯罪卡片简化显示脚本（Tampermonkey userscript）及其数据管线。

## 目录结构

当前已存在：

- `nov-oc.user.js`：用户脚本构建产物，保持固定文件名（jsDelivr `@updateURL`/`@downloadURL` 依赖）；由 `src/` 经构建脚本生成，不手工修改。
- `src/`：按层拆分的用户脚本源码片段（技术配置、规则、DOM 事实、数据、状态条、覆盖层、appliers、排序、观察者、入口），由构建脚本按固定顺序拼接为单文件 IIFE。
- `data.json`：脚本读取的 **数据制品**；由 **生成器** 生成，不手工修改。
- `docs/GLOSSARY.md`：领域术语表（OC、岗位、岗位 label、标准 OC 名、官方快照、权重、权重源、人工策略、数据制品、生成器、占位权重、规则配置、CPR 状态、空转时间/档位、黄、排班异常、等玩家等）。
- `docs/RULES.md`：业务规则手册（规则配置、CPR/空转/状态/排除/排班/排序口径及与 1.6.12 的已确认可见变化）。
- `docs/adr/`：架构决策记录，[ADR-0001](docs/adr/0001-data-upstream-and-authority.md)（数据上游与命名权威）、[ADR-0002](docs/adr/0002-policy-and-generated-data-split.md)（人工策略与生成制品分离）、[ADR-0003](docs/adr/0003-unified-rules-and-modular-source.md)（规则统一与模块化构建）、[ADR-0004](docs/adr/0004-remove-manager-mode.md)（移除管理员模式与 `MANAGER_CARE`）、[ADR-0005](docs/adr/0005-policy-editor-static-pages.md)（策略编辑器静态网页与待提交文件流程）。
- `docs/STATE.md`：已定决策索引、当前状态事实与已知缺口（含暂不处理的技术债）。
- `docs/1.7/`：1.7 历史需求文档（[文件1-功能需求文档](docs/1.7/文件1-功能需求文档.md)、[文件2-优化建议文档](docs/1.7/文件2-优化建议文档.md)、[文件3-后续工作计划文档](docs/1.7/文件3-后续工作计划文档.md)）及 `界面元素参考/` 下的两份页面存档。属历史资料，与现行决策冲突处以 `docs/adr/` 与 `docs/RULES.md` 为准；业务规则里的“橙”即现行统一的“黄”；`文件3` 中的 `file:///...1.6.5.user.js#L...` 链接指向旧版脚本的本地绝对路径，仅作历史留档。
- `docs/agents/`：Agent 工作约定（issue 跟踪、分类标签、领域文档）。
- `tests/`：离线回归测试（共 267 条：56 条 jsdom 整页回归 `tests/oc.test.js`（夹具 `tests/harness.js`、`tests/fixtures/oc-page.html`）；34 条纯规则单测 `tests/rules.test.js`（加载器 `tests/rules-loader.js`）；18 条排序纯函数单测 `tests/sort-rules.test.js`；53 条生成器测试 `tests/build-data.test.mjs`，权重夹具 `tests/fixtures/tp-role-weights.json`；12 条用户脚本构建测试 `tests/build-userscript.test.mjs`；19 条共享校验单测 `tests/policy-schema.test.mjs`；4 条真实数据一致性测试 `tests/data-consistency.test.mjs`；8 条编辑器目录纯逻辑单测 `tests/policy-editor-catalog.test.mjs`；11 条编辑器基线加载与权重单测 `tests/policy-editor-baseline.test.mjs`；18 条编辑器编辑纯逻辑单测 `tests/policy-editor-editor.test.mjs`；13 条编辑器导出纯逻辑单测 `tests/policy-editor-export.test.mjs`；21 条编辑器刷新纯逻辑单测 `tests/policy-editor-refresh.test.mjs`）。测试均不联网。
- `tools/build-userscript.mjs`：用户脚本构建器（Node ≥ 18、零运行时依赖）；按固定顺序拼接 `src/` 为 `nov-oc.user.js`，支持 `--check` 校验产物与源码同步。
- `policy-editor/policy-schema.mjs`：**生成器**、**策略编辑器** 基线与 Torn 刷新共用的零依赖结构校验模块（浏览器原生 ESM、Node 可直接导入）；校验人工策略与官方快照，返回结构化错误/警告列表，人工策略问题携带位置 `path` 与当前值 `value`，并按结构错误 `structuralErrors`、失效引用 `referenceErrors`、语义警告 `warnings` 分类（`errors` 保留合并结果供生成器与既有调用方使用；语义警告不阻断）。官方快照校验除命名/槽位外统一覆盖关键字段类型（difficulty、spawn.name/level、prerequisite、description、scope.cost/return、岗位 name、position_info.number、required_item.id/name/is_used）。快照归一化遵循双顺序契约：保留 Torn API 原始 OC / 岗位数组顺序与槽位编号（`position_info.id` 的 `Pn` 数值 `slotNumber`），不按槽位编号重排。
- `policy-editor/`：**策略编辑器** 静态页面，部署于 GitHub Pages（`https://tz-org.github.io/torn-script/nov-oc/`，仓库站点根路径为其他网页功能预留），零构建、浏览器原生 ESM、零运行时依赖、无外部 CDN/字体、无 GitHub 凭证；已实现三张策略表的可视化编辑与校验（从 `main` 的 raw 地址读取人工策略、官方快照与 `data.json` 的 `INFLUENCE` 权重；基线加载按结构错误、失效引用、语义警告三类区分：人工策略存在结构错误时整页显示错误明细（每条的位置与当前值）并提供重试、不进入编辑态，仅失效引用时照常进入编辑并就地提示、阻断导出直至修正，语义警告只提示不阻断；`CPRRange` 未设置不自动补全、显式添加预填绿 65–100 / 黄 0–0，岗位行可改四个区间值并实时显示绿/黄色条、权重统一显示四舍五入取整值（缺失显示「权重 —」，添加岗位下拉为「岗位名 · 权重 —」，不提供原始权重悬停）、就地显示结构性错误与语义警告，两张名单仅从当前快照标准 OC 名切换，已选失效项单独列出并阻断；顶部显示未导出改动数与阻断原因，可放弃全部改动恢复 `main` 基线，快照已刷新时提供「还原快照」）、可视化导出确认弹窗（宽约 1160px、遮罩整体滚动、头尾固定；按卡列出新增/移除/修改 OC、改值岗位「原/新」区间条与改值高亮、新增/移除岗位区间、名单 +/− chips；原始 JSON 差异可折叠；有阻断项时列出原因并禁用确认，取消保留编辑状态；确认后下载带 UTC 时间戳的待提交文件 `nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json`，含固定格式的完整三表策略与可选完整官方快照，确认后状态显示「已导出 · 等待提交」，后续编辑恢复未导出改动数；快照已刷新时同步展示快照可视化差异卡片）与 Torn API key 刷新官方快照（顶栏「刷新官方快照」打开弹窗：Torn API key 输入只存弹窗内存与输入框，关闭/成功/应用后清空，不写浏览器存储、待提交文件与日志；请求 `GET https://api.torn.com/v2/torn/organizedcrimes?key=<encoded>&comment=nov-oc-policy-editor`，20 秒超时、同一时间只允许一个请求、关闭/重启忽略过期响应；错误覆盖空 key、Torn `error` 对象、非 2xx、非 JSON、缺少/为空 `organizedcrimes`、重复 OC 名、缺少 `name`/`slots`/`position_info.label`、字段类型异常（复用共享 `validateSnapshot` 对 difficulty/spawn/prerequisite/description/scope/岗位与 required_item 的统一校验）、网络失败与超时，均为可读中文并可返回重填；与当前快照无差异只提示一致且不提供应用；有差异宽弹窗以卡片展示新增/删除 OC、变更 OC 的 difficulty/spawn/前置、岗位改名/新增/移除/顺序变化、顶层 OC 顺序变化、未变化 OC 数，并展示候选快照下策略失效引用清单，确认「应用新快照」后才替换编辑态快照，取消不改动；侧栏与名单中链式OC 不显示位置悬停提示，仅保留「前置：X」与「不在官方快照」）。`app.mjs` 负责界面，`catalog.mjs` / `weights.mjs` / `baseline.mjs` / `editor.mjs` / `export.mjs` / `refresh.mjs` / `util.mjs` 为 Node 可直接导入的纯逻辑。
- `.github/workflows/nov-oc-pages.yml`：策略编辑器 Pages 部署工作流（`main` 上编辑器目录或工作流文件变化及手动触发时，以最小权限发布 `nov-oc/policy-editor/` 到站点 `nov-oc/` 子路径）。
- `package.json` / `package-lock.json`：仅测试期依赖（jsdom），提供 `npm ci` / `npm test`。

数据管线（已存在）：

- `data/policy.json`：**人工策略**（`OC_NOT_DO`、`CPRRange`、`RESTRICTION_OC_LIST` 三张表；`MANAGER_CARE` 已按 ADR-0004 决策移除），唯一手工数据源。
- `data/torn-organizedcrimes.json`：**官方快照**（Torn 官方 `/torn/organizedcrimes` 原始响应，原样保存），**标准 OC 名** 与 **岗位 label** 的命名权威。
- `tools/build-data.mjs`：**生成器**（Node ≥ 18、零运行时依赖）；把官方快照、权重源（TornProbability 公开 `GetRoleWeights`）与人工策略合并成确定性的 `data.json`，校验失败不写文件。
- `tests/build-data.test.mjs`：生成器离线测试（53 条，`node --test`，零依赖、不联网）；权重夹具 `tests/fixtures/tp-role-weights.json` 为 2026-12-30 的 `GetRoleWeights` 响应快照。
- 顺序契约（双顺序）：官方快照归一化同时保留 Torn API 原始 OC / 岗位数组顺序与槽位编号；**生成器** 消费点显式按槽位编号升序产出 `data.json`（产物与既有 `data.json` 逐字节一致）；**策略编辑器** 的目录组内顺序、刷新对比（仅岗位原始顺序变化也会明确提示）与待提交文件新增 OC / 岗位追加均按官方 API 原始顺序。

## 策略编辑器与协作流程

- 地址：`https://tz-org.github.io/torn-script/nov-oc/`（GitHub Pages，由 `.github/workflows/nov-oc-pages.yml` 自动部署到 `nov-oc/` 子路径；页面只读加载 `main` 的基线，不登录 GitHub、不携带任何令牌）。
- 能力：三张策略表（`OC_NOT_DO` / `CPRRange` / `RESTRICTION_OC_LIST`）可视化编辑与共享校验、Torn API key 刷新官方快照（仅内存、先看差异与策略失效引用再确认应用）、可视化导出确认弹窗与待提交文件下载。
- 协作流程：**管理员导出待提交文件 → 维护者应用 → `node tools/build-data.mjs` → 临时分支 `policy-update-<UTC时间戳>` PR 到 `main`**。
  1. 管理员打开策略编辑器，按需编辑三张表（或填自己的 Torn API key 刷新并应用官方快照），点击「导出待提交文件」，在确认弹窗核对可视化差异后下载 `nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json`（固定包含 `formatVersion: 1`、`exportedAt` 与完整三表 `policy`；刷新过快照时另含完整原始 `snapshot`；不含任何密钥），把文件交给维护者。
  2. 维护者（或 agent）以最新 `main` 新建临时分支 `policy-update-<UTC时间戳>`，把待提交文件的 `policy` 写入 `nov-oc/data/policy.json`，有 `snapshot` 时整体写入 `nov-oc/data/torn-organizedcrimes.json`，在本机运行 `node tools/build-data.mjs` 重新生成 `nov-oc/data.json`。
  3. 只提交有变化的 JSON（`nov-oc/data/policy.json`、需要时 `nov-oc/data/torn-organizedcrimes.json`、`nov-oc/data.json`），向 `main` 开 PR；等 `nov-oc tests`（`npm test` + 只读在线 `node tools/build-data.mjs --check`）通过并人工核对后合并，合并后删除临时分支；不设常驻策略分支。
  4. 不同管理员各自导出时后提交者会整包覆盖前者，应用前必须基于最新 `main` 重新校验；合并后经 jsDelivr 缓存最长约 12 小时生效。

```bash
BRANCH="policy-update-$(date -u +%Y%m%d-%H%M%S)"   # 临时分支 policy-update-<UTC时间戳>
git checkout -b "$BRANCH" origin/main
# 将待提交文件的 policy 写入 data/policy.json；有 snapshot 时整体写入 data/torn-organizedcrimes.json
node tools/build-data.mjs
npm test
node tools/build-data.mjs --check
# 只暂存实际发生变化的 JSON（data/policy.json、需要时 data/torn-organizedcrimes.json、data.json）
git add data/policy.json data/torn-organizedcrimes.json data.json
git commit -m "data(nov-oc): 应用策略编辑器待提交文件"
git push -u origin "$BRANCH"
gh pr create --base main --fill
```

## 开发约定

- 所有本项目内容只放在 `nov-oc/` 内；唯一例外是仓库根 `.github/workflows/nov-oc-ci.yml`（P4 新增，GitHub 强制位置）与 `.github/workflows/nov-oc-pages.yml`（策略编辑器 Pages 部署，ADR-0005）。
- 日常改 `dev`，合入 `main` 一律走 PR；CI 工作流已入仓，`nov-oc tests` 已设为 `main` 必需检查（release PR #13 首次跑通后配置）。
- 改动前先读 `docs/GLOSSARY.md`、`docs/RULES.md` 与相关的 `docs/adr/`，术语使用 GLOSSARY 的定义。
- 规则重构（ADR-0003/0004）已全部落地：`src/` 分层源码与零依赖构建（`--check` 已纳入 `npm test`）、规则层 `RULES` + 纯判定函数、四表数据层与管理员模式/`MANAGER_CARE` 全链路移除；当前脚本行为与 `docs/RULES.md` 口径一致。
- 脚本本体改动：修改 `src/` 下对应层的源码后运行 `node tools/build-userscript.mjs`（或 `npm run build`）重新生成 `nov-oc.user.js` 并一并提交，不要手改产物；`npm test` 会先运行 `--check` 确认产物与源码同步。
- 数据更新：改 `data/policy.json` 或整体替换官方快照，运行 `node tools/build-data.mjs` 后提交 `data.json`，不要手改 `data.json`。
- 脚本本体改动沿用原版本策略：内部/数据变更不单独升 `@version`。

## 命令

```bash
cd nov-oc
npm ci                              # 安装测试期依赖（仅 jsdom）
npm run build                       # 由 src/ 重新生成 nov-oc.user.js
npm run check                       # 校验 nov-oc.user.js 与 src/ 同步（忽略换行符/BOM 差异）
npm test                            # 先做构建同步校验，再运行全部测试（共 267 条）
```

生成器命令：

```bash
node tools/build-data.mjs                    # 拉取权重、校验并生成 data.json（写临时文件后原子替换）
node tools/build-data.mjs --check            # 只取数校验并与已提交制品比对内容（忽略换行符/BOM 差异），不写任何文件
node tools/build-data.mjs --allow-removals   # 显式放宽“已有真实权重的 OC 从权重源消失即失败”的保护
```

官方新增 OC 或调整岗位后，用新的 `/torn/organizedcrimes` 响应整体替换 `data/torn-organizedcrimes.json`，再运行 `node tools/build-data.mjs`；若权重源出现快照里没有的 OC，生成器会报错提示先更新快照。权重源缺少整个 OC 时，生成器按官方岗位结构填 0 占位并打印告警，不编造数值；已有真实权重的 OC 从权重源消失时默认失败，需人工确认后才可传 `--allow-removals`。

详见 `docs/` 与 ADR。

## CI

- 仓库根 `.github/workflows/nov-oc-ci.yml` 在指向 `main` 的 PR 上运行 job `nov-oc tests`：只有改动涉及 `nov-oc/` 时才 `npm ci && npm test`，无改动则跳过安装与测试但 job 仍报成功；job 展示名即必需检查上下文 `nov-oc tests`（已设为 `main` 必需检查）。
- `nov-oc tests` 在 `npm test` 之后运行只读在线 `node tools/build-data.mjs --check`（重新拉取权重并与已提交 `data.json` 比对，不写任何文件、不使用任何 secret）；上游权重源不可用时该步可能失败，按已接受方案手动重跑。
- `.github/workflows/nov-oc-pages.yml` 在 `main` 上涉及 `nov-oc/policy-editor/**` 或工作流文件变化时及手动触发时运行，权限仅 `contents: read`、`pages: write`、`id-token: write`，上传并发布 `nov-oc/policy-editor/` 到 GitHub Pages 的 `nov-oc/` 子路径（`https://tz-org.github.io/torn-script/nov-oc/`，站点根路径为其他网页功能预留）；页面资源全部相对路径，无任何 GitHub 凭证。
- 多项目扩展约定：其他项目按同样的「项目前缀」模式各自新增 `.github/workflows/<项目>-ci.yml`，文件名、顶层 `name`、job 展示名都带项目前缀，互不覆盖；必需检查按 job 展示名配置。
