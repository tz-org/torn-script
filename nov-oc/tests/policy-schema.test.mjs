// 共享校验模块（policy-editor/policy-schema.mjs）离线单测。
// 只通过公开接口断言结构校验的错误/警告分类，不依赖内部实现。

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIST_TABLES,
  POLICY_TABLES,
  TABLE_LABELS,
  validatePolicy,
  validateSnapshot,
} from '../policy-editor/policy-schema.mjs';

function makeSnapshot(ocs) {
  return {
    organizedcrimes: ocs.map((oc) => ({
      name: oc.name,
      description: 'description' in oc ? oc.description : `${oc.name} description`,
      difficulty: 'difficulty' in oc ? oc.difficulty : 1,
      spawn: 'spawn' in oc ? oc.spawn : { level: 1, name: 'λ' },
      scope: 'scope' in oc ? oc.scope : { cost: 1, return: 2 },
      prerequisite: 'prerequisite' in oc ? oc.prerequisite : null,
      slots: (oc.slots ?? oc.labels.map((label, index) => ({ id: `P${index + 1}`, label }))).map(
        (slot) => ({
          name: 'slotName' in slot ? slot.slotName : slot.label,
          position_info: {
            id: slot.id,
            label: slot.label,
            number: 'number' in slot ? slot.number : 1,
          },
          required_item: 'requiredItem' in slot ? slot.requiredItem : null,
        }),
      ),
    })),
  };
}

test('共享常量：策略表顺序、名单表名与表中文名单一声明', () => {
  assert.deepEqual(POLICY_TABLES, ['OC_NOT_DO', 'CPRRange', 'RESTRICTION_OC_LIST']);
  assert.deepEqual(LIST_TABLES, ['OC_NOT_DO', 'RESTRICTION_OC_LIST']);
  assert.deepEqual(TABLE_LABELS, {
    OC_NOT_DO: '不参与名单',
    CPRRange: 'CPR 区间',
    RESTRICTION_OC_LIST: '限制名单',
  });
});

test('validateSnapshot：合法快照通过并保留 API 原始岗位顺序与槽位编号', () => {
  const snapshot = makeSnapshot([
    {
      name: 'Order Test',
      slots: [
        { id: 'P2', label: 'Muscle #2' },
        { id: 'P1', label: 'Looter #1' },
      ],
    },
  ]);
  const result = validateSnapshot(snapshot);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.ocs.length, 1);
  assert.equal(result.ocs[0].name, 'Order Test');
  assert.equal(result.ocs[0].norm, 'ordertest');
  // 保留 API 原始岗位数组顺序（P2 在 P1 前），同时保留槽位编号 slotNumber 供生成器显式排序
  assert.deepEqual(result.ocs[0].slots, [
    { id: 'P2', slotNumber: 2, label: 'Muscle #2', normLabel: 'muscle2' },
    { id: 'P1', slotNumber: 1, label: 'Looter #1', normLabel: 'looter1' },
  ]);
});

test('validateSnapshot：乱序 OC 与非连续槽位编号不因校验排序丢失 API 原序', () => {
  const snapshot = makeSnapshot([
    {
      name: 'Zulu Crime',
      slots: [
        { id: 'P10', label: 'Watcher' },
        { id: 'P3', label: 'Looter #1' },
        { id: 'P7', label: 'Muscle #2' },
      ],
    },
    { name: 'Alpha Crime', slots: [{ id: 'P5', label: 'Driver' }] },
  ]);
  const result = validateSnapshot(snapshot);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.ocs.map((oc) => oc.name),
    ['Zulu Crime', 'Alpha Crime'],
  );
  assert.deepEqual(
    result.ocs[0].slots.map((slot) => [slot.id, slot.slotNumber, slot.label]),
    [
      ['P10', 10, 'Watcher'],
      ['P3', 3, 'Looter #1'],
      ['P7', 7, 'Muscle #2'],
    ],
  );
  assert.deepEqual(
    result.ocs[1].slots.map((slot) => [slot.id, slot.slotNumber, slot.label]),
    [['P5', 5, 'Driver']],
  );
});

