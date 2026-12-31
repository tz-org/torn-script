  // ==================== 观察者 ====================

  // 已挂倒计时监听的卡片，供移除时断开
  const cardsWithTimerObserver = new Set();

  // /**
  //  * 释放卡片的倒计时 MutationObserver：断开、置空、移出登记表。
  //  * 除 ensureTimerObserver 的创建处外，它是唯一读写 _ocOverlay._observer 的位置。
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function releaseTimerObserver(card) {
    const scenario = card.querySelector(SEL.scenario);
    const observer =
      scenario && scenario._ocOverlay && scenario._ocOverlay._observer;
    if (observer) observer.disconnect();
    // 置空 _observer：卡片若被重新插入，重建条件 !o._observer 才能成立；
    // 卡片 ID 的归还由调用方 disconnectDetachedCardObservers 负责。
    if (scenario && scenario._ocOverlay) scenario._ocOverlay._observer = null;
    cardsWithTimerObserver.delete(card);
  }

  // /**
  //  * 确保卡片的倒计时 MutationObserver 存在（只在全量路径调用，#18）。
  //  * 去重：已有监听（含卡片重新插入前未释放的场景）不再重复创建。
  //  * tick 回调与全量路径共用同一刷新入口 refreshCard，保证覆盖层所有区块
  //  * 与全部 applier 每 tick 一起刷新（追认修复 a/b 的行为面不变）。
  //  * @param {Element} card - 犯罪卡片元素
  //  */
  function ensureTimerObserver(card) {
    const o = getOverlayState(card);
    if (!o || o._observer) return;
    const timerSrc = card.querySelector(SEL.timer);
    if (!timerSrc) return;
    o._observer = new MutationObserver(() => {
      // tick 是一个独立处理轮次：先重置轮次缓存，再走统一刷新入口
      beginProcessingRound();
      refreshCard(card);
    });
    o._observer.observe(timerSrc, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    cardsWithTimerObserver.add(card);
  }

  // ==================== 卡片列表出现/消失监听 ====================

  let listAppearObserver = null;
  let listRemovalObserver = null;
  let currentListElement = null;
  let processedCardIds = new Set(); // 已处理的卡片ID集合

  // /**
  //  * 开始监听 [data-oc-id] 元素的出现和变化
  //  * @param {Function} callback - 当卡片列表首次出现时的回调
  //  */
  function startWatchingForCrimesList(callback) {
    if (listAppearObserver) listAppearObserver.disconnect();
    let lastRun = 0;
    const interval = 200;
    listAppearObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      const list = document.querySelectorAll("[data-oc-id]");
      if (list.length > 0) {
        const first = list[0];
        if (!currentListElement) {
          // 首次出现：正常处理所有卡片
          if (isDebugMode)
            console.log("[data-oc-id] 出现了,一共 " + list.length + " 个");
          currentListElement = first;
          // 标记所有卡片为已处理
          list.forEach((card) => {
            processedCardIds.add(card.dataset.ocId);
          });
          callback();
          watchCrimesListRemoval(first, callback);
        } else {
          // 列表已存在：检测是否有新卡片
          const newCards = [];
          list.forEach((card) => {
            const cardId = card.dataset.ocId;
            if (!processedCardIds.has(cardId)) {
              newCards.push(card);
              processedCardIds.add(cardId);
            }
          });
          if (newCards.length > 0) {
            if (isDebugMode)
              console.log(
                "[data-oc-id] 检测到新卡片 " + newCards.length + " 个",
              );
            // 新卡批次是一个处理轮次：与全量路径共用批量刷新入口（#18）
            const { isCompletedPage, keys } =
              refreshCardsWithSortKeys(newCards);
            // 重新排序；Completed 页签不排序（与 applyOverlays 行为面一致）
            if (!isCompletedPage) {
              requestAnimationFrame(() => sortCrimeCards(keys));
            }
          }
        }
      }
    });

    listAppearObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
    if (isDebugMode) console.log("🔍 开始监听 [data-oc-id] 的出现和变化");
  }

  // /**
  //  * 断开已脱离文档的卡片的倒计时监听，并归还其卡片 ID 以便重新插入后重建
  //  * 由列表移除钩子的回调调用，不额外新建监听
  //  */
  function disconnectDetachedCardObservers() {
    cardsWithTimerObserver.forEach((card) => {
      if (document.body.contains(card)) return;
      releaseTimerObserver(card);
      processedCardIds.delete(card.dataset.ocId);
    });
  }

  // /**
  //  * 监听卡片列表的移除（用于重新监听）
  //  * @param {Element} listElement - 卡片列表中的任意一个卡片（用于获取父容器）
  //  * @param {Function} callback - 当列表被移除时重新执行的回调
  //  */
  function watchCrimesListRemoval(listElement, callback) {
    const parent = listElement.parentNode;
    if (!parent) {
      currentListElement = null;
      processedCardIds.clear();
      disconnectDetachedCardObservers();
      return startWatchingForCrimesList(callback);
    }
    let lastRun = 0;
    const interval = 200;
    listRemovalObserver = new MutationObserver((records) => {
      // 卡片被移除时立即断开其倒计时监听。此步不参与下面的节流：
      // 移除若恰好落在节流窗口内，之后再无变更，监听就永远不会被清理。
      if (records.some((record) => record.removedNodes.length > 0)) {
        disconnectDetachedCardObservers();
      }
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      if (!document.body.contains(listElement)) {
        if (isDebugMode) console.log("[data-oc-id] 被移除了");
        listRemovalObserver.disconnect();
        currentListElement = null;
        processedCardIds.clear();
        startWatchingForCrimesList(callback);
      }
    });

    listRemovalObserver.observe(parent, { childList: true, subtree: true });
    if (isDebugMode) console.log("👀 开始监听 [data-oc-id] 的消失与变化");
  }
