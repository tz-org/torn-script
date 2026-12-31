'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadOC, payload, STORAGE_KEYS } = require('./harness');

// 静态数据制品的 CDN 地址（即脚本 DATA_CONFIG.url），请求时附带 ?t=<时间戳> 防缓存。
const DATA_URL = 'https://cdn.jsdelivr.net/gh/tz-org/torn-script@main/nov-oc/data.json';
const isDataRequest = (url) =>
  typeof url === 'string' &&
  url.startsWith(`${DATA_URL}?t=`) &&
  /^\d+$/.test(url.slice(DATA_URL.length + 3));

// 静态数据制品的四张表（与脚本 TABLES 注册表一致；旧制品多出的 MANAGER_CARE 键被忽略）。
const TABLE_KEYS = [
  'OC_NOT_DO',
  'INFLUENCE',
  'CPRRange',
  'RESTRICTION_OC_LIST',
];

// 快照基线事实（独立 source of truth：保存的 OC 页面快照）
const CARD_COUNT = 18;
const JOIN_COUNT = 53;
const BADGE_COUNT = 92;
const RECRUITING_TAB = 'Recruiting';
const BREAK_THE_BANK = 'Break the Bank';
const THIEF_SLOT = 'Thief #2';
const PREFIXED_BTB = `[主力] ${BREAK_THE_BANK} - A队`;

const crimeName = (card) =>
  card.querySelector('.panelTitle___aAp8m')?.textContent.trim();

const thiefSlot = (doc) => {
  const card = [...doc.querySelectorAll('[data-oc-id]')].find(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.ok(card, '快照应包含 Break the Bank 卡片');
  const slot = [...card.querySelectorAll('.wrapper___oNsT_')].find(
    (w) => w.querySelector('.title___cCGsf')?.textContent.trim() === THIEF_SLOT,
  );
  assert.ok(slot, 'Break the Bank 应包含 Thief #2 岗位');
  return slot;
};

const thiefBadge = (doc) => thiefSlot(doc).querySelector('.oc-corner-index');

test('无运行时错误，整脚本可在 jsdom 中执行，并生成数据同步状态区', async () => {
  const { document: doc, errors, close } = await loadOC();
  assert.deepEqual(errors, []);
  const sync = doc.getElementById('novoc-sync-status');
  assert.ok(sync, '应生成数据同步状态区');
  assert.equal(sync.querySelector('.novoc-status-text')?.textContent, '已加载');
  assert.ok(sync.querySelector('.novoc-status-time'), '应显示上次更新时间');
  close();
});

test('覆盖层：每张卡片一个，含两组共五区块', async () => {
  const { document: doc, close } = await loadOC();
  assert.equal(doc.querySelectorAll('[data-oc-id]').length, CARD_COUNT);
  const overlays = doc.querySelectorAll('[data-oc-overlay]');
  assert.equal(overlays.length, CARD_COUNT);
  assert.equal(overlays[0].children.length, 2);
  assert.deepEqual(
    [...overlays[0].children].map((group) => group.children.length),
    [3, 2],
  );
  close();
});

test('权重角标：为每个 notOpening 岗位生成，权重数值来自缓存', async () => {
  const { document: doc, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } } },
  });
  const badges = doc.querySelectorAll('.oc-corner-index');
  assert.equal(badges.length, BADGE_COUNT);
  assert.ok([...badges].every((b) => /^-?\d+$/.test(b.textContent)));
  assert.ok([...badges].every((b) => b.style.background !== ''));
  assert.equal(thiefBadge(doc).textContent, '88');
  close();
});

// 统一 CPR 判定顺序的 seam：整脚本执行后的角标背景色 + title。
// 通过 harness 注入重叠/非重叠范围与玩家 CPR，不注入测试钩子。
const GREEN_BG = 'rgb(98, 163, 98)';
const YELLOW_BG = 'rgb(240, 140, 0)';

async function loadBadge({ greenRange, yellowRange, playerCPR }) {
  const scenario = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } },
      [STORAGE_KEYS.CPRRange]: {
        [BREAK_THE_BANK]: {
          [THIEF_SLOT]: { greenRange, yellowRange },
        },
      },
    },
    beforeEval(window) {
      const slot = thiefSlot(window.document);
      slot.querySelector('.successChance___lNDXF').textContent = String(playerCPR);
    },
  });
  return { badge: thiefBadge(scenario.document), close: scenario.close };
}

test('CPR 重叠范围：角标颜色与悬浮提示一致判为 green', async () => {
  const { badge, close } = await loadBadge({
    greenRange: [70, 100],
    yellowRange: [60, 80],
    playerCPR: 75,
  });
  assert.equal(badge.style.background, GREEN_BG, '重叠时角标颜色应为 green');
  assert.match(badge.title, /^CPR合适/, '重叠时悬浮提示应给出 green 结论');
  close();
});

test('CPR 非重叠范围：颜色与提示判定无回归', async () => {
  const yellowOnly = await loadBadge({
    greenRange: [90, 100],
    yellowRange: [60, 80],
    playerCPR: 70,
  });
  assert.equal(yellowOnly.badge.style.background, YELLOW_BG);
  assert.match(yellowOnly.badge.title, /^CPR一般/);
  yellowOnly.close();

  const greenOnly = await loadBadge({
    greenRange: [70, 100],
    yellowRange: [50, 60],
    playerCPR: 75,
  });
  assert.equal(greenOnly.badge.style.background, GREEN_BG);
  assert.match(greenOnly.badge.title, /^CPR合适/);
  greenOnly.close();
});

test('CPR 黄区超出绿区上限：角标判 yellow，提示按绿区上限给出「CPR过高」', async () => {
  // 钉住重构前的两套优先级：角标 green-before-yellow，提示过低→过高→合适→一般。
  // 若把两套判定压成同一个分类，这个场景会从 yellow 变成 red。
  const { badge, close } = await loadBadge({
    greenRange: [60, 70],
    yellowRange: [50, 80],
    playerCPR: 75,
  });
  assert.equal(badge.style.background, YELLOW_BG, '超出绿区上限但在黄区内应为 yellow');
  assert.match(badge.title, /^CPR过高/, '提示按绿区上限判定为过高');
  close();
});

test('Join 按钮：脚本按数据写入强制禁用（差分）', async () => {
  const baseline = await loadOC();
  const init = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
  });
  const joins = (doc) => [...doc.querySelectorAll('.joinButton___HsLtQ')];
  const disabled = (doc) => joins(doc).filter((b) => b.disabled).length;
  const marked = (doc) =>
    joins(doc).filter((b) => b.hasAttribute('data-oc-force-disabled'));

  assert.equal(joins(baseline.document).length, JOIN_COUNT);
  assert.equal(marked(baseline.document).length, 0, '基线不应有强制禁用标记');
  assert.ok(marked(init.document).length > 0, '特殊 OC 场景应写入强制禁用标记');
  assert.ok(disabled(init.document) > disabled(baseline.document));
  assert.ok(marked(init.document).every((b) => b.disabled), '带标记按钮必须禁用');
  baseline.close();
  init.close();
});

// 按钮恢复的 seam：预置 CPRRange 使等待岗位的 CPR 落在红区 → 脚本强制禁用该 Join 按钮；
// 抬高 CPR 到绿区并变更卡片倒计时，触发 timer MutationObserver 重判，观察按钮是否恢复。
const CPR_JOB = 'Muscle #2';
const jobWrappers = (root) =>
  [...root.querySelectorAll('.wrapper___oNsT_')].filter(
    (w) => w.querySelector('.title___cCGsf')?.textContent.trim() === CPR_JOB,
  );
const setJobCPR = (card, cpr) =>
  jobWrappers(card).forEach((w) => {
    w.querySelector('.successChance___lNDXF').textContent = String(cpr);
  });

async function loadJoinRecoveryScenario() {
  let cardId;
  const scenario = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.CPRRange]: {
        [BREAK_THE_BANK]: {
          [CPR_JOB]: { greenRange: [70, 100], yellowRange: [60, 80] },
        },
      },
    },
    beforeEval(window) {
      const card = window.document.querySelector('[data-oc-id]');
      cardId = card.dataset.ocId;
      setJobCPR(card, 50);
    },
  });
  // 脚本会重排卡片，按 id 重新定位，避免依赖 eval 前的位置。
  const card = scenario.document.querySelector(`[data-oc-id="${cardId}"]`);
  const joinBtn = jobWrappers(card)
    .map((w) => w.querySelector('.joinButton___HsLtQ'))
    .find(Boolean);
  return { ...scenario, joinBtn, card };
}

// 模拟数据刷新：改写 CPR 数据并变更倒计时，让脚本重新执行禁用判定。
async function refreshJoinData(card, cpr) {
  setJobCPR(card, cpr);
  const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
  timer.textContent = `${timer.textContent.trim()}X`;
  await new Promise((resolve) => setTimeout(resolve, 100));
}

test('Join 按钮恢复：刷新后脚本禁用的按钮恢复可点，原生禁用不受影响，重判仍生效', async () => {
  const { document: doc, joinBtn, card, errors, close } =
    await loadJoinRecoveryScenario();
  assert.deepEqual(errors, []);
  assert.ok(joinBtn, '应捕获目标 Join 按钮');
  assert.equal(joinBtn.disabled, true, '初始应被脚本强制禁用');
  assert.ok(joinBtn.hasAttribute('data-oc-force-disabled'), '初始应带可回收标记');

  const nativeDisabled = [
    ...doc.querySelectorAll('.joinButton___HsLtQ[disabled]:not([data-oc-force-disabled])'),
  ];
  assert.ok(nativeDisabled.length > 0, '快照应含原生 disabled 的 Join 按钮');

  // 数据刷新：CPR 升到绿区，该 OC 变为可加入，并触发重判
  await refreshJoinData(card, 75);
  assert.equal(joinBtn.disabled, false, '刷新后脚本禁用的按钮应恢复可点');
  assert.ok(!joinBtn.hasAttribute('data-oc-force-disabled'), '恢复后应清除可回收标记');
  assert.ok(
    nativeDisabled.every((b) => b.disabled),
    '原生 disabled 的按钮刷新后仍应保持禁用',
  );

  // 新场景下重新执行禁用判定：CPR 回到红区，按钮应再次被强制禁用
  await refreshJoinData(card, 50);
  assert.equal(joinBtn.disabled, true, '重判后该禁用的按钮应再次被禁用');
  assert.ok(
    joinBtn.hasAttribute('data-oc-force-disabled'),
    '重判后应重新写入可回收标记',
  );
  close();
});

