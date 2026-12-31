#!/usr/bin/env node
// nov-oc 数据制品生成器。
//
// 输入：
//   官方快照   data/torn-organizedcrimes.json  （Torn /faction/crimes 响应，命名权威）
//   权重源     GET https://tornprobability.com:3000/api/GetRoleWeights
//   人工策略   data/policy.json
//   上次制品   data.json（仅用于真实权重 OC 消失保护与 --check 比对）
// 输出：
//   data.json  （顶层五张表，不含 updatedAt，2 空格缩进、LF、末尾换行，确定性输出）
//
// 设计：
//   - 业务规则全部在纯函数 buildData() 内；命令行只负责取数、落盘、退出码。
//   - 全部校验通过后才写临时文件并原子替换目标；任何失败都不触碰目标文件。
//   - Node >= 18，零运行时依赖，使用内置 fetch。
//
// 测试专用环境变量（生产不需要、也不要求设置；未设置时始终真实请求权重源）：
//   NOV_OC_ROOT          覆盖项目根目录（默认为本脚本上一级目录），用于离线测试。
//   NOV_OC_WEIGHTS_FILE  用本地 JSON 文件内容代替网络权重响应，用于离线测试。

import fsp from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const WEIGHTS_URL = 'https://tornprobability.com:3000/api/GetRoleWeights';
export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_RETRIES = 2;

// 顶层表顺序固定。
export const TABLE_ORDER = [
  'OC_NOT_DO',
  'INFLUENCE',
  'CPRRange',
  'RESTRICTION_OC_LIST',
  'MANAGER_CARE',
];

// policy.json 必须且仅包含的四张表。
export const POLICY_TABLES = [
  'OC_NOT_DO',
  'CPRRange',
  'RESTRICTION_OC_LIST',
  'MANAGER_CARE',
];

// 其中三张是 OC 名字符串名单。
export const LIST_TABLES = ['OC_NOT_DO', 'RESTRICTION_OC_LIST', 'MANAGER_CARE'];

// 权重数值契约：单值区间 [-0.01, 100.01]，同一 OC 合计 100±0.01。
export const WEIGHT_MIN = -0.01;
export const WEIGHT_MAX = 100.01;
export const WEIGHT_TOTAL = 100;
export const WEIGHT_TOLERANCE = 0.01;

// 浮点累加噪声余量（只用于合计容差判断，不用于单值区间）。
const FLOAT_EPSILON = 1e-9;

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(SCRIPT_DIR, '..');

const USAGE = [
  '用法：node tools/build-data.mjs [--check] [--allow-removals]',
  '  --check            只拉取并校验，与已提交 data.json 比对内容（忽略换行符/BOM 差异），不写任何文件',
  '  --allow-removals   放宽“已有真实权重的 OC 从权重源消失即失败”的保护（默认关闭）',
  '',
].join('\n');

/**
 * 归一化名称：转小写并去除非字母数字字符。
 * OC 名与权重键、岗位 label 与权重键都按该结果配对。
 */
