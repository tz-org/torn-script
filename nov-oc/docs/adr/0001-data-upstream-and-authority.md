# 数据上游采用 Torn 官方快照定名、TornProbability 定权重

脚本 1.6.5–1.6.9 直连飞书多维表格并把个人令牌写进公开脚本；1.6.11 改为读取静态 `data.json` 却留下没有生成器的数据，飞书链路就此退役。新管线把 Torn 官方 `/torn/organizedcrimes` 响应保存为版本化的 `nov-oc/data/torn-organizedcrimes.json`，作为 OC 名与岗位 label 的命名权威；TornProbability 的公开 `GetRoleWeights` 只提供权重数值。原因是脚本按页面文本做区分大小写的精确匹配，必须使用官方名称与带 `#` 的岗位 label，而权重接口的键名、顺序和覆盖范围都必须以官方为准对齐；当前官方 36 个 OC 中权重源缺 `Caught in the Crossfire`，其 5 个岗位按官方结构记 0 占位，待上游补齐。

## Considered Options

- **继续用飞书表作上游**：令牌已随历史进入 git，且脚本不再直连飞书，没有自动同步，弃用。
- **用 TornProbability 的 `GetRoleNames` 定名**：它覆盖少 1 个 OC，返回顺序与官方不同，旧数据因此出现过岗位权重错位，弃用。
- **构建时用 API key 实时拉 Torn 官方接口**：A 阶段不引入密钥、要求离线可重复，改为人工刷新并提交快照；等进入 B 阶段需要自动化时再议。
