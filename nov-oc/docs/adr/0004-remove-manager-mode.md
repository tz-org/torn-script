# 移除管理员模式与 MANAGER_CARE

1.6.5 的管理员模式是硬编码常量 `MANAGER_MODE_ENABLED = false`，开启后启用 `hasManagerCareLowCPR`（`MANAGER_CARE` 中有成员的岗位 CPR 低于黄区下限时与排班异常同组置顶）以及隐藏难度描述、注入“动态限制开关 + 上传”按钮并把 switch 写回飞书 `RESTRICTION_UPLOAD` 表的整套功能。1.6.12 退役飞书链路后，这些能力与页面控件已删除，只留下 `MANAGER_CARE` 表仍进入名称匹配候选集、没有实际消费方；`docs/1.7` 中的相关设想也未落地。经 grilling 确认，把管理员模式整体去除：脚本不再读写和匹配 `MANAGER_CARE`，`data/policy.json`、`tools/build-data.mjs` 与 `data.json` 改为四张表，相关术语和文档同步删除；以后若需要关注置顶，作为新功能另行设计。

## Considered Options

- **保留为预留（仅参与名称候选）**：死规则会让维护者误以为存在关注置顶语义，弃用。
- **恢复 1.7 的低 CPR 置顶**：缺少 `MANAGER_MODE_ENABLED` 与上传开关的上下文，且用户明确先不做，弃用。
- **只删脚本层、数据契约保留第五张表**：数据与文档继续残留已废弃概念，弃用。

## Consequences

- `data.json` 由五张表变四张表；旧 GM 键 `novoc_MANAGER_CARE` 因无 `GM_deleteValue` 权限保留在本地但不再读取。
- 发布顺序须先更新脚本（能忽略旧制品多出的 `MANAGER_CARE` 键），再发布四表 `data.json`，避免旧 1.6.12 脚本读到缺表制品时整包拒收。
- 数据管线与生成器测试在阶段 3 同步修改；在此之前 `data/policy.json` 与 `data.json` 仍含 `MANAGER_CARE`。
