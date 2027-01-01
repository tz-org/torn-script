// nov-oc 数据生成器离线测试（node --test，零依赖、不联网）。
//
// 夹具：
//   - 官方快照：仓库文件 data/torn-organizedcrimes.json
//   - 权重响应：tests/fixtures/tp-role-weights.json（2026-12-30 拉取的 GetRoleWeights 快照）
//   - 人工策略：仓库文件 data/policy.json
// CLI 测试通过两条离线通道运行，均不触发真实网络：
//   - 进程内：导入 runCli 并注入 loadWeights（无网络依赖）
//   - 子进程：通过测试专用环境变量 NOV_OC_ROOT / NOV_OC_WEIGHTS_FILE 注入临时项目与本地权重夹具
// 生产运行不设置任何环境变量，默认始终真实请求权重源。

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildData,
  fetchWeights,
  runCli,
  TABLE_ORDER,
  WEIGHTS_URL,
} from '../tools/build-data.mjs';
import { normalizeName } from '../policy-editor/policy-schema.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');
const SCRIPT_PATH = path.join(ROOT, 'tools', 'build-data.mjs');
const SNAPSHOT_PATH = path.join(ROOT, 'data', 'torn-organizedcrimes.json');
const POLICY_PATH = path.join(ROOT, 'data', 'policy.json');
const WEIGHTS_FIXTURE_PATH = path.join(TEST_DIR, 'fixtures', 'tp-role-weights.json');
const COMMITTED_DATA_PATH = path.join(ROOT, 'data.json');

const clone = (value) => JSON.parse(JSON.stringify(value));

const SNAPSHOT = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
const WEIGHTS = JSON.parse(fs.readFileSync(WEIGHTS_FIXTURE_PATH, 'utf8'));
const POLICY = JSON.parse(fs.readFileSync(POLICY_PATH, 'utf8'));
const COMMITTED = JSON.parse(fs.readFileSync(COMMITTED_DATA_PATH, 'utf8'));

// 用真实夹具跑纯函数；默认带上当前已提交的 data.json 作为“上次制品”。
function buildReal({
  snapshot = clone(SNAPSHOT),
  weights = clone(WEIGHTS),
  policy = clone(POLICY),
  previousData = clone(COMMITTED),
  allowRemovals = false,
} = {}) {
  return buildData({ snapshot, weights, policy, previousData, allowRemovals });
}

// ---------------------------------------------------------------------------
// 合成小数据工具
// ---------------------------------------------------------------------------

// ocs: [{ name, labels }] 或 [{ name, slots: [{ id, label }] }]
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

function makePolicy(overrides = {}) {
  return {
    OC_NOT_DO: [],
    CPRRange: {},
    RESTRICTION_OC_LIST: [],
    ...overrides,
  };
}

const SMALL_SNAPSHOT = makeSnapshot([{ name: 'Test Crime', labels: ['Alpha', 'Beta'] }]);
const SMALL_WEIGHTS = { TestCrime: { Beta: 60, Alpha: 40 } };

function buildSmall({
  snapshot = SMALL_SNAPSHOT,
  weights = SMALL_WEIGHTS,
  policy = makePolicy(),
  previousData = null,
  allowRemovals = false,
} = {}) {
  return buildData({ snapshot, weights, policy, previousData, allowRemovals });
}

// ---------------------------------------------------------------------------
// 夹具基线
// ---------------------------------------------------------------------------

test('夹具基线：官方快照 36 OC / 161 岗位，权重快照 35 OC / 156 岗位', () => {
  const ocCount = SNAPSHOT.organizedcrimes.length;
  const slotCount = SNAPSHOT.organizedcrimes.reduce((n, oc) => n + oc.slots.length, 0);
  assert.equal(ocCount, 36);
  assert.equal(slotCount, 161);
  assert.equal(Object.keys(WEIGHTS).length, 35);
  const weightSlotCount = Object.values(WEIGHTS).reduce((n, roles) => n + Object.keys(roles).length, 0);
  assert.equal(weightSlotCount, 156);
  assert.ok(SNAPSHOT.organizedcrimes.some((oc) => oc.name === 'Caught in the Crossfire'));
  assert.ok(!Object.keys(WEIGHTS).some((key) => normalizeName(key) === 'caughtinthecrossfire'));
});

// ---------------------------------------------------------------------------
// 归一化配对
// ---------------------------------------------------------------------------

test('归一化：转小写并去除非字母数字', () => {
  assert.equal(normalizeName('Looter #1'), 'looter1');
  assert.equal(normalizeName('Mob Mentality'), 'mobmentality');
  assert.equal(normalizeName('MobMentality'), 'mobmentality');
  assert.equal(normalizeName('Guardian Ángels'), 'guardianngels');
  assert.equal(normalizeName('GuardianÁngels'), 'guardianngels');
  assert.equal(normalizeName('Cash Me if You Can'), normalizeName('CashMeIfYouCan'));
  assert.equal(normalizeName('Cleared for Takeoff'), normalizeName('ClearedforTakeoff'));
});

test('归一化配对：Looter #1 与 Looter1 按名称配对，不依赖权重键顺序', () => {
  const { artifact } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;
  assert.deepEqual(Object.keys(influence['Mob Mentality']), ['Looter #1', 'Looter #2', 'Looter #3', 'Looter #4']);
  assert.equal(influence['Mob Mentality']['Looter #1'], WEIGHTS.MobMentality.Looter1);
  assert.equal(influence['Mob Mentality']['Looter #2'], WEIGHTS.MobMentality.Looter2);
  assert.equal(influence['Mob Mentality']['Looter #3'], WEIGHTS.MobMentality.Looter3);
  assert.equal(influence['Mob Mentality']['Looter #4'], WEIGHTS.MobMentality.Looter4);
  // 无 # 的岗位同样按归一化名配对
  assert.equal(influence['Pet Project'].Kidnapper, WEIGHTS.PetProject.Kidnapper);
  assert.equal(influence['Pet Project'].Muscle, WEIGHTS.PetProject.Muscle);
  assert.equal(influence['Pet Project'].Picklock, WEIGHTS.PetProject.Picklock);
});

test('归一化配对：Ship Happens 与 Gaslight the Way 官方顺序与权重源不同也不串位', () => {
  const { artifact } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;

  // Ship Happens：官方岗位顺序 Engineer, Assassin, Hustler, Spy, Interrogator；
  // 权重源的键顺序不同，且 Assassin / Interrogator 数值必须按名称配对。
  const ship = influence['Ship Happens'];
  assert.deepEqual(Object.keys(ship), ['Engineer', 'Assassin', 'Hustler', 'Spy', 'Interrogator']);
  assert.equal(ship.Assassin, WEIGHTS.ShipHappens.Assassin);
  assert.equal(ship.Interrogator, WEIGHTS.ShipHappens.Interrogator);
  assert.equal(ship.Assassin, 10.2796829588137);
  assert.equal(ship.Interrogator, 31.268710977282005);
  assert.equal(ship.Engineer, WEIGHTS.ShipHappens.Engineer);
  assert.equal(ship.Hustler, WEIGHTS.ShipHappens.Hustler);
  assert.equal(ship.Spy, WEIGHTS.ShipHappens.Spy);

  // Gaslight the Way：官方交替排列 Imitator #1 / Looter #1 / Imitator #2 / ...；
  // 权重源先把 3 个 Imitator 排完再排 Looter，绝不能按位置配对。
  const gaslight = influence['Gaslight the Way'];
  assert.deepEqual(Object.keys(gaslight), [
    'Imitator #1',
    'Looter #1',
    'Imitator #2',
    'Looter #2',
    'Imitator #3',
    'Looter #3',
  ]);
  assert.equal(gaslight['Imitator #1'], WEIGHTS.GaslightTheWay.Imitator1);
  assert.equal(gaslight['Imitator #2'], WEIGHTS.GaslightTheWay.Imitator2);
  assert.equal(gaslight['Imitator #3'], WEIGHTS.GaslightTheWay.Imitator3);
  assert.equal(gaslight['Looter #1'], WEIGHTS.GaslightTheWay.Looter1);
  assert.equal(gaslight['Looter #2'], WEIGHTS.GaslightTheWay.Looter2);
  assert.equal(gaslight['Looter #3'], WEIGHTS.GaslightTheWay.Looter3);
  assert.equal(gaslight['Looter #2'], -0.0003562738035);
});

