  // ==================== 辅助工具函数 ====================

  // /**
  //  * 根据页面显示名模糊匹配标准犯罪名（取最长匹配）。
  //  * 候选集取五张表的并集：名单类 OC 常常没有 INFLUENCE 权重数据，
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
    RUNTIME_DATA.MANAGER_CARE.forEach((k) => candidates.add(k));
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
  //  * 角标颜色、悬浮提示、按钮禁用、管理员关注置顶共用这一份区间拆解与比较，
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
