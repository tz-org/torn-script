# 人工策略改由静态网页编辑器产出待提交文件，经本地生成器与 PR 合入

`data/policy.json` 只能手改 JSON，编辑 `CPRRange` 时要对着 36 个 OC 的岗位 label 逐字输入，非开发背景的 OC 管理员难以维护且易写错。经 grilling 定下方案：在 `nov-oc/policy-editor/` 提供一个零构建的静态网页，由 GitHub Actions 部署到 GitHub Pages（`https://tz-org.github.io/torn-script/`，仓库 Pages Source 已设为 GitHub Actions）。页面不携带任何 GitHub 凭据、不直接写仓库，只做三件事：只读加载 `main` 上现有的人工策略与官方快照并可视化编辑（三张表全覆盖；`OC_NOT_DO`、`RESTRICTION_OC_LIST` 只能从标准 OC 名里选；`CPRRange` 列出全部 36 个 OC，未设置的标「未设置」不自动补全，增删必须显式操作）；按需在页面里填自己的 Torn API key（公开访问 key 即可、无需 Faction 权限；只存标签页内存、不落盘）直连 Torn 官方 `GET /v2/torn/organizedcrimes` 拉最新官方快照，先给出差异并确认后应用，若新快照使策略引用的 OC 或岗位失效则阻止导出；导出「待提交文件」。

结构校验与生成器共用同一份零依赖模块（放在 `nov-oc/policy-editor/policy-schema.mjs`，由 `tools/build-data.mjs` 反向引用），`min > max` 之类语义问题只提示不阻断。提交不经过网页：管理员把导出的「待提交文件」交给维护者，维护者（或 agent）应用后在本机运行 `node tools/build-data.mjs` 生成 `data.json`，每次新建临时分支 `policy-update-<时间戳>`，只提交有变化的 JSON（`data/policy.json`、需要时含 `data/torn-organizedcrimes.json`、`data.json`），向 `main` 开 PR，人工核对后合并；不设常驻分支。合并前把关由 CI 承担：`npm test` 增加离线一致性测试（校验真实 `policy.json`、官方快照、`data.json` 自洽及编辑器纯逻辑），PR 上另保留只读的在线校验 `node tools/build-data.mjs --check`（不写仓库、不需要 secret）。不设机器人回写工作流，不配置任何仓库 secret。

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