test('归一化配对：合成数据中官方岗位顺序与权重键顺序相反仍按名称配对，岗位按 position id 排序', () => {
  const snapshot = makeSnapshot([
    {
      name: 'Order Test',
      slots: [
        { id: 'P2', label: 'Muscle #2' },
        { id: 'P1', label: 'Looter #1' },
      ],
    },
  ]);
  const weights = { OrderTest: { Muscle2: 70, Looter1: 30 } };
  const { artifact } = buildSmall({ snapshot, weights });
  const influence = JSON.parse(artifact).INFLUENCE;
  assert.deepEqual(Object.keys(influence['Order Test']), ['Looter #1', 'Muscle #2']);
  assert.deepEqual(influence['Order Test'], { 'Looter #1': 30, 'Muscle #2': 70 });
});

// ---------------------------------------------------------------------------
// 当前基线
// ---------------------------------------------------------------------------

test('当前基线：生成 36 个 OC / 161 个岗位，顶层仅四张表且顺序固定，不含 updatedAt 与 MANAGER_CARE', () => {
  const { artifact, summary } = buildReal({ previousData: null });
  const data = JSON.parse(artifact);
  assert.deepEqual(Object.keys(data), TABLE_ORDER);
  assert.equal(Object.keys(data.INFLUENCE).length, 36);
  const slotCount = Object.values(data.INFLUENCE).reduce((n, roles) => n + Object.keys(roles).length, 0);
  assert.equal(slotCount, 161);
  assert.equal(summary.ocCount, 36);
  assert.equal(summary.slotCount, 161);
  assert.ok(!('updatedAt' in data));
  assert.ok(!artifact.includes('updatedAt'));
  assert.ok(!('MANAGER_CARE' in data));
  assert.ok(!artifact.includes('MANAGER_CARE'));
});

test('当前基线：OC 按名称字符串升序，岗位按官方 position_info.id 顺序', () => {
  const { artifact } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;
  const names = Object.keys(influence);
  assert.deepEqual(names, [...names].sort());

  const expectedSlots = new Map();
  for (const oc of SNAPSHOT.organizedcrimes) {
    const ordered = [...oc.slots].sort(
      (a, b) => Number(a.position_info.id.slice(1)) - Number(b.position_info.id.slice(1)),
    );
    expectedSlots.set(
      oc.name,
      ordered.map((slot) => slot.position_info.label),
    );
  }
  for (const name of names) {
    assert.deepEqual(Object.keys(influence[name]), expectedSlots.get(name), `岗位顺序：${name}`);
  }
});

test('当前基线：Caught in the Crossfire 5 个岗位全 0，并产生占位权重告警', () => {
  const { artifact, warnings, summary } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;
  assert.deepEqual(influence['Caught in the Crossfire'], {
    'Assassin #1': 0,
    'Assassin #2': 0,
    'Sniper #1': 0,
    'Sniper #2': 0,
    Enforcer: 0,
  });
  assert.deepEqual(summary.placeholderOCs, ['Caught in the Crossfire']);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('占位权重'));
  assert.ok(warnings[0].includes('Caught in the Crossfire'));
});

test('当前基线：Earn Your Stripes 使用真实权重，Cash Me if You Can 与 Assassin 键名正确', () => {
  const { artifact, warnings } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;

  // Earn Your Stripes：4 个岗位均为权重源真实数值
  const earn = influence['Earn Your Stripes'];
  assert.deepEqual(Object.keys(earn), ['Picklock', 'Muscle', 'Cat Burglar', 'Hunter']);
  assert.deepEqual(earn, {
    Picklock: WEIGHTS.EarnYourStripes.Picklock,
    Muscle: WEIGHTS.EarnYourStripes.Muscle,
    'Cat Burglar': WEIGHTS.EarnYourStripes.CatBurglar,
    Hunter: WEIGHTS.EarnYourStripes.Hunter,
  });
  const earnSum = Object.values(earn).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(earnSum - 100) <= 0.01);
  assert.ok(!warnings.some((w) => w.includes('Earn Your Stripes')));

  // 官方名大小写为准
  assert.ok('Cash Me if You Can' in influence);
  assert.ok(!('Cash me if You Can' in influence));
  assert.deepEqual(influence['Cash Me if You Can'], {
    'Thief #1': WEIGHTS.CashMeIfYouCan.Thief1,
    'Thief #2': WEIGHTS.CashMeIfYouCan.Thief2,
    Lookout: WEIGHTS.CashMeIfYouCan.Lookout,
  });

  // 官方岗位拼写为准（不是 Assassion）
  const cleared = influence['Cleared for Takeoff'];
  assert.deepEqual(Object.keys(cleared), [
    'Imitator',
    'Techie',
    'Pickpocket',
    'Lookout',
    'Assassin',
    'Interrogator',
  ]);
  assert.ok(!('Assassion' in cleared));
  assert.equal(cleared.Assassin, WEIGHTS.ClearedforTakeoff.Assassin);
});

test('当前基线：除占位 OC 外，每个 OC 的权重合计都在 100±0.01 内', () => {
  const { artifact, summary } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;
  for (const [name, roles] of Object.entries(influence)) {
    if (summary.placeholderOCs.includes(name)) continue;
    const sum = Object.values(roles).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 100) <= 0.01, `${name} 合计 ${sum}`);
  }
});

test('当前基线：策略三表原样进入制品', () => {
  const { artifact } = buildReal({ previousData: null });
  const data = JSON.parse(artifact);
  assert.deepEqual(data.OC_NOT_DO, POLICY.OC_NOT_DO);
  assert.deepEqual(data.CPRRange, POLICY.CPRRange);
  assert.deepEqual(data.RESTRICTION_OC_LIST, POLICY.RESTRICTION_OC_LIST);
  assert.deepEqual(Object.keys(POLICY).sort(), ['CPRRange', 'OC_NOT_DO', 'RESTRICTION_OC_LIST']);
});

// ---------------------------------------------------------------------------
// 数值保持
// ---------------------------------------------------------------------------

