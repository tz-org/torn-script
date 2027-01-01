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
  //  * 读取给定容器的槽位上下文——渲染层唯一的槽位 DOM 读取入口。
  //  * notOpening 容器由调用方（readCardFacts）单次查询传入，本函数不再自行
  //  * 查容器。槽位 = notOpening 容器的直接子元素（岗位 wrapper）；可加入
  //  * 空位 = 带 waitingJoin 类的槽位。Torn DOM 结构不变量（已在快照夹具
  //  * 验证：92 槽位全部是 notOpening 直接子元素、53 个 waitingJoin 全部是
  //  * 槽位自身、每卡恰好一个 notOpening 容器）：「全量槽位」（角标用）与
  //  * 「可加入槽位」（高亮/禁用/排序用）是同一份列表的两个视图，只由
  //  * joinable 显式字段区分，不再各自隐式查询。Torn 改版（哈希 class
  //  * 失效）时只需修 readCardFacts 的容器查询与这里一处读取逻辑。
  //  * 注：原实现角标只遍历第一个 notOpening 容器，其余三处全卡查询
  //  * waitingJoin；单容器不变量下两者重合，统一取全卡范围（否则多容器
  //  * 场景无法同时满足两侧原语义）。
  //  * @param {NodeList|Array<Element>} containers - notOpening 容器集合（调用方单次查询所得）
  //  * @returns {Array<{slot: Element, joinBtn: Element|null, jobName: string|null, joinable: boolean}>}
  //  *   jobName 为槽位标题文本（元素缺失时为 null，空串原样保留）
  //  */
  function readSlots(containers) {
    const slots = [];
    for (const container of containers) {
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

  // ==================== 处理轮次内的页签识别 ====================
  // /**
  //  * 当前处理轮次的页签识别结果：每轮只调用 getCurrentTab 一次（#18）。
  //  * 轮次边界由 beginProcessingRound 划定（批量刷新一批一次、tick 一次），
  //  * 轮内页签不会中途变化——全部消费方共享同一份结论。
  //  * @returns {string} 'recruiting' | 'planning' | 'completed' | 'unknown'
  //  */
  function getRoundTab() {
    if (PROCESSING_ROUND.tab === null) {
      PROCESSING_ROUND.tab = getCurrentTab();
    }
    return PROCESSING_ROUND.tab;
  }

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

  // ==================== 单卡事实（每卡每轮只读一次） ====================
  // /**
  //  * 读取单张卡片的全部 DOM 事实——每卡每轮只调用一次（#18）。
  //  * 覆盖层块、角标、Join 禁用/描边、排班红字与排序键全部消费返回值，
  //  * 不再各自重读 DOM；调用方负责轮次边界（轮次开始时已 beginProcessingRound）。
  //  * 名称匹配与排除结论在本函数内只算一次，由全部消费方共享。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {object} 卡事实：
  //  *   card / notOpening（首个槽位容器，角标溢出样式用）/
  //  *   crimeName（页面标题，缺失为 ""，显示兜底 "Unknown" 由消费方处理）/
  //  *   crimeLevel（缺失为 "?"）/ levelVal / matchedCrime / exclusion /
  //  *   status / remaining（倒计时文本，缺失为 ""）/
  //  *   slots（全量槽位事实，含 cpr 归类、jobInfluence、hint）/
  //  *   joinableSlots / waitingCount / idleDays /
  //  *   wrappers（排班事实：wrapper / titleEl / anomaly）/
  //  *   planningAnomaly（是否存在排班异常岗位）
  //  */
  function readCardFacts(card) {
    const titleEl = card.querySelector(SEL.panelTitle);
    const levelVal = card.querySelector(SEL.levelValue);
    const timerSrc = card.querySelector(SEL.timer);
    const crimeName = titleEl ? titleEl.textContent.trim() : "";
    const crimeLevel = levelVal ? levelVal.textContent.trim() : "?";
    const remaining = timerSrc ? timerSrc.textContent.trim() : "";
    const status = getStatus(card);

    // 名称匹配按轮次缓存（PROCESSING_ROUND.nameMatches）
    const matchedCrime = findMatchingCrimeName(crimeName);

    // notOpening 容器每卡每轮只查一次：槽位读取、排除判定与角标溢出样式
    // 共用同一份容器结论（#18 查询级单读）
    const notOpeningContainers = card.querySelectorAll(SEL.notOpening);
    const notOpening = notOpeningContainers[0] ?? null;
    const slots = readSlots(notOpeningContainers);
    // 排除判定每卡每轮只算一次，覆盖层/角标/Join/排序共享；
    // 缺槽位容器时 judgeExclusion 保持不排除（沿用 1.6.12 行为）
    const exclusion = judgeExclusion(matchedCrime, RUNTIME_DATA, {
      hasNotOpening: notOpening !== null,
      hasRealMember: notOpening
        ? notOpening.querySelectorAll(SEL.validSlot).length > 0
        : false,
    });

    const joinableSlots = slots.filter((s) => s.joinable);
    const waitingCount = joinableSlots.length;
    const idleDays = getIdleDays(remaining, waitingCount);
    // 「空转时间过长」提示：remaining 为空时 idleDays 为 0，
    // 与旧实现「读不到倒计时则无提示」数值等价
    const idleTooLong = !exclusion && idleDays > RULES.idleTooLongDays;

    // 每槽位事实：CPR 归类（读 CPR 每岗每轮一次）、权重角标数值、悬浮提示各只算一次；
    // 角标 / Join 禁用 / Join 描边共用同一份归类结论
    const slotFacts = slots.map((s) => {
      const cpr =
        s.jobName === null ? null : classifyCPR(card, matchedCrime, s.jobName);
      return {
        ...s,
        cpr,
        // 权重缺失按 0 显示；岗位 label 缺失时按 "Unknown" 查询，结果同样为 0
        jobInfluence: Math.round(
          getInfluenceFor(matchedCrime, s.jobName ?? "Unknown") ?? 0,
        ),
        hint: composeSlotHint({ exclusion, cprHint: getCprHint(cpr), idleTooLong }),
      };
    });
    // 可加入槽位视图必须引用 enrich 后的槽位事实（含 cpr/hint），
    // 与角标共用同一份归类结论；数量与原始过滤一致
    const joinableSlotFacts = slotFacts.filter((s) => s.joinable);

    // 排班事实：每岗位只解析一次；红字 applier 与排序置顶共用同一份结论
    const wrappers = Array.from(card.querySelectorAll(SEL.jobWrapper)).map(
      (wrapper) => {
        const slotIcon = wrapper.querySelector(SEL.slotIcon);
        const slotBody = wrapper.querySelector(SEL.slotBody);
        const anomaly =
          !!slotIcon &&
          !!slotBody &&
          !slotIcon.querySelector(SEL.planning) &&
          slotBody.matches(SEL.validSlot);
        return {
          wrapper,
          titleEl: wrapper.querySelector(SEL.jobTitle),
          anomaly,
        };
      },
    );

    return {
      card,
      notOpening,
      crimeName,
      crimeLevel,
      levelVal,
      matchedCrime,
      exclusion,
      status,
      remaining,
      slots: slotFacts,
      joinableSlots: joinableSlotFacts,
      waitingCount,
      idleDays,
      wrappers,
      planningAnomaly: wrappers.some((w) => w.anomaly),
    };
  }