test('名单类 OC：原生禁用按钮不写回收标记，名单移除后重判仍保持禁用', async () => {
  // 记录每个目标按钮在脚本执行前的原生 disabled 状态（用 ocId + 卡内序号定位，重排不影响）
  const orig = new Map();
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (el && el.textContent.trim() === BREAK_THE_BANK) {
          orig.set(
            card.dataset.ocId,
            [...card.querySelectorAll('.joinButton___HsLtQ')].map((b) => b.disabled),
          );
        }
      });
    },
  });
  const targets = [...doc.querySelectorAll('[data-oc-id]')].filter((c) =>
    orig.has(c.dataset.ocId),
  );
  assert.ok(targets.length > 0, '应捕获名单 OC 卡片');

  let nativeCount = 0;
  let scriptCount = 0;
  targets.forEach((card) => {
    const was = orig.get(card.dataset.ocId);
    [...card.querySelectorAll('.joinButton___HsLtQ')].forEach((b, i) => {
      assert.equal(b.disabled, true, '名单 OC 的按钮都应处于禁用');
      if (was[i]) {
        assert.ok(
          !b.hasAttribute('data-oc-force-disabled'),
          '游戏原生 disabled 的按钮不应被写回收标记',
        );
        nativeCount++;
      } else {
        assert.ok(
          b.hasAttribute('data-oc-force-disabled'),
          '脚本禁用的按钮应带可回收标记',
        );
        scriptCount++;
      }
    });
  });
  assert.ok(nativeCount > 0 && scriptCount > 0, '快照应同时含两类按钮');

  // 模拟名单移除：改卡片名使 OC 不再命中名单，并触发重判
  targets.forEach((card) => {
    card.querySelector('.panelTitle___aAp8m').textContent = 'Other OC Removed From List';
    const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
    if (timer) timer.textContent = `${timer.textContent.trim()}X`;
  });
  await new Promise((resolve) => setTimeout(resolve, 100));

  targets.forEach((card) => {
    const was = orig.get(card.dataset.ocId);
    [...card.querySelectorAll('.joinButton___HsLtQ')].forEach((b, i) => {
      if (was[i]) {
        assert.equal(
          b.disabled,
          true,
          '名单移除后，游戏原生 disabled 的按钮仍应保持禁用',
        );
      } else {
        assert.equal(b.disabled, false, '名单移除后，脚本禁用的按钮应恢复可点');
      }
    });
  });
  close();
});

test('页签识别：Recruiting 生成覆盖层，Completed 仅生成角标', async () => {
  const recruiting = await loadOC();
  const active = recruiting.document.querySelector(
    '.button___IkaYH.active___T7KUU .tabName___ETb5E',
  );
  assert.equal(active.textContent.trim(), RECRUITING_TAB);
  assert.equal(recruiting.document.querySelectorAll('[data-oc-overlay]').length, CARD_COUNT);
  recruiting.close();

  const completed = await loadOC({
    beforeEval(window) {
      const doc = window.document;
      doc.querySelector('.button___IkaYH.active___T7KUU')?.classList.remove('active___T7KUU');
      const tabs = [...doc.querySelectorAll('.button___IkaYH')];
      const target = tabs.find((b) =>
        b.querySelector('.tabName___ETb5E')?.textContent.trim() === 'Completed',
      );
      assert.ok(target, '快照应含 Completed 页签');
      target.classList.add('active___T7KUU');
    },
  });
  assert.equal(completed.document.querySelectorAll('[data-oc-overlay]').length, 0);
  assert.equal(completed.document.querySelectorAll('.oc-corner-index').length, BADGE_COUNT);
  completed.close();
});

test('fixture：编排数据源失败响应（HTTP 500 走失败分支）', async () => {
  const { document: doc, errors, close } = await loadOC({
    cache: null,
    data: { status: 500 },
  });
  assert.ok(errors.some((e) => e.includes('HTTP 500')));
  assert.equal(
    doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent,
    '失败',
  );
  close();
});

test('缓存过期拉取失败：保留旧数据与时间戳，角标仍显示旧权重', async () => {
  const staleTs = Date.now() - 2 * 60 * 60 * 1000; // 2 小时前，已过期（cacheHours=1）
  const oldInfluence = { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } };
  const { store, document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: oldInfluence,
      [STORAGE_KEYS.LAST_UPDATE]: staleTs,
    },
    data: { status: 500 },
  });

  // 过期判断不得提前清空存储；失败后旧数据与时间戳仍保留
  assert.deepEqual(store[STORAGE_KEYS.INFLUENCE], oldInfluence);
  assert.equal(store[STORAGE_KEYS.LAST_UPDATE], staleTs);
  // 角标反映旧缓存权重，而非脚本内置默认值
  assert.equal(thiefBadge(doc).textContent, '88');
  close();
});

test('缓存过期拉取失败：状态区提示当前使用旧数据', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } },
      [STORAGE_KEYS.LAST_UPDATE]: Date.now() - 2 * 60 * 60 * 1000,
    },
    data: { status: 500 },
  });
  const text = doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent;
  assert.match(text || '', /旧数据/);
  close();
});

test('降级载荷：主表全空不写存储不刷新时间戳，保留旧缓存与旧权重', async () => {
  // (c)-1 字面口径：三张主表（gatesDefault）全空的合法形状载荷视同失败，
  // 不写存储不刷时间戳，有旧缓存继续用旧值。
  const staleTs = Date.now() - 2 * 60 * 60 * 1000;
  const oldInfluence = { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } };
  const { store, document: doc, errors, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: oldInfluence,
      [STORAGE_KEYS.LAST_UPDATE]: staleTs,
    },
    // 主表全空 + 限制表非空：形状合法但主表全空的降级载荷
    data: payload({ RESTRICTION_OC_LIST: ['Manifest Cruelty'] }),
  });

  assert.deepEqual(errors, [], '降级载荷走失败提示路径，不产生脚本错误');
  assert.deepEqual(store[STORAGE_KEYS.INFLUENCE], oldInfluence, '旧缓存应保留');
  assert.equal(store[STORAGE_KEYS.LAST_UPDATE], staleTs, '时间戳不应刷新');
  assert.equal(thiefBadge(doc).textContent, '88', '角标应反映旧缓存权重');
  const text = doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent;
  assert.match(text || '', /旧数据/, '状态条应提示当前使用旧数据');
  close();
});

test('降级载荷：无旧缓存时不写任何表键，运行时回落空默认值', async () => {
  const { store, document: doc, close } = await loadOC({
    cache: null,
    data: payload(), // 四表全空
  });

  for (const key of TABLE_KEYS) {
    assert.equal(store[STORAGE_KEYS[key]], undefined, `${key} 不应写入存储`);
  }
  assert.equal(store[STORAGE_KEYS.LAST_UPDATE], undefined, '时间戳不应写入');
  assert.equal(
    thiefBadge(doc).textContent,
    '0',
    '无数据时角标按 0 显示（运行时为空默认值）',
  );
  assert.match(
    doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent || '',
    /失败/,
    '降级载荷应走失败提示',
  );
  close();
});

test('缓存过期拉取成功：新数据覆盖存储并刷新时间戳', async () => {
  const staleTs = Date.now() - 2 * 60 * 60 * 1000;
  const { store, document: doc, errors, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } },
      [STORAGE_KEYS.LAST_UPDATE]: staleTs,
    },
    data: payload({
      INFLUENCE: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 77 } },
    }),
  });

  assert.deepEqual(errors, []);
  assert.equal(store[STORAGE_KEYS.INFLUENCE][BREAK_THE_BANK][THIEF_SLOT], 77);
  assert.ok(store[STORAGE_KEYS.LAST_UPDATE] > staleTs, '时间戳应被刷新');
  assert.equal(thiefBadge(doc).textContent, '77');
  close();
});

test('统一缓存判定：四张表均为空容器但存储中存在时视为有缓存，不触发拉取', async () => {
  // 统一口径（hasCachedTableData）：四张表任一在 GM 存储中存在（非 null）即有缓存，
  // 空容器也算——freshCache 场景不应重复发请求。
  const { requests, document: doc, errors, close } = await loadOC();
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 0, '存储中已有四张表（含空容器）时不应发请求');
  assert.equal(
    doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent,
    '已加载',
  );
  close();
});

test('统一缓存判定：仅空容器旧缓存 + 拉取失败，提示「当前使用旧数据」与刷新判定同口径', async () => {
  const { document: doc, close } = await loadOC({
    cache: { [STORAGE_KEYS.LAST_UPDATE]: Date.now() - 2 * 60 * 60 * 1000 },
    data: { status: 500 },
  });
  const text = doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent;
  assert.equal(
    text,
    '失败 · 当前使用旧数据',
    '失败提示与 shouldRefreshData 共用 hasCachedTableData：任一表存在即视为可回退',
  );
  close();
});

test('fixture：函数形式响应按请求顺序返回（手动同步发起第二次 GET）', async () => {
  let calls = 0;
  const { requests, store, document: doc, errors, close } = await loadOC({
    cache: null,
    data: (request, callIndex) => {
      calls++;
      return payload({
        INFLUENCE: {
          [BREAK_THE_BANK]: { [THIEF_SLOT]: callIndex === 0 ? 41 : 20 },
        },
      });
    },
  });
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, '首屏只应发出一次静态数据请求');
  assert.equal(calls, requests.length, '函数形式响应应按请求逐一调用');
  assert.equal(thiefBadge(doc).textContent, '41');

  // 点击状态区 = 手动同步：再发一次 GET，并按顺序消费函数返回的第二次响应
  doc.getElementById('novoc-sync-status').click();
  assert.ok(
    await waitFor(
      () =>
        calls === 2 &&
        store[STORAGE_KEYS.INFLUENCE]?.[BREAK_THE_BANK]?.[THIEF_SLOT] === 20,
      2000,
    ),
    '手动同步应发出第二次请求并写入第二次响应数据',
  );
  assert.equal(calls, requests.length, '每次请求都应各调用一次函数响应');
  assert.ok(
    requests.every((r) => isDataRequest(r.url)),
    '两次请求都应指向静态数据制品',
  );
  assert.ok(
    await waitFor(() => thiefBadge(doc).textContent === '20', 2000),
    '角标应反映第二次响应数据',
  );
  assert.deepEqual(errors, []);
  close();
});