test('数值保持：原始浮点不四舍五入、不截断，-0.0003562738035 不被钳制', () => {
  const { artifact } = buildReal({ previousData: null });
  const influence = JSON.parse(artifact).INFLUENCE;
  assert.equal(influence['Gaslight the Way']['Looter #2'], -0.0003562738035);
  assert.ok(artifact.includes('"Looter #2": -0.0003562738035'));
  assert.equal(
    influence['Plucking the Lotus Petal']['Robber #1'],
    WEIGHTS.PluckingTheLotusPetal.Robber1,
  );
  assert.equal(influence['Plucking the Lotus Petal']['Robber #1'], 14.027682053942709);
  assert.ok(artifact.includes('14.027682053942709'));
  assert.equal(influence['Guardian Ángels'].Enforcer, 27.404376861170505);
  assert.ok(artifact.includes('27.404376861170505'));
});

test('数值保持：合成数据中的长浮点原样保留', () => {
  const snapshot = makeSnapshot([{ name: 'Raw Crime', labels: ['Alpha', 'Beta', 'Gamma'] }]);
  const weights = {
    RawCrime: {
      Alpha: 33.333333333333336,
      Beta: 33.333333333333336,
      Gamma: 33.33333333333333,
    },
  };
  const { artifact } = buildSmall({ snapshot, weights });
  const roles = JSON.parse(artifact).INFLUENCE['Raw Crime'];
  assert.equal(roles.Alpha, 33.333333333333336);
  assert.equal(roles.Beta, 33.333333333333336);
  assert.equal(roles.Gamma, 33.33333333333333);
  assert.ok(artifact.includes('33.333333333333336'));
  assert.ok(artifact.includes('"Gamma": 33.33333333333333'));
});

test('数值保持：区间边界 -0.01 与 100.01 被接受且不被钳制', () => {
  const weights = { TestCrime: { Alpha: 100.01, Beta: -0.01 } };
  const { artifact } = buildSmall({ weights });
  const roles = JSON.parse(artifact).INFLUENCE['Test Crime'];
  assert.equal(roles.Alpha, 100.01);
  assert.equal(roles.Beta, -0.01);
  assert.ok(artifact.includes('"Alpha": 100.01'));
  assert.ok(artifact.includes('"Beta": -0.01'));
});

test('合计容差：100±0.01 内通过，超出即失败', () => {
  // 100.01 与 99.99 边界通过
  assert.doesNotThrow(() => buildSmall({ weights: { TestCrime: { Alpha: 50, Beta: 50.01 } } }));
  assert.doesNotThrow(() => buildSmall({ weights: { TestCrime: { Alpha: 49.99, Beta: 50 } } }));
  // 超出 0.01 失败
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 50, Beta: 50.011 } } }),
    /合计偏离/,
  );
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 49.98, Beta: 50 } } }),
    /合计偏离/,
  );
});

// ---------------------------------------------------------------------------
// 快照校验（失败分支 2）
// ---------------------------------------------------------------------------

test('快照校验：顶层/缺 organizedcrimes/空列表/OC 无名称失败', () => {
  assert.throws(() => buildSmall({ snapshot: null }), /顶层不是对象/);
  assert.throws(() => buildSmall({ snapshot: [] }), /顶层不是对象/);
  assert.throws(() => buildSmall({ snapshot: {} }), /缺少 organizedcrimes/);
  assert.throws(() => buildSmall({ snapshot: { organizedcrimes: [] } }), /organizedcrimes 为空/);
  assert.throws(
    () => buildSmall({ snapshot: { organizedcrimes: [{ slots: [] }] } }),
    /缺少有效 name/,
  );
  assert.throws(
    () => buildSmall({
      snapshot: { organizedcrimes: [{ name: '  ', slots: [{ position_info: { id: 'P1', label: 'A' } }] }] },
    }),
    /缺少有效 name/,
  );
});

test('快照校验：岗位缺 position_info / label / 非法 id / 同 OC 内 label 重复失败', () => {
  const withSlot = (slot) => ({ organizedcrimes: [{ name: 'Bad Crime', slots: [slot] }] });
  assert.throws(() => buildSmall({ snapshot: withSlot({ name: 'Alpha' }) }), /缺少 position_info/);
  assert.throws(
    () => buildSmall({ snapshot: withSlot({ position_info: { id: 'P1' } }) }),
    /缺少 position_info.label/,
  );
  assert.throws(
    () => buildSmall({ snapshot: withSlot({ position_info: { id: 'P1', label: '   ' } }) }),
    /缺少 position_info.label/,
  );
  assert.throws(
    () => buildSmall({ snapshot: withSlot({ position_info: { id: 'X1', label: 'Alpha' } }) }),
    /position_info.id 非法/,
  );
  assert.throws(
    () => buildSmall({ snapshot: withSlot({ position_info: { label: 'Alpha' } }) }),
    /position_info.id 非法/,
  );

  // 完全相同的 label 重复
  const exactDup = makeSnapshot([
    { name: 'Dup Crime', slots: [{ id: 'P1', label: 'Alpha' }, { id: 'P2', label: 'Alpha' }] },
  ]);
  assert.throws(
    () => buildSmall({ snapshot: exactDup, weights: { DupCrime: { Alpha: 100 } } }),
    /label 重复/,
  );

  // 归一化后相同的 label 重复（Looter #1 与 Looter1）
  const normDup = makeSnapshot([
    { name: 'Dup Crime', slots: [{ id: 'P1', label: 'Looter #1' }, { id: 'P2', label: 'Looter1' }] },
  ]);
  assert.throws(
    () => buildSmall({ snapshot: normDup, weights: { DupCrime: { Looter1: 100 } } }),
    /label 重复/,
  );

  // 同一 OC 内 position id 重复
  const idDup = makeSnapshot([
    { name: 'Dup Crime', slots: [{ id: 'P1', label: 'Alpha' }, { id: 'P1', label: 'Beta' }] },
  ]);
  assert.throws(
    () => buildSmall({ snapshot: idDup, weights: { DupCrime: { Alpha: 50, Beta: 50 } } }),
    /position_info.id "P1" 在同一 OC 内重复/,
  );

  // OC 名称归一化后重复
  const ocDup = makeSnapshot([
    { name: 'Cash Me if You Can', labels: ['Alpha'] },
    { name: 'CashMeIfYouCan', labels: ['Beta'] },
  ]);
  assert.throws(
    () => buildSmall({ snapshot: ocDup, weights: { CashMeIfYouCan: { Alpha: 100 } } }),
    /OC 名称重复/,
  );
});

