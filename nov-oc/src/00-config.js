  // ==================== 用户配置 ====================
  const isDebugMode = false; // 调试模式（开启后显示更多日志）
  const isShowOverlay = true; // 是否启用简化覆盖层
  const isUseLevelColor = false; // 是否使用等级原本颜色（false 则使用自定义固定色）

  // 自定义颜色（isUseLevelColor = false 时生效）
  const COLOR_CRIME_NAME_BG = "#777777"; // 蓝灰色背景
  const COLOR_CRIME_NAME_TEXT = "#ffffff"; // 白色文字

  // 颜色常量集中管理
  const COLORS = {
    CPR: {
      green: "rgba(98, 163, 98, 1)",
      yellow: "rgba(240, 140, 0, 1)",
      red: "rgba(201, 42, 42, 1)",
      default: "rgba(0,0,0,0.75)",
    },
    IDLE: {
      good: "rgba(98, 163, 98, 1)", // <1天
      warning: "rgba(240, 140, 0, 1)", // 1-2天
      bad: "rgba(201, 42, 42, 1)", // >2天
    },
    SPECIAL: "rgba(201, 42, 42, 1)",
    JOIN_BOX: {
      green: "#62a362",
      warning: "#ff8c00",
      red: "#ff0000",
    },
  };

  // 名单排除原因常量（isExcludedOC 的返回值）
  const EXCLUSION_REASON = {
    SPECIAL: "special", // 不参与名单：无条件排除
    RESTRICTION_NO_MEMBER: "restrictionNoMember", // 限制名单且无真实成员
  };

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
    cardFailed:    ".failed___vUWp4",
    cardSuccess:   ".success___AwcQT",
    tabButton:     ".button___IkaYH, .button___QqDaS",
    tabName:       ".tabName___ETb5E, .tabName___Ri9Gx",
    tabActive:     ".active___T7KUU, .active___ILnLJ",
  };

  // 格式化工具函数
  const formatTime = (num) => String(num).padStart(2, "0");