test('静态数据拉取：单一 GET 取回整包数据制品，四张表一次写入缓存', async () => {
  const remote = payload({
    OC_NOT_DO: ['Manifest Cruelty'],
    INFLUENCE: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 20 } },
    CPRRange: {
      [BREAK_THE_BANK]: {
        [THIEF_SLOT]: { greenRange: [70, 100], yellowRange: [60, 80] },
      },
    },
    RESTRICTION_OC_LIST: ['Manifest Cruelty'],
  });
  const startedAt = Date.now();
  const { requests, store, document: doc, errors, close } = await loadOC({
    cache: null,
    data: remote,
  });

  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, '整包静态数据只应发出一次请求');
  assert.equal(requests[0].method, 'GET');
  assert.ok(
    isDataRequest(requests[0].url),
    `请求 URL 应指向静态数据制品并带防缓存参数：${requests[0].url}`,
  );

  for (const key of TABLE_KEYS) {
    // 存储值由脚本在 jsdom realm 内 JSON.parse 得到，用 JSON 归一化后比较结构
    assert.deepEqual(
      JSON.parse(JSON.stringify(store[STORAGE_KEYS[key]])),
      remote[key],
      `${key} 应整包写入当前脚本的存储键 ${STORAGE_KEYS[key]}`,
    );
  }
  assert.equal(
    store[STORAGE_KEYS.MANAGER_CARE],
    undefined,
    '脚本按四张表注册，不应写入旧表键 novoc_MANAGER_CARE',
  );
  assert.ok(
    store[STORAGE_KEYS.LAST_UPDATE] >= startedAt,
    '拉取成功应刷新更新时间',
  );
  assert.equal(
    thiefBadge(doc).textContent,
    '20',
    '角标应基于整包写入的权重计算',
  );
  close();
});

test('新旧制品兼容：旧五表制品含 MANAGER_CARE 时正常加载并整包忽略该键，旧 GM 键不读取', async () => {
  // 旧制品（阶段 3 生成器改造前）：四张必需表 + 多出的 MANAGER_CARE 键（含数据）。
  // 校验只看四张必需表：多出的键被忽略而非整包拒绝。
  // 注：INFLUENCE 给一条无关 OC 的数据，避免主表全空被判为降级载荷
  // （主表全空的口径见「降级载荷」用例）；BREAK_THE_BANK 无权重，角标仍按 0 显示。
  const legacyArtifact = payload({
    INFLUENCE: { 'Unrelated Crime': { [THIEF_SLOT]: 20 } },
    MANAGER_CARE: [BREAK_THE_BANK],
  });

  // 只读包装 GM_getValue 记录读取的键，观测「旧 GM 键不再读取」。
  const readKeys = [];
  const { requests, store, document: doc, errors, close } = await loadOC({
    cache: null,
    data: legacyArtifact,
    beforeEval(window) {
      const orig = window.GM_getValue;
      window.GM_getValue = (key, fallback) => {
        readKeys.push(key);
        return orig(key, fallback);
      };
    },
  });

  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, '旧制品也应一次 GET 正常加载');
  for (const key of TABLE_KEYS) {
    assert.deepEqual(
      JSON.parse(JSON.stringify(store[STORAGE_KEYS[key]])),
      legacyArtifact[key],
      `${key} 应照常整包写入`,
    );
  }
  assert.equal(
    store[STORAGE_KEYS.MANAGER_CARE],
    undefined,
    'MANAGER_CARE 应被忽略，不写入存储',
  );
  assert.ok(
    store[STORAGE_KEYS.LAST_UPDATE] > 0,
    '旧制品加载成功后时间戳应正常刷新',
  );
  assert.equal(
    doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent,
    '已加载',
    '旧五表制品应按成功加载处理',
  );
  assert.ok(
    !readKeys.includes(STORAGE_KEYS.MANAGER_CARE),
    '不应读取旧 GM 键 novoc_MANAGER_CARE',
  );
  assert.equal(
    thiefBadge(doc).textContent,
    '0',
    'MANAGER_CARE 中的 OC 无权重数据，角标按 0 显示',
  );
  close();
});

test('旧 GM 键残留：novoc_MANAGER_CARE 有旧数据时被忽略，行为与无该键一致', async () => {
  // 本地残留旧 GM 键（无 GM_deleteValue 权限，ADR-0004）：脚本加载时不读取它，
  // 名单/权重/CPR 判定与干净环境完全一致。
  const withLegacyKey = await loadOC({
    cache: {
      [STORAGE_KEYS.MANAGER_CARE]: [BREAK_THE_BANK],
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } },
    },
  });
  const baseline = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } } },
  });

  assert.equal(
    thiefBadge(withLegacyKey.document).textContent,
    thiefBadge(baseline.document).textContent,
    '旧 GM 键残留不应影响权重角标',
  );
  assert.deepEqual(
    [...withLegacyKey.document.querySelectorAll('[data-oc-id]')].map(
      (c) => c.dataset.ocId,
    ),
    [...baseline.document.querySelectorAll('[data-oc-id]')].map(
      (c) => c.dataset.ocId,
    ),
    '旧 GM 键残留不应影响排序',
  );
  withLegacyKey.close();
  baseline.close();
});

test('脏数据：缺表/表形状非法/响应非 JSON 时整包拒绝写入，旧缓存与时间戳保留', async () => {
  const staleTs = Date.now() - 2 * 60 * 60 * 1000; // 已过期，触发拉取
  const oldInfluence = { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } };
  const oldCache = {
    [STORAGE_KEYS.INFLUENCE]: oldInfluence,
    [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    [STORAGE_KEYS.LAST_UPDATE]: staleTs,
  };

  // 载荷缺失一张表：验证「先校验全部表再统一写入」，不允许只写入半包新数据
  const missingTable = payload();
  delete missingTable.CPRRange;
  const cases = [
    {
      name: '缺表（缺 CPRRange）',
      data: missingTable,
      message: 'Invalid table data: CPRRange',
    },
    {
      name: '表形状非法（INFLUENCE 为数组）',
      data: payload({ INFLUENCE: [] }),
      message: 'Invalid table data: INFLUENCE',
    },
    {
      name: '整包形状非法（数组载荷）',
      data: [],
      message: 'Invalid payload',
    },
    {
      name: '响应非 JSON',
      data: { text: '<html>502 Bad Gateway</html>' },
      message: 'Failed to parse response',
    },
  ];

  for (const { name, data, message } of cases) {
    const { store, document: doc, errors, close } = await loadOC({
      cache: oldCache,
      data,
    });
    assert.ok(
      errors.some((e) => e.includes(message)),
      `${name}：失败原因应写入 console.error（期望含「${message}」，实际：${errors.join(' | ')}）`,
    );
    // 整包拒绝：四张表与时间戳全部保持旧值
    assert.deepEqual(
      store[STORAGE_KEYS.INFLUENCE],
      oldInfluence,
      `${name}：旧 INFLUENCE 应保留`,
    );
    assert.deepEqual(
      store[STORAGE_KEYS.OC_NOT_DO],
      [BREAK_THE_BANK],
      `${name}：旧 OC_NOT_DO 应保留`,
    );
    assert.equal(
      store[STORAGE_KEYS.LAST_UPDATE],
      staleTs,
      `${name}：更新时间不应被刷新`,
    );
    assert.equal(
      thiefBadge(doc).textContent,
      '88',
      `${name}：角标应继续显示旧权重`,
    );
    assert.equal(
      doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent,
      '失败 · 当前使用旧数据',
      `${name}：状态区应提示当前使用旧数据`,
    );
    close();
  }
});

test('排序：特殊 OC 列表中的卡片置底', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
  });
  const cards = [...doc.querySelectorAll('[data-oc-id]')];
  const btb = cards.filter((c) => crimeName(c) === BREAK_THE_BANK);
  assert.equal(btb.length, 5);
  const tailStart = cards.length - btb.length;
  cards.forEach((card, i) => {
    assert.equal(
      crimeName(card) === BREAK_THE_BANK,
      i >= tailStart,
      `位置 ${i} 的卡片应为${i >= tailStart ? '' : '非'} ${BREAK_THE_BANK}`,
    );
  });
  close();
});

test('fixture：预置缓存初值生效', async () => {
  const { store, document: doc, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } } },
  });
  assert.equal(store[STORAGE_KEYS.INFLUENCE][BREAK_THE_BANK][THIEF_SLOT], 88);
  assert.equal(thiefBadge(doc).textContent, '88');
  close();
});

test('fixture：编排数据制品响应被脚本消费', async () => {
  const { requests, document: doc, errors, close } = await loadOC({
    cache: null,
    data: payload({
      INFLUENCE: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 77 } },
    }),
  });
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, '应只发出一次静态数据请求');
  assert.ok(
    isDataRequest(requests[0].url),
    `请求 URL 应指向静态数据制品：${requests[0].url}`,
  );
  assert.equal(thiefBadge(doc).textContent, '77');
  close();
});