test('快照校验：关键字段类型异常（difficulty/spawn/prerequisite/岗位字段等）失败', () => {
  const cases = [
    ['difficulty 非有限数字', (oc) => { oc.difficulty = '2'; }, /difficulty 字段类型异常/],
    ['difficulty 缺失', (oc) => { delete oc.difficulty; }, /difficulty 字段类型异常/],
    ['spawn 非对象', (oc) => { oc.spawn = []; }, /spawn 字段类型异常/],
    ['spawn.name 非字符串', (oc) => { oc.spawn.name = 123; }, /spawn\.name 字段类型异常/],
    ['spawn.level 非有限数字', (oc) => { oc.spawn.level = '1'; }, /spawn\.level 字段类型异常/],
    ['prerequisite 非字符串或 null', (oc) => { oc.prerequisite = 7; }, /prerequisite 字段类型异常/],
    ['description 非字符串', (oc) => { oc.description = 123; }, /description 字段类型异常/],
    ['scope 非对象', (oc) => { oc.scope = []; }, /scope 字段类型异常/],
    ['scope.cost 非有限数字', (oc) => { oc.scope.cost = '1'; }, /scope\.cost 字段类型异常/],
    ['scope.return 非有限数字', (oc) => { oc.scope.return = null; }, /scope\.return 字段类型异常/],
    ['slot.name 非字符串', (oc) => { oc.slots[0].name = 42; }, /slots\[0\].*name 字段类型异常/],
    ['position_info.number 非有限数字', (oc) => { oc.slots[0].position_info.number = '1'; }, /position_info\.number 字段类型异常/],
    ['required_item 非对象', (oc) => { oc.slots[0].required_item = 'Lockpicks'; }, /required_item 字段类型异常/],
    ['required_item.id 非有限数字', (oc) => { oc.slots[0].required_item = { id: '1203', name: 'Lockpicks', is_used: false }; }, /required_item\.id 字段类型异常/],
    ['required_item.name 非字符串', (oc) => { oc.slots[0].required_item = { id: 1203, name: 7, is_used: false }; }, /required_item\.name 字段类型异常/],
    ['required_item.is_used 非布尔值', (oc) => { oc.slots[0].required_item = { id: 1203, name: 'Lockpicks', is_used: 'false' }; }, /required_item\.is_used 字段类型异常/],
  ];
  for (const [name, mutate, pattern] of cases) {
    const snapshot = makeSnapshot([{ name: 'Test Crime', labels: ['Alpha', 'Beta'] }]);
    mutate(snapshot.organizedcrimes[0]);
    assert.throws(() => buildSmall({ snapshot }), pattern, `${name} 应失败`);
  }
});

// ---------------------------------------------------------------------------
// 权重校验（失败分支 3、4）
// ---------------------------------------------------------------------------

test('权重校验：顶层非对象、空对象、OC 权重非对象或为空失败', () => {
  assert.throws(() => buildSmall({ weights: null }), /顶层不是对象/);
  assert.throws(() => buildSmall({ weights: [] }), /顶层不是对象/);
  assert.throws(() => buildSmall({ weights: 'weights' }), /顶层不是对象/);
  assert.throws(() => buildSmall({ weights: {} }), /为空对象/);
  assert.throws(() => buildSmall({ weights: { TestCrime: null } }), /不是对象/);
  assert.throws(() => buildSmall({ weights: { TestCrime: [] } }), /不是对象/);
  assert.throws(() => buildSmall({ weights: { TestCrime: {} } }), /为空对象/);
});

test('权重校验：非数字/NaN/Infinity/字符串失败', () => {
  const badValues = ['40', null, undefined, true, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, {}];
  for (const bad of badValues) {
    assert.throws(
      () => buildSmall({ weights: { TestCrime: { Alpha: bad, Beta: 60 } } }),
      /不是有限数字/,
      `应拒绝权重值 ${String(bad)}`,
    );
  }
});

test('权重校验：越界值（<-0.01 或 >100.01）失败', () => {
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 100.02, Beta: -0.02 } } }),
    /越界/,
  );
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 100.010001, Beta: -0.010001 } } }),
    /越界/,
  );
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 100.02, Beta: -0.01 } } }),
    /越界/,
  );
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: -0.01, Beta: 100.02 } } }),
    /越界/,
  );
});

test('权重校验：OC 键或岗位键归一化后重复失败', () => {
  // 岗位键：Alpha 与 Alpha # 归一化后同为 alpha
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 40, 'Alpha #': 30, Beta: 30 } } }),
    /岗位键重复/,
  );
  // OC 键：TestCrime 与 Test Crime 归一化后同为 testcrime
  assert.throws(
    () =>
      buildSmall({
        weights: {
          TestCrime: { Alpha: 40, Beta: 60 },
          'Test Crime': { Alpha: 50, Beta: 50 },
        },
      }),
    /OC 键重复/,
  );
});

test('权重源出现官方快照没有的 OC 失败（提示先更新快照）', () => {
  assert.throws(
    () =>
      buildSmall({
        weights: {
          TestCrime: { Alpha: 40, Beta: 60 },
          OtherCrime: { Alpha: 100 },
        },
      }),
    /官方快照没有的 OC：OtherCrime.*更新官方快照/,
  );
});

test('岗位集合不一致失败：权重源缺少岗位或多出岗位', () => {
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 100 } } }),
    /岗位集合不一致.*缺少岗位 Beta/,
  );
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha: 50, Beta: 25, Gamma: 25 } } }),
    /岗位集合不一致.*多出岗位 Gamma/,
  );
  // 权重源把岗位键换成同义但不同的名字（Alpha -> Alpha1）同样失败，不做模糊匹配
  assert.throws(
    () => buildSmall({ weights: { TestCrime: { Alpha1: 40, Beta: 60 } } }),
    /岗位集合不一致/,
  );
});

// ---------------------------------------------------------------------------
// 真实权重 OC 消失保护（失败分支 5）
// ---------------------------------------------------------------------------

test('已有真实权重 OC 在权重源消失：默认失败，--allow-removals 放宽为占位', () => {
  const snapshot = makeSnapshot([
    { name: 'Kept Crime', labels: ['Alpha', 'Beta'] },
    { name: 'Vanished Crime', labels: ['Gamma'] },
  ]);
  const weights = { KeptCrime: { Alpha: 40, Beta: 60 } };
  const previousData = {
    ...makePolicy(),
    INFLUENCE: {
      'Kept Crime': { Alpha: 40, Beta: 60 },
      'Vanished Crime': { Gamma: 50 },
    },
  };

  assert.throws(
    () => buildSmall({ snapshot, weights, previousData }),
    /已有真实权重的 OC 在权重源中消失：Vanished Crime.*--allow-removals/,
  );

  const relaxed = buildSmall({ snapshot, weights, previousData, allowRemovals: true });
  const influence = JSON.parse(relaxed.artifact).INFLUENCE;
  assert.deepEqual(influence['Vanished Crime'], { Gamma: 0 });
  assert.deepEqual(relaxed.summary.placeholderOCs, ['Vanished Crime']);
  assert.ok(relaxed.warnings.some((w) => w.includes('--allow-removals') && w.includes('Vanished Crime')));
  assert.ok(relaxed.warnings.some((w) => w.includes('占位权重') && w.includes('Vanished Crime')));
});

test('上次制品中仅全 0 占位的 OC 消失不触发保护', () => {
  const snapshot = makeSnapshot([
    { name: 'Kept Crime', labels: ['Alpha', 'Beta'] },
    { name: 'Placeholder Crime', labels: ['Gamma'] },
  ]);
  const weights = { KeptCrime: { Alpha: 40, Beta: 60 } };
  const previousData = {
    ...makePolicy(),
    INFLUENCE: {
      'Kept Crime': { Alpha: 40, Beta: 60 },
      'Placeholder Crime': { Gamma: 0 },
    },
  };
  const result = buildSmall({ snapshot, weights, previousData });
  assert.deepEqual(result.summary.placeholderOCs, ['Placeholder Crime']);
  const influence = JSON.parse(result.artifact).INFLUENCE;
  assert.deepEqual(influence['Placeholder Crime'], { Gamma: 0 });
});

