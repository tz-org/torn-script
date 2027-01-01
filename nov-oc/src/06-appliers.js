  // ==================== appliers ====================

  // /**
  //  * 确保槽位上存在角标节点：直接子元素中已有则复用（更新内容），
  //  * 没有才创建（#18）。tick 与全量刷新都不再先删后建。
  //  * @param {Element} slot - 槽位元素
  //  * @returns {Element} 角标节点
  //  */
  function ensureCornerBadge(slot) {
    const existing = slot.querySelector(":scope > .oc-corner-index");
    // 清理历史版本可能遗留在槽位深处的角标（正常只有直接子元素这一份）
    slot.querySelectorAll(".oc-corner-index").forEach((n) => {
      if (n !== existing) n.remove();
    });
    if (existing) return existing;
    const badge = document.createElement("div");
    badge.className = "oc-corner-index";
    slot.appendChild(badge);
    return badge;
  }

  // /**
  //  * 为卡片中每个岗位添加权重角标（右下角）：更新或创建，节点复用（#18）。
  //  * 数值 / 底色 / 悬停提示全部消费同一份卡事实（readCardFacts），
  //  * 每卡每轮只算一次；重复调用结果一致。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  */
  function applyCornerNumbers(card, facts) {
    const notOpening = facts.notOpening;
    if (!notOpening) return;

    // 允许徽标出格
    notOpening.style.overflow = "visible";

    for (const sf of facts.slots) {
      const child = sf.slot;
      const cs = getComputedStyle(child);
      if (cs.position === "static") child.style.position = "relative";
      child.style.overflow = "visible";

      const badge = ensureCornerBadge(child);
      badge.textContent = sf.jobInfluence.toString();

      // 底色只按 CPR 状态着色（不因名单排除而变红），规则层结论
      const bgColor = getBadgeBackgroundColor(sf.cpr ? sf.cpr.status : null);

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

      // 悬停提示（仅对OC_NOT_DO、RESTRICTION_OC_LIST和CPRRange中的OC生效）；
      // 节点复用后无提示时必须清除，不得残留上一轮的值
      if (sf.hint) {
        badge.title = sf.hint;
      } else {
        badge.removeAttribute("title");
      }
    }
  }

  // applier 显式列表（#18）：新增 applier 只需在此登记。
  const SLOT_APPLIERS = [
    disableJoinButtons,
    applyJoinButtonHighlights,
    applyPlanningIconCheck,
  ];

  // /**
  //  * 覆盖层之外的 applier 共享尾段：refreshCard 的全量路径与 tick 路径都经
  //  * 这里调用；各 applier 幂等，可重复调用结果一致。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  */
  function applySlotAppliers(card, facts) {
    for (const apply of SLOT_APPLIERS) {
      apply(card, facts);
    }
  }

  // /**
  //  * 为可加入的 Join 按钮添加内包边（基于空转时间和CPR状态）
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  */
  function applyJoinButtonHighlights(card, facts) {
    // 只处理可加入槽位（显式 joinable 过滤，与禁用/排序同一口径）
    if (facts.waitingCount === 0 || !facts.remaining) return;

    const idleDays = facts.idleDays;

    for (const sf of facts.joinableSlots) {
      if (!sf.joinBtn) continue;
      if (sf.jobName === null) continue;
      const cprStatus = sf.cpr ? sf.cpr.status : null;

      // 清除可能已有的内包边样式
      sf.joinBtn.style.boxShadow = "";

      // 获取并应用内包边样式
      const boxShadow = getBoxShadowStyle(cprStatus, idleDays);
      if (boxShadow) {
        sf.joinBtn.style.boxShadow = boxShadow;
      }
    }
  }

  // /**
  //  * 检查岗位planning状态，标题变红（仅对有玩家的岗位）
  //  * - 有planning图标 → 正常（玩家正在planning）
  //  * - 无planning但有validSlot → 标题变红（玩家状态异常）
  //  * - 无planning且无validSlot → 空位，不处理
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  */
  function applyPlanningIconCheck(card, facts) {
    // 排班页签矩阵：Completed 不做红字；Planning/Recruiting/Unknown 均红字。
    // 页签每轮只识别一次（getRoundTab），全轮共享同一份矩阵结论。
    if (!judgePlanningEffects(getRoundTab()).redText) return;

    for (const w of facts.wrappers) {
      // 清除之前设置的样式
      w.wrapper.style.boxShadow = "";
      if (w.titleEl) {
        w.titleEl.style.color = "";
      }

      // 无planning但有玩家 → 标题变红（anomaly 已含槽位头部与主体存在的判定）
      if (w.anomaly && w.titleEl) {
        w.titleEl.style.color = RULES.colors.planningRed;
      }
    }
  }

  // /**
  //  * 禁用不应加入的 Join 按钮，并添加悬浮提示
  //  * - 名单排除（不参与名单 / 限制名单无成员）的所有可加入槽位禁用，最终决定权在排除结论
  //  * - 非排除 OC 中 CPR 为红色且读不到 / 低于绿区下限的岗位禁用
  //  * - CPR 为红色且高于绿区上限的岗位不禁用，但添加悬浮提示
  //  * - title 只管理本脚本设置过的值（data-oc-title 标记），不碰其他脚本的 title
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} facts - readCardFacts 的卡事实
  //  */
  function disableJoinButtons(card, facts) {
    // 回收脚本自己强制禁用的按钮：只处理带可回收标记的按钮，
    // 游戏原生 disabled 的按钮不带标记，故不会被误恢复。
    card.querySelectorAll("[data-oc-force-disabled]").forEach((btn) => {
      btn.disabled = false;
      delete btn.dataset.ocForceDisabled;
      clearOwnTitle(btn);
    });

    // 排除结论与 CPR 归类共用 facts 中同一份结论
    const excluded = facts.exclusion;

    for (const sf of facts.joinableSlots) {
      const joinBtn = sf.joinBtn;
      if (!joinBtn) continue;

      // 只清除本脚本设置过的 title，以便重新设置；游戏/其他脚本的 title 不动
      clearOwnTitle(joinBtn);

      if (sf.jobName === null) continue;

      // 获取禁用判定（与角标颜色共用同一份 CPR 归类；名单排除具有最终决定权）
      const shouldDisable = shouldDisableJoin(excluded, sf.cpr);

      // 获取状态提示（与角标悬停提示一致），无论禁用与否都显示，
      // 并标记归属以便后续只清理自己的值
      if (sf.hint) {
        joinBtn.title = sf.hint;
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
    }
  }

  // /**
  //  * 统一刷新入口（#18）：全量路径（applyOverlays / 新卡批次，经
  //  * refreshCardsWithSortKeys）与单卡倒计时 tick 路径（timer observer 回调）
  //  * 都只经本函数刷新单卡。每次调用先读一次卡事实，角标、覆盖层块、Join、
  //  * 排班全部消费同一份结论；applier 幂等，重复调用结果一致。
  //  * 轮次边界由调用方负责：批量路径在批次开始时 beginProcessingRound，
  //  * tick 回调每次先 beginProcessingRound。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {Object} [options]
  //  * @param {boolean} [options.isCompletedPage=false] - Completed 页签只画角标
  //  * @param {boolean} [options.createOverlayIfMissing=false] - 全量路径创建缺失
  //  *   覆盖层并确保倒计时监听；tick 路径保持既有行为面（不创建，只刷新已存在的）
  //  * @returns {Object} readCardFacts 的卡事实（供批量路径计算排序键复用）
  //  */
  function refreshCard(
    card,
    { isCompletedPage = false, createOverlayIfMissing = false } = {},
  ) {
    const facts = readCardFacts(card);

    // 角标单一应用路径：全量与 tick 都只在这里更新（节点复用）
    applyCornerNumbers(card, facts);

    // Completed页签只需要CPR角标
    if (isCompletedPage) return facts;

    if (isShowOverlay) {
      if (createOverlayIfMissing) ensureOverlay(card);
      const o = getOverlayState(card);
      if (o) renderOverlay(o, facts);
      if (createOverlayIfMissing) ensureTimerObserver(card);
    }

    // 覆盖层存在时块渲染与 applier 全集一起刷新；覆盖层未能创建时
    // （失败/成功卡片、isShowOverlay 关闭）兜底补跑其余 applier，保持原有行为面。
    applySlotAppliers(card, facts);
    return facts;
  }

  // /**
  //  * 批量刷新一个处理轮次：全量刷新与新卡批次两条路径共用（#18）。
  //  * 轮次开始重置轮次缓存，页签每轮识别一次；每卡刷新一次并即时计算排序键，
  //  * 排序与渲染共享同一份卡事实。
  //  * @param {Element[]|NodeList} cards - 本轮要刷新的卡片
  //  * @returns {{isCompletedPage: boolean, keys: Map}} 页签门控与每卡排序键
  //  */
  function refreshCardsWithSortKeys(cards) {
    beginProcessingRound();
    const tab = getRoundTab();
    const isCompletedPage = tab === "completed";
    const planningEffects = judgePlanningEffects(tab);
    const keys = new Map();
    for (const card of cards) {
      const facts = refreshCard(card, {
        isCompletedPage,
        createOverlayIfMissing: true,
      });
      if (!isCompletedPage) {
        // 每卡每轮排序键只算一次，与渲染消费同一份 facts
        keys.set(card, computeCardSortKey(collectSortFacts(facts, planningEffects)));
      }
    }
    return { isCompletedPage, keys };
  }

  // /**
  //  * 对当前所有犯罪卡片应用全部功能（全量刷新路径入口）
  //  */
  function applyOverlays() {
    const { isCompletedPage, keys } = refreshCardsWithSortKeys(
      document.querySelectorAll("[data-oc-id]"),
    );
    // Completed页面不执行排序
    if (!isCompletedPage) {
      // 排序使用requestAnimationFrame避免阻塞主线程；排序键已在轮内算好
      requestAnimationFrame(() => sortCrimeCards(keys));
    }
  }
