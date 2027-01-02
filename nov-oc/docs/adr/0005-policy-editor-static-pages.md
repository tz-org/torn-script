# 人工策略改由静态网页编辑器产出待提交文件，经本地生成器与 PR 合入

`data/policy.json` 只能手改 JSON，编辑 `CPRRange` 时要对着 36 个 OC 的岗位 label 逐字输入，非开发背景的 OC 管理员难以维护且易写错。经 grilling 定下方案：在 `nov-oc/policy-editor/` 提供一个零构建的静态网页，由 GitHub Actions 部署到 GitHub Pages（`https://tz-org.github.io/torn-script/`，仓库 Pages Source 已设为 GitHub Actions）。页面不携带任何 GitHub 凭据、不直接写仓库，只做三件事：只读加载 `main` 上现有的人工策略与官方快照并可视化编辑（三张表全覆盖；`OC_NOT_DO`、`RESTRICTION_OC_LIST` 只能从标准 OC 名里选；`CPRRange` 列出全部 36 个 OC，未设置的标「未设置」不自动补全，增删必须显式操作）；按需在页面里填自己的 Torn API key（公开访问 key 即可、无需 Faction 权限；只存标签页内存、不落盘）直连 Torn 官方 `GET /v2/torn/organizedcrimes` 拉最新官方快照，先给出差异并确认后应用，若新快照使策略引用的 OC 或岗位失效则阻止导出；导出「待提交文件」。

结构校验与生成器共用同一份零依赖模块（放在 `nov-oc/policy-editor/policy-schema.mjs`，由 `tools/build-data.mjs` 反向引用），`min > max` 之类语义问题只提示不阻断。提交不经过网页：管理员把导出的「待提交文件」交给维护者，维护者（或 agent）应用后在本机运行 `node tools/build-data.mjs` 生成 `data.json`，每次新建临时分支 `policy-update-<UTC时间戳>`，只提交有变化的 JSON（`data/policy.json`、需要时含 `data/torn-organizedcrimes.json`、`data.json`），向 `main` 开 PR，人工核对后合并；不设常驻分支。合并前把关由 CI 承担：`npm test` 增加离线一致性测试（校验真实 `policy.json`、官方快照、`data.json` 自洽及编辑器纯逻辑），PR 上另保留只读的在线校验 `node tools/build-data.mjs --check`（不写仓库、不需要 secret）。不设机器人回写工作流，不配置任何仓库 secret。

## Considered Options

- **按原参考方案：Pages 分支部署 + 页面持细粒度 PAT 调 GitHub API 建分支/PR + 合并后 Action 回写 `data.json`**：Pages 分支部署只支持仓库根 `/` 或 `/docs`，与「内容只放 `nov-oc/`」冲突；`main` 分支保护要求必需检查 `nov-oc tests`、`strict=true`、`enforce_admins=true`，合并后直接 push 会被拒绝，且 `GITHUB_TOKEN` 推送不触发 CI，新提交拿不到必需检查。弃用，仅保留「编辑器产出变更 + 走 PR」的思想。
- **浏览器直接拉权重并在页面内算 `data.json`**：TornProbability 的权重接口 CORS 只放行 `http://localhost:3000`，`https://tz-org.github.io` 被浏览器拦截；且要在浏览器重复实现生成器逻辑。弃用。
- **每位管理员作为仓库协作者、各自生成 fine-grained PAT，在页面内直接提交 PR**：非开发者仍要有 GitHub 账号、接受协作者邀请并生成令牌；维护者已有 agent 本地提交渠道。弃用。
- **PR 上由 Actions 用仓库 secret 的 PAT 把 `data.json` 补交回 PR 分支**：需要维护一把额外的 PAT secret 并等待机器人提交；维护者本地即可运行生成器，同一 PR 直接带入 `data.json`。弃用。
- **常驻策略分支（如固定 `policy-data`）**：受 `strict` 必须与 `main` 保持同步约束，且多人先后编辑会互相覆盖。弃用。

## Consequences

- 普通管理员零 GitHub 依赖：无需账号、无需令牌，只要有浏览器；导出文件不含 Torn key 或任何凭证。
- 仓库保持零 Actions secret；仅新增 `.github/workflows/nov-oc-pages.yml` 负责部署页面。
- 提交环节依赖维护者本机 Node 与访问权重源的网络；`--check` 在线校验受权重源可用性影响，上游不可用时会红，需手动重跑。
- `data.json` 与 `policy.json`、官方快照在同一 PR 内审核合并；发布后 jsDelivr 缓存延迟仍然存在。
- 页面只读加载 `main`、无实时协作；不同管理员各自导出时后提交者会整包覆盖前者，应用待提交文件时须以最新 `main` 重新校验。