test('上次制品结构非法失败', () => {
  assert.throws(() => buildSmall({ previousData: [] }), /上次制品结构非法：顶层不是对象/);
  assert.throws(() => buildSmall({ previousData: {} }), /上次制品结构非法：缺少 INFLUENCE/);
  assert.throws(
    () => buildSmall({ previousData: { INFLUENCE: [] } }),
    /上次制品结构非法：缺少 INFLUENCE/,
  );
  assert.throws(
    () => buildSmall({ previousData: { INFLUENCE: { 'Test Crime': null } } }),
    /上次制品结构非法/,
  );
  assert.throws(
    () => buildSmall({ previousData: { INFLUENCE: { 'Test Crime': { Alpha: '40', Beta: 60 } } } }),
    /上次制品结构非法.*不是有限数字/,
  );
});

// ---------------------------------------------------------------------------
// 策略校验（失败分支 6）
// ---------------------------------------------------------------------------

test('策略校验：合法三表通过，允许引用仅有占位权重的官方 OC', () => {
  const policy = makePolicy({
    OC_NOT_DO: ['Manifest Cruelty', 'Caught in the Crossfire'],
    CPRRange: {
      'Caught in the Crossfire': {
        'Assassin #1': { greenRange: [0, 100], yellowRange: [0, 50] },
      },
      'Break the Bank': {
        Robber: { greenRange: [67, 100], yellowRange: [65, 67] },
      },
    },
    RESTRICTION_OC_LIST: ['Caught in the Crossfire'],
  });
  const { artifact } = buildReal({ policy, previousData: null });
  const data = JSON.parse(artifact);
  assert.deepEqual(data.OC_NOT_DO, policy.OC_NOT_DO);
  assert.deepEqual(data.CPRRange, policy.CPRRange);
  assert.deepEqual(data.RESTRICTION_OC_LIST, policy.RESTRICTION_OC_LIST);
  assert.deepEqual(data.INFLUENCE['Caught in the Crossfire'], {
    'Assassin #1': 0,
    'Assassin #2': 0,
    'Sniper #1': 0,
    'Sniper #2': 0,
    Enforcer: 0,
  });
});

test('策略校验：顶层非对象、缺表、多表、表类型错误失败', () => {
  assert.throws(() => buildReal({ policy: null }), /人工策略非法：顶层不是对象/);
  assert.throws(() => buildReal({ policy: [] }), /人工策略非法：顶层不是对象/);

  const missing = clone(POLICY);
  delete missing.RESTRICTION_OC_LIST;
  assert.throws(() => buildReal({ policy: missing }), /缺少 RESTRICTION_OC_LIST/);

  const extra = { ...clone(POLICY), updatedAt: 1 };
  assert.throws(() => buildReal({ policy: extra }), /多出 updatedAt/);

  // 已废弃的第五张表：出现即失败，不再作为合法策略表
  const legacy = { ...clone(POLICY), MANAGER_CARE: [] };
  assert.throws(() => buildReal({ policy: legacy }), /多出 MANAGER_CARE/);
  const legacyFilled = { ...clone(POLICY), MANAGER_CARE: ['Break the Bank'] };
  assert.throws(() => buildReal({ policy: legacyFilled }), /多出 MANAGER_CARE/);

  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), OC_NOT_DO: 'Manifest Cruelty' } }),
    /OC_NOT_DO 必须是字符串数组/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), RESTRICTION_OC_LIST: null } }),
    /RESTRICTION_OC_LIST 必须是字符串数组/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), RESTRICTION_OC_LIST: ['Lock Stock', 1] } }),
    /RESTRICTION_OC_LIST 含非字符串元素/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), CPRRange: [] } }),
    /CPRRange 必须是对象/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), CPRRange: null } }),
    /CPRRange 必须是对象/,
  );
});

test('策略校验：名单出现未知 OC、重复元素失败', () => {
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), OC_NOT_DO: ['No Such Crime'] } }),
    /OC_NOT_DO 引用未知 OC 名 "No Such Crime"/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), RESTRICTION_OC_LIST: ['Break the Bank', 'Break the Bank'] } }),
    /RESTRICTION_OC_LIST 含重复 OC 名 "Break the Bank"/,
  );
  assert.throws(
    () => buildReal({ policy: { ...clone(POLICY), RESTRICTION_OC_LIST: ['cash me if you can'] } }),
    /RESTRICTION_OC_LIST 引用未知 OC 名 "cash me if you can"/,
  );
});

test('策略校验：CPRRange 引用未知 OC 或未知岗位 label 失败', () => {
  assert.throws(
    () =>
      buildReal({
        policy: { ...clone(POLICY), CPRRange: { 'No Such Crime': {} } },
      }),
    /CPRRange 引用未知 OC 名 "No Such Crime"/,
  );
  assert.throws(
    () =>
      buildReal({
        policy: {
          ...clone(POLICY),
          CPRRange: {
            'Break the Bank': {
              Ghost: { greenRange: [0, 100], yellowRange: [0, 0] },
            },
          },
        },
      }),
    /CPRRange\["Break the Bank"\] 引用未知岗位 label "Ghost"/,
  );
  // 旧拼写 Assassion 不在官方快照中，必须失败
  assert.throws(
    () =>
      buildReal({
        policy: {
          ...clone(POLICY),
          CPRRange: {
            'Cleared for Takeoff': {
              Assassion: { greenRange: [0, 100], yellowRange: [0, 0] },
            },
          },
        },
      }),
    /未知岗位 label "Assassion"/,
  );
  assert.throws(
    () =>
      buildReal({
        policy: { ...clone(POLICY), CPRRange: { 'Break the Bank': [] } },
      }),
    /CPRRange\["Break the Bank"\] 必须是对象/,
  );
});

test('策略校验：CPRRange 区间格式/类型/越界失败', () => {
  const withRange = (range) => ({
    ...clone(POLICY),
    CPRRange: {
      'Break the Bank': { Robber: range },
    },
  });
  const valid = { greenRange: [67, 100], yellowRange: [65, 67] };

  assert.throws(() => buildReal({ policy: withRange(null) }), /必须是对象/);
  assert.throws(
    () => buildReal({ policy: withRange({ yellowRange: [65, 67] }) }),
    /必须且仅包含 greenRange 与 yellowRange/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ ...valid, extra: 1 }) }),
    /必须且仅包含 greenRange 与 yellowRange/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: '67-100', yellowRange: [65, 67] }) }),
    /greenRange 必须是两个数值的数组/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: [67], yellowRange: [65, 67] }) }),
    /greenRange 必须是两个数值的数组/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: [67, 100, 101], yellowRange: [65, 67] }) }),
    /greenRange 必须是两个数值的数组/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: ['67', 100], yellowRange: [65, 67] }) }),
    /greenRange 含非有限数字/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: [67, Infinity], yellowRange: [65, 67] }) }),
    /greenRange 含非有限数字/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: [67, 101], yellowRange: [65, 67] }) }),
    /greenRange 的数值 101 不在 \[0, 100\] 内/,
  );
  assert.throws(
    () => buildReal({ policy: withRange({ greenRange: [67, 100], yellowRange: [-1, 67] }) }),
    /yellowRange 的数值 -1 不在 \[0, 100\] 内/,
  );
  // 边界值 0 与 100 合法
  assert.doesNotThrow(() =>
    buildReal({ policy: withRange({ greenRange: [0, 100], yellowRange: [0, 0] }) }),
  );
});

