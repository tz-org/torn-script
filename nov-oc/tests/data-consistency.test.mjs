// 真实仓库数据离线一致性测试：人工策略、官方快照与数据制品必须自洽。
// 零依赖、不联网；验证共享校验口径与 data.json 输出。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POLICY_TABLES,
  validatePolicy,
  validateSnapshot,
} from '../policy-editor/policy-schema.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
}

const SNAPSHOT = readJson('data/torn-organizedcrimes.json');
const POLICY = readJson('data/policy.json');
const DATA = readJson('data.json');

test('真实一致性：官方快照通过共享校验且提取全部 OC 与岗位', () => {
  const result = validateSnapshot(SNAPSHOT);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.ocs.length, SNAPSHOT.organizedcrimes.length);
  const officialSlotCount = SNAPSHOT.organizedcrimes.reduce((sum, oc) => sum + oc.slots.length, 0);
  const normalizedSlotCount = result.ocs.reduce((sum, oc) => sum + oc.slots.length, 0);
  assert.equal(normalizedSlotCount, officialSlotCount);
});

test('真实一致性：真实人工策略通过共享校验，无失效引用', () => {
  const snapshotResult = validateSnapshot(SNAPSHOT);
  const result = validatePolicy(POLICY, snapshotResult.ocs);
  assert.deepEqual(result.errors, []);
  assert.notEqual(result.policy, null);
  assert.deepEqual(Object.keys(result.policy), POLICY_TABLES);
  assert.deepEqual(result.policy, POLICY);
  // 原始响应对象也可直接作为第二个参数
  assert.deepEqual(validatePolicy(POLICY, SNAPSHOT).errors, []);
});

test('真实一致性：data.json 三张策略表与人工策略完全一致', () => {
  for (const table of POLICY_TABLES) {
    assert.deepEqual(DATA[table], POLICY[table], `${table} 必须与 data/policy.json 完全一致`);
  }
  assert.ok(!('MANAGER_CARE' in DATA));
  assert.ok(!('updatedAt' in DATA));
});

test('真实一致性：data.json 覆盖官方快照全部 OC 与岗位（含占位 0）', () => {
  const snapshotResult = validateSnapshot(SNAPSHOT);
  const influence = DATA.INFLUENCE;
  assert.ok(influence !== null && typeof influence === 'object' && !Array.isArray(influence));
  assert.deepEqual(
    Object.keys(influence).sort(),
    snapshotResult.ocs.map((oc) => oc.name).sort(),
    'INFLUENCE 的 OC 集合必须与官方快照一致',
  );

  for (const oc of snapshotResult.ocs) {
    const roles = influence[oc.name];
    assert.ok(roles !== null && typeof roles === 'object' && !Array.isArray(roles), `缺少 OC ${oc.name}`);
    assert.deepEqual(
      Object.keys(roles).sort(),
      oc.slots.map((slot) => slot.label).sort(),
      `${oc.name} 的岗位集合必须与官方快照一致`,
    );
    for (const slot of oc.slots) {
      const value = roles[slot.label];
      assert.equal(typeof value, 'number', `${oc.name} / ${slot.label} 必须是数字`);
      assert.ok(Number.isFinite(value), `${oc.name} / ${slot.label} 必须是有限数字`);
    }
  }

  // 权重源缺失的 OC 仍按官方岗位结构保留占位 0，不被裁剪；上游补齐真实权重后本断言无需改动
  const placeholder = influence['Caught in the Crossfire'];
  assert.ok(placeholder, '占位 OC 必须保留在 INFLUENCE 中');
  const placeholderSlots = snapshotResult.ocs.find((oc) => oc.name === 'Caught in the Crossfire').slots;
  assert.deepEqual(Object.keys(placeholder).sort(), placeholderSlots.map((slot) => slot.label).sort());
  for (const value of Object.values(placeholder)) {
    assert.equal(typeof value, 'number');
    assert.ok(Number.isFinite(value));
    assert.ok(value >= 0);
  }
});
