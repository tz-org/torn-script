// nov-oc 策略编辑器：只读浏览页面（浏览器原生 ESM，零运行时依赖）。
// 基线从 main 的 raw 地址读取，校验与展示纯逻辑见 catalog.mjs / weights.mjs / baseline.mjs。

import { loadBaseline, loadWeights } from './baseline.mjs';
import {
  UNCLASSIFIED_GROUP,
  allDifficulties,
  allSpawnNames,
  buildCatalog,
  countGroupMembers,
  filterCatalog,
} from './catalog.mjs';
import { formatWeight, getWeight } from './weights.mjs';
import { errorMessage, isPlainObject } from './util.mjs';

const state = {
  phase: 'loading',
  error: null,
  baseline: null,
  catalog: null,
  view: { cpr: {}, notDo: [], restrict: [] },
  tab: 'cpr',
  selectedOC: null,
  filter: { spawnName: '', difficulty: '', query: '', status: 'all' },
  collapsedGroups: Object.create(null),
};

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------- 基线视图 ---------- */

function refreshView() {
  const policy = state.baseline ? state.baseline.policy : null;
  state.view = {
    cpr: isPlainObject(policy) && isPlainObject(policy.CPRRange) ? policy.CPRRange : {},
    notDo: isPlainObject(policy) && Array.isArray(policy.OC_NOT_DO) ? policy.OC_NOT_DO : [],
    restrict:
      isPlainObject(policy) && Array.isArray(policy.RESTRICTION_OC_LIST)
        ? policy.RESTRICTION_OC_LIST
        : [],
  };
}

function cprSlotRanges(name) {
  const slotRanges = state.view.cpr[name];
  return isPlainObject(slotRanges) ? slotRanges : null;
}

function hasCpr(name) {
  return cprSlotRanges(name) !== null;
}

function officialSlotCount() {
  return state.catalog.officialOcs.reduce((sum, oc) => sum + oc.slots.length, 0);
}

/* ---------- 通用展示 ---------- */

function difficultyBadge(difficulty, small) {
  const known = typeof difficulty === 'number' && Number.isFinite(difficulty);
  const title = known ? `官方 difficulty：${difficulty}` : '不在官方快照';
  return `<span class="diff-badge${small ? ' sm' : ''}" title="${esc(title)}">难度<b>${
    known ? esc(String(difficulty)) : '—'
  }</b></span>`;
}

function weightBadge(ocName, slotLabel) {
  const weight = getWeight(state.baseline.weights, ocName, slotLabel);
  if (weight === null) {
    return '<span class="slot-weight" title="无权重数据">权重 —</span>';
  }
  return `<span class="slot-weight" title="原始权重 ${esc(
    String(weight),
  )}（界面取整显示）">权重<b>${esc(formatWeight(weight))}</b></span>`;
}

function clampPercent(value) {
  return Math.min(100, Math.max(0, value));
}

function rangeBarHtml(green, yellow) {
  const segment = (cls, range) => {
    if (!range) return '';
    const start = clampPercent(range[0]);
    const end = clampPercent(range[1]);
    if (end <= start) return '';
    return `<span class="seg ${cls}" style="left:${start}%;width:${end - start}%"></span>`;
  };
  return (
    '<div class="bar-row">' +
    '<span class="bar-end">0</span>' +
    '<div class="bar" title="绿段 = 绿区，黄段 = 黄区（0–100）">' +
    segment('yellow', yellow) +
    segment('green', green) +
    '</div>' +
    '<span class="bar-end right">100</span>' +
    '</div>'
  );
}

function readRangePair(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [a, b] = value;
  if (typeof a !== 'number' || !Number.isFinite(a) || typeof b !== 'number' || !Number.isFinite(b)) {
    return null;
  }
  return [a, b];
}

function readRanges(item) {
  if (!isPlainObject(item)) return null;
  const green = readRangePair(item.greenRange);
  const yellow = readRangePair(item.yellowRange);
  if (!green || !yellow) return null;
  return { green, yellow };
}

