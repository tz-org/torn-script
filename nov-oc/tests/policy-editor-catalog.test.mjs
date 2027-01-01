// 策略编辑器目录纯逻辑（policy-editor/catalog.mjs）离线单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UNCLASSIFIED_GROUP,
  allDifficulties,
  allSpawnNames,
  buildCatalog,
  collectPolicyOrphanNames,
  countGroupOcs,
  filterCatalog,
} from '../policy-editor/catalog.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

function makeSnapshot(ocs) {
  return {
    organizedcrimes: ocs.map((oc) => ({
      name: oc.name,
      difficulty: 'difficulty' in oc ? oc.difficulty : 1,
      spawn: oc.spawn === undefined ? { level: 1, name: 'λ' } : oc.spawn,
      prerequisite: oc.prerequisite ?? null,
      slots: (oc.slots ?? (oc.labels || []).map((label, index) => ({ id: `P${index + 1}`, label }))).map(
        (slot) => ({
          name: slot.label,
          position_info: { id: slot.id, label: slot.label, number: 1 },
          required_item: null,
        }),
      ),
    })),
  };
}

test('buildCatalog：按 spawn.name 分组，组与组内顺序遵循官方 API 数组顺序', () => {
  const snapshot = makeSnapshot([
    { name: 'Root One', spawn: { level: 1, name: 'λ' }, difficulty: 1, labels: ['Muscle'] },
    { name: 'Other One', spawn: { level: 1, name: 'λ' }, difficulty: 2, labels: ['Driver'] },
    // prerequisite 与标准 OC 名大小写/标点不同也按归一化结果配链（"root one" -> Root One）
    { name: 'Child Two', spawn: { level: 2, name: 'Σ' }, difficulty: 5, prerequisite: 'root one', labels: ['Hacker'] },
    { name: 'Zed', spawn: { level: 3, name: 'Σ' }, difficulty: 4, prerequisite: 'Child Two', labels: ['Bomber'] },
    { name: 'Sigma Root', spawn: { level: 3, name: 'Σ' }, difficulty: 3, labels: ['Thief'] },
  ]);
  const catalog = buildCatalog(snapshot, {});

  assert.deepEqual(allSpawnNames(catalog), ['λ', 'Σ']);
  assert.equal(catalog.units.length, 3);

  // 整条链归到链首（Root One）的 spawn 分组 λ，链式OC 相邻，即使子节点自身的 spawn 不同
  const lambda = catalog.groups[0];
  assert.deepEqual(
    lambda.units.map((unit) => unit.chain),
    [['Root One', 'Child Two', 'Zed'], ['Other One']],
  );
  assert.equal(lambda.units[0].root, 'Root One');
  assert.equal(lambda.units[0].groupName, 'λ');
  assert.equal(lambda.units[0].spawn.name, 'λ');

  // Σ 组只剩独立 OC
  const sigma = catalog.groups[1];
  assert.deepEqual(
    sigma.units.map((unit) => unit.chain),
    [['Sigma Root']],
  );
  // 链式OC 都能反查到同一 unit
  assert.equal(catalog.unitOf.get('Child Two'), catalog.unitOf.get('Root One'));
  assert.equal(catalog.unitOf.get('Zed').root, 'Root One');
  // 元数据与岗位
  assert.equal(catalog.byName.get('Root One').difficulty, 1);
  assert.deepEqual(catalog.byName.get('Root One').slots, [{ id: 'P1', label: 'Muscle' }]);
  assert.equal(catalog.byName.get('Root One').inSnapshot, true);
});

test('buildCatalog：spawn / difficulty 字段类型异常按共享校验拒绝', () => {
  const badSpawn = makeSnapshot([
    { name: 'No Spawn', spawn: null, difficulty: 1, labels: ['Muscle'] },
  ]);
  assert.throws(() => buildCatalog(badSpawn, {}), /官方快照结构非法：OC "No Spawn" 的 spawn 字段类型异常/);
  const badDifficulty = makeSnapshot([
    { name: 'No Difficulty', spawn: { level: 1, name: 'λ' }, difficulty: undefined, labels: ['Muscle'] },
  ]);
  assert.throws(() => buildCatalog(badDifficulty, {}), /官方快照结构非法：OC "No Difficulty" 的 difficulty 字段类型异常/);
});

