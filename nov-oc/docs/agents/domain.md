# 领域文档

本文件说明在 `nov-oc/` 内工作时如何消费领域文档。仓库按项目分目录，`nov-oc/` 是一个独立的单一上下文；将来其他脚本项目各自带一份 `docs/agents/domain.md`，互不共享。

## 在探索之前，阅读这些文件

- **`nov-oc/docs/GLOSSARY.md`**：本上下文的术语表。
- **`nov-oc/docs/RULES.md`**：业务规则手册（CPR/空转/状态/排除/排班/排序口径与已确认可见变化）。
- **`nov-oc/docs/adr/`**：阅读与即将工作的区域相关的 ADR。

如果这些文件不存在，**静默继续**。不要标记它们的缺失，也不要建议提前创建它们。`/domain-modeling` 技能（通过 `/grill-with-docs` 和 `/improve-codebase-architecture` 访问）会在术语或决策实际需要解决时延迟创建它们。

## 文件结构

本仓库按项目分目录，每个项目是一个独立上下文：

```
仓库根/
├── nov-oc/
│   ├── AGENTS.md
│   ├── docs/
│   │   ├── GLOSSARY.md
│   │   ├── RULES.md
│   │   ├── adr/
│   │   │   ├── 0001-data-upstream-and-authority.md
│   │   │   ├── 0002-policy-and-generated-data-split.md
│   │   │   ├── 0003-unified-rules-and-modular-source.md
│   │   │   ├── 0004-remove-manager-mode.md
│   │   │   └── 0005-policy-editor-static-pages.md
│   │   └── agents/
│   │       ├── issue-tracker.md
│   │       ├── triage-labels.md
│   │       └── domain.md
│   ├── data.json
│   ├── policy-editor/               ← 策略编辑器与共享结构校验模块
│   ├── src/                         ← 用户脚本分层源码（由构建拼回单文件）
│   ├── tools/                       ← 用户脚本构建器与数据生成器
│   ├── tests/                       ← 离线回归测试
│   └── nov-oc.user.js               ← 构建产物
└── .github/workflows/
    ├── nov-oc-ci.yml                ← CI（nov-oc tests；根目录例外）
    └── nov-oc-pages.yml             ← 策略编辑器 Pages 部署（根目录例外）
```

不设仓库级的 `GLOSSARY-MAP.md`；其他项目加入时各自建立自己的 `AGENTS.md`、`docs/GLOSSARY.md`、`docs/adr/` 与 `docs/agents/`。

## 使用术语表的词汇

当你的输出命名了一个领域概念时（在 issue 标题、重构提案、假设或测试名称中），请使用 `GLOSSARY.md` 中定义的术语。不要偏离术语表明确排除的同义词。

如果你需要的概念尚未出现在术语表中，那是一个信号——要么你正在发明项目不使用的语言（重新考虑），要么存在真正的空白（将其记录给 `/domain-modeling`）。

## 标记 ADR 冲突

如果你的输出与现有 ADR 相矛盾，请明确提出来，而不是静默覆盖：

> _与 ADR-0007（event-sourced orders）矛盾——但值得重新讨论，因为……_
