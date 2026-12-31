  // ==================== 排序函数（规则层消费方） ====================
  // 分组、状态权重、等玩家置顶、排除置底与 active 空转排序全部由规则层
  // 纯函数（judgePlanningEffects / computeCardSortKey / compareCardSortKeys）
  // 计算，本层只消费同一份卡事实与排序键，不内联分组号、权重数字或状态字符串；
  // 比较函数不读 DOM、不重算排序键。

  // /**
  //  * 由卡事实派生排序事实（纯映射，#18）：与渲染/角标/Join 共用
  //  * readCardFacts 的同一份结论，不再单独读 DOM。
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  * @param {{redText: boolean, pinTop: boolean}} planningEffects - 当前页签的排班矩阵结论
  //  * @returns {{planningTop: boolean, exclusion: string|null, status: string,
  //  *   joinableCprStatuses: Array<string|null>, waitingCount: number, idleDays: number}}
  //  */
  function collectSortFacts(facts, planningEffects) {
    return {
      // 排班异常置顶仅在矩阵允许的页签（Planning）生效
      planningTop: planningEffects.pinTop && facts.planningAnomaly,
      exclusion: facts.exclusion,
      status: facts.status,
      // 仅考虑可加入槽位（显式 joinable 过滤）；岗位 label 缺失的槽位不可判定，跳过；
      // 无 CPR 区间定义记为 null（与 checkCPRRangeStatus 口径一致）
      joinableCprStatuses: facts.joinableSlots
        .filter((s) => s.jobName !== null)
        .map((s) => (s.cpr ? s.cpr.status : null)),
      waitingCount: facts.waitingCount,
      idleDays: facts.idleDays,
    };
  }

  // /**
  //  * 对犯罪卡片进行排序：只有非 Completed 页签会调用（见 applyOverlays 与
  //  * 新卡批次路径）。排序键由调用方在轮内预计算传入；rAF 前新插入、不在
  //  * 预计算集合里的卡片单独补算（自成小轮，页签每轮识别一次）。
  //  * 分组顺序：排班异常置顶（仅 Planning）→ 等玩家置顶 → 优质 → 普通 →
  //  * 全红 → 不参与置底 → 限制无成员置底；排除名单卡即使同时等玩家也置底。
  //  * 组内按状态权重（expiring 1 → paused 2 → recruiting 3 → active 4 →
  //  * 其他 5），同为 active 按空转天数升序（无可加入空位取 9999），
  //  * 其余相同保持原相对顺序（稳定排序）。
  //  * @param {Map} [precomputedKeys] - 轮内预计算的每卡排序键
  //  */
  function sortCrimeCards(precomputedKeys) {
    const firstCard = document.querySelector("[data-oc-id]");
    if (!firstCard) return;
    const container = firstCard.parentNode;
    const cards = Array.from(container.children).filter(
      (child) => child.matches && child.matches("[data-oc-id]"),
    );
    if (cards.length <= 1) return;

    const keys = precomputedKeys || new Map();
    const missing = cards.filter((card) => !keys.has(card));
    if (missing.length > 0) {
      // 轮次外新插入的卡片：补算自成一个小轮（页签整批只识别一次，
      // 排序事实每卡只读一次，与渲染消费同一派生口径）
      beginProcessingRound();
      const planningEffects = judgePlanningEffects(getRoundTab());
      for (const card of missing) {
        keys.set(
          card,
          computeCardSortKey(
            collectSortFacts(readCardFacts(card), planningEffects),
          ),
        );
      }
    }

    cards.sort((a, b) => compareCardSortKeys(keys.get(a), keys.get(b)));

    cards.forEach((card) => container.appendChild(card));
  }