export function normalizeName(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fail(message) {
  throw new Error(message);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function slotNumber(id) {
  return Number(id.slice(1));
}

// ---------------------------------------------------------------------------
// 输入校验
// ---------------------------------------------------------------------------

/**
 * 校验官方快照并提取生成器需要的最小结构：
 *   [{ name, norm, slots: [{ id, label, normLabel }] }]，岗位按 position_info.id 升序。
 */
function parseSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) {
    fail('官方快照结构非法：顶层不是对象');
  }
  if (!Array.isArray(snapshot.organizedcrimes)) {
    fail('官方快照结构非法：缺少 organizedcrimes 数组');
  }
  if (snapshot.organizedcrimes.length === 0) {
    fail('官方快照结构非法：organizedcrimes 为空');
  }

  const seenNames = new Map();
  const ocs = [];

  snapshot.organizedcrimes.forEach((oc, index) => {
    if (!isPlainObject(oc)) {
      fail(`官方快照结构非法：organizedcrimes[${index}] 不是对象`);
    }
    if (typeof oc.name !== 'string' || oc.name.trim() === '') {
      fail(`官方快照结构非法：organizedcrimes[${index}] 缺少有效 name`);
    }
    const name = oc.name;
    const norm = normalizeName(name);
    if (norm === '') {
      fail(`官方快照结构非法：OC 名称 "${name}" 归一化后为空`);
    }
    if (seenNames.has(norm)) {
      fail(`官方快照结构非法：OC 名称重复（归一化后）"${name}" 与 "${seenNames.get(norm)}"`);
    }
    seenNames.set(norm, name);

    if (!Array.isArray(oc.slots) || oc.slots.length === 0) {
      fail(`官方快照结构非法：OC "${name}" 缺少 slots 或 slots 为空`);
    }

    const seenLabels = new Set();
    const seenIds = new Set();
    const slots = [];

    oc.slots.forEach((slot, slotIndex) => {
      const where = `OC "${name}" 的 slots[${slotIndex}]`;
      if (!isPlainObject(slot) || !isPlainObject(slot.position_info)) {
        fail(`官方快照结构非法：${where} 缺少 position_info`);
      }
      const { id, label } = slot.position_info;
      if (typeof id !== 'string' || !/^P\d+$/.test(id)) {
        fail(`官方快照结构非法：${where} 的 position_info.id 非法（应为 P1…Pn）`);
      }
      if (seenIds.has(id)) {
        fail(`官方快照结构非法：${where} 的 position_info.id "${id}" 在同一 OC 内重复`);
      }
      seenIds.add(id);
      if (typeof label !== 'string' || label.trim() === '') {
        fail(`官方快照结构非法：${where} 缺少 position_info.label`);
      }
      const normLabel = normalizeName(label);
      if (normLabel === '') {
        fail(`官方快照结构非法：${where} 的岗位 label "${label}" 归一化后为空`);
      }
      if (seenLabels.has(normLabel)) {
        fail(`官方快照结构非法：OC "${name}" 内岗位 label 重复（归一化后）"${label}"`);
      }
      seenLabels.add(normLabel);
      slots.push({ id, label, normLabel });
    });

    slots.sort((a, b) => slotNumber(a.id) - slotNumber(b.id));
    ocs.push({ name, norm, slots });
  });

  return ocs;
}

/**
 * 校验权重响应并归一化：
 *   返回 Map<规范化 OC 名, { key, roles: Map<规范化岗位键, { key, value }> }>。
 * 数值只做校验，不做任何四舍五入、截断或钳制。
 */
function parseWeights(weights) {
  if (!isPlainObject(weights)) {
    fail('权重响应非法：顶层不是对象');
  }
  const ocKeys = Object.keys(weights);
  if (ocKeys.length === 0) {
    fail('权重响应非法：为空对象，没有任何 OC 权重');
  }

  const result = new Map();
  for (const ocKey of ocKeys) {
    const normOC = normalizeName(ocKey);
    if (normOC === '') {
      fail(`权重响应非法：OC 键 "${ocKey}" 归一化后为空`);
    }
    if (result.has(normOC)) {
      fail(`权重响应非法：OC 键重复（归一化后）"${ocKey}" 与 "${result.get(normOC).key}"`);
    }
    const rawRoles = weights[ocKey];
    if (!isPlainObject(rawRoles)) {
      fail(`权重响应非法：OC "${ocKey}" 的权重不是对象`);
    }
    const roleKeys = Object.keys(rawRoles);
    if (roleKeys.length === 0) {
      fail(`权重响应非法：OC "${ocKey}" 的权重为空对象`);
    }

    const roles = new Map();
    let sum = 0;
    for (const roleKey of roleKeys) {
      const normRole = normalizeName(roleKey);
      if (normRole === '') {
        fail(`权重响应非法：OC "${ocKey}" 的岗位键 "${roleKey}" 归一化后为空`);
      }
      if (roles.has(normRole)) {
        fail(
          `权重响应非法：OC "${ocKey}" 的岗位键重复（归一化后）"${roleKey}" 与 "${roles.get(normRole).key}"`,
        );
      }
      const value = rawRoles[roleKey];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail(`权重值非法：OC "${ocKey}" 岗位 "${roleKey}" 的权重不是有限数字`);
      }
      if (value < WEIGHT_MIN || value > WEIGHT_MAX) {
        fail(
          `权重值越界：OC "${ocKey}" 岗位 "${roleKey}" 的权重 ${value} 不在 [${WEIGHT_MIN}, ${WEIGHT_MAX}] 内`,
        );
      }
      sum += value;
      roles.set(normRole, { key: roleKey, value });
    }

    if (Math.abs(sum - WEIGHT_TOTAL) > WEIGHT_TOLERANCE + FLOAT_EPSILON) {
      fail(
        `权重合计偏离：OC "${ocKey}" 的权重合计为 ${sum}，应在 ${WEIGHT_TOTAL}±${WEIGHT_TOLERANCE} 内`,
      );
    }
    result.set(normOC, { key: ocKey, roles });
  }
  return result;
}

