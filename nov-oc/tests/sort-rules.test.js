'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// 规则层（二）排序纯函数单测：排班矩阵、排序分组、状态权重、等玩家置顶、
// 排除优先置底、active 空转排序与同分保序。口径唯一依据：docs/RULES.md 第 9 节。

const { loadRules } = require('./rules-loader');

const R = loadRules();
const { EXCLUSION_REASON } = R;

// ==================== 排班页签矩阵（docs/RULES.md 9.1） ====================

test('排班矩阵：Planning 红字且异常置顶', () => {
  assert.deepEqual(R.judgePlanningEffects('planning'), { redText: true, pinTop: true });
});

test('排班矩阵：Recruiting 红字但不置顶', () => {
  assert.deepEqual(R.judgePlanningEffects('recruiting'), { redText: true, pinTop: false });
});

test('排班矩阵：Unknown 红字但不置顶（已确认变化）', () => {
  assert.deepEqual(R.judgePlanningEffects('unknown'), { redText: true, pinTop: false });
});

test('排班矩阵：Completed 无红字无置顶', () => {
  assert.deepEqual(R.judgePlanningEffects('completed'), { redText: false, pinTop: false });
});

test('排班矩阵：未识别页签按 unknown 行处理（红字保留、不置顶）', () => {
  assert.deepEqual(R.judgePlanningEffects('其他未识别页签'), { redText: true, pinTop: false });
  assert.deepEqual(R.judgePlanningEffects(''), { redText: true, pinTop: false });
});

// ==================== 组内状态权重（显式映射，删除 ""=0 与 ||5 兜底） ====================

test('状态权重：expiring(1) → paused(2) → recruiting(3) → active(4) 显式固化', () => {
  assert.equal(R.getStatusSortWeight('expiring'), 1);
  assert.equal(R.getStatusSortWeight('paused'), 2);
  assert.equal(R.getStatusSortWeight('recruiting'), 3);
  assert.equal(R.getStatusSortWeight('active'), 4);
});

test('状态权重：空串 / member unavailable / 无法识别的状态显式归入 other(5)', () => {
  assert.equal(R.getStatusSortWeight(''), 5, '空状态显式为 5，不再是 0 被 ||5 吞掉');
  assert.equal(R.getStatusSortWeight('member unavailable'), 5, '等玩家不写 0 权重');
  assert.equal(R.getStatusSortWeight('完全未知的状态'), 5);
});

// ==================== 排序分组（docs/RULES.md 9.2） ====================

const BASE_FACTS = {
  planningTop: false,
  exclusion: null,
  status: 'active',
  joinableCprStatuses: [],
};

const facts = (overrides) => ({ ...BASE_FACTS, ...overrides });

test('分组：排班异常置顶优先于一切（排除、等玩家也不例外）', () => {
  assert.equal(R.judgeSortGroup(facts({ planningTop: true })), 'planningAnomaly');
  assert.equal(
    R.judgeSortGroup(facts({ planningTop: true, exclusion: EXCLUSION_REASON.SPECIAL })),
    'planningAnomaly',
  );
  assert.equal(
    R.judgeSortGroup(facts({ planningTop: true, status: 'member unavailable' })),
    'planningAnomaly',
  );
});

test('分组：排除名单卡即使同时等玩家也置底', () => {
  assert.equal(
    R.judgeSortGroup(facts({ exclusion: EXCLUSION_REASON.SPECIAL, status: 'member unavailable' })),
    'bottomSpecial',
  );
  assert.equal(
    R.judgeSortGroup(
      facts({ exclusion: EXCLUSION_REASON.RESTRICTION_NO_MEMBER, status: 'member unavailable' }),
    ),
    'bottomRestriction',
  );
});

test('分组：非排除的等玩家卡单列置顶组（位于优质之前）', () => {
  assert.equal(R.judgeSortGroup(facts({ status: 'member unavailable' })), 'waitingPlayer');
});

test('分组：任一可加入岗位 green/yellow → 优质', () => {
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: ['green'] })), 'good');
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: ['red', 'yellow'] })), 'good');
});

test('分组：无可加入岗位 / 全 null / red 与 null 混合 → 普通', () => {
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: [] })), 'normal');
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: [null] })), 'normal');
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: ['red', null] })), 'normal');
});

test('分组：有可加入岗位且全部为 red、无 null → 全红', () => {
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: ['red'] })), 'allRed');
  assert.equal(R.judgeSortGroup(facts({ joinableCprStatuses: ['red', 'red'] })), 'allRed');
});

