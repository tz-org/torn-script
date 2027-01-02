// nov-oc 人工策略与官方快照的共享结构校验模块。
//
// 零依赖、标准 ESM：浏览器可由策略编辑器原生加载，Node 可由生成器与测试直接导入。
// 返回值统一为结构化结果：
//   { errors: Issue[], warnings: Issue[], structuralErrors: Issue[], referenceErrors: Issue[], ... }
// Issue = { code, path, message, value? }（人工策略问题的 value 为出错位置上的当前值）
//   - errors 为合并后的全部问题（保持既有顺序与 code/message，生成器继续按 errors 阻断）
//   - structuralErrors 结构类错误（顶层/表形状、列表元素类型、重复项、区间结构与数值/越界等），阻断
//   - referenceErrors 失效引用（未知 OC、未知岗位 label），阻断导出但允许进入编辑器就地修正
//   - warnings 只提示语义问题，不阻断
//
// 约定：
//   - validateSnapshot(snapshot) 校验官方快照，并返回归一化目录 `ocs`
//     （[{ name, norm, slots: [{ id, slotNumber, label, normLabel }] }]）。
//     双顺序契约：OC 与岗位均保留 Torn API 原始数组顺序，不因排序丢失原序；
//     slotNumber 是 position_info.id（P1…Pn）的数值编号，供生成器等消费点显式排序。
//     字段类型校验覆盖 difficulty、spawn(name/level)、prerequisite、description、scope(cost/return)
//     以及岗位 name、position_info.number、required_item(id/name/is_used)，生成器、页面基线与刷新共用同一标准。
//   - validatePolicy(policy, snapshotOrOcs) 校验人工策略；第二个参数可以是官方快照原始响应，
//     也可以是 validateSnapshot() 返回的 `ocs`；返回归一化后的 `policy`（无错误时非 null）。

export const TABLE_NAMES = Object.freeze({
  OC_NOT_DO: 'OC_NOT_DO',
  CPRRange: 'CPRRange',
  RESTRICTION_OC_LIST: 'RESTRICTION_OC_LIST',
});
export const POLICY_TABLES = Object.freeze([
  TABLE_NAMES.OC_NOT_DO,
  TABLE_NAMES.CPRRange,
  TABLE_NAMES.RESTRICTION_OC_LIST,
]);
export const LIST_TABLES = Object.freeze([TABLE_NAMES.OC_NOT_DO, TABLE_NAMES.RESTRICTION_OC_LIST]);
export const TABLE_LABELS = Object.freeze({
  [TABLE_NAMES.OC_NOT_DO]: '不参与名单',
  [TABLE_NAMES.CPRRange]: 'CPR 区间',
  [TABLE_NAMES.RESTRICTION_OC_LIST]: '限制名单',
});
export const RANGE_FIELDS = ['greenRange', 'yellowRange'];
export const RANGE_VALUE_MIN = 0;
export const RANGE_VALUE_MAX = 100;