/**
 * 校验人工策略并复制成不再与入参共享引用的四张表。
 * 策略中的 OC 名与岗位 label 必须精确存在于官方快照；允许引用仅有占位权重的 OC。
 */
function parsePolicy(policy, ocs) {
  if (!isPlainObject(policy)) {
    fail('人工策略非法：顶层不是对象');
  }

  const actualKeys = Object.keys(policy);
  const missing = POLICY_TABLES.filter((key) => !actualKeys.includes(key));
  const extra = actualKeys.filter((key) => !POLICY_TABLES.includes(key));
  if (missing.length > 0 || extra.length > 0) {
    const parts = [];
    if (missing.length > 0) parts.push(`缺少 ${missing.join('、')}`);
    if (extra.length > 0) parts.push(`多出 ${extra.join('、')}`);
    fail(`人工策略非法：顶层必须恰好包含 ${POLICY_TABLES.join('、')} 四张表（${parts.join('；')}）`);
  }

  const ocByName = new Map(ocs.map((oc) => [oc.name, oc]));

  const lists = {};
  for (const table of LIST_TABLES) {
    const value = policy[table];
    if (!Array.isArray(value)) {
      fail(`人工策略非法：${table} 必须是字符串数组`);
    }
    const seen = new Set();
    for (const item of value) {
      if (typeof item !== 'string') {
        fail(`人工策略非法：${table} 含非字符串元素`);
      }
      if (!ocByName.has(item)) {
        fail(`人工策略非法：${table} 引用未知 OC 名 "${item}"（不在官方快照中）`);
      }
      if (seen.has(item)) {
        fail(`人工策略非法：${table} 含重复 OC 名 "${item}"`);
      }
      seen.add(item);
    }
    lists[table] = [...value];
  }

  const rawCpr = policy.CPRRange;
  if (!isPlainObject(rawCpr)) {
    fail('人工策略非法：CPRRange 必须是对象');
  }
  const normalizeRange = (range, where) => {
    if (!Array.isArray(range) || range.length !== 2) {
      fail(`人工策略非法：${where} 必须是两个数值的数组`);
    }
    for (const value of range) {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail(`人工策略非法：${where} 含非有限数字`);
      }
      if (value < 0 || value > 100) {
        fail(`人工策略非法：${where} 的数值 ${value} 不在 [0, 100] 内`);
      }
    }
    return [range[0], range[1]];
  };

  const cprRange = {};
  for (const [ocName, rawRoles] of Object.entries(rawCpr)) {
    const oc = ocByName.get(ocName);
    if (!oc) {
      fail(`人工策略非法：CPRRange 引用未知 OC 名 "${ocName}"（不在官方快照中）`);
    }
    if (!isPlainObject(rawRoles)) {
      fail(`人工策略非法：CPRRange["${ocName}"] 必须是对象`);
    }
    const officialLabels = new Set(oc.slots.map((slot) => slot.label));
    const copiedRoles = {};
    for (const [label, item] of Object.entries(rawRoles)) {
      if (!officialLabels.has(label)) {
        fail(`人工策略非法：CPRRange["${ocName}"] 引用未知岗位 label "${label}"（不在官方快照中）`);
      }
      if (!isPlainObject(item)) {
        fail(`人工策略非法：CPRRange["${ocName}"]["${label}"] 必须是对象`);
      }
      const itemKeys = Object.keys(item);
      const expectedKeys = ['greenRange', 'yellowRange'];
      const invalidKeys =
        itemKeys.length !== expectedKeys.length || expectedKeys.some((key) => !itemKeys.includes(key));
      if (invalidKeys) {
        fail(
          `人工策略非法：CPRRange["${ocName}"]["${label}"] 必须且仅包含 greenRange 与 yellowRange`,
        );
      }
      copiedRoles[label] = {
        greenRange: normalizeRange(item.greenRange, `CPRRange["${ocName}"]["${label}"].greenRange`),
        yellowRange: normalizeRange(item.yellowRange, `CPRRange["${ocName}"]["${label}"].yellowRange`),
      };
    }
    cprRange[ocName] = copiedRoles;
  }

  return {
    OC_NOT_DO: lists.OC_NOT_DO,
    CPRRange: cprRange,
    RESTRICTION_OC_LIST: lists.RESTRICTION_OC_LIST,
    MANAGER_CARE: lists.MANAGER_CARE,
  };
}

