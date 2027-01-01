# nov-oc

Torn 派系犯罪卡片简化显示脚本（Tampermonkey userscript）及其数据管线。

- 本项目内容只放在 `nov-oc/` 内；仓库根目录唯一例外是 `.github/workflows/nov-oc-ci.yml` 与 `.github/workflows/nov-oc-pages.yml`。
- 日常改动在 `dev` 分支，合入 `main` 一律走 PR。
- 改动前先读 `docs/GLOSSARY.md`、`docs/RULES.md` 与相关的 `docs/adr/`。

## Agent skills

### Issue tracker

Issue 与 spec 存放在 `tz-org/torn-script` 的 GitHub Issues，标题以 `[nov-oc]` 开头。见 `docs/agents/issue-tracker.md`。

### Triage labels

分类标签用默认五个角色：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。见 `docs/agents/triage-labels.md`。

### Domain docs

单一上下文，范围限定在 `nov-oc/`：术语表在 `docs/GLOSSARY.md`，业务规则手册在 `docs/RULES.md`，ADR 在 `docs/adr/`。见 `docs/agents/domain.md`。
