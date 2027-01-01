# nov-oc 状态

更新：2027-01-01

## 已定决策

- [ADR-0001](adr/0001-data-upstream-and-authority.md)：数据上游用 Torn 官方快照定名（OC 名 + 岗位 label），TornProbability `GetRoleWeights` 定权重，飞书退役。
- [ADR-0002](adr/0002-policy-and-generated-data-split.md)：人工策略单独放 `nov-oc/data/policy.json`，`nov-oc/data.json` 只由 `nov-oc/tools/build-data.mjs` 写入。
- [ADR-0003](adr/0003-unified-rules-and-modular-source.md)：业务规则统一到单一规则配置 + 纯判定函数，脚本源码拆分到 `src/` 并由零依赖构建产出 `nov-oc.user.js`；规则口径见 [docs/RULES.md](RULES.md)。
- [ADR-0004](adr/0004-remove-manager-mode.md)：管理员模式与 `MANAGER_CARE` 全链路移除，数据制品由五张表变四张表。
- [ADR-0005](adr/0005-policy-editor-static-pages.md)：`policy.json` 改由静态网页 **策略编辑器**（GitHub Pages，零 GitHub 凭证）编辑并导出 **待提交文件**；维护者本地跑生成器，把 `policy.json`、官方快照与 `data.json` 放进同一临时分支 PR 合入；PR 上保留只读在线 `--check`，仓库零 secret。

## 当前状态（P1–P6 随 release PR #13 合入 `main` 为 1.6.12；规则重构 #14 随 release PR #23 合入 `main` 升至 1.6.13；策略编辑器 T1–T5 随 release PR #31 合入 `main` 并部署 Pages；T6 文档与验证随 T6 PR 合入）

