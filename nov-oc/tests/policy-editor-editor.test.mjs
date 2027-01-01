// 策略编辑器编辑纯逻辑（policy-editor/editor.mjs）离线单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GREEN_RANGE,
  DEFAULT_YELLOW_RANGE,
  addOcCpr,
  addSlotRange,
  applySnapshot,
  checkPolicyReferences,
  computeChangeSummary,
  computeContentSignature,
  computePolicyDiff,
  createEditorState,
  formatRangeInput,
  getExportStatus,
  issuesForCprOc,
  issuesForCprSlot,
  markExported,
  parseRangeInput,
  removeOcCpr,
  removeSlotRange,
  resetAll,
  resetSnapshot,
  setRangeValue,
  toggleListMembership,
  validateEditor,
} from '../policy-editor/editor.mjs';
import { formatSlotOption, formatWeightLabel } from '../policy-editor/weights.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

function makeSnapshot(ocs) {
  return {
    organizedcrimes: ocs.map((oc) => ({
      name: oc.name,
      difficulty: oc.difficulty ?? 1,
      spawn: oc.spawn ?? { level: 1, name: 'λ' },
      prerequisite: oc.prerequisite ?? null,
      slots: oc.labels.map((label, index) => ({
        name: label,
        position_info: { id: `P${index + 1}`, label, number: 1 },
        required_item: null,
      })),
    })),
  };
}

const SNAPSHOT = makeSnapshot([
  { name: 'Alpha', labels: ['Muscle', 'Driver'] },
  { name: 'Beta', labels: ['Hacker', 'Bomber'] },
  { name: 'Gamma', labels: ['Thief'] },
]);

const POLICY = {
  OC_NOT_DO: [],
  CPRRange: {
    Alpha: {
      Muscle: { greenRange: [65, 100], yellowRange: [0, 0] },
    },
  },
  RESTRICTION_OC_LIST: [],
};

function newState() {
  return createEditorState(POLICY, SNAPSHOT);
}

test('createEditorState：基线/编辑副本互相独立，表顺序固定，初始无改动且未导出', () => {
  const state = newState();
  assert.deepEqual(Object.keys(state.policy), ['OC_NOT_DO', 'CPRRange', 'RESTRICTION_OC_LIST']);
  assert.deepEqual(state.policy, POLICY);
  assert.deepEqual(state.snapshot, SNAPSHOT);
  assert.equal(state.snapshotRefreshed, false);
  assert.equal(state.exportedSignature, null);

  // 编辑副本不影响基线与原始入参
  const edited = setRangeValue(state, 'Alpha', 'Muscle', 'g0', '70');
  assert.equal(edited.policy.CPRRange.Alpha.Muscle.greenRange[0], 70);
  assert.equal(state.policy.CPRRange.Alpha.Muscle.greenRange[0], 65);
  assert.equal(state.baselinePolicy.CPRRange.Alpha.Muscle.greenRange[0], 65);
  assert.equal(POLICY.CPRRange.Alpha.Muscle.greenRange[0], 65);

  assert.deepEqual(getExportStatus(state), {
    status: 'clean',
    dirtyCount: 0,
    unexportedCount: 0,
    signature: computeContentSignature(state),
  });
});

test('CPR 区间：未设置的 OC 不自动补全，显式添加按官方全部岗位预填默认区间', () => {
  const state = newState();
  assert.equal(Object.prototype.hasOwnProperty.call(state.policy.CPRRange, 'Beta'), false);

  const added = addOcCpr(state, 'Beta');
  assert.deepEqual(Object.keys(added.policy.CPRRange.Beta), ['Hacker', 'Bomber']);
  for (const label of ['Hacker', 'Bomber']) {
    assert.deepEqual(added.policy.CPRRange.Beta[label], {
      greenRange: [...DEFAULT_GREEN_RANGE],
      yellowRange: [...DEFAULT_YELLOW_RANGE],
    });
  }
  assert.deepEqual(DEFAULT_GREEN_RANGE, [65, 100]);
  assert.deepEqual(DEFAULT_YELLOW_RANGE, [0, 0]);

  // 已设置时不覆盖、未知 OC 不添加
  const changed = setRangeValue(added, 'Beta', 'Hacker', 'g0', '50');
  assert.deepEqual(addOcCpr(changed, 'Beta'), changed);
  assert.deepEqual(addOcCpr(state, 'Ghost OC'), state);
  assert.deepEqual(addOcCpr(state, 'alpha'), state);
});

