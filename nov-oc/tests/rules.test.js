'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 纯规则单测：把 src/00-config.js + src/01-rules.js 在受控作用域里求值，
// 只注入 RUNTIME_DATA 与 02-facts 的 DOM 读取桩（纯判定函数不依赖它们）。
// 不修改生产源码，不注入测试钩子——与 harness.js 的「唯一 seam」约定一致。

const ROOT = path.resolve(__dirname, '..');
const CONFIG_SRC = fs.readFileSync(path.join(ROOT, 'src', '00-config.js'), 'utf8');
const RULES_SRC = fs.readFileSync(path.join(ROOT, 'src', '01-rules.js'), 'utf8');

const RETURNED = [
  'RULES',
  'EXCLUSION_REASON',
  // 名称匹配
  'matchCrimeName',
  'findMatchingCrimeName',
  // 名单排除
  'judgeExclusion',
  // CPR 归类 / 提示 / 禁用
  'classifyCprValue',
  'getCprHint',
  'shouldDisableJoinForCpr',
  'shouldDisableJoin',
  // 空转档位
  'getIdleTier',
  'getIdleColor',
  // Join 描边 / 角标底色 / 提示拼接
  'getBoxShadowStyle',
  'getBadgeBackgroundColor',
  'composeSlotHint',
  // 六态状态表与本地块
  'getStatusMeta',
  'statusIcon',
  'statusColor',
  'getLocalDisplayInfo',
  // 时间解析
  'parseTimeToSeconds',
  'getIdleDays',
  'calculateIdleTime',
  'formatRecruitingTimer',
].join(', ');

// 注入桩的默认值：无数据、读不到 CPR、无空转信息。
function loadRules(overrides = {}) {
  const {
    runtimeData = {
      OC_NOT_DO: new Set(),
      INFLUENCE: {},
      CPRRange: {},
      RESTRICTION_OC_LIST: new Set(),
      MANAGER_CARE: new Set(),
    },
    getPlayerCPR = () => null,
    getIdleInfo = () => null,
    readSlots = () => [],
    readJoinableSlots = () => [],
    getCurrentTab = () => 'recruiting',
  } = overrides;

  const factory = new Function(
    'RUNTIME_DATA',
    'getPlayerCPR',
    'getIdleInfo',
    'readSlots',
    'readJoinableSlots',
    'getCurrentTab',
    `${CONFIG_SRC}\n${RULES_SRC}\nreturn { ${RETURNED} };`,
  );
  return factory(runtimeData, getPlayerCPR, getIdleInfo, readSlots, readJoinableSlots, getCurrentTab);
}

const R = loadRules();
const { EXCLUSION_REASON } = R;

// ==================== 名称匹配 ====================

test('名称匹配：区分大小写子串匹配，多个命中取最长者', () => {
  const candidates = ['Break the', 'Break the Bank'];
  assert.equal(R.matchCrimeName('[主力] Break the Bank - A队', candidates), 'Break the Bank');
  assert.equal(R.matchCrimeName('break the bank', candidates), null, '大小写不同不应命中');
  assert.equal(R.matchCrimeName('无关名称', candidates), null);
  assert.equal(R.matchCrimeName('', candidates), null);
});

test('名称匹配：候选键并集取四张表，忽略 MANAGER_CARE', () => {
  const rules = loadRules({
    runtimeData: {
      OC_NOT_DO: new Set(['来自不参与名单']),
      INFLUENCE: { 来自权重表: {} },
      CPRRange: { 来自区间表: {} },
      RESTRICTION_OC_LIST: new Set(['来自限制名单']),
      MANAGER_CARE: new Set(['来自关注表']),
    },
  });
  assert.equal(rules.findMatchingCrimeName('xx 来自不参与名单 yy'), '来自不参与名单');
  assert.equal(rules.findMatchingCrimeName('xx 来自权重表 yy'), '来自权重表');
  assert.equal(rules.findMatchingCrimeName('xx 来自区间表 yy'), '来自区间表');
  assert.equal(rules.findMatchingCrimeName('xx 来自限制名单 yy'), '来自限制名单');
  assert.equal(
    rules.findMatchingCrimeName('xx 来自关注表 yy'),
    null,
    'MANAGER_CARE 不参与名称匹配（ADR-0004）',
  );
});

// ==================== 名单排除 ====================

const TABLES = {
  OC_NOT_DO: new Set(['不做OC']),
  RESTRICTION_OC_LIST: new Set(['限制OC']),
};

