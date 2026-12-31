  // ==================== 用户配置 ====================
  const isDebugMode = false; // 调试模式（开启后显示更多日志）
  const isShowOverlay = true; // 是否启用简化覆盖层
  const isUseLevelColor = false; // 是否使用等级原本颜色（false 则使用自定义固定色）

  // 自定义颜色（isUseLevelColor = false 时生效）
  const COLOR_CRIME_NAME_BG = "#777777"; // 蓝灰色背景
  const COLOR_CRIME_NAME_TEXT = "#ffffff"; // 白色文字

  // ==================== DOM 选择器集中配置（兼容 Torn 多版哈希 class）====================
  // 每个值为逗号分隔的选择器列表，同时兼容新旧 class；Torn 更新时只需改这里
  const SEL = {
    jobWrapper:    ".wrapper___oNsT_, .wrapper___QkQL5",          // 岗位槽
    jobTitle:      ".title___cCGsf, .title___d55Wy",              // 岗位名
    successChance: ".successChance___lNDXF, .successChance___GUnnx",
    notOpening:    ".notOpening___AAAAm, .notOpening____hcIm",
    validSlot:     ".validSlot___QOdxL, .validSlot___Qgbiv",      // 有成员的有效槽
    phase:         ".phase___FgYPe, .phase___hNuQ7",
    statusIcon:    ".iconContainer___FDRP9, .iconContainer___Pgf1r",
    panelTitle:    ".panelTitle___aAp8m, .panelTitle____Ko9_",
    levelValue:    ".levelValue___ScVGZ, .levelValue___r5hps",
    timer:         ".title___CHnYN, .title___b7wYN",              // 倒计时
    waitingJoin:   ".waitingJoin___xdWc1, .waitingJoin___nUKtz",  // 可加入空位
    joinButton:    ".joinButton___HsLtQ, .joinButton___HHfqg",
    slotIcon:      ".slotIcon___GXhNz, .slotIcon___WefBk",
    slotBody:      ".slotBody___n3Kla, .slotBody___qy1ah",
    planning:      ".planning___ZQceC, .planning___r8pY3",
    scenario:      ".scenario___H5WJU, .scenario___xSDuk",
    // 失败/成功卡片标记（当前线上哈希见 docs/RULES.md 第 8 节，旧哈希暂留兼容）
    cardFailed:    ".failed___VeCWP, .failed___vUWp4",
    cardSuccess:   ".success___wyM7I, .success___AwcQT",
    tabButton:     ".button___IkaYH, .button___QqDaS",
    tabName:       ".tabName___ETb5E, .tabName___Ri9Gx",
    tabActive:     ".active___T7KUU, .active___ILnLJ",
  };

  // 格式化工具函数
  const formatTime = (num) => String(num).padStart(2, "0");

  // ==================== 处理轮次缓存 ====================
  // 一个「处理轮次」= 一次批量刷新（applyOverlays / 新卡批次）或一次单卡
  // 倒计时 tick。轮次开始时调用 beginProcessingRound 重置；轮内页签识别与
  // 名称匹配只算一次，覆盖层、角标、Join、排班、排序共享同一份结论（#18）。
  // 数据重载（loadDataFromStorage）后必然经 applyOverlays 开新轮，缓存不会跨数据版本复用。
  const PROCESSING_ROUND = {
    tab: null, // 轮内已识别的当前页签（null = 未识别）
    nameMatches: new Map(), // 轮内名称匹配结果（页面标题 → 标准 OC 名或 null）
  };

  function beginProcessingRound() {
    PROCESSING_ROUND.tab = null;
    PROCESSING_ROUND.nameMatches.clear();
  }
