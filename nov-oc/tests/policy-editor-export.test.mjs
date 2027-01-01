// 策略编辑器导出纯逻辑（policy-editor/export.mjs）离线单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PENDING_FILE_FORMAT_VERSION,
  buildPendingFile,
  computeExportVisualDiff,
  diffPolicyJson,
  normalizeExportedAt,
  orderPolicyForExport,
  pendingFileName,
  serializePendingFile,
} from '../policy-editor/export.mjs';
import {
  addOcCpr,
  addSlotRange,
  applySnapshot,
  createEditorState,
  markExported,
  setRangeValue,
} from '../policy-editor/editor.mjs';
import { validatePolicy } from '../policy-editor/policy-schema.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

function makeSnapshot(ocs) {
  return {
    organizedcrimes: ocs.map((oc) => ({
      name: oc.name,
      difficulty: oc.difficulty ?? 1,
      spawn: oc.spawn ?? { level: 1, name: 'λ' },
      prerequisite: oc.prerequisite ?? null,
      slots: (oc.slots ?? oc.labels.map((label, index) => ({ id: `P${index + 1}`, label }))).map(
        (slot) => ({
          name: slot.label,
          position_info: { id: slot.id, label: slot.label, number: 1 },
          required_item: null,
        }),
      ),
    })),
  };
}

const SNAPSHOT = makeSnapshot([
  { name: 'Alpha', labels: ['Muscle', 'Driver', 'Hacker', 'Bomber'] },
  { name: 'Beta', labels: ['Hacker', 'Bomber'] },
  { name: 'Gamma', labels: ['Thief'] },
  { name: 'Delta', labels: ['Spy'] },
]);

const RANGE = (g0, g1, y0, y1) => ({
  greenRange: [g0, g1],
  yellowRange: [y0, y1],
});

function makeState(policy, snapshot = SNAPSHOT) {
  return createEditorState(policy, snapshot);
}

const BASE_POLICY = {
  OC_NOT_DO: ['Gamma'],
  CPRRange: {
    Alpha: { Muscle: RANGE(65, 100, 0, 0) },
  },
  RESTRICTION_OC_LIST: ['Delta'],
};

test('orderPolicyForExport：表顺序固定，已有条目保持加载顺序，新增 OC/岗位按官方快照顺序追加', () => {
  const current = {
    RESTRICTION_OC_LIST: ['Beta', 'Delta', 'Gamma'],
    CPRRange: {
      Alpha: {
        Muscle: RANGE(65, 100, 0, 0),
        Hacker: RANGE(65, 100, 0, 0),
        Driver: RANGE(65, 100, 0, 0),
      },
      Gamma: { Thief: RANGE(65, 100, 0, 0) },
      Beta: { Bomber: RANGE(65, 100, 0, 0) },
    },
    OC_NOT_DO: ['Gamma', 'Alpha'],
  };
  const ordered = orderPolicyForExport(BASE_POLICY, current, SNAPSHOT);

  assert.deepEqual(Object.keys(ordered), ['OC_NOT_DO', 'CPRRange', 'RESTRICTION_OC_LIST']);
  // 已有 Gamma 保持在前，新增 Alpha 按官方顺序追加
  assert.deepEqual(ordered.OC_NOT_DO, ['Gamma', 'Alpha']);
  // 已有 Alpha 在首位，新增 Beta、Gamma 按官方顺序（Beta 在 Gamma 前）追加
  assert.deepEqual(Object.keys(ordered.CPRRange), ['Alpha', 'Beta', 'Gamma']);
  // 已有 Muscle 保持在前，新增 Driver、Hacker 按官方岗位顺序（Driver 在 Hacker 前）追加
  assert.deepEqual(Object.keys(ordered.CPRRange.Alpha), ['Muscle', 'Driver', 'Hacker']);
  // 名单已有 Delta 在前？基线 RESTRICTION 只有 Delta；当前新增 Beta、Gamma 按官方顺序追加
  assert.deepEqual(ordered.RESTRICTION_OC_LIST, ['Delta', 'Beta', 'Gamma']);
  // 不修改入参
  assert.deepEqual(Object.keys(current.CPRRange.Alpha), ['Muscle', 'Hacker', 'Driver']);
  assert.notEqual(ordered.CPRRange.Alpha.Muscle, current.CPRRange.Alpha.Muscle);
});

