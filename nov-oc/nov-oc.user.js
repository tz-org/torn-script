// ==UserScript==
// @name         托恩帮派犯罪简化显示 - Nov专供
// @namespace    http://tampermonkey.net/
// @version      1.6.12
// @description  优化 Torn 派系犯罪卡片的显示效果，替换为简洁单行信息，并新增排序与Join按钮屏蔽功能
// @author       htys Ziyee(Deepseek|Minimax)
// @match        https://www.torn.com/factions.php?step=your*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      cdn.jsdelivr.net
// @updateURL    https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/nov-oc.user.js
// ==/UserScript==

(function () {
  "use strict";

  // ==================== 用户配置 ====================
  const isDebugMode = false; // 调试模式（开启后显示更多日志）
  const isShowOverlay = true; // 是否启用简化覆盖层
  const isUseLevelColor = false; // 是否使用等级原本颜色（false 则使用自定义固定色）

  // 自定义颜色（isUseLevelColor = false 时生效）
  const COLOR_CRIME_NAME_BG = "#777777"; // 蓝灰色背景
  const COLOR_CRIME_NAME_TEXT = "#ffffff"; // 白色文字

  // ==================== DOM 选择器集中配置（兼容 Torn 多版哈希 class）====================
  // 每个值为逗号分隔的选择器列表，同时兼容新旧 class；Torn 更新时只需改这里
  const SEL = {
    jobWrapper:    ".wrapper___oNsT_, .wrapper___QkQL5",          // 岗位槽
    jobTitle:      ".title___cCGsf, .title___d55Wy",              // 岗位名
    successChance: ".successChance___lNDXF, .successChance___GUnnx",
    notOpening:    ".notOpening___AAAAm, .notOpening____hcIm",
    validSlot:     ".validSlot___QOdxL, .validSlot___Qgbiv",      // 有成员的有效槽
    phase:         ".phase___FgYPe, .phase___hNuQ7",
    statusIcon:    ".iconContainer___FDRP9, .iconContainer___Pgf1r",
    panelTitle:    ".panelTitle___aAp8m, .panelTitle____Ko9_",
    levelValue:    ".levelValue___ScVGZ, .levelValue___r5hps",
    timer:         ".title___CHnYN, .title___b7wYN",              // 倒计时
    waitingJoin:   ".waitingJoin___xdWc1, .waitingJoin___nUKtz",  // 可加入空位
    joinButton:    ".joinButton___HsLtQ, .joinButton___HHfqg",
    slotIcon:      ".slotIcon___GXhNz, .slotIcon___WefBk",
    slotBody:      ".slotBody___n3Kla, .slotBody___qy1ah",
    planning:      ".planning___ZQceC, .planning___r8pY3",
    scenario:      ".scenario___H5WJU, .scenario___xSDuk",
    // 失败/成功卡片标记（当前线上哈希见 docs/RULES.md 第 8 节，旧哈希暂留兼容）
    cardFailed:    ".failed___VeCWP, .failed___vUWp4",
    cardSuccess:   ".success___wyM7I, .success___AwcQT",
    tabButton:     ".button___IkaYH, .button___QqDaS",
    tabName:       ".tabName___ETb5E, .tabName___Ri9Gx",
    tabActive:     ".active___T7KUU, .active___ILnLJ",
  };

  // 格式化工具函数
  const formatTime = (num) => String(num).padStart(2, "0");

  // ==================== 规则配置（脚本业务规则的唯一声明处） ====================
  // 阈值、色值、状态表、排除文案、方向提示与 Join 描边色全部集中在这里；
  // 纯判定函数只读本配置与入参，渲染与 applier 只消费结论，
  // 不再各自内联阈值、色值或文案。口径唯一依据：docs/RULES.md。

  const RULES = {
    // 视觉色值。脚本内统一用「黄」（yellow，#f08c00 / rgba(240, 140, 0, 1)），不使用「橙」。
    colors: {
      green: "rgba(98, 163, 98, 1)",
      yellow: "rgba(240, 140, 0, 1)",
      red: "rgba(201, 42, 42, 1)",
      badgeDefault: "rgba(0, 0, 0, 0.75)", // 无 CPR 区间时的角标底色（默认黑）
      joinStroke: { green: "#62a362", yellow: "#f08c00", red: "#ff0000" }, // Join 内包边 2px
      planningRed: "#ff0000", // 排班异常岗位标题红字
    },

    // 空转档位（天）：绿档 <1；黄档 1~2（含 2 天整）；红档 >2
    idleTiers: { yellowFromDays: 1, redFromDays: 2 },
    // 「空转时间过长」提示阈值：空转天数 > 1（对所有未被排除的 OC 生效）
    idleTooLongDays: 1,

    // 提示文案
    hints: {
      excluded: "不参与",
      idleTooLong: "空转时间过长",
      separator: "；",
      cpr: { low: "CPR过低", high: "CPR过高", green: "CPR合适", yellow: "CPR一般" },
    },

    // 排班页签矩阵（docs/RULES.md 9.1）：按当前页签决定排班红字与异常置顶。
    // 未识别的页签（页签尚未识别）按 unknown 行处理。
    planningMatrix: {
      planning: { redText: true, pinTop: true },
      recruiting: { redText: true, pinTop: false },
      unknown: { redText: true, pinTop: false },
      completed: { redText: false, pinTop: false },
    },

    // 排序规则（docs/RULES.md 9.2）。
    // groups：显式分组顺序——排班异常置顶（仅 Planning）→ 等玩家置顶 → 优质 →
    // 普通 → 全红 → 不参与置底 → 限制无成员置底。
    // statusWeights：组内状态权重的显式映射（expiring 1 → paused 2 →
    // recruiting 3 → active 4），未列出的状态（空串、member unavailable、
    // 无法识别）显式归入 other(5)，不写 0 权重、不依赖 || 5 兜底。
    // activeNoSlotValue：同为 active 且无可加入空位时的空转排序值。
    // waitingPlayerStatus：等玩家置顶组的状态值。
    sort: {
      groups: {
        planningAnomaly: 0,
        waitingPlayer: 1,
        good: 2,
        normal: 3,
        allRed: 4,
        bottomSpecial: 5,
        bottomRestriction: 6,
      },
      statusWeights: { expiring: 1, paused: 2, recruiting: 3, active: 4, other: 5 },
      activeNoSlotValue: 9999,
      waitingPlayerStatus: "member unavailable",
    },

    // 名单排除的覆盖层本地块（两种排除原因共用）
    exclusionBlock: { text: "这个OC不做", title: "该OC被标记为不参与" },

    // 六态状态表（未列出的状态按 unknown 处理）。
    // localMode: "fixed" = 本地块按 localText/localTitle/localBg 固定渲染；
    //            "active" = active 专属动态渲染（结束时间 / 空转时间，见 getLocalDisplayInfo）。
    // timer: "native" = 原生倒计时文本；"recruiting" = 空位数 × 24 小时的 dd:hh:mm:ss。
    // 排序组内权重与等玩家置顶组属于排序规则（规则层二），不在此表。
    status: {
      paused: {
        icon: "⏸ 暂停中",
        color: "#757947",
        localMode: "fixed",
        localText: "现在加入立刻开跑！",
        localTitle: "当前组织犯罪暂停或招募中，加入后立即开始",
        localBg: "rgba(98, 163, 98, 1)",
        timer: "native",
      },
      active: {
        icon: "▶ 进行中",
        color: "#62a362",
        localMode: "active",
        timer: "native",
        // localMode 为 "active" 时的动态文案：空位数为 0 → 结束时间；否则 → 空转时间
        endPrefix: "结束于 ",
        endTitle: "本地结束时间",
        idlePrefix: "空转 ",
        idleTitleTemplate: "加入后空转时间 = 倒计时 - 剩余空位数×24小时 (剩余空位: {count})",
      },
      recruiting: {
        icon: "⏹ 招募中",
        color: "#4682b4",
        localMode: "fixed",
        localText: "现在加入立刻开跑！",
        localTitle: "当前组织犯罪暂停或招募中，加入后立即开始",
        localBg: "rgba(98, 163, 98, 1)",
        timer: "recruiting",
      },
      expiring: {
        icon: "⚠︎ 过期中",
        color: "#c92a2a",
        localMode: "fixed",
        localText: "即将过期！建议加入！",
        localTitle: "当前组织犯罪即将过期，建议立即加入",
        localBg: "rgba(98, 163, 98, 1)",
        timer: "native",
      },
      "member unavailable": {
        icon: "⏳︎ 等玩家",
        color: "#757947",
        localMode: "fixed",
        localText: "等待玩家",
        localTitle: "有成员暂时无法行动，等待恢复",
        localBg: "#757947",
        timer: "native",
      },
      unknown: {
        icon: "❓ 未知",
        color: "#033649",
        localMode: "fixed",
        localText: "未知",
        localTitle: "",
        localBg: "#033649",
        timer: "native",
      },
    },
  };

  // 名单排除原因常量（排除判定函数的返回值）
  const EXCLUSION_REASON = {
    SPECIAL: "special", // 不参与名单：无条件排除
    RESTRICTION_NO_MEMBER: "restrictionNoMember", // 限制名单且无真实成员
  };

  // ==================== 纯判定函数（只读 RULES 与入参） ====================

  // /**
  //  * 名称匹配：在候选键集合中做区分大小写的子串匹配，多个命中取最长者。
  //  * @param {string} trimmedTitle - 页面标题（调用方已去首尾空白）
  //  * @param {Iterable<string>} candidates - 四张数据表（OC_NOT_DO、INFLUENCE、
  //  *   CPRRange、RESTRICTION_OC_LIST）的名称键并集；忽略 MANAGER_CARE（ADR-0004）。
  //  * @returns {string|null} 匹配到的标准 OC 名，无命中返回 null
  //  */
  function matchCrimeName(trimmedTitle, candidates) {
    const possibleMatches = [...candidates].filter((key) =>
      trimmedTitle.includes(key),
    );
    if (possibleMatches.length === 0) return null;
    // 返回最长的匹配（避免短字符串误匹配）；长度并列时保持先出现者
    return possibleMatches.reduce((a, b) => (a.length > b.length ? a : b));
  }

  // /**
  //  * 名单排除判定（纯）。
  //  * 「不参与名单」无条件排除；「限制名单」只在无真实成员时排除；
  //  * 找不到 notOpening 容器（缺槽位容器）时保持不排除（沿用 1.6.12 行为）。
  //  * 角标提示、覆盖层提示、Join 按钮禁用、排序四处共用同一结论。
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {object} tables - 数据表（RUNTIME_DATA 形状：OC_NOT_DO / RESTRICTION_OC_LIST 为 Set）
  //  * @param {{hasNotOpening: boolean, hasRealMember: boolean}} slotFacts - 槽位事实
  //  * @returns {string|null} 排除原因：EXCLUSION_REASON.SPECIAL、
  //  *   EXCLUSION_REASON.RESTRICTION_NO_MEMBER、null（未排除）
  //  */
  function judgeExclusion(matchedCrime, tables, slotFacts) {
    if (!matchedCrime) return null;
    if (tables.OC_NOT_DO.has(matchedCrime)) return EXCLUSION_REASON.SPECIAL;
    if (!tables.RESTRICTION_OC_LIST.has(matchedCrime)) return null;
    if (!slotFacts.hasNotOpening) return null;
    return slotFacts.hasRealMember
      ? null
      : EXCLUSION_REASON.RESTRICTION_NO_MEMBER;
  }

  // /**
  //  * CPR 归类（纯）：玩家 CPR 相对 CPR 区间的位置。
  //  * 绿区有效且命中 → green；否则黄区有效且命中 → yellow；否则 → red
  //  * （绿、黄区间重叠时绿优先）。读不到 CPR（缺失 / 非数字 / NaN）按 red 处理
  //  * 且不给出方向提示。
  //  * @param {number|null} playerCPR - 玩家 CPR 整数；null 表示读不到
  //  * @param {{greenRange: [number, number], yellowRange: [number, number]}} range - CPR 区间
  //  * @returns {{playerCPR: number|null, status: string, direction: string|null, belowGreenMin: boolean}}
  //  *   direction：low（低于黄区下限）/ high（高于绿区上限）/ null（区间内或读不到），
  //  *   沿用提示优先级「过低 → 过高 → 合适 → 一般」。
  //  */
  function classifyCprValue(playerCPR, range) {
    const readable = playerCPR !== null && Number.isFinite(playerCPR);
    if (!readable) {
      return {
        playerCPR: null,
        status: "red",
        direction: null,
        belowGreenMin: false,
      };
    }

    const [greenMin, greenMax] = range.greenRange;
    const [yellowMin, yellowMax] = range.yellowRange;
    const inGreen =
      greenMin <= greenMax && playerCPR >= greenMin && playerCPR <= greenMax;
    const inYellow =
      yellowMin <= yellowMax && playerCPR >= yellowMin && playerCPR <= yellowMax;

    return {
      playerCPR,
      status: inGreen ? "green" : inYellow ? "yellow" : "red",
      direction:
        playerCPR < yellowMin ? "low" : playerCPR > greenMax ? "high" : null,
      belowGreenMin: playerCPR < greenMin,
    };
  }

  // /**
  //  * CPR 方向提示（纯）。方向优先于状态：yellow 状态也可能得到「CPR过高」
  //  * （黄区上限高于绿区上限时）。读不到 CPR 时无提示。
  //  * @param {Object|null} cpr - classifyCprValue 的归类结果
  //  * @returns {string|null} 提示文本，无提示返回 null
  //  */
  function getCprHint(cpr) {
    if (!cpr || cpr.playerCPR === null) return null;
    if (cpr.direction === "low") return RULES.hints.cpr.low;
    if (cpr.direction === "high") return RULES.hints.cpr.high;
    if (cpr.status === "green") return RULES.hints.cpr.green;
    if (cpr.status === "yellow") return RULES.hints.cpr.yellow;
    return null;
  }

  // /**
  //  * Join 按钮禁用判定——CPR 部分（纯）。
  //  * 仅「red 且读不到 CPR」或「red 且低于绿区下限」禁用；
  //  * red 且高于绿区上限不禁用；无区间定义 / 非 red 不禁用。
  //  * @param {Object|null} cpr - classifyCprValue 的归类结果（null = 无区间定义）
  //  * @returns {boolean} 是否禁用
  //  */
  function shouldDisableJoinForCpr(cpr) {
    if (!cpr || cpr.status !== "red") return false;
    if (cpr.playerCPR === null) return true; // CPR 数据缺失
    return cpr.belowGreenMin;
  }

  // /**
  //  * Join 按钮禁用判定——组合名单排除与 CPR。
  //  * 名单排除（不参与名单 / 限制名单无成员）对禁用具有最终决定权。
  //  * @param {string|null} exclusion - judgeExclusion 的排除结论
  //  * @param {Object|null} cpr - classifyCprValue 的归类结果
  //  * @returns {boolean} 是否禁用
  //  */
  function shouldDisableJoin(exclusion, cpr) {
    if (exclusion) return true;
    return shouldDisableJoinForCpr(cpr);
  }

  // /**
  //  * 空转档位（纯）：绿档 <1天、黄档 1~2天（含 2 天整）、红档 >2天。
  //  * @param {number} idleDays - 空转天数
  //  * @returns {string} "green" | "yellow" | "red"
  //  */
  function getIdleTier(idleDays) {
    if (idleDays < RULES.idleTiers.yellowFromDays) return "green";
    if (idleDays <= RULES.idleTiers.redFromDays) return "yellow";
    return "red";
  }

  // /**
  //  * 空转档位对应的颜色（纯）。
  //  * @param {number} idleDays - 空转天数
  //  * @returns {string} 颜色值
  //  */
  function getIdleColor(idleDays) {
    return RULES.colors[getIdleTier(idleDays)];
  }

  // 档位劣化排序：green < yellow < red（Join 描边「取较差一档」用）
  const TIER_RANK = { green: 0, yellow: 1, red: 2 };

  // /**
  //  * Join 按钮内包边样式（纯）：按「CPR 状态 × 空转档位取较差一档」着色，
  //  * 与按钮是否被禁用（脚本禁用或游戏原生禁用）无关；无区间定义 → 无描边。
  //  * 黄区且空转 <1天、或空转恰为 2天 → 黄边（#f08c00）。
  //  * @param {string|null} cprStatus - CPR 状态（green/yellow/red/null）
  //  * @param {number} idleDays - 空转天数
  //  * @returns {string} boxShadow 样式字符串，无描边返回空字符串
  //  */
  function getBoxShadowStyle(cprStatus, idleDays) {
    const cprRank = TIER_RANK[cprStatus];
    if (cprRank === undefined) return "";
    const idleTier = getIdleTier(idleDays);
    const tier = cprRank >= TIER_RANK[idleTier] ? cprStatus : idleTier;
    return `inset 0 0 0 2px ${RULES.colors.joinStroke[tier]}`;
  }

  // /**
  //  * 角标底色（纯）：按 CPR 状态着色；无区间定义 → 默认黑。
  //  * 底色不因名单排除而变红。
  //  * @param {string|null} cprStatus - CPR 状态
  //  * @returns {string} 颜色值
  //  */
  function getBadgeBackgroundColor(cprStatus) {
    if (cprStatus === "green" || cprStatus === "yellow" || cprStatus === "red") {
      return RULES.colors[cprStatus];
    }
    return RULES.colors.badgeDefault;
  }

  // /**
  //  * 岗位提示文案拼接（纯）：被排除时固定「不参与」；
  //  * 否则先取 CPR 提示，同时空转过长则拼为「CPR提示；空转时间过长」；
  //  * 无 CPR 提示时单写「空转时间过长」；无任何提示返回 null（不设 title）。
  //  * @param {{exclusion: string|null, cprHint: string|null, idleTooLong: boolean}} facts
  //  * @returns {string|null} 提示文案
  //  */
  function composeSlotHint({ exclusion, cprHint, idleTooLong }) {
    if (exclusion) return RULES.hints.excluded;
    const parts = [];
    if (cprHint) parts.push(cprHint);
    if (idleTooLong) parts.push(RULES.hints.idleTooLong);
    return parts.length > 0 ? parts.join(RULES.hints.separator) : null;
  }

  // /**
  //  * 状态元信息（纯）：按六态状态表取值，未列出的状态按 unknown 处理。
  //  * @param {string} status - 状态（卡片状态图标 aria-label）
  //  * @returns {object} RULES.status 表项
  //  */
  function getStatusMeta(status) {
    return RULES.status[status] || RULES.status.unknown;
  }

  // /**
  //  * 覆盖层本地块显示信息（纯）。
  //  * 名单排除的本地块优先级高于任何状态（即使 paused/等玩家也显示「这个OC不做」）；
  //  * active 按空位数动态渲染：空位数为 0 显示本地结束时间，否则显示空转时间，
  //  * 底色分别取状态色 / 空转档位色。
  //  * @param {{exclusion: string|null, status: string, waitingCount: number, remaining: string}} facts
  //  * @returns {{text: string, title: string, bgColor: string}}
  //  */
  function getLocalDisplayInfo({ exclusion, status, waitingCount, remaining }) {
    if (exclusion) {
      return {
        text: RULES.exclusionBlock.text,
        title: RULES.exclusionBlock.title,
        bgColor: RULES.colors.red,
      };
    }

    const meta = getStatusMeta(status);
    if (meta.localMode === "active") {
      if (waitingCount === 0) {
        return {
          text: meta.endPrefix + calcLocalTime(remaining),
          title: meta.endTitle,
          bgColor: meta.color,
        };
      }
      const idleDays = getIdleDays(remaining, waitingCount);
      return {
        text: meta.idlePrefix + calculateIdleTime(remaining, waitingCount),
        title: meta.idleTitleTemplate.replace("{count}", waitingCount),
        bgColor: getIdleColor(idleDays),
      };
    }
    return { text: meta.localText, title: meta.localTitle, bgColor: meta.localBg };
  }

  // ==================== 排班矩阵与排序（纯） ====================

  // /**
  //  * 排班页签效果（纯）：按排班页签矩阵取当前页签的红字与置顶结论。
  //  * Planning 红字且置顶；Recruiting/Unknown（含未识别页签）红字不置顶；
  //  * Completed 两者皆不做。
  //  * @param {string} currentTab - 当前页签（getCurrentTab 的返回值）
  //  * @returns {{redText: boolean, pinTop: boolean}} 矩阵行结论
  //  */
  function judgePlanningEffects(currentTab) {
    const row = RULES.planningMatrix[currentTab];
    return row || RULES.planningMatrix.unknown;
  }

  // /**
  //  * 组内状态权重（纯）：显式映射 expiring(1) → paused(2) → recruiting(3) →
  //  * active(4)；空串、member unavailable 与无法识别的状态显式归入 other(5)，
  //  * 不写 0 权重、不依赖 || 5 兜底。
  //  * @param {string} status - 卡片状态
  //  * @returns {number} 组内状态权重
  //  */
  function getStatusSortWeight(status) {
    const weight = RULES.sort.statusWeights[status];
    return weight === undefined ? RULES.sort.statusWeights.other : weight;
  }

  // /**
  //  * 排序分组判定（纯）。判定优先级：排班异常置顶 > 排除名单置底 >
  //  * 等玩家置顶 > 正常 CPR 分组——异常卡永远最前；排除名单卡即使同时
  //  * 等玩家也置底；等玩家卡（非排除、非异常）排在优质组之前。
  //  * @param {{planningTop: boolean, exclusion: string|null, status: string,
  //  *   joinableCprStatuses: Array<string|null>}} facts - 卡片排序事实
  //  *   （planningTop 已含页签矩阵的 pinTop 结论；joinableCprStatuses 为
  //  *   可加入且 label 可判定岗位的 CPR 状态数组）
  //  * @returns {string} RULES.sort.groups 的分组键
  //  */
  function judgeSortGroup(facts) {
    if (facts.planningTop) return "planningAnomaly";
    if (facts.exclusion === EXCLUSION_REASON.SPECIAL) return "bottomSpecial";
    if (facts.exclusion === EXCLUSION_REASON.RESTRICTION_NO_MEMBER) {
      return "bottomRestriction";
    }
    if (facts.status === RULES.sort.waitingPlayerStatus) return "waitingPlayer";
    if (facts.joinableCprStatuses.length === 0) return "normal";
    if (
      facts.joinableCprStatuses.some((s) => s === "green" || s === "yellow")
    ) {
      return "good";
    }
    if (facts.joinableCprStatuses.every((s) => s === "red")) return "allRed";
    return "normal";
  }

  // /**
  //  * 卡片排序键（纯）：由排序事实计算，每卡每轮只算一次；
  //  * 比较阶段只消费排序键，不得重算或读 DOM。
  //  * @param {{planningTop: boolean, exclusion: string|null, status: string,
  //  *   joinableCprStatuses: Array<string|null>, waitingCount: number,
  //  *   idleDays: number}} facts - 卡片排序事实
  //  * @returns {{group: string, groupOrder: number, statusWeight: number,
  //  *   activeIdleDays: number|null}} 排序键；activeIdleDays 仅 active 有值
  //  */
  function computeCardSortKey(facts) {
    const group = judgeSortGroup(facts);
    return {
      group,
      groupOrder: RULES.sort.groups[group],
      statusWeight: getStatusSortWeight(facts.status),
      activeIdleDays:
        facts.status === "active"
          ? facts.waitingCount > 0
            ? facts.idleDays
            : RULES.sort.activeNoSlotValue
          : null,
    };
  }

  // /**
  //  * 排序键比较（纯）：组序 → 组内状态权重 → active 空转天数升序；
  //  * 其余相同返回 0，交由稳定排序保持原相对顺序（同分保序）。
  //  * @param {object} a - computeCardSortKey 的排序键
  //  * @param {object} b - computeCardSortKey 的排序键
  //  * @returns {number} 比较结果
  //  */
  function compareCardSortKeys(a, b) {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.statusWeight !== b.statusWeight) return a.statusWeight - b.statusWeight;
    if (
      a.activeIdleDays !== null &&
      b.activeIdleDays !== null &&
      a.activeIdleDays !== b.activeIdleDays
    ) {
      return a.activeIdleDays - b.activeIdleDays;
    }
    return 0;
  }

  // ==================== 时间解析与格式化（纯） ====================

  // /**
  //  * 将 "dd:hh:mm:ss" 格式的时间字符串转换为总秒数
  //  * @param {string} timeText - 时间字符串，如 "01:12:30:45"
  //  * @returns {number} 总秒数
  //  */
  function parseTimeToSeconds(timeText) {
    if (!timeText) return 0;
    const parts = timeText.split(":").map(Number);
    if (parts.length !== 4) return 0;
    const [dd, hh, mm, ss] = parts;
    return dd * 86400 + hh * 3600 + mm * 60 + ss;
  }

  // /**
  //  * 计算加入后的空转天数：max(0, 倒计时秒数 − 空位数 × 24 小时) / 86400
  //  * @param {string} remaining - 剩余时间字符串
  //  * @param {number} waitingCount - 剩余空位数
  //  * @returns {number} 空转天数（浮点数）
  //  */
  function getIdleDays(remaining, waitingCount) {
    const totalSeconds = parseTimeToSeconds(remaining);
    const occupiedSeconds = waitingCount * 86400;
    let idleSeconds = totalSeconds - occupiedSeconds;
    if (idleSeconds < 0) idleSeconds = 0;
    return idleSeconds / 86400;
  }

  // /**
  //  * 计算加入后的空转时间（格式化字符串）
  //  * @param {string} timeText - 剩余时间字符串
  //  * @param {number} waitingCount - 剩余空位数
  //  * @returns {string} 格式化后的空转时间，如 "1天 12:30:45"
  //  */
  function calculateIdleTime(timeText, waitingCount) {
    if (!timeText || timeText === "") return "未知";
    const parts = timeText.split(":").map(Number);
    if (parts.length !== 4) return "无效时间";
    const [dd, hh, mm, ss] = parts;
    const totalSeconds = dd * 86400 + hh * 3600 + mm * 60 + ss;
    const occupiedSeconds = waitingCount * 86400;
    let idleSeconds = totalSeconds - occupiedSeconds;
    if (idleSeconds < 0) idleSeconds = 0;

    const days = Math.floor(idleSeconds / 86400);
    const hours = Math.floor((idleSeconds % 86400) / 3600);
    const minutes = Math.floor((idleSeconds % 3600) / 60);
    const seconds = idleSeconds % 60;

    const format = (num) => num.toString().padStart(2, "0");
    return `${days}天 ${format(hours)}:${format(minutes)}:${format(seconds)}`;
  }

  // /**
  //  * 计算本地结束时间（基于剩余时间）
  //  * @param {string} text - 剩余时间字符串
  //  * @returns {string} 格式化后的本地时间，如 "12-31 23:59"
  //  */
  function calcLocalTime(text) {
    if (!text || text === "") return "未知";
    const parts = text.split(":").map(Number);
    if (parts.length !== 4) return "无效时间";
    const [dd, hh, mm, ss] = parts;
    const totalSeconds = dd * 86400 + hh * 3600 + mm * 60 + ss;
    const end = new Date(Date.now() + totalSeconds * 1000);

    const month = String(end.getMonth() + 1).padStart(2, "0");
    const day = String(end.getDate()).padStart(2, "0");
    const hour = String(end.getHours()).padStart(2, "0");
    const minute = String(end.getMinutes()).padStart(2, "0");

    return `${month}-${day} ${hour}:${minute}`;
  }

  // /**
  //  * 格式化招募状态的计时器（显示空位总天数）
  //  * @param {number} waitingCount - 剩余空位数
  //  * @returns {string} 格式化后的时间字符串
  //  */
  function formatRecruitingTimer(waitingCount) {
    const totalSeconds = waitingCount * 86400;
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${formatTime(days)}:${formatTime(hours)}:${formatTime(minutes)}:${formatTime(seconds)}`;
  }

  // ==================== 规则层 DOM 适配（读事实 + 委派纯函数） ====================

  // /**
  //  * 根据页面显示名模糊匹配标准 OC 名（取最长匹配）。
  //  * 候选集取四张表的键并集：OC_NOT_DO、INFLUENCE、CPRRange、RESTRICTION_OC_LIST；
  //  * 名单类 OC 常常没有 INFLUENCE 权重数据，若只用 INFLUENCE 作候选会漏判。
  //  * 忽略 MANAGER_CARE（管理员模式已随 ADR-0004 移除）。
  //  * @param {string} inputName - 原始犯罪名称（页面标题）
  //  * @returns {string|null} 匹配到的标准 OC 名，若无匹配则返回 null
  //  */
  function findMatchingCrimeName(inputName) {
    const candidates = new Set();
    Object.keys(RUNTIME_DATA.INFLUENCE).forEach((k) => candidates.add(k));
    Object.keys(RUNTIME_DATA.CPRRange).forEach((k) => candidates.add(k));
    RUNTIME_DATA.OC_NOT_DO.forEach((k) => candidates.add(k));
    RUNTIME_DATA.RESTRICTION_OC_LIST.forEach((k) => candidates.add(k));
    const matched = matchCrimeName(inputName, candidates);
    if (!matched && isDebugMode)
      console.warn(`No matching crime found for "${inputName}"`);
    return matched;
  }

  // /**
  //  * 判定 OC 是否被名单排除（DOM 适配：读槽位事实后委派 judgeExclusion）。
  //  * @param {Element} card - 犯罪卡片元素（判定限制名单成员数时使用）
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @returns {string|null} 排除原因：EXCLUSION_REASON.SPECIAL、
  //  *   EXCLUSION_REASON.RESTRICTION_NO_MEMBER、null（未排除）
  //  */
  function isExcludedOC(card, matchedCrime) {
    const notOpening = card ? card.querySelector(SEL.notOpening) : null;
    return judgeExclusion(matchedCrime, RUNTIME_DATA, {
      hasNotOpening: notOpening !== null,
      hasRealMember: notOpening
        ? notOpening.querySelectorAll(SEL.validSlot).length > 0
        : false,
    });
  }

  // /**
  //  * 获取指定标准 OC 名和岗位的权重值
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {string} jobName - 岗位名称
  //  * @returns {number|null} 权重值（浮点数），若无数据返回 null
  //  */
  function getInfluenceFor(matchedCrime, jobName) {
    if (!matchedCrime) return null;
    if (!RUNTIME_DATA.INFLUENCE[matchedCrime]) {
      if (isDebugMode) console.warn(`Crime "${matchedCrime}" not found`);
      return null;
    }
    if (RUNTIME_DATA.INFLUENCE[matchedCrime][jobName] === undefined) {
      if (isDebugMode)
        console.warn(`Job "${jobName}" not found in crime "${matchedCrime}"`);
      return null;
    }
    return RUNTIME_DATA.INFLUENCE[matchedCrime][jobName];
  }

  // /**
  //  * 获取指定标准 OC 名和岗位的 CPR 范围
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {string} jobName - 岗位名称
  //  * @returns {Object|null} { greenRange: [min,max], yellowRange: [min,max] } 或 null
  //  */
  function getCPRRangeFor(matchedCrime, jobName) {
    if (!matchedCrime) return null;
    if (!RUNTIME_DATA.CPRRange[matchedCrime]) {
      if (isDebugMode)
        console.warn(`CPR Range for crime "${matchedCrime}" not found`);
      return null;
    }
    if (RUNTIME_DATA.CPRRange[matchedCrime][jobName] === undefined) {
      if (isDebugMode)
        console.warn(
          `CPR Range for job "${jobName}" not found in crime "${matchedCrime}"`,
        );
      return null;
    }
    return RUNTIME_DATA.CPRRange[matchedCrime][jobName];
  }

  // /**
  //  * 归类玩家 CPR 与建议范围的相对位置（DOM 适配：读 CPR 后委派 classifyCprValue）。
  //  * 角标颜色、悬浮提示、按钮禁用共用这一份归类，避免规则分叉。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {string} jobName - 岗位名称
  //  * @returns {{playerCPR: number|null, status: string, direction: string|null, belowGreenMin: boolean}|null}
  //  *   null 表示该犯罪/岗位没有 CPR 范围定义
  //  */
  function classifyCPR(card, matchedCrime, jobName) {
    const range = getCPRRangeFor(matchedCrime, jobName);
    if (!range) return null;
    return classifyCprValue(getPlayerCPR(card, jobName), range);
  }

  // /**
  //  * 检查玩家的 CPR 是否符合建议范围
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {string} jobName - 岗位名称
  //  * @returns {string|null} 'green'|'yellow'|'red' 或 null（无范围定义）
  //  */
  function checkCPRRangeStatus(card, matchedCrime, jobName) {
    const cpr = classifyCPR(card, matchedCrime, jobName);
    return cpr ? cpr.status : null;
  }

  // /**
  //  * 获取岗位状态说明文本（DOM 适配：委派 composeSlotHint）。
  //  * 仅对 OC_NOT_DO、RESTRICTION_OC_LIST 和 CPRRange 中的 OC 生效。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @param {string} jobName - 岗位名称
  //  * @returns {string|null} 状态说明或null（不显示提示）
  //  */
  function getJobStatusInfo(card, matchedCrime, jobName) {
    const exclusion = isExcludedOC(card, matchedCrime);
    const cprHint = getCprHint(classifyCPR(card, matchedCrime, jobName));
    // 空转时间过长检查（对所有 OC 生效，除被名单排除的外）
    const idleInfo = getIdleInfo(card);
    const idleTooLong =
      !exclusion &&
      idleInfo !== null &&
      idleInfo.idleDays > RULES.idleTooLongDays;
    return composeSlotHint({ exclusion, cprHint, idleTooLong });
  }

  // /**
  //  * 清除本脚本设置过的按钮 title：只处理带 data-oc-title 标记的按钮，
  //  * 不碰游戏或其他脚本设置的 title。
  //  * @param {Element} btn - Join 按钮元素
  //  */
  function clearOwnTitle(btn) {
    if (btn.dataset.ocTitle !== undefined) {
      btn.removeAttribute("title");
      delete btn.dataset.ocTitle;
    }
  }

  // /**
  //  * 应用自定义颜色到覆盖层
  //  * @param {Object} o - 覆盖层元素对象 { statusEl, timerEl, localEl, nameEl, levelEl }
  //  */
  function applyCustomColorToOverlay(o) {
    const customBg = COLOR_CRIME_NAME_BG;
    const customText = COLOR_CRIME_NAME_TEXT;
    o.statusEl.style.backgroundColor = customBg;
    o.statusEl.style.color = customText;
    o.timerEl.style.backgroundColor = customBg;
    o.timerEl.style.color = customText;
    o.nameEl.style.backgroundColor = customBg;
    o.nameEl.style.color = customText;
    o.levelEl.style.backgroundColor = customBg;
    o.levelEl.style.color = customText;
  }

  // ==================== 状态判断 ====================

  // /**
  //  * 状态对应的图标文字（按六态状态表）
  //  * @param {string} status - 状态
  //  * @returns {string} 带图标的文字
  //  */
  function statusIcon(status) {
    return getStatusMeta(status).icon;
  }

  // /**
  //  * 状态对应的背景色（按六态状态表）
  //  * @param {string} status - 状态
  //  * @returns {string} 颜色值
  //  */
  function statusColor(status) {
    return getStatusMeta(status).color;
  }

  // /**
  //  * 检查 OC 是否存在"无planning有玩家"的排班异常岗位（DOM 适配，不读页签）。
  //  * 是否红字 / 是否置顶由排班页签矩阵 judgePlanningEffects 按当前页签决定：
  //  * Planning 置顶；Recruiting/Unknown 红字不置顶；Completed 两者皆不做。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {boolean} true 表示存在排班异常岗位
  //  */
  function hasPlanningAnomalySlots(card) {
    const wrappers = card.querySelectorAll(
      SEL.jobWrapper,
    );

    for (const wrapper of wrappers) {
      const slotIcon = wrapper.querySelector(
        SEL.slotIcon,
      );
      const slotBody = wrapper.querySelector(
        SEL.slotBody,
      );

      if (!slotIcon || !slotBody) continue;

      const hasPlanning =
        slotIcon.querySelector(SEL.planning) !== null;
      const hasValidSlot =
        slotBody.matches(SEL.validSlot);

      if (!hasPlanning && hasValidSlot) {
        return true;
      }
    }
    return false;
  }

  // ==================== DOM 事实读取 ====================

  // /**
  //  * 获取玩家在指定岗位的 CPR（成功率）数值
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string} jobName - 岗位名称
  //  * @returns {number|null} 成功率（整数）；缺失 / 非数字 / NaN 统一返回 null（读不到 CPR）
  //  */
  function getPlayerCPR(card, jobName) {
    const jobElements = card.querySelectorAll(
      SEL.jobWrapper,
    );
    for (const element of jobElements) {
      const jobTitleEl = element.querySelector(
        SEL.jobTitle,
      );
      if (jobTitleEl && jobTitleEl.textContent.trim() === jobName) {
        const successChanceEl = element.querySelector(
          SEL.successChance,
        );
        if (successChanceEl) {
          const cpr = parseInt(successChanceEl.textContent.trim(), 10);
          return Number.isFinite(cpr) ? cpr : null;
        }
        break;
      }
    }
    return null;
  }

  // /**
  //  * 获取空转信息
  //  * 空位数一律取可加入槽位数（显式 joinable 过滤），不再用「全卡
  //  * waitingJoin 计数」另算（单容器不变量下两者重合，见 readSlots 注释）。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Object|null} { idleDays: number, waitingCount: number }
  //  */
  function getIdleInfo(card) {
    const timerEl = card.querySelector(SEL.timer);
    const remaining = timerEl ? timerEl.textContent.trim() : "";
    if (!remaining) return null;
    const waitingCount = readJoinableSlots(card).length;

    const idleDays = getIdleDays(remaining, waitingCount);
    return { idleDays, waitingCount };
  }

  // /**
  //  * 获取卡片当前状态
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {string} 状态字符串（paused/active/recruiting/expiring/member unavailable/空字符串）
  //  */
  function getStatus(card) {
    const phase = card.querySelector(SEL.phase);
    if (!phase) return "";
    const icon = phase.querySelector(
      SEL.statusIcon,
    );
    if (icon) return icon.getAttribute("aria-label");
    return "";
  }

  // ==================== 槽位读取原语 ====================
  // /**
  //  * 读取卡片的全部槽位上下文——渲染层唯一的槽位 DOM 读取入口。
  //  * 槽位 = notOpening 容器的直接子元素（岗位 wrapper）；可加入空位 = 带
  //  * waitingJoin 类的槽位。Torn DOM 结构不变量（已在快照夹具验证：92 槽位
  //  * 全部是 notOpening 直接子元素、53 个 waitingJoin 全部是槽位自身、每卡
  //  * 恰好一个 notOpening 容器）：「全量槽位」（角标用）与「可加入槽位」
  //  * （高亮/禁用/排序用）是同一份列表的两个视图，只由 joinable 显式字段
  //  * 区分，不再各自隐式查询。Torn 改版（哈希 class 失效）时只需修这里
  //  * 一处读取逻辑。
  //  * 注：原实现角标只遍历第一个 notOpening 容器，其余三处全卡查询
  //  * waitingJoin；单容器不变量下两者重合，统一取全卡范围（否则多容器
  //  * 场景无法同时满足两侧原语义）。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Array<{slot: Element, joinBtn: Element|null, jobName: string|null, joinable: boolean}>}
  //  *   jobName 为槽位标题文本（元素缺失时为 null，空串原样保留）
  //  */
  function readSlots(card) {
    const slots = [];
    for (const container of card.querySelectorAll(SEL.notOpening)) {
      for (const slot of container.children) {
        slots.push({
          slot,
          joinBtn: slot.querySelector(SEL.joinButton),
          jobName:
            slot.querySelector(SEL.jobTitle)?.textContent.trim() ?? null,
          joinable: slot.matches(SEL.waitingJoin),
        });
      }
    }
    return slots;
  }

  // 可加入槽位视图：高亮/禁用/排序共用同一显式过滤口径。
  const readJoinableSlots = (card) =>
    readSlots(card).filter((s) => s.joinable);

  // /**
  //  * 检查当前OC页签状态
  //  * @returns {string} 当前激活的页签：'recruiting' | 'planning' | 'completed' | 'unknown'
  //  */
  function getCurrentTab() {
    const buttons = document.querySelectorAll(SEL.tabButton);
    for (const btn of buttons) {
      if (btn.matches(SEL.tabActive)) {
        const tabName = btn.querySelector(SEL.tabName);
        if (tabName) {
          const text = tabName.textContent.trim().toLowerCase();
          if (text.includes("recruiting")) return "recruiting";
          if (text.includes("planning")) return "planning";
          if (text.includes("completed")) return "completed";
        }
      }
    }
    return "unknown";
  }

  // ==================== 远程数据源配置（jsDelivr 镜像） ====================
  const DATA_CONFIG = {
    url: "https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json",
    cacheHours: 1, // 缓存时间（小时），改为1小时同步一次
  };

  // ==================== 表注册表（四张数据表的单一声明源） ====================
  // 每张表的 key、存储默认值只在此声明一次；拉取汇总、校验、存储、加载读取、
  // 失败检查、默认值兜底全部按本注册表泛化循环。
  // 存储形状由 default 描述：数组 = 名单表（运行时转 Set），对象 = 映射表
  // （运行时原样使用），代码里不再有形状分支。
  // gatesDefault：参与「是否完全没有远程数据」的兜底判定。沿用既有口径——
  // 只看 OC_NOT_DO / INFLUENCE / CPRRange 三张主数据表，全空时把全部表重置为
  // 各自 default（含名单表），判定集合不随泛化改变。
  // MANAGER_CARE 随管理员模式移除（ADR-0004）：不再注册、不再读取旧 GM 键
  // novoc_MANAGER_CARE；旧制品多出的键在校验时被忽略。
  const TABLES = [
    {
      key: "OC_NOT_DO", // 始终置底的特殊OC
      default: [],
      gatesDefault: true,
    },
    {
      key: "INFLUENCE",
      default: {},
      gatesDefault: true,
    },
    {
      key: "CPRRange",
      default: {},
      gatesDefault: true,
    },
    {
      key: "RESTRICTION_OC_LIST", // 动态限制OC（无成员时置底）
      default: [],
    },
  ];

  // GM 存储键约定：表数据为 novoc_<key>。
  const tableStorageKey = (table) => `novoc_${table.key}`;

  // 表形状问询：名单表（default 为数组）运行时为 Set，映射表运行时为对象。
  const isListTable = (table) => Array.isArray(table.default);

  // 表数据条目数：运行时 Set 取 size，原始数组（fetch 侧）取 length，映射表取 keys。
  const tableCount = (table, value) =>
    isListTable(table)
      ? value.size ?? value.length
      : Object.keys(value).length;

  const GM_STORAGE_KEYS = {
    ...Object.fromEntries(TABLES.map((t) => [t.key, tableStorageKey(t)])),
    LAST_UPDATE: "novoc_LAST_UPDATE",
  };

  // ==================== 数据变量（运行时赋值，按表注册表初始化） ====================
  const RUNTIME_DATA = Object.fromEntries(
    TABLES.map((t) => [t.key, isListTable(t) ? new Set() : {}]),
  );

  // ==================== 默认数据 ====================
  // 各表默认值内联在 TABLES 注册表的 default 字段中（拉取失败/缓存缺失时兜底）。

  // ==================== 数据层接口：拉取 ====================
  // 单次 GET 数据制品（附时间戳防缓存），返回解析后的整包对象；HTTP 失败或
  // 响应非 JSON 时 reject，不触碰存储。
  function fetchRemoteData() {
    const url = `${DATA_CONFIG.url}?t=${Date.now()}`;
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: "GET",
        url: url,
        responseType: "text", // 强制设置为 text，避免 arraybuffer 问题
        onload: function (response) {
          if (response.status < 200 || response.status >= 300) {
            reject(new Error(`HTTP ${response.status}`));
            return;
          }
          try {
            resolve(JSON.parse(response.responseText));
          } catch (e) {
            reject(new Error("Failed to parse response"));
          }
        },
        onerror: function (error) {
          reject(new Error(`HTTP ${error.status || "request failed"}`));
        },
      });
    });
  }

  // ==================== 数据层接口：校验 ====================
  // 先校验全部必需表的形状再放行：任一表缺失或形状非法即整包拒绝（抛错），
  // 绝不允许只写入一半新数据。制品多出的键（如旧制品的 MANAGER_CARE）被忽略。
  // 返回 [{ table, data }]，供存储接口整包写入。
  function validatePayload(payload) {
    if (
      payload === null ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    ) {
      throw new Error("Invalid payload");
    }
    return TABLES.map((table) => {
      const data = payload[table.key];
      if (!isValidTableData(table, data)) {
        throw new Error(`Invalid table data: ${table.key}`);
      }
      return { table, data };
    });
  }

  function isValidTableData(table, data) {
    if (isListTable(table)) return Array.isArray(data);
    return data !== null && typeof data === "object" && !Array.isArray(data);
  }

  // ==================== 数据层接口：存储 ====================
  // 只接受校验通过的整包数据：逐表写入 GM 存储，最后刷新 novoc_LAST_UPDATE。
  // 拉取/校验失败时不会调用本接口，旧缓存与旧时间戳原样保留。
  function storePayload(stored) {
    for (const { table, data } of stored) {
      GM_setValue(tableStorageKey(table), data);
    }
    GM_setValue(GM_STORAGE_KEYS.LAST_UPDATE, Date.now());
  }

  // 拉取 + 校验 + 存储的同步编排：任何一步失败都抛错，由调用方决定提示文案。
  async function fetchAllData() {
    if (isDebugMode) console.log("[数据] 开始获取远程数据...");

    try {
      const payload = await fetchRemoteData();
      const stored = validatePayload(payload);
      storePayload(stored);

      if (isDebugMode) {
        console.log(`[数据] 数据获取成功!`);
        for (const { table, data } of stored) {
          console.log(
            `[数据]   - ${table.key}: ${tableCount(table, data)} ${
              isListTable(table) ? "条" : "个OC"
            }`,
          );
        }
        console.log(`[数据]   - 更新时间: ${new Date().toLocaleString()}`);
      }
    } catch (error) {
      console.error("[数据] 数据获取失败:", error);
      throw error;
    }
  }

  // ==================== 数据层接口：加载 ====================
  // 从 GM 存储读取各表并做形状转换：名单表（default 为数组）运行时转 Set，
  // 映射表原样使用，缺失时用声明默认值。只读 TABLES 注册表内声明的键，
  // 旧 GM 键（如 novoc_MANAGER_CARE）不再读取。
  function loadDataFromStorage() {
    for (const table of TABLES) {
      const data = GM_getValue(tableStorageKey(table), null);
      RUNTIME_DATA[table.key] = isListTable(table)
        ? new Set(data || table.default)
        : data || table.default;
    }

    // 如果没有远程数据，使用默认数据
    applyDefaultData();

    const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);

    const lastUpdateStr = lastUpdate
      ? new Date(lastUpdate).toLocaleString()
      : "从未更新";
    const agoStr = lastUpdate ? getTimeAgo(lastUpdate) : "";

    if (isDebugMode) {
      console.log("[数据] 从存储加载数据:");
      for (const table of TABLES) {
        const value = RUNTIME_DATA[table.key];
        console.log(
          `[数据]   - ${table.key}: ${tableCount(table, value)} ${
            isListTable(table) ? "条" : "个OC"
          }`,
        );
      }
      console.log(`[数据]   - 上次更新: ${lastUpdateStr} (${agoStr})`);
    }
  }

  // ==================== 数据层接口：空默认值 ====================
  // 兜底判定沿用既有口径：只看参与判定的三张主数据表（gatesDefault）是否全空。
  function applyDefaultData() {
    const isEmpty = (table) => {
      const value = RUNTIME_DATA[table.key];
      return isListTable(table)
        ? value.size === 0
        : !value || Object.keys(value).length === 0;
    };
    const noRemoteData = TABLES.filter((t) => t.gatesDefault).every(isEmpty);

    if (noRemoteData) {
      if (isDebugMode) console.log("[数据] 远程数据为空，使用脚本内置默认数据");
      for (const table of TABLES) {
        RUNTIME_DATA[table.key] = isListTable(table)
          ? new Set(table.default)
          : table.default;
      }
    }
  }

  // ==================== 统一缓存判定 ====================
  // 「本地是否有缓存数据」的唯一口径：四张表任一在 GM 存储中存在（非 null）
  // 即视为有缓存。是否需要刷新与失败提示能否回退共用本判定。
  function hasCachedTableData() {
    return TABLES.some(
      (table) => GM_getValue(tableStorageKey(table), null) !== null,
    );
  }

  function getTimeAgo(timestamp) {
    const diff = Date.now() - timestamp;
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    if (days > 0) return `${days}天${hours}小时前`;
    if (hours > 0) return `${hours}小时前`;
    if (diff < 60 * 1000) return "刚刚";
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    return `${minutes}分钟前`;
  }

  function shouldRefreshData() {
    const hasData = hasCachedTableData();

    if (!hasData) {
      if (isDebugMode) console.log("[数据] 存储中无数据，需要获取");
      return true;
    }

    const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
    if (!lastUpdate) {
      if (isDebugMode) console.log("[数据] 存储中无时间戳，需要获取");
      return true;
    }

    const cacheMs = DATA_CONFIG.cacheHours * 60 * 60 * 1000;
    const isExpired = Date.now() - lastUpdate > cacheMs;

    if (isExpired) {
      if (isDebugMode)
        console.log(
          `[数据] 缓存已过期(超过${DATA_CONFIG.cacheHours}小时)，需要更新`,
        );
      // 保留旧数据：只有拉取成功才覆盖存储并刷新时间戳；
      // 拉取失败时页面继续用旧权重，下次加载仍能识别为过期。
      return true;
    }

    if (isDebugMode) console.log(`[数据] 缓存有效，无需更新`);
    return false;
  }

  // ==================== 数据同步状态显示 ====================

  let msgContainer = null;
  let syncCooldown = false;

  /**
   * 获取状态显示容器的父元素
   */
  function getStatusContainerParent() {
    const linksWrap = document.querySelector(".links-top-wrap");
    if (linksWrap) {
      return linksWrap;
    }
    const linksList = document.querySelector("#top-page-links-list");
    if (linksList) {
      return linksList;
    }
    const h4 = document.querySelector("#skip-to-content");
    if (h4) {
      const contentTitle = h4.closest(".content-title");
      if (contentTitle) return contentTitle;
    }
    return document.body;
  }

  /**
   * 创建数据同步状态显示容器
   */
  function createStatusContainer() {
    // 检查DOM中是否已存在按钮（页面刷新/切换时复用）
    const existingContainer = document.getElementById("novoc-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      return msgContainer;
    }

    if (msgContainer) return msgContainer;
    msgContainer = document.createElement("div");
    msgContainer.id = "novoc-sync-status";
    Object.assign(msgContainer.style, {
      display: "inline-flex",
      alignItems: "center",
      padding: "3px 8px",
      marginLeft: "60px",
      borderRadius: "4px",
      fontSize: "12px",
      color: "#fff",
      fontFamily: "inherit",
      cursor: "pointer",
      flexShrink: "0",
    });

    // 添加样式
    if (!document.getElementById("novoc-sync-style")) {
      const style = document.createElement("style");
      style.id = "novoc-sync-style";
      style.textContent = `
        #novoc-sync-status {
          max-width: 100px;
          flex-shrink: 0;
          overflow: hidden;
          justify-content: center;
        }
        #novoc-sync-status .novoc-status-text {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          flex-shrink: 0;
        }
        #novoc-sync-status .novoc-status-time {
          font-size: 10px;
          opacity: 0.8;
          margin-left: 4px;
          white-space: nowrap;
          flex-shrink: 0;
        }
      `;
      document.head.appendChild(style);
    }

    const parent = getStatusContainerParent();
    // 插入到 #top-page-links-list 之后（作为兄弟元素）
    const linksList = parent.querySelector("#top-page-links-list");
    if (linksList && linksList.nextSibling) {
      parent.insertBefore(msgContainer, linksList.nextSibling);
    } else if (linksList) {
      parent.insertBefore(msgContainer, linksList.nextSibling);
    } else {
      parent.insertBefore(msgContainer, parent.firstChild);
    }
    return msgContainer;
  }

  function showLoadingMessage() {
    const container = createStatusContainer();
    container.style.background = "#4682b4";
    container.innerHTML = `<span class="novoc-status-text">加载中...</span>`;
    container.style.cursor = "default";
    container.onclick = null;
    container.style.display = "flex";
  }

  function showSuccessMessage(showTimestamp = false) {
    const container = createStatusContainer();
    container.style.background = "#62a362";

    let innerHTML = '<span class="novoc-status-text">已加载</span>';

    if (showTimestamp) {
      const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
      const agoStr = lastUpdate ? getTimeAgo(lastUpdate) : "从未更新";
      innerHTML += `<span class="novoc-status-time">${agoStr}</span>`;
    }

    container.innerHTML = innerHTML;
    container.title = "点击手动同步数据";
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  function showErrorMessage(usingOldData = false) {
    const container = createStatusContainer();
    container.style.background = "#c92a2a";
    const text = usingOldData ? "失败 · 当前使用旧数据" : "失败";
    container.innerHTML = `<span class="novoc-status-text">${text}</span>`;
    container.title = "点击手动同步数据";
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  /**
   * 拉取失败提示：有旧缓存时明确告知正在使用旧数据，避免静默退回内置默认权重。
   * 缓存判定与 shouldRefreshData 共用数据层的统一口径：
   * 四张表任一在存储中存在即视为可回退，不只检查 INFLUENCE——
   * 名单类 OC 常无权重数据，但仍有可复用的旧名单缓存。
   */
  function showFetchFailureMessage() {
    showErrorMessage(hasCachedTableData());
  }

  /**
   * 处理手动同步点击
   */
  async function onManualSyncClick() {
    if (syncCooldown) return;
    syncCooldown = true;
    setTimeout(() => {
      syncCooldown = false;
    }, 500);

    console.log(`[数据] 手动同步开始: ${DATA_CONFIG.url}`);
    removeAllMessages();
    showLoadingMessage();

    const startedAt = Date.now();
    let success = false;
    try {
      await fetchAllData();
      success = true;
    } catch (error) {
      success = false;
    }

    // 保证「加载中...」至少可见一小段时间：CDN 秒回时用户否则会以为点击无效
    const elapsed = Date.now() - startedAt;
    if (elapsed < 600) {
      await new Promise((resolve) => setTimeout(resolve, 600 - elapsed));
    }

    if (success) {
      console.log("[数据] 手动同步成功");
      showSuccessMessage(true);
    } else {
      console.error("[数据] 手动同步失败");
      showFetchFailureMessage();
    }

    // 同步后重新加载数据（包含默认值检查）
    loadDataFromStorage();
    applyOverlays();
  }

  function removeAllMessages() {
    // 检查DOM中是否已存在按钮，如果存在则显示出来
    const existingContainer = document.getElementById("novoc-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      msgContainer.style.display = "flex";
      return;
    }
    if (msgContainer) {
      msgContainer.style.display = "none";
    }
  }

  // ==================== 覆盖层 ====================

  // /**
  //  * 为卡片创建简化覆盖层（若不存在且卡片未失败/成功）
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function ensureOverlay(card) {
    const scenario = card.querySelector(SEL.scenario);
    if (!scenario) return;
    if (scenario.querySelector("[data-oc-overlay]")) return;
    if (scenario.querySelector(SEL.cardFailed)) return;
    if (scenario.querySelector(SEL.cardSuccess)) return;

    // 隐藏原始内容
    Array.from(scenario.children).forEach((child) => {
      child.style.display = "none";
    });

    scenario.style.position = "relative";
    const overlay = document.createElement("div");
    overlay.dataset.ocOverlay = "1";
    Object.assign(overlay.style, {
      display: "flex",
      alignItems: "flex-start",
      flexWrap: "wrap",
      gap: "6px",
      padding: "8px 8px",
      background: "rgba(255, 255, 255, 0.45)",
      fontSize: "12px",
      color: "#fff",
      pointerEvents: "none",
      width: "100%",
      maxWidth: "100%",
      boxSizing: "border-box",
    });

    // 创建五个区块（保持原有样式）
    const makeBlock = (el, minWidth = "auto", flex = "0 0 auto") => {
      Object.assign(el.style, {
        display: "block",
        padding: "4px 6px",
        borderRadius: "4px",
        minWidth,
        flex,
        textAlign: "center",
        whiteSpace: "nowrap",
      });
      return el;
    };

    const statusEl = makeBlock(
      document.createElement("span"),
      "60px",
      "0 0 auto",
    );
    const timerEl = makeBlock(
      document.createElement("span"),
      "70px",
      "0 0 auto",
    );
    timerEl.style.fontVariantNumeric = "tabular-nums";
    const localEl = makeBlock(document.createElement("span"), "0", "1 1 auto");
    localEl.style.overflow = "hidden";
    localEl.style.maxWidth = "calc(100% - 136px)";
    const nameEl = makeBlock(document.createElement("span"), "0", "1 1 auto");
    nameEl.style.overflow = "hidden";
    nameEl.style.textOverflow = "ellipsis";
    nameEl.style.maxWidth = "calc(100% - 52px)";
    const levelEl = makeBlock(
      document.createElement("span"),
      "40px",
      "0 0 auto",
    );
    levelEl.style.fontWeight = "700";

    // 创建第一组：状态、计时器、本地时间
    const firstGroup = document.createElement("div");
    firstGroup.style.display = "flex";
    firstGroup.style.alignItems = "center";
    firstGroup.style.gap = "6px";
    firstGroup.style.flex = "1 1 auto"; // 可收缩，不伸展
    firstGroup.style.minWidth = "0";
    firstGroup.append(statusEl, timerEl, localEl);

    // 创建第二组：犯罪名称、等级
    const secondGroup = document.createElement("div");
    secondGroup.style.display = "flex";
    secondGroup.style.alignItems = "center";
    secondGroup.style.gap = "6px";
    secondGroup.style.flex = "1 1 auto"; // 可伸展，填充剩余空间
    secondGroup.style.minWidth = "0";
    secondGroup.append(nameEl, levelEl);

    overlay.append(firstGroup, secondGroup);
    scenario.appendChild(overlay);

    // 存储引用以便更新
    scenario._ocOverlay = { statusEl, timerEl, localEl, nameEl, levelEl };
  }

  // /**
  //  * 覆盖层单一渲染入口：整页全量刷新路径（经 updateOverlay）与单卡倒计时
  //  * tick 路径（经 timer observer 回调）都只调它，两条路径产出完全一致的显示。
  //  * 所有输入（OC 名称/等级/状态/倒计时/空位数）现场重读，不使用创建时闭包旧值
  //  * （追认修复 b：OC 改名后立即按新名称判定）；applier 全集（角标/禁用/高亮/
  //  * 排班图标检查）在此统一调用（追认修复 a：tick 路径此前漏调排班图标检查）。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} o - 覆盖层元素对象（scenario._ocOverlay，由调用点传入）
  //  */
  function renderOverlay(card, o) {
    const titleEl = card.querySelector(
      SEL.panelTitle,
    );
    const levelVal = card.querySelector(
      SEL.levelValue,
    );
    const timerSrc = card.querySelector(SEL.timer);

    const crimeName = titleEl ? titleEl.textContent.trim() : "Unknown";
    const crimeLevel = levelVal ? levelVal.textContent.trim() : "?";
    const status = getStatus(card);
    const remaining = timerSrc ? timerSrc.textContent.trim() : "";

    // 单卡事实只读一次：名称匹配与排除结论每轮只算一次，
    // 本地块 / 角标 / Join applier 都消费同一份规则层结论
    const matchedCrime = findMatchingCrimeName(crimeName);
    const exclusion = isExcludedOC(card, matchedCrime);
    const waitingCount = readJoinableSlots(card).length;

    // 更新状态
    o.statusEl.textContent = statusIcon(status);
    o.statusEl.style.backgroundColor = statusColor(status);

    // 更新计时器区域（计时模式按六态状态表）
    if (getStatusMeta(status).timer === "recruiting") {
      // 显示空位总天数，格式 dd:hh:mm:ss
      o.timerEl.textContent = formatRecruitingTimer(waitingCount);
    } else {
      o.timerEl.textContent = remaining;
    }
    o.timerEl.style.backgroundColor = statusColor(status);

    // 获取本地显示信息（规则层纯判定，名单排除优先于任何状态）
    const localInfo = getLocalDisplayInfo({
      exclusion,
      status,
      waitingCount,
      remaining,
    });
    o.localEl.textContent = localInfo.text;
    o.localEl.title = localInfo.title;
    o.localEl.style.backgroundColor = localInfo.bgColor;

    // 根据配置设置名称和等级的背景色
    if (isUseLevelColor && levelVal) {
      const levelColor = window.getComputedStyle(levelVal).color || "inherit";
      o.nameEl.style.backgroundColor = levelColor;
      o.nameEl.style.color = "#fff";
      o.levelEl.style.backgroundColor = levelColor;
      o.levelEl.style.color = "#fff";
    } else {
      o.nameEl.style.backgroundColor = COLOR_CRIME_NAME_BG;
      o.nameEl.style.color = COLOR_CRIME_NAME_TEXT;
      o.levelEl.style.backgroundColor = COLOR_CRIME_NAME_BG;
      o.levelEl.style.color = COLOR_CRIME_NAME_TEXT;
    }

    o.nameEl.textContent = crimeName;
    o.levelEl.textContent = `Lv.${crimeLevel}`;

    // 如果使用自定义颜色，统一所有块的颜色
    if (!isUseLevelColor) {
      applyCustomColorToOverlay(o);
    }

    // applier 全集：两条刷新路径在此统一调用（角标在此，其余三项复用共享尾段）
    applyCornerNumbers(card);
    applySlotAppliers(card);
  }

  // /**
  //  * 读取卡片的覆盖层元素对象；覆盖层不存在（失败/成功卡片、未启用）时返回 null。
  //  * updateOverlay 与 applyCardOverlays 兜底分支共用同一守卫口径。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Object|null} scenario._ocOverlay 或 null
  //  */
  function getOverlayState(card) {
    const scenario = card.querySelector(SEL.scenario);
    return (scenario && scenario._ocOverlay) || null;
  }

  // /**
  //  * 全量刷新路径入口：渲染覆盖层并确保倒计时监听存在。
  //  * 渲染统一走 renderOverlay；本函数只负责守卫与监听生命周期。
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function updateOverlay(card) {
    const o = getOverlayState(card);
    if (!o) return;

    renderOverlay(card, o);

    // 监听倒计时变化以实时更新
    const timerSrc = card.querySelector(SEL.timer);
    if (timerSrc && !o._observer) {
      o._observer = new MutationObserver(() => {
        // tick 路径与全量路径共用 renderOverlay，保证覆盖层所有区块
        // 与全部 applier 每 tick 一起刷新
        renderOverlay(card, o);
      });
      o._observer.observe(timerSrc, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      cardsWithTimerObserver.add(card);
    }
  }

  // ==================== appliers ====================

  // /**
  //  * 为卡片中每个岗位添加权重角标（右下角）
  //  * 根据 CPR 范围设置不同背景色
  //  * @param {Element} card - 犯罪卡片元素
  //  */

  function applyCornerNumbers(card) {
    const notOpening = card.querySelector(
      SEL.notOpening,
    );
    if (!notOpening) return;

    const titleEl = card.querySelector(
      SEL.panelTitle,
    );
    const crimeName = titleEl ? titleEl.textContent.trim() : "Unknown";
    const matchedCrime = findMatchingCrimeName(crimeName);

    // 允许徽标出格
    notOpening.style.overflow = "visible";

    for (const { slot: child, jobName: slotJobName } of readSlots(card)) {
      const cs = getComputedStyle(child);
      if (cs.position === "static") child.style.position = "relative";
      child.style.overflow = "visible";

      const jobName = slotJobName ?? "Unknown";
      // 权重缺失按 0 显示，不隐藏
      const jobInfluence = Math.round(getInfluenceFor(matchedCrime, jobName) ?? 0);

      // 移除旧徽标
      child.querySelectorAll(".oc-corner-index").forEach((n) => n.remove());

      const badge = document.createElement("div");
      badge.className = "oc-corner-index";
      badge.textContent = jobInfluence.toString();

      // 底色只按 CPR 状态着色（不因名单排除而变红），规则层结论
      const bgColor = getBadgeBackgroundColor(
        checkCPRRangeStatus(card, matchedCrime, jobName),
      );

      Object.assign(badge.style, {
        position: "absolute",
        right: "-6px",
        bottom: "-6px",
        zIndex: "5",
        padding: "2px 6px",
        lineHeight: "1",
        fontSize: "12px",
        fontWeight: "700",
        color: "#fff",
        background: bgColor,
        borderRadius: "999px",
        boxShadow: "0 0 0 2px rgba(0,0,0,0.35)",
        pointerEvents: "auto",
        userSelect: "none",
      });

      // 添加悬停提示（仅对OC_NOT_DO、RESTRICTION_OC_LIST和CPRRange中的OC生效）
      const statusInfo = getJobStatusInfo(card, matchedCrime, jobName);
      if (statusInfo) {
        badge.title = statusInfo;
      }

      child.appendChild(badge);
    }
  }

  // /**
  //  * 覆盖层之外的 applier 共享尾段：renderOverlay 与 applyCardOverlays 的
  //  * 兜底分支共用，新增 applier 只需改这一处（角标另行处理，见各调用点）。
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function applySlotAppliers(card) {
    disableJoinButtons(card);
    applyJoinButtonHighlights(card);
    applyPlanningIconCheck(card);
  }

  // /**
  //  * 为可加入的 Join 按钮添加内包边（基于空转时间和CPR状态）
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function applyJoinButtonHighlights(card) {
    const crimeName =
      card
        .querySelector(SEL.panelTitle)
        ?.textContent.trim() || "";
    const matchedCrime = findMatchingCrimeName(crimeName);
    const timerEl = card.querySelector(SEL.timer);
    const remaining = timerEl ? timerEl.textContent.trim() : "";
    // 只处理可加入槽位（显式 joinable 过滤，与禁用/排序同一口径）
    const joinableSlots = readJoinableSlots(card);
    const waitingCount = joinableSlots.length;

    if (waitingCount === 0 || !remaining) return;

    const idleDays = getIdleDays(remaining, waitingCount);

    joinableSlots.forEach(({ joinBtn, jobName }) => {
      if (!joinBtn) return;
      if (jobName === null) return;
      const cprStatus = checkCPRRangeStatus(card, matchedCrime, jobName);

      // 清除可能已有的内包边样式
      joinBtn.style.boxShadow = "";

      // 获取并应用内包边样式
      const boxShadow = getBoxShadowStyle(cprStatus, idleDays);
      if (boxShadow) {
        joinBtn.style.boxShadow = boxShadow;
      }
    });
  }

  // /**
  //  * 检查岗位planning状态，标题变红（仅对有玩家的岗位）
  //  * - 有planning图标 → 正常（玩家正在planning）
  //  * - 无planning但有validSlot → 标题变红（玩家状态异常）
  //  * - 无planning且无validSlot → 空位，不处理
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function applyPlanningIconCheck(card) {
    // 排班页签矩阵：Completed 不做红字；Planning/Recruiting/Unknown 均红字
    if (!judgePlanningEffects(getCurrentTab()).redText) return;

    const wrappers = card.querySelectorAll(
      SEL.jobWrapper,
    );

    wrappers.forEach((wrapper) => {
      // 清除之前设置的样式
      wrapper.style.boxShadow = "";
      const titleEl = wrapper.querySelector(SEL.jobTitle);
      if (titleEl) {
        titleEl.style.color = "";
      }

      const slotIcon = wrapper.querySelector(
        SEL.slotIcon,
      );
      const slotBody = wrapper.querySelector(
        SEL.slotBody,
      );

      if (!slotIcon || !slotBody) return;

      // 检查是否有planning图标
      const hasPlanning =
        slotIcon.querySelector(SEL.planning) !== null;

      // 检查是否有玩家（validSlot）
      const hasValidSlot =
        slotBody.matches(SEL.validSlot);

      // 无planning但有玩家 → 标题变红
      if (!hasPlanning && hasValidSlot && titleEl) {
        titleEl.style.color = RULES.colors.planningRed;
      }
    });
  }

  // /**
  //  * 禁用不应加入的 Join 按钮，并添加悬浮提示
  //  * - 名单排除（不参与名单 / 限制名单无成员）的所有可加入槽位禁用，最终决定权在排除结论
  //  * - 非排除 OC 中 CPR 为红色且读不到 / 低于绿区下限的岗位禁用
  //  * - CPR 为红色且高于绿区上限的岗位不禁用，但添加悬浮提示
  //  * - title 只管理本脚本设置过的值（data-oc-title 标记），不碰其他脚本的 title
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function disableJoinButtons(card) {
    // 回收脚本自己强制禁用的按钮：只处理带可回收标记的按钮，
    // 游戏原生 disabled 的按钮不带标记，故不会被误恢复。
    card.querySelectorAll("[data-oc-force-disabled]").forEach((btn) => {
      btn.disabled = false;
      delete btn.dataset.ocForceDisabled;
      clearOwnTitle(btn);
    });

    const crimeName =
      card
        .querySelector(SEL.panelTitle)
        ?.textContent.trim() || "";
    const matchedCrime = findMatchingCrimeName(crimeName);
    // 不参与名单无条件排除；限制名单只在无真实成员时排除
    const excluded = isExcludedOC(card, matchedCrime);

    const joinableSlots = readJoinableSlots(card);

    joinableSlots.forEach(({ joinBtn, jobName }) => {
      if (!joinBtn) return;

      // 只清除本脚本设置过的 title，以便重新设置；游戏/其他脚本的 title 不动
      clearOwnTitle(joinBtn);

      if (jobName === null) return;

      // 获取禁用判定（与角标颜色共用同一份 CPR 归类；名单排除具有最终决定权）
      const shouldDisable = shouldDisableJoin(
        excluded,
        classifyCPR(card, matchedCrime, jobName),
      );

      // 获取状态提示（与角标悬停提示一致）
      const statusInfo = getJobStatusInfo(card, matchedCrime, jobName);

      // 设置状态提示（无论禁用与否都显示），并标记归属以便后续只清理自己的值
      if (statusInfo) {
        joinBtn.title = statusInfo;
        joinBtn.dataset.ocTitle = "true";
      }

      // 回收后此时仍 disabled 的只能是游戏原生禁用的按钮（脚本禁用的已在开头被恢复）。
      // 原生禁用的按钮保持禁用，但不写回收标记，避免下次回收时被误恢复。
      const isNativeDisabled = joinBtn.disabled;

      // 禁用按钮
      if (shouldDisable) {
        joinBtn.disabled = true;
        if (!isNativeDisabled) {
          joinBtn.dataset.ocForceDisabled = "true";
        }
      }
    });
  }

  /**
   * 对单张犯罪卡片应用全部功能
   * @param {Element} card - 犯罪卡片元素
   * @param {boolean} isCompletedPage - 是否为 Completed 页签（只应用 CPR 角标）
   */
  function applyCardOverlays(card, isCompletedPage) {
    applyCornerNumbers(card);
    // Completed页面只需要CPR角标
    if (isCompletedPage) return;

    if (isShowOverlay) {
      ensureOverlay(card);
      updateOverlay(card);
    }
    // 覆盖层未能创建时（失败/成功卡片、isShowOverlay 关闭）renderOverlay
    // 不会执行，此处兜底补跑其余 applier，保持原有行为面。
    // 覆盖层存在时 renderOverlay 内已统一调用，不重复执行。
    if (!getOverlayState(card)) {
      applySlotAppliers(card);
    }
  }

  /**
   * 对当前所有犯罪卡片应用全部功能
   */
  function applyOverlays() {
    const isCompletedPage = getCurrentTab() === "completed";

    const cards = document.querySelectorAll("[data-oc-id]");
    cards.forEach((card) => {
      applyCardOverlays(card, isCompletedPage);
    });
    // Completed页面不执行排序
    if (!isCompletedPage) {
      // 排序使用requestAnimationFrame避免阻塞主线程
      requestAnimationFrame(() => sortCrimeCards());
    }
  }

  // ==================== 排序函数（规则层消费方） ====================
  // 分组、状态权重、等玩家置顶、排除置底与 active 空转排序全部由规则层
  // 纯函数（judgePlanningEffects / computeCardSortKey / compareCardSortKeys）
  // 计算，本层只读取 DOM 事实并消费排序键，不内联分组号、权重数字或状态字符串。

  // /**
  //  * 收集单张卡片的排序事实（DOM 适配）：每卡每轮只调用一次，
  //  * 产出 computeCardSortKey 所需的全部事实。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {{redText: boolean, pinTop: boolean}} planningEffects - 当前页签的排班矩阵结论
  //  * @returns {{planningTop: boolean, exclusion: string|null, status: string,
  //  *   joinableCprStatuses: Array<string|null>, waitingCount: number, idleDays: number}}
  //  */
  function collectSortFacts(card, planningEffects) {
    const crimeName =
      card
        .querySelector(SEL.panelTitle)
        ?.textContent.trim() || "";
    const matchedCrime = findMatchingCrimeName(crimeName);

    // 仅考虑可加入槽位（显式 joinable 过滤）；岗位 label 缺失的槽位不可判定，跳过
    const joinableSlots = readJoinableSlots(card);
    const joinableCprStatuses = [];
    for (const { jobName } of joinableSlots) {
      if (jobName === null) continue;
      joinableCprStatuses.push(checkCPRRangeStatus(card, matchedCrime, jobName));
    }

    const timerEl = card.querySelector(SEL.timer);
    const remaining = timerEl ? timerEl.textContent.trim() : "";
    const waitingCount = joinableSlots.length;

    return {
      // 排班异常置顶仅在矩阵允许的页签（Planning）生效
      planningTop: planningEffects.pinTop && hasPlanningAnomalySlots(card),
      exclusion: isExcludedOC(card, matchedCrime),
      status: getStatus(card),
      joinableCprStatuses,
      waitingCount,
      idleDays: getIdleDays(remaining, waitingCount),
    };
  }

  // /**
  //  * 对犯罪卡片进行排序：只有非 Completed 页签会调用（见 applyOverlays）。
  //  * 分组顺序：排班异常置顶（仅 Planning）→ 等玩家置顶 → 优质 → 普通 →
  //  * 全红 → 不参与置底 → 限制无成员置底；排除名单卡即使同时等玩家也置底。
  //  * 组内按状态权重（expiring 1 → paused 2 → recruiting 3 → active 4 →
  //  * 其他 5），同为 active 按空转天数升序（无可加入空位取 9999），
  //  * 其余相同保持原相对顺序（稳定排序）。
  //  */
  function sortCrimeCards() {
    const firstCard = document.querySelector("[data-oc-id]");
    if (!firstCard) return;
    const container = firstCard.parentNode;
    const cards = Array.from(container.children).filter(
      (child) => child.matches && child.matches("[data-oc-id]"),
    );
    if (cards.length <= 1) return;

    const planningEffects = judgePlanningEffects(getCurrentTab());
    // 每卡每轮排序键只算一次
    const keys = new Map();
    for (const card of cards) {
      keys.set(card, computeCardSortKey(collectSortFacts(card, planningEffects)));
    }

    cards.sort((a, b) => compareCardSortKeys(keys.get(a), keys.get(b)));

    cards.forEach((card) => container.appendChild(card));
  }

  // ==================== 观察者 ====================

  // 已挂倒计时监听的卡片，供移除时断开
  const cardsWithTimerObserver = new Set();

  // /**
  //  * 释放卡片的倒计时 MutationObserver：断开、置空、移出登记表。
  //  * 除 updateOverlay 内的创建处外，它是唯一读写 _ocOverlay._observer 的位置。
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function releaseTimerObserver(card) {
    const scenario = card.querySelector(SEL.scenario);
    const observer =
      scenario && scenario._ocOverlay && scenario._ocOverlay._observer;
    if (observer) observer.disconnect();
    // 置空 _observer：卡片若被重新插入，重建条件 !o._observer 才能成立；
    // 卡片 ID 的归还由调用方 disconnectDetachedCardObservers 负责。
    if (scenario && scenario._ocOverlay) scenario._ocOverlay._observer = null;
    cardsWithTimerObserver.delete(card);
  }

  // ==================== 卡片列表出现/消失监听 ====================

  let listAppearObserver = null;
  let listRemovalObserver = null;
  let currentListElement = null;
  let processedCardIds = new Set(); // 已处理的卡片ID集合

  // /**
  //  * 开始监听 [data-oc-id] 元素的出现和变化
  //  * @param {Function} callback - 当卡片列表首次出现时的回调
  //  */
  function startWatchingForCrimesList(callback) {
    if (listAppearObserver) listAppearObserver.disconnect();
    let lastRun = 0;
    const interval = 200;
    listAppearObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      const list = document.querySelectorAll("[data-oc-id]");
      if (list.length > 0) {
        const first = list[0];
        if (!currentListElement) {
          // 首次出现：正常处理所有卡片
          if (isDebugMode)
            console.log("[data-oc-id] 出现了,一共 " + list.length + " 个");
          currentListElement = first;
          // 标记所有卡片为已处理
          list.forEach((card) => {
            processedCardIds.add(card.dataset.ocId);
          });
          callback();
          watchCrimesListRemoval(first, callback);
        } else {
          // 列表已存在：检测是否有新卡片
          const newCards = [];
          list.forEach((card) => {
            const cardId = card.dataset.ocId;
            if (!processedCardIds.has(cardId)) {
              newCards.push(card);
              processedCardIds.add(cardId);
            }
          });
          if (newCards.length > 0) {
            if (isDebugMode)
              console.log(
                "[data-oc-id] 检测到新卡片 " + newCards.length + " 个",
              );
            // 对新卡片应用简化显示
            const isCompletedPage = getCurrentTab() === "completed";
            newCards.forEach((card) => {
              applyCardOverlays(card, isCompletedPage);
            });
            // 重新排序；Completed 页签不排序（与 applyOverlays 行为面一致）
            if (!isCompletedPage) {
              requestAnimationFrame(() => sortCrimeCards());
            }
          }
        }
      }
    });

    listAppearObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
    if (isDebugMode) console.log("🔍 开始监听 [data-oc-id] 的出现和变化");
  }

  // /**
  //  * 断开已脱离文档的卡片的倒计时监听，并归还其卡片 ID 以便重新插入后重建
  //  * 由列表移除钩子的回调调用，不额外新建监听
  //  */
  function disconnectDetachedCardObservers() {
    cardsWithTimerObserver.forEach((card) => {
      if (document.body.contains(card)) return;
      releaseTimerObserver(card);
      processedCardIds.delete(card.dataset.ocId);
    });
  }

  // /**
  //  * 监听卡片列表的移除（用于重新监听）
  //  * @param {Element} listElement - 卡片列表中的任意一个卡片（用于获取父容器）
  //  * @param {Function} callback - 当列表被移除时重新执行的回调
  //  */
  function watchCrimesListRemoval(listElement, callback) {
    const parent = listElement.parentNode;
    if (!parent) {
      currentListElement = null;
      processedCardIds.clear();
      disconnectDetachedCardObservers();
      return startWatchingForCrimesList(callback);
    }
    let lastRun = 0;
    const interval = 200;
    listRemovalObserver = new MutationObserver((records) => {
      // 卡片被移除时立即断开其倒计时监听。此步不参与下面的节流：
      // 移除若恰好落在节流窗口内，之后再无变更，监听就永远不会被清理。
      if (records.some((record) => record.removedNodes.length > 0)) {
        disconnectDetachedCardObservers();
      }
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      if (!document.body.contains(listElement)) {
        if (isDebugMode) console.log("[data-oc-id] 被移除了");
        listRemovalObserver.disconnect();
        currentListElement = null;
        processedCardIds.clear();
        startWatchingForCrimesList(callback);
      }
    });

    listRemovalObserver.observe(parent, { childList: true, subtree: true });
    if (isDebugMode) console.log("👀 开始监听 [data-oc-id] 的消失与变化");
  }

  // ==================== 启动脚本 ====================

  async function initData() {
    removeAllMessages();

    // 并行执行：启动页面监听 + 数据获取
    // 1. 先启动页面监听，立即响应页面变化
    startWatchingForCrimesList(applyOverlays);

    // 2. 同时加载本地数据（同步）
    loadDataFromStorage();

    // 3. 异步获取远程数据（不阻塞页面渲染）
    if (shouldRefreshData()) {
      showLoadingMessage();
      // 不等待完成，先让页面显示
      fetchAllData()
        .then(() => {
          showSuccessMessage(true);
          // 数据更新后重新应用覆盖
          loadDataFromStorage();
          requestAnimationFrame(() => applyOverlays());
        })
        .catch((error) => {
          showFetchFailureMessage();
        });
    } else {
      showSuccessMessage(true);
    }
  }

  initData();
})();