test('buildCatalog：策略孤儿引用归入末尾的未分类组并去重', () => {
  const snapshot = makeSnapshot([
    { name: 'Official', spawn: { level: 1, name: 'λ' }, difficulty: 1, labels: ['Muscle'] },
  ]);
  const policy = {
    OC_NOT_DO: ['Ghost List', 'Official', 'Ghost CPR'],
    CPRRange: { 'Ghost CPR': {}, Official: {} },
    RESTRICTION_OC_LIST: ['Ghost Restrict', 'Ghost List'],
  };
  assert.deepEqual(collectPolicyOrphanNames(policy, ['Official']), [
    'Ghost CPR',
    'Ghost List',
    'Ghost Restrict',
  ]);

  const catalog = buildCatalog(snapshot, policy);
  assert.deepEqual(allSpawnNames(catalog), ['λ', UNCLASSIFIED_GROUP]);
  const group = catalog.groupByName.get(UNCLASSIFIED_GROUP);
  assert.deepEqual(
    group.units.map((unit) => unit.chain),
    [['Ghost CPR'], ['Ghost List'], ['Ghost Restrict']],
  );
  assert.equal(group.units.every((unit) => unit.isOrphan), true);
  assert.equal(group.level, null);
  const ghost = catalog.byName.get('Ghost CPR');
  assert.equal(ghost.inSnapshot, false);
  assert.equal(ghost.difficulty, null);
  assert.deepEqual(ghost.slots, []);
  assert.equal(catalog.orphans.length, 3);
  // 列表顺序：官方 OC 仍在前，孤儿按引用顺序追加
  assert.deepEqual(
    catalog.units.map((unit) => unit.root),
    ['Official', 'Ghost CPR', 'Ghost List', 'Ghost Restrict'],
  );
});

test('buildCatalog：未分类组只含孤儿引用并排在官方分组之后', () => {
  const snapshot = makeSnapshot([
    { name: 'Named', spawn: { level: 2, name: 'Σ' }, labels: ['Thief'] },
  ]);
  const catalog = buildCatalog(snapshot, { CPRRange: { Ghost: {} } });
  assert.deepEqual(allSpawnNames(catalog), ['Σ', UNCLASSIFIED_GROUP]);
  assert.deepEqual(
    catalog.groupByName.get('Σ').units.map((unit) => unit.chain),
    [['Named']],
  );
  const ghost = catalog.groupByName.get(UNCLASSIFIED_GROUP);
  assert.deepEqual(ghost.units.map((unit) => unit.root), ['Ghost']);
  assert.equal(ghost.units[0].isOrphan, true);
  assert.equal(ghost.level, null);
});

test('filterCatalog：spawn/name、difficulty、名称搜索与已设置/未设置筛选', () => {
  const snapshot = makeSnapshot([
    { name: 'Root One', spawn: { level: 1, name: 'λ' }, difficulty: 1, labels: ['Muscle'] },
    // prerequisite 与标准 OC 名大小写/标点不同也按归一化结果配链（"root one" -> Root One）
    { name: 'Child Two', spawn: { level: 2, name: 'Σ' }, difficulty: 5, prerequisite: 'root one', labels: ['Hacker'] },
    { name: 'Sigma Root', spawn: { level: 3, name: 'Σ' }, difficulty: 3, labels: ['Thief'] },
  ]);
  const catalog = buildCatalog(snapshot, {});
  const set = new Set(['Root One']);

  // spawn 筛选
  assert.deepEqual(
    filterCatalog(catalog, { spawnName: 'Σ' }).map((group) => group.name),
    ['Σ'],
  );
  // difficulty 命中链式OC 时整条链保留
  const byDifficulty = filterCatalog(catalog, { difficulty: '5' });
  assert.deepEqual(byDifficulty.map((group) => group.name), ['λ']);
  assert.deepEqual(byDifficulty[0].units[0].chain, ['Root One', 'Child Two']);
  // 搜索命中链条子节点时整条链保留
  const byQuery = filterCatalog(catalog, { query: 'child' });
  assert.deepEqual(byQuery[0].units[0].chain, ['Root One', 'Child Two']);
  // 已设置 / 未设置（按链式OC判断）
  const onlySet = filterCatalog(catalog, { status: 'set', isSet: (name) => set.has(name) });
  assert.deepEqual(onlySet, [{ name: 'λ', level: 1, units: [catalog.units[0]] }]);
  const hasUnset = filterCatalog(catalog, { status: 'unset', isSet: (name) => set.has(name) });
  assert.deepEqual(
    hasUnset.map((group) => group.units[0].root),
    ['Root One', 'Sigma Root'],
  );
  // 组合无结果
  assert.deepEqual(filterCatalog(catalog, { spawnName: 'λ', query: 'sigma' }), []);
});