/* ---------- 筛选控件 ---------- */

function searchInputHtml() {
  return `<input data-search type="search" placeholder="搜索 OC 名称" aria-label="搜索 OC 名称" autocomplete="off" value="${esc(
    state.filter.query,
  )}">`;
}

function filterSelectsHtml() {
  const spawnNames = allSpawnNames(state.catalog);
  const difficulties = allDifficulties(state.catalog);
  const spawnOptions = spawnNames
    .map(
      (name) =>
        `<option value="${esc(name)}"${state.filter.spawnName === name ? ' selected' : ''}>${esc(
          name,
        )}</option>`,
    )
    .join('');
  const difficultyOptions = difficulties
    .map(
      (value) =>
        `<option value="${esc(value)}"${
          state.filter.difficulty === value ? ' selected' : ''
        }>${esc(value)}</option>`,
    )
    .join('');
  return (
    '<div class="filter-selects">' +
    '<label class="sel"><span>spawn/name</span><select data-filter="spawn" aria-label="按 spawn/name 筛选">' +
    `<option value="">全部</option>${spawnOptions}</select></label>` +
    '<label class="sel"><span>difficulty</span><select data-filter="difficulty" aria-label="按 difficulty 筛选">' +
    `<option value="">全部</option>${difficultyOptions}</select></label>` +
    '</div>'
  );
}

function statusToggleHtml() {
  const options = [
    ['all', '全部'],
    ['set', '已设置'],
    ['unset', '未设置'],
  ];
  return (
    '<div class="seg-mini" role="group" aria-label="按设置状态筛选">' +
    options
      .map(
        ([value, label]) =>
          `<button type="button" data-action="status-filter" data-filter="${value}"${
            state.filter.status === value ? ' class="on"' : ''
          }>${label}</button>`,
      )
      .join('') +
    '</div>'
  );
}

/* ---------- 页签/表格映射与标题 ---------- */

function tableOfTab(tab) {
  if (tab === 'notdo') return 'OC_NOT_DO';
  if (tab === 'restrict') return 'RESTRICTION_OC_LIST';
  return null;
}

function listOfTable(table) {
  return table === 'OC_NOT_DO' ? state.view.notDo : state.view.restrict;
}

function ocItemTitle(entry, index, isChain) {
  if (entry && !entry.inSnapshot) return '不在官方快照';
  if (entry && entry.prerequisite) return `前置：${entry.prerequisite}`;
  if (isChain && index === 0) return '链条起点';
  if (isChain && index > 0) return '链条成员';
  return '';
}

/* ---------- 侧栏分组与链条 ---------- */

function groupHeadHtml(group, collapsed, isSet, selectedLabel) {
  const counts = countGroupMembers(group, isSet);
  const isUnclassified = group.name === UNCLASSIFIED_GROUP;
  const title = isUnclassified ? '未分类' : `spawn ${group.name}`;
  return (
    `<button class="group-head${collapsed ? ' collapsed' : ''}" type="button" data-action="toggle-group" data-group="${esc(
      group.name,
    )}" aria-expanded="${!collapsed}" title="点击${collapsed ? '展开' : '收起'}该分组">` +
    `<span class="group-caret">${collapsed ? '▸' : '▾'}</span>` +
    `<span class="group-symbol">${esc(isUnclassified ? '∅' : group.name)}</span>` +
    `<div class="group-head-text"><b>${esc(title)}</b><span>${counts.total} 个 OC · ${esc(
      selectedLabel,
    )} ${counts.selected}${collapsed ? ' · 已收起' : ''}</span></div>` +
    '</button>'
  );
}