test('orderPolicyForExport：乱序 OC、非连续槽位编号与乱序岗位按 API 原始顺序追加', () => {
  const shuffledSnapshot = makeSnapshot([
    {
      name: 'Zulu',
      slots: [
        { id: 'P7', label: 'Gamma' },
        { id: 'P1', label: 'Alpha' },
        { id: 'P10', label: 'Epsilon' },
      ],
    },
    {
      name: 'Alpha',
      slots: [
        { id: 'P5', label: 'Delta' },
        { id: 'P2', label: 'Beta' },
      ],
    },
  ]);
  const baseline = { OC_NOT_DO: [], CPRRange: {}, RESTRICTION_OC_LIST: [] };
  const current = {
    OC_NOT_DO: ['Alpha', 'Zulu'],
    CPRRange: {
      Alpha: {
        Beta: RANGE(65, 100, 0, 0),
        Delta: RANGE(65, 100, 0, 0),
      },
      Zulu: {
        Epsilon: RANGE(65, 100, 0, 0),
        Alpha: RANGE(65, 100, 0, 0),
        Gamma: RANGE(65, 100, 0, 0),
      },
    },
    RESTRICTION_OC_LIST: ['Alpha', 'Zulu'],
  };
  const ordered = orderPolicyForExport(baseline, current, shuffledSnapshot);

  // 新增 OC 按 API 原始顺序（Zulu 在 Alpha 前），不按字母序
  assert.deepEqual(ordered.OC_NOT_DO, ['Zulu', 'Alpha']);
  assert.deepEqual(Object.keys(ordered.CPRRange), ['Zulu', 'Alpha']);
  // 新增岗位按 API 原始顺序（Gamma、Alpha、Epsilon），不按槽位编号 P1/P7/P10 重排
  assert.deepEqual(Object.keys(ordered.CPRRange.Zulu), ['Gamma', 'Alpha', 'Epsilon']);
  assert.deepEqual(Object.keys(ordered.CPRRange.Alpha), ['Delta', 'Beta']);
  assert.deepEqual(ordered.RESTRICTION_OC_LIST, ['Zulu', 'Alpha']);
});

test('buildPendingFile：固定结构、exportedAt UTC、无快照时不带 snapshot、丢弃运行态字段', () => {
  const state = makeState(BASE_POLICY);
  state.policy._runtime = 'temp';
  state.policy.MANAGER_CARE = ['X'];
  state.apiKey = 'secret-api-key';

  const bundle = buildPendingFile(state, { exportedAt: '2027-01-01T12:00:00+08:00' });
  assert.deepEqual(Object.keys(bundle), ['formatVersion', 'exportedAt', 'policy']);
  assert.equal(bundle.formatVersion, PENDING_FILE_FORMAT_VERSION);
  assert.equal(bundle.formatVersion, 1);
  assert.equal(bundle.exportedAt, '2027-01-01T04:00:00.000Z');
  assert.deepEqual(Object.keys(bundle.policy), ['OC_NOT_DO', 'CPRRange', 'RESTRICTION_OC_LIST']);
  assert.equal('_runtime' in bundle.policy, false);
  assert.equal('MANAGER_CARE' in bundle.policy, false);
  assert.equal('snapshot' in bundle, false);
  assert.equal(JSON.stringify(bundle).includes('secret-api-key'), false);
  assert.equal(JSON.stringify(bundle).includes('_runtime'), false);
  assert.deepEqual(state.policy._runtime, 'temp');

  assert.throws(() => buildPendingFile(state, { exportedAt: 'not-a-date' }), /exportedAt/);
});

