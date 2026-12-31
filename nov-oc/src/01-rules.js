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