test('名单排除：不参与名单无条件排除', () => {
  assert.equal(
    R.judgeExclusion('不做OC', TABLES, { hasNotOpening: true, hasRealMember: true }),
    EXCLUSION_REASON.SPECIAL,
  );
  assert.equal(
    R.judgeExclusion('不做OC', TABLES, { hasNotOpening: true, hasRealMember: false }),
    EXCLUSION_REASON.SPECIAL,
  );
});

test('名单排除：限制名单无真实成员才排除，缺槽位容器保持不排除', () => {
  assert.equal(
    R.judgeExclusion('限制OC', TABLES, { hasNotOpening: true, hasRealMember: false }),
    EXCLUSION_REASON.RESTRICTION_NO_MEMBER,
  );
  assert.equal(
    R.judgeExclusion('限制OC', TABLES, { hasNotOpening: true, hasRealMember: true }),
    null,
    '有真实成员不排除',
  );
  assert.equal(
    R.judgeExclusion('限制OC', TABLES, { hasNotOpening: false, hasRealMember: false }),
    null,
    '缺槽位容器不排除',
  );
  assert.equal(
    R.judgeExclusion('限制OC', TABLES, { hasNotOpening: false, hasRealMember: true }),
    null,
    '缺槽位容器时即使有成员标记也不排除',
  );
});

test('名单排除：未匹配或不在名单不排除', () => {
  assert.equal(R.judgeExclusion(null, TABLES, { hasNotOpening: true, hasRealMember: false }), null);
  assert.equal(
    R.judgeExclusion('普通OC', TABLES, { hasNotOpening: true, hasRealMember: false }),
    null,
  );
});

// ==================== CPR 归类 ====================

const RANGE = (greenRange, yellowRange) => ({ greenRange, yellowRange });

test('CPR 归类：绿黄区间重叠时绿优先', () => {
  const cpr = R.classifyCprValue(75, RANGE([70, 100], [60, 80]));
  assert.equal(cpr.status, 'green');
  assert.equal(cpr.direction, null);
  assert.equal(cpr.belowGreenMin, false);
  assert.equal(cpr.playerCPR, 75);
});

test('CPR 归类：黄区命中判 yellow', () => {
  const cpr = R.classifyCprValue(70, RANGE([90, 100], [60, 80]));
  assert.equal(cpr.status, 'yellow');
});

test('CPR 归类：黄区超出绿区上限时判 yellow，但方向为 high', () => {
  const cpr = R.classifyCprValue(75, RANGE([60, 70], [50, 80]));
  assert.equal(cpr.status, 'yellow');
  assert.equal(cpr.direction, 'high', '黄区上限高于绿区上限时以方向优先');
});

test('CPR 归类：低于黄区下限判 red、方向 low、belowGreenMin', () => {
  const cpr = R.classifyCprValue(50, RANGE([70, 100], [60, 80]));
  assert.equal(cpr.status, 'red');
  assert.equal(cpr.direction, 'low');
  assert.equal(cpr.belowGreenMin, true);
});

test('CPR 归类：高于绿区上限判 red、方向 high、不禁用（belowGreenMin=false）', () => {
  const cpr = R.classifyCprValue(90, RANGE([60, 70], [50, 60]));
  assert.equal(cpr.status, 'red');
  assert.equal(cpr.direction, 'high');
  assert.equal(cpr.belowGreenMin, false);
});

test('CPR 归类：读不到 CPR（null/NaN）按 red、无方向提示', () => {
  for (const bad of [null, NaN, Infinity]) {
    const cpr = R.classifyCprValue(bad, RANGE([70, 100], [60, 80]));
    assert.deepEqual(
      { status: cpr.status, direction: cpr.direction, playerCPR: cpr.playerCPR },
      { status: 'red', direction: null, playerCPR: null },
      `CPR=${String(bad)} 应视为读不到`,
    );
  }
});

test('CPR 归类：区间定义无效（min>max）时落 red', () => {
  const cpr = R.classifyCprValue(75, RANGE([100, 70], [80, 60]));
  assert.equal(cpr.status, 'red');
});

// ==================== CPR 方向提示 ====================

