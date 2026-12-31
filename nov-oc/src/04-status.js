  // ==================== 数据同步状态显示 ====================

  let msgContainer = null;
  let syncCooldown = false;

  /**
   * 获取状态显示容器的父元素
   */
  function getStatusContainerParent() {
    const linksWrap = document.querySelector(".links-top-wrap");
    if (linksWrap) {
      return linksWrap;
    }
    const linksList = document.querySelector("#top-page-links-list");
    if (linksList) {
      return linksList;
    }
    const h4 = document.querySelector("#skip-to-content");
    if (h4) {
      const contentTitle = h4.closest(".content-title");
      if (contentTitle) return contentTitle;
    }
    return document.body;
  }

  /**
   * 创建数据同步状态显示容器
   */
  function createStatusContainer() {
    // 检查DOM中是否已存在按钮（页面刷新/切换时复用）
    const existingContainer = document.getElementById("novoc-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      return msgContainer;
    }

    if (msgContainer) return msgContainer;
    msgContainer = document.createElement("div");
    msgContainer.id = "novoc-sync-status";
    Object.assign(msgContainer.style, {
      display: "inline-flex",
      alignItems: "center",
      padding: "3px 8px",
      marginLeft: "60px",
      borderRadius: "4px",
      fontSize: "12px",
      color: "#fff",
      fontFamily: "inherit",
      cursor: "pointer",
      flexShrink: "0",
    });

    // 添加样式
    if (!document.getElementById("novoc-sync-style")) {
      const style = document.createElement("style");
      style.id = "novoc-sync-style";
      style.textContent = `
        #novoc-sync-status {
          max-width: 100px;
          flex-shrink: 0;
          overflow: hidden;
          justify-content: center;
        }
        #novoc-sync-status .novoc-status-text {
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          flex-shrink: 0;
        }
        #novoc-sync-status .novoc-status-time {
          font-size: 10px;
          opacity: 0.8;
          margin-left: 4px;
          white-space: nowrap;
          flex-shrink: 0;
        }
      `;
      document.head.appendChild(style);
    }

    const parent = getStatusContainerParent();
    // 插入到 #top-page-links-list 之后（作为兄弟元素）
    const linksList = parent.querySelector("#top-page-links-list");
    if (linksList && linksList.nextSibling) {
      parent.insertBefore(msgContainer, linksList.nextSibling);
    } else if (linksList) {
      parent.insertBefore(msgContainer, linksList.nextSibling);
    } else {
      parent.insertBefore(msgContainer, parent.firstChild);
    }
    return msgContainer;
  }

  function showLoadingMessage() {
    const container = createStatusContainer();
    container.style.background = "#4682b4";
    container.innerHTML = `<span class="novoc-status-text">加载中...</span>`;
    container.style.cursor = "default";
    container.onclick = null;
    container.style.display = "flex";
  }

  function showSuccessMessage(showTimestamp = false) {
    const container = createStatusContainer();
    container.style.background = "#62a362";

    let innerHTML = '<span class="novoc-status-text">已加载</span>';

    if (showTimestamp) {
      const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
      const agoStr = lastUpdate ? getTimeAgo(lastUpdate) : "从未更新";
      innerHTML += `<span class="novoc-status-time">${agoStr}</span>`;
    }

    container.innerHTML = innerHTML;
    container.title = "点击手动同步数据";
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  function showErrorMessage(usingOldData = false) {
    const container = createStatusContainer();
    container.style.background = "#c92a2a";
    const text = usingOldData ? "失败 · 当前使用旧数据" : "失败";
    container.innerHTML = `<span class="novoc-status-text">${text}</span>`;
    container.title = "点击手动同步数据";
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  /**
   * 拉取失败提示：有旧缓存时明确告知正在使用旧数据，避免静默退回内置默认权重。
   */
  function showFetchFailureMessage() {
    // 五张表任一有旧数据即视为可回退，不只检查 INFLUENCE：
    // 名单类 OC 常无权重数据，但仍有可复用的旧名单缓存。
    // 存储形状由表声明描述：名单表存数组，映射表存对象。
    const hasEntries = (table) => {
      const value = GM_getValue(tableStorageKey(table), null);
      if (value === null || value === undefined) return false;
      if (isListTable(table)) {
        return Array.isArray(value) && value.length > 0;
      }
      if (typeof value === "object") return Object.keys(value).length > 0;
      return true;
    };
    const hasOldData = TABLES.some(hasEntries);
    showErrorMessage(hasOldData);
  }

  /**
   * 处理手动同步点击
   */
  async function onManualSyncClick() {
    if (syncCooldown) return;
    syncCooldown = true;
    setTimeout(() => {
      syncCooldown = false;
    }, 500);

    console.log(`[数据] 手动同步开始: ${DATA_CONFIG.url}`);
    removeAllMessages();
    showLoadingMessage();

    const startedAt = Date.now();
    let success = false;
    try {
      await fetchAllData();
      success = true;
    } catch (error) {
      success = false;
    }

    // 保证「加载中...」至少可见一小段时间：CDN 秒回时用户否则会以为点击无效
    const elapsed = Date.now() - startedAt;
    if (elapsed < 600) {
      await new Promise((resolve) => setTimeout(resolve, 600 - elapsed));
    }

    if (success) {
      console.log("[数据] 手动同步成功");
      showSuccessMessage(true);
    } else {
      console.error("[数据] 手动同步失败");
      showFetchFailureMessage();
    }

    // 同步后重新加载数据（包含默认值检查）
    loadDataFromStorage();
    applyOverlays();
  }

  function removeAllMessages() {
    // 检查DOM中是否已存在按钮，如果存在则显示出来
    const existingContainer = document.getElementById("novoc-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      msgContainer.style.display = "flex";
      return;
    }
    if (msgContainer) {
      msgContainer.style.display = "none";
    }
  }
