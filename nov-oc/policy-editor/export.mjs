// nov-oc 策略编辑器导出纯逻辑：待提交文件构建与确定序列化、可视化策略差异与原始 JSON 行级差异。
//
// 零依赖、标准 ESM，浏览器与 Node 共用；不读写 DOM、不联网、不持久化。
// 约定：
//   - 待提交文件结构：{ formatVersion: 1, exportedAt, policy, snapshot? }；
//     snapshot 仅在快照已刷新并应用（state.snapshotRefreshed）时存在，内容为完整官方原始响应。
//   - policy 只输出三张表，表顺序固定 OC_NOT_DO、CPRRange、RESTRICTION_OC_LIST；
//     已有条目保持基线加载顺序，新增 OC/岗位按官方 API 原始顺序（非槽位编号排序）追加；不含 key 或运行态临时字段。
//   - 序列化：2 空格缩进、LF 换行、末尾换行；文件名使用 UTC 时间戳。

import { cloneDeep, computePolicyDiff } from './editor.mjs';
import {
  LIST_TABLES,
  POLICY_TABLES,
  TABLE_LABELS,
  TABLE_NAMES,
  validateSnapshot,
} from './policy-schema.mjs';
import { isPlainObject } from './util.mjs';

export const PENDING_FILE_FORMAT_VERSION = 1;
export const PENDING_TABLE_ORDER = Object.freeze([...POLICY_TABLES]);

function officialOrders(snapshot) {
  const ocOrder = new Map();
  const slotOrderByOc = new Map();
  const validation = validateSnapshot(snapshot);
  // validateSnapshot 保留 Torn API 原始 OC/岗位数组顺序；此处按原始顺序建立追加排名。
  validation.ocs.forEach((oc, index) => {
    ocOrder.set(oc.name, index);
    slotOrderByOc.set(oc.name, new Map(oc.slots.map((slot, slotIndex) => [slot.label, slotIndex])));
  });
  return { ocOrder, slotOrderByOc };
}

function rankOf(rankMap, key) {
  if (rankMap && rankMap.has(key)) return rankMap.get(key);
  return Number.MAX_SAFE_INTEGER;
}

function orderKeys(baselineKeys, currentKeys, rankMap) {
  const baseSet = new Set(baselineKeys);
  const currentSet = new Set(currentKeys);
  const existing = baselineKeys.filter((key) => currentSet.has(key));
  const added = currentKeys.filter((key) => !baseSet.has(key));
  added.sort((a, b) => rankOf(rankMap, a) - rankOf(rankMap, b));
  return [...existing, ...added];
}

/**
 * 按确定顺序整理策略三张表：表顺序固定、已有条目保持基线加载顺序、
 * 新增 OC/岗位按官方快照顺序追加；只保留三张表（丢弃运行态临时字段）。
 */
export function orderPolicyForExport(baselinePolicy, currentPolicy, snapshot) {
  const base = isPlainObject(baselinePolicy) ? baselinePolicy : {};
  const current = isPlainObject(currentPolicy) ? currentPolicy : {};
  const { ocOrder, slotOrderByOc } = officialOrders(snapshot);

  const ordered = {};
  for (const table of PENDING_TABLE_ORDER) {
    if (table === TABLE_NAMES.CPRRange) {
      const baseCpr = isPlainObject(base[TABLE_NAMES.CPRRange])
        ? base[TABLE_NAMES.CPRRange]
        : {};
      const curCpr = isPlainObject(current[TABLE_NAMES.CPRRange])
        ? current[TABLE_NAMES.CPRRange]
        : {};
      const ocNames = orderKeys(Object.keys(baseCpr), Object.keys(curCpr), ocOrder);
      const cpr = {};
      for (const ocName of ocNames) {
        const roles = curCpr[ocName];
        if (!isPlainObject(roles)) {
          cpr[ocName] = cloneDeep(roles);
          continue;
        }
        const baseRoles = isPlainObject(baseCpr[ocName]) ? baseCpr[ocName] : {};
        const labels = orderKeys(
          Object.keys(baseRoles),
          Object.keys(roles),
          slotOrderByOc.get(ocName),
        );
        const orderedRoles = {};
        for (const label of labels) orderedRoles[label] = cloneDeep(roles[label]);
        cpr[ocName] = orderedRoles;
      }
      ordered[table] = cpr;
      continue;
    }

    const baseList = Array.isArray(base[table]) ? base[table] : [];
    const curList = Array.isArray(current[table]) ? current[table] : [];
    ordered[table] = cloneDeep(orderKeys(baseList, curList, ocOrder));
  }
  return ordered;
}