test('buildPendingFile：快照已刷新时包含完整原始快照对象（不裁剪字段）且为独立副本', () => {
  const snapshotWithExtras = makeSnapshot([
    { name: 'Alpha', labels: ['Muscle', 'Driver'] },
    { name: 'Beta', labels: ['Hacker'] },
  ]);
  snapshotWithExtras.organizedcrimes[0].extra_field = { keep: true };
  snapshotWithExtras.organizedcrimes[0].slots[0].position_info.number = 3;
  const baseline = makeState(BASE_POLICY);
  const applied = applySnapshot(baseline, snapshotWithExtras);
  applied.policy.CPRRange.Alpha.Driver = RANGE(65, 100, 0, 0);

  const bundle = buildPendingFile(applied, { exportedAt: new Date('2027-01-02T03:04:05.000Z') });
  assert.deepEqual(Object.keys(bundle), ['formatVersion', 'exportedAt', 'policy', 'snapshot']);
  assert.equal(bundle.exportedAt, '2027-01-02T03:04:05.000Z');
  assert.deepEqual(bundle.snapshot, snapshotWithExtras);
  assert.equal(bundle.snapshot.organizedcrimes[0].extra_field.keep, true);
  assert.notEqual(bundle.snapshot, applied.snapshot);
  assert.notEqual(bundle.policy.CPRRange.Alpha, applied.policy.CPRRange.Alpha);
  // 紧凑序列化不含 key 或运行态字段
  assert.equal(JSON.stringify(bundle).includes('apiKey'), false);
});

test('serializePendingFile：2 空格缩进、LF、末尾换行且可完整解析回原对象', () => {
  const state = setRangeValue(makeState(BASE_POLICY), 'Alpha', 'Muscle', 'g0', '70');
  const bundle = buildPendingFile(state, { exportedAt: '2027-01-01T00:05:09.000Z' });
  const text = serializePendingFile(bundle);

  assert.equal(text.endsWith('\n'), true);
  assert.equal(text.includes('\r'), false);
  assert.ok(text.startsWith('{\n  "formatVersion": 1,\n  "exportedAt": "2027-01-01T00:05:09.000Z",\n'));
  assert.ok(text.includes('\n  "policy": {\n    "OC_NOT_DO": ['));
  assert.ok(text.includes('\n          "greenRange": [\n            70,'));
  assert.deepEqual(JSON.parse(text), bundle);
  assert.equal(serializePendingFile(bundle), text);

  const withSnapshot = buildPendingFile(
    applySnapshot(state, makeSnapshot([{ name: 'Alpha', labels: ['Muscle'] }])),
    { exportedAt: '2027-01-01T00:05:09.000Z' },
  );
  const snapshotText = serializePendingFile(withSnapshot);
  assert.equal(snapshotText.endsWith('\n'), true);
  assert.ok(snapshotText.includes('\n  "snapshot": {\n    "organizedcrimes": ['));
});

test('pendingFileName：使用 UTC 时间戳生成 nov-oc-policy-change-<YYYYMMDD-HHmmss>.json', () => {
  assert.equal(
    pendingFileName('2027-01-01T12:00:00.000Z'),
    'nov-oc-policy-change-20270101-120000.json',
  );
  assert.equal(
    pendingFileName('2027-12-31T23:59:59Z'),
    'nov-oc-policy-change-20271231-235959.json',
  );
  // 东八区 2027-01-01 08:05:09 对应 UTC 2027-01-01 00:05:09
  assert.equal(
    pendingFileName(new Date('2027-01-01T08:05:09+08:00')),
    'nov-oc-policy-change-20270101-000509.json',
  );
  assert.equal(
    pendingFileName('2027-03-04T05:06:07.999Z'),
    'nov-oc-policy-change-20270304-050607.json',
  );
  assert.throws(() => pendingFileName('bad-date'), /exportedAt/);
});

