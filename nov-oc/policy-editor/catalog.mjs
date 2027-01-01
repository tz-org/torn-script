// 策略编辑器的目录（catalog）纯逻辑：由官方快照构造 spawn 分组、前置链条与孤儿引用。
//
// 零依赖、标准 ESM，浏览器与 Node 共用。
// 约定：
//   - 分组键为官方 spawn.name；spawn.name 缺失为空时归入「未分类」。
//   - 组顺序与组内顺序遵循官方 API 数组顺序（含 OC 与岗位原始顺序，unit 以链首在官方数组中的下标排序）；
//     不使用槽位编号重排岗位。
//   - 带 prerequisite 的 OC 整条链归到链首 OC 的 spawn 分组，链式OC 在组内相邻。
//   - 人工策略中引用了但不在官方快照内的标准 OC 名（孤儿）统一归入末尾的「未分类」组。

import { LIST_TABLES, TABLE_NAMES, normalizeName, validateSnapshot } from './policy-schema.mjs';
import { isPlainObject } from './util.mjs';

export const UNCLASSIFIED_GROUP = '未分类';

function groupNameOf(spawn) {
  if (spawn && typeof spawn.name === 'string' && spawn.name !== '') return spawn.name;
  return UNCLASSIFIED_GROUP;
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function spawnOf(raw) {
  if (!isPlainObject(raw.spawn)) return null;
  return {
    level: finiteOrNull(raw.spawn.level),
    name: typeof raw.spawn.name === 'string' && raw.spawn.name !== '' ? raw.spawn.name : null,
  };
}

/**
 * 收集人工策略引用的、不在官方快照内的 OC 名（去重，保持先 CPRRange 键、后两张名单的顺序）。
 */
export function collectPolicyOrphanNames(policy, officialNames) {
  const known = officialNames instanceof Set ? officialNames : new Set(officialNames || []);
  const names = [];
  const seen = new Set();
  const add = (name) => {
    if (typeof name !== 'string' || name === '' || known.has(name) || seen.has(name)) return;
    seen.add(name);
    names.push(name);
  };
  if (isPlainObject(policy)) {
    if (isPlainObject(policy[TABLE_NAMES.CPRRange])) {
      for (const name of Object.keys(policy[TABLE_NAMES.CPRRange])) add(name);
    }
    for (const table of LIST_TABLES) {
      if (Array.isArray(policy[table])) {
        for (const name of policy[table]) add(name);
      }
    }
  }
  return names;
}

/**
 * 由官方快照（Torn 原始响应）与人工策略构造只读目录。
 * 快照结构非法时抛出首个校验错误（调用方应先保证快照已通过校验）。
 */
export function buildCatalog(snapshot, policy = null) {
  // 目录是已通过严格快照校验后的防御性解析：允许旧数据缺少 difficulty/spawn 并归入未分类组。
  const validation = validateSnapshot(snapshot, { checkFieldTypes: false });
  if (validation.errors.length > 0) {
    throw new Error(validation.errors[0].message);
  }

  const rawByNorm = new Map();
  for (const raw of snapshot.organizedcrimes) {
    rawByNorm.set(normalizeName(raw.name), raw);
  }

  const officialOcs = validation.ocs.map((norm) => {
    const raw = rawByNorm.get(norm.norm);
    const prerequisite =
      typeof raw.prerequisite === 'string' && raw.prerequisite !== '' ? raw.prerequisite : null;
    return {
      name: norm.name,
      norm: norm.norm,
      difficulty: finiteOrNull(raw.difficulty),
      spawn: spawnOf(raw),
      prerequisite,
      slots: norm.slots.map((slot) => ({ id: slot.id, label: slot.label })),
      inSnapshot: true,
    };
  });

  const byName = new Map(officialOcs.map((oc) => [oc.name, oc]));
  const nameByNorm = new Map(officialOcs.map((oc) => [oc.norm, oc.name]));
  const indexOf = new Map(officialOcs.map((oc, index) => [oc.name, index]));

  const children = new Map();
  const roots = [];
  for (const oc of officialOcs) {
    const pre = oc.prerequisite;
    const parent = pre === null ? null : (byName.has(pre) ? pre : nameByNorm.get(normalizeName(pre)) || null);
    if (parent !== null && parent !== oc.name) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(oc.name);
    } else {
      roots.push(oc.name);
    }
  }
  for (const list of children.values()) {
    list.sort((a, b) => indexOf.get(a) - indexOf.get(b));
  }
  roots.sort((a, b) => indexOf.get(a) - indexOf.get(b));

  const visited = new Set();
  const collect = (name, acc) => {
    if (visited.has(name)) return;
    visited.add(name);
    acc.push(name);
    for (const child of children.get(name) || []) collect(child, acc);
  };

  const units = [];
  const pushOfficialUnit = (root) => {
    const chain = [];
    collect(root, chain);
    const rootOc = byName.get(root);
    units.push({
      root,
      chain,
      index: indexOf.get(root),
      spawn: rootOc.spawn,
      groupName: groupNameOf(rootOc.spawn),
      isOrphan: false,
    });
  };
  for (const root of roots) {
    if (!visited.has(root)) pushOfficialUnit(root);
  }
  // 环或异常 prerequisite 导致未被根覆盖的节点，按官方顺序补为独立单元。
  for (const oc of officialOcs) {
    if (!visited.has(oc.name)) pushOfficialUnit(oc.name);
  }
  units.sort((a, b) => a.index - b.index);

  const orphans = collectPolicyOrphanNames(policy, officialOcs.map((oc) => oc.name)).map((name) => {
    const entry = {
      name,
      norm: normalizeName(name),
      difficulty: null,
      spawn: null,
      prerequisite: null,
      slots: [],
      inSnapshot: false,
    };
    byName.set(name, entry);
    return entry;
  });
  for (const orphan of orphans) {
    units.push({
      root: orphan.name,
      chain: [orphan.name],
      index: Infinity,
      spawn: null,
      groupName: UNCLASSIFIED_GROUP,
      isOrphan: true,
    });
  }

  const groups = [];
  const groupByName = new Map();
  for (const unit of units) {
    let group = groupByName.get(unit.groupName);
    if (!group) {
      group = {
        name: unit.groupName,
        level: unit.spawn ? finiteOrNull(unit.spawn.level) : null,
        units: [],
      };
      groupByName.set(unit.groupName, group);
      groups.push(group);
    }
    group.units.push(unit);
  }

  const unitOf = new Map();
  for (const unit of units) {
    for (const name of unit.chain) unitOf.set(name, unit);
  }

  return {
    officialOcs,
    orphans,
    byName,
    units,
    unitOf,
    groups,
    groupByName,
  };
}