- 生产脚本：`nov-oc/nov-oc.user.js`，`main` 与 `dev` 均为 1.6.13（1.6.12 已由 release PR #23 升版），读取 `cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json`。
- 数据管线已落地：人工策略 `nov-oc/data/policy.json`（三张策略表，`MANAGER_CARE` 已随 #20 按 ADR-0004 移除）、官方快照 `nov-oc/data/torn-organizedcrimes.json`（36 个 OC、161 个岗位，原样保存）、生成器 `nov-oc/tools/build-data.mjs`（权重只取 TornProbability 公开 `GetRoleWeights`，不调用 `GetRoleNames`）。
- `nov-oc/data.json` 已由生成器重新生成（P6）：36 个 OC、161 个岗位，其中 156 个真实权重、`Caught in the Crossfire` 5 个岗位为占位 0；无 `updatedAt`；`node tools/build-data.mjs --check` 对已提交制品退出 0（比对时忽略 CRLF 与 BOM 差异，`core.autocrlf=true` 的工作区不再误报漂移）。
- 离线测试（不联网）位于 `nov-oc/tests/`，`cd nov-oc && npm ci && npm test` 全绿（共 250 条：56 条 jsdom 整页回归 + 34 条纯规则单测 + 18 条排序纯函数单测 + 50 条生成器测试 + 12 条构建测试 + 14 条共享校验单测 + 4 条真实数据一致性测试 + 7 条编辑器目录纯逻辑单测 + 9 条编辑器基线加载/权重单测 + 15 条编辑器编辑纯逻辑单测 + 12 条编辑器导出纯逻辑单测 + 19 条编辑器刷新纯逻辑单测；`npm test` 先跑 `build-userscript.mjs --check` 校验产物与 `src/` 同步）。
- 参考仓库 `tz-org/Nov.OC-Script` 已归档、保持 private，历史未改写（P3 完成）。
- **规则重构阶段 1 已完成（2027-01-01，#15/#16）**：统一口径写入 `docs/RULES.md`，架构与移除决策写入 ADR-0003/0004；`src/` 分层源码骨架与 `tools/build-userscript.mjs`（含 `--check`，已纳入 `npm test`）按 1.6.12 原样迁移落地；**#16 已落地（2027-01-01）**：`src/01-rules.js` 重写为 `RULES` 配置 + 纯判定函数（名称匹配四表并集并忽略 `MANAGER_CARE`、名单排除、CPR 归类/方向提示/禁用、空转档位、Join 描边矩阵与禁用、六态状态表、角标颜色数值），渲染与 applier 只消费规则层结论；Join title 只清理本脚本标记的值；失败/成功卡片选择器更新为 `failed___VeCWP` / `success___wyM7I`；新增 34 条纯规则单测（`tests/rules.test.js`）与 5 条 jsdom 集成测试。
- **#19 脚本侧数据层四表化已落地（2027-01-01）**：`src/03-data.js` 拆分为拉取/校验/存储/加载/空默认值接口；表注册固定为四张表（`MANAGER_CARE` 不再注册，旧 GM 键 `novoc_MANAGER_CARE` 不再读取，旧制品多出的该键整包忽略）；「本地是否有缓存数据」统一为 `hasCachedTableData`（`shouldRefreshData` 与失败提示共用）；移除无用全局点击钩子 `window.__novocSyncClick`。状态条文案/颜色/定位/手动同步/冷却/加载态行为不变。
- **#17 规则层（二）排班矩阵与排序已落地（2027-01-01）**：排班页签矩阵进入 `RULES.planningMatrix`（Planning 红字且置顶、Recruiting/Unknown 红字不置顶、Completed 皆不做，未识别页签按 unknown 行处理），红字 applier 与排序消费同一矩阵结论；排序分组改为显式映射（排班异常置顶 → 等玩家置顶 → 优质 → 普通 → 全红 → 不参与置底 → 限制无成员置底），非排除的等玩家卡单列置顶组，排除名单卡即使同时等玩家仍置底；组内状态权重显式固化（`expiring 1 → paused 2 → recruiting 3 → active 4 → other 5`，删除 `""=0` 与 `||5` 兜底）；同为 active 按空转天数升序、无可加入空位取 9999，其余同分保持原序；排序键由纯函数 `computeCardSortKey`/`compareCardSortKeys` 计算并每卡每轮只算一次，排序比较不读 DOM。新增 17 条排序纯函数单测（`tests/sort-rules.test.js`，加载器提取至 `tests/rules-loader.js`）与 5 条 jsdom 回归（等玩家置顶、Unknown 不置顶且红字保留、排除置底优先、等玩家组内同分保序、Completed 不排序）。
- **#20 数据管线四表化已落地（2027-01-01）**：`data/policy.json` 移除 `MANAGER_CARE`，人工策略收敛为三张表；`tools/build-data.mjs` 校验三张策略表并输出四张数据表（`TABLE_ORDER`/`POLICY_TABLES`/`LIST_TABLES` 同步收缩，校验失败不写制品的行为不变）；`data.json` 由生成器重新生成，36 个 OC、161 个岗位、156 个真实权重 + 5 个占位权重（Caught in the Crossfire）不变，diff 仅删去 `MANAGER_CARE` 块；生成器 50 条离线测试更新为「三张策略表 → 四张制品表」口径，并新增「策略多出 MANAGER_CARE 即失败」用例；`node tools/build-data.mjs --check` 退出 0。
- **#18 渲染与监听重构已落地（2027-01-01）**：`src/02-facts.js` 新增 `readCardFacts` 单一卡事实读取入口——每卡每轮只读一次 DOM（名称/等级/状态/倒计时/槽位及其可加入标记/CPR 归类/权重/提示/排班事实），覆盖层块、角标、Join 禁用/描边、排班红字与排序键全部消费同一份结论；`src/00-config.js` 增加处理轮次缓存（`beginProcessingRound`/`PROCESSING_ROUND`），页签识别与名称匹配每轮只算一次；`src/06-appliers.js` 以 `refreshCard` 收敛全量路径（applyOverlays/新卡批次经 `refreshCardsWithSortKeys`）与倒计时 tick 路径为同一刷新入口，移除 `applyCardOverlays` 与 `renderOverlay` 的重复角标应用路径；角标改为「更新或创建」（`ensureCornerBadge`），tick 不再先删后建；applier 收为显式列表 `SLOT_APPLIERS` 且幂等；`src/07-sort.js` 排序键由同一份 facts 预计算、比较不读 DOM，轮次外新卡补算自成小轮；监听生命周期保持：卡片移除即断开倒计时监听并归还卡片 ID、重新插入可重建（`ensureTimerObserver` 去重）。新增 2 条 jsdom 节点 identity 回归（tick 与全量刷新复用角标节点）。既有 162 条 + 新增 2 条共 164 条全绿，零用户可见行为变化。
- **#21 测试门禁与文档收口已落地（2027-01-01）**：验收清单中的跨票端到端回归场景逐项盘点——既有测试已覆盖黄区 `<1天` 与恰 `2天` 黄边、等玩家文案与置顶组、排除名单仍置底、Unknown 不置顶红字保留、Completed 页签与失败/成功新哈希、Join title 归属与原生 disabled、新旧制品兼容、tick 角标节点复用；新增 1 条 jsdom 回归补齐「读不到 CPR（N/A）→ red 无方向提示 + Join 禁用带回收标记 + 描边恒红」（`tests/oc.test.js`，当前共 170 条全绿）。构建产物同步校验已确认在 `npm test` 内（`build-userscript.mjs --check` 先行）；`docs/RULES.md` 状态改为「已落地」并标注第 11 节全部实现，README 测试数量与阶段描述同步，脚本关键注释无过时标记。
- 第 11 节可见变化已随 #16–#20 全部落地；文档与规则手册已随 #21 收口，`docs/RULES.md` 不再标注待实施。
- **策略编辑器 T1 #25 已落地（2027-01-01）**：新增零依赖共享校验模块 `nov-oc/policy-editor/policy-schema.mjs`（浏览器原生 ESM 与 Node 共用，返回结构化错误/警告列表；语义警告不阻断）；`tools/build-data.mjs` 反向引用该模块，生成结果、校验失败不写制品与 50 条生成器测试语义不变；新增 14 条共享校验单测（`tests/policy-schema.test.mjs`）与 4 条真实仓库 `policy.json` / 官方快照 / `data.json` 离线一致性测试（`tests/data-consistency.test.mjs`，共 188 条全绿）；`nov-oc-ci.yml` 的 `nov-oc tests` 在 `npm test` 后追加只读在线 `node tools/build-data.mjs --check`。
- **策略编辑器 T2 #26 已落地（2027-01-01）**：新增只读浏览静态页 `nov-oc/policy-editor/`（`index.html` + `styles.css` + 浏览器原生 ESM 的 `app.mjs`，零构建、零运行时依赖、无外部 CDN/字体、无任何 GitHub 凭据/API/写仓库逻辑，资源相对路径）；从 `main` 的 raw 地址读取 `policy.json`、`torn-organizedcrimes.json` 与 `data.json`（仅取 `INFLUENCE` 展示权重，`cache: no-store`），基线经共享校验模块校验；策略/快照加载、解析或快照结构失败时显示错误与重试且不显示策略内容，仅权重失败时显示提示并降级权重为 `—`；侧栏按官方 `spawn.name` 分组且顺序遵循官方 API 数组顺序、OC 名前仅 difficulty 徽标、前置链条整链归链首分组并带链条块/子节点缩进/链条导航、策略孤儿引用归入「未分类」组；提供 spawn/name 与 difficulty 下拉、名称搜索、全部/已设置/未设置切换（三个页签均有）、组头折叠状态按 spawn 组名共享、点击 OC 保持左侧滚动；只读详情展示官方岗位列表、权重四舍五入与原始值悬停、前置链条导航、已设置/未设置状态与只读绿/黄区间条；不包含原型演示参数/模拟差异/演示控件，不含编辑、导出与 Torn 刷新（留给 T3–T5）；新增 `.github/workflows/nov-oc-pages.yml`（`main` 上编辑器目录或工作流文件变化及手动触发，权限 `contents: read` / `pages: write` / `id-token: write`，发布 `nov-oc/policy-editor/`）。新增 16 条离线单测（7 条目录纯逻辑 + 9 条基线加载/权重，共 204 条全绿）；无头浏览器冒烟（本地基线）核对布局、筛选、折叠共享、滚动保持、链条导航、孤儿归类、错误与权重降级。
- **策略编辑器 T3 #27 已落地（2027-01-01）**：新增编辑纯逻辑模块 `policy-editor/editor.mjs`（编辑态与基线独立；`CPRRange` 未设置不自动补全，显式添加按官方全部岗位预填绿 65–100 / 黄 0–0；支持移除单个岗位区间、移除整个 OC 设置、显式添加官方未设置岗位；两张名单只能从当前快照标准 OC 名切换，新增项按官方顺序追加、已有条目保持顺序；共享校验结构性错误与失效引用入阻断原因，语义警告不阻断；失效引用检查、策略差异计数、内容签名与导出状态、快照刷新标记与还原）；`app.mjs` 升级为三张表可视化编辑（顶部汇总改动状态与未导出改动数、阻断原因横幅、不阻断语义警告、放弃全部改动恢复 `main` 基线、快照已刷新时显示「还原快照」；岗位行四输入无步进按钮、实时绿/黄色条绿在上层、权重四舍五入悬停原始值、就地错误/警告；名单失效项单独分组并阻断）；新增 15 条编辑纯逻辑单测（`tests/policy-editor-editor.test.mjs`，共 219 条全绿）；无头 Chromium 冒烟核对添加/移除/输入校验/名单切换/阻断展示/失效引用修正与放弃改动。导出下载留给 T4，Torn 刷新留给 T5。
- **策略编辑器 T4 #28 已落地（2027-01-01）**：新增导出纯逻辑模块 `policy-editor/export.mjs`（`buildPendingFile` 固定结构 `formatVersion: 1` / `exportedAt` ISO 8601 UTC / 三表 `policy`，仅 `snapshotRefreshed` 时附完整官方原始 `snapshot`，丢弃 key 与运行态字段；`orderPolicyForExport` 固定表顺序、已有条目保持基线加载顺序、新增 OC/岗位按官方快照顺序追加；`serializePendingFile` 2 空格缩进、LF、末尾换行；`pendingFileName` 输出 `nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json`；`computeExportVisualDiff` 生成受影响 CPR OC 的可视化差异结构；`diffPolicyJson` 生成带上下文折叠的 policy.json 行级差异）；`app.mjs` 新增宽约 1160px 的导出确认弹窗（遮罩整体滚动、标题栏与底部按钮 sticky、不设低矮高度限制），以卡片展示新增/移除/修改 OC、改值岗位「原/新」两条 0–100 区间条与绿/黄数值（仅改动色值高亮）、新增/移除岗位区间、名单绿色 `+` / 红色 `−` chips、顶部改动计数概览；原始 JSON 差异收进可折叠区域；阻断时展示全部具体原因并禁用确认按钮，取消关闭保留编辑状态；确认后下载待提交文件、状态变为「已导出 · 等待提交」，后续编辑签名变化恢复「未导出改动 N 处」；新增 12 条导出纯逻辑单测（`tests/policy-editor-export.test.mjs`，共 231 条全绿）；无头 Edge 冒烟（离线基线）核对弹窗宽/滚动/sticky/视觉卡片/原新区间条高亮/名单 chips/原始差异折叠/取消保留/下载文件名与结构/导出状态/阻断禁用/后续编辑恢复及「新增岗位区间」卡片。Torn 刷新留给 T5。
- **策略编辑器 T5 #29 已落地（2027-01-01）**：新增刷新纯逻辑模块 `policy-editor/refresh.mjs`（`buildTornSnapshotUrl` 对 key 做 `encodeURIComponent` 并固定 `comment=nov-oc-policy-editor`；`requestTornSnapshot` 20 秒超时 + 外部取消信号，单次结构化结果与全中文可读错误，覆盖空 key、Torn `error` 对象 code 2（key 无效或权限不足）/code 5（限流）/其它 code、非 2xx、非 JSON、缺少或为空 `organizedcrimes`、重复 OC 名、缺少 `name`/`slots`/`position_info.label`、字段类型异常、网络失败与超时，错误信息与结果均不包含 key；`validateTornResponse` 额外校验 description/scope/岗位 name/position_info.number/required_item 等字段类型，通过时返回完整原始响应深拷贝不裁剪字段；`computeSnapshotDiff` 计算新增/删除 OC（difficulty、spawn、岗位列表）、变更 OC 的 difficulty/spawn/前置、岗位改名/新增/移除/顺序变化、顶层 OC 顺序变化与未变化 OC 数；`checkCandidateSnapshotReferences` 输出候选快照下策略失效引用清单）；`app.mjs` 新增顶栏「刷新官方快照」入口与刷新弹窗（输入/加载/错误/无差异/差异应用：key 只存在输入框与请求闭包，提交后立即清空输入框，关闭/成功/应用后无残留，不写 localStorage/sessionStorage、不写入待提交文件、不打印日志；加载态移除输入框与拉取按钮保证同一时间只允许一个请求，关闭时中止请求并按请求序号忽略过期响应；无差异只提示一致且无可应用状态、不修改快照；有差异宽弹窗以卡片展示快照可视化差异并展示策略失效引用清单，取消不修改、点击「应用新快照」才替换编辑态快照并计入脏状态）；导出弹窗改为展示应用后的快照可视化差异卡片；新增 19 条刷新纯逻辑单测（`tests/policy-editor-refresh.test.mjs`，共 250 条全绿）；无头 Edge 冒烟核对空 key/Torn code 2/网络失败/加载中关闭与过期响应忽略/无差异/差异卡片与失效引用/取消/应用/导出待提交文件 `snapshot` 字段为完整原始响应且无 key/「还原快照」恢复 main 基线全流程。T6 文档收口与端到端验证（#30）随后完成（见下条）。
- **策略编辑器 T6 #30 已落地（2027-01-01）**：文档收口完成——`README.md` 写明编辑器地址 `https://tz-org.github.io/torn-script/`、三张表的编辑/刷新/导出能力与「管理员导出待提交文件 → 维护者应用 → `node tools/build-data.mjs` → 临时分支 `policy-update-<UTC时间戳>` PR 到 `main`」协作流程；`GLOSSARY.md`（策略编辑器、待提交文件）与 `docs/adr/0005-policy-editor-static-pages.md` 实现备注同步为最终实现（文件分层、基线 raw 地址、编辑/校验口径、Torn 刷新契约、待提交文件格式、Pages/CI 配置），`docs/agents/domain.md` 目录树补上 Pages 工作流。T1–T5 随 release PR #31 合入 `main`（merge commit `0f80123`）；`nov-oc pages` 工作流 `deploy policy editor` 成功，`https://tz-org.github.io/torn-script/` 返回 HTTP 200，无头 Edge 核对线上页面从 `main` raw 成功读取 `policy.json`、`torn-organizedcrimes.json`、`data.json`（均 HTTP 200），展示 36 个 OC / 161 个官方岗位与 `Ship Happens` 黄区下限 65 等当前策略值。端到端演练：从线上页面把 `Blast from the Past` 加入不参与名单并导出 `nov-oc-policy-change-20270101-150024.json` → 应用到临时分支 `policy-update-20270101-150024` → `node tools/build-data.mjs` 重新生成 `data.json`（diff 仅 `policy.json`/`data.json` 的 `OC_NOT_DO`）→ 本地 `npm test`（250/250）与 `node tools/build-data.mjs --check` 通过 → 演练 PR #32 的 `nov-oc tests`（含只读在线 `--check`）成功 → 按维护者确认关闭 PR 并删除临时分支，`main` 未留下演练数据变更；仓库 Actions secret 数为 0，演练物料仅在忽略的 `scratch/`，不入库。
- **策略编辑器方案已定稿（2027-01-01）**：决策落盘于 ADR-0005 与 GLOSSARY（策略编辑器、待提交文件）；仓库 Pages 已开启且 Source 为 GitHub Actions。UI 原型（`scratch/policy-editor-prototype/`，throwaway 不提交）已完成 4 轮迭代并经确认；spec 已发布 [#24](https://github.com/tz-org/torn-script/issues/24)（`ready-for-agent`）；T1 #25、T2 #26、T3 #27、T4 #28、T5 #29、T6 #30 全部落地；Pages 部署工作流已随 #26 入仓并已部署核对站点可访问。

## 执行清单

- [x] P1 文档入仓：`nov-oc/docs/`（GLOSSARY、ADR 0001/0002、STATE、1.7 文档）+ 最小 `nov-oc/README.md`
- [x] P2 迁移 33 条 jsdom 测试到 `nov-oc/tests/` 并全绿；新增 `nov-oc/package.json`
- [x] P3 归档 `Nov.OC-Script`（已归档，保持 private，历史未改写）
- [x] P4 添加 `.github/workflows/nov-oc-ci.yml`（工作流已入仓；`nov-oc tests` 已设为 `main` 必需检查）
- [x] P5 数据管线基建 PR：`data/policy.json` + 官方快照 + `tools/build-data.mjs` + 生成器离线测试
- [x] P6 用生成器重新生成 `nov-oc/data.json`（已合入 `dev`；对外发布随 `dev → main` release PR）
- [ ] 之后：B 阶段（Action 自动提数据 PR）

## 规则重构执行清单（grilling 已定稿）

- [x] 阶段 0 规则梳理与 grilling：核实 1.6.12 规则分叉与 1.6.5 管理员模式历史，确认统一口径并写入 `docs/RULES.md`、ADR-0003/0004、GLOSSARY/STATE
- [x] 阶段 1 规则层与低风险修复：`src/` 骨架 + `tools/build-userscript.mjs`（含 `--check`）原样迁移并保 33 条 jsdom 全绿（已完成，见 #15）；`src/01-rules.js` 的 `RULES` + 纯判定函数落地；实施 `docs/RULES.md` 第 11 节 7 项可见变化与选择器哈希更新（`failed___VeCWP` / `success___wyM7I`）；补纯规则测试（已完成，见 #16）
- [x] 阶段 2 渲染与监听重构：单卡事实只读一次、单一刷新入口、角标更新或创建（tick 不重建）、applier 列表化、排序键每卡算一次、observer 生命周期整理；零行为变化（已完成，见 #18）
- [x] 阶段 3 数据层、状态条与移除管理员模式：数据层接口化与统一缓存判定、脚本表注册改四张表、移除脚本侧管理员模式残留（已随 #19 完成）；`data/policy.json` / `tools/build-data.mjs` / `data.json` 去 `MANAGER_CARE`（已随 #20 完成）；更新生成器 50 条测试、GLOSSARY/README；先发脚本再发四表制品
- [x] 阶段 4 测试与文档收口：补齐规则单测与 jsdom 回归、`--check` 纳入 `npm test`、`docs/RULES.md` 与 README/脚本注释同步收口、输出变更摘要 + 风险点 + 回归场景（已完成，见 #21）

## 策略编辑器执行清单（grilling 已定稿，T1–T6 全部完成）

- [x] 决策落盘：ADR-0005、GLOSSARY（策略编辑器 / 待提交文件）、STATE/README 同步
- [x] UI 原型（throwaway，4 轮迭代并确认：A 双栏、权重/无步进输入/绿黄色条、spawn 分组 + 难度徽标 + 前置链条 + 官方顺序、组折叠与滚动保持、可视化 diff 大弹窗、真实 Torn 拉取与模拟差异入口）
- [x] spec 已发布（[#24](https://github.com/tz-org/torn-script/issues/24)，`ready-for-agent`）
- [x] tickets 已发布（#25–#30，线性依赖 `#25 → #26 → #27 → #28 → #29 → #30`，全部 `ready-for-agent`；T1–T5 已完成，当前 frontier 为 #30）
- [x] T1 #25：共享校验模块、生成器接入与校验门禁
- [x] T2 #26：只读浏览与 GitHub Pages 自动部署（页面与工作流已落地，合并后核对部署结果）
- [x] T3 #27：三张策略表可视化编辑与校验
- [x] T4 #28：可视化导出确认与待提交文件
- [x] T5 #29：Torn API key 刷新官方快照
- [x] T6 #30：文档收口与端到端验证
- [x] `nov-oc/policy-editor/` 静态页面、共享校验模块、待提交文件导出（#25 共享校验、#26 只读页面与 Pages、#27 三表编辑与校验、#28 可视化导出与待提交文件、#29 Torn 刷新、#30 文档收口与端到端演练全部落地）
- [x] `.github/workflows/nov-oc-pages.yml` 部署工作流随 #26 入仓（2027-01-01 已部署成功，`https://tz-org.github.io/torn-script/` 可访问并从 `main` 正确加载数据）
- [x] 离线一致性测试与 PR 只读在线 `--check` 校验
- [x] 端到端验证：待提交文件 → 本地生成器 → 临时分支 PR → `nov-oc tests` → 清理（2027-01-01 演练 PR #32 通过后按维护者确认关闭并删除临时分支，未合并数据变更）

## 已知缺口

- `Caught in the Crossfire` 官方已有、TornProbability 暂无权重：生成后为 5 个岗位 0 占位，等上游补齐。
- TornProbability 无 SLA，生成器校验失败必须不发布。
- jsDelivr `@main` 缓存可能导致数据合并后最长约 12 小时才生效。
- 策略编辑器只读加载 `main`、无实时协作；不同管理员各自导出时后提交者会整包覆盖前者，应用待提交文件前须以最新 `main` 重新校验。
