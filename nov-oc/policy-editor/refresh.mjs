// nov-oc 策略编辑器刷新纯逻辑：Torn 官方快照请求与校验、快照可视化差异、候选快照策略引用检查。
//
// 零依赖、标准 ESM，浏览器与 Node 共用；不读写 DOM、不读写浏览器存储、不打印日志。
// 约定：
//   - requestTornSnapshot 只返回结构化结果，错误信息全为可读中文，且绝不包含 API key 或请求 URL。
//   - validateTornResponse 校验通过时返回完整原始响应对象的深拷贝（不裁剪字段，供待提交文件 snapshot 字段保存）。
//   - Torn API key 只经调用方传入本模块，不在模块内保存；查询参数固定为 ?key=<encoded>&comment=nov-oc-policy-editor。
//   - computeSnapshotDiff 只比较命名/结构相关字段：OC 增删、difficulty、spawn、前置、岗位改名/新增/移除/顺序、
//     顶层 OC 顺序；描述等非结构字段变化不视为快照差异。
//     岗位顺序按 Torn API 原始数组顺序比较（共享归一化保留原序），仅原始顺序变化也会识别为岗位顺序变化。
//   - checkCandidateSnapshotReferences 返回候选快照下当前策略的失效引用清单（纯数据，供界面渲染）。

import { checkPolicyReferences, cloneDeep } from './editor.mjs';
import {
  LIST_TABLES,
  TABLE_LABELS,
  TABLE_NAMES,
  normalizeName,
  validateSnapshot,
} from './policy-schema.mjs';
import { isPlainObject } from './util.mjs';

export const TORN_API_URL = 'https://api.torn.com/v2/torn/organizedcrimes';
export const TORN_API_COMMENT = 'nov-oc-policy-editor';
export const TORN_TIMEOUT_MS = 20000;

/** Torn 官方快照请求地址：key 需 encodeURIComponent，comment 固定。 */
export function buildTornSnapshotUrl(key) {
  return `${TORN_API_URL}?key=${encodeURIComponent(key)}&comment=${TORN_API_COMMENT}`;
}

function maskTornKey(text, key) {
  let out = String(text);
  if (!key) return out;
  const patterns = [key, encodeURIComponent(key)].filter(Boolean);
  for (const pattern of patterns) {
    if (out.includes(pattern)) out = out.split(pattern).join('***');
  }
  return out;
}

/** 把 Torn error 对象转换为可读中文错误说明。 */
export function describeTornApiError(error) {
  if (typeof error === 'string' && error.trim() !== '') return `Torn 返回错误：${error.trim()}`;
  if (!isPlainObject(error)) return 'Torn 返回错误：未知错误';
  const code = error.code;
  const raw = typeof error.error === 'string' && error.error.trim() !== '' ? error.error.trim() : '未知错误';
  if (code === 2) {
    return `Torn API key 无效或权限不足（Torn code 2：${raw}）。请确认 key 填写正确且具备公共数据读取权限。`;
  }
  if (code === 5) {
    return `Torn 请求过于频繁（Torn code 5：${raw}），请稍后再试。`;
  }
  const displayCode = code === undefined || code === null ? '未知' : code;
  return `Torn 返回错误（code ${displayCode}）：${raw}`;
}

/**
 * 校验 Torn `/v2/torn/organizedcrimes` 原始响应。
 * 除共享快照结构校验外，额外检查 difficulty / spawn / prerequisite 等字段类型。
 *
 * @returns {{ errors: string[], snapshot: object|null }}
 */