/** 按 spawn/name、difficulty、名称搜索与状态（已设置/未设置）筛选目录分组。 */
export function filterCatalog(catalog, filters = {}) {
  const spawnName = filters.spawnName || '';
  const difficulty = filters.difficulty === undefined || filters.difficulty === null ? '' : String(filters.difficulty);
  const query = String(filters.query || '').trim().toLowerCase();
  const status = filters.status || 'all';
  const isSet = typeof filters.isSet === 'function' ? filters.isSet : null;

  const result = [];
  for (const group of catalog.groups) {
    if (spawnName && group.name !== spawnName) continue;
    const units = group.units.filter((unit) => {
      if (difficulty) {
        const hasDifficulty = unit.chain.some((name) => {
          const entry = catalog.byName.get(name);
          return entry && entry.difficulty !== null && String(entry.difficulty) === difficulty;
        });
        if (!hasDifficulty) return false;
      }
      if (query && !unit.chain.some((name) => name.toLowerCase().includes(query))) {
        return false;
      }
      if (isSet && (status === 'set' || status === 'unset')) {
        const matches =
          status === 'set'
            ? unit.chain.some((name) => isSet(name))
            : unit.chain.some((name) => !isSet(name));
        if (!matches) return false;
      }
      return true;
    });
    if (units.length > 0) {
      result.push({ name: group.name, level: group.level, units });
    }
  }
  return result;
}

/** 统计分组内 OC 总数与命中 isSet 的数量（用于组头计数）。 */
export function countGroupMembers(group, isSet) {
  let total = 0;
  let selected = 0;
  for (const unit of group.units) {
    for (const name of unit.chain) {
      total += 1;
      if (typeof isSet === 'function' && isSet(name)) selected += 1;
    }
  }
  return { total, selected };
}

/** 可按官方顺序展示的 spawn 组名列表（含未分类，若存在）。 */
export function allSpawnNames(catalog) {
  return catalog.groups.map((group) => group.name);
}

/** 官方快照中出现过的 difficulty 值（升序字符串数组）。 */
export function allDifficulties(catalog) {
  const values = new Set();
  for (const oc of catalog.officialOcs) {
    if (oc.difficulty !== null) values.add(String(oc.difficulty));
  }
  return Array.from(values).sort((a, b) => Number(a) - Number(b));
}