function renderSidebarUnit(unit) {
  const isChain = unit.members.length > 1;
  const rows = unit.members
    .map((name, index) => {
      const entry = state.catalog.byName.get(name);
      const slotRanges = cprSlotRanges(name);
      const set = slotRanges !== null;
      const meta = set ? `已设置 ${Object.keys(slotRanges).length} 岗位` : '未设置';
      const isChild = index > 0;
      const title = ocItemTitle(entry, index, isChain);
      return (
        `<button class="oc-item${state.selectedOC === name ? ' active' : ''}${
          isChild ? ' chain-child' : ''
        }" type="button" data-action="select-oc" data-oc="${esc(name)}" title="${esc(title)}">` +
        `<span class="oc-main">${isChild ? '<span class="chain-branch">└</span>' : ''}${difficultyBadge(
          entry ? entry.difficulty : null,
          true,
        )}<span class="oc-name">${esc(name)}</span></span>` +
        `<span class="oc-meta ${set ? 'ok' : 'off'}">${esc(meta)}</span>` +
        '</button>'
      );
    })
    .join('');
  if (!isChain) return `<div class="chain-unit single">${rows}</div>`;
  return (
    '<div class="chain-unit has-chain">' +
    '<div class="chain-head"><span class="chain-tagline">前置链条</span>' +
    `<span class="chain-flow">${unit.members
      .map((name) => esc(name))
      .join(' <span class="arrow">→</span> ')}</span></div>` +
    rows +
    '</div>'
  );
}

function renderCprListContent() {
  const groups = filterCatalog(state.catalog, { ...state.filter, isSet: hasCpr });
  if (groups.length === 0) return '<p class="muted pad">没有匹配的 OC。</p>';
  return groups
    .map((group) => {
      const collapsed = !!state.collapsedGroups[group.name];
      return (
        `<div class="oc-group">${groupHeadHtml(group, collapsed, hasCpr, '已设置')}` +
        (collapsed ? '' : group.units.map((unit) => renderSidebarUnit(unit)).join('')) +
        '</div>'
      );
    })
    .join('');
}

/* ---------- 详情 ---------- */

function chainBoxHtml(ocName) {
  const unit = state.catalog.unitOf.get(ocName);
  if (!unit || unit.members.length < 2) return '';
  return (
    '<div class="chain-box">' +
    `<div class="chain-box-title">前置链条 · 按链首「${esc(
      unit.root,
    )}」的 spawn ${esc(unit.groupName)} 分组，整条链一起显示</div>` +
    '<div class="chain-track">' +
    unit.members
      .map((member, index) => {
        const entry = state.catalog.byName.get(member);
        return (
          (index ? '<span class="chain-arrow">→</span>' : '') +
          `<button class="chain-node${member === ocName ? ' on' : ''}" type="button" data-action="select-oc" data-oc="${esc(
            member,
          )}">${difficultyBadge(entry ? entry.difficulty : null, true)}<span>${esc(
            member,
          )}</span></button>`
        );
      })
      .join('') +
    '</div></div>'
  );
}

function rangeChipsHtml(ranges) {
  return (
    '<div class="ro-range">' +
    `<span class="ro-group green">绿 <b>${esc(String(ranges.green[0]))}</b>–<b>${esc(
      String(ranges.green[1]),
    )}</b></span>` +
    `<span class="ro-group yellow">黄 <b>${esc(String(ranges.yellow[0]))}</b>–<b>${esc(
      String(ranges.yellow[1]),
    )}</b></span>` +
    '</div>'
  );
}

function setSlotRowHtml(ocName, label, item, notOfficial) {
  const ranges = readRanges(item);
  const tag = notOfficial ? '<span class="tag-bad">不在官方快照</span>' : '';
  const head =
    '<div class="slot-name"><div class="slot-head">' +
    `<span class="slot-label">${esc(label)}</span>${tag}${weightBadge(ocName, label)}` +
    '</div></div>';
  if (!ranges) {
    return `<div class="slot-row">${head}<span class="muted">区间数据无效</span><span class="slot-state">已设置</span></div>`;
  }
  return (
    `<div class="slot-row">${head}${rangeChipsHtml(ranges)}<span class="slot-state ok">已设置</span>` +
    rangeBarHtml(ranges.green, ranges.yellow) +
    '</div>'
  );
}

