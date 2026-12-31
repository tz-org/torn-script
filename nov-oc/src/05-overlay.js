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

    // 单卡事实只读一次：名称匹配与排除结论每轮只算一次，
    // 本地块 / 角标 / Join applier 都消费同一份规则层结论
    const matchedCrime = findMatchingCrimeName(crimeName);
    const exclusion = isExcludedOC(card, matchedCrime);
    const waitingCount = readJoinableSlots(card).length;

    // 更新状态
    o.statusEl.textContent = statusIcon(status);
    o.statusEl.style.backgroundColor = statusColor(status);

    // 更新计时器区域（计时模式按六态状态表）
    if (getStatusMeta(status).timer === "recruiting") {
      // 显示空位总天数，格式 dd:hh:mm:ss
      o.timerEl.textContent = formatRecruitingTimer(waitingCount);
    } else {
      o.timerEl.textContent = remaining;
    }
    o.timerEl.style.backgroundColor = statusColor(status);

    // 获取本地显示信息（规则层纯判定，名单排除优先于任何状态）
    const localInfo = getLocalDisplayInfo({
      exclusion,
      status,
      waitingCount,
      remaining,
    });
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