## 实现备注（2027-01-01 落地）

- **文件与分层**：静态页位于 `nov-oc/policy-editor/`，由 `index.html`、`styles.css` 与浏览器原生 ESM `app.mjs`（界面/交互壳）组成，零构建、零运行时依赖、无外部 CDN/字体、无任何 GitHub 凭证或写仓库逻辑；纯逻辑模块 `catalog.mjs`（目录/分组/链条/筛选）、`weights.mjs`（仅取 `INFLUENCE`）、`baseline.mjs`（基线加载）、`editor.mjs`（编辑态/差异/校验/导出状态/快照标记）、`export.mjs`（待提交文件与可视化差异/行级 diff）、`refresh.mjs`（Torn 请求/校验/快照差异/候选引用检查）、`util.mjs` 均可在 Node 直接导入；共享校验模块 `policy-schema.mjs` 由 `tools/build-data.mjs` 反向引用，页面与生成器共用同一套错误/警告口径。
- **基线加载**：页面从 `https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/` 读取 `data/policy.json`、`data/torn-organizedcrimes.json` 与 `data.json`（仅 `INFLUENCE`，`cache: no-store`）；策略/快照加载或解析失败、快照结构非法、或人工策略存在结构错误（顶层/表形状、列表元素类型、重复项、区间结构与数值/越界等）时进入错误态并可重试，不显示策略内容且不进入编辑态；错误页逐条列出错误位置（`path`）与当前值（`value`）；仅失效引用（未知 OC、未知岗位 label）不阻断加载，照常进入编辑并就地提示、阻断导出直至修正；语义警告只提示不阻断；仅权重失败时提示并把权重显示为「权重 —」，不阻断编辑与导出。权重仅展示四舍五入取整值，缺失统一显示「权重 —」（未设置 OC 岗位标签、添加岗位下拉「岗位名 · 权重 —」、已设置岗位行与导出弹窗一致），全站不提供原始权重或无权重数据的悬停提示。
- **编辑与校验**：三张策略表全覆盖；`CPRRange` 未设置不自动补全，显式添加按官方全部岗位预填绿 65–100 / 黄 0–0，可移除单个岗位区间或整个 OC 设置；两张名单只能从当前快照标准 OC 名切换，失效引用单独列出并阻断；共享校验按结构错误 `structuralErrors`、失效引用 `referenceErrors`、语义警告 `warnings` 分类，结构性错误与失效引用阻止导出（失效引用就地修正后阻断自动解除），`min > max` 等语义问题只作不阻断警告。编辑态只存页面内存，不写 `localStorage`/`sessionStorage`，刷新即回基线；提供「放弃全部改动」恢复 `main` 基线，快照刷新后提供「还原快照」。
- **Torn 刷新**：请求 `GET https://api.torn.com/v2/torn/organizedcrimes?key=<encodeURIComponent(key)>&comment=nov-oc-policy-editor`，20 秒超时、单请求、关闭/重启后忽略过期响应；key 只存在弹窗内存与输入框，提交后立即清空，关闭/成功/应用后无残留，不写入浏览器存储、待提交文件或日志；错误覆盖空 key、Torn `error` 对象（含 code 2 / code 5）、非 2xx、非 JSON、缺/空 `organizedcrimes`、重复 OC 名、缺字段/字段类型异常、网络失败与超时，均为可读中文且不回显 key。有差异时先以宽弹窗展示快照可视化差异与候选快照下的策略失效引用清单，点击「应用新快照」才替换编辑态快照，取消不改动；快照差异按 Torn API 原始顺序比较，仅岗位顺序变化也会明确提示；无差异只提示一致且不提供应用。刷新流程中来自共享快照校验的错误消息统一带来源前缀「Torn 返回的数据有误：」，便于区分「Torn 接口返回的数据有问题」与「本地基线数据有问题」；共享校验模块消息、生成器 `errors[0]` 失败语义与页面基线加载错误文案保持不变（2027-01-02，#44）。刷新失效引用提示中的区间称谓统一用中文「CPR 区间」，不输出英文键名。
- **待提交文件**：`{ formatVersion: 1, exportedAt, policy, snapshot? }`；`exportedAt` 为 ISO 8601 UTC，`policy` 固定表顺序 `OC_NOT_DO`、`CPRRange`、`RESTRICTION_OC_LIST`（已有条目保持基线顺序、新增 OC/岗位按官方 API 原始顺序追加），仅当应用过新快照时附完整官方原始响应 `snapshot`；序列化为 2 空格缩进、LF、末尾换行；文件名 `nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json`。导出前弹窗（宽约 1160px、遮罩整体滚动、头尾固定）按卡展示新增/移除/修改 OC、改值岗位原/新区间条与改值高亮、名单 +/− chips、快照差异与可折叠原始 JSON 差异；有阻断项时列出全部原因并禁用确认，取消保留编辑状态；确认后状态显示「已导出 · 等待提交」，后续编辑恢复未导出改动数。
- **双顺序契约（2027-01-02，#36）**：共享快照归一化 `validateSnapshot` 保留 Torn API 原始 OC / 岗位数组顺序与槽位编号（`position_info.id` 的 `Pn` 数值归一化为 `slotNumber`），不再在归一化时按槽位编号排序；生成器在 `parseSnapshot` 消费点显式按 `slotNumber` 升序产出 `data.json`，产物与既有 `data.json` 逐字节一致（含乱序岗位 / 非连续槽位编号夹具守卫）；编辑器目录组内顺序、岗位展示顺序、刷新对比与待提交文件新增 OC / 岗位追加均按 API 原始顺序，刷新对比按原始岗位数组顺序比较，仅岗位顺序变化时也会在差异卡、概览与摘要中明确提示「岗位顺序变化」。
- **共享快照字段校验合并（2027-01-02，#37）**：刷新流程原有的快照字段类型检查（difficulty、spawn.name/level、prerequisite、description、scope.cost/return、岗位 name、position_info.number、required_item.id/name/is_used）下沉到共享 `validateSnapshot`，生成器、页面基线加载与刷新共用同一套拒绝标准；既有槽位编号形状、同 OC 岗位 label 去重、每 OC 至少一个岗位、OC 名归一化去重约束保持不变。`validateTornResponse` 只保留 Torn 响应形态映射（非对象、`error` 对象、缺/空 `organizedcrimes`）与可读中文错误包装（绝不回显 key），通过时仍返回完整原始响应深拷贝；生成器仍取 `errors[0].message` 作为失败消息。编辑器目录 `buildCatalog` 同样按严格共享校验拒绝字段类型异常（不再提供跳过字段校验的选项），「未分类」组只收纳策略引用的孤儿 OC。
- **CI 与部署**：`.github/workflows/nov-oc-ci.yml` 的 `nov-oc tests` 在 `npm test`（267 条离线测试，含共享校验、真实数据一致性、编辑器目录/基线/编辑/导出/刷新纯逻辑）后运行只读在线 `node tools/build-data.mjs --check`，不使用任何 secret；`.github/workflows/nov-oc-pages.yml` 在 `main` 上 `nov-oc/policy-editor/**` 或工作流文件变化及手动触发时发布页面（权限仅 `contents: read`、`pages: write`、`id-token: write`，concurrency `nov-oc-pages`）。仓库 Actions secret 数为 0，无机器人回写工作流、无常驻策略分支。
- **上线与演练验证（2027-01-01）**：T1–T5 随 release PR #31 合入 `main`，`nov-oc pages` 工作流部署成功（job `deploy policy editor` success），`https://tz-org.github.io/torn-script/` 返回 200；无头 Edge 核对线上页面从 `main` raw 成功读取 `policy.json`、`torn-organizedcrimes.json` 与 `data.json`（均 HTTP 200），显示 36 个 OC / 161 个官方岗位与 `Ship Happens` 黄区下限 65 等当前策略值。端到端演练在线上页面把 `Blast from the Past` 加入不参与名单并导出 `nov-oc-policy-change-20270101-150024.json`，应用到临时分支 `policy-update-20270101-150024` 后运行生成器，diff 仅 `policy.json` 与 `data.json` 的 `OC_NOT_DO`；本地 `npm test`（250/250）与 `--check` 通过，演练 PR #32 的 `nov-oc tests`（含只读在线 `--check`）成功；经维护者确认后已关闭演练 PR 并删除临时分支，`main` 未保留演练数据变更。