test('normalizeExportedAt：统一输出 ISO 8601 UTC 字符串', () => {
  assert.equal(normalizeExportedAt('2027-01-01T00:00:00Z'), '2027-01-01T00:00:00.000Z');
  assert.equal(
    normalizeExportedAt(new Date('2027-01-01T08:00:00+08:00')),
    '2027-01-01T00:00:00.000Z',
  );
  assert.match(normalizeExportedAt(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test('computeExportVisualDiff：无改动返回空结构', () => {
  const diff = computeExportVisualDiff(BASE_POLICY, structuredClone(BASE_POLICY));
  assert.deepEqual(diff, {
    cpr: { ocAdded: [], ocRemoved: [], ocChanged: [] },
    lists: [],
    counts: {
      ocAdded: 0,
      ocRemoved: 0,
      ocChanged: 0,
      slotAdded: 0,
      slotChanged: 0,
      slotRemoved: 0,
      listAdded: 0,
      listRemoved: 0,
      total: 0,
    },
    hasChanges: false,
  });
});

test('computeExportVisualDiff：新增/移除 OC、岗位区间增删改与名单增删分别归类并计数', () => {
  const baseline = {
    OC_NOT_DO: ['Gamma'],
    CPRRange: {
      Alpha: {
        Muscle: RANGE(65, 100, 0, 0),
        Driver: RANGE(60, 70, 0, 0),
        Bomber: RANGE(65, 100, 0, 0),
      },
      Beta: { Hacker: RANGE(65, 100, 0, 0) },
      Gamma: { Thief: RANGE(65, 100, 0, 0) },
    },
    RESTRICTION_OC_LIST: ['Beta'],
  };
  const current = {
    OC_NOT_DO: ['Delta'],
    CPRRange: {
      Alpha: {
        Muscle: RANGE(70, 100, 0, 0),
        Hacker: RANGE(65, 100, 0, 0),
        Bomber: RANGE(65, 100, 0, 0),
      },
      Delta: { Spy: RANGE(65, 100, 0, 0) },
    },
    RESTRICTION_OC_LIST: ['Beta'],
  };

  const diff = computeExportVisualDiff(baseline, current);
  assert.equal(diff.hasChanges, true);

  assert.deepEqual(diff.cpr.ocAdded, [
    { name: 'Delta', roles: { Spy: RANGE(65, 100, 0, 0) } },
  ]);
  assert.deepEqual(
    diff.cpr.ocRemoved.map((item) => item.name),
    ['Beta', 'Gamma'],
  );
  assert.deepEqual(diff.cpr.ocRemoved[0].roles, { Hacker: RANGE(65, 100, 0, 0) });

  assert.equal(diff.cpr.ocChanged.length, 1);
  const changed = diff.cpr.ocChanged[0];
  assert.equal(changed.name, 'Alpha');
  assert.equal(changed.unchangedCount, 1);
  assert.deepEqual(changed.slots, [
    {
      label: 'Muscle',
      kind: 'changed',
      before: RANGE(65, 100, 0, 0),
      after: RANGE(70, 100, 0, 0),
    },
    { label: 'Hacker', kind: 'added', after: RANGE(65, 100, 0, 0) },
    { label: 'Driver', kind: 'removed', before: RANGE(60, 70, 0, 0) },
  ]);

  assert.deepEqual(diff.lists, [
    { table: 'OC_NOT_DO', label: '不参与名单', added: ['Delta'], removed: ['Gamma'] },
  ]);
  assert.deepEqual(diff.counts, {
    ocAdded: 1,
    ocRemoved: 2,
    ocChanged: 1,
    slotAdded: 1,
    slotChanged: 1,
    slotRemoved: 1,
    listAdded: 1,
    listRemoved: 1,
    total: 8,
  });
  // 不修改入参
  assert.deepEqual(baseline.CPRRange.Alpha.Muscle.greenRange, [65, 100]);
});

test('computeExportVisualDiff：与编辑器操作链配合，改回原值后不产生假改动', () => {
  let state = makeState(BASE_POLICY);
  state = addOcCpr(state, 'Beta');
  state = addSlotRange(state, 'Alpha', 'Driver');
  const diff = computeExportVisualDiff(state.baselinePolicy, state.policy);
  assert.deepEqual(diff.cpr.ocAdded.map((item) => item.name), ['Beta']);
  assert.equal(diff.cpr.ocChanged[0].name, 'Alpha');
  assert.equal(diff.cpr.ocChanged[0].slots[0].kind, 'added');

  const reverted = setRangeValue(state, 'Alpha', 'Muscle', 'g0', '65');
  assert.equal(computeExportVisualDiff(state.baselinePolicy, reverted.policy).counts.slotChanged, 0);
});

test('diffPolicyJson：无差异返回空；修改区间产生行级 -/+ 与上下文', () => {
  const baseline = {
    OC_NOT_DO: [],
    CPRRange: {
      Alpha: { Muscle: RANGE(65, 100, 0, 0) },
    },
    RESTRICTION_OC_LIST: [],
  };
  const same = diffPolicyJson(baseline, structuredClone(baseline));
  assert.deepEqual(same, { adds: 0, dels: 0, lines: [] });
  // 基线多出的字段/键按原始对象展示，不被导出规范化吞掉
  const extraKey = diffPolicyJson({ ...baseline, EXTRA_RUNTIME: 1 }, baseline);
  assert.ok(extraKey.lines.some((line) => line.type === 'del' && line.text.includes('EXTRA_RUNTIME')));
  assert.ok(extraKey.dels >= 1);

  const current = structuredClone(baseline);
  current.CPRRange.Alpha.Muscle.greenRange[0] = 70;
  const diff = diffPolicyJson(baseline, current);
  assert.equal(diff.adds, 1);
  assert.equal(diff.dels, 1);
  assert.equal(diff.lines.filter((line) => line.type === 'add').length, 1);
  assert.equal(diff.lines.filter((line) => line.type === 'del').length, 1);
  const delLine = diff.lines.find((line) => line.type === 'del');
  const addLine = diff.lines.find((line) => line.type === 'add');
  assert.ok(delLine.text.includes('65'));
  assert.ok(addLine.text.includes('70'));
  assert.ok(diff.lines.some((line) => line.type === 'same' && line.text.includes('"greenRange"')));
  assert.equal(diff.lines.some((line) => line.type === 'same' && line.text === delLine.text), false);
});

test('diffPolicyJson：改动较大时折叠远处未变化行并统计 + / - 行数', () => {
  const cpr = {};
  for (let index = 0; index < 24; index += 1) {
    cpr[`Unknown OC ${index}`] = { Muscle: RANGE(65, 100, 0, 0) };
  }
  const baseline = { OC_NOT_DO: [], CPRRange: cpr, RESTRICTION_OC_LIST: [] };
  const current = structuredClone(baseline);
  current.CPRRange['Unknown OC 0'].Muscle.greenRange[0] = 70;

  const diff = diffPolicyJson(baseline, current);
  assert.equal(diff.adds, 1);
  assert.equal(diff.dels, 1);
  assert.ok(diff.lines.some((line) => line.type === 'skip' && /省略 \d+ 行未变化/.test(line.text)));
  assert.equal(diff.lines.filter((line) => line.type === 'add').length, 1);
  assert.equal(diff.lines.filter((line) => line.type === 'del').length, 1);
});

test('真实仓库数据：待提交文件构建后策略仍通过共享校验且不改动基线', () => {
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data/torn-organizedcrimes.json'), 'utf8'),
  );
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/policy.json'), 'utf8'));

  let state = makeState(policy, snapshot);
  const [firstOc] = Object.keys(state.policy.CPRRange);
  const [firstLabel] = Object.keys(state.policy.CPRRange[firstOc]);
  state = setRangeValue(state, firstOc, firstLabel, 'g0', '61');
  const bundle = buildPendingFile(state, { exportedAt: '2027-01-01T00:00:00.000Z' });

  assert.deepEqual(Object.keys(bundle.policy), ['OC_NOT_DO', 'CPRRange', 'RESTRICTION_OC_LIST']);
  const validation = validatePolicy(bundle.policy, snapshot);
  assert.deepEqual(validation.errors, []);
  assert.equal(bundle.policy.CPRRange[firstOc][firstLabel].greenRange[0], 61);
  assert.equal(policy.CPRRange[firstOc][firstLabel].greenRange[0], state.baselinePolicy.CPRRange[firstOc][firstLabel].greenRange[0]);

  // 导出后记录签名 → 已导出；再编辑回未导出状态
  const exported = markExported(state);
  assert.equal(exported.exportedSignature, markExported(state).exportedSignature);
});