test('CPR 区间：移除单岗位 / 添加官方缺失岗位 / 移除整个 OC 设置', () => {
  const state = addOcCpr(newState(), 'Beta');
  const removedSlot = removeSlotRange(state, 'Beta', 'Hacker');
  assert.deepEqual(removedSlot.policy.CPRRange.Beta, { Bomber: state.policy.CPRRange.Beta.Bomber });

  // 官方存在但未设置的岗位可显式添加，重复或非官方岗位无效
  const addedSlot = addSlotRange(removedSlot, 'Beta', 'Hacker');
  assert.deepEqual(addedSlot.policy.CPRRange.Beta.Hacker, {
    greenRange: [65, 100],
    yellowRange: [0, 0],
  });
  assert.deepEqual(Object.keys(addedSlot.policy.CPRRange.Beta), ['Bomber', 'Hacker']);
  assert.deepEqual(addSlotRange(addedSlot, 'Beta', 'Hacker'), addedSlot);
  assert.deepEqual(addSlotRange(addedSlot, 'Beta', 'Not A Slot'), addedSlot);
  assert.deepEqual(addSlotRange(newState(), 'Beta', 'Hacker'), newState());

  const removedOc = removeOcCpr(state, 'Beta');
  assert.equal(Object.prototype.hasOwnProperty.call(removedOc.policy.CPRRange, 'Beta'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(removedOc.policy.CPRRange, 'Alpha'), true);
  assert.deepEqual(removeOcCpr(state, 'Ghost OC'), state);

  // 移除后回到基线即零改动
  assert.equal(computeChangeSummary(removedOc).dirtyCount, 0);
});

test('输入解析：数字存为数值，空串/非法文本原样保留交给共享校验报错', () => {
  assert.equal(parseRangeInput('65'), 65);
  assert.equal(parseRangeInput(' 67.5 '), 67.5);
  assert.equal(parseRangeInput('0'), 0);
  assert.equal(parseRangeInput(''), '');
  assert.equal(parseRangeInput('   '), '');
  assert.equal(parseRangeInput('abc'), 'abc');
  assert.equal(parseRangeInput('Infinity'), 'Infinity');
  assert.equal(formatRangeInput(65), '65');
  assert.equal(formatRangeInput('abc'), 'abc');
  assert.equal(formatRangeInput(undefined), '');
  assert.equal(formatRangeInput(null), '');
});

test('共享校验：结构性错误（非数字/越界/结构不完整/未知引用）进入阻断原因', () => {
  const state = newState();

  const notNumber = setRangeValue(state, 'Alpha', 'Muscle', 'g0', 'abc');
  const v1 = validateEditor(notNumber);
  assert.equal(v1.blocking, true);
  assert.deepEqual(
    v1.errors.map((item) => item.code),
    ['policy.cpr_range_not_number'],
  );
  assert.equal(v1.blockingReasons.length, 1);
  assert.equal(v1.blockingReasons[0], v1.errors[0].message);

  const empty = setRangeValue(state, 'Alpha', 'Muscle', 'y1', '');
  const v2 = validateEditor(empty);
  assert.equal(v2.blocking, true);
  assert.ok(v2.errors.some((item) => item.code === 'policy.cpr_range_not_number'));

  const outOfRange = setRangeValue(state, 'Alpha', 'Muscle', 'g1', '101');
  const v3 = validateEditor(outOfRange);
  assert.equal(v3.blocking, true);
  assert.equal(v3.errors[0].code, 'policy.cpr_range_out_of_bounds');

  // 结构不完整：区间不是两个元素的数组 / 含多余字段
  const incomplete = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: { Alpha: { Muscle: { greenRange: [65], yellowRange: [0, 0] } } },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const v4 = validateEditor(incomplete);
  assert.equal(v4.blocking, true);
  assert.ok(v4.errors.some((item) => item.code === 'policy.cpr_range_not_pair'));

  const extraKey = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: {
        Alpha: { Muscle: { greenRange: [65, 100], yellowRange: [0, 0], extra: 1 } },
      },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const v5 = validateEditor(extraKey);
  assert.equal(v5.blocking, true);
  assert.ok(v5.errors.some((item) => item.code === 'policy.cpr_range_keys_invalid'));

  // 失效引用：未知 OC、未知岗位、名单中不存在的 OC
  const orphans = createEditorState(
    {
      OC_NOT_DO: ['Ghost List'],
      CPRRange: {
        Alpha: {
          Muscle: { greenRange: [65, 100], yellowRange: [0, 0] },
          'Ghost Slot': { greenRange: [65, 100], yellowRange: [0, 0] },
        },
        'Ghost CPR': { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } },
      },
      RESTRICTION_OC_LIST: ['Ghost Restrict'],
    },
    SNAPSHOT,
  );
  const v6 = validateEditor(orphans);
  assert.equal(v6.blocking, true);
  const codes = v6.errors.map((item) => item.code).sort();
  assert.deepEqual(codes, [
    'policy.cpr_unknown_oc',
    'policy.cpr_unknown_slot',
    'policy.unknown_oc',
    'policy.unknown_oc',
  ]);

  // 未知引用可移除后解除阻断
  let fixed = toggleListMembership(orphans, 'OC_NOT_DO', 'Ghost List');
  fixed = toggleListMembership(fixed, 'RESTRICTION_OC_LIST', 'Ghost Restrict');
  fixed = removeSlotRange(fixed, 'Alpha', 'Ghost Slot');
  fixed = removeOcCpr(fixed, 'Ghost CPR');
  assert.equal(validateEditor(fixed).blocking, false);
});