/**
 * 校验上次制品（只关心 INFLUENCE）：
 *   返回 Map<规范化 OC 名, { name, roles: Map<规范化岗位键, { label, value }> }>。
 */
function parsePrevious(previousData) {
  if (previousData === null || previousData === undefined) {
    return null;
  }
  if (!isPlainObject(previousData)) {
    fail('上次制品结构非法：顶层不是对象');
  }
  if (!isPlainObject(previousData.INFLUENCE)) {
    fail('上次制品结构非法：缺少 INFLUENCE 对象');
  }
  const result = new Map();
  for (const [ocName, rawRoles] of Object.entries(previousData.INFLUENCE)) {
    if (!isPlainObject(rawRoles)) {
      fail(`上次制品结构非法：INFLUENCE["${ocName}"] 不是对象`);
    }
    const roles = new Map();
    for (const [label, value] of Object.entries(rawRoles)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail(`上次制品结构非法：INFLUENCE["${ocName}"]["${label}"] 不是有限数字`);
      }
      roles.set(normalizeName(label), { label, value });
    }
    result.set(normalizeName(ocName), { name: ocName, roles });
  }
  return result;
}

// ---------------------------------------------------------------------------
// 纯函数入口
// ---------------------------------------------------------------------------

/**
 * 把官方快照、权重响应、人工策略与上次制品合并成数据制品。
 *
 * @param {object} input
 * @param {object} input.snapshot       官方 /faction/crimes 响应
 * @param {object} input.weights        权重源 GetRoleWeights 响应
 * @param {object} input.policy         data/policy.json 内容
 * @param {object|null} [input.previousData] 上次 data.json 内容（可为 null）
 * @param {boolean} [input.allowRemovals] 是否放宽“已有真实权重 OC 消失即失败”的保护
 * @returns {{ artifact: string, warnings: string[], summary: object }}
 *   artifact 为最终写入 data.json 的完整文本（2 空格缩进、LF、末尾换行）。
 *   任一校验失败直接抛出 Error，不产生部分结果。
 */