test('统一判定：带前后缀页面名的不参与 OC，提示/按钮/排序一致', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id] .panelTitle___aAp8m').forEach((el) => {
        if (el.textContent.trim() === BREAK_THE_BANK) el.textContent = PREFIXED_BTB;
      });
    },
  });
  const cards = [...doc.querySelectorAll('[data-oc-id]')];
  const targets = cards.filter((c) => crimeName(c) === PREFIXED_BTB);
  assert.equal(targets.length, 5, '快照应含 5 张带前后缀的 Break the Bank 卡片');

  // 提示：角标 title 为「不参与」
  const badges = targets.flatMap((c) => [...c.querySelectorAll('.oc-corner-index')]);
  assert.ok(badges.length > 0, '目标卡片应生成角标');
  assert.ok(
    badges.every((b) => b.title === '不参与'),
    '带前后缀的不参与 OC，角标应提示「不参与」',
  );

  // 按钮：该 OC 的 Join 按钮全部禁用；原本可点的带回收标记，原生禁用的不带
  const joins = targets.flatMap((c) => [...c.querySelectorAll('.joinButton___HsLtQ')]);
  assert.ok(joins.length > 0, '目标卡片应含 Join 按钮');
  assert.ok(joins.every((b) => b.disabled), '带前后缀的不参与 OC，其 Join 按钮应全部禁用');
  assert.ok(
    joins.some((b) => b.hasAttribute('data-oc-force-disabled')),
    '原本可点的按钮应被脚本强制禁用并带标记',
  );

  // 排序：目标卡片集中在列表底部
  const tailStart = cards.length - targets.length;
  cards.forEach((card, i) => {
    assert.equal(
      crimeName(card) === PREFIXED_BTB,
      i >= tailStart,
      `位置 ${i} 应为${i >= tailStart ? '' : '非'}不参与 OC`,
    );
  });
  close();
});

test('统一判定：带前后缀页面名的限制名单（无成员）OC，提示/按钮/排序一致', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
        el.textContent = PREFIXED_BTB;
        // 制造「无成员」场景：移除 notOpening 内所有有效成员槽标记
        card.querySelectorAll('.notOpening___AAAAm .validSlot___QOdxL').forEach((slot) => {
          slot.classList.remove('validSlot___QOdxL');
        });
      });
    },
  });
  const cards = [...doc.querySelectorAll('[data-oc-id]')];
  const targets = cards.filter((c) => crimeName(c) === PREFIXED_BTB);
  assert.equal(targets.length, 5, '快照应含 5 张带前后缀的 Break the Bank 卡片');

  const badges = targets.flatMap((c) => [...c.querySelectorAll('.oc-corner-index')]);
  assert.ok(badges.length > 0, '目标卡片应生成角标');
  assert.ok(
    badges.every((b) => b.title === '不参与'),
    '带前后缀的限制名单（无成员）OC，角标应提示「不参与」',
  );

  const joins = targets.flatMap((c) => [...c.querySelectorAll('.joinButton___HsLtQ')]);
  assert.ok(joins.length > 0, '目标卡片应含 Join 按钮');
  assert.ok(
    joins.every((b) => b.disabled),
    '带前后缀的限制名单（无成员）OC，其 Join 按钮应全部禁用',
  );
  assert.ok(
    joins.some((b) => b.hasAttribute('data-oc-force-disabled')),
    '原本可点的按钮应被脚本强制禁用并带标记',
  );

  const tailStart = cards.length - targets.length;
  cards.forEach((card, i) => {
    assert.equal(
      crimeName(card) === PREFIXED_BTB,
      i >= tailStart,
      `位置 ${i} 应为${i >= tailStart ? '' : '非'}限制名单（无成员）OC`,
    );
  });
  close();
});

test('统一判定：带前后缀页面名的不参与 OC，覆盖层提示与角标一致', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id] .panelTitle___aAp8m').forEach((el) => {
        if (el.textContent.trim() === BREAK_THE_BANK) el.textContent = PREFIXED_BTB;
      });
    },
  });
  const targets = [...doc.querySelectorAll('[data-oc-id]')].filter(
    (c) => crimeName(c) === PREFIXED_BTB,
  );
  assert.equal(targets.length, 5, '快照应含 5 张带前后缀的 Break the Bank 卡片');
  const localTexts = targets.map((c) =>
    c
      .querySelector('[data-oc-overlay] span[title="该OC被标记为不参与"]')
      ?.textContent.trim(),
  );
  assert.ok(
    localTexts.every((t) => t === '这个OC不做'),
    `带前后缀的不参与 OC，覆盖层应提示「这个OC不做」，实际：${localTexts.join(' | ')}`,
  );
  close();
});

test('匹配入口：OC 仅在名单表、不在 INFLUENCE 时，提示/按钮/排序仍一致', async () => {
  // 构造真实数据形态：BTB 在「不参与」名单里，但 INFLUENCE 无它的权重数据
  // （这类 OC 恰恰最需要判定，旧实现候选集只取 INFLUENCE 会整片漏判）
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { 'Unrelated Crime': {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id] .panelTitle___aAp8m').forEach((el) => {
        if (el.textContent.trim() === BREAK_THE_BANK) el.textContent = PREFIXED_BTB;
      });
    },
  });
  const cards = [...doc.querySelectorAll('[data-oc-id]')];
  const targets = cards.filter((c) => crimeName(c) === PREFIXED_BTB);
  assert.equal(targets.length, 5, '快照应含 5 张带前后缀的 Break the Bank 卡片');

  // 提示：角标识别为「不参与」
  const badges = targets.flatMap((c) => [...c.querySelectorAll('.oc-corner-index')]);
  assert.ok(badges.length > 0, '目标卡片应生成角标');
  assert.ok(
    badges.every((b) => b.title === '不参与'),
    '名单中的 OC 即使无 INFLUENCE 数据，角标也应提示「不参与」',
  );

  // 按钮：全部禁用，原本可点的带回收标记
  const joins = targets.flatMap((c) => [...c.querySelectorAll('.joinButton___HsLtQ')]);
  assert.ok(joins.every((b) => b.disabled), '名单 OC 的 Join 按钮应全部禁用');
  assert.ok(
    joins.some((b) => b.hasAttribute('data-oc-force-disabled')),
    '原本可点的按钮应带回收标记',
  );

  // 排序：目标卡片置底
  const tailStart = cards.length - targets.length;
  cards.forEach((card, i) => {
    assert.equal(
      crimeName(card) === PREFIXED_BTB,
      i >= tailStart,
      `位置 ${i} 应为${i >= tailStart ? '' : '非'}名单 OC`,
    );
  });
  close();
});

// 轮询等待异步处理（observer 节流 200ms + rAF 排序），避免依赖固定睡眠时长
async function waitFor(predicate, timeout = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

test('新卡检测：动态插入的卡片获得与全量渲染相同的角标/覆盖层/按钮状态', async () => {
  const NEW_CARD_ID = '9990001';
  let pristineCard;
  const { document: doc, errors, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      // 取脚本执行前的干净卡片副本，避免复用全量渲染已写入的角标/覆盖层/按钮状态
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) === BREAK_THE_BANK,
      );
      assert.ok(card, '快照应包含 Break the Bank 卡片');
      pristineCard = card.cloneNode(true);
    },
  });
  assert.deepEqual(errors, []);

  // 首次出现路径已处理完整个列表；等过节流窗口后插入新卡片，走新卡检测路径
  await new Promise((resolve) => setTimeout(resolve, 300));
  pristineCard.dataset.ocId = NEW_CARD_ID;
  doc.querySelector('[data-oc-id]').parentNode.appendChild(pristineCard);

  const card = doc.querySelector(`[data-oc-id="${NEW_CARD_ID}"]`);
  assert.ok(
    await waitFor(() => card.querySelector('[data-oc-overlay]')),
    '新卡片应被新卡检测路径处理',
  );

  // 角标：与全量渲染一致，且沿用名单判定
  const badges = [...card.querySelectorAll('.oc-corner-index')];
  assert.ok(badges.length > 0, '新卡片应生成角标');
  assert.ok(
    badges.every((b) => b.title === '不参与'),
    '新卡片的角标应提示「不参与」',
  );

  // 覆盖层：新卡片应被写入一份，内容与全量渲染一致
  assert.equal(card.querySelectorAll('[data-oc-overlay]').length, 1, '新卡片应生成覆盖层');
  assert.equal(
    card
      .querySelector('[data-oc-overlay] span[title="该OC被标记为不参与"]')
      ?.textContent.trim(),
    '这个OC不做',
    '新卡片覆盖层应提示「这个OC不做」',
  );

  // 按钮：全部禁用，原本可点的带回收标记
  const joins = [...card.querySelectorAll('.joinButton___HsLtQ')];
  assert.ok(joins.length > 0, '新卡片应含 Join 按钮');
  assert.ok(joins.every((b) => b.disabled), '新卡片的 Join 按钮应全部禁用');
  assert.ok(
    joins.some((b) => b.hasAttribute('data-oc-force-disabled')),
    '新卡片原本可点的按钮应带回收标记',
  );
  close();
});

test('限制名单 OC 有真实成员：角标/按钮/排序均不判为不参与', async () => {
  const order = (doc) =>
    [...doc.querySelectorAll('[data-oc-id]')].map((card) => card.dataset.ocId);

  // 基线：Break the Bank 不在任何名单里
  const baseline = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
  });

  // Break the Bank 进入限制名单，但快照里的卡片都有真实成员 → 不应被排除
  const memberIds = new Set();
  const withMembers = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
        const members = card.querySelectorAll(
          '.notOpening___AAAAm .validSlot___QOdxL',
        );
        if (members.length > 0) memberIds.add(card.dataset.ocId);
      });
    },
  });
  assert.equal(memberIds.size, 5, '快照的 5 张 Break the Bank 卡片都应含真实成员');

  const cards = [...withMembers.document.querySelectorAll('[data-oc-id]')].filter(
    (card) => memberIds.has(card.dataset.ocId),
  );

  const badges = cards.flatMap((c) => [...c.querySelectorAll('.oc-corner-index')]);
  assert.ok(badges.length > 0, '目标卡片应生成角标');
  assert.ok(
    badges.every((b) => b.title !== '不参与'),
    '有真实成员时角标不应提示「不参与」',
  );

  const joins = cards.flatMap((c) => [...c.querySelectorAll('.joinButton___HsLtQ')]);
  assert.ok(
    joins.every((b) => !b.hasAttribute('data-oc-force-disabled')),
    '有真实成员时不应被脚本强制禁用',
  );

  const excludedTexts = cards.map((c) =>
    c.querySelector('[data-oc-overlay] span[title="该OC被标记为不参与"]'),
  );
  assert.ok(
    excludedTexts.every((el) => el === null),
    '有真实成员时覆盖层不应提示「这个OC不做」',
  );

  // 排序：与基线的唯一差异是名单，结论若不排除则顺序必须完全一致
  assert.deepEqual(
    order(withMembers.document),
    order(baseline.document),
    '有真实成员时排序不应变化',
  );

  // 对照：抹掉成员标记后同一场景必须置底，证明上面的「顺序不变」并非断言失效
  const noMembers = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
        card
          .querySelectorAll('.notOpening___AAAAm .validSlot___QOdxL')
          .forEach((slot) => slot.classList.remove('validSlot___QOdxL'));
      });
    },
  });
  assert.notDeepEqual(
    order(noMembers.document),
    order(baseline.document),
    '无真实成员时应置底',
  );

  baseline.close();
  withMembers.close();
  noMembers.close();
});