// ==================== 排序键与比较 ====================

test('分组顺序：异常置顶 → 等玩家 → 优质 → 普通 → 全红 → 不参与置底 → 限制无成员置底', () => {
  const groups = [
    'planningAnomaly',
    'waitingPlayer',
    'good',
    'normal',
    'allRed',
    'bottomSpecial',
    'bottomRestriction',
  ];
  const factsByGroup = {
    planningAnomaly: { planningTop: true },
    waitingPlayer: { status: 'member unavailable' },
    good: { joinableCprStatuses: ['green'] },
    normal: { joinableCprStatuses: [] },
    allRed: { joinableCprStatuses: ['red'] },
    bottomSpecial: { exclusion: EXCLUSION_REASON.SPECIAL },
    bottomRestriction: { exclusion: EXCLUSION_REASON.RESTRICTION_NO_MEMBER },
  };
  const orders = groups.map((g) => R.computeCardSortKey(facts(factsByGroup[g])).groupOrder);
  for (let i = 1; i < orders.length; i++) {
    assert.ok(orders[i] > orders[i - 1], `${groups[i]} 应严格排在 ${groups[i - 1]} 之后`);
  }
});

test('排序键：active 空转天数按可加入空位计算，无可加入空位取 9999', () => {
  const withSlots = R.computeCardSortKey(facts({ status: 'active', waitingCount: 2, idleDays: 1.5 }));
  assert.equal(withSlots.activeIdleDays, 1.5);
  const noSlots = R.computeCardSortKey(facts({ status: 'active', waitingCount: 0, idleDays: 0 }));
  assert.equal(noSlots.activeIdleDays, 9999);
  const notActive = R.computeCardSortKey(facts({ status: 'paused', waitingCount: 2, idleDays: 1.5 }));
  assert.equal(notActive.activeIdleDays, null, '非 active 不参与空转排序');
});

test('比较：先分组序，再状态权重，最后 active 空转升序（只看结果符号）', () => {
  const keyOf = (f) => R.computeCardSortKey(facts(f));
  const cmp = (a, b) => Math.sign(R.compareCardSortKeys(a, b));
  // 组序优先：等玩家置顶组排在优质之前，即使状态权重更高
  assert.equal(
    cmp(
      keyOf({ status: 'member unavailable' }),
      keyOf({ joinableCprStatuses: ['green'] }),
    ),
    -1,
  );
  // 同组状态权重：expiring 在 active 前
  assert.equal(
    cmp(
      keyOf({ status: 'expiring' }),
      keyOf({ status: 'active', waitingCount: 1, idleDays: 0 }),
    ),
    -1,
  );
  // 同为 active：空转天数升序
  assert.equal(
    cmp(
      keyOf({ status: 'active', waitingCount: 1, idleDays: 0.5 }),
      keyOf({ status: 'active', waitingCount: 1, idleDays: 3 }),
    ),
    -1,
  );
  // 无可加入空位的 active（9999）排在有空位的 active 之后
  assert.equal(
    cmp(
      keyOf({ status: 'active', waitingCount: 0, idleDays: 0 }),
      keyOf({ status: 'active', waitingCount: 1, idleDays: 10 }),
    ),
    1,
  );
});

test('比较：其余相同返回 0，保持原相对顺序（同分保序）', () => {
  const keyOf = (f) => R.computeCardSortKey(facts(f));
  // 等玩家组内状态相同
  assert.equal(
    R.compareCardSortKeys(keyOf({ status: 'member unavailable' }), keyOf({ status: 'member unavailable' })),
    0,
  );
  // 未知状态与等玩家权重同为 other，但不在同一组时按组序排；同组（普通组）内为 0
  assert.equal(
    R.compareCardSortKeys(keyOf({ status: '' }), keyOf({ status: '完全未知' })),
    0,
  );
});

test('比较：同分保序经 Array.prototype.sort 稳定排序验证', () => {
  const key = R.computeCardSortKey(facts({ status: 'member unavailable' }));
  const items = [
    { name: 'a', key },
    { name: 'b', key },
    { name: 'c', key },
  ];
  // 加入一个置底卡使排序真正执行比较
  items.push({ name: 'x', key: R.computeCardSortKey(facts({ exclusion: EXCLUSION_REASON.SPECIAL })) });
  items.sort((a, b) => R.compareCardSortKeys(a.key, b.key));
  assert.deepEqual(
    items.map((i) => i.name),
    ['a', 'b', 'c', 'x'],
  );
});