// ---------------------------------------------------------------------------
// 摘要差异
// ---------------------------------------------------------------------------

test('摘要：相对上次制品统计新增/删除/改名/岗位变化/权重变化', () => {
  const snapshot = makeSnapshot([
    { name: 'Test Crime', labels: ['Alpha #1', 'Beta'] },
    { name: 'Added Crime', labels: ['Delta'] },
  ]);
  const weights = {
    TestCrime: { Alpha1: 30, Beta: 70 },
    AddedCrime: { Delta: 100 },
  };
  const previousData = {
    ...makePolicy(),
    INFLUENCE: {
      'Test Crime!': { Alpha1: 25, Gamma: 75 },
      'Removed Crime': { Delta: 0 },
    },
  };
  const { summary } = buildSmall({ snapshot, weights, previousData });
  assert.equal(summary.ocCount, 2);
  assert.equal(summary.slotCount, 3);
  assert.deepEqual(summary.placeholderOCs, []);
  assert.deepEqual(summary.addedOCs, ['Added Crime']);
  assert.deepEqual(summary.removedOCs, ['Removed Crime']);
  assert.deepEqual(summary.renamedOCs, [{ from: 'Test Crime!', to: 'Test Crime' }]);
  assert.deepEqual(summary.addedSlots, [{ oc: 'Test Crime', slot: 'Beta' }]);
  assert.deepEqual(summary.removedSlots, [{ oc: 'Test Crime', slot: 'Gamma' }]);
  assert.deepEqual(summary.renamedSlots, [{ oc: 'Test Crime', from: 'Alpha1', to: 'Alpha #1' }]);
  assert.deepEqual(summary.changedWeights, [
    { oc: 'Test Crime', slot: 'Alpha #1', from: 25, to: 30 },
  ]);
});

// ---------------------------------------------------------------------------
// 确定性
// ---------------------------------------------------------------------------

test('槽位编号：乱序且非连续槽位编号快照按编号数值升序产出（P2 < P7 < P10）', () => {
  const snapshot = makeSnapshot([
    {
      name: 'Shuffled Crime',
      slots: [
        { id: 'P10', label: 'Gamma' },
        { id: 'P2', label: 'Alpha' },
        { id: 'P7', label: 'Beta' },
      ],
    },
  ]);
  const weights = { ShuffledCrime: { Gamma: 40, Alpha: 30, Beta: 30 } };
  const { artifact } = buildSmall({ snapshot, weights });
  const roles = JSON.parse(artifact).INFLUENCE['Shuffled Crime'];
  assert.deepEqual(Object.keys(roles), ['Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(roles, { Alpha: 30, Beta: 30, Gamma: 40 });
});

test('逐字节不变：生成器按槽位编号升序产出，与已提交 data.json 逐字节一致（乱序快照仍不变）', () => {
  const committedRaw = fs.readFileSync(COMMITTED_DATA_PATH, 'utf8');
  const committed = committedRaw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const baselineArtifact = buildReal({ previousData: null }).artifact;
  assert.equal(
    Buffer.compare(Buffer.from(baselineArtifact, 'utf8'), Buffer.from(committed, 'utf8')),
    0,
  );
  assert.ok(baselineArtifact.endsWith('\n'));
  assert.ok(!baselineArtifact.includes('\r'));

  // 打乱每个 OC 的 API 岗位原始顺序（槽位编号不变），生成器显式按 slotNumber 排序，产物仍逐字节一致
  const shuffled = clone(SNAPSHOT);
  for (const oc of shuffled.organizedcrimes) {
    oc.slots = [...oc.slots].reverse();
  }
  const shuffledArtifact = buildReal({ snapshot: shuffled, previousData: null }).artifact;
  assert.equal(shuffledArtifact, baselineArtifact);
});

test('确定性：相同输入两次生成逐字节一致，2 空格缩进、LF、末尾换行', () => {
  const first = buildReal({ previousData: null }).artifact;
  const second = buildReal({ previousData: null }).artifact;
  assert.equal(first, second);
  assert.ok(first.endsWith('\n'));
  assert.ok(!first.includes('\r'));
  assert.ok(first.startsWith('{\n  "OC_NOT_DO"'));
  assert.ok(first.includes('\n  "INFLUENCE": {\n    "Ace in the Hole": {\n      "Imitator": '));
  // 相同输入即使带上一次制品，字节也不受影响
  assert.equal(buildReal().artifact, first);
});

// ---------------------------------------------------------------------------
// CLI（进程内注入，离线）
// ---------------------------------------------------------------------------

const tempDirs = [];

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function captureStream() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    text() {
      return chunks.join('');
    },
  };
}

function createProject({ snapshot = SNAPSHOT, policy = POLICY, dataJson = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nov-oc-build-data-'));
  tempDirs.push(root);
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'data', 'torn-organizedcrimes.json'),
    typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot, null, 2),
    'utf8',
  );
  fs.writeFileSync(
    path.join(root, 'data', 'policy.json'),
    typeof policy === 'string' ? policy : JSON.stringify(policy, null, 2),
    'utf8',
  );
  if (dataJson !== null) {
    fs.writeFileSync(path.join(root, 'data.json'), dataJson, 'utf8');
  }
  return {
    root,
    dataPath: path.join(root, 'data.json'),
    policyPath: path.join(root, 'data', 'policy.json'),
    snapshotPath: path.join(root, 'data', 'torn-organizedcrimes.json'),
  };
}

function assertNoTempFiles(root) {
  const leftovers = fs.readdirSync(root).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers, [], `不应残留临时文件：${leftovers.join(', ')}`);
}

async function runInProcess(rootDir, argv, weightsFactory) {
  const stdout = captureStream();
  const stderr = captureStream();
  const code = await runCli(argv, {
    rootDir,
    loadWeights: async () => (weightsFactory ? weightsFactory() : clone(WEIGHTS)),
    stdout,
    stderr,
  });
  return { code, stdout: stdout.text(), stderr: stderr.text() };
}

const FRESH_ARTIFACT = () => buildReal({ previousData: null }).artifact;

test('CLI：默认模式生成 data.json 并打印摘要，无临时文件残留', async () => {
  const project = createProject();
  const { code, stdout, stderr } = await runInProcess(project.root, [], () => clone(WEIGHTS));
  assert.equal(code, 0);
  assert.equal(stderr, '');
  const written = fs.readFileSync(project.dataPath, 'utf8');
  assert.equal(written, FRESH_ARTIFACT());
  assert.ok(stdout.includes('告警：占位权重'));
  assert.ok(stdout.includes('Caught in the Crossfire'));
  assert.ok(stdout.includes('36 个 OC / 161 个岗位'));
  assert.ok(stdout.includes('已写入'));
  assertNoTempFiles(project.root);
  assert.deepEqual(fs.readdirSync(project.root).sort(), ['data', 'data.json']);
});

test('CLI：再次运行为幂等，摘要显示无变化且字节一致', async () => {
  const project = createProject();
  const first = await runInProcess(project.root, [], () => clone(WEIGHTS));
  assert.equal(first.code, 0);
  const bytesAfterFirst = fs.readFileSync(project.dataPath);
  const second = await runInProcess(project.root, [], () => clone(WEIGHTS));
  assert.equal(second.code, 0);
  assert.deepEqual(fs.readFileSync(project.dataPath), bytesAfterFirst);
  assert.ok(second.stdout.includes('新增 OC 0、删除 OC 0、改名 OC 0'));
  assert.ok(second.stdout.includes('权重变化 0 处'));
});