test('CPR 提示：过低 → 过高 → 合适 → 一般 的优先级', () => {
  assert.equal(R.getCprHint(R.classifyCprValue(50, RANGE([70, 100], [60, 80]))), 'CPR过低');
  assert.equal(
    R.getCprHint(R.classifyCprValue(75, RANGE([60, 70], [50, 80]))),
    'CPR过高',
    'yellow 状态也以方向优先给出过高',
  );
  assert.equal(R.getCprHint(R.classifyCprValue(75, RANGE([70, 100], [60, 80]))), 'CPR合适');
  assert.equal(R.getCprHint(R.classifyCprValue(70, RANGE([90, 100], [60, 80]))), 'CPR一般');
  assert.equal(
    R.getCprHint(R.classifyCprValue(65, RANGE([70, 100], [40, 60]))),
    null,
    'red 且落在黄区上限与绿区下限之间（不属于过低/过高）时无 CPR 提示',
  );
  assert.equal(
    R.getCprHint(R.classifyCprValue(null, RANGE([70, 100], [60, 80]))),
    null,
    '读不到 CPR 无方向提示',
  );
  assert.equal(R.getCprHint(null), null, '无区间定义无提示');
});

// ==================== Join 按钮禁用 ====================

test('Join 禁用：仅 red 且读不到 CPR / 低于绿区下限禁用；高于绿区上限不禁用', () => {
  assert.equal(R.shouldDisableJoinForCpr(null), false, '无区间定义不禁用');
  assert.equal(
    R.shouldDisableJoinForCpr(R.classifyCprValue(75, RANGE([70, 100], [60, 80]))),
    false,
    'green 不禁用',
  );
  assert.equal(
    R.shouldDisableJoinForCpr(R.classifyCprValue(70, RANGE([90, 100], [60, 80]))),
    false,
    'yellow 不禁用',
  );
  assert.equal(
    R.shouldDisableJoinForCpr(R.classifyCprValue(null, RANGE([70, 100], [60, 80]))),
    true,
    'red 且读不到 CPR 禁用',
  );
  assert.equal(
    R.shouldDisableJoinForCpr(R.classifyCprValue(50, RANGE([70, 100], [60, 80]))),
    true,
    'red 且低于绿区下限禁用',
  );
  assert.equal(
    R.shouldDisableJoinForCpr(R.classifyCprValue(90, RANGE([60, 70], [50, 60]))),
    false,
    'red 且高于绿区上限不禁用',
  );
});

test('Join 禁用：名单排除具有最终决定权', () => {
  const green = R.classifyCprValue(75, RANGE([70, 100], [60, 80]));
  assert.equal(R.shouldDisableJoin(EXCLUSION_REASON.SPECIAL, green), true);
  assert.equal(R.shouldDisableJoin(EXCLUSION_REASON.RESTRICTION_NO_MEMBER, green), true);
  assert.equal(R.shouldDisableJoin(null, green), false);
  assert.equal(R.shouldDisableJoin(null, null), false);
});

// ==================== 空转档位 ====================

test('空转档位：<1天 绿、1~2天（含 2）黄、>2天 红', () => {
  assert.equal(R.getIdleTier(0), 'green');
  assert.equal(R.getIdleTier(0.99), 'green');
  assert.equal(R.getIdleTier(1), 'yellow');
  assert.equal(R.getIdleTier(1.5), 'yellow');
  assert.equal(R.getIdleTier(2), 'yellow', '恰 2 天属黄档');
  assert.equal(R.getIdleTier(2.0001), 'red');
  assert.equal(R.getIdleTier(3), 'red');
});

test('空转档位颜色：绿/黄/红对应规则配置色值', () => {
  assert.equal(R.getIdleColor(0.5), 'rgba(98, 163, 98, 1)');
  assert.equal(R.getIdleColor(2), 'rgba(240, 140, 0, 1)', '黄统一 #f08c00 对应 rgba(240, 140, 0, 1)');
  assert.equal(R.getIdleColor(3), 'rgba(201, 42, 42, 1)');
});

// ==================== Join 描边矩阵 ====================

const STROKE = { green: '#62a362', yellow: '#f08c00', red: '#ff0000' };
const strokeTier = (cprStatus, idleDays) => {
  const shadow = R.getBoxShadowStyle(cprStatus, idleDays);
  if (shadow === '') return null;
  assert.match(shadow, /^inset 0 0 0 2px /, '内包边固定 2px inset');
  for (const [tier, color] of Object.entries(STROKE)) {
    if (shadow.endsWith(color)) return tier;
  }
  return `unexpected:${shadow}`;
};

