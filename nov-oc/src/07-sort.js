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
        const status = checkCPRRangeStatus(card, matchedCrime, jobName);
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