test('CLI：--check 无变化退出 0 且不写文件', async () => {
  const project = createProject();
  fs.writeFileSync(project.dataPath, FRESH_ARTIFACT(), 'utf8');
  const before = fs.readFileSync(project.dataPath);
  const { code, stdout, stderr } = await runInProcess(project.root, ['--check'], () => clone(WEIGHTS));
  assert.equal(code, 0);
  assert.equal(stderr, '');
  assert.ok(stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：--check 容忍 CRLF 工作区检出，不误报漂移', async () => {
  const project = createProject();
  const crlf = FRESH_ARTIFACT().replace(/\n/g, '\r\n');
  fs.writeFileSync(project.dataPath, crlf, 'utf8');
  const before = fs.readFileSync(project.dataPath);

  const { code, stdout, stderr } = await runInProcess(project.root, ['--check'], () => clone(WEIGHTS));
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
  assert.ok(stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：--check 制品漂移退出非 0 且不修改已有文件', async () => {
  const project = createProject();
  const drifted = FRESH_ARTIFACT().replace('"Looter #1": 33.96650646', '"Looter #1": 33.96650647');
  assert.notEqual(drifted, FRESH_ARTIFACT());
  fs.writeFileSync(project.dataPath, drifted, 'utf8');
  const before = fs.readFileSync(project.dataPath);

  const { code, stderr } = await runInProcess(project.root, ['--check'], () => clone(WEIGHTS));
  assert.equal(code, 1);
  assert.ok(stderr.includes('检查失败'));
  assert.ok(stderr.includes('漂移'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：--check 缺少已提交 data.json 退出非 0 且不创建文件', async () => {
  const project = createProject();
  const { code, stderr } = await runInProcess(project.root, ['--check'], () => clone(WEIGHTS));
  assert.equal(code, 1);
  assert.ok(stderr.includes('缺少已提交的制品'));
  assert.ok(!fs.existsSync(project.dataPath));
  assertNoTempFiles(project.root);
});

test('CLI：权重校验失败退出非 0，已有 data.json 字节不变且无临时文件', async () => {
  const project = createProject();
  const original = FRESH_ARTIFACT();
  fs.writeFileSync(project.dataPath, original, 'utf8');
  const before = fs.readFileSync(project.dataPath);

  const badWeights = clone(WEIGHTS);
  badWeights.MobMentality.Looter1 = 'not-a-number';
  const { code, stderr } = await runInProcess(project.root, [], () => badWeights);
  assert.equal(code, 1);
  assert.ok(stderr.includes('生成失败'));
  assert.ok(stderr.includes('不是有限数字'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：权重拉取失败（网络/超时）退出非 0，目标文件字节不变', async () => {
  const project = createProject();
  fs.writeFileSync(project.dataPath, FRESH_ARTIFACT(), 'utf8');
  const before = fs.readFileSync(project.dataPath);

  const stdout = captureStream();
  const stderr = captureStream();
  const code = await runCli([], {
    rootDir: project.root,
    loadWeights: async () => {
      throw new Error('拉取权重失败（已尝试 3 次）：拉取权重超时（超过 15000 毫秒）');
    },
    stdout,
    stderr,
  });
  assert.equal(code, 1);
  assert.ok(stderr.text().includes('生成失败'));
  assert.ok(stderr.text().includes('拉取权重失败'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);
});

test('CLI：策略/快照/已有制品非法或缺失都失败且不触碰目标文件', async () => {
  // 策略文件缺失
  const noPolicy = createProject();
  fs.rmSync(noPolicy.policyPath);
  fs.writeFileSync(noPolicy.dataPath, FRESH_ARTIFACT(), 'utf8');
  const before = fs.readFileSync(noPolicy.dataPath);
  const missingPolicy = await runInProcess(noPolicy.root, [], () => clone(WEIGHTS));
  assert.equal(missingPolicy.code, 1);
  assert.ok(missingPolicy.stderr.includes('读取人工策略失败'));
  assert.deepEqual(fs.readFileSync(noPolicy.dataPath), before);
  assertNoTempFiles(noPolicy.root);

  // 策略内容非法
  const badPolicy = createProject({ policy: { ...clone(POLICY), CPRRange: { Nope: {} } } });
  fs.writeFileSync(badPolicy.dataPath, FRESH_ARTIFACT(), 'utf8');
  const beforeBadPolicy = fs.readFileSync(badPolicy.dataPath);
  const badPolicyResult = await runInProcess(badPolicy.root, [], () => clone(WEIGHTS));
  assert.equal(badPolicyResult.code, 1);
  assert.ok(badPolicyResult.stderr.includes('CPRRange 引用未知 OC 名'));
  assert.deepEqual(fs.readFileSync(badPolicy.dataPath), beforeBadPolicy);
  assertNoTempFiles(badPolicy.root);

  // 官方快照不是合法 JSON
  const badSnapshot = createProject({ snapshot: '{not json' });
  fs.writeFileSync(badSnapshot.dataPath, FRESH_ARTIFACT(), 'utf8');
  const beforeBadSnapshot = fs.readFileSync(badSnapshot.dataPath);
  const badSnapshotResult = await runInProcess(badSnapshot.root, [], () => clone(WEIGHTS));
  assert.equal(badSnapshotResult.code, 1);
  assert.ok(badSnapshotResult.stderr.includes('官方快照不是合法 JSON'));
  assert.deepEqual(fs.readFileSync(badSnapshot.dataPath), beforeBadSnapshot);
  assertNoTempFiles(badSnapshot.root);

  // 已有 data.json 不是合法 JSON
  const badPrevious = createProject({ dataJson: '{oops' });
  const badPreviousResult = await runInProcess(badPrevious.root, [], () => clone(WEIGHTS));
  assert.equal(badPreviousResult.code, 1);
  assert.ok(badPreviousResult.stderr.includes('已有制品不是合法 JSON'));
  assert.equal(fs.readFileSync(badPrevious.dataPath, 'utf8'), '{oops');
  assertNoTempFiles(badPrevious.root);

  // 全新项目 + 失败：不得创建 data.json
  const fresh = createProject();
  const freshResult = await runInProcess(fresh.root, [], () => ({ TestCrime: {} }));
  assert.equal(freshResult.code, 1);
  assert.ok(!fs.existsSync(fresh.dataPath));
  assertNoTempFiles(fresh.root);
});

test('CLI：--allow-removals 放宽真实权重 OC 消失保护（默认失败）', async () => {
  const project = createProject();
  fs.writeFileSync(project.dataPath, FRESH_ARTIFACT(), 'utf8');
  const before = fs.readFileSync(project.dataPath);

  const vanishedWeights = clone(WEIGHTS);
  delete vanishedWeights.EarnYourStripes;

  const blocked = await runInProcess(project.root, [], () => clone(vanishedWeights));
  assert.equal(blocked.code, 1);
  assert.ok(blocked.stderr.includes('已有真实权重的 OC 在权重源中消失'));
  assert.ok(blocked.stderr.includes('Earn Your Stripes'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);
  assertNoTempFiles(project.root);

  const relaxed = await runInProcess(project.root, ['--allow-removals'], () => clone(vanishedWeights));
  assert.equal(relaxed.code, 0);
  assert.ok(relaxed.stdout.includes('告警：已按 --allow-removals'));
  assert.ok(relaxed.stdout.includes('占位权重'));
  const written = JSON.parse(fs.readFileSync(project.dataPath, 'utf8'));
  assert.deepEqual(written.INFLUENCE['Earn Your Stripes'], {
    Picklock: 0,
    Muscle: 0,
    'Cat Burglar': 0,
    Hunter: 0,
  });
  assertNoTempFiles(project.root);
});

test('CLI：未知参数退出 2 且不取数；--help 退出 0', async () => {
  const project = createProject();
  let fetched = false;
  const stdout = captureStream();
  const stderr = captureStream();
  const code = await runCli(['--bogus'], {
    rootDir: project.root,
    loadWeights: async () => {
      fetched = true;
      return clone(WEIGHTS);
    },
    stdout,
    stderr,
  });
  assert.equal(code, 2);
  assert.ok(stderr.text().includes('未知参数：--bogus'));
  assert.equal(fetched, false);
  assert.ok(!fs.existsSync(project.dataPath));

  const helpStdout = captureStream();
  const helpCode = await runCli(['--help'], {
    rootDir: project.root,
    loadWeights: async () => {
      throw new Error('不应取数');
    },
    stdout: helpStdout,
    stderr: captureStream(),
  });
  assert.equal(helpCode, 0);
  assert.ok(helpStdout.text().includes('--check'));
  assert.ok(helpStdout.text().includes('--allow-removals'));
});

// ---------------------------------------------------------------------------
// CLI 子进程（端到端退出码，使用测试专用环境变量注入，离线）
// ---------------------------------------------------------------------------

function spawnCli(args, env) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ...env },
  });
}

test('CLI 子进程：默认生成、--check 通过、漂移失败、坏夹具失败（离线）', () => {
  const project = createProject();
  const env = {
    NOV_OC_ROOT: project.root,
    NOV_OC_WEIGHTS_FILE: WEIGHTS_FIXTURE_PATH,
  };

  // 尚无 data.json：--check 失败
  const checkMissing = spawnCli(['--check'], env);
  assert.equal(checkMissing.status, 1);
  assert.ok(checkMissing.stderr.includes('缺少已提交的制品'));

  // 默认模式生成
  const generated = spawnCli([], env);
  assert.equal(generated.status, 0, generated.stderr);
  assert.ok(generated.stdout.includes('36 个 OC / 161 个岗位'));
  assert.ok(generated.stdout.includes('Caught in the Crossfire'));
  const written = fs.readFileSync(project.dataPath, 'utf8');
  assert.equal(written, FRESH_ARTIFACT());
  assert.ok(!written.includes('updatedAt'));
  assertNoTempFiles(project.root);

  // --check 通过且不改文件
  const before = fs.readFileSync(project.dataPath);
  const checkPass = spawnCli(['--check'], env);
  assert.equal(checkPass.status, 0, checkPass.stderr);
  assert.ok(checkPass.stdout.includes('检查通过'));
  assert.deepEqual(fs.readFileSync(project.dataPath), before);

  // 篡改制品后 --check 失败且不覆盖
  const tampered = `${FRESH_ARTIFACT()}\n`;
  fs.writeFileSync(project.dataPath, tampered, 'utf8');
  const checkDrift = spawnCli(['--check'], env);
  assert.equal(checkDrift.status, 1);
  assert.ok(checkDrift.stderr.includes('漂移'));
  assert.equal(fs.readFileSync(project.dataPath, 'utf8'), tampered);

  // 坏权重夹具：失败且目标字节不变
  const badWeightsPath = path.join(project.root, 'bad-weights.json');
  fs.writeFileSync(badWeightsPath, '{"MobMentality": {"Looter1": "oops"}}', 'utf8');
  const badRun = spawnCli([], { ...env, NOV_OC_WEIGHTS_FILE: badWeightsPath });
  assert.equal(badRun.status, 1);
  assert.ok(badRun.stderr.includes('生成失败'));
  assert.equal(fs.readFileSync(project.dataPath, 'utf8'), tampered);
  assertNoTempFiles(project.root);
});

test('CLI 子进程：未知参数退出 2（不联网）', () => {
  const result = spawnCli(['--nope'], {});
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes('未知参数：--nope'));
});

// ---------------------------------------------------------------------------
// 权重拉取（注入 fetch，离线）
// ---------------------------------------------------------------------------

test('fetchWeights：向公开 GetRoleWeights 发 GET 请求，不使用 GetRoleNames', async () => {
  assert.equal(WEIGHTS_URL, 'https://tornprobability.com:3000/api/GetRoleWeights');
  assert.ok(!/GetRoleNames/i.test(WEIGHTS_URL));

  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ MobMentality: { Looter1: 100 } }), { status: 200 });
  };
  const result = await fetchWeights({ fetchImpl, sleep: async () => {} });
  assert.deepEqual(result, { MobMentality: { Looter1: 100 } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, WEIGHTS_URL);
  assert.equal(calls[0].options.method, 'GET');
  assert.ok(calls[0].options.signal, '应传入超时中止信号');
});

