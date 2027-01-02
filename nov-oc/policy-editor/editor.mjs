// nov-oc 策略编辑器编辑纯逻辑：编辑状态、三张表变更、差异计数、引用检查与导出状态签名。
//
// 零依赖、标准 ESM，浏览器与 Node 共用；不读写 DOM、不联网、不持久化。
// 约定：
//   - state 结构：{ baselinePolicy, baselineSnapshot, policy, snapshot, snapshotRefreshed, exportedSignature }
//   - policy 表顺序固定为 OC_NOT_DO、CPRRange、RESTRICTION_OC_LIST；编辑与基线互相独立。
//   - CPRRange 未设置的 OC 不自动补全；只有显式 addOcCpr / addSlotRange 才写入默认区间
//     （绿 65–100 / 黄 0–0）。
//   - 区间输入允许暂存非法文本（空串/非数字），由共享校验模块 validatePolicy 给出结构性错误；
//     语义问题（min>max、黄区上限高于绿区上限）只进入 warnings，不阻断。
//   - 名单只能从当前官方快照的标准 OC 名切换；已有条目保持顺序，新增项按官方 API 原始顺序追加。
//   - 官方岗位顺序按 API 原始数组顺序（共享归一化不按槽位编号重排）。

import { LIST_TABLES, POLICY_TABLES, TABLE_NAMES, validatePolicy, validateSnapshot } from './policy-schema.mjs';
import { isPlainObject } from './util.mjs';

export const DEFAULT_GREEN_RANGE = Object.freeze([65, 100]);
export const DEFAULT_YELLOW_RANGE = Object.freeze([0, 0]);

export const RANGE_FIELD_POSITIONS = Object.freeze({
  g0: Object.freeze(['greenRange', 0]),
  g1: Object.freeze(['greenRange', 1]),
  y0: Object.freeze(['yellowRange', 0]),
  y1: Object.freeze(['yellowRange', 1]),
});

/** 深拷贝 JSON 风格数据（保留数组下标与对象键顺序）。 */
export function cloneDeep(value) {
  if (Array.isArray(value)) {
    const copy = [];
    for (let index = 0; index < value.length; index += 1) copy[index] = cloneDeep(value[index]);
    return copy;
  }
  if (isPlainObject(value)) {
    const copy = {};
    for (const key of Object.keys(value)) copy[key] = cloneDeep(value[key]);
    return copy;
  }
  return value;
}

function normalizeEditablePolicy(policy) {
  if (!isPlainObject(policy)) return {};
  const copy = {};
  for (const table of POLICY_TABLES) {
    if (hasOwn(policy, table)) copy[table] = cloneDeep(policy[table]);
  }
  for (const key of Object.keys(policy)) {
    if (!POLICY_TABLES.includes(key)) copy[key] = cloneDeep(policy[key]);
  }
  return copy;
}