test('validateSnapshot：顶层/缺失/空数组/OC 不是对象或名称非法', () => {
  const cases = [
    [null, 'snapshot.not_object', /顶层不是对象/],
    [[], 'snapshot.not_object', /顶层不是对象/],
    [{}, 'snapshot.organizedcrimes_missing', /缺少 organizedcrimes/],
    [{ organizedcrimes: {} }, 'snapshot.organizedcrimes_missing', /缺少 organizedcrimes/],
    [{ organizedcrimes: [] }, 'snapshot.organizedcrimes_empty', /organizedcrimes 为空/],
    [{ organizedcrimes: [null] }, 'snapshot.oc_not_object', /organizedcrimes\[0\] 不是对象/],
    [
      { organizedcrimes: [{ slots: [] }] },
      'snapshot.oc_name_missing',
      /organizedcrimes\[0\] 缺少有效 name/,
    ],
    [
      { organizedcrimes: [{ name: '   ', slots: [] }] },
      'snapshot.oc_name_missing',
      /organizedcrimes\[0\] 缺少有效 name/,
    ],
    [
      { organizedcrimes: [{ name: '!!!', slots: [] }] },
      'snapshot.oc_name_empty',
      /OC 名称 "!!!" 归一化后为空/,
    ],
  ];
  for (const [snapshot, code, pattern] of cases) {
    const { errors } = validateSnapshot(snapshot);
    assert.ok(errors.length > 0);
    assert.equal(errors[0].code, code);
    assert.equal(typeof errors[0].path, 'string');
    assert.match(errors[0].message, pattern);
  }
});

test('validateSnapshot：OC 名称归一化后重复失败（精确大小写不同也算）', () => {
  const snapshot = makeSnapshot([
    { name: 'Cash Me if You Can', labels: ['Alpha'] },
    { name: 'CashMeIfYouCan', labels: ['Beta'] },
  ]);
  const { errors } = validateSnapshot(snapshot);
  assert.equal(errors[0].code, 'snapshot.oc_name_duplicate');
  assert.match(errors[0].message, /OC 名称重复/);
  assert.match(errors[0].message, /Cash Me if You Can/);
  assert.equal(errors[0].path, 'snapshot.organizedcrimes[1].name');
});

test('validateSnapshot：slots 缺失或为空、岗位缺 position_info 失败', () => {
  assert.equal(
    validateSnapshot({ organizedcrimes: [{ name: 'No Slots' }] }).errors[0].code,
    'snapshot.slots_missing',
  );
  assert.match(
    validateSnapshot({ organizedcrimes: [{ name: 'No Slots' }] }).errors[0].message,
    /缺少 slots 或 slots 为空/,
  );
  assert.equal(
    validateSnapshot({ organizedcrimes: [{ name: 'Empty Slots', slots: [] }] }).errors[0].code,
    'snapshot.slots_missing',
  );
  assert.equal(
    validateSnapshot({ organizedcrimes: [{ name: 'Bad Slots', slots: {} }] }).errors[0].code,
    'snapshot.slots_missing',
  );

  const missingPosition = { organizedcrimes: [{ name: 'Bad Crime', slots: [{ name: 'Alpha' }] }] };
  const result = validateSnapshot(missingPosition);
  assert.equal(result.errors[0].code, 'snapshot.slot_position_info_missing');
  assert.match(result.errors[0].message, /缺少 position_info/);
  assert.equal(result.errors[0].path, 'snapshot.organizedcrimes[0].slots[0]');

  const nullPosition = {
    organizedcrimes: [{ name: 'Bad Crime', slots: [{ position_info: null }] }],
  };
  assert.equal(
    validateSnapshot(nullPosition).errors[0].code,
    'snapshot.slot_position_info_missing',
  );
});

test('validateSnapshot：position_info.id 格式非法、缺失或同 OC 内重复失败', () => {
  const withSlot = (slot) => ({ organizedcrimes: [{ name: 'Bad Crime', slots: [slot] }] });
  assert.equal(
    validateSnapshot(withSlot({ position_info: { id: 'X1', label: 'Alpha' } })).errors[0].code,
    'snapshot.slot_id_invalid',
  );
  assert.match(
    validateSnapshot(withSlot({ position_info: { id: 'X1', label: 'Alpha' } })).errors[0].message,
    /position_info.id 非法/,
  );
  assert.equal(
    validateSnapshot(withSlot({ position_info: { label: 'Alpha' } })).errors[0].code,
    'snapshot.slot_id_invalid',
  );
  assert.equal(
    validateSnapshot(
      withSlot({ position_info: { id: 1, label: 'Alpha' } }),
    ).errors[0].code,
    'snapshot.slot_id_invalid',
  );

  const idDup = makeSnapshot([
    {
      name: 'Dup Crime',
      slots: [
        { id: 'P1', label: 'Alpha' },
        { id: 'P1', label: 'Beta' },
      ],
    },
  ]);
  const result = validateSnapshot(idDup);
  assert.equal(result.errors[0].code, 'snapshot.slot_id_duplicate');
  assert.match(result.errors[0].message, /position_info.id "P1" 在同一 OC 内重复/);
});