function unsetSlotRowHtml(ocName, label) {
  return (
    '<div class="slot-row readonly-unset">' +
    '<div class="slot-name"><div class="slot-head">' +
    `<span class="slot-label">${esc(label)}</span>${weightBadge(ocName, label)}` +
    '</div></div>' +
    '<span class="muted">未设置 CPR 区间</span>' +
    '<span class="slot-state">未设置</span>' +
    '</div>'
  );
}

function renderDetail() {
  const name = state.selectedOC;
  if (!name) return '<p class="muted">从左侧选择一个 OC。</p>';
  const entry = state.catalog.byName.get(name);
  const info = entry && entry.inSnapshot ? entry : null;
  const slotRanges = cprSlotRanges(name);
  const statusPill = slotRanges
    ? '<span class="status-pill ok">已设置</span>'
    : '<span class="status-pill off">未设置</span>';

  const subParts = [];
  if (info) subParts.push(`官方岗位 ${info.slots.length} 个`);
  else subParts.push('不在当前官方快照中');
  if (slotRanges) subParts.push(`已设置 ${Object.keys(slotRanges).length} 个岗位区间`);
  if (info && info.prerequisite) subParts.push(`前置：${info.prerequisite}`);

  const rows = [];
  if (info) {
    const officialLabels = new Set(info.slots.map((slot) => slot.label));
    for (const slot of info.slots) {
      const item =
        slotRanges && Object.prototype.hasOwnProperty.call(slotRanges, slot.label)
          ? slotRanges[slot.label]
          : null;
      rows.push(item ? setSlotRowHtml(name, slot.label, item, false) : unsetSlotRowHtml(name, slot.label));
    }
    if (slotRanges) {
      for (const label of Object.keys(slotRanges)) {
        if (!officialLabels.has(label)) rows.push(setSlotRowHtml(name, label, slotRanges[label], true));
      }
    }
  } else if (slotRanges) {
    for (const label of Object.keys(slotRanges)) {
      rows.push(setSlotRowHtml(name, label, slotRanges[label], true));
    }
  }

  let noteHtml = '';
  if (!info && !slotRanges) {
    noteHtml =
      '<p class="hint" style="margin-top:0">该名称被人工策略引用，但不在当前官方快照中（归入未分类组）；需在策略中修正或移除该引用。</p>';
  } else if (!info) {
    noteHtml =
      '<p class="hint" style="margin-top:0">该名称被人工策略的 CPR 区间引用，但不在当前官方快照中（归入未分类组）；需修正或移除。</p>';
  } else if (!slotRanges) {
    noteHtml =
      '<p class="hint" style="margin-top:0">该 OC 尚未设置 CPR 区间（未设置）；没有区间定义时脚本不会对其任何岗位做 CPR 归类，也不显示方向提示。</p>';
  }

  return (
    '<div class="detail-head">' +
    `<div><h2 class="detail-title">${difficultyBadge(
      entry ? entry.difficulty : null,
      false,
    )}<span>${esc(name)}</span>${
      info ? '' : '<span class="tag-bad">不在官方快照</span>'
    }</h2><p class="sub">${esc(subParts.join(' · '))}</p></div>` +
    statusPill +
    '</div>' +
    chainBoxHtml(name) +
    noteHtml +
    `<div class="slot-list">${rows.join('')}</div>`
  );
}

/* ---------- 页签与页面骨架 ---------- */