test('Join 描边：按 CPR 与空转取较差一档（绿 CPR 行）', () => {
  assert.equal(strokeTier('green', 0.5), 'green');
  assert.equal(strokeTier('green', 1.5), 'yellow');
  assert.equal(strokeTier('green', 2), 'yellow', '空转恰 2 天应显示黄边');
  assert.equal(strokeTier('green', 2.5), 'red');
});

test('Join 描边：黄 CPR 行（黄区 <1天 显示黄边，为 1.6.12 的已确认变化）', () => {
  assert.equal(strokeTier('yellow', 0.5), 'yellow', '黄区且空转 <1天应由无边框变为黄边');
  assert.equal(strokeTier('yellow', 1.5), 'yellow');
  assert.equal(strokeTier('yellow', 2), 'yellow');
  assert.equal(strokeTier('yellow', 2.5), 'red');
});

test('Join 描边：红 CPR 行恒为红边', () => {
  assert.equal(strokeTier('red', 0.5), 'red');
  assert.equal(strokeTier('red', 1.5), 'red');
  assert.equal(strokeTier('red', 3), 'red');
});

test('Join 描边：无区间定义（含 null）无描边', () => {
  assert.equal(R.getBoxShadowStyle(null, 1), '');
  assert.equal(R.getBoxShadowStyle(undefined, 1), '');
  assert.equal(R.getBoxShadowStyle('other', 1), '');
});

test('Join 描边：黄边色值与其他区域统一为 #f08c00', () => {
  assert.equal(R.getBoxShadowStyle('yellow', 1.5), `inset 0 0 0 2px ${STROKE.yellow}`);
  assert.equal(R.getBoxShadowStyle('green', 2), `inset 0 0 0 2px ${STROKE.yellow}`);
});

// ==================== 角标底色 ====================

test('角标底色：按 CPR 状态着色，无区间默认黑；排除不改变底色', () => {
  assert.equal(R.getBadgeBackgroundColor('green'), 'rgba(98, 163, 98, 1)');
  assert.equal(R.getBadgeBackgroundColor('yellow'), 'rgba(240, 140, 0, 1)');
  assert.equal(R.getBadgeBackgroundColor('red'), 'rgba(201, 42, 42, 1)');
  assert.equal(R.getBadgeBackgroundColor(null), 'rgba(0, 0, 0, 0.75)');
});

// ==================== 提示拼接 ====================

test('提示拼接：排除固定「不参与」；CPR 提示与空转过长按序拼接', () => {
  assert.equal(
    R.composeSlotHint({ exclusion: EXCLUSION_REASON.SPECIAL, cprHint: 'CPR过低', idleTooLong: true }),
    '不参与',
  );
  assert.equal(
    R.composeSlotHint({ exclusion: null, cprHint: 'CPR过低', idleTooLong: true }),
    'CPR过低；空转时间过长',
  );
  assert.equal(R.composeSlotHint({ exclusion: null, cprHint: 'CPR合适', idleTooLong: false }), 'CPR合适');
  assert.equal(
    R.composeSlotHint({ exclusion: null, cprHint: null, idleTooLong: true }),
    '空转时间过长',
  );
  assert.equal(R.composeSlotHint({ exclusion: null, cprHint: null, idleTooLong: false }), null);
});

// ==================== 六态状态表 ====================

test('六态状态表：图标与状态色沿用规则手册约定', () => {
  assert.equal(R.statusIcon('paused'), '⏸ 暂停中');
  assert.equal(R.statusIcon('active'), '▶ 进行中');
  assert.equal(R.statusIcon('recruiting'), '⏹ 招募中');
  assert.equal(R.statusIcon('expiring'), '⚠︎ 过期中');
  assert.equal(R.statusIcon('member unavailable'), '⏳︎ 等玩家');
  assert.equal(R.statusIcon(''), '❓ 未知', '空状态按未知处理');
  assert.equal(R.statusIcon('其他未列出状态'), '❓ 未知');

  assert.equal(R.statusColor('paused'), '#757947');
  assert.equal(R.statusColor('active'), '#62a362');
  assert.equal(R.statusColor('recruiting'), '#4682b4');
  assert.equal(R.statusColor('expiring'), '#c92a2a');
  assert.equal(R.statusColor('member unavailable'), '#757947');
  assert.equal(R.statusColor(''), '#033649');
});