export function buildData({
  snapshot,
  weights,
  policy,
  previousData = null,
  allowRemovals = false,
} = {}) {
  const ocs = parseSnapshot(snapshot);
  const weightOCs = parseWeights(weights);
  const policyTables = parsePolicy(policy, ocs);
  const previous = parsePrevious(previousData);

  const warnings = [];

  // 权重源出现官方快照没有的 OC：说明快照过期，必须失败并要求先更新快照。
  const snapshotByNorm = new Map(ocs.map((oc) => [oc.norm, oc]));
  const unknownInWeights = [...weightOCs.values()]
    .filter((entry) => !snapshotByNorm.has(normalizeName(entry.key)))
    .map((entry) => entry.key);
  if (unknownInWeights.length > 0) {
    fail(
      `权重源包含官方快照没有的 OC：${unknownInWeights.join('、')}；请先用新的 /faction/crimes 响应更新官方快照`,
    );
  }

  // 岗位集合逐一比对：任何一侧多出/缺少都失败，绝不按数组位置配对。
  for (const oc of ocs) {
    const weightOC = weightOCs.get(oc.norm);
    if (!weightOC) continue;
    const officialLabels = oc.slots.map((slot) => slot.label);
    const missingInWeights = oc.slots
      .filter((slot) => !weightOC.roles.has(slot.normLabel))
      .map((slot) => slot.label);
    const extraInWeights = [...weightOC.roles.entries()]
      .filter(([normRole]) => !oc.slots.some((slot) => slot.normLabel === normRole))
      .map(([, role]) => role.key);
    if (missingInWeights.length > 0 || extraInWeights.length > 0) {
      const parts = [];
      if (missingInWeights.length > 0) parts.push(`权重源缺少岗位 ${missingInWeights.join('、')}`);
      if (extraInWeights.length > 0) parts.push(`权重源多出岗位 ${extraInWeights.join('、')}`);
      fail(`岗位集合不一致：OC "${oc.name}"（官方 ${officialLabels.length} 个岗位）${parts.join('；')}`);
    }
  }

  // 已有真实权重（非全 0）的 OC 从权重源消失 → 默认失败，除非显式放宽。
  if (previous) {
    const vanished = [];
    for (const [normOC, entry] of previous) {
      const hasRealWeight = [...entry.roles.values()].some((role) => role.value !== 0);
      if (hasRealWeight && !weightOCs.has(normOC)) {
        vanished.push(entry.name);
      }
    }
    if (vanished.length > 0) {
      if (!allowRemovals) {
        fail(
          `已有真实权重的 OC 在权重源中消失：${vanished.join('、')}；如确认移除请显式传 --allow-removals`,
        );
      }
      warnings.push(`已按 --allow-removals 放宽真实权重 OC 消失保护：${vanished.join('、')}`);
    }
  }

  // 生成 INFLUENCE：OC 按名称字符串升序，岗位按官方 position_info.id 顺序。
  const sortedOCs = [...ocs].sort((a, b) => compareStrings(a.name, b.name));
  const influence = {};
  const placeholders = [];
  const newEntries = new Map();

  for (const oc of sortedOCs) {
    const weightOC = weightOCs.get(oc.norm);
    const roles = {};
    const values = new Map();
    if (!weightOC) {
      for (const slot of oc.slots) {
        roles[slot.label] = 0;
        values.set(slot.normLabel, 0);
      }
      placeholders.push(oc.name);
      warnings.push(
        `占位权重：OC "${oc.name}" 在权重源中缺少数据，已按官方 ${oc.slots.length} 个岗位全量填入 0（非真实权重）`,
      );
    } else {
      for (const slot of oc.slots) {
        const value = weightOC.roles.get(slot.normLabel).value;
        roles[slot.label] = value;
        values.set(slot.normLabel, value);
      }
    }
    influence[oc.name] = roles;
    newEntries.set(oc.norm, { name: oc.name, slots: oc.slots, values });
  }

  // 相对上次制品的差异（仅用于摘要，便于 PR 审阅）。
  const addedOCs = [];
  const removedOCs = [];
  const renamedOCs = [];
  const addedSlots = [];
  const removedSlots = [];
  const renamedSlots = [];
  const changedWeights = [];

  if (previous) {
    for (const oc of sortedOCs) {
      const entry = newEntries.get(oc.norm);
      const prevEntry = previous.get(oc.norm);
      if (!prevEntry) {
        addedOCs.push(oc.name);
        continue;
      }
      if (prevEntry.name !== oc.name) {
        renamedOCs.push({ from: prevEntry.name, to: oc.name });
      }
      for (const slot of oc.slots) {
        const prevRole = prevEntry.roles.get(slot.normLabel);
        const value = entry.values.get(slot.normLabel);
        if (!prevRole) {
          addedSlots.push({ oc: oc.name, slot: slot.label });
          continue;
        }
        if (prevRole.label !== slot.label) {
          renamedSlots.push({ oc: oc.name, from: prevRole.label, to: slot.label });
        }
        if (prevRole.value !== value) {
          changedWeights.push({
            oc: oc.name,
            slot: slot.label,
            from: prevRole.value,
            to: value,
          });
        }
      }
      for (const [normRole, prevRole] of prevEntry.roles) {
        if (!entry.values.has(normRole)) {
          removedSlots.push({ oc: oc.name, slot: prevRole.label });
        }
      }
    }
    for (const [normOC, prevEntry] of previous) {
      if (!newEntries.has(normOC)) {
        removedOCs.push(prevEntry.name);
      }
    }
  }

  const slotCount = sortedOCs.reduce((total, oc) => total + oc.slots.length, 0);

  const summary = {
    ocCount: sortedOCs.length,
    slotCount,
    placeholderOCs: placeholders,
    comparedWithPrevious: previous !== null,
    addedOCs,
    removedOCs,
    renamedOCs,
    addedSlots,
    removedSlots,
    renamedSlots,
    changedWeights,
  };

  // 顶层仅五张表，顺序由 TABLE_ORDER 固定；不输出 updatedAt 或任何 API 元数据。
  const tables = {
    OC_NOT_DO: policyTables.OC_NOT_DO,
    INFLUENCE: influence,
    CPRRange: policyTables.CPRRange,
    RESTRICTION_OC_LIST: policyTables.RESTRICTION_OC_LIST,
    MANAGER_CARE: policyTables.MANAGER_CARE,
  };
  const data = Object.fromEntries(TABLE_ORDER.map((key) => [key, tables[key]]));
  const artifact = serializeArtifact(data);

  return { artifact, warnings, summary };
}