test('限制名单 OC 缺槽位容器：保持不排除，覆盖层/排序与排除场景区分', async () => {
  // (c)-3 回归：judgeExclusion 的「缺槽位容器保持不排除」分支此前只有纯函数
  // 单测，缺 jsdom 端到端。对照场景（有容器无成员 → 排除置底）见上方
  // 「统一判定：带前后缀页面名的限制名单（无成员）OC」用例。
  const noContainer = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
        // 整个 notOpening 容器移除：缺槽位容器场景
        card
          .querySelectorAll('.notOpening___AAAAm, .notOpening____hcIm')
          .forEach((container) => container.remove());
      });
    },
  });
  const cards = [...noContainer.document.querySelectorAll('[data-oc-id]')].filter(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.equal(cards.length, 5, '快照应含 5 张 Break the Bank 卡片');

  for (const card of cards) {
    assert.ok(
      card.querySelector('[data-oc-overlay]'),
      '缺槽位容器的卡片仍应创建覆盖层',
    );
    assert.equal(
      card.querySelector('[data-oc-overlay] span[title="该OC被标记为不参与"]'),
      null,
      '缺槽位容器时覆盖层不应提示「这个OC不做」（保持不排除）',
    );
  }

  // 对照：有容器但无真实成员 → 必须显示排除块。证明上面的「无排除块」
  // 断言并非空转（该场景下卡片位置本身无法区分排除与否：无容器卡合法地
  // 落在普通组，与排除置底同样处于尾部）。
  const control = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
        const el = card.querySelector('.panelTitle___aAp8m');
        if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
        card
          .querySelectorAll('.notOpening___AAAAm .validSlot___QOdxL')
          .forEach((slot) => slot.classList.remove('validSlot___QOdxL'));
      });
    },
  });
  const controlCards = [...control.document.querySelectorAll('[data-oc-id]')].filter(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.ok(
    controlCards.every((c) =>
      c.querySelector('[data-oc-overlay] span[title="该OC被标记为不参与"]'),
    ),
    '对照：有容器无成员的限制名单 OC 应显示排除块',
  );
  noContainer.close();
  control.close();
});

test('fixture 不变量：每张卡片恰好一个 notOpening 容器', async () => {
  // readCardFacts 的容器单读与排除判定（hasRealMember 取首个容器）都依赖
  // 「每卡恰好一个 notOpening 容器」的 DOM 不变量（02-facts.js 注释声明）。
  // 用快照夹具把不变量钉住：Torn 改版破坏假设时此处先红。
  const { document: doc, close } = await loadOC();
  const cards = [...doc.querySelectorAll('[data-oc-id]')];
  assert.equal(cards.length, 18, '快照应含 18 张卡片');
  for (const card of cards) {
    const containers = card.querySelectorAll(
      '.notOpening___AAAAm, .notOpening____hcIm',
    );
    assert.equal(
      containers.length,
      1,
      `卡片 ${card.dataset.ocId} 应恰好有一个 notOpening 容器`,
    );
  }
  close();
});

test('缓存失败提示：仅非 INFLUENCE 表有旧数据时也应提示「当前使用旧数据」', async () => {
  const { document: doc, close } = await loadOC({
    cache: {
      // INFLUENCE 无旧数据（null），但名单表有——任一表有旧数据即视为可回退
      [STORAGE_KEYS.INFLUENCE]: null,
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
      [STORAGE_KEYS.LAST_UPDATE]: Date.now() - 2 * 60 * 60 * 1000,
    },
    data: { status: 500 },
  });
  const text = doc.querySelector('#novoc-sync-status .novoc-status-text')?.textContent;
  assert.match(text || '', /旧数据/);
  close();
});

test('卡片移除后：该卡片的倒计时监听被断开', async () => {
  const { window, document: doc, errors, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
  });
  assert.deepEqual(errors, []);

  const card = [...doc.querySelectorAll('[data-oc-id]')].find(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.ok(card, '快照应包含 Break the Bank 卡片');
  const timerSrc = card.querySelector('.title___CHnYN');
  const overlay = card.querySelector('[data-oc-overlay]');
  assert.ok(timerSrc, '卡片应含倒计时元素');
  assert.ok(overlay, '卡片应含覆盖层');

  // 用 overlay 的 DOM 变更次数观察「监听是否仍在向该卡写入」——
  // 与卡片状态无关：回调每次都会重写状态/计时/本地信息三个字段。
  const mutations = [];
  const spy = new window.MutationObserver(() => mutations.push(1));
  spy.observe(overlay, { childList: true, characterData: true, subtree: true });

  // 前置断言：监听处于活动状态（改动倒计时后 overlay 有写入）
  await new Promise((resolve) => setTimeout(resolve, 50));
  mutations.length = 0;
  timerSrc.textContent = 'PROBE-ALIVE';
  assert.ok(
    await waitFor(() => mutations.length > 0, 1000),
    '前置断言：卡片在文档中时，倒计时监听应处于活动状态',
  );

  // 移除卡片，等过列表移除钩子的 200ms 节流窗口
  card.parentNode.removeChild(card);
  await new Promise((resolve) => setTimeout(resolve, 350));

  mutations.length = 0;
  timerSrc.textContent = 'PROBE-DEAD';
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(
    mutations.length,
    0,
    '卡片移除后应断开该卡片的倒计时监听，不应再有来自它的写入',
  );

  spy.disconnect();
  close();
});

test('追认修复 b：改名后 tick 刷新按新名称判定（现场重读，不用创建时闭包旧名）', async () => {
  // #20 追认修复 b 的可证伪测试：timer tick 回调此前使用覆盖层创建时闭包里的
  // 旧 crimeName，OC 改名后仍按旧名判定。修复后 renderOverlay 现场重读名称。
  const RENAMED = 'Renamed Crime';
  const { document: doc, errors, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
  });
  assert.deepEqual(errors, []);

  const card = [...doc.querySelectorAll('[data-oc-id]')].find(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.ok(card, '快照应包含 Break the Bank 卡片');
  const overlay = card.querySelector('[data-oc-overlay]');
  assert.ok(overlay, '卡片应含覆盖层');

  // 前置：覆盖层按旧名判定为「这个OC不做」
  const localEl = overlay.querySelector('span[title="该OC被标记为不参与"]');
  assert.ok(localEl, '前置：覆盖层应按旧名提示不参与');
  assert.equal(localEl.textContent.trim(), '这个OC不做');
  const nameEl = [...overlay.querySelectorAll('span')].find(
    (s) => s.textContent.trim() === BREAK_THE_BANK,
  );
  assert.ok(nameEl, '前置：覆盖层名称块应显示旧名');

  // 改名 + 变更倒计时触发 tick
  card.querySelector('.panelTitle___aAp8m').textContent = RENAMED;
  const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
  assert.ok(timer, '卡片应含倒计时元素');
  timer.textContent = `${timer.textContent.trim()}X`;
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(
    nameEl.textContent.trim(),
    RENAMED,
    'tick 后覆盖层名称块应显示新名',
  );
  assert.equal(
    overlay.querySelector('span[title="该OC被标记为不参与"]'),
    null,
    '改名后 tick 刷新应按新名称判定，不再提示不参与',
  );
  close();
});

test('追认修复 a：planning 变化后 tick 刷新会重跑排班红字检查', async () => {
  // #20 追认修复 a 的可证伪测试：timer tick 回调此前漏调 applyPlanningIconCheck，
  // 排班红字提示要等整页全量刷新才更新。修复后 renderOverlay 统一调用全部 applier。
  const { document: doc, errors, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
  });
  assert.deepEqual(errors, []);

  // 目标岗位：有 planning 图标且有真实成员 → 正常（标题不变红）
  let target = null;
  for (const c of doc.querySelectorAll('[data-oc-id]')) {
    const wrapper = [...c.querySelectorAll('.wrapper___oNsT_')].find(
      (w) =>
        w.querySelector('.slotIcon___GXhNz')?.querySelector('.planning___ZQceC') &&
        w.querySelector('.slotBody___n3Kla')?.matches('.validSlot___QOdxL'),
    );
    if (wrapper) {
      target = { card: c, wrapper };
      break;
    }
  }
  assert.ok(target, '快照应含「planning 中且有成员」的岗位');
  const titleEl = target.wrapper.querySelector('.title___cCGsf');
  assert.ok(titleEl, '目标岗位应含标题元素');
  assert.notEqual(
    titleEl.style.color,
    'rgb(255, 0, 0)',
    '前置：正常岗位标题不应变红',
  );

  // 模拟玩家停止 planning：移除 planning 图标并触发 tick
  target.wrapper.querySelector('.planning___ZQceC').remove();
  const timer = target.card.querySelector('.title___CHnYN, .title___b7wYN');
  assert.ok(timer, '卡片应含倒计时元素');
  timer.textContent = `${timer.textContent.trim()}X`;
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(
    titleEl.style.color,
    'rgb(255, 0, 0)',
    'tick 刷新后应重跑排班检查，无 planning 有成员的岗位标题应变红',
  );
  close();
});