test('validateSnapshot：position_info.label 缺失/空白/归一化重复失败', () => {
  const withSlot = (label) => ({
    organizedcrimes: [{ name: 'Bad Crime', slots: [{ position_info: { id: 'P1', label } }] }],
  });
  for (const bad of [undefined, '', '   ', 1, null]) {
    const result = validateSnapshot(withSlot(bad));
    assert.ok(result.errors.length > 0);
    assert.equal(result.errors[0].code, 'snapshot.slot_label_missing');
    assert.match(result.errors[0].message, /缺少 position_info.label/);
  }

  const exactDup = makeSnapshot([
    {
      name: 'Dup Crime',
      slots: [
        { id: 'P1', label: 'Alpha' },
        { id: 'P2', label: 'Alpha' },
      ],
    },
  ]);
  const exact = validateSnapshot(exactDup);
  assert.equal(exact.errors[0].code, 'snapshot.slot_label_duplicate');
  assert.match(exact.errors[0].message, /label 重复/);

  const normDup = makeSnapshot([
    {
      name: 'Dup Crime',
      slots: [
        { id: 'P1', label: 'Looter #1' },
        { id: 'P2', label: 'Looter1' },
      ],
    },
  ]);
  const normalized = validateSnapshot(normDup);
  assert.equal(normalized.errors.length, 1);
  assert.equal(normalized.errors[0].code, 'snapshot.slot_label_duplicate');
  assert.equal(normalized.errors[0].path, 'snapshot.organizedcrimes[0].slots[1].position_info.label');
});

