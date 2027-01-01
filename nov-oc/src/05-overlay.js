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
  //  * 覆盖层块渲染：只更新五个区块的文本与底色（#18）。
  //  * 全量刷新路径（经 refreshCard）与单卡倒计时 tick 路径（经 timer observer
  //  * 回调 → refreshCard）都传入当轮 readCardFacts 的同一份卡事实，两条路径
  //  * 产出完全一致的显示。所有输入均来自当轮事实，不使用创建时闭包旧值
  //  * （追认修复 b：OC 改名后 tick 按新名称判定）；角标与 Join/排班 applier
  //  * 由 refreshCard 统一调用（追认修复 a：tick 路径同样重跑全部 applier）。
  //  * @param {Object} o - 覆盖层元素对象（scenario._ocOverlay，由调用点传入）
  //  * @param {Object} facts - 当轮 readCardFacts 的卡事实
  //  */
  function renderOverlay(o, facts) {
    // 更新状态
    o.statusEl.textContent = statusIcon(facts.status);
    o.statusEl.style.backgroundColor = statusColor(facts.status);

    // 更新计时器区域（计时模式按六态状态表）
    if (getStatusMeta(facts.status).timer === "recruiting") {
      // 显示空位总天数，格式 dd:hh:mm:ss
      o.timerEl.textContent = formatRecruitingTimer(facts.waitingCount);
    } else {
      o.timerEl.textContent = facts.remaining;
    }
    o.timerEl.style.backgroundColor = statusColor(facts.status);

    // 获取本地显示信息（规则层纯判定，名单排除优先于任何状态）
    const localInfo = getLocalDisplayInfo({
      exclusion: facts.exclusion,
      status: facts.status,
      waitingCount: facts.waitingCount,
      remaining: facts.remaining,
    });
    o.localEl.textContent = localInfo.text;
    o.localEl.title = localInfo.title;
    o.localEl.style.backgroundColor = localInfo.bgColor;

    // 根据配置设置名称和等级的背景色
    if (isUseLevelColor && facts.levelVal) {
      const levelColor =
        window.getComputedStyle(facts.levelVal).color || "inherit";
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

    o.nameEl.textContent = facts.crimeName || "Unknown";
    o.levelEl.textContent = `Lv.${facts.crimeLevel}`;

    // 如果使用自定义颜色，统一所有块的颜色
    if (!isUseLevelColor) {
      applyCustomColorToOverlay(o);
    }
  }

  // /**
  //  * 读取卡片的覆盖层元素对象；覆盖层不存在（失败/成功卡片、未启用）时返回 null。
  //  * refreshCard 与 ensureTimerObserver 共用同一守卫口径。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Object|null} scenario._ocOverlay 或 null
  //  */
  function getOverlayState(card) {
    const scenario = card.querySelector(SEL.scenario);
    return (scenario && scenario._ocOverlay) || null;
  }
