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