test('tick 刷新：notOpening 容器每卡每轮只查一次（#18 查询级单读）', async () => {
  const { document: doc, errors, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
  });
  assert.deepEqual(errors, []);

  const card = [...doc.querySelectorAll('[data-oc-id]')].find(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  assert.ok(card, '快照应包含 Break the Bank 卡片');

  // 实例级只读包装：仅计数 notOpening 容器查询，不改行为（harness 只读包装约定）
  let notOpeningQueries = 0;
  const countNotOpening =
    (orig) =>
    function (sel, ...rest) {
      if (typeof sel === 'string' && sel.includes('notOpening')) {
        notOpeningQueries++;
      }
      return orig.call(this, sel, ...rest);
    };
  card.querySelector = countNotOpening(card.querySelector);
  card.querySelectorAll = countNotOpening(card.querySelectorAll);

  // 触发一次 tick：变更倒计时文本 → timer observer 回调 → refreshCard
  const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
  assert.ok(timer, '卡片应含倒计时元素');
  timer.textContent = `${timer.textContent.trim()}X`;
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(
    notOpeningQueries,
    1,
    '一轮 tick 内应只查一次 notOpening 容器：槽位读取、排除判定与角标溢出样式共用同一份容器结论',
  );
  close();
});

test('全局监听基线：document.body 上仅注册列表出现监听，不创建额外控件', async () => {
  const bodyObservers = [];
  const { document: doc, close } = await loadOC({
    // 「是否注册了监听」在 DOM 上不可观测：允许在 beforeEval 中只读包装全局构造器，
    // 仅记录 observe 目标，不改变其行为。
    beforeEval(window) {
      const Orig = window.MutationObserver;
      window.MutationObserver = function (callback) {
        const observer = new Orig(callback);
        const origObserve = observer.observe.bind(observer);
        observer.observe = (target, options) => {
          if (target === window.document.body) bodyObservers.push(options);
          return origObserve(target, options);
        };
        return observer;
      };
    },
  });

  // 列表出现监听先注册（基线）
  assert.ok(
    await waitFor(() => bodyObservers.length > 0, 1000),
    '应至少注册列表出现监听',
  );
  // 等待覆盖脚本内可能的延迟注册：若存在其它 body 级监听，必然在此期间注册，
  // 否则断言会因抢在注册之前通过而假绿。
  await new Promise((resolve) => setTimeout(resolve, 600));
  // 计数 1 是「body 级监听基线」：当前脚本只有列表出现监听 observe document.body
  // （列表移除监听 observe 的是卡片父容器，不计入）。
  // 若日后新增合法的 body 级监听，改这里的基线值，不要放宽成「不多于」。
  assert.equal(
    bodyObservers.length,
    1,
    'document.body 上只应注册列表出现监听',
  );
  // 脚本也不应向页面注入额外全局控件（保持页面原有元素）
  assert.equal(
    doc.querySelector('.currentDifficultyDescription___cbOAT'),
    null,
    '不应创建额外控件',
  );
  close();
});

test('兜底判定 characterization：主数据表全空时名单表运行时被重置，存储保留', async () => {
  // 既有口径钉住：applyDefaultData 的兜底判定只看三张主数据表
  // （OC_NOT_DO / INFLUENCE / CPRRange，TABLES 注册表中 gatesDefault 的三张）；
  // 三者全空时会把 RESTRICTION_OC_LIST 一并重置为空——
  // 即使它在缓存里有数据。存储本身不受影响，仅运行时被清。
  // 观测面选 RESTRICTION_OC_LIST（置底行为 DOM 可观测）。
  const noMemberBeforeEval = (window) => {
    window.document.querySelectorAll('[data-oc-id]').forEach((card) => {
      const el = card.querySelector('.panelTitle___aAp8m');
      if (!el || el.textContent.trim() !== BREAK_THE_BANK) return;
      // 制造「无成员」场景：移除 notOpening 内所有有效成员槽标记
      card.querySelectorAll('.notOpening___AAAAm .validSlot___QOdxL').forEach(
        (slot) => slot.classList.remove('validSlot___QOdxL'),
      );
    });
  };
  const order = (doc) =>
    [...doc.querySelectorAll('[data-oc-id]')].map((c) => c.dataset.ocId);

  // 主数据表全空（空容器，非 null——null 会触发 shouldRefreshData 拉取）
  // + 名单表有数据：名单被兜底重置 → 与无名单基线顺序一致
  const wiped = await loadOC({
    cache: {
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval: noMemberBeforeEval,
  });
  const baseline = await loadOC({ beforeEval: noMemberBeforeEval });
  assert.deepEqual(
    order(wiped.document),
    order(baseline.document),
    '主数据表全空时名单应被兜底重置，限制 OC 不参与置底',
  );
  // 兜底只清运行时，不清存储
  assert.deepEqual(
    wiped.store[STORAGE_KEYS.RESTRICTION_OC_LIST],
    [BREAK_THE_BANK],
    '兜底重置不应清除存储中的名单数据',
  );

  // 对照：主数据表非空时名单生效 → 顺序与基线不同（置底）
  const honored = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.RESTRICTION_OC_LIST]: [BREAK_THE_BANK],
    },
    beforeEval: noMemberBeforeEval,
  });
  assert.notDeepEqual(
    order(honored.document),
    order(baseline.document),
    '对照：主数据表非空时名单应生效并置底',
  );

  wiped.close();
  baseline.close();
  honored.close();
});

test('卡片移除后重新插入：倒计时监听重建，overlay 继续更新', async () => {
  const { window, document: doc, errors, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
  });
  assert.deepEqual(errors, []);

  const card = [...doc.querySelectorAll('[data-oc-id]')].find(
    (c) => crimeName(c) === BREAK_THE_BANK,
  );
  const timerSrc = card.querySelector('.title___CHnYN');
  const overlay = card.querySelector('[data-oc-overlay]');
  const parent = card.parentNode;

  const mutations = [];
  const spy = new window.MutationObserver(() => mutations.push(1));
  spy.observe(overlay, { childList: true, characterData: true, subtree: true });

  // 移除后监听应断开
  parent.removeChild(card);
  await new Promise((resolve) => setTimeout(resolve, 350));
  mutations.length = 0;
  timerSrc.textContent = 'PROBE-GONE';
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(mutations.length, 0, '移除后监听应已断开');

  // 重新插入同一节点：应作为新卡重新处理并重建监听
  parent.appendChild(card);
  // 新卡检测有 200ms 节流；插入后再补一次无关变更，确保越过窗口重新执行
  await new Promise((resolve) => setTimeout(resolve, 250));
  doc.body.appendChild(doc.createElement('div'));
  await new Promise((resolve) => setTimeout(resolve, 300));

  mutations.length = 0;
  timerSrc.textContent = 'PROBE-BACK';
  assert.ok(
    await waitFor(() => mutations.length > 0, 1500),
    '卡片重新插入后应重建倒计时监听，overlay 应继续更新',
  );

  spy.disconnect();
  close();
});

// ==================== 规则层（一）已确认可见变化 ====================

// 找一个「可点击（未被原生禁用）且位于可加入槽位」的 Join 按钮
const findClickableJoinBtn = (card) =>
  [...card.querySelectorAll('.joinButton___HsLtQ')].find(
    (b) =>
      !b.disabled && b.closest('.waitingJoin___xdWc1, .waitingJoin___nUKtz'),
  );

const setCardTimer = (card, text) => {
  const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
  timer.textContent = text;
};

test('member unavailable：覆盖层本地块显示「等待玩家」，状态图标与底色沿用约定', async () => {
  let cardId;
  const { document: doc, close } = await loadOC({
    beforeEval(window) {
      const card = window.document.querySelector('[data-oc-id]');
      cardId = card.dataset.ocId;
      card
        .querySelector('.iconContainer___FDRP9')
        .setAttribute('aria-label', 'member unavailable');
    },
  });
  const card = doc.querySelector(`[data-oc-id="${cardId}"]`);
  const overlay = card.querySelector('[data-oc-overlay]');
  assert.ok(overlay, 'member unavailable 卡片仍应创建覆盖层');

  const localEl = overlay.querySelector(
    'span[title="有成员暂时无法行动，等待恢复"]',
  );
  assert.ok(localEl, '本地块应按等玩家状态设置 title');
  assert.equal(localEl.textContent.trim(), '等待玩家');
  assert.equal(localEl.style.backgroundColor, 'rgb(117, 121, 71)');

  const statusEl = overlay.children[0].children[0];
  assert.equal(statusEl.textContent.trim(), '⏳︎ 等玩家');
  // 默认覆盖层配色（isUseLevelColor = false）：状态/计时/名称/等级四块统一灰底，
  // 只有本地提示块按状态表着色（docs/RULES.md 第 7 节）
  assert.equal(statusEl.style.backgroundColor, 'rgb(119, 119, 119)');
  close();
});

test('失败/成功卡片选择器：当前哈希（failed___VeCWP / success___wyM7I）阻止覆盖层创建', async () => {
  let failedId, successId;
  const { document: doc, close } = await loadOC({
    beforeEval(window) {
      const wdoc = window.document;
      const cards = [...wdoc.querySelectorAll('[data-oc-id]')];
      const mark = (card, cls) => {
        const marker = wdoc.createElement('div');
        marker.className = cls;
        card.querySelector('.scenario___H5WJU').appendChild(marker);
        return card.dataset.ocId;
      };
      failedId = mark(cards[0], 'failed___VeCWP');
      successId = mark(cards[1], 'success___wyM7I');
    },
  });
  const failedCard = doc.querySelector(`[data-oc-id="${failedId}"]`);
  const successCard = doc.querySelector(`[data-oc-id="${successId}"]`);
  assert.equal(
    failedCard.querySelector('[data-oc-overlay]'),
    null,
    '失败卡片（当前哈希）不应创建覆盖层',
  );
  assert.equal(
    successCard.querySelector('[data-oc-overlay]'),
    null,
    '成功卡片（当前哈希）不应创建覆盖层',
  );
  assert.equal(
    doc.querySelectorAll('[data-oc-overlay]').length,
    CARD_COUNT - 2,
    '其余卡片仍创建覆盖层',
  );
  close();
});

test('Join title 归属：无提示时保留外部设置的 title，不写归属标记', async () => {
  let foreignBtn;
  const { close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} } },
    beforeEval(window) {
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) === BREAK_THE_BANK,
      );
      // 压低倒计时使空转不过长（空转 = 倒计时 - 空位数×24h，1 小时必截为 0），
      // 且无 CPRRange 数据 → 该卡所有槽位都无脚本提示
      setCardTimer(card, '00:01:00:00');
      foreignBtn = findClickableJoinBtn(card);
      assert.ok(foreignBtn, '前置：应找到可点击的 Join 按钮');
      foreignBtn.title = '外部脚本提示';
    },
  });
  assert.equal(
    foreignBtn.title,
    '外部脚本提示',
    '脚本无提示时不应清除或覆盖其他脚本设置的 title',
  );
  assert.ok(
    !foreignBtn.hasAttribute('data-oc-title'),
    '脚本未设置 title 时不应写归属标记',
  );
  close();
});