test('共享校验：语义警告（min>max、黄区上限高于绿区上限）只提示不阻断', () => {
  const state = newState();

  const greenInverted = setRangeValue(state, 'Alpha', 'Muscle', 'g1', '50');
  const v1 = validateEditor(greenInverted);
  assert.equal(v1.blocking, false);
  assert.deepEqual(v1.blockingReasons, []);
  assert.deepEqual(v1.errors, []);
  assert.deepEqual(
    v1.warnings.map((item) => item.code),
    ['policy.green_range_inverted'],
  );

  const yellowInverted = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: {
        Alpha: { Muscle: { greenRange: [65, 100], yellowRange: [80, 60] } },
      },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const v2 = validateEditor(yellowInverted);
  assert.equal(v2.blocking, false);
  assert.deepEqual(
    v2.warnings.map((item) => item.code),
    ['policy.yellow_range_inverted'],
  );
  assert.equal(v2.blockingReasons.length, 0);

  const yellowAboveGreen = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: { Alpha: { Muscle: { greenRange: [65, 70], yellowRange: [0, 80] } } },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const v3 = validateEditor(yellowAboveGreen);
  assert.equal(v3.blocking, false);
  assert.deepEqual(v3.errors, []);
  assert.deepEqual(
    v3.warnings.map((item) => item.code),
    ['policy.yellow_above_green'],
  );
});