test('validateSnapshot：关键字段类型异常逐项报错（difficulty/spawn/prerequisite/scope/岗位字段）', () => {
  const cases = [
    {
      name: 'difficulty 非有限数字',
      mutate: (oc) => {
        oc.difficulty = '2';
      },
      code: 'snapshot.oc_difficulty_invalid',
      path: 'snapshot.organizedcrimes[0].difficulty',
      pattern: /difficulty 字段类型异常/,
    },
    {
      name: 'difficulty 缺失',
      mutate: (oc) => {
        delete oc.difficulty;
      },
      code: 'snapshot.oc_difficulty_invalid',
      path: 'snapshot.organizedcrimes[0].difficulty',
      pattern: /difficulty 字段类型异常/,
    },
    {
      name: 'spawn 非对象',
      mutate: (oc) => {
        oc.spawn = [];
      },
      code: 'snapshot.oc_spawn_invalid',
      path: 'snapshot.organizedcrimes[0].spawn',
      pattern: /spawn 字段类型异常/,
    },
    {
      name: 'spawn.name 非非空字符串',
      mutate: (oc) => {
        oc.spawn.name = '';
      },
      code: 'snapshot.oc_spawn_name_invalid',
      path: 'snapshot.organizedcrimes[0].spawn.name',
      pattern: /spawn\.name 字段类型异常/,
    },
    {
      name: 'spawn.level 非有限数字',
      mutate: (oc) => {
        oc.spawn.level = '1';
      },
      code: 'snapshot.oc_spawn_level_invalid',
      path: 'snapshot.organizedcrimes[0].spawn.level',
      pattern: /spawn\.level 字段类型异常/,
    },
    {
      name: 'prerequisite 非字符串或 null',
      mutate: (oc) => {
        oc.prerequisite = 7;
      },
      code: 'snapshot.oc_prerequisite_invalid',
      path: 'snapshot.organizedcrimes[0].prerequisite',
      pattern: /prerequisite 字段类型异常/,
    },
    {
      name: 'description 非字符串',
      mutate: (oc) => {
        oc.description = 123;
      },
      code: 'snapshot.oc_description_invalid',
      path: 'snapshot.organizedcrimes[0].description',
      pattern: /description 字段类型异常/,
    },
    {
      name: 'scope 非对象',
      mutate: (oc) => {
        oc.scope = [];
      },
      code: 'snapshot.oc_scope_invalid',
      path: 'snapshot.organizedcrimes[0].scope',
      pattern: /scope 字段类型异常/,
    },
    {
      name: 'scope.cost 非有限数字',
      mutate: (oc) => {
        oc.scope.cost = '1';
      },
      code: 'snapshot.oc_scope_cost_invalid',
      path: 'snapshot.organizedcrimes[0].scope.cost',
      pattern: /scope\.cost 字段类型异常/,
    },
    {
      name: 'scope.return 非有限数字',
      mutate: (oc) => {
        oc.scope.return = null;
      },
      code: 'snapshot.oc_scope_return_invalid',
      path: 'snapshot.organizedcrimes[0].scope.return',
      pattern: /scope\.return 字段类型异常/,
    },
    {
      name: 'slot.name 非字符串',
      mutate: (oc) => {
        oc.slots[0].name = 42;
      },
      code: 'snapshot.slot_name_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].name',
      pattern: /slots\[0\].*name 字段类型异常/,
    },
    {
      name: 'position_info.number 非有限数字',
      mutate: (oc) => {
        oc.slots[0].position_info.number = '1';
      },
      code: 'snapshot.slot_number_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].position_info.number',
      pattern: /position_info\.number 字段类型异常/,
    },
    {
      name: 'required_item 非对象或 null',
      mutate: (oc) => {
        oc.slots[0].required_item = 'Lockpicks';
      },
      code: 'snapshot.slot_required_item_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].required_item',
      pattern: /required_item 字段类型异常/,
    },
    {
      name: 'required_item.id 非有限数字',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: '1203', name: 'Lockpicks', is_used: false };
      },
      code: 'snapshot.slot_required_item_id_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].required_item.id',
      pattern: /required_item\.id 字段类型异常/,
    },
    {
      name: 'required_item.name 非字符串',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: 1203, name: 7, is_used: false };
      },
      code: 'snapshot.slot_required_item_name_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].required_item.name',
      pattern: /required_item\.name 字段类型异常/,
    },
    {
      name: 'required_item.is_used 非布尔值',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: 1203, name: 'Lockpicks', is_used: 'false' };
      },
      code: 'snapshot.slot_required_item_is_used_invalid',
      path: 'snapshot.organizedcrimes[0].slots[0].required_item.is_used',
      pattern: /required_item\.is_used 字段类型异常/,
    },
  ];
  for (const item of cases) {
    const snapshot = makeSnapshot([{ name: 'Field Crime', labels: ['Muscle'] }]);
    item.mutate(snapshot.organizedcrimes[0]);
    const result = validateSnapshot(snapshot);
    const matched = result.errors.find((error) => error.code === item.code);
    assert.ok(matched, `${item.name} 应产生 ${item.code}（实际：${result.errors.map((e) => e.code).join(', ')}）`);
    assert.equal(matched.path, item.path);
    assert.match(matched.message, item.pattern);
    assert.equal(typeof matched.message, 'string');
  }

  // 可选字段缺失仍视为合法；prerequisite 空串与 null 均合法
  const minimal = makeSnapshot([
    { name: 'Minimal Crime', labels: ['Muscle'], prerequisite: '' },
  ]);
  delete minimal.organizedcrimes[0].description;
  delete minimal.organizedcrimes[0].scope;
  delete minimal.organizedcrimes[0].slots[0].required_item;
  delete minimal.organizedcrimes[0].slots[0].name;
  delete minimal.organizedcrimes[0].slots[0].position_info.number;
  assert.deepEqual(validateSnapshot(minimal).errors, []);
});

// ---------------------------------------------------------------------------
// 策略校验
// ---------------------------------------------------------------------------

function makePolicy(overrides = {}) {
  return {
    OC_NOT_DO: [],
    CPRRange: {},
    RESTRICTION_OC_LIST: [],
    ...overrides,
  };
}

const POLICY_SNAPSHOT = makeSnapshot([
  { name: 'Manifest Cruelty', labels: ['Looter'] },
  { name: 'Caught in the Crossfire', labels: ['Assassin #1'] },
  { name: 'Break the Bank', labels: ['Robber', 'Muscle #1'] },
]);

function validateAgainstPolicySnapshot(policy) {
  return validatePolicy(policy, POLICY_SNAPSHOT);
}

test('validatePolicy：合法三表通过，返回归一化副本且不共享引用', () => {
  const policy = makePolicy({
    OC_NOT_DO: ['Manifest Cruelty'],
    CPRRange: {
      'Break the Bank': {
        Robber: { greenRange: [67, 100], yellowRange: [65, 67] },
      },
    },
    RESTRICTION_OC_LIST: ['Caught in the Crossfire'],
  });

  const result = validateAgainstPolicySnapshot(policy);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(Object.keys(result.policy), POLICY_TABLES);
  assert.deepEqual(result.policy, policy);
  assert.notEqual(result.policy.OC_NOT_DO, policy.OC_NOT_DO);
  assert.notEqual(result.policy.CPRRange, policy.CPRRange);
  assert.notEqual(result.policy.CPRRange['Break the Bank'].Robber.greenRange, policy.CPRRange['Break the Bank'].Robber.greenRange);

  // 也接受 validateSnapshot() 返回的归一化目录
  const snapshotResult = validateSnapshot(POLICY_SNAPSHOT);
  const resultFromOcs = validatePolicy(policy, snapshotResult.ocs);
  assert.deepEqual(resultFromOcs.errors, []);
  assert.deepEqual(resultFromOcs.policy, policy);
});

