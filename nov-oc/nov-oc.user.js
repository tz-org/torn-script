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

  // 颜色常量集中管理
  const COLORS = {
    CPR: {
      green: "rgba(98, 163, 98, 1)",
      yellow: "rgba(240, 140, 0, 1)",
      red: "rgba(201, 42, 42, 1)",
      default: "rgba(0,0,0,0.75)",
    },
    IDLE: {
      good: "rgba(98, 163, 98, 1)", // <1天
      warning: "rgba(240, 140, 0, 1)", // 1-2天
      bad: "rgba(201, 42, 42, 1)", // >2天
    },
    SPECIAL: "rgba(201, 42, 42, 1)",
    JOIN_BOX: {
      green: "#62a362",
      warning: "#ff8c00",
      red: "#ff0000",
    },
  };

  // 名单排除原因常量（isExcludedOC 的返回值）
  const EXCLUSION_REASON = {
    SPECIAL: "special", // 不参与名单：无条件排除
    RESTRICTION_NO_MEMBER: "restrictionNoMember", // 限制名单且无真实成员
  };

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
    cardFailed:    ".failed___vUWp4",
    cardSuccess:   ".success___AwcQT",
    tabButton:     ".button___IkaYH, .button___QqDaS",
    tabName:       ".tabName___ETb5E, .tabName___Ri9Gx",
    tabActive:     ".active___T7KUU, .active___ILnLJ",
  };

  // 格式化工具函数
  const formatTime = (num) => String(num).padStart(2, "0");

  // ==================== 辅助工具函数 ====================

  // /**
  //  * 根据页面显示名模糊匹配标准犯罪名（取最长匹配）。
  //  * 候选集取四张表的并集：名单类 OC 常常没有 INFLUENCE 权重数据，
  //  * 若只用 INFLUENCE 作候选，这些 OC 在提示/按钮/排序三处都会漏判。
  //  * @param {string} inputName - 原始犯罪名称
  //  * @returns {string|null} 匹配到的标准犯罪名称，若无匹配则返回 null
  //  */
  function findMatchingCrimeName(inputName) {
    const candidates = new Set();
    Object.keys(RUNTIME_DATA.INFLUENCE).forEach((k) => candidates.add(k));
    Object.keys(RUNTIME_DATA.CPRRange).forEach((k) => candidates.add(k));
    RUNTIME_DATA.OC_NOT_DO.forEach((k) => candidates.add(k));
    RUNTIME_DATA.RESTRICTION_OC_LIST.forEach((k) => candidates.add(k));
    const possibleMatches = [...candidates].filter((key) =>
      inputName.includes(key),
    );
    if (possibleMatches.length === 0) {
      if (isDebugMode)
        console.warn(`No matching crime found for "${inputName}"`);
      return null;
    }
    // 返回最长的匹配（避免短字符串误匹配）
    return possibleMatches.reduce((a, b) => (a.length > b.length ? a : b));
  }

  // /**
  //  * 判定 OC 是否被名单排除。
  //  * 「不参与名单」无条件排除；「限制名单」只在该卡没有真实成员时排除。
  //  * 角标提示、覆盖层提示、Join 按钮禁用、排序四处共用同一结论。
  //  * @param {Element} card - 犯罪卡片元素（判定限制名单成员数时使用）
  //  * @param {string|null} matchedCrime - 已匹配的标准 OC 名
  //  * @returns {string|null} 排除原因：EXCLUSION_REASON.SPECIAL（不参与名单）、
  //  *   EXCLUSION_REASON.RESTRICTION_NO_MEMBER（限制名单且无真实成员）、null（未排除）
  //  */
  function isExcludedOC(card, matchedCrime) {
    if (!matchedCrime) return null;
    if (RUNTIME_DATA.OC_NOT_DO.has(matchedCrime)) return EXCLUSION_REASON.SPECIAL;
    if (!RUNTIME_DATA.RESTRICTION_OC_LIST.has(matchedCrime)) return null;

    const notOpening = card ? card.querySelector(SEL.notOpening) : null;
    if (!notOpening) return null;
    const hasRealMember = notOpening.querySelectorAll(SEL.validSlot).length > 0;
    return hasRealMember ? null : EXCLUSION_REASON.RESTRICTION_NO_MEMBER;
  }

  // /**
  //  * 获取指定犯罪和岗位的权重值
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} jobName - 岗位名称
  //  * @returns {number|null} 权重值（浮点数），若无数据返回 null
  //  */
  function getInfluence(crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);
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
  //  * 获取指定犯罪和岗位的 CPR 范围
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} jobName - 岗位名称
  //  * @returns {Object|null} { greenRange: [min,max], yellowRange: [min,max] } 或 null
  //  */
  function getCPRRange(crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);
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
  //  * 归类玩家 CPR 与建议范围的相对位置。
  //  * 角标颜色、悬浮提示、按钮禁用共用这一份区间拆解与比较，
  //  * 避免规则分叉。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} jobName - 岗位名称
  //  * @returns {{playerCPR: number|null, status: string, direction: string|null, belowGreenMin: boolean}|null}
  //  *   null 表示该犯罪/岗位没有 CPR 范围定义；status 为 green/yellow/red
  //  *   （green-before-yellow：范围重叠时 green 胜出，读不到 CPR 时按 red）；
  //  *   direction 为玩家 CPR 相对区间的方向：low（低于黄区下限）/ high（高于绿区上限）/ null（区间内或读不到 CPR），
  //  *   沿用提示文本「过低 → 过高 → 合适 → 一般」的优先级。
  //  */
  function classifyCPR(card, crimeName, jobName) {
    const range = getCPRRange(crimeName, jobName);
    if (!range) return null;

    const playerCPR = getPlayerCPR(card, jobName);
    if (playerCPR === null) {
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
  //  * 检查玩家的 CPR 是否符合建议范围
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} jobName - 岗位名称
  //  * @returns {string|null} 'green'|'yellow'|'red' 或 null（无范围定义）
  //  */
  function checkCPRRangeStatus(card, crimeName, jobName) {
    const cpr = classifyCPR(card, crimeName, jobName);
    return cpr ? cpr.status : null;
  }

  // /**
  //  * 获取岗位状态说明文本
  //  * 仅对OC_NOT_DO、RESTRICTION_OC_LIST和CPRRange中的OC生效
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} jobName - 岗位名称
  //  * @returns {string|null} 状态说明或null（不显示提示）
  //  */
  function getJobStatusInfo(card, crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);

    // 1. 名单排除（不参与名单 / 限制名单且无真实成员）→ 不参与
    if (isExcludedOC(card, matchedCrime)) {
      return "不参与";
    }

    // 2. 获取CPR提示文本
    let cprHint = null;
    const cpr = classifyCPR(card, crimeName, jobName);
    if (cpr && cpr.playerCPR !== null) {
      if (cpr.direction === "low") {
        cprHint = "CPR过低";
      } else if (cpr.direction === "high") {
        cprHint = "CPR过高";
      } else if (cpr.status === "green") {
        cprHint = "CPR合适";
      } else if (cpr.status === "yellow") {
        cprHint = "CPR一般";
      }
    }

    // 检查空转时间（对所有OC生效，除OC_NOT_DO和RESTRICTION无成员外）
    const idleInfo = getIdleInfo(card);
    const isIdleTooLong = idleInfo && idleInfo.idleDays > 1;

    // 拼接提示文本
    if (cprHint && isIdleTooLong) {
      return `${cprHint}；空转时间过长`;
    } else if (cprHint) {
      return cprHint;
    } else if (isIdleTooLong) {
      return "空转时间过长";
    }

    return null;
  }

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
  //  * 计算加入后的空转天数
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
  //  * 获取空转状态对应的颜色
  //  * @param {number} idleDays - 空转天数
  //  * @returns {string} 颜色值
  //  */
  function getIdleColor(idleDays) {
    if (idleDays < 1) return COLORS.IDLE.good;
    if (idleDays >= 1 && idleDays <= 2) return COLORS.IDLE.warning;
    return COLORS.IDLE.bad;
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

  // /**
  //  * 获取本地显示信息
  //  * @param {string} crimeName - 犯罪名称
  //  * @param {string} status - 当前状态
  //  * @param {number} waitingCount - 剩余空位数
  //  * @param {string} remaining - 剩余时间
  //  * @returns {Object} { text, title, bgColor }
  //  */
  function getLocalDisplayInfo(
    crimeName,
    status,
    waitingCount,
    remaining,
    card,
  ) {
    const matchedCrime = findMatchingCrimeName(crimeName);

    // 名单排除（不参与名单 / 限制名单且无真实成员）
    if (isExcludedOC(card, matchedCrime)) {
      return {
        text: "这个OC不做",
        title: "该OC被标记为不参与",
        bgColor: COLORS.SPECIAL,
      };
    }

    if (status === "paused" || status === "recruiting") {
      return {
        text: "现在加入立刻开跑！",
        title: "当前组织犯罪暂停或招募中，加入后立即开始",
        bgColor: COLORS.IDLE.good,
      };
    }
    if (status === "expiring") {
      return {
        text: "即将过期！建议加入！",
        title: "当前组织犯罪即将过期，建议立即加入",
        bgColor: COLORS.IDLE.good,
      };
    }
    if (status === "active") {
      if (waitingCount === 0) {
        return {
          text: "结束于 " + calcLocalTime(remaining),
          title: "本地结束时间",
          bgColor: statusColor(status),
        };
      }
      const idleDays = getIdleDays(remaining, waitingCount);
      return {
        text: "空转 " + calculateIdleTime(remaining, waitingCount),
        title: `加入后空转时间 = 倒计时 - 剩余空位数×24小时 (剩余空位: ${waitingCount})`,
        bgColor: getIdleColor(idleDays),
      };
    }
    return { text: "未知", title: "", bgColor: statusColor(status) };
  }

  // /**
  //  * 获取按钮内包边样式
  //  * @param {string} cprStatus - CPR状态 (green/yellow/red/null)
  //  * @param {number} idleDays - 空转天数
  //  * @returns {string} boxShadow样式字符串，无则返回空字符串
  //  */
  function getBoxShadowStyle(cprStatus, idleDays) {
    if (cprStatus === "green" || cprStatus === "yellow") {
      if (idleDays < 1 && cprStatus === "green") {
        return `inset 0 0 0 2px ${COLORS.JOIN_BOX.green}`;
      }
      if (idleDays >= 1 && idleDays < 2) {
        return `inset 0 0 0 2px ${COLORS.JOIN_BOX.warning}`;
      }
      if (idleDays > 2) {
        return `inset 0 0 0 2px ${COLORS.JOIN_BOX.red}`;
      }
    } else if (cprStatus === "red") {
      return `inset 0 0 0 2px ${COLORS.JOIN_BOX.red}`;
    }
    return "";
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

  // /**
  //  * 判定岗位的 Join 按钮是否应被禁用
  //  * @param {boolean} isSpecial - 是否在不参与名单中
  //  * @param {Object|null} cpr - classifyCPR 的归类结果
  //  * @returns {boolean} 是否禁用该按钮
  //  */
  function shouldDisableJoin(isSpecial, cpr) {
    if (isSpecial) return true;
    // 无 CPR 范围或 CPR 不红时不禁用
    if (!cpr || cpr.status !== "red") return false;
    if (cpr.playerCPR === null) return true; // CPR数据缺失
    // CPR高于绿区上限的岗位不禁用（与重构前一致）
    return cpr.belowGreenMin;
  }

  // ==================== 状态判断 ====================

  // /**
  //  * 状态对应的图标文字
  //  * @param {string} status - 状态
  //  * @returns {string} 带图标的文字
  //  */
  function statusIcon(status) {
    if (status === "paused") return "⏸ 暂停中";
    if (status === "active") return "▶ 进行中";
    if (status === "recruiting") return "⏹ 招募中";
    if (status === "expiring") return "⚠︎ 过期中";
    if (status === "member unavailable") return "⏳︎ 等玩家";
    return "❓ 未知";
  }

  // /**
  //  * 状态对应的背景色
  //  * @param {string} status - 状态
  //  * @returns {string} 颜色值
  //  */
  function statusColor(status) {
    if (status === "paused" || status === "member unavailable")
      return "#757947";
    if (status === "active") return "#62a362";
    if (status === "recruiting") return "#4682b4";
    if (status === "expiring") return "#c92a2a";
    return "#033649";
  }

  // /**
  //  * 检查OC是否存在"无planning有玩家"的岗位
  //  * 根据当前页签决定是否置顶：
  //  * - Recruiting页签：无planning有玩家的OC不置顶
  //  * - Planning页签：无planning有玩家的OC置顶
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {boolean} true表示存在异常岗位需要置顶
  //  */
  function hasInvalidPlanningSlots(card) {
    const currentTab = getCurrentTab();

    // Recruiting和Completed页签：不置顶
    if (currentTab === "recruiting" || currentTab === "completed") {
      return false;
    }

    // Planning页签：检查是否有异常岗位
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
  //  * @returns {number|null} 成功率（整数），若未找到返回 null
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
          return parseInt(successChanceEl.textContent.trim(), 10);
        }
        break;
      }
    }
    return null;
  }

  // /**
  //  * 获取空转信息
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Object|null} { idleDays: number, waitingCount: number }
  //  */
  function getIdleInfo(card) {
    const timerEl = card.querySelector(SEL.timer);
    const remaining = timerEl ? timerEl.textContent.trim() : "";
    if (!remaining) return null;
    const waitingCount = card.querySelectorAll(SEL.waitingJoin).length;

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

    const waitingSlots = card.querySelectorAll(
      SEL.waitingJoin,
    );
    const waitingCount = waitingSlots.length;

    // 更新状态
    o.statusEl.textContent = statusIcon(status);
    o.statusEl.style.backgroundColor = statusColor(status);

    // 更新计时器区域
    if (status === "recruiting") {
      // 显示空位总天数，格式 dd:hh:mm:ss
      o.timerEl.textContent = formatRecruitingTimer(waitingCount);
    } else {
      o.timerEl.textContent = remaining;
    }
    o.timerEl.style.backgroundColor = statusColor(status);

    // 获取本地显示信息
    const localInfo = getLocalDisplayInfo(
      crimeName,
      status,
      waitingCount,
      remaining,
      card,
    );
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

    // 允许徽标出格
    notOpening.style.overflow = "visible";

    for (const { slot: child, jobName: slotJobName } of readSlots(card)) {
      const cs = getComputedStyle(child);
      if (cs.position === "static") child.style.position = "relative";
      child.style.overflow = "visible";

      const jobName = slotJobName ?? "Unknown";
      const jobInfluence = Math.round(getInfluence(crimeName, jobName));

      // 移除旧徽标
      child.querySelectorAll(".oc-corner-index").forEach((n) => n.remove());

      const badge = document.createElement("div");
      badge.className = "oc-corner-index";
      badge.textContent = jobInfluence.toString();

      let bgColor = COLORS.CPR.default; // 默认黑色
      const cprStatus = checkCPRRangeStatus(card, crimeName, jobName);

      if (cprStatus === null) {
        bgColor = COLORS.CPR.default;
      } else if (cprStatus === "yellow") {
        bgColor = COLORS.CPR.yellow;
      } else if (cprStatus === "green") {
        bgColor = COLORS.CPR.green;
      } else if (cprStatus === "red") {
        bgColor = COLORS.CPR.red;
      }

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
      const statusInfo = getJobStatusInfo(card, crimeName, jobName);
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
      const cprStatus = checkCPRRangeStatus(card, crimeName, jobName);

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
    const currentTab = getCurrentTab();
    // Completed页签不进行红字判定
    if (currentTab === "completed") return;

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
        titleEl.style.color = "#ff0000";
      }
    });
  }

  // /**
  //  * 禁用不应加入的 Join 按钮，并添加悬浮提示
  //  * - 特殊 OC 的所有 Join 按钮禁用
  //  * - 非特殊 OC 中 CPR 为红色且低于下限的岗位禁用
  //  * - CPR 为红色且高于上限的岗位不禁用，但添加悬浮提示
  //  * - 空转 >2 天的按钮添加"空转时间过长"提示（与已有提示合并）
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function disableJoinButtons(card) {
    // 回收脚本自己强制禁用的按钮：只处理带可回收标记的按钮，
    // 游戏原生 disabled 的按钮不带标记，故不会被误恢复。
    card.querySelectorAll("[data-oc-force-disabled]").forEach((btn) => {
      btn.disabled = false;
      delete btn.dataset.ocForceDisabled;
      // 同时清除我们设置的 title（可选，但 title 可能被后续覆盖）
      btn.removeAttribute("title");
    });

    const crimeName =
      card
        .querySelector(SEL.panelTitle)
        ?.textContent.trim() || "";
    const matchedCrime = findMatchingCrimeName(crimeName);
    // 不参与名单无条件排除；限制名单只在无真实成员时排除
    const excluded = isExcludedOC(card, matchedCrime);
    const isSpecial = excluded === EXCLUSION_REASON.SPECIAL;
    const isRestrictionNoMember =
      excluded === EXCLUSION_REASON.RESTRICTION_NO_MEMBER;

    const joinableSlots = readJoinableSlots(card);

    joinableSlots.forEach(({ joinBtn, jobName }) => {
      if (!joinBtn) return;

      // 先清除title，以便重新设置（但不清除可能由其他脚本设置的title，这里我们只管理自己的title）
      joinBtn.removeAttribute("title");

      if (jobName === null) return;

      // 获取禁用判定（与角标颜色共用同一份 CPR 归类）
      const baseDisable = shouldDisableJoin(
        isSpecial,
        classifyCPR(card, crimeName, jobName),
      );

      // 按钮禁用：不参与名单与限制名单（无成员）一并禁用，与角标提示保持一致
      const shouldDisable = baseDisable || isRestrictionNoMember;

      // 获取状态提示（与角标悬停提示一致）
      const statusInfo = getJobStatusInfo(card, crimeName, jobName);

      // 设置状态提示（无论禁用与否都显示）
      if (statusInfo) {
        joinBtn.title = statusInfo;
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

  // ==================== 排序函数（基于可加入岗位） ====================
  /**
   * 对犯罪卡片进行排序
   * 新规则：
   * 1. OC分为4个部分：列表1、列表2、列表3、特殊OC
   * 2. 非特殊OC分类（仅考虑可加入岗位）：
   *    - 所有可加入岗位判断结果全是red → 列表3
   *    - 有green或yellow → 列表1
   *    - 全为null 或 没有可加入岗位 或 其他情况 → 列表2
   * 3. 每个部分内部按状态优先级：expiring > paused > recruiting > active
   * 4. 同为active时按空转时间从小到大排序
   */
  function sortCrimeCards() {
    const firstCard = document.querySelector("[data-oc-id]");
    if (!firstCard) return;
    const container = firstCard.parentNode;
    const cards = Array.from(container.children).filter(
      (child) => child.matches && child.matches("[data-oc-id]"),
    );
    if (cards.length <= 1) return;

    const weight = { "": 0, expiring: 1, paused: 2, recruiting: 3, active: 4 };

    const getActiveSortValue = (card) => {
      const timerEl = card.querySelector(SEL.timer);
      const remaining = timerEl ? timerEl.textContent.trim() : "";
      const waitingCount = readJoinableSlots(card).length;
      if (waitingCount === 0) return 9999;
      return getIdleDays(remaining, waitingCount);
    };

    // 分组函数：返回 0（异常/置顶）、1（列表1）、2（列表2）、3（列表3）、4（特殊OC-始终置底）、5（动态限制OC-无成员置底）
    const getGroup = (card) => {
      const crimeName =
        card
          .querySelector(SEL.panelTitle)
          ?.textContent.trim() || "";
      const matchedCrime = findMatchingCrimeName(crimeName);

      // 异常状态：有"无planning有玩家"的岗位，置顶
      if (hasInvalidPlanningSlots(card)) {
        return 0;
      }

      // 特殊OC：始终置底；动态限制OC：无真实成员时置底；有成员则按正常CPR分组
      const excluded = isExcludedOC(card, matchedCrime);
      if (excluded === EXCLUSION_REASON.SPECIAL) {
        return 4;
      }
      if (excluded === EXCLUSION_REASON.RESTRICTION_NO_MEMBER) {
        return 5;
      }

      // 仅考虑可加入的槽位（显式 joinable 过滤）
      const joinableSlots = readJoinableSlots(card);
      if (joinableSlots.length === 0) {
        return 2; // 没有可加入岗位，归为列表2
      }

      let hasGreenYellow = false;
      let hasRed = false;
      let hasNull = false;

      for (const { jobName } of joinableSlots) {
        if (jobName === null) continue;
        const status = checkCPRRangeStatus(card, crimeName, jobName);
        if (status === "green" || status === "yellow") {
          hasGreenYellow = true;
          // 一旦有green/yellow，立即归为列表1，无需继续检查
          break;
        } else if (status === "red") {
          hasRed = true;
        } else {
          // null
          hasNull = true;
        }
      }

      if (hasGreenYellow) {
        return 1;
      } else if (hasRed && !hasNull) {
        // 只有red，没有null → 全red
        return 3;
      } else {
        return 2;
      }
    };

    cards.sort((a, b) => {
      const groupA = getGroup(a);
      const groupB = getGroup(b);
      if (groupA !== groupB) {
        return groupA - groupB; // 组号小的在前
      }
      // 同组内按状态和空转排序
      const statusA = getStatus(a);
      const statusB = getStatus(b);
      const weightA = weight[statusA] || 5;
      const weightB = weight[statusB] || 5;
      if (weightA !== weightB) {
        return weightA - weightB;
      }
      if (statusA === "active" && statusB === "active") {
        const valA = getActiveSortValue(a);
        const valB = getActiveSortValue(b);
        return valA - valB;
      }
      return 0;
    });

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
            // 重新排序
            requestAnimationFrame(() => sortCrimeCards());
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