test('Join title 归属：排除时写入脚本提示并标记归属，解除后只清除自己的 title', async () => {
  let ownBtn, cardRef;
  const { close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) === BREAK_THE_BANK,
      );
      cardRef = card;
      // 压低倒计时，保证排除解除后没有「空转时间过长」提示干扰断言
      setCardTimer(card, '00:01:00:00');
      ownBtn = findClickableJoinBtn(card);
      assert.ok(ownBtn, '前置：应找到可点击的 Join 按钮');
    },
  });
  assert.equal(ownBtn.disabled, true, '排除时按钮应禁用');
  assert.equal(ownBtn.title, '不参与', '排除时按钮 title 应为脚本提示');
  assert.ok(ownBtn.hasAttribute('data-oc-title'), '脚本设置的 title 应带归属标记');

  // 解除排除：改名 + 变更倒计时触发 tick 重判
  cardRef.querySelector('.panelTitle___aAp8m').textContent = 'Other OC Title Freed';
  setCardTimer(cardRef, '00:01:00:00X');
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(ownBtn.disabled, false, '排除解除后应恢复可点');
  assert.ok(!ownBtn.hasAttribute('title'), '脚本设置的 title 应被清除');
  assert.ok(!ownBtn.hasAttribute('data-oc-title'), '归属标记应一并清除');
  close();
});

// Join 描边断言：jsdom 对颜色的序列化可能是原始十六进制或 rgb 形式，两者都识别
const strokeColorOf = (shadow) => {
  if (!shadow) return '';
  if (shadow.includes('#f08c00') || shadow.includes('240, 140, 0')) return 'yellow';
  if (shadow.includes('#62a362') || shadow.includes('98, 163, 98')) return 'green';
  if (shadow.includes('#ff0000') || shadow.includes('255, 0, 0')) return 'red';
  return `unexpected:${shadow}`;
};

// 把卡片倒计时设为「空位数×24h + extraDays」对应的 dd:hh:mm:ss，
// 用以精确构造空转档位（空转天数 = extraDays）。
const setCardIdleDays = (card, extraDays) => {
  const waitingCount = card.querySelectorAll(
    '.waitingJoin___xdWc1, .waitingJoin___nUKtz',
  ).length;
  const totalDays = waitingCount + extraDays;
  const dd = Math.floor(totalDays);
  const hh = Math.round((totalDays - dd) * 24);
  setCardTimer(
    card,
    `${String(dd).padStart(2, '0')}:${String(hh).padStart(2, '0')}:00:00`,
  );
};

// 描边场景：给定 CPR 值与空转天数，返回 Break the Bank 上 Muscle #2
// 可加入槽位 Join 按钮的描边颜色。空转天数由「倒计时 = 空位数×24h + 天数」精确构造。
async function loadStrokeScenario({ playerCPR, idleDays }) {
  let cardId;
  const scenario = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.CPRRange]: {
        [BREAK_THE_BANK]: {
          [CPR_JOB]: { greenRange: [70, 100], yellowRange: [60, 80] },
        },
      },
    },
    beforeEval(window) {
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) === BREAK_THE_BANK,
      );
      cardId = card.dataset.ocId;
      setCardIdleDays(card, idleDays);
      setJobCPR(card, playerCPR);
    },
  });
  const card = scenario.document.querySelector(`[data-oc-id="${cardId}"]`);
  const strokes = jobWrappers(card)
    .map((w) => w.querySelector('.joinButton___HsLtQ'))
    .filter(
      (b) =>
        b && b.closest('.waitingJoin___xdWc1, .waitingJoin___nUKtz'),
    )
    .map((b) => strokeColorOf(b.style.boxShadow));
  return { strokes, close: scenario.close };
}

// ==================== 规则层（二）：排班矩阵与排序 ====================

// 排序后的卡片顺序 seam：整脚本执行并完成 rAF 重排后的 data-oc-id 序列
const cardOrder = (doc) =>
  [...doc.querySelectorAll('[data-oc-id]')].map((c) => c.dataset.ocId);

// 把卡片状态改为「等玩家」
const markWaitingPlayer = (card) => {
  card
    .querySelector('.iconContainer___FDRP9')
    .setAttribute('aria-label', 'member unavailable');
};

// 切换激活页签：找不到目标页签时移除全部激活标记（getCurrentTab → unknown）
const activateTab = (window, tabName) => {
  const doc = window.document;
  doc.querySelector('.button___IkaYH.active___T7KUU')?.classList.remove('active___T7KUU');
  const target = [...doc.querySelectorAll('.button___IkaYH')].find((b) =>
    b.querySelector('.tabName___ETb5E')?.textContent.trim() === tabName,
  );
  if (target) target.classList.add('active___T7KUU');
};

test('排序：非排除的等玩家卡置顶（紧随排班异常之后，本场景无异常卡）', async () => {
  let targetId;
  const { document: doc, close } = await loadOC({
    beforeEval(window) {
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) !== BREAK_THE_BANK,
      );
      assert.ok(card, '快照应含非名单卡片');
      targetId = card.dataset.ocId;
      markWaitingPlayer(card);
    },
  });
  assert.equal(cardOrder(doc)[0], targetId, '等玩家卡应排在首位（Recruiting 页签无异常置顶）');
  close();
});

test('排序：Unknown 页签保留排班红字但不触发异常置顶', async () => {
  // 让目标卡成为唯一的排班异常卡：目标槽位移除 planning 图标，
  // 其余卡的「无 planning 有成员」槽位补上 planning 图标。
  let targetId, targetTitle;
  const setupUniqueAnomaly = (window) => {
    const wdoc = window.document;
    const cards = [...wdoc.querySelectorAll('[data-oc-id]')];
    const target = cards[0];
    targetId = target.dataset.ocId;
    const wrapper = [...target.querySelectorAll('.wrapper___oNsT_')].find(
      (w) =>
        w.querySelector('.slotIcon___GXhNz')?.querySelector('.planning___ZQceC') &&
        w.querySelector('.slotBody___n3Kla')?.matches('.validSlot___QOdxL'),
    );
    assert.ok(wrapper, '目标卡应含 planning 中且有成员的槽位');
    wrapper.querySelector('.planning___ZQceC').remove();
    targetTitle = wrapper.querySelector('.title___cCGsf');
    cards.forEach((card) => {
      if (card === target) return;
      card.querySelectorAll('.wrapper___oNsT_').forEach((w) => {
        const icon = w.querySelector('.slotIcon___GXhNz');
        const body = w.querySelector('.slotBody___n3Kla');
        if (
          icon &&
          body?.matches('.validSlot___QOdxL') &&
          !icon.querySelector('.planning___ZQceC')
        ) {
          const planning = wdoc.createElement('div');
          planning.className = 'planning___ZQceC';
          icon.appendChild(planning);
        }
      });
    });
  };

  // Recruiting 基线：唯一异常卡也不置顶
  const baseline = await loadOC({ beforeEval: setupUniqueAnomaly });
  const baselineOrder = cardOrder(baseline.document);
  const targetTitleEl = baseline.document.querySelector(`[data-oc-id="${targetId}"] .title___cCGsf`);
  assert.equal(targetTitleEl.style.color, 'rgb(255, 0, 0)', 'Recruiting 页签异常岗位标题应标红');
  baseline.close();

  // Unknown 页签：红字保留，但不置顶，顺序与 Recruiting 基线完全一致
  const unknown = await loadOC({
    beforeEval(window) {
      setupUniqueAnomaly(window);
      activateTab(window, 'NoSuchTab');
    },
  });
  assert.deepEqual(cardOrder(unknown.document), baselineOrder, 'Unknown 页签不应触发异常置顶');
  const unknownTitle = unknown.document.querySelector(`[data-oc-id="${targetId}"] .title___cCGsf`);
  assert.equal(unknownTitle.style.color, 'rgb(255, 0, 0)', 'Unknown 页签异常岗位标题应保留红字');
  unknown.close();

  // 对照：Planning 页签同场景置顶生效
  const planning = await loadOC({
    beforeEval(window) {
      setupUniqueAnomaly(window);
      activateTab(window, 'Planning');
    },
  });
  assert.equal(cardOrder(planning.document)[0], targetId, 'Planning 页签异常卡应置顶');
  planning.close();
});

test('排序：排除名单卡即使同时等玩家也置底', async () => {
  let excludedId, waitingId;
  const { document: doc, close } = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
    beforeEval(window) {
      const cards = [...window.document.querySelectorAll('[data-oc-id]')];
      const excluded = cards.find((c) => crimeName(c) === BREAK_THE_BANK);
      const waiting = cards.find((c) => crimeName(c) !== BREAK_THE_BANK);
      assert.ok(excluded && waiting, '快照应同时含名单卡与非名单卡');
      excludedId = excluded.dataset.ocId;
      waitingId = waiting.dataset.ocId;
      markWaitingPlayer(excluded);
      markWaitingPlayer(waiting);
    },
  });
  const order = cardOrder(doc);
  assert.equal(order[0], waitingId, '非排除的等玩家卡应置顶');
  const btbIds = order.filter((id) => {
    const card = doc.querySelector(`[data-oc-id="${id}"]`);
    return crimeName(card) === BREAK_THE_BANK;
  });
  assert.ok(
    btbIds.every((id) => order.indexOf(id) >= order.length - btbIds.length),
    '不参与名单卡（含等玩家的那张）应全部置底',
  );
  close();
});

test('排序：等玩家组内同分保持原相对顺序（稳定排序）', async () => {
  let waitingIdsInFixtureOrder;
  const { document: doc, close } = await loadOC({
    beforeEval(window) {
      const cards = [...window.document.querySelectorAll('[data-oc-id]')].filter(
        (c) => crimeName(c) !== BREAK_THE_BANK,
      );
      const targets = cards.slice(0, 3);
      waitingIdsInFixtureOrder = targets.map((c) => c.dataset.ocId);
      targets.forEach(markWaitingPlayer);
    },
  });
  const order = cardOrder(doc);
  assert.deepEqual(
    order.slice(0, 3),
    waitingIdsInFixtureOrder,
    '三张同分等玩家卡应占据前三且保持 fixture 原相对顺序',
  );
  close();
});