test('validatePolicy：顶层非对象、缺表、多表（含已移除的 MANAGER_CARE）失败', () => {
  for (const bad of [null, undefined, [], 'policy', 1]) {
    const result = validateAgainstPolicySnapshot(bad);
    assert.equal(result.errors[0].code, 'policy.not_object');
    assert.match(result.errors[0].message, /顶层不是对象/);
    assert.equal(result.policy, null);
  }

  const missing = makePolicy();
  delete missing.RESTRICTION_OC_LIST;
  const missingResult = validateAgainstPolicySnapshot(missing);
  assert.equal(missingResult.errors[0].code, 'policy.tables_invalid');
  assert.match(missingResult.errors[0].message, /缺少 RESTRICTION_OC_LIST/);
  assert.equal(missingResult.policy, null);

  for (const extraKey of ['updatedAt', 'MANAGER_CARE']) {
    const extra = { ...makePolicy(), [extraKey]: [] };
    const result = validateAgainstPolicySnapshot(extra);
    assert.equal(result.errors[0].code, 'policy.tables_invalid');
    assert.match(result.errors[0].message, new RegExp(`多出 ${extraKey}`));
  }

  const both = { CPRRange: {} };
  assert.match(
    validateAgainstPolicySnapshot(both).errors[0].message,
    /缺少 OC_NOT_DO、RESTRICTION_OC_LIST/,
  );
});

test('validatePolicy：两张名单必须是不重复的字符串数组且名字精确存在于官方快照', () => {
  const badType = validateAgainstPolicySnapshot({ ...makePolicy(), OC_NOT_DO: 'Manifest Cruelty' });
  assert.equal(badType.errors[0].code, 'policy.list_not_array');
  assert.match(badType.errors[0].message, /OC_NOT_DO 必须是字符串数组/);

  const badNull = validateAgainstPolicySnapshot({ ...makePolicy(), RESTRICTION_OC_LIST: null });
  assert.equal(badNull.errors[0].code, 'policy.list_not_array');
  assert.match(badNull.errors[0].message, /RESTRICTION_OC_LIST 必须是字符串数组/);

  const nonString = validateAgainstPolicySnapshot({ ...makePolicy(), RESTRICTION_OC_LIST: ['Break the Bank', 1] });
  assert.equal(nonString.errors[0].code, 'policy.list_item_not_string');
  assert.match(nonString.errors[0].message, /RESTRICTION_OC_LIST 含非字符串元素/);
  assert.equal(nonString.errors[0].path, 'policy.RESTRICTION_OC_LIST[1]');

  const unknown = validateAgainstPolicySnapshot({ ...makePolicy(), OC_NOT_DO: ['No Such Crime'] });
  assert.equal(unknown.errors[0].code, 'policy.unknown_oc');
  assert.match(unknown.errors[0].message, /OC_NOT_DO 引用未知 OC 名 "No Such Crime"/);

  const caseMismatch = validateAgainstPolicySnapshot({
    ...makePolicy(),
    RESTRICTION_OC_LIST: ['break the bank'],
  });
  assert.equal(caseMismatch.errors[0].code, 'policy.unknown_oc');
  assert.match(caseMismatch.errors[0].message, /引用未知 OC 名 "break the bank"/);

  const duplicate = validateAgainstPolicySnapshot({
    ...makePolicy(),
    RESTRICTION_OC_LIST: ['Break the Bank', 'Break the Bank'],
  });
  assert.equal(duplicate.errors[0].code, 'policy.duplicate_oc');
  assert.match(duplicate.errors[0].message, /RESTRICTION_OC_LIST 含重复 OC 名 "Break the Bank"/);
  assert.equal(duplicate.errors[0].path, 'policy.RESTRICTION_OC_LIST[1]');
});