function toValidDate(value) {
  const date =
    value === undefined || value === null ? new Date() : value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('exportedAt 不是有效时间');
  return date;
}

/** 统一为 ISO 8601 UTC 字符串；未提供时取当前时间。 */
export function normalizeExportedAt(value) {
  return toValidDate(value).toISOString();
}

/** 构建待提交文件对象（不修改传入的编辑状态）。 */
export function buildPendingFile(state, options = {}) {
  const exportedAt = normalizeExportedAt(options.exportedAt);
  const policy = orderPolicyForExport(state.baselinePolicy, state.policy, state.snapshot);
  const bundle = {
    formatVersion: PENDING_FILE_FORMAT_VERSION,
    exportedAt,
    policy,
  };
  if (state.snapshotRefreshed === true) bundle.snapshot = cloneDeep(state.snapshot);
  return bundle;
}

/** 确定序列化：2 空格缩进、LF、末尾换行。 */
export function serializePendingFile(bundle) {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/** 待提交文件名：nov-oc-policy-change-<UTC YYYYMMDD-HHmmss>.json。 */
export function pendingFileName(exportedAt) {
  const date = toValidDate(exportedAt);
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  const stamp =
    `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `nov-oc-policy-change-${stamp}.json`;
}

function rangeRowsOf(roles) {
  if (!isPlainObject(roles)) return [];
  return Object.keys(roles).map((label) => ({ label, item: cloneDeep(roles[label]) }));
}

/**
 * 策略可视化差异：按受影响的 CPR OC 分组列出岗位区间改动，并汇总两张名单的增删。
 * 返回值供导出确认弹窗逐卡渲染，纯数据结构、不含 HTML。
 */
export function computeExportVisualDiff(baselinePolicy, currentPolicy) {
  const base = isPlainObject(baselinePolicy) ? baselinePolicy : {};
  const current = isPlainObject(currentPolicy) ? currentPolicy : {};
  const diff = computePolicyDiff(base, current);
  const baseCpr = isPlainObject(base[TABLE_NAMES.CPRRange]) ? base[TABLE_NAMES.CPRRange] : {};
  const curCpr = isPlainObject(current[TABLE_NAMES.CPRRange])
    ? current[TABLE_NAMES.CPRRange]
    : {};

  const addedByOc = new Map();
  const changedByOc = new Map();
  const removedByOc = new Map();
  const pushTo = (map, oc, entry) => {
    if (!map.has(oc)) map.set(oc, []);
    map.get(oc).push(entry);
  };
  for (const item of diff.cpr.slotsAdded) {
    pushTo(addedByOc, item.oc, { label: item.slot, after: cloneDeep(item.after) });
  }
  for (const item of diff.cpr.slotsChanged) {
    pushTo(changedByOc, item.oc, {
      label: item.slot,
      before: cloneDeep(item.before),
      after: cloneDeep(item.after),
    });
  }
  for (const item of diff.cpr.slotsRemoved) {
    pushTo(removedByOc, item.oc, { label: item.slot, before: cloneDeep(item.before) });
  }

  const ocAdded = diff.cpr.ocAdded.map((name) => ({
    name,
    roles: cloneDeep(isPlainObject(curCpr[name]) ? curCpr[name] : {}),
  }));

  const ocChanged = [];
  for (const name of Object.keys(curCpr)) {
    const added = addedByOc.get(name) || [];
    const changed = changedByOc.get(name) || [];
    const removed = removedByOc.get(name) || [];
    if (added.length === 0 && changed.length === 0 && removed.length === 0) continue;
    const roles = isPlainObject(curCpr[name]) ? curCpr[name] : {};
    const slots = [];
    for (const label of Object.keys(roles)) {
      const addedEntry = added.find((entry) => entry.label === label);
      if (addedEntry) {
        slots.push({ label, kind: 'added', after: addedEntry.after });
        continue;
      }
      const changedEntry = changed.find((entry) => entry.label === label);
      if (changedEntry) {
        slots.push({ label, kind: 'changed', before: changedEntry.before, after: changedEntry.after });
      }
    }
    for (const entry of removed) {
      slots.push({ label: entry.label, kind: 'removed', before: entry.before });
    }
    const unchangedCount = Math.max(0, Object.keys(roles).length - added.length - changed.length);
    ocChanged.push({ name, slots, unchangedCount });
  }

  const ocRemoved = diff.cpr.ocRemoved.map((name) => ({
    name,
    roles: cloneDeep(isPlainObject(baseCpr[name]) ? baseCpr[name] : {}),
  }));

  const lists = [];
  for (const table of LIST_TABLES) {
    const { added, removed } = diff.lists[table];
    if (added.length === 0 && removed.length === 0) continue;
    lists.push({ table, label: TABLE_LABELS[table], added: [...added], removed: [...removed] });
  }

  let slotAdded = 0;
  let slotChanged = 0;
  let slotRemoved = 0;
  for (const item of ocChanged) {
    for (const slot of item.slots) {
      if (slot.kind === 'added') slotAdded += 1;
      else if (slot.kind === 'removed') slotRemoved += 1;
      else slotChanged += 1;
    }
  }
  const listAdded = lists.reduce((sum, item) => sum + item.added.length, 0);
  const listRemoved = lists.reduce((sum, item) => sum + item.removed.length, 0);
  // total 与 computeChangeSummary 的 dirtyCount 口径一致：OC 增删各计 1，岗位增删改各计 1，名单增删项各计 1。
  const total =
    ocAdded.length + ocRemoved.length + slotAdded + slotChanged + slotRemoved + listAdded + listRemoved;

  return {
    cpr: { ocAdded, ocRemoved, ocChanged },
    lists,
    counts: {
      ocAdded: ocAdded.length,
      ocRemoved: ocRemoved.length,
      ocChanged: ocChanged.length,
      slotAdded,
      slotChanged,
      slotRemoved,
      listAdded,
      listRemoved,
      total,
    },
    hasChanges: total > 0,
  };
}

function diffLineOps(beforeLines, afterLines, context = 2) {
  const n = beforeLines.length;
  const m = afterLines.length;
  const lcs = [];
  for (let i = 0; i <= n; i += 1) lcs.push(new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] =
        beforeLines[i] === afterLines[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      ops.push({ type: 'same', text: beforeLines[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      ops.push({ type: 'del', text: beforeLines[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', text: afterLines[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ type: 'del', text: beforeLines[i++] });
  while (j < m) ops.push({ type: 'add', text: afterLines[j++] });

  let adds = 0;
  let dels = 0;
  for (const op of ops) {
    if (op.type === 'add') adds += 1;
    else if (op.type === 'del') dels += 1;
  }
  if (adds === 0 && dels === 0) return { adds: 0, dels: 0, lines: [] };

  const keep = new Uint8Array(ops.length);
  for (let index = 0; index < ops.length; index += 1) {
    if (ops[index].type === 'same') continue;
    const from = Math.max(0, index - context);
    const to = Math.min(ops.length - 1, index + context);
    for (let cursor = from; cursor <= to; cursor += 1) keep[cursor] = 1;
  }
  const lines = [];
  let skipped = 0;
  for (let index = 0; index < ops.length; index += 1) {
    if (!keep[index]) {
      skipped += 1;
      continue;
    }
    if (skipped > 0) {
      lines.push({ type: 'skip', text: `省略 ${skipped} 行未变化` });
      skipped = 0;
    }
    lines.push(ops[index]);
  }
  if (skipped > 0) lines.push({ type: 'skip', text: `末尾省略 ${skipped} 行未变化` });
  return { adds, dels, lines };
}

/**
 * 原始 policy.json 的行级差异（LCS，带前后 2 行上下文，其余未变化行折叠为 skip）。
 * 两侧直接按 2 空格格式化当前基线与编辑态对象，保留真实键顺序与多出的字段。
 */
export function diffPolicyJson(baselinePolicy, currentPolicy) {
  const beforeLines = JSON.stringify(isPlainObject(baselinePolicy) ? baselinePolicy : {}, null, 2).split(
    '\n',
  );
  const afterLines = JSON.stringify(isPlainObject(currentPolicy) ? currentPolicy : {}, null, 2).split(
    '\n',
  );
  return diffLineOps(beforeLines, afterLines);
}