test('countGroupOcs / allDifficulties：组头计数与难度排序', () => {
  const snapshot = makeSnapshot([
    { name: 'A', spawn: { level: 1, name: 'λ' }, difficulty: 2, labels: ['Muscle'] },
    { name: 'B', spawn: { level: 1, name: 'λ' }, difficulty: 10, prerequisite: 'A', labels: ['Driver'] },
    { name: 'C', spawn: { level: 2, name: 'Σ' }, difficulty: 1, labels: ['Thief'] },
  ]);
  const catalog = buildCatalog(snapshot, {});
  const lambda = catalog.groups[0];
  assert.deepEqual(countGroupOcs(lambda, (name) => name === 'B'), { total: 2, selected: 1 });
  assert.deepEqual(allDifficulties(catalog), ['1', '2', '10']);
});

test('buildCatalog：乱序 OC、非连续槽位编号与乱序岗位的目录顺序遵循 API 原始顺序', () => {
  const snapshot = makeSnapshot([
    {
      name: 'Zulu Crime',
      spawn: { level: 1, name: 'λ' },
      difficulty: 2,
      slots: [
        { id: 'P7', label: 'Gamma' },
        { id: 'P2', label: 'Alpha' },
        { id: 'P10', label: 'Epsilon' },
      ],
    },
    {
      name: 'Omega Crime',
      spawn: { level: 1, name: 'λ' },
      difficulty: 3,
      slots: [
        { id: 'P5', label: 'Beta' },
        { id: 'P1', label: 'Delta' },
      ],
    },
    { name: 'Alpha Crime', spawn: { level: 2, name: 'Σ' }, difficulty: 1, labels: ['Zeta'] },
  ]);
  const catalog = buildCatalog(snapshot, {});

  // 组顺序与组内 OC 顺序均按官方 API 原始数组顺序（非字母序）
  assert.deepEqual(allSpawnNames(catalog), ['λ', 'Σ']);
  assert.deepEqual(
    catalog.units.map((unit) => unit.root),
    ['Zulu Crime', 'Omega Crime', 'Alpha Crime'],
  );
  assert.deepEqual(
    catalog.groups[0].units.map((unit) => unit.root),
    ['Zulu Crime', 'Omega Crime'],
  );
  // 岗位顺序保持 API 原始顺序，不按槽位编号重排
  assert.deepEqual(
    catalog.byName.get('Zulu Crime').slots.map((slot) => [slot.id, slot.label]),
    [
      ['P7', 'Gamma'],
      ['P2', 'Alpha'],
      ['P10', 'Epsilon'],
    ],
  );
  assert.deepEqual(
    catalog.byName.get('Omega Crime').slots.map((slot) => [slot.id, slot.label]),
    [
      ['P5', 'Beta'],
      ['P1', 'Delta'],
    ],
  );
});

test('真实快照：36 个 OC、161 个岗位、5 个 spawn 分组且链条相邻归组', () => {
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data/torn-organizedcrimes.json'), 'utf8'),
  );
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/policy.json'), 'utf8'));
  const catalog = buildCatalog(snapshot, policy);

  assert.equal(catalog.officialOcs.length, 36);
  const slotTotal = catalog.officialOcs.reduce((sum, oc) => sum + oc.slots.length, 0);
  assert.equal(slotTotal, 161);
  assert.equal(catalog.orphans.length, 0);
  assert.deepEqual(allSpawnNames(catalog), ['λ', 'Σ', 'Φ', 'Ψ', 'Ω']);

  // 链条整链归到链首的 spawn 分组，链式OC 相邻
  const noReserve = catalog.unitOf.get('No Reserve');
  assert.deepEqual(noReserve.chain, ['No Reserve', 'Bidding War']);
  assert.equal(noReserve.groupName, 'Φ');
  assert.equal(noReserve.spawn.name, 'Φ');

  const manifest = catalog.unitOf.get('Manifest Cruelty');
  assert.deepEqual(manifest.chain, ['Manifest Cruelty', 'Gone Fission', 'Crane Reaction']);
  assert.equal(manifest.groupName, 'Ω');

  for (const group of catalog.groups) {
    const flat = group.units.flatMap((unit) => unit.chain);
    for (const unit of group.units) {
      if (unit.chain.length < 2) continue;
      const start = flat.indexOf(unit.chain[0]);
      assert.deepEqual(flat.slice(start, start + unit.chain.length), unit.chain);
    }
  }
  // 官方 OC 的 difficulty 全部来自官方快照
  assert.equal(catalog.byName.get('First Aid and Abet').difficulty, 1);
  assert.equal(catalog.byName.get('Crane Reaction').difficulty, 10);
});