/**
 * 序列化数据制品：2 空格缩进、LF 行尾、末尾换行。
 * JSON.stringify 的结构空白恒为 \n（与运行平台无关），字符串内的换行会被转义。
 */
export function serializeArtifact(data) {
  return `${JSON.stringify(data, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// 权重拉取
// ---------------------------------------------------------------------------

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 拉取权重源。超时默认 15 秒，失败最多重试 2 次（共 3 次尝试）。
 * 网络错误、超时、非 2xx、JSON 解析失败都视为失败并重试；最终仍失败则抛出。
 */
export async function fetchWeights({
  fetchImpl = globalThis.fetch,
  url = WEIGHTS_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries = DEFAULT_RETRIES,
  sleep = defaultSleep,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    fail('当前运行环境缺少 fetch，无法拉取权重源');
  }
  const maxAttempts = retries + 1;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeoutError = new Error(`拉取权重超时（超过 ${timeoutMs} 毫秒）`);
    const timer = setTimeout(() => controller.abort(timeoutError), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`权重源返回 HTTP ${response.status}`);
      }
      const text = await response.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        throw new Error(`权重响应不是合法 JSON：${error.message}`);
      }
      return parsed;
    } catch (error) {
      lastError = controller.signal.aborted ? timeoutError : error;
      if (attempt < maxAttempts) {
        await sleep(attempt * 500);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `拉取权重失败（已尝试 ${maxAttempts} 次）：${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

// ---------------------------------------------------------------------------
// 文件读写与命令行
// ---------------------------------------------------------------------------

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

async function readJsonFile(filePath, label) {
  let text;
  try {
    text = await fsp.readFile(filePath, 'utf8');
  } catch (error) {
    fail(`读取${label}失败（${filePath}）：${error.message}`);
  }
  try {
    return JSON.parse(stripBom(text));
  } catch (error) {
    fail(`${label}不是合法 JSON（${filePath}）：${error.message}`);
  }
}

async function readFileIfExists(filePath) {
  try {
    return await fsp.readFile(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    fail(`读取已有制品失败（${filePath}）：${error.message}`);
  }
}

/**
 * 原子写入：先写同目录临时文件，再 rename 覆盖目标；失败时清理临时文件且目标保持原字节。
 */
async function writeArtifactAtomic(targetPath, artifact) {
  const dir = path.dirname(targetPath);
  const tmpName = `.${path.basename(targetPath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const tmpPath = path.join(dir, tmpName);
  try {
    await fsp.writeFile(tmpPath, artifact, { encoding: 'utf8', flag: 'wx' });
    await fsp.rename(tmpPath, targetPath);
  } catch (error) {
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // 临时文件可能尚未创建或已被清理，忽略清理失败。
    }
    fail(`写入制品失败（${targetPath}）：${error.message}`);
  }
}

function formatSummary(summary) {
  const lines = [];
  lines.push(
    `生成摘要：${summary.ocCount} 个 OC / ${summary.slotCount} 个岗位；占位权重 OC ${summary.placeholderOCs.length} 个` +
      (summary.placeholderOCs.length > 0 ? `（${summary.placeholderOCs.join('、')}）` : ''),
  );
  if (!summary.comparedWithPrevious) {
    lines.push('相对上次制品：无（未找到上次制品）');
    return lines;
  }
  lines.push(
    `相对上次制品：新增 OC ${summary.addedOCs.length}、删除 OC ${summary.removedOCs.length}、改名 OC ${summary.renamedOCs.length}、` +
      `新增岗位 ${summary.addedSlots.length}、删除岗位 ${summary.removedSlots.length}、改名岗位 ${summary.renamedSlots.length}、` +
      `权重变化 ${summary.changedWeights.length} 处`,
  );
  for (const name of summary.addedOCs) lines.push(`  + OC ${name}`);
  for (const name of summary.removedOCs) lines.push(`  - OC ${name}`);
  for (const item of summary.renamedOCs) lines.push(`  ~ OC 改名 ${item.from} -> ${item.to}`);
  for (const item of summary.addedSlots) lines.push(`  + 岗位 ${item.oc} / ${item.slot}`);
  for (const item of summary.removedSlots) lines.push(`  - 岗位 ${item.oc} / ${item.slot}`);
  for (const item of summary.renamedSlots) {
    lines.push(`  ~ 岗位改名 ${item.oc} / ${item.from} -> ${item.to}`);
  }
  for (const item of summary.changedWeights) {
    lines.push(`  ~ 权重 ${item.oc} / ${item.slot}: ${item.from} -> ${item.to}`);
  }
  return lines;
}

/**
 * 命令行主逻辑（可注入依赖，便于离线测试）。
 *
 * @param {string[]} argv 命令行参数（不含 node 与脚本路径）
 * @param {object} [deps]
 * @param {string} [deps.rootDir]        项目根目录（默认脚本上一级目录）
 * @param {Function} [deps.loadWeights]  取权重响应的异步函数（默认真实 fetch）
 * @param {object} [deps.stdout]         输出流
 * @param {object} [deps.stderr]         错误流
 * @returns {Promise<number>} 进程退出码
 */
export async function runCli(argv, deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const rootDir = deps.rootDir ?? DEFAULT_ROOT_DIR;
  const loadWeights = deps.loadWeights ?? (() => fetchWeights());

  let check = false;
  let allowRemovals = false;
  for (const arg of argv) {
    if (arg === '--check') {
      check = true;
    } else if (arg === '--allow-removals') {
      allowRemovals = true;
    } else if (arg === '--help' || arg === '-h') {
      stdout.write(USAGE);
      return 0;
    } else {
      stderr.write(`未知参数：${arg}\n${USAGE}`);
      return 2;
    }
  }

  try {
    const snapshotPath = path.join(rootDir, 'data', 'torn-organizedcrimes.json');
    const policyPath = path.join(rootDir, 'data', 'policy.json');
    const targetPath = path.join(rootDir, 'data.json');

    const snapshot = await readJsonFile(snapshotPath, '官方快照');
    const policy = await readJsonFile(policyPath, '人工策略');

    const previousBytes = await readFileIfExists(targetPath);
    let previousData = null;
    if (previousBytes !== null) {
      try {
        previousData = JSON.parse(stripBom(previousBytes.toString('utf8')));
      } catch (error) {
        fail(`已有制品不是合法 JSON（${targetPath}）：${error.message}`);
      }
    }

    const weights = await loadWeights();
    const { artifact, warnings, summary } = buildData({
      snapshot,
      weights,
      policy,
      previousData,
      allowRemovals,
    });

    const lines = formatSummary(summary);
    if (warnings.length > 0) {
      lines.unshift(...warnings.map((warning) => `告警：${warning}`));
    }

    if (check) {
      stdout.write(`${lines.join('\n')}\n`);
      if (previousBytes === null) {
        stderr.write(`检查失败：缺少已提交的制品 ${targetPath}\n`);
        return 1;
      }
      // 工作区在 core.autocrlf=true 下会被检出为 CRLF，换行差异不算漂移；BOM 同理忽略。
      const committedNormalized = stripBom(previousBytes.toString('utf8')).replace(/\r\n/g, '\n');
      if (Buffer.compare(Buffer.from(committedNormalized, 'utf8'), Buffer.from(artifact, 'utf8')) !== 0) {
        stderr.write(`检查失败：生成的制品与已提交的 ${targetPath} 不一致（漂移）\n`);
        return 1;
      }
      stdout.write(`检查通过：${targetPath} 与生成结果一致（忽略换行符/BOM 差异）\n`);
      return 0;
    }

    await writeArtifactAtomic(targetPath, artifact);
    stdout.write(`${lines.join('\n')}\n已写入 ${targetPath}\n`);
    return 0;
  } catch (error) {
    stderr.write(`生成失败：${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

async function main() {
  const deps = {};
  // 测试专用钩子：仅在显式设置时生效，生产运行无需设置任何环境变量。
  if (process.env.NOV_OC_ROOT) {
    deps.rootDir = path.resolve(process.env.NOV_OC_ROOT);
  }
  if (process.env.NOV_OC_WEIGHTS_FILE) {
    const weightsFile = path.resolve(process.env.NOV_OC_WEIGHTS_FILE);
    deps.loadWeights = async () => {
      const text = await fsp.readFile(weightsFile, 'utf8');
      try {
        return JSON.parse(stripBom(text));
      } catch (error) {
        throw new Error(`测试权重文件不是合法 JSON（${weightsFile}）：${error.message}`);
      }
    };
  }
  return runCli(process.argv.slice(2), deps);
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  // 顶层 await：Node >= 18 ESM 支持。
  process.exitCode = await main();
}
