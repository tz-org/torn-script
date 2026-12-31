  // ==================== 启动脚本 ====================

  async function initData() {
    window.__novocSyncClick = onManualSyncClick;
    removeAllMessages();

    // 并行执行：启动页面监听 + 数据获取
    // 1. 先启动页面监听，立即响应页面变化
    startWatchingForCrimesList(applyOverlays);

    // 2. 同时加载本地数据（同步）
    loadDataFromStorage();

    // 3. 异步获取远程数据（不阻塞页面渲染）
    if (shouldRefreshData()) {
      showLoadingMessage();
      // 不等待完成，先让页面显示
      fetchAllData()
        .then(() => {
          showSuccessMessage(true);
          // 数据更新后重新应用覆盖
          loadDataFromStorage();
          requestAnimationFrame(() => applyOverlays());
        })
        .catch((error) => {
          showFetchFailureMessage();
        });
    } else {
      showSuccessMessage(true);
    }
  }

  initData();