test('排序：Completed 页签不执行排序，卡片保持原顺序', async () => {
  let fixtureOrder;
  const { document: doc, close } = await loadOC({
    beforeEval(window) {
      activateTab(window, 'Completed');
      fixtureOrder = [...window.document.querySelectorAll('[data-oc-id]')].map(
        (c) => c.dataset.ocId,
      );
      // 制造会被排序的差异：一张等玩家卡 + 一张排除卡
      const cards = [...window.document.querySelectorAll('[data-oc-id]')];
      markWaitingPlayer(cards[0]);
    },
    cache: {
      [STORAGE_KEYS.OC_NOT_DO]: [BREAK_THE_BANK],
    },
  });
  assert.deepEqual(
    cardOrder(doc),
    fixtureOrder,
    'Completed 页签不应重排（等玩家与排除差异均不影响顺序）',
  );
  close();
});

test('排序：动态新增卡片的重排按页签门控（Completed 不重排，其余重排）', async () => {
  // 在列表末尾插入一张「等玩家」克隆卡（新 data-oc-id，走监听器的"检测到新卡片"分支），
  // 返回插入后的卡片顺序。监听器有 200ms 节流，先等节流窗口过去再插入。
  const insertClonedWaitingCard = async ({ document: doc }) => {
    const source = doc.querySelector('[data-oc-id]');
    const clone = source.cloneNode(true);
    clone.dataset.ocId = 'oc-dynamic-new-card';
    markWaitingPlayer(clone);
    await new Promise((resolve) => setTimeout(resolve, 250));
    source.parentNode.appendChild(clone);
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return cardOrder(doc);
  };

  // 对照：非 Completed 页签动态新增等玩家卡应被重排到首位
  const recruiting = await loadOC();
  const recruitingOrder = await insertClonedWaitingCard(recruiting);
  assert.equal(
    recruitingOrder[0],
    'oc-dynamic-new-card',
    '动态新增的等玩家卡应被重排到首位',
  );
  recruiting.close();

  // Completed 页签：动态新增卡片只应用覆盖层，不触发重排
  const completed = await loadOC({
    beforeEval(window) {
      activateTab(window, 'Completed');
    },
  });
  const completedOrder = await insertClonedWaitingCard(completed);
  assert.equal(
    completedOrder[completedOrder.length - 1],
    'oc-dynamic-new-card',
    'Completed 页签动态新增卡片应留在插入位置（末尾），不重排',
  );
  completed.close();
});

// ==================== 渲染与监听重构（#18）：角标节点 identity 回归 ====================

// tick 与全量刷新都应「更新或创建」角标，而不是先删后建：
// 刷新前后必须是同一个 DOM 节点（isConnected + 槽位直接子元素引用相等），
// 且槽位内不出现重建出来的第二个角标。

test('tick 刷新复用角标节点：更新而非先删后建', async () => {
  const { window, document: doc, errors, close } = await loadOC({
    cache: { [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: { [THIEF_SLOT]: 88 } } },
  });
  assert.deepEqual(errors, []);
  const slot = thiefSlot(doc);
  const badge = slot.querySelector(':scope > .oc-corner-index');
  assert.ok(badge, '前置：角标应存在');
  assert.equal(badge.textContent, '88');

  const card = slot.closest('[data-oc-id]');
  const timer = card.querySelector('.title___CHnYN, .title___b7wYN');
  assert.ok(timer, '卡片应含倒计时元素');

  // 用覆盖层写入次数确认 tick 刷新确实发生（与「卡片移除」测试同一观测法）
  const overlay = card.querySelector('[data-oc-overlay]');
  const mutations = [];
  const spy = new window.MutationObserver(() => mutations.push(1));
  spy.observe(overlay, { childList: true, characterData: true, subtree: true });

  timer.textContent = `${timer.textContent.trim()}X`;
  assert.ok(
    await waitFor(() => mutations.length > 0, 1000),
    '前置：变更倒计时应触发 tick 刷新',
  );
  spy.disconnect();

  assert.ok(badge.isConnected, 'tick 刷新后角标节点应被复用（同一节点仍在文档中）');
  assert.equal(
    slot.querySelector(':scope > .oc-corner-index'),
    badge,
    '槽位直接子元素中不应出现重建的第二个角标',
  );
  assert.equal(doc.querySelectorAll('.oc-corner-index').length, BADGE_COUNT, 'tick 刷新后角标总数不变');
  close();
});

test('全量刷新复用角标节点：手动同步后同一角标节点更新为新权重', async () => {
  const { document: doc, errors, close } = await loadOC({
    cache: null,
    data: (request, callIndex) =>
      payload({ INFLUENCE: { [BREAK_THE_BANK]: { [THIEF_SLOT]: callIndex === 0 ? 41 : 20 } } }),
  });
  assert.deepEqual(errors, []);
  const slot = thiefSlot(doc);
  const badge = slot.querySelector(':scope > .oc-corner-index');
  assert.ok(badge, '前置：角标应存在');
  assert.equal(badge.textContent, '41');

  // 点击状态区 = 手动同步：第二次 GET 成功后走全量刷新路径 applyOverlays
  doc.getElementById('novoc-sync-status').click();
  assert.ok(
    await waitFor(() => badge.isConnected && badge.textContent === '20', 3000),
    '全量刷新应把角标更新为新权重（同一节点）',
  );
  assert.ok(badge.isConnected, '全量刷新后角标节点应被复用而非重建');
  assert.equal(
    slot.querySelector(':scope > .oc-corner-index'),
    badge,
    '槽位直接子元素中不应出现重建的第二个角标',
  );
  assert.equal(doc.querySelectorAll('.oc-corner-index').length, BADGE_COUNT, '全量刷新后角标总数不变');
  close();
});

test('读不到 CPR（N/A）：判 red 无方向提示，Join 禁用带回收标记且描边恒红', async () => {
  // 规则口径（docs/RULES.md 第 4 节）：有区间但读不到 CPR（含 NaN）→ red 且无方向提示；
  // red 且读不到 → Join 禁用；描边独立于禁用状态，red（含读不到）恒红边。
  let cardId;
  const scenario = await loadOC({
    cache: {
      [STORAGE_KEYS.INFLUENCE]: { [BREAK_THE_BANK]: {} },
      [STORAGE_KEYS.CPRRange]: {
        [BREAK_THE_BANK]: {
          [CPR_JOB]: { greenRange: [70, 100], yellowRange: [60, 80] },
        },
      },
    },
    beforeEval(window) {
      const card = [...window.document.querySelectorAll('[data-oc-id]')].find(
        (c) => crimeName(c) === BREAK_THE_BANK,
      );
      cardId = card.dataset.ocId;
      // 压低倒计时使空转 0.5 天（<1 天），避免「空转时间过长」提示混入 title 断言
      setCardIdleDays(card, 0.5);
      setJobCPR(card, 'N/A');
    },
  });
  const card = scenario.document.querySelector(`[data-oc-id="${cardId}"]`);
  const wraps = jobWrappers(card);
  assert.ok(wraps.length > 0, '快照的 Break the Bank 卡应含 Muscle #2 岗位');

  // 角标：red 底色；无方向提示且空转不过长 → 不设 title
  const badge = wraps[0].querySelector('.oc-corner-index');
  assert.ok(badge, '岗位应生成权重角标');
  assert.equal(
    badge.style.background,
    'rgb(201, 42, 42)',
    '读不到 CPR 应判 red 并显示红色角标',
  );
  assert.equal(
    badge.title,
    '',
    '读不到 CPR 无方向提示，空转不过长时不应设置提示 title',
  );

  // Join 按钮：脚本禁用 + 回收标记；描边独立于禁用状态，恒红边
  const joins = wraps
    .map((w) => w.querySelector('.joinButton___HsLtQ'))
    .filter(Boolean);
  assert.ok(joins.length > 0, 'Muscle #2 可加入槽位应含 Join 按钮');
  assert.ok(
    joins.every((b) => b.disabled),
    '读不到 CPR 的可加入岗位 Join 按钮应被脚本禁用',
  );
  assert.ok(
    joins.every((b) => b.hasAttribute('data-oc-force-disabled')),
    '脚本禁用的按钮应带可回收标记',
  );
  assert.ok(
    joins.every((b) => strokeColorOf(b.style.boxShadow) === 'red'),
    `读不到 CPR 描边应恒为红边，实际：${joins.map((b) => strokeColorOf(b.style.boxShadow)).join(' | ')}`,
  );
  scenario.close();
});

test('Join 描边：黄区 <1天 与恰 2 天显示黄边（#f08c00），红 CPR 恒红边', async () => {
  // green CPR + 恰 2 天空转 → 黄边（1.6.12 中此场景无边框，属已确认变化）
  const exact2 = await loadStrokeScenario({ playerCPR: 75, idleDays: 2 });
  assert.ok(exact2.strokes.length > 0, '应存在可加入的 Muscle #2 Join 按钮');
  assert.ok(
    exact2.strokes.every((c) => c === 'yellow'),
    `恰 2 天空转 + green CPR 应显示黄边，实际：${exact2.strokes.join(' | ')}`,
  );
  exact2.close();

  // yellow CPR + <1 天空转 → 黄边（1.6.12 中此场景无边框，属已确认变化）
  const yellowShort = await loadStrokeScenario({ playerCPR: 65, idleDays: 0.5 });
  assert.ok(
    yellowShort.strokes.every((c) => c === 'yellow'),
    `黄区且空转 <1天 应显示黄边，实际：${yellowShort.strokes.join(' | ')}`,
  );
  yellowShort.close();

  // red CPR → 恒红边（描边独立于禁用状态）
  const redAny = await loadStrokeScenario({ playerCPR: 50, idleDays: 0.5 });
  assert.ok(
    redAny.strokes.every((c) => c === 'red'),
    `red CPR 应显示红边，实际：${redAny.strokes.join(' | ')}`,
  );
  redAny.close();
});