test('validateEditor：结构错误、失效引用与语义警告三类区分，失效引用修正后解除阻断', () => {
  // 仅失效引用：可进入编辑，全部原因归引用类，修正后阻断解除
  const orphanState = createEditorState(
    {
      OC_NOT_DO: ['Ghost List'],
      CPRRange: {
        Alpha: { 'Ghost Slot': { greenRange: [65, 100], yellowRange: [0, 0] } },
      },
      RESTRICTION_OC_LIST: ['Ghost Restrict'],
    },
    SNAPSHOT,
  );
  const orphanValidation = validateEditor(orphanState);
  assert.equal(orphanValidation.blocking, true);
  assert.deepEqual(orphanValidation.structuralErrors, []);
  assert.deepEqual(
    orphanValidation.referenceErrors.map((item) => item.code).sort(),
    ['policy.cpr_unknown_slot', 'policy.unknown_oc', 'policy.unknown_oc'],
  );
  assert.equal(orphanValidation.blockingReasons.length, 3);
  assert.ok(
    orphanValidation.referenceErrors.some(
      (item) => item.path === 'policy.CPRRange["Alpha"]["Ghost Slot"]',
    ),
  );

  let fixed = toggleListMembership(orphanState, 'OC_NOT_DO', 'Ghost List');
  fixed = toggleListMembership(fixed, 'RESTRICTION_OC_LIST', 'Ghost Restrict');
  fixed = removeSlotRange(fixed, 'Alpha', 'Ghost Slot');
  const fixedValidation = validateEditor(fixed);
  assert.equal(fixedValidation.blocking, false);
  assert.deepEqual(fixedValidation.structuralErrors, []);
  assert.deepEqual(fixedValidation.referenceErrors, []);
  assert.deepEqual(fixedValidation.blockingReasons, []);

  // 结构性错误：归结构类并带位置与当前值，阻断导出
  const structural = validateEditor(setRangeValue(newState(), 'Alpha', 'Muscle', 'g0', 'abc'));
  assert.equal(structural.blocking, true);
  assert.deepEqual(structural.referenceErrors, []);
  assert.equal(structural.structuralErrors.length, 1);
  assert.equal(structural.structuralErrors[0].code, 'policy.cpr_range_not_number');
  assert.equal(
    structural.structuralErrors[0].path,
    'policy.CPRRange["Alpha"]["Muscle"].greenRange',
  );
  assert.deepEqual(structural.structuralErrors[0].value, ['abc', 100]);

  // 语义警告：两类错误均为空，不阻断
  const warned = validateEditor(setRangeValue(newState(), 'Alpha', 'Muscle', 'g1', '50'));
  assert.equal(warned.blocking, false);
  assert.deepEqual(warned.structuralErrors, []);
  assert.deepEqual(warned.referenceErrors, []);
  assert.deepEqual(
    warned.warnings.map((item) => item.code),
    ['policy.green_range_inverted'],
  );
});

test('校验问题定位：岗位级与 OC 级问题可按路径取出', () => {
  const orphan = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: {
        Alpha: { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } },
        'Ghost OC': { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } },
      },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const bad = setRangeValue(orphan, 'Alpha', 'Muscle', 'g1', '150');
  const validation = validateEditor(bad);
  assert.equal(
    issuesForCprSlot(validation.errors, 'Alpha', 'Muscle').some(
      (item) => item.code === 'policy.cpr_range_out_of_bounds',
    ),
    true,
  );
  assert.deepEqual(issuesForCprOc(validation.errors, 'Alpha'), []);
  assert.equal(
    issuesForCprOc(validation.errors, 'Ghost OC').some(
      (item) => item.code === 'policy.cpr_unknown_oc',
    ),
    true,
  );
});

test('checkPolicyReferences：返回 CPR 未知 OC/岗位与两张名单的失效引用', () => {
  const refs = checkPolicyReferences(
    {
      OC_NOT_DO: ['Beta', 'Nope', 'Nope'],
      CPRRange: {
        Alpha: {
          Muscle: { greenRange: [65, 100], yellowRange: [0, 0] },
          'Ghost Slot': { greenRange: [65, 100], yellowRange: [0, 0] },
        },
        'Ghost OC': { Any: { greenRange: [65, 100], yellowRange: [0, 0] } },
      },
      RESTRICTION_OC_LIST: ['Missing', 'Beta'],
    },
    SNAPSHOT,
  );
  assert.deepEqual(refs.cprUnknownOcs, ['Ghost OC']);
  assert.deepEqual(refs.cprUnknownSlots, [{ oc: 'Alpha', label: 'Ghost Slot' }]);
  assert.deepEqual(refs.listUnknown, {
    OC_NOT_DO: ['Nope'],
    RESTRICTION_OC_LIST: ['Missing'],
  });

  assert.deepEqual(checkPolicyReferences(POLICY, SNAPSHOT), {
    cprUnknownOcs: [],
    cprUnknownSlots: [],
    listUnknown: { OC_NOT_DO: [], RESTRICTION_OC_LIST: [] },
  });
});