test('六态状态表：计时模式，recruiting 显示空位天数，其余用原生倒计时', () => {
  assert.equal(R.getStatusMeta('recruiting').timer, 'recruiting');
  for (const s of ['paused', 'active', 'expiring', 'member unavailable', '']) {
    assert.equal(R.getStatusMeta(s).timer, 'native', `状态 ${s || '""'} 应用原生倒计时`);
  }
});

// ==================== 覆盖层本地块 ====================

test('本地块：名单排除优先于任何状态（即使 paused/等玩家）', () => {
  for (const status of ['paused', 'member unavailable', 'active', '']) {
    const info = R.getLocalDisplayInfo({
      exclusion: EXCLUSION_REASON.SPECIAL,
      status,
      waitingCount: 1,
      remaining: '01:00:00:00',
    });
    assert.deepEqual(info, {
      text: '这个OC不做',
      title: '该OC被标记为不参与',
      bgColor: 'rgba(201, 42, 42, 1)',
    });
  }
});

test('本地块：member unavailable 显示「等待玩家」，底色沿用约定', () => {
  const info = R.getLocalDisplayInfo({
    exclusion: null,
    status: 'member unavailable',
    waitingCount: 1,
    remaining: '01:00:00:00',
  });
  assert.deepEqual(info, {
    text: '等待玩家',
    title: '有成员暂时无法行动，等待恢复',
    bgColor: '#757947',
  });
});

test('本地块：paused/recruiting/expiring 固定文案与底色', () => {
  const paused = R.getLocalDisplayInfo({ exclusion: null, status: 'paused', waitingCount: 0, remaining: '' });
  assert.deepEqual(paused, {
    text: '现在加入立刻开跑！',
    title: '当前组织犯罪暂停或招募中，加入后立即开始',
    bgColor: 'rgba(98, 163, 98, 1)',
  });
  const recruiting = R.getLocalDisplayInfo({ exclusion: null, status: 'recruiting', waitingCount: 2, remaining: '' });
  assert.equal(recruiting.text, '现在加入立刻开跑！');
  const expiring = R.getLocalDisplayInfo({ exclusion: null, status: 'expiring', waitingCount: 0, remaining: '' });
  assert.deepEqual(expiring, {
    text: '即将过期！建议加入！',
    title: '当前组织犯罪即将过期，建议立即加入',
    bgColor: 'rgba(98, 163, 98, 1)',
  });
});

test('本地块：active 空位数为 0 显示本地结束时间，底色取状态色', () => {
  const info = R.getLocalDisplayInfo({ exclusion: null, status: 'active', waitingCount: 0, remaining: '00:02:00:00' });
  assert.match(info.text, /^结束于 \d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(info.title, '本地结束时间');
  assert.equal(info.bgColor, '#62a362');
});

test('本地块：active 有空位显示空转时间，底色按空转档位', () => {
  // remaining "03:00:00:00"，空位 1 → 空转 2 天 → 黄档
  const info = R.getLocalDisplayInfo({ exclusion: null, status: 'active', waitingCount: 1, remaining: '03:00:00:00' });
  assert.equal(info.text, '空转 2天 00:00:00');
  assert.match(info.title, /剩余空位: 1/);
  assert.equal(info.bgColor, 'rgba(240, 140, 0, 1)', '空转恰 2 天底色为黄');
});

test('本地块：未知状态文案与底色', () => {
  const info = R.getLocalDisplayInfo({ exclusion: null, status: 'weird', waitingCount: 0, remaining: '' });
  assert.deepEqual(info, { text: '未知', title: '', bgColor: '#033649' });
});

// ==================== 时间解析 ====================

test('时间解析：dd:hh:mm:ss → 秒；空转天数负值截为 0', () => {
  assert.equal(R.parseTimeToSeconds('01:12:30:45'), 86400 + 12 * 3600 + 30 * 60 + 45);
  assert.equal(R.parseTimeToSeconds(''), 0);
  assert.equal(R.parseTimeToSeconds('bad'), 0);
  assert.equal(R.getIdleDays('00:00:10:00', 1), 0, '倒计时小于空位时长时空转为 0');
  assert.equal(R.getIdleDays('03:00:00:00', 1), 2);
});

test('时间格式化：招募计时器与兜底文案', () => {
  assert.equal(R.formatRecruitingTimer(3), '03:00:00:00');
  assert.equal(R.calculateIdleTime('', 1), '未知');
  assert.equal(R.calculateIdleTime('bad', 1), '无效时间');
  assert.equal(R.calculateIdleTime('03:12:30:45', 1), '2天 12:30:45');
});
