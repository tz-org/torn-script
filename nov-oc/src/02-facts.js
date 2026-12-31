  // ==================== DOM 事实读取 ====================

  // /**
  //  * 获取玩家在指定岗位的 CPR（成功率）数值
  //  * @param {Element} card - 犯罪卡片元素
  //  * @param {string} jobName - 岗位名称
  //  * @returns {number|null} 成功率（整数）；缺失 / 非数字 / NaN 统一返回 null（读不到 CPR）
  //  */
  function getPlayerCPR(card, jobName) {
    const jobElements = card.querySelectorAll(
      SEL.jobWrapper,
    );
    for (const element of jobElements) {
      const jobTitleEl = element.querySelector(
        SEL.jobTitle,
      );
      if (jobTitleEl && jobTitleEl.textContent.trim() === jobName) {
        const successChanceEl = element.querySelector(
          SEL.successChance,
        );
        if (successChanceEl) {
          const cpr = parseInt(successChanceEl.textContent.trim(), 10);
          return Number.isFinite(cpr) ? cpr : null;
        }
        break;
      }
    }
    return null;
  }

  // /**
  //  * 获取空转信息
  //  * 空位数一律取可加入槽位数（显式 joinable 过滤），不再用「全卡
  //  * waitingJoin 计数」另算（单容器不变量下两者重合，见 readSlots 注释）。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Object|null} { idleDays: number, waitingCount: number }
  //  */
  function getIdleInfo(card) {
    const timerEl = card.querySelector(SEL.timer);
    const remaining = timerEl ? timerEl.textContent.trim() : "";
    if (!remaining) return null;
    const waitingCount = readJoinableSlots(card).length;

    const idleDays = getIdleDays(remaining, waitingCount);
    return { idleDays, waitingCount };
  }

  // /**
  //  * 获取卡片当前状态
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {string} 状态字符串（paused/active/recruiting/expiring/member unavailable/空字符串）
  //  */
  function getStatus(card) {
    const phase = card.querySelector(SEL.phase);
    if (!phase) return "";
    const icon = phase.querySelector(
      SEL.statusIcon,
    );
    if (icon) return icon.getAttribute("aria-label");
    return "";
  }

  // ==================== 槽位读取原语 ====================
  // /**
  //  * 读取卡片的全部槽位上下文——渲染层唯一的槽位 DOM 读取入口。
  //  * 槽位 = notOpening 容器的直接子元素（岗位 wrapper）；可加入空位 = 带
  //  * waitingJoin 类的槽位。Torn DOM 结构不变量（已在快照夹具验证：92 槽位
  //  * 全部是 notOpening 直接子元素、53 个 waitingJoin 全部是槽位自身、每卡
  //  * 恰好一个 notOpening 容器）：「全量槽位」（角标用）与「可加入槽位」
  //  * （高亮/禁用/排序用）是同一份列表的两个视图，只由 joinable 显式字段
  //  * 区分，不再各自隐式查询。Torn 改版（哈希 class 失效）时只需修这里
  //  * 一处读取逻辑。
  //  * 注：原实现角标只遍历第一个 notOpening 容器，其余三处全卡查询
  //  * waitingJoin；单容器不变量下两者重合，统一取全卡范围（否则多容器
  //  * 场景无法同时满足两侧原语义）。
  //  * @param {Element} card - 犯罪卡片元素
  //  * @returns {Array<{slot: Element, joinBtn: Element|null, jobName: string|null, joinable: boolean}>}
  //  *   jobName 为槽位标题文本（元素缺失时为 null，空串原样保留）
  //  */
  function readSlots(card) {
    const slots = [];
    for (const container of card.querySelectorAll(SEL.notOpening)) {
      for (const slot of container.children) {
        slots.push({
          slot,
          joinBtn: slot.querySelector(SEL.joinButton),
          jobName:
            slot.querySelector(SEL.jobTitle)?.textContent.trim() ?? null,
          joinable: slot.matches(SEL.waitingJoin),
        });
      }
    }
    return slots;
  }

  // 可加入槽位视图：高亮/禁用/排序共用同一显式过滤口径。
  const readJoinableSlots = (card) =>
    readSlots(card).filter((s) => s.joinable);

  // /**
  //  * 检查当前OC页签状态
  //  * @returns {string} 当前激活的页签：'recruiting' | 'planning' | 'completed' | 'unknown'
  //  */
  function getCurrentTab() {
    const buttons = document.querySelectorAll(SEL.tabButton);
    for (const btn of buttons) {
      if (btn.matches(SEL.tabActive)) {
        const tabName = btn.querySelector(SEL.tabName);
        if (tabName) {
          const text = tabName.textContent.trim().toLowerCase();
          if (text.includes("recruiting")) return "recruiting";
          if (text.includes("planning")) return "planning";
          if (text.includes("completed")) return "completed";
        }
      }
    }
    return "unknown";
  }