test('名单切换：只能从当前快照标准 OC 名切换；新增项按官方顺序追加，已有条目保持顺序', () => {
  const baselineWithBeta = createEditorState(
    { OC_NOT_DO: ['Beta'], CPRRange: {}, RESTRICTION_OC_LIST: [] },
    SNAPSHOT,
  );
  // 已有条目 Beta 保持在前，新增 Alpha 按官方顺序追加
  const addedOne = toggleListMembership(baselineWithBeta, 'OC_NOT_DO', 'Alpha');
  assert.deepEqual(addedOne.policy.OC_NOT_DO, ['Beta', 'Alpha']);

  // 空基线时连续添加（乱序点击）按官方顺序整理
  const empty = newState();
  let added = toggleListMembership(empty, 'OC_NOT_DO', 'Gamma');
  added = toggleListMembership(added, 'OC_NOT_DO', 'Alpha');
  added = toggleListMembership(added, 'OC_NOT_DO', 'Beta');
  assert.deepEqual(added.policy.OC_NOT_DO, ['Alpha', 'Beta', 'Gamma']);

  // 移除名单项
  const removed = toggleListMembership(added, 'OC_NOT_DO', 'Beta');
  assert.deepEqual(removed.policy.OC_NOT_DO, ['Alpha', 'Gamma']);

  // 非官方名不可加入；已存在的失效项可移除
  assert.deepEqual(toggleListMembership(empty, 'OC_NOT_DO', 'Ghost OC'), empty);
  const withUnknown = createEditorState(
    { OC_NOT_DO: ['Ghost OC'], CPRRange: {}, RESTRICTION_OC_LIST: [] },
    SNAPSHOT,
  );
  assert.deepEqual(
    toggleListMembership(withUnknown, 'OC_NOT_DO', 'Ghost OC').policy.OC_NOT_DO,
    [],
  );

  // 两张名单互不影响；非法表名无操作
  const restrict = toggleListMembership(empty, 'RESTRICTION_OC_LIST', 'Beta');
  assert.deepEqual(restrict.policy.OC_NOT_DO, []);
  assert.deepEqual(restrict.policy.RESTRICTION_OC_LIST, ['Beta']);
  assert.deepEqual(toggleListMembership(empty, 'CPRRange', 'Alpha'), empty);

  // 移除已有项后再加回：恢复基线加载顺序，不产生“顺序变了但计为无改动”的假差异
  const ordered = createEditorState(
    { OC_NOT_DO: ['Alpha', 'Beta'], CPRRange: {}, RESTRICTION_OC_LIST: [] },
    SNAPSHOT,
  );
  let reordered = toggleListMembership(ordered, 'OC_NOT_DO', 'Alpha');
  assert.deepEqual(reordered.policy.OC_NOT_DO, ['Beta']);
  reordered = toggleListMembership(reordered, 'OC_NOT_DO', 'Alpha');
  assert.deepEqual(reordered.policy.OC_NOT_DO, ['Alpha', 'Beta']);
  assert.equal(computeChangeSummary(reordered).dirtyCount, 0);
});

test('基线顶层结构错误不被编辑层抹平：缺失/多余表、非数组名单与非对象策略均保留阻断提示', () => {
  const missing = createEditorState({ OC_NOT_DO: [], CPRRange: {} }, SNAPSHOT);
  assert.deepEqual(Object.keys(missing.policy), ['OC_NOT_DO', 'CPRRange']);
  const v1 = validateEditor(missing);
  assert.equal(v1.blocking, true);
  assert.ok(v1.errors.some((item) => item.code === 'policy.tables_invalid'));
  // 编辑已有结构后缺失表阻断仍在
  assert.equal(validateEditor(addOcCpr(missing, 'Alpha')).blocking, true);

  const extra = createEditorState({ ...POLICY, MANAGER_CARE: ['X'] }, SNAPSHOT);
  const v2 = validateEditor(extra);
  assert.equal(v2.blocking, true);
  assert.ok(v2.errors.some((item) => item.code === 'policy.tables_invalid'));
  assert.deepEqual(extra.policy.MANAGER_CARE, ['X']);

  const nonArray = createEditorState({ ...POLICY, OC_NOT_DO: 'not-array' }, SNAPSHOT);
  const v3 = validateEditor(nonArray);
  assert.equal(v3.blocking, true);
  assert.ok(v3.errors.some((item) => item.code === 'policy.list_not_array'));
  assert.equal(nonArray.policy.OC_NOT_DO, 'not-array');

  // 结构异常时不抛错
  assert.doesNotThrow(() => addOcCpr(missing, 'Alpha'));
  assert.doesNotThrow(() => removeOcCpr(missing, 'Alpha'));
  assert.doesNotThrow(() => removeSlotRange(missing, 'Alpha', 'Muscle'));
  assert.doesNotThrow(() => addSlotRange(missing, 'Alpha', 'Muscle'));
  assert.doesNotThrow(() => setRangeValue(missing, 'Alpha', 'Muscle', 'g0', '70'));
  assert.doesNotThrow(() => toggleListMembership(nonArray, 'OC_NOT_DO', 'Alpha'));

  const notObject = createEditorState(null, SNAPSHOT);
  assert.deepEqual(notObject.policy, {});
  assert.equal(validateEditor(notObject).blocking, true);
});