export function validateTornResponse(json) {
  if (!isPlainObject(json)) {
    return { errors: ['Torn 返回内容不是有效的对象'], snapshot: null };
  }
  if (json.error !== undefined && json.error !== null) {
    return { errors: [describeTornApiError(json.error)], snapshot: null };
  }
  if (!Array.isArray(json.organizedcrimes)) {
    return { errors: ['Torn 返回内容缺少 organizedcrimes 数组'], snapshot: null };
  }
  if (json.organizedcrimes.length === 0) {
    return { errors: ['Torn 返回的 organizedcrimes 为空'], snapshot: null };
  }

  const errors = [];
  const validation = validateSnapshot(json);
  for (const item of validation.errors) errors.push(item.message);

  json.organizedcrimes.forEach((oc, index) => {
    if (!isPlainObject(oc)) return;
    const label =
      typeof oc.name === 'string' && oc.name.trim() !== '' ? `「${oc.name}」` : `organizedcrimes[${index}]`;
    if (typeof oc.difficulty !== 'number' || !Number.isFinite(oc.difficulty)) {
      errors.push(`Torn 返回的 OC ${label} 的 difficulty 字段类型异常（应为有限数字）`);
    }
    if (!isPlainObject(oc.spawn)) {
      errors.push(`Torn 返回的 OC ${label} 的 spawn 字段类型异常（应为对象）`);
    } else {
      if (typeof oc.spawn.name !== 'string' || oc.spawn.name === '') {
        errors.push(`Torn 返回的 OC ${label} 的 spawn.name 字段类型异常（应为非空字符串）`);
      }
      if (typeof oc.spawn.level !== 'number' || !Number.isFinite(oc.spawn.level)) {
        errors.push(`Torn 返回的 OC ${label} 的 spawn.level 字段类型异常（应为有限数字）`);
      }
    }
    if (
      oc.prerequisite !== undefined &&
      oc.prerequisite !== null &&
      typeof oc.prerequisite !== 'string'
    ) {
      errors.push(`Torn 返回的 OC ${label} 的 prerequisite 字段类型异常（应为字符串或 null）`);
    }
    if (oc.description !== undefined && typeof oc.description !== 'string') {
      errors.push(`Torn 返回的 OC ${label} 的 description 字段类型异常（应为字符串）`);
    }
    if (oc.scope !== undefined) {
      if (!isPlainObject(oc.scope)) {
        errors.push(`Torn 返回的 OC ${label} 的 scope 字段类型异常（应为对象）`);
      } else {
        for (const key of ['cost', 'return']) {
          if (
            oc.scope[key] !== undefined &&
            (typeof oc.scope[key] !== 'number' || !Number.isFinite(oc.scope[key]))
          ) {
            errors.push(`Torn 返回的 OC ${label} 的 scope.${key} 字段类型异常（应为有限数字）`);
          }
        }
      }
    }
    if (Array.isArray(oc.slots)) {
      oc.slots.forEach((slot, slotIndex) => {
        if (!isPlainObject(slot)) return;
        const where = `OC ${label} 的 slots[${slotIndex}]`;
        if (slot.name !== undefined && typeof slot.name !== 'string') {
          errors.push(`Torn 返回的 ${where} 的 name 字段类型异常（应为字符串）`);
        }
        if (
          isPlainObject(slot.position_info) &&
          slot.position_info.number !== undefined &&
          (typeof slot.position_info.number !== 'number' ||
            !Number.isFinite(slot.position_info.number))
        ) {
          errors.push(`Torn 返回的 ${where} 的 position_info.number 字段类型异常（应为有限数字）`);
        }
        if (slot.required_item !== undefined && slot.required_item !== null) {
          if (!isPlainObject(slot.required_item)) {
            errors.push(`Torn 返回的 ${where} 的 required_item 字段类型异常（应为对象或 null）`);
          } else {
            const item = slot.required_item;
            if (item.id !== undefined && (typeof item.id !== 'number' || !Number.isFinite(item.id))) {
              errors.push(`Torn 返回的 ${where} 的 required_item.id 字段类型异常（应为有限数字）`);
            }
            if (item.name !== undefined && typeof item.name !== 'string') {
              errors.push(`Torn 返回的 ${where} 的 required_item.name 字段类型异常（应为字符串）`);
            }
            if (item.is_used !== undefined && typeof item.is_used !== 'boolean') {
              errors.push(`Torn 返回的 ${where} 的 required_item.is_used 字段类型异常（应为布尔值）`);
            }
          }
        }
      });
    }
  });

  const unique = Array.from(new Set(errors));
  if (unique.length > 0) return { errors: unique, snapshot: null };
  return { errors: [], snapshot: cloneDeep(json) };
}