test('validatePolicy：CPRRange 顶层/OC/岗位引用与结构错误', () => {
  const notObject = validateAgainstPolicySnapshot({ ...makePolicy(), CPRRange: [] });
  assert.equal(notObject.errors[0].code, 'policy.cpr_not_object');
  assert.match(notObject.errors[0].message, /CPRRange 必须是对象/);

  const unknownOc = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: { 'No Such Crime': {} },
  });
  assert.equal(unknownOc.errors[0].code, 'policy.cpr_unknown_oc');
  assert.match(unknownOc.errors[0].message, /CPRRange 引用未知 OC 名 "No Such Crime"/);
  assert.equal(unknownOc.errors[0].path, 'policy.CPRRange["No Such Crime"]');

  const rolesNotObject = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: { 'Break the Bank': [] },
  });
  assert.equal(rolesNotObject.errors[0].code, 'policy.cpr_roles_not_object');
  assert.match(rolesNotObject.errors[0].message, /CPRRange\["Break the Bank"\] 必须是对象/);

  const unknownLabel = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: {
      'Break the Bank': {
        Ghost: { greenRange: [0, 100], yellowRange: [0, 0] },
      },
    },
  });
  assert.equal(unknownLabel.errors[0].code, 'policy.cpr_unknown_slot');
  assert.match(unknownLabel.errors[0].message, /CPRRange\["Break the Bank"\] 引用未知岗位 label "Ghost"/);

  const oldSpelling = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: {
      'Break the Bank': {
        Assassion: { greenRange: [0, 100], yellowRange: [0, 0] },
      },
    },
  });
  assert.equal(oldSpelling.errors[0].code, 'policy.cpr_unknown_slot');

  const itemNotObject = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: { 'Break the Bank': { Robber: null } },
  });
  assert.equal(itemNotObject.errors[0].code, 'policy.cpr_range_not_object');
  assert.match(itemNotObject.errors[0].message, /CPRRange\["Break the Bank"\]\["Robber"\] 必须是对象/);

  const missingKey = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: { 'Break the Bank': { Robber: { yellowRange: [65, 67] } } },
  });
  assert.equal(missingKey.errors[0].code, 'policy.cpr_range_keys_invalid');
  assert.match(missingKey.errors[0].message, /必须且仅包含 greenRange 与 yellowRange/);

  const extraKey = validateAgainstPolicySnapshot({
    ...makePolicy(),
    CPRRange: {
      'Break the Bank': { Robber: { greenRange: [67, 100], yellowRange: [65, 67], extra: 1 } },
    },
  });
  assert.equal(extraKey.errors[0].code, 'policy.cpr_range_keys_invalid');
});

test('validatePolicy：CPR 区间必须是两个 0–100 有限数字，边界值合法', () => {
  const withRange = (range) => ({
    ...makePolicy(),
    CPRRange: { 'Break the Bank': { Robber: range } },
  });

  for (const badRange of ['67-100', null, [67], [67, 100, 101], 67]) {
    const result = validateAgainstPolicySnapshot(
      withRange({ greenRange: badRange, yellowRange: [0, 0] }),
    );
    assert.equal(result.errors[0].code, 'policy.cpr_range_not_pair', JSON.stringify(badRange));
    assert.match(result.errors[0].message, /greenRange 必须是两个数值的数组/);
  }

  for (const badValue of ['67', null, true, Infinity, -Infinity, NaN]) {
    const result = validateAgainstPolicySnapshot(
      withRange({ greenRange: [67, badValue], yellowRange: [0, 0] }),
    );
    assert.equal(result.errors[0].code, 'policy.cpr_range_not_number');
    assert.match(result.errors[0].message, /greenRange 含非有限数字/);
  }

  for (const [field, range, bad] of [
    ['greenRange', [67, 101], 101],
    ['yellowRange', [-1, 67], -1],
  ]) {
    const result = validateAgainstPolicySnapshot(
      withRange({
        greenRange: field === 'greenRange' ? range : [67, 100],
        yellowRange: field === 'yellowRange' ? range : [65, 67],
      }),
    );
    assert.equal(result.errors[0].code, 'policy.cpr_range_out_of_bounds');
    assert.match(result.errors[0].message, new RegExp(`${field} 的数值 ${bad} 不在 \\[0, 100\\] 内`));
  }

  const boundaries = validateAgainstPolicySnapshot(
    withRange({ greenRange: [0, 100], yellowRange: [0, 100] }),
  );
  assert.deepEqual(boundaries.errors, []);
});