test('computePolicyDiff / computeChangeSummary：覆盖增删改与无变化，计数一致', () => {
  const state = newState();
  const diff0 = computePolicyDiff(state.baselinePolicy, state.policy);
  assert.deepEqual(diff0.cpr.ocAdded, []);
  assert.deepEqual(diff0.cpr.ocRemoved, []);
  assert.deepEqual(diff0.cpr.slotsAdded, []);
  assert.deepEqual(diff0.cpr.slotsChanged, []);
  assert.deepEqual(diff0.cpr.slotsRemoved, []);
  assert.deepEqual(diff0.lists, {
    OC_NOT_DO: { added: [], removed: [] },
    RESTRICTION_OC_LIST: { added: [], removed: [] },
  });
  assert.equal(computeChangeSummary(state).dirtyCount, 0);

  // 修改岗位值：记录 before/after；改回后归零
  const changed = setRangeValue(state, 'Alpha', 'Muscle', 'g0', '70');
  const summary1 = computeChangeSummary(changed);
  assert.equal(summary1.dirtyCount, 1);
  assert.equal(summary1.breakdown.CPRRange, 1);
  assert.deepEqual(summary1.diff.cpr.slotsChanged, [
    {
      oc: 'Alpha',
      slot: 'Muscle',
      before: { greenRange: [65, 100], yellowRange: [0, 0] },
      after: { greenRange: [70, 100], yellowRange: [0, 0] },
    },
  ]);
  assert.equal(computeChangeSummary(setRangeValue(changed, 'Alpha', 'Muscle', 'g0', '65')).dirtyCount, 0);

  // 新增岗位区间 & 新增 OC 只计 OC 一次
  const slotAdded = addSlotRange(state, 'Alpha', 'Driver');
  assert.deepEqual(computePolicyDiff(state.baselinePolicy, slotAdded.policy).cpr.slotsAdded, [
    { oc: 'Alpha', slot: 'Driver', after: { greenRange: [65, 100], yellowRange: [0, 0] } },
  ]);
  const ocAdded = addOcCpr(state, 'Beta');
  const diffAdded = computePolicyDiff(state.baselinePolicy, ocAdded.policy);
  assert.deepEqual(diffAdded.cpr.ocAdded, ['Beta']);
  assert.deepEqual(diffAdded.cpr.slotsAdded, []);
  assert.equal(computeChangeSummary(ocAdded).dirtyCount, 1);

  // 移除基线 OC 只计移除 OC 一次
  const ocRemoved = removeOcCpr(state, 'Alpha');
  const diffRemoved = computePolicyDiff(state.baselinePolicy, ocRemoved.policy);
  assert.deepEqual(diffRemoved.cpr.ocRemoved, ['Alpha']);
  assert.deepEqual(diffRemoved.cpr.slotsRemoved, []);
  assert.equal(computeChangeSummary(ocRemoved).dirtyCount, 1);

  // 名单增删
  const withListBaseline = createEditorState(
    { OC_NOT_DO: ['Beta'], CPRRange: {}, RESTRICTION_OC_LIST: ['Gamma'] },
    SNAPSHOT,
  );
  let listEdited = toggleListMembership(withListBaseline, 'OC_NOT_DO', 'Alpha');
  listEdited = toggleListMembership(listEdited, 'OC_NOT_DO', 'Beta');
  listEdited = toggleListMembership(listEdited, 'RESTRICTION_OC_LIST', 'Gamma');
  listEdited = toggleListMembership(listEdited, 'RESTRICTION_OC_LIST', 'Alpha');
  const summaryList = computeChangeSummary(listEdited);
  assert.deepEqual(summaryList.diff.lists.OC_NOT_DO, { added: ['Alpha'], removed: ['Beta'] });
  assert.deepEqual(summaryList.diff.lists.RESTRICTION_OC_LIST, {
    added: ['Alpha'],
    removed: ['Gamma'],
  });
  assert.equal(summaryList.breakdown.OC_NOT_DO, 2);
  assert.equal(summaryList.breakdown.RESTRICTION_OC_LIST, 2);
  assert.equal(summaryList.dirtyCount, 4);
});