/** 归一化名称：转小写并去除非字母数字字符（OC 名与岗位 label 都按该结果配对）。 */
export function normalizeName(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function issue(code, path, message) {
  return { code, path, message };
}

/** 与 issue 相同，但显式携带出错位置上的当前值（value），供界面展示。 */
function issueWithValue(code, path, message, value) {
  return { code, path, message, value };
}

const REFERENCE_ERROR_CODES = new Set([
  'policy.unknown_oc',
  'policy.cpr_unknown_oc',
  'policy.cpr_unknown_slot',
]);

function classifyErrors(errors) {
  const structuralErrors = [];
  const referenceErrors = [];
  for (const item of errors) {
    (REFERENCE_ERROR_CODES.has(item.code) ? referenceErrors : structuralErrors).push(item);
  }
  return { structuralErrors, referenceErrors };
}

/**
 * position_info.id（P1…Pn）→ 数值槽位编号；格式非法返回 null。
 * 「P<数字>」格式判断只在本函数一处，其他消费点一律复用。
 */
function parseSlotNumber(id) {
  return typeof id === 'string' && /^P\d+$/.test(id) ? Number(id.slice(1)) : null;
}

function validateSnapshotFieldTypes(oc, ocPath, name, errors) {
  const label = `OC "${name}"`;
  if (typeof oc.difficulty !== 'number' || !Number.isFinite(oc.difficulty)) {
    errors.push(
      issue(
        'snapshot.oc_difficulty_invalid',
        `${ocPath}.difficulty`,
        `官方快照结构非法：${label} 的 difficulty 字段类型异常（应为有限数字）`,
      ),
    );
  }
  if (!isPlainObject(oc.spawn)) {
    errors.push(
      issue(
        'snapshot.oc_spawn_invalid',
        `${ocPath}.spawn`,
        `官方快照结构非法：${label} 的 spawn 字段类型异常（应为对象）`,
      ),
    );
  } else {
    if (typeof oc.spawn.name !== 'string' || oc.spawn.name === '') {
      errors.push(
        issue(
          'snapshot.oc_spawn_name_invalid',
          `${ocPath}.spawn.name`,
          `官方快照结构非法：${label} 的 spawn.name 字段类型异常（应为非空字符串）`,
        ),
      );
    }
    if (typeof oc.spawn.level !== 'number' || !Number.isFinite(oc.spawn.level)) {
      errors.push(
        issue(
          'snapshot.oc_spawn_level_invalid',
          `${ocPath}.spawn.level`,
          `官方快照结构非法：${label} 的 spawn.level 字段类型异常（应为有限数字）`,
        ),
      );
    }
  }
  if (
    oc.prerequisite !== undefined &&
    oc.prerequisite !== null &&
    typeof oc.prerequisite !== 'string'
  ) {
    errors.push(
      issue(
        'snapshot.oc_prerequisite_invalid',
        `${ocPath}.prerequisite`,
        `官方快照结构非法：${label} 的 prerequisite 字段类型异常（应为字符串或 null）`,
      ),
    );
  }
  if (oc.description !== undefined && typeof oc.description !== 'string') {
    errors.push(
      issue(
        'snapshot.oc_description_invalid',
        `${ocPath}.description`,
        `官方快照结构非法：${label} 的 description 字段类型异常（应为字符串）`,
      ),
    );
  }
  if (oc.scope !== undefined) {
    if (!isPlainObject(oc.scope)) {
      errors.push(
        issue(
          'snapshot.oc_scope_invalid',
          `${ocPath}.scope`,
          `官方快照结构非法：${label} 的 scope 字段类型异常（应为对象）`,
        ),
      );
    } else {
      for (const key of ['cost', 'return']) {
        if (
          oc.scope[key] !== undefined &&
          (typeof oc.scope[key] !== 'number' || !Number.isFinite(oc.scope[key]))
        ) {
          errors.push(
            issue(
              `snapshot.oc_scope_${key}_invalid`,
              `${ocPath}.scope.${key}`,
              `官方快照结构非法：${label} 的 scope.${key} 字段类型异常（应为有限数字）`,
            ),
          );
        }
      }
    }
  }
  if (!Array.isArray(oc.slots)) return;
  oc.slots.forEach((slot, slotIndex) => {
    if (!isPlainObject(slot)) return;
    const slotLabel = `${label} 的 slots[${slotIndex}]`;
    const slotPath = `${ocPath}.slots[${slotIndex}]`;
    if (slot.name !== undefined && typeof slot.name !== 'string') {
      errors.push(
        issue(
          'snapshot.slot_name_invalid',
          `${slotPath}.name`,
          `官方快照结构非法：${slotLabel} 的 name 字段类型异常（应为字符串）`,
        ),
      );
    }
    if (
      isPlainObject(slot.position_info) &&
      slot.position_info.number !== undefined &&
      (typeof slot.position_info.number !== 'number' ||
        !Number.isFinite(slot.position_info.number))
    ) {
      errors.push(
        issue(
          'snapshot.slot_number_invalid',
          `${slotPath}.position_info.number`,
          `官方快照结构非法：${slotLabel} 的 position_info.number 字段类型异常（应为有限数字）`,
        ),
      );
    }
    if (slot.required_item !== undefined && slot.required_item !== null) {
      if (!isPlainObject(slot.required_item)) {
        errors.push(
          issue(
            'snapshot.slot_required_item_invalid',
            `${slotPath}.required_item`,
            `官方快照结构非法：${slotLabel} 的 required_item 字段类型异常（应为对象或 null）`,
          ),
        );
      } else {
        const item = slot.required_item;
        if (
          item.id !== undefined &&
          (typeof item.id !== 'number' || !Number.isFinite(item.id))
        ) {
          errors.push(
            issue(
              'snapshot.slot_required_item_id_invalid',
              `${slotPath}.required_item.id`,
              `官方快照结构非法：${slotLabel} 的 required_item.id 字段类型异常（应为有限数字）`,
            ),
          );
        }
        if (item.name !== undefined && typeof item.name !== 'string') {
          errors.push(
            issue(
              'snapshot.slot_required_item_name_invalid',
              `${slotPath}.required_item.name`,
              `官方快照结构非法：${slotLabel} 的 required_item.name 字段类型异常（应为字符串）`,
            ),
          );
        }
        if (item.is_used !== undefined && typeof item.is_used !== 'boolean') {
          errors.push(
            issue(
              'snapshot.slot_required_item_is_used_invalid',
              `${slotPath}.required_item.is_used`,
              `官方快照结构非法：${slotLabel} 的 required_item.is_used 字段类型异常（应为布尔值）`,
            ),
          );
        }
      }
    }
  });
}

/**
 * 校验官方快照结构并提取生成器/编辑器共用的归一化目录。
 * 收集全部可继续检查的错误（非首错即停），errors[0] 与生成器既有报错顺序一致。
 *
 * @param {object} snapshot
 * @returns {{ errors: Array<{code:string,path:string,message:string}>, warnings: Array, ocs: Array }}
 */
export function validateSnapshot(snapshot) {
  const errors = [];
  const warnings = [];
  const ocs = [];

  if (!isPlainObject(snapshot)) {
    errors.push(issue('snapshot.not_object', 'snapshot', '官方快照结构非法：顶层不是对象'));
    return { errors, warnings, ocs };
  }
  if (!Array.isArray(snapshot.organizedcrimes)) {
    errors.push(
      issue('snapshot.organizedcrimes_missing', 'snapshot.organizedcrimes', '官方快照结构非法：缺少 organizedcrimes 数组'),
    );
    return { errors, warnings, ocs };
  }
  if (snapshot.organizedcrimes.length === 0) {
    errors.push(
      issue('snapshot.organizedcrimes_empty', 'snapshot.organizedcrimes', '官方快照结构非法：organizedcrimes 为空'),
    );
    return { errors, warnings, ocs };
  }

  const seenNames = new Map();

  snapshot.organizedcrimes.forEach((oc, index) => {
    const ocPath = `snapshot.organizedcrimes[${index}]`;
    if (!isPlainObject(oc)) {
      errors.push(
        issue('snapshot.oc_not_object', ocPath, `官方快照结构非法：organizedcrimes[${index}] 不是对象`),
      );
      return;
    }
    if (typeof oc.name !== 'string' || oc.name.trim() === '') {
      errors.push(
        issue('snapshot.oc_name_missing', `${ocPath}.name`, `官方快照结构非法：organizedcrimes[${index}] 缺少有效 name`),
      );
      return;
    }
    const name = oc.name;
    const norm = normalizeName(name);
    if (norm === '') {
      errors.push(
        issue('snapshot.oc_name_empty', `${ocPath}.name`, `官方快照结构非法：OC 名称 "${name}" 归一化后为空`),
      );
      return;
    }
    if (seenNames.has(norm)) {
      errors.push(
        issue(
          'snapshot.oc_name_duplicate',
          `${ocPath}.name`,
          `官方快照结构非法：OC 名称重复（归一化后）"${name}" 与 "${seenNames.get(norm)}"`,
        ),
      );
      return;
    }
    seenNames.set(norm, name);

    if (!Array.isArray(oc.slots) || oc.slots.length === 0) {
      errors.push(
        issue('snapshot.slots_missing', `${ocPath}.slots`, `官方快照结构非法：OC "${name}" 缺少 slots 或 slots 为空`),
      );
      return;
    }

    const seenLabels = new Set();
    const seenIds = new Set();
    const slots = [];
    let slotsValid = true;

    oc.slots.forEach((slot, slotIndex) => {
      const where = `OC "${name}" 的 slots[${slotIndex}]`;
      const slotPath = `${ocPath}.slots[${slotIndex}]`;
      if (!isPlainObject(slot) || !isPlainObject(slot.position_info)) {
        errors.push(
          issue('snapshot.slot_position_info_missing', slotPath, `官方快照结构非法：${where} 缺少 position_info`),
        );
        slotsValid = false;
        return;
      }
      const { id, label } = slot.position_info;

      const slotNumberValue = parseSlotNumber(id);
      if (slotNumberValue === null) {
        errors.push(
          issue(
            'snapshot.slot_id_invalid',
            `${slotPath}.position_info.id`,
            `官方快照结构非法：${where} 的 position_info.id 非法（应为 P1…Pn）`,
          ),
        );
        slotsValid = false;
      } else if (seenIds.has(id)) {
        errors.push(
          issue(
            'snapshot.slot_id_duplicate',
            `${slotPath}.position_info.id`,
            `官方快照结构非法：${where} 的 position_info.id "${id}" 在同一 OC 内重复`,
          ),
        );
        slotsValid = false;
      } else {
        seenIds.add(id);
      }

      if (typeof label !== 'string' || label.trim() === '') {
        errors.push(
          issue(
            'snapshot.slot_label_missing',
            `${slotPath}.position_info.label`,
            `官方快照结构非法：${where} 缺少 position_info.label`,
          ),
        );
        slotsValid = false;
        return;
      }
      const normLabel = normalizeName(label);
      if (normLabel === '') {
        errors.push(
          issue(
            'snapshot.slot_label_empty',
            `${slotPath}.position_info.label`,
            `官方快照结构非法：${where} 的岗位 label "${label}" 归一化后为空`,
          ),
        );
        slotsValid = false;
        return;
      }
      if (seenLabels.has(normLabel)) {
        errors.push(
          issue(
            'snapshot.slot_label_duplicate',
            `${slotPath}.position_info.label`,
            `官方快照结构非法：OC "${name}" 内岗位 label 重复（归一化后）"${label}"`,
          ),
        );
        slotsValid = false;
        return;
      }
      seenLabels.add(normLabel);
      slots.push({ id, slotNumber: slotNumberValue, label, normLabel });
    });

    validateSnapshotFieldTypes(oc, ocPath, name, errors);

    if (slotsValid) {
      // 保持 Torn API 原始岗位数组顺序；需要按槽位编号排序的消费点自行基于 slotNumber 排序。
      ocs.push({ name, norm, slots });
    }
  });

  return { errors, warnings, ocs };
}

function validateRangeField(range, where, path, errors) {
  if (!Array.isArray(range) || range.length !== 2) {
    errors.push(
      issueWithValue('policy.cpr_range_not_pair', path, `人工策略非法：${where} 必须是两个数值的数组`, range),
    );
    return null;
  }
  for (const value of range) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(
        issueWithValue('policy.cpr_range_not_number', path, `人工策略非法：${where} 含非有限数字`, range),
      );
      return null;
    }
    if (value < RANGE_VALUE_MIN || value > RANGE_VALUE_MAX) {
      errors.push(
          issueWithValue(
            'policy.cpr_range_out_of_bounds',
          path,
          `人工策略非法：${where} 的数值 ${value} 不在 [${RANGE_VALUE_MIN}, ${RANGE_VALUE_MAX}] 内`,
          range,
        ),
      );
      return null;
    }
  }
  return [range[0], range[1]];
}