function timeoutLabel(timeoutMs) {
  return timeoutMs % 1000 === 0 ? `${timeoutMs / 1000} 秒` : `${timeoutMs} 毫秒`;
}

/**
 * 向 Torn 请求最新官方快照。
 * 20 秒超时（可配置）、通过外部 signal 支持弹窗关闭时取消；错误统一为可读中文且不含 key。
 *
 * @param {string} key
 * @param {{ fetchImpl?: Function, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, code: string|null, error: string|null, snapshot: object|null }>}
 */
export async function requestTornSnapshot(key, options = {}) {
  const trimmed = typeof key === 'string' ? key.trim() : '';
  if (trimmed === '') {
    return {
      ok: false,
      code: 'empty_key',
      error: '请先填入 Torn API key。',
      snapshot: null,
    };
  }

  const fetchImpl =
    typeof options.fetchImpl === 'function' ? options.fetchImpl : (...args) => fetch(...args);
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : TORN_TIMEOUT_MS;
  const url = buildTornSnapshotUrl(trimmed);
  const controller = new AbortController();
  const outerSignal = options.signal || null;
  let timedOut = false;
  let cancelled = false;
  let timerId = null;
  let onOuterAbort = null;

  const fail = (message, code) => ({
    ok: false,
    code,
    error: maskTornKey(message, trimmed),
    snapshot: null,
  });

  const timeoutPromise = new Promise((resolve, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      const error = new Error('timeout');
      error.__tornTimeout = true;
      reject(error);
    }, timeoutMs);
  });

  const abortPromise = new Promise((resolve, reject) => {
    if (!outerSignal) return;
    onOuterAbort = () => {
      cancelled = true;
      controller.abort();
      const error = new Error('aborted');
      error.__tornAborted = true;
      reject(error);
    };
    if (outerSignal.aborted) onOuterAbort();
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  });

  let response;
  let rawText;
  try {
    const work = (async () => {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res || typeof res !== 'object') {
        const error = new Error('empty response');
        error.__tornEmptyResponse = true;
        throw error;
      }
      const text = await res.text();
      return { res, text };
    })();
    const value = await Promise.race([work, timeoutPromise, abortPromise]);
    response = value.res;
    rawText = value.text;
  } catch (error) {
    if (timedOut || (error && error.__tornTimeout)) {
      return fail(`请求超时（${timeoutLabel(timeoutMs)}），请检查网络后重试。`, 'timeout');
    }
    if ((error && error.__tornAborted) || cancelled) {
      return fail('请求已取消。', 'aborted');
    }
    if (error && error.__tornEmptyResponse) {
      return fail('Torn 响应为空，请稍后重试。', 'empty_response');
    }
    return fail(
      '无法连接 api.torn.com（网络不可用或请求被浏览器拦截），请检查网络后重试。',
      'network',
    );
  } finally {
    clearTimeout(timerId);
    if (outerSignal && onOuterAbort) outerSignal.removeEventListener('abort', onOuterAbort);
  }

  const status = typeof response.status === 'number' ? response.status : response.ok === true ? 200 : 0;
  const statusOk = !(response.ok === false || status < 200 || status >= 300);
  let json;
  try {
    json = JSON.parse(typeof rawText === 'string' ? rawText : '');
  } catch {
    if (!statusOk) return fail(`Torn 返回 HTTP ${status || '错误'}（响应不是有效的 JSON）。`, 'http');
    return fail('Torn 返回内容不是有效的 JSON。', 'invalid_json');
  }
  if (isPlainObject(json) && json.error !== undefined && json.error !== null) {
    return fail(describeTornApiError(json.error), 'torn_error');
  }
  if (!statusOk) return fail(`Torn 返回 HTTP ${status || '错误'}，请稍后重试。`, 'http');

  const validation = validateTornResponse(json);
  if (validation.errors.length > 0) {
    return fail(validation.errors.join('；'), 'invalid_snapshot');
  }
  return { ok: true, code: null, error: null, snapshot: validation.snapshot };
}

function sameLabels(a, b) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function sameSpawn(a, b) {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.level === b.level && a.name === b.name;
}