test('导出状态：markExported → 已导出；再编辑 → 未导出改动数；改回 → 再次已导出', () => {
  const state = newState();
  const edited = addOcCpr(state, 'Beta');
  assert.deepEqual(
    { status: getExportStatus(edited).status, unexported: getExportStatus(edited).unexportedCount },
    { status: 'dirty', unexported: 1 },
  );

  const exported = markExported(edited);
  const statusExported = getExportStatus(exported);
  assert.equal(statusExported.status, 'exported');
  assert.equal(statusExported.dirtyCount, 1);
  assert.equal(statusExported.unexportedCount, 0);
  assert.equal(statusExported.signature, computeContentSignature(edited));

  const editedAgain = setRangeValue(exported, 'Alpha', 'Muscle', 'g0', '70');
  const statusAgain = getExportStatus(editedAgain);
  assert.equal(statusAgain.status, 'dirty');
  assert.equal(statusAgain.dirtyCount, 2);
  assert.equal(statusAgain.unexportedCount, 2);

  // 改回与上次导出相同内容 → 再次视为已导出（签名对键顺序不敏感）
  const reverted = setRangeValue(editedAgain, 'Alpha', 'Muscle', 'g0', '65');
  assert.equal(getExportStatus(reverted).status, 'exported');
  assert.equal(getExportStatus(reverted).unexportedCount, 0);
});

test('快照应用/还原：刷新标记计入改动；失效引用阻断；还原后恢复基线快照', () => {
  const baseline = createEditorState(
    {
      OC_NOT_DO: [],
      CPRRange: {
        Beta: { Hacker: { greenRange: [65, 100], yellowRange: [0, 0] } },
      },
      RESTRICTION_OC_LIST: [],
    },
    SNAPSHOT,
  );
  const nextSnapshot = makeSnapshot([
    { name: 'Alpha', labels: ['Muscle', 'Driver'] },
    { name: 'Beta', labels: ['Hacker #1', 'Bomber'] },
    { name: 'Gamma', labels: ['Thief'] },
  ]);

  const applied = applySnapshot(baseline, nextSnapshot);
  assert.equal(applied.snapshotRefreshed, true);
  assert.deepEqual(applied.snapshot, nextSnapshot);
  assert.equal(computeChangeSummary(applied).breakdown.snapshot, 1);
  assert.equal(computeChangeSummary(applied).dirtyCount, 1);

  // 候选快照使策略引用的岗位失效 → 阻断；引用检查同步报告
  const validation = validateEditor(applied);
  assert.equal(validation.blocking, true);
  assert.ok(validation.errors.some((item) => item.code === 'policy.cpr_unknown_slot'));
  assert.deepEqual(checkPolicyReferences(applied.policy, applied.snapshot).cprUnknownSlots, [
    { oc: 'Beta', label: 'Hacker' },
  ]);

  // 还原快照后恢复基线快照并解除阻断
  const restored = resetSnapshot(applied);
  assert.equal(restored.snapshotRefreshed, false);
  assert.deepEqual(restored.snapshot, SNAPSHOT);
  assert.equal(validateEditor(restored).blocking, false);
  assert.equal(computeChangeSummary(restored).dirtyCount, 0);

  // 非法快照不可应用
  assert.throws(() => applySnapshot(baseline, { organizedcrimes: [] }), /organizedcrimes 为空/);
});

