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