test('validatePolicy：语义警告只提示不阻断（绿倒置、黄倒置、黄上限高于绿上限）', () => {
  const warn = (greenRange, yellowRange) =>
    validateAgainstPolicySnapshot({
      ...makePolicy(),
      CPRRange: { 'Break the Bank': { Robber: { greenRange, yellowRange } } },
    });

  const greenInverted = warn([80, 20], [0, 0]);
  assert.deepEqual(greenInverted.errors, []);
  assert.equal(greenInverted.warnings.length, 1);
  assert.equal(greenInverted.warnings[0].code, 'policy.green_range_inverted');
  assert.match(greenInverted.warnings[0].message, /绿区下限大于上限/);
  assert.notEqual(greenInverted.policy, null);
  assert.deepEqual(greenInverted.policy.CPRRange['Break the Bank'].Robber.greenRange, [80, 20]);

  const yellowInverted = warn([65, 100], [80, 40]);
  assert.deepEqual(yellowInverted.errors, []);
  assert.equal(yellowInverted.warnings.length, 1);
  assert.equal(yellowInverted.warnings[0].code, 'policy.yellow_range_inverted');
  assert.match(yellowInverted.warnings[0].message, /黄区下限大于上限/);

  const yellowAboveGreen = warn([65, 80], [60, 90]);
  assert.deepEqual(yellowAboveGreen.errors, []);
  assert.equal(yellowAboveGreen.warnings.length, 1);
  assert.equal(yellowAboveGreen.warnings[0].code, 'policy.yellow_above_green');
  assert.match(yellowAboveGreen.warnings[0].message, /黄区上限高于绿区上限/);

  const combined = warn([90, 70], [80, 95]);
  assert.deepEqual(combined.errors, []);
  assert.deepEqual(
    combined.warnings.map((warning) => warning.code).sort(),
    ['policy.green_range_inverted', 'policy.yellow_above_green'],
  );

  const ok = warn([0, 100], [0, 0]);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, []);
});

test('validatePolicy：官方快照结构非法时只返回快照错误，不级联未知引用错误', () => {
  const badSnapshot = {
    organizedcrimes: [
      {
        name: 'Break the Bank',
        slots: [{ position_info: { id: 'P1', label: '' } }],
      },
    ],
  };
  const policy = makePolicy({
    OC_NOT_DO: ['Break the Bank'],
    CPRRange: { 'Break the Bank': { Robber: { greenRange: [0, 100], yellowRange: [0, 0] } } },
    RESTRICTION_OC_LIST: [],
  });
  const result = validatePolicy(policy, badSnapshot);
  assert.equal(result.policy, null);
  assert.ok(result.errors.length > 0);
  assert.ok(result.errors.every((error) => error.code.startsWith('snapshot.')));
  assert.ok(!result.errors.some((error) => error.code.startsWith('policy.cpr_unknown')));
});

test('validatePolicy：按结构错误与失效引用分类，每条问题带位置与当前值', () => {
  const policy = {
    OC_NOT_DO: ['Manifest Cruelty', 'Manifest Cruelty', 3],
    CPRRange: {
      'No Such Crime': {},
      'Break the Bank': {
        Ghost: { greenRange: [0, 100], yellowRange: [0, 0] },
        Robber: { greenRange: [67, 150], yellowRange: [65, 67] },
      },
    },
    RESTRICTION_OC_LIST: ['Break the Bank', 'Break the Bank'],
  };
  const result = validateAgainstPolicySnapshot(policy);

  // 既有 errors 仍是按原顺序合并的全部问题
  assert.deepEqual(
    result.errors.map((item) => item.code),
    [
      'policy.duplicate_oc',
      'policy.list_item_not_string',
      'policy.duplicate_oc',
      'policy.cpr_unknown_oc',
      'policy.cpr_unknown_slot',
      'policy.cpr_range_out_of_bounds',
    ],
  );
  assert.deepEqual(
    result.referenceErrors.map((item) => item.code),
    ['policy.cpr_unknown_oc', 'policy.cpr_unknown_slot'],
  );
  assert.deepEqual(
    result.structuralErrors.map((item) => item.code),
    [
      'policy.duplicate_oc',
      'policy.list_item_not_string',
      'policy.duplicate_oc',
      'policy.cpr_range_out_of_bounds',
    ],
  );
  assert.deepEqual(result.warnings, []);
  assert.equal(result.policy, null);

  for (const item of [...result.structuralErrors, ...result.referenceErrors]) {
    assert.equal(Object.prototype.hasOwnProperty.call(item, 'value'), true, item.code);
  }

  const unknownOc = result.referenceErrors[0];
  assert.equal(unknownOc.path, 'policy.CPRRange["No Such Crime"]');
  assert.deepEqual(unknownOc.value, {});
  assert.match(unknownOc.message, /引用未知 OC 名 "No Such Crime"/);

  const itemNotString = result.structuralErrors.find(
    (item) => item.code === 'policy.list_item_not_string',
  );
  assert.equal(itemNotString.path, 'policy.OC_NOT_DO[2]');
  assert.equal(itemNotString.value, 3);

  const duplicate = result.structuralErrors[2];
  assert.equal(duplicate.code, 'policy.duplicate_oc');
  assert.equal(duplicate.path, 'policy.RESTRICTION_OC_LIST[1]');
  assert.equal(duplicate.value, 'Break the Bank');

  const unknownSlot = result.referenceErrors.find((item) => item.code === 'policy.cpr_unknown_slot');
  assert.equal(unknownSlot.path, 'policy.CPRRange["Break the Bank"]["Ghost"]');
  assert.deepEqual(unknownSlot.value, { greenRange: [0, 100], yellowRange: [0, 0] });

  const outOfBounds = result.structuralErrors.find(
    (item) => item.code === 'policy.cpr_range_out_of_bounds',
  );
  assert.equal(outOfBounds.path, 'policy.CPRRange["Break the Bank"]["Robber"].greenRange');
  assert.deepEqual(outOfBounds.value, [67, 150]);
  assert.match(outOfBounds.message, /数值 150 不在 \[0, 100\] 内/);

  // 顶层非对象/顶层表形状错误归结构类并带当前值
  const notObject = validateAgainstPolicySnapshot('policy');
  assert.equal(notObject.structuralErrors[0].code, 'policy.not_object');
  assert.equal(notObject.structuralErrors[0].value, 'policy');
  assert.deepEqual(notObject.referenceErrors, []);

  const tablesInvalid = validateAgainstPolicySnapshot({ OC_NOT_DO: [], CPRRange: {} });
  assert.equal(tablesInvalid.structuralErrors[0].code, 'policy.tables_invalid');
  assert.deepEqual(tablesInvalid.structuralErrors[0].value, ['OC_NOT_DO', 'CPRRange']);
  assert.deepEqual(tablesInvalid.referenceErrors, []);
});