function renderTabBody() {
  const body = document.getElementById('tab-body');
  if (!body || state.phase !== 'ready') return;
  const officialCount = state.catalog.officialOcs.length;

  if (state.tab === 'cpr') {
    body.innerHTML =
      '<div class="split">' +
      '<aside class="panel oclist">' +
      '<div class="oclist-tools">' +
      searchInputHtml() +
      filterSelectsHtml() +
      statusToggleHtml() +
      '<div class="tiny">按官方 spawn/name 分组、按官方 API 顺序排列；点击组头可收起/展开该组（三个页签共享）；前置链条整链归到链首的 spawn 分组并相邻显示。</div>' +
      '</div>' +
      `<div class="oc-items" id="list-region">${renderCprListContent()}</div>` +
      '</aside>' +
      `<main class="panel detail" id="detail">${renderDetail()}</main>` +
      '</div>';
  } else {
    const table = tableOfTab(state.tab);
    const isNotDo = table === 'OC_NOT_DO';
    const list = listOfTable(table);
    const title = isNotDo ? '不参与名单' : '限制名单';
    const desc = isNotDo
      ? '无条件排到末尾、不参与正常排序的 OC。'
      : '仅当卡片存在真实成员时才按正常规则处理，否则排到末尾的 OC。';
    const picked = list
      .map((name) => `<span class="picked">${esc(String(name))}</span>`)
      .join('');
    body.innerHTML =
      '<section class="panel list-panel">' +
      '<div class="panel-head">' +
      `<div><h2>${title} <code>${table}</code></h2><p class="sub">${desc}</p></div>` +
      `<div class="list-count"><b>${list.length}</b> / ${officialCount} 已选</div>` +
      '</div>' +
      `<div class="list-tools">${searchInputHtml()}${filterSelectsHtml()}${statusToggleHtml()}</div>` +
      '<p class="hint">只读展示当前名单；按官方 spawn/name 分组、按官方 API 顺序排列，前置链条的 OC 相邻显示（带 └ 标记）；点击组头可收起/展开该组（三个页签共享折叠状态）。</p>' +
      `<div class="list-groups" id="list-region">${renderListGroups(table)}</div>` +
      `<div class="picked-line">当前名单：${
        picked || '<span class="muted">（空）</span>'
      }</div>` +
      '</section>';
  }

  document.querySelectorAll('.tabs [data-action="switch-tab"]').forEach((button) => {
    const on = button.dataset.tab === state.tab;
    button.classList.toggle('on', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function renderListGroups(table) {
  const list = listOfTable(table);
  const memberSet = new Set(list);
  const isSet = (name) => memberSet.has(name);
  const groups = filterCatalog(state.catalog, {
    spawnName: state.filter.spawnName,
    difficulty: state.filter.difficulty,
    query: state.filter.query,
    status: state.filter.status,
    isSet,
  });
  const isNotDo = table === 'OC_NOT_DO';
  if (groups.length === 0) return '<p class="muted pad">没有匹配的 OC。</p>';
  return groups
    .map((group) => {
      const collapsed = !!state.collapsedGroups[group.name];
      const head = groupHeadHtml(group, collapsed, isSet, '已选');
      if (collapsed) return `<div class="list-group">${head}</div>`;
      const chips = [];
      for (const unit of group.units) {
        unit.members.forEach((name, index) => {
          const entry = state.catalog.byName.get(name);
          const on = memberSet.has(name);
          const isChild = index > 0;
          const title = ocItemTitle(entry, index, unit.members.length > 1);
          chips.push(
            `<span class="chip ${isNotDo ? 'chip-red' : 'chip-amber'}${
              on ? ' on' : ''
            }" title="${esc(title)}"><span class="chip-label">${
              isChild ? '<span class="chain-branch">└</span>' : ''
            }${difficultyBadge(entry ? entry.difficulty : null, true)}<span>${esc(
              name,
            )}</span>${
              entry && !entry.inSnapshot ? '<span class="tag-bad">不在快照</span>' : ''
            }</span></span>`,
          );
        });
      }
      return `<div class="list-group">${head}<div class="chips">${chips.join('')}</div></div>`;
    })
    .join('');
}

function renderBanners() {
  const banners = [];
  if (state.baseline.weightsError) {
    banners.push(
      '<div class="banner warn" data-banner="weights"><span>权重加载失败（' +
        esc(state.baseline.weightsError) +
        '），岗位权重显示为 —；其余只读浏览不受影响。</span>' +
        '<button class="btn ghost icon" type="button" data-action="retry-weights">重试</button></div>',
    );
  }
  const validation = state.baseline.policyValidation;
  if (validation && (validation.errors.length > 0 || validation.warnings.length > 0)) {
    const errors = validation.errors;
    const warnings = validation.warnings;
    const summarize = (items) =>
      items
        .slice(0, 5)
        .map((item) => item.message)
        .join('；') + (items.length > 5 ? ` …等共 ${items.length} 项` : '');
    if (errors.length > 0) {
      banners.push(
        `<div class="banner bad" data-banner="policy-errors"><span><b>基线人工策略未通过共享校验（${errors.length} 个错误${
          warnings.length > 0 ? `、${warnings.length} 个警告` : ''
        }）：</b>${esc(summarize(errors))}</span></div>`,
      );
    } else {
      banners.push(
        `<div class="banner warn" data-banner="policy-warnings"><span><b>基线人工策略有 ${warnings.length} 个校验警告（不阻断）：</b>${esc(
          summarize(warnings),
        )}</span></div>`,
      );
    }
  }
  return banners.length > 0 ? `<div class="banners">${banners.join('')}</div>` : '';
}

function renderTabsHtml() {
  const officialCount = state.catalog.officialOcs.length;
  const cprCount = Object.keys(state.view.cpr).filter((name) => {
    const entry = state.catalog.byName.get(name);
    return entry && entry.inSnapshot;
  }).length;
  const tabs = [
    ['cpr', 'CPR 区间', `${cprCount}/${officialCount} OC`],
    ['notdo', '不参与名单', `${state.view.notDo.length} 项`],
    ['restrict', '限制名单', `${state.view.restrict.length} 项`],
  ];
  return (
    '<nav class="tabs" role="tablist" aria-label="人工策略三张表">' +
    tabs
      .map(
        ([tab, label, count]) =>
          `<button type="button" role="tab" data-action="switch-tab" data-tab="${tab}" class="${
            state.tab === tab ? 'on' : ''
          }" aria-selected="${state.tab === tab ? 'true' : 'false'}"><span>${label}</span><small>${esc(
            count,
          )}</small></button>`,
      )
      .join('') +
    '</nav>'
  );
}

function renderReadyShell() {
  return (
    '<header class="topbar">' +
    '<div class="brand"><div><h1>nov-oc 策略编辑器</h1>' +
    '<p>只读浏览 · 基线读取自 main 分支（人工策略 policy.json、官方快照 torn-organizedcrimes.json、权重 data.json）</p></div></div>' +
    `<div class="top-meta">${state.catalog.officialOcs.length} 个 OC · ${officialSlotCount()} 个官方岗位</div>` +
    '</header>' +
    renderBanners() +
    renderTabsHtml() +
    '<div id="tab-body"></div>'
  );
}

function paintReady(app) {
  app.innerHTML = renderReadyShell();
  renderTabBody();
}

async function retryWeights() {
  const { weights, weightsError } = await loadWeights();
  if (!state.baseline) return;
  state.baseline.weights = weights;
  state.baseline.weightsError = weightsError;
  const app = document.getElementById('app');
  if (app) paintReady(app);
}

function renderRoot() {
  const app = document.getElementById('app');
  if (!app) return;

  if (state.phase === 'loading') {
    app.innerHTML =
      '<div class="state-wrap"><div class="panel state-panel">' +
      '<div class="loading"><span class="spinner"></span>正在读取 main 分支上的基线数据…</div>' +
      '<p class="muted">policy.json · torn-organizedcrimes.json · data.json</p>' +
      '</div></div>';
    return;
  }

  if (state.phase === 'error') {
    const lines =
      state.error && Array.isArray(state.error.errors) && state.error.errors.length > 0
        ? state.error.errors
        : [state.error && state.error.error ? state.error.error : '未知错误'];
    app.innerHTML =
      '<div class="state-wrap"><div class="panel state-panel error-state">' +
      '<h2>基线加载失败</h2>' +
      '<p>无法从 main 读取有效的基线数据；基线未知时不会显示任何策略内容。</p>' +
      `<ul class="error-list">${lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` +
      '<p class="muted" style="margin-top:10px">请检查网络连接后重试；若 main 上的 JSON 有结构错误，请先修复并合并。</p>' +
      '<button class="btn primary" type="button" data-action="retry">重试</button>' +
      '</div></div>';
    return;
  }

  paintReady(app);
}

/* ---------- 交互 ---------- */

function updateListRegion(options = {}) {
  const region = document.getElementById('list-region');
  if (!region) return;
  const preserveScroll = options.preserveScroll !== false;
  const scrollTop = preserveScroll ? region.scrollTop : 0;
  const table = tableOfTab(state.tab);
  region.innerHTML = table === null ? renderCprListContent() : renderListGroups(table);
  if (preserveScroll) region.scrollTop = scrollTop;
  else region.scrollTop = 0;
}

function selectOc(name) {
  if (!state.catalog || !state.catalog.byName.has(name)) return;
  state.selectedOC = name;
  document.querySelectorAll('.oc-items .oc-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.oc === name);
  });
  const detail = document.getElementById('detail');
  if (detail) detail.innerHTML = renderDetail();
}

function toggleGroup(name) {
  if (state.collapsedGroups[name]) delete state.collapsedGroups[name];
  else state.collapsedGroups[name] = true;
}

function updateStatusButtons() {
  document.querySelectorAll('[data-action="status-filter"]').forEach((button) => {
    button.classList.toggle('on', button.dataset.filter === state.filter.status);
  });
}

async function load() {
  state.phase = 'loading';
  state.error = null;
  renderRoot();

  let result;
  try {
    result = await loadBaseline();
  } catch (error) {
    result = { ok: false, errors: [`加载异常：${errorMessage(error)}`] };
  }
  if (!result.ok) {
    state.phase = 'error';
    state.error = result;
    renderRoot();
    return;
  }

  let catalog;
  try {
    catalog = buildCatalog(result.snapshot, result.policy);
  } catch (error) {
    state.phase = 'error';
    state.error = { errors: [`目录构建失败：${errorMessage(error)}`] };
    renderRoot();
    return;
  }

  state.baseline = result;
  state.catalog = catalog;
  refreshView();
  state.tab = 'cpr';
  state.filter = { spawnName: '', difficulty: '', query: '', status: 'all' };
  state.collapsedGroups = Object.create(null);
  const cprNames = Object.keys(state.view.cpr);
  state.selectedOC =
    cprNames.find((name) => catalog.byName.has(name)) ||
    (catalog.officialOcs[0] ? catalog.officialOcs[0].name : null) ||
    (catalog.orphans[0] ? catalog.orphans[0].name : null);
  state.phase = 'ready';
  renderRoot();
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target) return;
  const action = target.dataset.action;
  if (action === 'retry') {
    load();
  } else if (action === 'retry-weights') {
    retryWeights();
  } else if (action === 'switch-tab') {
    state.tab = target.dataset.tab;
    renderTabBody();
  } else if (action === 'toggle-group') {
    toggleGroup(target.dataset.group);
    updateListRegion({ preserveScroll: true });
  } else if (action === 'status-filter') {
    state.filter.status = target.dataset.filter;
    updateStatusButtons();
    updateListRegion({ preserveScroll: false });
  } else if (action === 'select-oc') {
    selectOc(target.dataset.oc);
  }
}

function handleInput(event) {
  const input = event.target instanceof Element ? event.target.closest('input[data-search]') : null;
  if (!input) return;
  state.filter.query = input.value;
  updateListRegion({ preserveScroll: false });
}

function handleChange(event) {
  const select = event.target instanceof Element ? event.target.closest('select[data-filter]') : null;
  if (!select) return;
  if (select.dataset.filter === 'spawn') state.filter.spawnName = select.value;
  else if (select.dataset.filter === 'difficulty') state.filter.difficulty = select.value;
  updateListRegion({ preserveScroll: false });
}

const app = document.getElementById('app');
if (app) {
  app.addEventListener('click', handleClick);
  app.addEventListener('input', handleInput);
  app.addEventListener('change', handleChange);
}
load();
