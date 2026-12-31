'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 纯规则单测的公共加载器：把 src/00-config.js + src/01-rules.js 在受控作用域里
// 求值，只注入 RUNTIME_DATA 与 02-facts 的 DOM 读取桩（纯判定函数不依赖它们）。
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
  // 排班矩阵与排序（规则层二）
  'judgePlanningEffects',
  'getStatusSortWeight',
  'judgeSortGroup',
  'computeCardSortKey',
  'compareCardSortKeys',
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

module.exports = { loadRules };