test('validatePolicy：语义警告与失效引用/结构错误分类互不干扰', () => {
  const policy = {
    OC_NOT_DO: ['No Such Crime'],
    CPRRange: {
      'Break the Bank': {
        Robber: { greenRange: [80, 20], yellowRange: [0, 0] },
      },
    },
    RESTRICTION_OC_LIST: [],
  };
  const result = validateAgainstPolicySnapshot(policy);
  assert.deepEqual(result.structuralErrors, []);
  assert.deepEqual(
    result.referenceErrors.map((item) => item.code),
    ['policy.unknown_oc'],
  );
  assert.deepEqual(
    result.warnings.map((item) => item.code),
    ['policy.green_range_inverted'],
  );
  assert.equal(result.policy, null);

  // 快照结构非法时只归入结构类，不产生失效引用误报
  const badSnapshot = {
    organizedcrimes: [
      { name: 'Break the Bank', slots: [{ position_info: { id: 'P1', label: '' } }] },
    ],
  };
  const snapshotResult = validatePolicy({ OC_NOT_DO: [], CPRRange: {}, RESTRICTION_OC_LIST: [] }, badSnapshot);
  assert.ok(snapshotResult.structuralErrors.length > 0);
  assert.deepEqual(snapshotResult.referenceErrors, []);
});

test('validatePolicy：一次收集多处错误，且首错与生成器既有顺序一致', () => {
  const policy = {
    OC_NOT_DO: ['No Such Crime', 'No Such Crime', 3],
    CPRRange: {
      'No Such Crime': {},
      'Break the Bank': {
        Ghost: { greenRange: [0, 100], yellowRange: [0, 0] },
        Robber: { greenRange: [67], yellowRange: [65, 67] },
      },
    },
    RESTRICTION_OC_LIST: ['Break the Bank', 'Break the Bank'],
  };
  const result = validateAgainstPolicySnapshot(policy);
  assert.ok(result.errors.length >= 6);
  // 顶层无误后，名单错误先于 CPRRange 错误
  assert.equal(result.errors[0].code, 'policy.unknown_oc');
  assert.ok(result.errors.some((error) => error.code === 'policy.duplicate_oc'));
  assert.ok(result.errors.some((error) => error.code === 'policy.list_item_not_string'));
  assert.ok(result.errors.some((error) => error.code === 'policy.cpr_unknown_oc'));
  assert.ok(result.errors.some((error) => error.code === 'policy.cpr_unknown_slot'));
  assert.ok(result.errors.some((error) => error.code === 'policy.cpr_range_not_pair'));
  assert.equal(result.policy, null);
});