/**
 * 校验人工策略三张表，并返回归一化后的副本（无任何错误时非 null）。
 * 第二个参数可以是官方快照原始响应，或 validateSnapshot() 返回的归一化目录 `ocs`。
 * 语义问题（绿/黄区间倒置、黄区上限高于绿区上限）只进入 warnings，不阻断。
 * errors 保留合并结果与既有顺序/文案；structuralErrors 与 referenceErrors 分别分类供编辑器处理。
 *
 * @returns {{ errors: Array, warnings: Array, policy: object|null,
 *   structuralErrors: Array, referenceErrors: Array }}
 */
export function validatePolicy(policy, snapshotOrOcs) {
  const CPR = TABLE_NAMES.CPRRange;
  const errors = [];
  const warnings = [];

  const source = Array.isArray(snapshotOrOcs)
    ? { errors: [], ocs: snapshotOrOcs }
    : validateSnapshot(snapshotOrOcs);
  if (source.errors.length > 0) {
    // 快照本身不合法时先阻断快照错误，不再基于残缺目录产生级联的未知引用错误。
    const snapshotErrors = [...source.errors];
    return {
      errors: snapshotErrors,
      warnings: [],
      policy: null,
      structuralErrors: snapshotErrors,
      referenceErrors: [],
    };
  }
  const ocByName = new Map(source.ocs.map((oc) => [oc.name, oc]));

  if (!isPlainObject(policy)) {
    errors.push(issueWithValue('policy.not_object', 'policy', '人工策略非法：顶层不是对象', policy));
    return { errors, warnings, policy: null, ...classifyErrors(errors) };
  }

  const actualKeys = Object.keys(policy);
  const missing = POLICY_TABLES.filter((key) => !actualKeys.includes(key));
  const extra = actualKeys.filter((key) => !POLICY_TABLES.includes(key));
  if (missing.length > 0 || extra.length > 0) {
    const parts = [];
    if (missing.length > 0) parts.push(`缺少 ${missing.join('、')}`);
    if (extra.length > 0) parts.push(`多出 ${extra.join('、')}`);
    errors.push(
      issueWithValue(
        'policy.tables_invalid',
        'policy',
        `人工策略非法：顶层必须恰好包含 ${POLICY_TABLES.join('、')} 三张表（${parts.join('；')}）`,
        actualKeys,
      ),
    );
  }

  const lists = {};
  for (const table of LIST_TABLES) {
    if (!(table in policy)) continue;
    const value = policy[table];
    if (!Array.isArray(value)) {
      errors.push(
        issueWithValue(
          'policy.list_not_array',
          `policy.${table}`,
          `人工策略非法：${table} 必须是字符串数组`,
          value,
        ),
      );
      lists[table] = null;
      continue;
    }
    const seen = new Set();
    const copied = [];
    let valid = true;
    value.forEach((item, index) => {
      const itemPath = `policy.${table}[${index}]`;
      if (typeof item !== 'string') {
        errors.push(
          issueWithValue(
            'policy.list_item_not_string',
            itemPath,
            `人工策略非法：${table} 含非字符串元素`,
            item,
          ),
        );
        valid = false;
        return;
      }
      if (!ocByName.has(item)) {
        errors.push(
          issueWithValue(
            'policy.unknown_oc',
            itemPath,
            `人工策略非法：${table} 引用未知 OC 名 "${item}"（不在官方快照中）`,
            item,
          ),
        );
        valid = false;
        return;
      }
      if (seen.has(item)) {
        errors.push(
          issueWithValue(
            'policy.duplicate_oc',
            itemPath,
            `人工策略非法：${table} 含重复 OC 名 "${item}"`,
            item,
          ),
        );
        valid = false;
        return;
      }
      seen.add(item);
      copied.push(item);
    });
    lists[table] = valid ? copied : null;
  }

  const normalizedCpr = {};
  if (CPR in policy) {
    const rawCpr = policy[CPR];
    if (!isPlainObject(rawCpr)) {
      errors.push(
        issueWithValue(
          'policy.cpr_not_object',
          `policy.${CPR}`,
          `人工策略非法：${CPR} 必须是对象`,
          rawCpr,
        ),
      );
    } else {
      for (const [ocName, rawRoles] of Object.entries(rawCpr)) {
        const ocPath = `policy.${CPR}[${JSON.stringify(ocName)}]`;
        const oc = ocByName.get(ocName);
        if (!oc) {
          errors.push(
            issueWithValue(
              'policy.cpr_unknown_oc',
              ocPath,
              `人工策略非法：${CPR} 引用未知 OC 名 "${ocName}"（不在官方快照中）`,
              rawRoles,
            ),
          );
          continue;
        }
        if (!isPlainObject(rawRoles)) {
          errors.push(
            issueWithValue(
              'policy.cpr_roles_not_object',
              ocPath,
              `人工策略非法：${CPR}["${ocName}"] 必须是对象`,
              rawRoles,
            ),
          );
          continue;
        }
        const officialLabels = new Set(oc.slots.map((slot) => slot.label));
        const copiedRoles = {};
        let rolesValid = true;
        for (const [label, item] of Object.entries(rawRoles)) {
          const itemPath = `${ocPath}[${JSON.stringify(label)}]`;
          if (!officialLabels.has(label)) {
            errors.push(
              issueWithValue(
                'policy.cpr_unknown_slot',
                itemPath,
                `人工策略非法：${CPR}["${ocName}"] 引用未知岗位 label "${label}"（不在官方快照中）`,
                item,
              ),
            );
            rolesValid = false;
            continue;
          }
          if (!isPlainObject(item)) {
            errors.push(
              issueWithValue(
                'policy.cpr_range_not_object',
                itemPath,
                `人工策略非法：${CPR}["${ocName}"]["${label}"] 必须是对象`,
                item,
              ),
            );
            rolesValid = false;
            continue;
          }
          const itemKeys = Object.keys(item);
          const invalidKeys =
            itemKeys.length !== RANGE_FIELDS.length ||
            RANGE_FIELDS.some((key) => !itemKeys.includes(key));
          if (invalidKeys) {
            errors.push(
              issueWithValue(
                'policy.cpr_range_keys_invalid',
                itemPath,
                `人工策略非法：${CPR}["${ocName}"]["${label}"] 必须且仅包含 greenRange 与 yellowRange`,
                item,
              ),
            );
            rolesValid = false;
            continue;
          }
          const green = validateRangeField(
            item.greenRange,
            `${CPR}["${ocName}"]["${label}"].greenRange`,
            `${itemPath}.greenRange`,
            errors,
          );
          const yellow = validateRangeField(
            item.yellowRange,
            `${CPR}["${ocName}"]["${label}"].yellowRange`,
            `${itemPath}.yellowRange`,
            errors,
          );
          if (green === null || yellow === null) {
            rolesValid = false;
            continue;
          }
          copiedRoles[label] = { greenRange: green, yellowRange: yellow };

          const warnPrefix = `${CPR}["${ocName}"]["${label}"]：`;
          if (green[0] > green[1]) {
            warnings.push(
              issue(
                'policy.green_range_inverted',
                `${itemPath}.greenRange`,
                `${warnPrefix}绿区下限大于上限（脚本按空区间处理）`,
              ),
            );
          }
          if (yellow[0] > yellow[1]) {
            warnings.push(
              issue(
                'policy.yellow_range_inverted',
                `${itemPath}.yellowRange`,
                `${warnPrefix}黄区下限大于上限（脚本按空区间处理）`,
              ),
            );
          }
          if (yellow[1] > green[1]) {
            warnings.push(
              issue(
                'policy.yellow_above_green',
                `${itemPath}.yellowRange`,
                `${warnPrefix}黄区上限高于绿区上限（高分玩家会落入黄区并提示 CPR 过高）`,
              ),
            );
          }
        }
        if (rolesValid) normalizedCpr[ocName] = copiedRoles;
      }
    }
  }

  const normalized =
    errors.length === 0
      ? Object.fromEntries(
          POLICY_TABLES.map((table) => [
            table,
            table === CPR ? normalizedCpr : lists[table],
          ]),
        )
      : null;

  return { errors, warnings, policy: normalized, ...classifyErrors(errors) };
}