test('resetAll：恢复 main 基线策略与快照，清空刷新标记与已导出状态', () => {
  let state = addOcCpr(newState(), 'Beta');
  state = setRangeValue(state, 'Alpha', 'Muscle', 'g0', '70');
  state = toggleListMembership(state, 'OC_NOT_DO', 'Gamma');
  state = applySnapshot(
    state,
    makeSnapshot([
      { name: 'Alpha', labels: ['Muscle', 'Driver'] },
      { name: 'Beta', labels: ['Hacker', 'Bomber'] },
      { name: 'Gamma', labels: ['Thief'] },
      { name: 'Delta', labels: ['Spy'] },
    ]),
  );
  state = markExported(state);

  const reset = resetAll(state);
  assert.deepEqual(reset.policy, POLICY);
  assert.deepEqual(reset.baselinePolicy, POLICY);
  assert.deepEqual(reset.snapshot, SNAPSHOT);
  assert.equal(reset.snapshotRefreshed, false);
  assert.equal(reset.exportedSignature, null);
  assert.equal(computeChangeSummary(reset).dirtyCount, 0);
  assert.equal(getExportStatus(reset).status, 'clean');

  // 重置后的编辑不影响原 state
  const edited = addOcCpr(reset, 'Beta');
  assert.equal(Object.prototype.hasOwnProperty.call(state.policy.CPRRange, 'Delta'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(edited.policy.CPRRange, 'Beta'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(reset.policy.CPRRange, 'Beta'), false);
});

test('权重展示文案：缺失统一「权重 —」，有值四舍五入取整；下拉为「岗位名 · 权重 …」', () => {
  assert.equal(formatWeightLabel(12.6), '权重 13');
  assert.equal(formatWeightLabel(12.4), '权重 12');
  assert.equal(formatWeightLabel(0), '权重 0');
  assert.equal(formatWeightLabel(-0.2), '权重 0');
  assert.equal(formatWeightLabel(null), '权重 —');
  assert.equal(formatWeightLabel(undefined), '权重 —');
  assert.equal(formatWeightLabel(NaN), '权重 —');

  assert.equal(formatSlotOption('Hacker', 12.6), 'Hacker · 权重 13');
  assert.equal(formatSlotOption('Hacker', 0), 'Hacker · 权重 0');
  assert.equal(formatSlotOption('Hacker', null), 'Hacker · 权重 —');
  assert.equal(formatSlotOption('Hacker', undefined), 'Hacker · 权重 —');
});

test('编辑器界面：权重仅显示取整值或「权重 —」，全站不出现原始权重悬停文案', () => {
  const app = fs.readFileSync(path.join(ROOT, 'policy-editor/app.mjs'), 'utf8');
  assert.equal(app.includes('原始权重'), false);
  assert.equal(app.includes('无权重数据'), false);
  assert.equal(app.includes('悬停可见原始值'), false);
  // 已设置岗位行与导出弹窗共用的权重徽标不带悬停 title
  const badgeStart = app.indexOf('function weightBadge');
  const badgeEnd = app.indexOf('function slotTagHtml');
  assert.ok(badgeStart >= 0 && badgeEnd > badgeStart);
  assert.equal(/title=/.test(app.slice(badgeStart, badgeEnd)), false);
});

test('真实仓库数据：policy.json 与官方快照通过共享校验且无失效引用', () => {
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data/torn-organizedcrimes.json'), 'utf8'),
  );
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/policy.json'), 'utf8'));
  const state = createEditorState(policy, snapshot);
  const validation = validateEditor(state);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.blocking, false);
  assert.deepEqual(checkPolicyReferences(policy, snapshot), {
    cprUnknownOcs: [],
    cprUnknownSlots: [],
    listUnknown: { OC_NOT_DO: [], RESTRICTION_OC_LIST: [] },
  });
  assert.equal(computeChangeSummary(state).dirtyCount, 0);
});