function officialOcMap(snapshot) {
  const { ocs } = validateSnapshot(snapshot);
  return new Map(ocs.map((oc) => [oc.name, oc.slots.map((slot) => slot.label)]));
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** 创建编辑状态：基线与编辑副本互相独立，未导出、快照未刷新。 */
export function createEditorState(policy, snapshot) {
  const baselinePolicy = normalizeEditablePolicy(policy);
  const baselineSnapshot = cloneDeep(snapshot);
  return {
    baselinePolicy,
    baselineSnapshot,
    policy: cloneDeep(baselinePolicy),
    snapshot: cloneDeep(baselineSnapshot),
    snapshotRefreshed: false,
    exportedSignature: null,
  };
}

/** 放弃全部改动：恢复 main 基线策略与快照，清空刷新标记与已导出状态。 */
export function resetAll(state) {
  return createEditorState(state.baselinePolicy, state.baselineSnapshot);
}

/** 还原快照：仅恢复 main 基线快照并清除刷新标记，保留策略编辑。 */
export function resetSnapshot(state) {
  return {
    ...state,
    snapshot: cloneDeep(state.baselineSnapshot),
    snapshotRefreshed: false,
  };
}

/** 应用一份已校验的新官方快照（完整原始响应原样保存），并标记快照已刷新。 */
export function applySnapshot(state, snapshot) {
  const validation = validateSnapshot(snapshot);
  if (validation.errors.length > 0) throw new Error(validation.errors[0].message);
  return {
    ...state,
    snapshot: cloneDeep(snapshot),
    snapshotRefreshed: true,
  };
}

/** 为官方 OC 显式添加 CPR 区间：按该 OC 当前快照的全部官方岗位预填绿 65–100 / 黄 0–0。 */
export function addOcCpr(state, ocName) {
  const cpr = state.policy[TABLE_NAMES.CPRRange];
  if (!isPlainObject(cpr) || hasOwn(cpr, ocName)) return state;
  const slots = officialOcMap(state.snapshot).get(ocName);
  if (!slots) return state;
  const roles = {};
  for (const label of slots) {
    roles[label] = { greenRange: [...DEFAULT_GREEN_RANGE], yellowRange: [...DEFAULT_YELLOW_RANGE] };
  }
  const policy = cloneDeep(state.policy);
  policy[TABLE_NAMES.CPRRange][ocName] = roles;
  return { ...state, policy };
}

/** 移除整个 OC 的 CPR 设置（恢复未设置）。 */
export function removeOcCpr(state, ocName) {
  if (
    !isPlainObject(state.policy[TABLE_NAMES.CPRRange]) ||
    !hasOwn(state.policy[TABLE_NAMES.CPRRange], ocName)
  ) {
    return state;
  }
  const policy = cloneDeep(state.policy);
  delete policy[TABLE_NAMES.CPRRange][ocName];
  return { ...state, policy };
}

/** 移除单个岗位区间。 */
export function removeSlotRange(state, ocName, label) {
  if (!isPlainObject(state.policy[TABLE_NAMES.CPRRange])) return state;
  const roles = state.policy[TABLE_NAMES.CPRRange][ocName];
  if (!isPlainObject(roles) || !hasOwn(roles, label)) return state;
  const policy = cloneDeep(state.policy);
  delete policy[TABLE_NAMES.CPRRange][ocName][label];
  return { ...state, policy };
}

/** 显式添加官方存在但尚未设置的岗位区间（预填绿 65–100 / 黄 0–0）。 */
export function addSlotRange(state, ocName, label) {
  if (!isPlainObject(state.policy[TABLE_NAMES.CPRRange])) return state;
  const officialSlots = officialOcMap(state.snapshot).get(ocName);
  if (!officialSlots || !officialSlots.includes(label)) return state;
  const roles = state.policy[TABLE_NAMES.CPRRange][ocName];
  if (!isPlainObject(roles) || hasOwn(roles, label)) return state;
  const policy = cloneDeep(state.policy);
  policy[TABLE_NAMES.CPRRange][ocName][label] = {
    greenRange: [...DEFAULT_GREEN_RANGE],
    yellowRange: [...DEFAULT_YELLOW_RANGE],
  };
  return { ...state, policy };
}

/** 输入框文本转编辑值：可解析为有限数字时存数字，空串/非法文本原样保留供校验报错。 */
export function parseRangeInput(raw) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (text === '') return '';
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

/** 编辑值转输入框显示文本。 */
export function formatRangeInput(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return value;
  return '';
}

/** 修改某个岗位区间的单个数值（field 为 g0 / g1 / y0 / y1）。 */
export function setRangeValue(state, ocName, label, field, rawValue) {
  const position = RANGE_FIELD_POSITIONS[field];
  if (!position) return state;
  if (!isPlainObject(state.policy[TABLE_NAMES.CPRRange])) return state;
  const roles = state.policy[TABLE_NAMES.CPRRange][ocName];
  if (!isPlainObject(roles) || !isPlainObject(roles[label])) return state;
  const policy = cloneDeep(state.policy);
  const item = policy[TABLE_NAMES.CPRRange][ocName][label];
  const [key, index] = position;
  const values = Array.isArray(item[key]) ? item[key] : [];
  while (values.length <= index) values.push(undefined);
  values[index] = parseRangeInput(rawValue);
  item[key] = values;
  return { ...state, policy };
}

/** 切换名单项：只允许当前官方快照的标准 OC 名；新增项按官方顺序追加在已有条目之后。 */
export function toggleListMembership(state, table, ocName) {
  if (!LIST_TABLES.includes(table)) return state;
  const current = state.policy[table];
  if (!Array.isArray(current)) return state;

  const index = current.indexOf(ocName);
  if (index >= 0) {
    const policy = cloneDeep(state.policy);
    policy[table] = current.filter((item) => item !== ocName);
    return { ...state, policy };
  }

  const official = officialOcMap(state.snapshot);
  if (!official.has(ocName)) return state;

  const baselineList = Array.isArray(state.baselinePolicy[table]) ? state.baselinePolicy[table] : [];
  const baselineSet = new Set(baselineList);
  const officialOrder = new Map(Array.from(official.keys()).map((name, order) => [name, order]));
  const next = [...current, ocName];
  const existing = baselineList.filter((item) => next.includes(item));
  const added = next.filter((item) => !baselineSet.has(item));
  added.sort(
    (a, b) =>
      (officialOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
      (officialOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
  );

  const policy = cloneDeep(state.policy);
  policy[table] = [...existing, ...added];
  return { ...state, policy };
}

/** 检查人工策略对当前快照的失效引用（未知 OC、未知岗位、名单中快照不存在的项）。 */
export function checkPolicyReferences(policy, snapshot) {
  const official = officialOcMap(snapshot);
  const source = isPlainObject(policy) ? policy : {};
  const cpr = isPlainObject(source[TABLE_NAMES.CPRRange]) ? source[TABLE_NAMES.CPRRange] : {};
  const cprUnknownOcs = [];
  const cprUnknownSlots = [];

  for (const ocName of Object.keys(cpr)) {
    const officialSlots = official.get(ocName);
    if (!officialSlots) {
      cprUnknownOcs.push(ocName);
      continue;
    }
    const roles = cpr[ocName];
    if (!isPlainObject(roles)) continue;
    const labelSet = new Set(officialSlots);
    for (const label of Object.keys(roles)) {
      if (!labelSet.has(label)) cprUnknownSlots.push({ oc: ocName, label });
    }
  }

  const listUnknown = {};
  for (const table of LIST_TABLES) {
    const list = Array.isArray(source[table]) ? source[table] : [];
    const unknown = [];
    for (const item of list) {
      if (typeof item === 'string' && !official.has(item) && !unknown.includes(item)) unknown.push(item);
    }
    listUnknown[table] = unknown;
  }

  return { cprUnknownOcs, cprUnknownSlots, listUnknown };
}

/**
 * 用共享校验模块校验当前编辑态策略；errors（结构性错误与失效引用）进入阻断原因，warnings 不阻断。
 * structuralErrors / referenceErrors 与共享校验模块同一分类，供界面区分展示；失效引用修正后阻断自动解除。
 */
export function validateEditor(state) {
  const result = validatePolicy(state.policy, state.snapshot);
  return {
    errors: result.errors,
    warnings: result.warnings,
    structuralErrors: result.structuralErrors,
    referenceErrors: result.referenceErrors,
    blocking: result.errors.length > 0,
    blockingReasons: result.errors.map((item) => item.message),
  };
}

function cprOcPrefix(ocName) {
  return `policy.${TABLE_NAMES.CPRRange}[${JSON.stringify(ocName)}]`;
}

function cprSlotPrefix(ocName, label) {
  return `${cprOcPrefix(ocName)}[${JSON.stringify(label)}]`;
}

/** 取某个岗位的校验问题（错误与警告）。 */
export function issuesForCprSlot(issues, ocName, label) {
  const prefix = cprSlotPrefix(ocName, label);
  return issues.filter(
    (item) =>
      item.path === prefix || item.path.startsWith(`${prefix}.`) || item.path.startsWith(`${prefix}[`),
  );
}

/** 取某个 OC 层级的校验问题（不含岗位区间内部路径）。 */
export function issuesForCprOc(issues, ocName) {
  const prefix = cprOcPrefix(ocName);
  return issues.filter((item) => item.path === prefix || item.path.startsWith(`${prefix}.`));
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!deepEqual(a[index], b[index])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

/** 计算当前策略相对 main 基线的结构化差异（三张表）。 */
export function computePolicyDiff(baselinePolicy, currentPolicy) {
  const base = isPlainObject(baselinePolicy) ? baselinePolicy : {};
  const current = isPlainObject(currentPolicy) ? currentPolicy : {};

  const lists = {};
  for (const table of LIST_TABLES) {
    const baseList = Array.isArray(base[table]) ? base[table] : [];
    const curList = Array.isArray(current[table]) ? current[table] : [];
    lists[table] = {
      added: curList.filter((item) => !baseList.includes(item)),
      removed: baseList.filter((item) => !curList.includes(item)),
    };
  }

  const baseCpr = isPlainObject(base[TABLE_NAMES.CPRRange]) ? base[TABLE_NAMES.CPRRange] : {};
  const curCpr = isPlainObject(current[TABLE_NAMES.CPRRange]) ? current[TABLE_NAMES.CPRRange] : {};
  const ocAdded = Object.keys(curCpr).filter((oc) => !hasOwn(baseCpr, oc));
  const ocRemoved = Object.keys(baseCpr).filter((oc) => !hasOwn(curCpr, oc));
  const slotsAdded = [];
  const slotsChanged = [];
  const slotsRemoved = [];

  for (const oc of Object.keys(curCpr)) {
    if (!hasOwn(baseCpr, oc)) continue;
    const baseRoles = isPlainObject(baseCpr[oc]) ? baseCpr[oc] : {};
    const curRoles = isPlainObject(curCpr[oc]) ? curCpr[oc] : {};
    for (const slot of Object.keys(curRoles)) {
      if (!hasOwn(baseRoles, slot)) {
        slotsAdded.push({ oc, slot, after: cloneDeep(curRoles[slot]) });
      } else if (!deepEqual(baseRoles[slot], curRoles[slot])) {
        slotsChanged.push({
          oc,
          slot,
          before: cloneDeep(baseRoles[slot]),
          after: cloneDeep(curRoles[slot]),
        });
      }
    }
    for (const slot of Object.keys(baseRoles)) {
      if (!hasOwn(curRoles, slot)) {
        slotsRemoved.push({ oc, slot, before: cloneDeep(baseRoles[slot]) });
      }
    }
  }

  return {
    lists,
    cpr: { ocAdded, ocRemoved, slotsAdded, slotsChanged, slotsRemoved },
  };
}

/** 汇总改动数：每个增删名单项、增删 OC、增删改岗位、快照刷新各计 1 处。 */
export function computeChangeSummary(state) {
  const diff = computePolicyDiff(state.baselinePolicy, state.policy);
  const cprCount =
    diff.cpr.ocAdded.length +
    diff.cpr.ocRemoved.length +
    diff.cpr.slotsAdded.length +
    diff.cpr.slotsChanged.length +
    diff.cpr.slotsRemoved.length;
  const notDoCount =
    diff.lists[TABLE_NAMES.OC_NOT_DO].added.length + diff.lists[TABLE_NAMES.OC_NOT_DO].removed.length;
  const restrictCount =
    diff.lists[TABLE_NAMES.RESTRICTION_OC_LIST].added.length +
    diff.lists[TABLE_NAMES.RESTRICTION_OC_LIST].removed.length;
  const snapshotCount = state.snapshotRefreshed ? 1 : 0;
  return {
    diff,
    dirtyCount: cprCount + notDoCount + restrictCount + snapshotCount,
    breakdown: {
      [TABLE_NAMES.CPRRange]: cprCount,
      [TABLE_NAMES.OC_NOT_DO]: notDoCount,
      [TABLE_NAMES.RESTRICTION_OC_LIST]: restrictCount,
      snapshot: snapshotCount,
    },
    snapshotChanged: snapshotCount > 0,
  };
}

function stableJson(value) {
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => {
        const text = stableJson(item);
        return text === undefined ? 'null' : text;
      })
      .join(',')}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return JSON.stringify(value);
  }
  return JSON.stringify(String(value));
}

/** 当前内容签名：对键顺序不敏感，用于判断「已导出」后是否又有改动。 */
export function computeContentSignature(state) {
  return stableJson({
    policy: state.policy,
    snapshot: state.snapshotRefreshed ? state.snapshot : null,
  });
}

/** 记录已导出：保存当前内容签名。 */
export function markExported(state) {
  return { ...state, exportedSignature: computeContentSignature(state) };
}

/**
 * 导出状态：
 *  - clean：无改动
 *  - exported：有改动且内容与上次导出一致（已导出 · 等待提交）
 *  - dirty：有未导出改动（或从未导出）
 */
export function getExportStatus(state) {
  const signature = computeContentSignature(state);
  const summary = computeChangeSummary(state);
  if (summary.dirtyCount === 0) {
    return { status: 'clean', dirtyCount: 0, unexportedCount: 0, signature };
  }
  if (state.exportedSignature !== null && state.exportedSignature === signature) {
    return { status: 'exported', dirtyCount: summary.dirtyCount, unexportedCount: 0, signature };
  }
  return {
    status: 'dirty',
    dirtyCount: summary.dirtyCount,
    unexportedCount: summary.dirtyCount,
    signature,
  };
}