function normalizeSnapshotEntries(snapshot) {
  const validation = validateSnapshot(snapshot);
  if (validation.errors.length > 0) throw new Error(validation.errors[0].message);
  const rawByNorm = new Map();
  for (const raw of snapshot.organizedcrimes) rawByNorm.set(normalizeName(raw.name), raw);
  return validation.ocs.map((norm) => {
    const raw = rawByNorm.get(norm.norm);
    const spawn = isPlainObject(raw.spawn)
      ? {
          level: Number.isFinite(raw.spawn.level) ? raw.spawn.level : null,
          name: typeof raw.spawn.name === 'string' && raw.spawn.name !== '' ? raw.spawn.name : null,
        }
      : null;
    return {
      name: norm.name,
      difficulty: Number.isFinite(raw.difficulty) ? raw.difficulty : null,
      spawn,
      prerequisite:
        typeof raw.prerequisite === 'string' && raw.prerequisite !== '' ? raw.prerequisite : null,
      slots: norm.slots.map((slot) => slot.label),
    };
  });
}

function toSnapshotDiffOc(oc) {
  return {
    name: oc.name,
    difficulty: oc.difficulty,
    spawn: cloneDeep(oc.spawn),
    prerequisite: oc.prerequisite,
    slots: [...oc.slots],
  };
}

/**
 * 计算两份官方快照的结构差异（纯函数，不修改入参）。
 * 差异类型：新增/删除 OC、difficulty/spawn/前置变化、岗位改名/新增/移除/顺序变化、顶层 OC 顺序变化。
 */
export function computeSnapshotDiff(beforeSnapshot, afterSnapshot) {
  const before = normalizeSnapshotEntries(beforeSnapshot);
  const after = normalizeSnapshotEntries(afterSnapshot);
  const beforeByName = new Map(before.map((oc) => [oc.name, oc]));
  const afterByName = new Map(after.map((oc) => [oc.name, oc]));

  const added = after.filter((oc) => !beforeByName.has(oc.name)).map(toSnapshotDiffOc);
  const removed = before.filter((oc) => !afterByName.has(oc.name)).map(toSnapshotDiffOc);
  const changed = [];
  let unchangedCount = 0;

  for (const next of after) {
    const prev = beforeByName.get(next.name);
    if (!prev) continue;
    const difficultyChange = Object.is(prev.difficulty, next.difficulty)
      ? null
      : { from: prev.difficulty, to: next.difficulty };
    const spawnChange = sameSpawn(prev.spawn, next.spawn)
      ? null
      : { from: cloneDeep(prev.spawn), to: cloneDeep(next.spawn) };
    const prereqChange =
      prev.prerequisite === next.prerequisite
        ? null
        : { from: prev.prerequisite, to: next.prerequisite };

    let renamed = [];
    let slotsAdded = [];
    let slotsRemoved = [];
    let reorder = false;
    if (!sameLabels(prev.slots, next.slots)) {
      const prevSet = new Set(prev.slots);
      const nextSet = new Set(next.slots);
      const removedLabels = prev.slots.filter((label) => !nextSet.has(label));
      const addedLabels = next.slots.filter((label) => !prevSet.has(label));
      // 岗位改名按「同一位置被新 label 顶替」配对；未配对的才算新增/移除。
      const remainingAdded = new Set(addedLabels);
      for (const from of removedLabels) {
        const index = prev.slots.indexOf(from);
        const replacement = next.slots[index];
        if (replacement !== undefined && remainingAdded.has(replacement)) {
          renamed.push({ from, to: replacement });
          remainingAdded.delete(replacement);
        } else {
          slotsRemoved.push(from);
        }
      }
      slotsAdded = addedLabels.filter((label) => remainingAdded.has(label));
      const commonPrev = prev.slots.filter((label) => nextSet.has(label));
      const commonNext = next.slots.filter((label) => prevSet.has(label));
      if (commonPrev.length > 1 && !sameLabels(commonPrev, commonNext)) reorder = true;
    }

    const hasFieldChange =
      difficultyChange !== null ||
      spawnChange !== null ||
      prereqChange !== null ||
      renamed.length > 0 ||
      slotsAdded.length > 0 ||
      slotsRemoved.length > 0 ||
      reorder;
    if (hasFieldChange) {
      changed.push({
        name: next.name,
        difficulty: next.difficulty,
        spawn: cloneDeep(next.spawn),
        prerequisite: next.prerequisite,
        difficultyChange,
        spawnChange,
        prereqChange,
        renamed,
        slotsAdded,
        slotsRemoved,
        reorder,
      });
    } else {
      unchangedCount += 1;
    }
  }

  const beforeNames = before.map((oc) => oc.name);
  const afterNames = after.map((oc) => oc.name);
  const beforeNameSet = new Set(beforeNames);
  const afterNameSet = new Set(afterNames);
  const commonBefore = beforeNames.filter((name) => afterNameSet.has(name));
  const commonAfter = afterNames.filter((name) => beforeNameSet.has(name));
  const orderChanged = !sameLabels(commonBefore, commonAfter);
  const moves = orderChanged
    ? commonAfter
        .map((name, index) => ({ name, from: commonBefore.indexOf(name) + 1, to: index + 1 }))
        .filter((item) => item.from !== item.to)
    : [];

  const renamedCount = changed.reduce((sum, item) => sum + item.renamed.length, 0);
  const slotsAddedCount = changed.reduce((sum, item) => sum + item.slotsAdded.length, 0);
  const slotsRemovedCount = changed.reduce((sum, item) => sum + item.slotsRemoved.length, 0);
  const reorderCount = changed.filter((item) => item.reorder).length;
  const hasChanges =
    added.length > 0 || removed.length > 0 || changed.length > 0 || orderChanged;

  return {
    added,
    removed,
    changed,
    unchangedCount,
    order: { changed: orderChanged, before: commonBefore, after: commonAfter, moves },
    hasChanges,
    counts: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      renamed: renamedCount,
      slotsAdded: slotsAddedCount,
      slotsRemoved: slotsRemovedCount,
      reorder: reorderCount,
      orderChanged: orderChanged ? 1 : 0,
      unchanged: unchangedCount,
    },
  };
}

