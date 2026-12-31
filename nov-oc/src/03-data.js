  // ==================== 远程数据源配置（jsDelivr 镜像） ====================
  const DATA_CONFIG = {
    url: "https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json",
    cacheHours: 1, // 缓存时间（小时），改为1小时同步一次
  };

  // ==================== 表注册表（五张数据表的单一声明源） ====================
  // 每张表的 key、存储默认值只在此声明一次；拉取汇总、存储、加载读取、失败检查、
  // 默认值兜底全部按本注册表泛化循环。
  // 存储形状由 default 描述：数组 = 名单表（运行时转 Set），对象 = 映射表
  // （运行时原样使用），代码里不再有形状分支。
  // gatesDefault：参与「是否完全没有远程数据」的兜底判定。沿用既有口径——
  // 只看 OC_NOT_DO / INFLUENCE / CPRRange 三张主数据表，全空时把全部表重置为
  // 各自 default（含名单/关注表），判定集合不随泛化改变。
  const TABLES = [
    {
      key: "OC_NOT_DO", // 始终置底的特殊OC
      default: [],
      gatesDefault: true,
    },
    {
      key: "INFLUENCE",
      default: {},
      gatesDefault: true,
    },
    {
      key: "CPRRange",
      default: {},
      gatesDefault: true,
    },
    {
      key: "RESTRICTION_OC_LIST", // 动态限制OC（无成员时置底）
      default: [],
    },
    {
      key: "MANAGER_CARE", // 管理员关注的OC（参与犯罪名匹配）
      default: [],
    },
  ];

  // GM 存储键约定：表数据为 novoc_<key>。
  const tableStorageKey = (table) => `novoc_${table.key}`;

  // 表形状问询：名单表（default 为数组）运行时为 Set，映射表运行时为对象。
  const isListTable = (table) => Array.isArray(table.default);

  // 表数据条目数：运行时 Set 取 size，原始数组（fetch 侧）取 length，映射表取 keys。
  const tableCount = (table, value) =>
    isListTable(table)
      ? value.size ?? value.length
      : Object.keys(value).length;

  const GM_STORAGE_KEYS = {
    ...Object.fromEntries(TABLES.map((t) => [t.key, tableStorageKey(t)])),
    LAST_UPDATE: "novoc_LAST_UPDATE",
  };

  // ==================== 数据变量（运行时赋值，按表注册表初始化） ====================
  const RUNTIME_DATA = Object.fromEntries(
    TABLES.map((t) => [t.key, isListTable(t) ? new Set() : {}]),
  );

  // ==================== 默认数据 ====================
  // 各表默认值内联在 TABLES 注册表的 default 字段中（拉取失败/缓存缺失时兜底）。

  function fetchRemoteData() {
    const url = `${DATA_CONFIG.url}?t=${Date.now()}`;
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: "GET",
        url: url,
        responseType: "text", // 强制设置为 text，避免 arraybuffer 问题
        onload: function (response) {
          if (response.status < 200 || response.status >= 300) {
            reject(new Error(`HTTP ${response.status}`));
            return;
          }
          try {
            resolve(JSON.parse(response.responseText));
          } catch (e) {
            reject(new Error("Failed to parse response"));
          }
        },
        onerror: function (error) {
          reject(new Error(`HTTP ${error.status || "request failed"}`));
        },
      });
    });
  }

  function isValidTableData(table, data) {
    if (isListTable(table)) return Array.isArray(data);
    return data !== null && typeof data === "object" && !Array.isArray(data);
  }

  async function fetchAllData() {
    if (isDebugMode) console.log("[数据] 开始获取远程数据...");

    try {
      const payload = await fetchRemoteData();
      if (
        payload === null ||
        typeof payload !== "object" ||
        Array.isArray(payload)
      ) {
        throw new Error("Invalid payload");
      }

      // 先校验全部表再统一写入：避免只写入一半的新数据
      const stored = TABLES.map((table) => {
        const data = payload[table.key];
        if (!isValidTableData(table, data)) {
          throw new Error(`Invalid table data: ${table.key}`);
        }
        return { table, data };
      });
      for (const { table, data } of stored) {
        GM_setValue(tableStorageKey(table), data);
      }
      GM_setValue(GM_STORAGE_KEYS.LAST_UPDATE, Date.now());

      if (isDebugMode) {
        console.log(`[数据] 数据获取成功!`);
        for (const { table, data } of stored) {
          console.log(
            `[数据]   - ${table.key}: ${tableCount(table, data)} ${
              isListTable(table) ? "条" : "个OC"
            }`,
          );
        }
        console.log(`[数据]   - 更新时间: ${new Date().toLocaleString()}`);
      }
    } catch (error) {
      console.error("[数据] 数据获取失败:", error);
      throw error;
    }
  }

  function loadDataFromStorage() {
    // 读取 + 形状转换 + 单表默认兜底，按表声明泛化：
    // 名单表（default 为数组）运行时转 Set；映射表原样使用，缺失时用声明默认值。
    for (const table of TABLES) {
      const data = GM_getValue(tableStorageKey(table), null);
      RUNTIME_DATA[table.key] = isListTable(table)
        ? new Set(data || table.default)
        : data || table.default;
    }

    // 如果没有远程数据，使用默认数据
    applyDefaultData();

    const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);

    const lastUpdateStr = lastUpdate
      ? new Date(lastUpdate).toLocaleString()
      : "从未更新";
    const agoStr = lastUpdate ? getTimeAgo(lastUpdate) : "";

    if (isDebugMode) {
      console.log("[数据] 从存储加载数据:");
      for (const table of TABLES) {
        const value = RUNTIME_DATA[table.key];
        console.log(
          `[数据]   - ${table.key}: ${tableCount(table, value)} ${
            isListTable(table) ? "条" : "个OC"
          }`,
        );
      }
      console.log(`[数据]   - 上次更新: ${lastUpdateStr} (${agoStr})`);
    }
  }

  function applyDefaultData() {
    // 兜底判定沿用既有口径：只看参与判定的三张主数据表（gatesDefault）是否全空。
    const isEmpty = (table) => {
      const value = RUNTIME_DATA[table.key];
      return isListTable(table)
        ? value.size === 0
        : !value || Object.keys(value).length === 0;
    };
    const noRemoteData = TABLES.filter((t) => t.gatesDefault).every(isEmpty);

    if (noRemoteData) {
      if (isDebugMode) console.log("[数据] 远程数据为空，使用脚本内置默认数据");
      for (const table of TABLES) {
        RUNTIME_DATA[table.key] = isListTable(table)
          ? new Set(table.default)
          : table.default;
      }
    }
  }

  function getTimeAgo(timestamp) {
    const diff = Date.now() - timestamp;
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    if (days > 0) return `${days}天${hours}小时前`;
    if (hours > 0) return `${hours}小时前`;
    if (diff < 60 * 1000) return "刚刚";
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    return `${minutes}分钟前`;
  }

  function shouldRefreshData() {
    const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
    const hasData = GM_getValue(GM_STORAGE_KEYS.INFLUENCE, null) !== null;

    if (!hasData) {
      if (isDebugMode) console.log("[数据] 存储中无数据，需要获取");
      return true;
    }

    if (!lastUpdate) {
      if (isDebugMode) console.log("[数据] 存储中无时间戳，需要获取");
      return true;
    }

    const cacheMs = DATA_CONFIG.cacheHours * 60 * 60 * 1000;
    const isExpired = Date.now() - lastUpdate > cacheMs;

    if (isExpired) {
      if (isDebugMode)
        console.log(
          `[数据] 缓存已过期(超过${DATA_CONFIG.cacheHours}小时)，需要更新`,
        );
      // 保留旧数据：只有拉取成功才覆盖存储并刷新时间戳；
      // 拉取失败时页面继续用旧权重，下次加载仍能识别为过期。
      return true;
    }

    if (isDebugMode) console.log(`[数据] 缓存有效，无需更新`);
    return false;
  }
