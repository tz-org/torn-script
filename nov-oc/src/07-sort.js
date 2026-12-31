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