/** 快照差异简短中文摘要（无差异返回「无变化」）。 */
export function snapshotDiffSummary(diff) {
  if (!diff || !diff.hasChanges) return '无变化';
  const parts = [];
  if (diff.counts.added > 0) parts.push(`新增 OC ${diff.counts.added} 个`);
  if (diff.counts.changed > 0) {
    parts.push(
      diff.counts.reorder > 0
        ? `变更 OC ${diff.counts.changed} 个（其中岗位顺序变化 ${diff.counts.reorder} 个）`
        : `变更 OC ${diff.counts.changed} 个`,
    );
  }
  if (diff.counts.removed > 0) parts.push(`删除 OC ${diff.counts.removed} 个`);
  if (diff.order && diff.order.changed) parts.push('顶层 OC 顺序变化');
  return parts.join('、');
}

/**
 * 检查当前人工策略在候选快照下的失效引用，返回可渲染的清单。
 *
 * @returns {{ references: object, issues: Array<{kind:string,message:string}>, messages: string[], hasIssues: boolean }}
 */
export function checkCandidateSnapshotReferences(policy, snapshot) {
  const references = checkPolicyReferences(policy, snapshot);
  const issues = [];

  for (const oc of references.cprUnknownOcs) {
    issues.push({
      kind: 'cpr_unknown_oc',
      oc,
      message: `${TABLE_NAMES.CPRRange} 引用了新快照中不存在的 OC「${oc}」`,
    });
  }
  for (const item of references.cprUnknownSlots) {
    issues.push({
      kind: 'cpr_unknown_slot',
      oc: item.oc,
      label: item.label,
      message: `${TABLE_NAMES.CPRRange}「${item.oc}」引用了新快照中不存在的岗位「${item.label}」`,
    });
  }
  for (const table of LIST_TABLES) {
    const label = TABLE_LABELS[table];
    for (const name of references.listUnknown[table] || []) {
      issues.push({
        kind: 'list_unknown_oc',
        table,
        oc: name,
        message: `${label}含新快照中不存在的 OC「${name}」`,
      });
    }
  }

  return {
    references,
    issues,
    messages: issues.map((item) => item.message),
    hasIssues: issues.length > 0,
  };
}