test('fetchWeights：超时（约 15 秒默认配置）后重试，最终失败', async () => {
  assert.equal(WEIGHTS_URL.startsWith('https://tornprobability.com:3000/'), true);
  let calls = 0;
  const hangingFetch = (url, options) =>
    new Promise((resolve, reject) => {
      calls += 1;
      options.signal.addEventListener('abort', () => reject(options.signal.reason ?? new Error('aborted')));
    });

  await assert.rejects(
    fetchWeights({
      fetchImpl: hangingFetch,
      timeoutMs: 20,
      retries: 1,
      sleep: async () => {},
    }),
    (error) => {
      assert.match(error.message, /超时/);
      assert.match(error.message, /已尝试 2 次/);
      return true;
    },
  );
  assert.equal(calls, 2);
});

test('fetchWeights：网络错误最多重试 2 次（共 3 次尝试）', async () => {
  let calls = 0;
  const failingFetch = async () => {
    calls += 1;
    throw new Error('ECONNRESET');
  };
  await assert.rejects(
    fetchWeights({ fetchImpl: failingFetch, retries: 2, sleep: async () => {} }),
    (error) => {
      assert.match(error.message, /已尝试 3 次/);
      assert.match(error.message, /ECONNRESET/);
      return true;
    },
  );
  assert.equal(calls, 3);
});

test('fetchWeights：失败一次后重试成功；非 2xx 与非法 JSON 失败', async () => {
  let calls = 0;
  const flakyFetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error('temporary network error');
    return new Response(JSON.stringify({ A: { B: 100 } }), { status: 200 });
  };
  const result = await fetchWeights({ fetchImpl: flakyFetch, retries: 2, sleep: async () => {} });
  assert.deepEqual(result, { A: { B: 100 } });
  assert.equal(calls, 2);

  await assert.rejects(
    fetchWeights({
      fetchImpl: async () => new Response('oops', { status: 503 }),
      retries: 0,
      sleep: async () => {},
    }),
    /HTTP 503/,
  );

  await assert.rejects(
    fetchWeights({
      fetchImpl: async () => new Response('<html>not json</html>', { status: 200 }),
      retries: 0,
      sleep: async () => {},
    }),
    /不是合法 JSON/,
  );
});
