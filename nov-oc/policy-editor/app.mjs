// nov-oc 策略编辑器：三张策略表可视化编辑页面（浏览器原生 ESM，零运行时依赖）。
// 基线从 main 的 raw 地址读取，校验与展示纯逻辑见 catalog.mjs / weights.mjs / baseline.mjs / editor.mjs。

import { loadBaseline, loadWeights } from './baseline.mjs';
import { LIST_TABLES, TABLE_LABELS, TABLE_NAMES } from './policy-schema.mjs';
import {
  UNCLASSIFIED_GROUP,
  allDifficulties,
  allSpawnNames,
  buildCatalog,
  countGroupMembers,
  filterCatalog,
} from './catalog.mjs';
import {
  addOcCpr,
  addSlotRange,
  applySnapshot,
  checkPolicyReferences,
  computeChangeSummary,
  createEditorState,
  formatRangeInput,
  getExportStatus,
  issuesForCprOc,
  issuesForCprSlot,
  markExported,
  removeOcCpr,
  removeSlotRange,
  resetAll,
  resetSnapshot,
  setRangeValue,
  toggleListMembership,
  validateEditor,
} from './editor.mjs';
import {
  buildPendingFile,
  computeExportVisualDiff,
  diffPolicyJson,
  pendingFileName,
  serializePendingFile,
} from './export.mjs';
import {
  TORN_API_COMMENT,
  TORN_API_URL,
  checkCandidateSnapshotReferences,
  computeSnapshotDiff,
  requestTornSnapshot,
  snapshotDiffSummary,
} from './refresh.mjs';
import { formatSlotOption, formatWeight, formatWeightLabel, getWeight } from './weights.mjs';
import { errorMessage, isPlainObject } from './util.mjs';

const state = {
  phase: 'loading',
  error: null,
  baseline: null,
  editor: null,
  catalog: null,
  tab: 'cpr',
  selectedOC: null,
  filter: { spawnName: '', difficulty: '', query: '', status: 'all' },
  collapsedGroups: Object.create(null),
  modal: null,
};

// Torn 刷新请求态：只保存进行中的请求控制与序号，绝不保存 API key。
let activeRefresh = null;
let refreshRequestSeq = 0;

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------- 编辑状态辅助 ---------- */

function rebuildCatalog() {
  state.catalog = buildCatalog(state.editor.snapshot, state.editor.policy);
}

function currentValidation() {
  return validateEditor(state.editor);
}

function ensureSelectionValid() {
  if (!state.catalog) return;
  if (state.selectedOC && state.catalog.byName.has(state.selectedOC)) return;
  const cpr = state.editor.policy[TABLE_NAMES.CPRRange];
  const cprNames = isPlainObject(cpr) ? Object.keys(cpr) : [];
  state.selectedOC =
    cprNames.find((name) => state.catalog.byName.has(name)) ||
    (state.catalog.officialOcs[0] ? state.catalog.officialOcs[0].name : null) ||
    (state.catalog.orphans[0] ? state.catalog.orphans[0].name : null);
}

function cprSlotRanges(name) {
  const cpr = state.editor.policy[TABLE_NAMES.CPRRange];
  if (!isPlainObject(cpr) || !Object.prototype.hasOwnProperty.call(cpr, name)) return null;
  const slotRanges = cpr[name];
  return isPlainObject(slotRanges) ? slotRanges : null;
}

function hasCpr(name) {
  return cprSlotRanges(name) !== null;
}

function listOfTable(table) {
  const list = state.editor.policy[table];
  return Array.isArray(list) ? list : [];
}

function officialSlotCount() {
  return state.catalog.officialOcs.reduce((sum, oc) => sum + oc.slots.length, 0);
}

function getUnknownListEntries(table) {
  const refs = checkPolicyReferences(state.editor.policy, state.editor.snapshot);
  return refs.listUnknown[table] || [];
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
    return `<span class="slot-weight">${esc(formatWeightLabel(weight))}</span>`;
  }
  return `<span class="slot-weight">权重<b>${esc(formatWeight(weight))}</b></span>`;
}

function slotTagHtml(ocName, label) {
  const weight = getWeight(state.baseline.weights, ocName, label);
  return `<span class="slot-tag">${esc(label)}<em>${esc(formatWeightLabel(weight))}</em></span>`;
}

function slotOptionText(ocName, label) {
  return formatSlotOption(label, getWeight(state.baseline.weights, ocName, label));
}

function clampPercent(value) {
  return Math.min(100, Math.max(0, value));
}

function segmentMetrics(range) {
  if (!Array.isArray(range) || range.length < 2) return null;
  const [startValue, endValue] = range;
  if (
    typeof startValue !== 'number' ||
    !Number.isFinite(startValue) ||
    typeof endValue !== 'number' ||
    !Number.isFinite(endValue)
  ) {
    return null;
  }
  const left = clampPercent(startValue);
  const right = clampPercent(endValue);
  if (right <= left) return null;
  return { left, width: right - left };
}

function segmentStyle(range) {
  const metrics = segmentMetrics(range);
  if (!metrics) return '';
  return ` style="left:${metrics.left}%;width:${metrics.width}%"`;
}

function rangeBarHtml(green, yellow) {
  return (
    '<div class="bar-row">' +
    '<span class="bar-end">0</span>' +
    '<div class="bar" title="绿段 = 绿区，黄段 = 黄区（0–100，重叠时绿在上层）">' +
    `<span class="seg yellow"${segmentStyle(yellow)}></span>` +
    `<span class="seg green"${segmentStyle(green)}></span>` +
    '</div>' +
    '<span class="bar-end right">100</span>' +
    '</div>'
  );
}

function applyBarToRow(row, item) {
  const bar = row.querySelector('.bar');
  if (!bar) return;
  const greenSeg = bar.querySelector('.seg.green');
  const yellowSeg = bar.querySelector('.seg.yellow');
  const paint = (element, range) => {
    if (!element) return;
    const metrics = segmentMetrics(range);
    element.style.left = metrics ? `${metrics.left}%` : '0%';
    element.style.width = metrics ? `${metrics.width}%` : '0%';
  };
  paint(greenSeg, item ? item.greenRange : null);
  paint(yellowSeg, item ? item.yellowRange : null);
}

function slotIssuesHtml(errors, warnings) {
  const lines = [];
  for (const item of errors) lines.push(`<div class="w err">${esc(item.message)}</div>`);
  for (const item of warnings) lines.push(`<div class="w warn">${esc(item.message)}</div>`);
  return lines.join('');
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
  if (tab === 'notdo') return TABLE_NAMES.OC_NOT_DO;
  if (tab === 'restrict') return TABLE_NAMES.RESTRICTION_OC_LIST;
  return null;
}

function ocItemTitle(entry) {
  if (entry && !entry.inSnapshot) return '不在官方快照';
  if (entry && entry.prerequisite) return `前置：${entry.prerequisite}`;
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
  const isChain = unit.chain.length > 1;
  const rows = unit.chain
    .map((name, index) => {
      const entry = state.catalog.byName.get(name);
      const slotRanges = cprSlotRanges(name);
      const set = slotRanges !== null;
      const meta = set ? `已设置 ${Object.keys(slotRanges).length} 岗位` : '未设置';
      const isChild = index > 0;
      const title = ocItemTitle(entry);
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
    `<span class="chain-flow">${unit.chain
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

/* ---------- 详情（CPR 编辑） ---------- */

function chainBoxHtml(ocName) {
  const unit = state.catalog.unitOf.get(ocName);
  if (!unit || unit.chain.length < 2) return '';
  return (
    '<div class="chain-box">' +
    `<div class="chain-box-title">前置链条 · 按链首「${esc(
      unit.root,
    )}」的 spawn ${esc(unit.groupName)} 分组，整条链一起显示</div>` +
    '<div class="chain-track">' +
    unit.chain
      .map((name, index) => {
        const entry = state.catalog.byName.get(name);
        return (
          (index ? '<span class="chain-arrow">→</span>' : '') +
          `<button class="chain-node${name === ocName ? ' on' : ''}" type="button" data-action="select-oc" data-oc="${esc(
            name,
          )}">${difficultyBadge(entry ? entry.difficulty : null, true)}<span>${esc(
            name,
          )}</span></button>`
        );
      })
      .join('') +
    '</div></div>'
  );
}

function rangeFieldsHtml(ocName, label, item) {
  const green = isPlainObject(item) && Array.isArray(item.greenRange) ? item.greenRange : [];
  const yellow = isPlainObject(item) && Array.isArray(item.yellowRange) ? item.yellowRange : [];
  const field = (key, text, cls, title, value) =>
    `<label class="rf ${cls}"><span>${text}</span><input type="number" step="any" inputmode="decimal" autocomplete="off" data-field="${key}" data-oc="${esc(
      ocName,
    )}" data-slot="${esc(label)}" aria-label="${esc(title)}" title="${esc(title)}" value="${esc(
      formatRangeInput(value),
    )}"></label>`;
  return (
    '<div class="range-fields">' +
    `<div class="rf-group green">${field('g0', '绿下', 'g', '绿区下限', green[0])}${field(
      'g1',
      '绿上',
      'g',
      '绿区上限',
      green[1],
    )}</div>` +
    `<div class="rf-group yellow">${field('y0', '黄下', 'y', '黄区下限', yellow[0])}${field(
      'y1',
      '黄上',
      'y',
      '黄区上限',
      yellow[1],
    )}</div>` +
    '</div>'
  );
}

function editableSlotRowHtml(ocName, label, item, notOfficial, validation) {
  const tag = notOfficial ? '<span class="tag-bad">不在官方快照</span>' : '';
  const head =
    '<div class="slot-name"><div class="slot-head">' +
    `<span class="slot-label">${esc(label)}</span>${tag}${weightBadge(ocName, label)}` +
    '</div></div>';
  const errors = issuesForCprSlot(validation.errors, ocName, label);
  const warnings = issuesForCprSlot(validation.warnings, ocName, label);
  const issueHtml = slotIssuesHtml(errors, warnings);
  const removeButton =
    `<button class="btn icon danger" type="button" title="移除该岗位区间" data-action="remove-slot" data-oc="${esc(
      ocName,
    )}" data-slot="${esc(label)}">移除</button>`;
  if (!isPlainObject(item)) {
    return (
      `<div class="slot-row editable${errors.length > 0 ? ' has-error' : ''}" data-row-oc="${esc(
        ocName,
      )}" data-row-slot="${esc(label)}">` +
      head +
      '<div class="range-fields"><span class="muted">区间数据无效</span></div>' +
      removeButton +
      `<div class="slot-issues">${issueHtml}</div>` +
      '</div>'
    );
  }
  return (
    `<div class="slot-row editable${errors.length > 0 ? ' has-error' : ''}" data-row-oc="${esc(
      ocName,
    )}" data-row-slot="${esc(label)}">` +
    head +
    rangeFieldsHtml(ocName, label, item) +
    removeButton +
    rangeBarHtml(item.greenRange, item.yellowRange) +
    `<div class="slot-issues">${issueHtml}</div>` +
    '</div>'
  );
}

function renderDetail() {
  const name = state.selectedOC;
  if (!name) return '<p class="muted pad">从左侧选择一个 OC。</p>';
  const entry = state.catalog.byName.get(name);
  const info = entry && entry.inSnapshot ? entry : null;
  const slotRanges = cprSlotRanges(name);
  const validation = currentValidation();

  const statusPill = slotRanges
    ? '<span class="status-pill ok">已设置</span>'
    : '<span class="status-pill off">未设置</span>';

  const subParts = [];
  if (info) subParts.push(`官方岗位 ${info.slots.length} 个`);
  else subParts.push('不在当前官方快照中');
  if (slotRanges) subParts.push(`已设置 ${Object.keys(slotRanges).length} 个岗位区间`);
  if (info && info.prerequisite) subParts.push(`前置：${info.prerequisite}`);

  const removeOcButton = slotRanges
    ? `<button class="btn ghost danger-text" type="button" data-action="remove-oc-cpr" data-oc="${esc(
        name,
      )}">移除整个 OC 设置</button>`
    : '';
  const head =
    '<div class="detail-head">' +
    `<div><h2 class="detail-title">${difficultyBadge(
      entry ? entry.difficulty : null,
      false,
    )}<span>${esc(name)}</span>${
      info ? '' : '<span class="tag-bad">不在官方快照</span>'
    }</h2><p class="sub">${esc(subParts.join(' · '))}</p></div>` +
    `<div class="detail-actions">${statusPill}${removeOcButton}</div>` +
    '</div>';

  const ocErrors = issuesForCprOc(validation.errors, name);
  const ocWarnings = issuesForCprOc(validation.warnings, name);
  const ocIssueHtml = slotIssuesHtml(ocErrors, ocWarnings);
  const ocIssuesBlock = ocIssueHtml ? `<div class="slot-issues oc-issues">${ocIssueHtml}</div>` : '';

  if (!slotRanges) {
    let noteHtml = '';
    if (!info) {
      noteHtml =
        '<p class="hint" style="margin-top:0">该名称被人工策略引用，但不在当前官方快照中（归入未分类组）；未设置 CPR 区间且无法按官方岗位添加，请在策略中移除该引用。</p>';
    }
    const slotTags = info
      ? `<div class="slot-tags">${info.slots.map((slot) => slotTagHtml(name, slot.label)).join('')}</div>`
      : '';
    const addButton = info
      ? `<button class="btn primary" type="button" data-action="add-oc-cpr" data-oc="${esc(
          name,
        )}">添加 CPR 区间</button>`
      : '';
    const addHint = info
      ? '<p class="tiny" style="margin-top:10px">点击「添加 CPR 区间」后按该 OC 的官方全部岗位预填「绿 65–100 / 黄 0–0」，之后逐岗位调整。</p>'
      : '';
    return (
      head +
      chainBoxHtml(name) +
      noteHtml +
      ocIssuesBlock +
      '<div class="empty-state">' +
      '<h3>这个 OC 还没有 CPR 区间</h3>' +
      '<p>未设置：没有区间定义时，脚本不会对该 OC 的任何岗位做 CPR 归类（不标绿 / 黄 / 红），也不显示方向提示；未设置的 OC 不会自动补全。</p>' +
      slotTags +
      addButton +
      addHint +
      '</div>'
    );
  }

  const officialLabels = info ? new Set(info.slots.map((slot) => slot.label)) : new Set();
  const rows = Object.keys(slotRanges).map((label) =>
    editableSlotRowHtml(name, label, slotRanges[label], !officialLabels.has(label), validation),
  );
  const missing = info
    ? info.slots.filter((slot) => !Object.prototype.hasOwnProperty.call(slotRanges, slot.label))
    : [];
  const addSlotRow = missing.length
    ? '<div class="add-slot-row">' +
      `<span class="muted">官方还有 ${missing.length} 个岗位未设置：</span>` +
      `<select data-add-slot data-oc="${esc(name)}" aria-label="选择要添加 CPR 区间的官方岗位">` +
      missing
        .map(
          (slot) =>
            `<option value="${esc(slot.label)}">${esc(slotOptionText(name, slot.label))}</option>`,
        )
        .join('') +
      '</select>' +
      `<button class="btn ghost" type="button" data-action="add-slot" data-oc="${esc(
        name,
      )}">添加岗位区间</button>` +
      '</div>'
    : '';
  const orphanNote = info
    ? ''
    : '<p class="hint" style="margin-top:0">该名称不在当前官方快照中；请移除该 OC 的 CPR 区间或修正引用。</p>';

  return (
    head +
    chainBoxHtml(name) +
    orphanNote +
    ocIssuesBlock +
    `<div class="slot-list">${
      rows.join('') || '<p class="muted">该 OC 已没有岗位区间。</p>'
    }</div>` +
    addSlotRow +
    '<p class="hint">绿 / 黄区间均为 0–100 的数字，直接键入数字（无上下调节按钮）；色条从 0 到 100，绿段 = 绿区、黄段 = 黄区（重叠时绿在上层）。岗位旁「权重」为权重源数值四舍五入取整显示，缺失时显示「权重 —」。下限大于上限时脚本按空区间处理（只警告，不阻止导出）。</p>'
  );
}

/* ---------- 名单编辑面板 ---------- */

function renderListGroups(table, extras) {
  const list = listOfTable(table);
  const listSet = new Set(list);
  const isSet = (name) => listSet.has(name);
  const groups = filterCatalog(state.catalog, {
    spawnName: state.filter.spawnName,
    difficulty: state.filter.difficulty,
    query: state.filter.query,
    status: state.filter.status,
    isSet,
  });
  const isNotDo = table === TABLE_NAMES.OC_NOT_DO;
  const parts = [];

  // 名单只能从当前官方快照的标准 OC 名中切换：未分类组里的失效引用单独列出
  const officialGroups = groups
    .map((group) => {
      const units = group.units
        .map((unit) => ({
          ...unit,
          chain: unit.chain.filter((name) => {
            const entry = state.catalog.byName.get(name);
            return entry && entry.inSnapshot;
          }),
        }))
        .filter((unit) => unit.chain.length > 0);
      return { ...group, units };
    })
    .filter((group) => group.units.length > 0);

  if (officialGroups.length === 0) {
    parts.push('<p class="muted pad">没有匹配的 OC。</p>');
  } else {
    parts.push(
      officialGroups
        .map((group) => {
          const collapsed = !!state.collapsedGroups[group.name];
          const head = groupHeadHtml(group, collapsed, isSet, '已选');
          if (collapsed) return `<div class="list-group">${head}</div>`;
          const chips = [];
          for (const unit of group.units) {
            unit.chain.forEach((name, index) => {
              const entry = state.catalog.byName.get(name);
              const on = listSet.has(name);
              const isChild = index > 0;
              const title = ocItemTitle(entry);
              chips.push(
                `<button type="button" class="chip ${isNotDo ? 'chip-red' : 'chip-amber'}${
                  on ? ' on' : ''
                }" data-action="toggle-list" data-table="${table}" data-oc="${esc(
                  name,
                )}" aria-pressed="${on}" title="${esc(title)}"><span class="chip-label">${
                  isChild ? '<span class="chain-branch">└</span>' : ''
                }${difficultyBadge(entry ? entry.difficulty : null, true)}<span>${esc(
                  name,
                )}</span></span></button>`,
              );
            });
          }
          return `<div class="list-group">${head}<div class="chips">${chips.join('')}</div></div>`;
        })
        .join(''),
    );
  }

  if (extras.length > 0) {
    parts.push(
      '<div class="list-group list-orphans" data-list-orphans="' +
        table +
        '">' +
        '<div class="group-head static"><span class="group-caret"></span><span class="group-symbol warn">!</span>' +
        `<div class="group-head-text"><b>不在官方快照</b><span>${extras.length} 个 · 已选但当前快照不存在，需移除</span></div></div>` +
        '<div class="chips">' +
        extras
          .map(
            (name) =>
              `<button type="button" class="chip ${
                isNotDo ? 'chip-red' : 'chip-amber'
              } on" data-action="toggle-list" data-table="${table}" data-oc="${esc(
                name,
              )}" aria-pressed="true" title="点击移出名单"><span class="chip-label"><span>${esc(
                name,
              )}</span></span></button>`,
          )
          .join('') +
        '</div></div>',
    );
  }

  return parts.join('');
}

function renderListPanel(table) {
  const isNotDo = table === TABLE_NAMES.OC_NOT_DO;
  const list = listOfTable(table);
  const extras = getUnknownListEntries(table);
  const title = TABLE_LABELS[table];
  const desc = isNotDo
    ? '无条件排到末尾、不参与正常排序的 OC。'
    : '仅当卡片存在真实成员时才按正常规则处理，否则排到末尾的 OC。';
  const picked = list
    .map((name) => `<span class="picked">${esc(String(name))}</span>`)
    .join('');
  return (
    '<section class="panel list-panel">' +
    '<div class="panel-head">' +
    `<div><h2>${title} <code>${table}</code></h2><p class="sub">${desc}</p></div>` +
    `<div class="list-count"><b>${list.length}</b> / ${state.catalog.officialOcs.length} 已选</div>` +
    '</div>' +
    `<div class="list-tools">${searchInputHtml()}${filterSelectsHtml()}${statusToggleHtml()}</div>` +
    `<p class="hint">按官方 spawn/name 分组、按官方 API 顺序排列，前置链条的 OC 相邻显示（带 └ 标记）；点击组头可收起/展开该组（三个页签共享折叠状态）；点击 OC 切换是否在名单中，只能从当前官方快照的 ${state.catalog.officialOcs.length} 个标准 OC 名里选。</p>` +
    `<div class="list-groups" id="list-region">${renderListGroups(table, extras)}</div>` +
    `<div class="picked-line">当前名单：${picked || '<span class="muted">（空）</span>'}</div>` +
    '</section>'
  );
}

/* ---------- 导出确认弹窗 ---------- */

function formatNumberText(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
}

function rangeValuesHtml(range, previousRange) {
  if (!Array.isArray(range) || range.length < 2) return '—';
  const previous =
    Array.isArray(previousRange) && previousRange.length === range.length ? previousRange : null;
  return range
    .slice(0, 2)
    .map((value, index) => {
      const changed = previous !== null && !Object.is(previous[index], value);
      return `<span class="num${changed ? ' chg' : ''}">${esc(formatNumberText(value))}</span>`;
    })
    .join('–');
}

function miniBarHtml(item) {
  const green = isPlainObject(item) && Array.isArray(item.greenRange) ? item.greenRange : null;
  const yellow = isPlainObject(item) && Array.isArray(item.yellowRange) ? item.yellowRange : null;
  return (
    '<div class="mini-bar" title="绿段 = 绿区，黄段 = 黄区（0–100，重叠时绿在上层）">' +
    `<span class="seg yellow"${segmentStyle(yellow)}></span>` +
    `<span class="seg green"${segmentStyle(green)}></span>` +
    '</div>'
  );
}

function exportRangeNumbersHtml(item, previous) {
  if (!isPlainObject(item)) return '<span class="vd-rng">—</span>';
  const green = Array.isArray(item.greenRange) ? item.greenRange : null;
  const yellow = Array.isArray(item.yellowRange) ? item.yellowRange : null;
  const prevGreen = isPlainObject(previous) && Array.isArray(previous.greenRange) ? previous.greenRange : null;
  const prevYellow =
    isPlainObject(previous) && Array.isArray(previous.yellowRange) ? previous.yellowRange : null;
  return (
    `<span class="vd-rng g">绿 ${rangeValuesHtml(green, prevGreen)}</span>` +
    `<span class="vd-rng y">黄 ${rangeValuesHtml(yellow, prevYellow)}</span>`
  );
}

function exportSlotRowHtml(ocName, label, item, mode, badgeHtml = '') {
  const tag = mode === 'new' ? '新' : '原';
  return (
    '<div class="vd-slot">' +
    `<div class="vd-slot-head"><span class="vd-slot-label">${esc(label)}</span>${weightBadge(
      ocName,
      label,
    )}${badgeHtml}</div>` +
    `<div class="vd-barrow"><span class="tag${mode === 'new' ? ' new' : ''}">${tag}</span>${miniBarHtml(
      item,
    )}<span class="vd-rngs">${exportRangeNumbersHtml(item, null)}</span></div>` +
    '</div>'
  );
}

function exportChangedSlotHtml(ocName, label, before, after) {
  return (
    '<div class="vd-slot">' +
    `<div class="vd-slot-head"><span class="vd-slot-label">${esc(label)}</span>${weightBadge(
      ocName,
      label,
    )}<span class="vd-badge mod">修改区间</span></div>` +
    `<div class="vd-barrow"><span class="tag">原</span>${miniBarHtml(
      before,
    )}<span class="vd-rngs">${exportRangeNumbersHtml(before, null)}</span></div>` +
    `<div class="vd-barrow"><span class="tag new">新</span>${miniBarHtml(
      after,
    )}<span class="vd-rngs">${exportRangeNumbersHtml(after, before)}</span></div>` +
    '</div>'
  );
}

function exportOcCardHtml(name, kind, badgeText, bodyHtml, metaText) {
  const entry = state.catalog ? state.catalog.byName.get(name) : null;
  return (
    `<div class="vd-card ${kind}">` +
    '<div class="vd-card-head">' +
    difficultyBadge(entry ? entry.difficulty : null, true) +
    `<span class="vd-ocname">${esc(name)}</span>` +
    `<span class="vd-badge ${kind}">${esc(badgeText)}</span>` +
    (metaText ? `<span class="vd-card-meta">${esc(metaText)}</span>` : '') +
    '</div>' +
    `<div class="vd-card-body">${bodyHtml}</div>` +
    '</div>'
  );
}

function renderVisualPolicyDiffHtml(diff) {
  if (!diff.hasChanges) return '<div class="vd-empty">策略无改动</div>';
  let html = '';
  const { ocAdded, ocRemoved, ocChanged } = diff.cpr;
  if (ocAdded.length > 0 || ocChanged.length > 0 || ocRemoved.length > 0) {
    const metas = [];
    if (ocAdded.length > 0) metas.push(`新增 ${ocAdded.length} 个 OC`);
    if (ocChanged.length > 0) metas.push(`修改 ${ocChanged.length} 个 OC`);
    if (ocRemoved.length > 0) metas.push(`移除 ${ocRemoved.length} 个 OC`);
    html +=
      `<div class="vd-sec"><div class="vd-sec-head"><h4>${TABLE_LABELS[TABLE_NAMES.CPRRange]}</h4>` +
      `<span>${esc(metas.join(' · '))}</span></div><div class="vd-cards">`;
    for (const item of ocAdded) {
      const labels = Object.keys(item.roles);
      const body =
        labels
          .map((label) => exportSlotRowHtml(item.name, label, item.roles[label], 'new'))
          .join('') || '<div class="vd-empty">没有岗位区间</div>';
      html += exportOcCardHtml(item.name, 'add', '新增 OC', body, `${labels.length} 个岗位`);
    }
    for (const item of ocChanged) {
      const body = item.slots
        .map((slot) => {
          if (slot.kind === 'added') {
            return exportSlotRowHtml(
              item.name,
              slot.label,
              slot.after,
              'new',
              '<span class="vd-badge add">新增岗位区间</span>',
            );
          }
          if (slot.kind === 'removed') {
            return exportSlotRowHtml(
              item.name,
              slot.label,
              slot.before,
              'old',
              '<span class="vd-badge del">移除岗位区间</span>',
            );
          }
          return exportChangedSlotHtml(item.name, slot.label, slot.before, slot.after);
        })
        .join('');
      const metaText =
        item.unchangedCount > 0 ? `其余 ${item.unchangedCount} 个岗位未变` : '全部岗位有改动';
      html += exportOcCardHtml(item.name, 'mod', `修改 ${item.slots.length} 个岗位`, body, metaText);
    }
    for (const item of ocRemoved) {
      const labels = Object.keys(item.roles);
      const body =
        labels
          .map((label) => exportSlotRowHtml(item.name, label, item.roles[label], 'old'))
          .join('') || '<div class="vd-empty">没有岗位区间</div>';
      html += exportOcCardHtml(item.name, 'del', '移除 OC', body, `${labels.length} 个岗位`);
    }
    html += '</div></div>';
  }
  if (diff.lists.length > 0) {
    html +=
      '<div class="vd-sec"><div class="vd-sec-head"><h4>名单</h4><span>绿色 + = 加入，红色 − = 移出</span></div><div class="vd-listrows">' +
      diff.lists
        .map(
          (list) =>
            '<div class="vd-listrow">' +
            `<span class="vd-listlabel">${esc(list.label)}</span>` +
            '<div class="vd-chips">' +
            list.added.map((name) => `<span class="vd-chip add">${esc(name)}</span>`).join('') +
            list.removed.map((name) => `<span class="vd-chip del">${esc(name)}</span>`).join('') +
            '</div></div>',
        )
        .join('') +
      '</div></div>';
  }
  return html;
}

function renderRawDiffHtml(raw) {
  return raw.lines
    .map((line) => {
      const sign =
        line.type === 'add' ? '+' : line.type === 'del' ? '-' : line.type === 'skip' ? '…' : ' ';
      const cls = line.type === 'same' ? 'ctx' : line.type;
      return `<div class="diff-line ${cls}"><span class="sign">${sign}</span><span>${esc(
        line.text === '' ? ' ' : line.text,
      )}</span></div>`;
    })
    .join('');
}

function renderOverviewPills(diff, snapshotChanged) {
  const counts = diff.counts;
  const out = [];
  if (counts.ocAdded > 0) {
    out.push(`<span class="vd-pill add">CPR 新增 OC ${counts.ocAdded}</span>`);
  }
  if (counts.slotChanged > 0) {
    out.push(`<span class="vd-pill mod">CPR 修改岗位 ${counts.slotChanged}</span>`);
  }
  if (counts.slotAdded > 0) {
    out.push(`<span class="vd-pill add">CPR 新增岗位 ${counts.slotAdded}</span>`);
  }
  if (counts.slotRemoved > 0) {
    out.push(`<span class="vd-pill del">CPR 移除岗位 ${counts.slotRemoved}</span>`);
  }
  if (counts.ocRemoved > 0) {
    out.push(`<span class="vd-pill del">CPR 移除 OC ${counts.ocRemoved}</span>`);
  }
  if (counts.listAdded > 0 || counts.listRemoved > 0) {
    out.push(
      `<span class="vd-pill mod">名单 +${counts.listAdded} / -${counts.listRemoved}</span>`,
    );
  }
  if (snapshotChanged) out.push('<span class="vd-pill snap">快照刷新</span>');
  if (out.length === 0) out.push('<span class="vd-pill">尚无改动</span>');
  return out.join('');
}

function exportCountsText(counts) {
  const parts = [];
  if (counts.ocAdded > 0) parts.push(`新增 ${counts.ocAdded} 个 OC`);
  if (counts.slotChanged > 0) parts.push(`修改 ${counts.slotChanged} 个岗位区间`);
  if (counts.slotAdded > 0) parts.push(`新增 ${counts.slotAdded} 个岗位区间`);
  if (counts.slotRemoved > 0) parts.push(`移除 ${counts.slotRemoved} 个岗位区间`);
  if (counts.ocRemoved > 0) parts.push(`移除 ${counts.ocRemoved} 个 OC`);
  if (counts.listAdded > 0 || counts.listRemoved > 0) {
    parts.push(`名单 +${counts.listAdded} / -${counts.listRemoved}`);
  }
  return parts.join(' · ') || '未改动';
}

function spawnLabel(spawn) {
  if (!spawn) return '—';
  const name = spawn.name === null || spawn.name === undefined ? '?' : spawn.name;
  const level = spawn.level === null || spawn.level === undefined ? '?' : spawn.level;
  return `${name}/${level}`;
}

function snapshotSlotChipsHtml(slots, cls) {
  if (!Array.isArray(slots) || slots.length === 0) return '<span class="vd-rng">无岗位</span>';
  return `<div class="vd-chips">${slots
    .map((label) => `<span class="vd-chip ${cls}">${esc(label)}</span>`)
    .join('')}</div>`;
}

function changeArrowHtml(fromText, toText) {
  return `<s>${esc(fromText)}</s> → <b>${esc(toText)}</b>`;
}

function snapshotChangeLineHtml(key, valueHtml) {
  return `<div class="vd-change-line"><span class="vd-change-key">${esc(key)}</span><div class="vd-change-val">${valueHtml}</div></div>`;
}

function snapshotChangeBodyHtml(item) {
  const lines = [];
  if (item.difficultyChange) {
    lines.push(
      snapshotChangeLineHtml(
        'difficulty',
        changeArrowHtml(
          formatNumberText(item.difficultyChange.from),
          formatNumberText(item.difficultyChange.to),
        ),
      ),
    );
  }
  if (item.spawnChange) {
    lines.push(
      snapshotChangeLineHtml(
        'spawn',
        changeArrowHtml(spawnLabel(item.spawnChange.from), spawnLabel(item.spawnChange.to)),
      ),
    );
  }
  if (item.prereqChange) {
    lines.push(
      snapshotChangeLineHtml(
        '前置',
        changeArrowHtml(item.prereqChange.from || '无', item.prereqChange.to || '无'),
      ),
    );
  }
  if (item.renamed.length > 0) {
    lines.push(
      snapshotChangeLineHtml(
        '岗位改名',
        `<div class="vd-chips">${item.renamed
          .map(
            (rename) =>
              `<span class="vd-chip rename">${esc(rename.from)} <span class="arrow">→</span> ${esc(
                rename.to,
              )}</span>`,
          )
          .join('')}</div>`,
      ),
    );
  }
  if (item.slotsAdded.length > 0) {
    lines.push(snapshotChangeLineHtml('新增岗位', snapshotSlotChipsHtml(item.slotsAdded, 'add')));
  }
  if (item.slotsRemoved.length > 0) {
    lines.push(snapshotChangeLineHtml('移除岗位', snapshotSlotChipsHtml(item.slotsRemoved, 'del')));
  }
  if (item.reorder) {
    lines.push(snapshotChangeLineHtml('岗位顺序', '官方岗位顺序有调整'));
  }
  return lines.join('') || '<div class="vd-rng">无字段变化</div>';
}

function snapshotOcCardHtml(oc, kind, badgeText, bodyHtml, metaText) {
  return (
    `<div class="vd-card ${kind}" data-snapshot-card="${kind}">` +
    '<div class="vd-card-head">' +
    difficultyBadge(oc.difficulty, true) +
    `<span class="vd-ocname">${esc(oc.name)}</span>` +
    `<span class="vd-badge ${kind}">${esc(badgeText)}</span>` +
    (metaText ? `<span class="vd-card-meta">${esc(metaText)}</span>` : '') +
    '</div>' +
    `<div class="vd-card-body">${bodyHtml}</div>` +
    '</div>'
  );
}

function snapshotOcMetaText(oc) {
  return `spawn ${spawnLabel(oc.spawn)} · difficulty ${formatNumberText(oc.difficulty)}`;
}

function renderSnapshotDiffHtml(diff) {
  if (!diff || !diff.hasChanges) return '<div class="vd-empty">快照内容无变化</div>';
  let html = '<div class="vd-cards">';
  for (const oc of diff.added) {
    html += snapshotOcCardHtml(
      oc,
      'add',
      '新增 OC',
      snapshotSlotChipsHtml(oc.slots, 'add'),
      snapshotOcMetaText(oc),
    );
  }
  for (const item of diff.changed) {
    html += snapshotOcCardHtml(
      item,
      'mod',
      '变更',
      snapshotChangeBodyHtml(item),
      snapshotOcMetaText(item),
    );
  }
  for (const oc of diff.removed) {
    html += snapshotOcCardHtml(
      oc,
      'del',
      '删除 OC',
      snapshotSlotChipsHtml(oc.slots, 'del'),
      snapshotOcMetaText(oc),
    );
  }
  if (diff.order && diff.order.changed) {
    const moves = diff.order.moves
      .map(
        (move) =>
          `<span class="vd-chip rename">${esc(move.name)} <span class="arrow">${esc(
            move.from,
          )} → ${esc(move.to)}</span></span>`,
      )
      .join('');
    html +=
      '<div class="vd-card mod" data-snapshot-order-card>' +
      '<div class="vd-card-head">' +
      '<span class="vd-ocname">顶层 OC 顺序</span>' +
      '<span class="vd-badge mod">顺序变化</span>' +
      `<span class="vd-card-meta">${diff.order.moves.length} 个 OC 位置变化</span>` +
      '</div>' +
      `<div class="vd-card-body"><div class="vd-chips">${moves}</div></div>` +
      '</div>';
  }
  html += '</div>';
  html += `<div class="vd-same" data-snapshot-unchanged>其余 ${diff.unchangedCount} 个 OC 的名称、spawn、difficulty、前置与岗位均无变化</div>`;
  return html;
}

function snapshotOverviewPillsHtml(diff) {
  const out = [];
  if (diff.counts.added > 0) out.push(`<span class="vd-pill add">新增 OC ${diff.counts.added}</span>`);
  if (diff.counts.changed > 0) {
    out.push(`<span class="vd-pill mod">变更 OC ${diff.counts.changed}</span>`);
  }
  if (diff.counts.removed > 0) {
    out.push(`<span class="vd-pill del">删除 OC ${diff.counts.removed}</span>`);
  }
  if (diff.counts.reorder > 0) {
    out.push(`<span class="vd-pill mod">岗位顺序变化 ${diff.counts.reorder} 个 OC</span>`);
  }
  if (diff.order.changed) out.push('<span class="vd-pill mod">顶层 OC 顺序变化</span>');
  out.push(`<span class="vd-pill">未变化 OC ${diff.unchangedCount}</span>`);
  return out.join('');
}

function renderExportModalHtml() {
  const validation = currentValidation();
  const blocked = validation.errors.length > 0;
  const summary = computeChangeSummary(state.editor);
  const dirtyCount = summary.dirtyCount;
  const visual = computeExportVisualDiff(state.editor.baselinePolicy, state.editor.policy);
  const raw = diffPolicyJson(state.editor.baselinePolicy, state.editor.policy);
  const snapshotChanged = state.editor.snapshotRefreshed;
  const snapshotDiff = snapshotChanged
    ? computeSnapshotDiff(state.editor.baselineSnapshot, state.editor.snapshot)
    : null;

  const blockedBanner = blocked
    ? '<div class="banner bad modal-blocking" data-modal-blocking><b>无法导出：存在 ' +
      validation.errors.length +
      ' 项阻断原因，请先修正后再导出：</b><ul class="blocked-list">' +
      validation.errors.map((item) => `<li>${esc(item.message)}</li>`).join('') +
      '</ul></div>'
    : '';
  const warningBanner =
    validation.warnings.length > 0
      ? '<div class="banner warn"><b>语义警告 ' +
        validation.warnings.length +
        ' 项（不阻断导出）：</b>' +
        esc(warningsPreviewText(validation.warnings)) +
        '</div>'
      : '';
  const snapshotSection = snapshotChanged
    ? '<div class="vd-sec" data-export-snapshot>' +
      '<div class="vd-sec-head"><h4>官方快照（torn-organizedcrimes.json）</h4>' +
      `<span>${esc(snapshotDiffSummary(snapshotDiff))}</span></div>` +
      `<div class="vd-overview" data-snapshot-overview>${snapshotOverviewPillsHtml(snapshotDiff)}</div>` +
      renderSnapshotDiffHtml(snapshotDiff) +
      '<div class="confirm-note"><span>待提交文件将包含完整的新官方快照（snapshot 字段，官方原始响应不裁剪）；快照差异如上所示。</span></div>' +
      '</div>'
    : '';
  const rawDetails =
    raw.adds > 0 || raw.dels > 0
      ? '<details class="raw-diff"><summary>查看原始 JSON 差异（policy.json，+' +
        raw.adds +
        ' / -' +
        raw.dels +
        ' 行）</summary><div class="diff-view">' +
        renderRawDiffHtml(raw) +
        '</div></details>'
      : '';
  const confirmLabel = blocked
    ? '无法导出'
    : dirtyCount === 0
      ? '没有可导出的改动'
      : '确认导出并下载';
  const confirmDisabled = blocked || dirtyCount === 0;
  const body =
    `<div class="vd-overview" data-modal-overview>${renderOverviewPills(visual, snapshotChanged)}</div>` +
    blockedBanner +
    warningBanner +
    '<div class="vd-sec"><div class="vd-sec-head"><h4>策略改动（policy.json）</h4><span>' +
    esc(exportCountsText(visual.counts)) +
    '</span></div>' +
    renderVisualPolicyDiffHtml(visual) +
    '</div>' +
    snapshotSection +
    rawDetails +
    '<div class="confirm-note"><span>确认后将下载带 UTC 时间戳的待提交文件 <b>nov-oc-policy-change-&lt;UTC 时间&gt;.json</b>：包含完整的新 <b>policy.json</b>' +
    (snapshotChanged ? ' 与完整官方快照' : '') +
    '，不含任何密钥或运行态字段；请交给维护者或 agent 应用后再运行生成器，并与 <b>data.json</b> 一并提交 PR。</span></div>';
  const foot =
    '<button class="btn ghost" type="button" data-action="close-modal">取消</button>' +
    `<button class="btn primary" type="button" data-action="confirm-export" data-modal-confirm${
      confirmDisabled ? ' disabled' : ''
    }>${confirmLabel}</button>`;
  return (
    '<div class="modal-overlay" data-overlay="1">' +
    '<div class="modal wide" role="dialog" aria-modal="true" aria-label="确认导出待提交文件">' +
    '<div class="modal-head"><h2>确认导出 · 待提交文件</h2>' +
    '<button class="modal-close" type="button" data-action="close-modal" aria-label="关闭">×</button></div>' +
    `<div class="modal-body">${body}</div>` +
    `<div class="modal-foot">${foot}</div>` +
    '</div></div>'
  );
}

function refreshModalState(stage, patch = {}) {
  return { type: 'refresh', stage, error: null, result: null, reqId: null, ...patch };
}

function renderRefreshModalHtml() {
  const modal = state.modal;
  const head =
    '<div class="modal-head"><h2>从 Torn 刷新官方快照</h2>' +
    '<button class="modal-close" type="button" data-action="close-modal" aria-label="关闭">×</button></div>';
  let body = '';
  let foot = '';
  let wide = '';

  if (modal.stage === 'input') {
    const errorBanner = modal.error
      ? `<div class="banner bad" data-refresh-error>${esc(modal.error)}</div>`
      : '';
    body =
      '<p class="muted">填入你自己的 Torn API key。网页会直接向 Torn 官方请求最新的官方快照；先展示差异，由你确认后才替换当前快照。</p>' +
      '<div class="field-box">' +
      '<label for="torn-key">Torn API key</label>' +
      '<input id="torn-key" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 Torn API key" data-torn-key>' +
      `<p class="tiny">请求 <code>GET ${esc(TORN_API_URL)}</code>（<code>comment=${esc(
        TORN_API_COMMENT,
      )}</code>），公共访问 key 即可、无需 Faction 权限；20 秒超时，同一时间只允许一个请求。Key 只存在于弹窗内存与本次输入框，关闭、成功或应用后清空，不写入浏览器存储、不写入待提交文件、不进入日志。</p>` +
      '</div>' +
      errorBanner;
    foot =
      '<button class="btn ghost" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn primary" type="button" data-action="refresh-run">拉取最新官方快照</button>';
  } else if (modal.stage === 'loading') {
    body = '<div class="loading" data-refresh-loading><span class="spinner"></span>正在向 Torn 请求最新官方快照…</div>';
    foot = '<button class="btn ghost" type="button" data-action="close-modal">取消</button>';
  } else if (modal.stage === 'error') {
    body =
      `<div class="banner bad" data-refresh-error>${esc(modal.error || '请求失败')}</div>` +
      '<p class="muted">常见原因：key 填写错误或已删除、权限不足（需要公共访问权限）、请求过于频繁、当前网络无法访问 api.torn.com，或返回内容不符合官方快照结构。</p>';
    foot =
      '<button class="btn ghost" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn primary" type="button" data-action="refresh-back">返回重填</button>';
  } else if (modal.stage === 'same') {
    body =
      `<div class="banner ok" data-refresh-same>与当前官方快照一致：${modal.ocCount} 个 OC、${modal.slotCount} 个岗位，无差异。</div>` +
      '<p class="muted">不会产生可应用状态，当前快照保持不变。</p>';
    foot = '<button class="btn primary" type="button" data-action="close-modal">关闭</button>';
  } else if (modal.stage === 'diff' && modal.result) {
    wide = ' wide';
    const { diff, impact } = modal.result;
    const impactHtml = impact.hasIssues
      ? '<div class="banner warn" data-refresh-impact-warn><div>' +
        `<b>当前策略在候选新快照下有 ${impact.issues.length} 处失效引用（应用后导出会被阻断，可在应用后编辑修正）：</b>` +
        `<ul class="blocked-list">${impact.issues
          .map((item) => `<li>${esc(item.message)}</li>`)
          .join('')}</ul></div></div>`
      : '<div class="banner ok" data-refresh-impact-ok>当前策略中的 OC 与岗位引用在候选新快照下全部有效。</div>';
    body =
      `<div class="vd-overview" data-refresh-overview>${snapshotOverviewPillsHtml(diff)}</div>` +
      '<div class="vd-sec" data-refresh-diff>' +
      '<div class="vd-sec-head"><h4>官方快照差异（候选 vs 当前快照）</h4>' +
      `<span>${esc(snapshotDiffSummary(diff))}</span></div>` +
      renderSnapshotDiffHtml(diff) +
      '</div>' +
      '<div class="vd-sec" data-refresh-impact>' +
      '<div class="vd-sec-head"><h4>策略引用检查（按候选新快照）</h4>' +
      `<span>${impact.hasIssues ? `${impact.issues.length} 处失效` : '全部有效'}</span></div>` +
      impactHtml +
      '</div>' +
      '<div class="confirm-note"><span>点击「应用新快照」后会以候选快照替换当前编辑态快照并标记为快照已刷新，之后可继续编辑或「还原快照」；「取消」不会修改任何内容。待提交文件的 <b>snapshot</b> 字段将保存完整官方原始响应，不含 API key。</span></div>';
    foot =
      '<button class="btn ghost" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn primary" type="button" data-action="refresh-apply">应用新快照</button>';
  }

  return (
    '<div class="modal-overlay" data-overlay="1">' +
    `<div class="modal${wide}" role="dialog" aria-modal="true" aria-label="从 Torn 刷新官方快照">` +
    head +
    `<div class="modal-body">${body}</div>` +
    `<div class="modal-foot">${foot}</div>` +
    '</div></div>'
  );
}

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  if (!state.modal) {
    root.innerHTML = '';
    return;
  }
  if (state.modal.type === 'export') {
    root.innerHTML = renderExportModalHtml();
    return;
  }
  if (state.modal.type === 'refresh') {
    root.innerHTML = renderRefreshModalHtml();
    return;
  }
  root.innerHTML = '';
}

function openExportModal() {
  if (state.phase !== 'ready' || !state.editor) return;
  state.modal = { type: 'export' };
  renderModal();
}

function openRefreshModal() {
  if (state.phase !== 'ready' || !state.editor) return;
  state.modal = refreshModalState('input');
  renderModal();
  const input = document.getElementById('torn-key');
  if (input) input.focus();
}

function closeModal() {
  if (!state.modal) return;
  if (state.modal.type === 'refresh' && activeRefresh) {
    activeRefresh.controller.abort();
    activeRefresh = null;
  }
  state.modal = null;
  renderModal();
}

function finishRefreshResult(snapshot, reqId) {
  if (!state.modal || state.modal.type !== 'refresh' || state.modal.reqId !== reqId) return;
  const diff = computeSnapshotDiff(state.editor.snapshot, snapshot);
  if (!diff.hasChanges) {
    state.modal = refreshModalState('same', {
      ocCount: state.catalog.officialOcs.length,
      slotCount: officialSlotCount(),
    });
    renderModal();
    return;
  }
  const impact = checkCandidateSnapshotReferences(state.editor.policy, snapshot);
  state.modal = refreshModalState('diff', { result: { snapshot, diff, impact } });
  renderModal();
}

async function handleRefreshRun() {
  if (!state.modal || state.modal.type !== 'refresh') return;
  // 同一时间只允许一个请求
  if (state.modal.stage === 'loading' || activeRefresh) return;
  const input = document.getElementById('torn-key');
  const key = input ? input.value.trim() : '';
  if (!key) {
    state.modal = refreshModalState('input', { error: '请先填入 Torn API key。' });
    renderModal();
    const nextInput = document.getElementById('torn-key');
    if (nextInput) nextInput.focus();
    return;
  }
  // key 不经 state 保存：从输入框读取后立即清空 DOM 输入，只保留在本次请求闭包内。
  if (input) input.value = '';
  refreshRequestSeq += 1;
  const reqId = refreshRequestSeq;
  const controller = new AbortController();
  activeRefresh = { reqId, controller };
  state.modal = refreshModalState('loading', { reqId });
  renderModal();

  const outcome = await requestTornSnapshot(key, { signal: controller.signal });
  if (activeRefresh && activeRefresh.reqId === reqId) activeRefresh = null;
  if (!state.modal || state.modal.type !== 'refresh' || state.modal.reqId !== reqId) return;
  if (!outcome.ok) {
    state.modal = refreshModalState('error', { error: outcome.error || '请求失败，请稍后重试。' });
    renderModal();
    return;
  }
  finishRefreshResult(outcome.snapshot, reqId);
}

function handleRefreshBack() {
  if (!state.modal || state.modal.type !== 'refresh') return;
  state.modal = refreshModalState('input');
  renderModal();
  const input = document.getElementById('torn-key');
  if (input) input.focus();
}

function handleRefreshApply() {
  if (!state.modal || state.modal.type !== 'refresh' || state.modal.stage !== 'diff' || !state.modal.result) {
    return;
  }
  const { snapshot, diff, impact } = state.modal.result;
  let nextEditor;
  try {
    nextEditor = applySnapshot(state.editor, snapshot);
  } catch (error) {
    state.modal = refreshModalState('error', { error: `应用快照失败：${errorMessage(error)}` });
    renderModal();
    return;
  }
  state.editor = nextEditor;
  state.modal = null;
  renderModal();
  renderAll({ preserveScroll: true });
  const summary = snapshotDiffSummary(diff);
  if (impact && impact.hasIssues) {
    showToast(
      `已应用新快照（${summary}）；当前策略有 ${impact.issues.length} 处失效引用，请先处理再导出`,
    );
  } else {
    showToast(`已应用新快照（${summary}）`);
  }
}

function triggerDownload(fileName, text) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function handleConfirmExport() {
  if (state.phase !== 'ready' || !state.editor) return;
  const validation = currentValidation();
  const summary = computeChangeSummary(state.editor);
  if (validation.errors.length > 0 || summary.dirtyCount === 0) {
    renderModal();
    return;
  }
  const bundle = buildPendingFile(state.editor, { exportedAt: new Date() });
  const text = serializePendingFile(bundle);
  const fileName = pendingFileName(bundle.exportedAt);
  triggerDownload(fileName, text);
  state.editor = markExported(state.editor);
  state.modal = null;
  renderModal();
  refreshLiveStatus();
  showToast(`已导出 ${fileName}（状态：已导出 · 等待提交）`);
}

function handleModalClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.matches('[data-overlay="1"]')) {
    closeModal();
    return;
  }
  const actionTarget = target.closest('[data-action]');
  if (!actionTarget) return;
  const action = actionTarget.dataset.action;
  if (action === 'close-modal') {
    closeModal();
  } else if (action === 'confirm-export') {
    if (!actionTarget.disabled) handleConfirmExport();
  } else if (action === 'refresh-run') {
    handleRefreshRun();
  } else if (action === 'refresh-back') {
    handleRefreshBack();
  } else if (action === 'refresh-apply') {
    handleRefreshApply();
  }
}

/* ---------- 页签与页面骨架 ---------- */

function renderTabBody() {
  const body = document.getElementById('tab-body');
  if (!body || state.phase !== 'ready') return;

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
    body.innerHTML = renderListPanel(tableOfTab(state.tab));
  }

  document.querySelectorAll('.tabs [data-action="switch-tab"]').forEach((button) => {
    const on = button.dataset.tab === state.tab;
    button.classList.toggle('on', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function renderSummaryActions() {
  const summary = computeChangeSummary(state.editor);
  const exportStatus = getExportStatus(state.editor);
  const breakdown = [];
  if (summary.breakdown[TABLE_NAMES.CPRRange] > 0) {
    const cprCount = summary.breakdown[TABLE_NAMES.CPRRange];
    breakdown.push(`${TABLE_LABELS[TABLE_NAMES.CPRRange]} ${cprCount}`);
  }
  if (summary.breakdown[TABLE_NAMES.OC_NOT_DO] > 0) {
    const notDoCount = summary.breakdown[TABLE_NAMES.OC_NOT_DO];
    breakdown.push(`${TABLE_LABELS[TABLE_NAMES.OC_NOT_DO]} ${notDoCount}`);
  }
  if (summary.breakdown[TABLE_NAMES.RESTRICTION_OC_LIST] > 0) {
    const restrictionCount = summary.breakdown[TABLE_NAMES.RESTRICTION_OC_LIST];
    breakdown.push(`${TABLE_LABELS[TABLE_NAMES.RESTRICTION_OC_LIST]} ${restrictionCount}`);
  }
  if (summary.breakdown.snapshot > 0) breakdown.push('官方快照 1');
  const breakdownTitle = breakdown.length > 0 ? `改动构成：${breakdown.join('、')}` : '当前与 main 基线一致';

  let pill;
  if (exportStatus.status === 'clean') {
    pill = `<span class="dirty-pill clean" data-live="dirty" title="${esc(breakdownTitle)}">无改动</span>`;
  } else if (exportStatus.status === 'exported') {
    pill = `<span class="dirty-pill exported" data-live="dirty" title="${esc(breakdownTitle)}">已导出 · 等待提交</span>`;
  } else {
    pill = `<span class="dirty-pill dirty" data-live="dirty" title="${esc(
      breakdownTitle,
    )}">未导出改动 ${exportStatus.unexportedCount} 处</span>`;
  }

  const resetSnapshotButton = state.editor.snapshotRefreshed
    ? '<button class="btn ghost" type="button" data-action="reset-snapshot">还原快照</button>'
    : '';

  return (
    `<span class="top-meta">${state.catalog.officialOcs.length} 个 OC · ${officialSlotCount()} 个官方岗位</span>` +
    pill +
    '<button class="btn ghost" type="button" data-action="open-refresh">刷新官方快照</button>' +
    resetSnapshotButton +
    '<button class="btn ghost" type="button" data-action="reset-all">放弃全部改动</button>' +
    '<button class="btn primary" type="button" data-action="open-export">导出待提交文件</button>'
  );
}

function warningsPreviewText(warnings) {
  return (
    warnings
      .slice(0, 3)
      .map((item) => item.message)
      .join('；') + (warnings.length > 3 ? ` …等共 ${warnings.length} 项` : '')
  );
}

function renderStatusBanners() {
  const banners = [];
  if (state.baseline.weightsError) {
    banners.push(
      '<div class="banner warn" data-banner="weights"><span>权重加载失败（' +
        esc(state.baseline.weightsError) +
        '），岗位权重显示为 —；其余编辑与校验不受影响。</span>' +
        '<button class="btn ghost icon" type="button" data-action="retry-weights">重试</button></div>',
    );
  }
  const validation = currentValidation();
  if (validation.warnings.length > 0) {
    const warnings = validation.warnings;
    banners.push(
      `<div class="banner warn" data-banner="validation-warnings"><span><b>语义警告 ${warnings.length} 项（不阻断导出）：</b>${esc(
        warningsPreviewText(warnings),
      )}</span></div>`,
    );
  }
  if (validation.errors.length > 0) {
    const errors = validation.errors;
    const shown = errors.slice(0, 20);
    banners.push(
      `<div class="banner bad blocked-bar" data-banner="blocking"><div class="blocked-head"><b>存在 ${errors.length} 项阻断原因：</b><span>以下结构性错误与失效引用会阻止导出，请就地修正。</span></div><ul class="blocked-list">` +
        shown.map((item) => `<li>${esc(item.message)}</li>`).join('') +
        (errors.length > shown.length ? `<li>…还有 ${errors.length - shown.length} 项</li>` : '') +
        '</ul></div>',
    );
  }
  return banners.length > 0 ? `<div class="banners">${banners.join('')}</div>` : '';
}

function renderTabsHtml() {
  const officialCount = state.catalog.officialOcs.length;
  const cpr = state.editor.policy[TABLE_NAMES.CPRRange];
  const cprCount = (isPlainObject(cpr) ? Object.keys(cpr) : []).filter((name) => {
    const entry = state.catalog.byName.get(name);
    return entry && entry.inSnapshot;
  }).length;
  const tabs = [
    ['cpr', TABLE_LABELS[TABLE_NAMES.CPRRange], `${cprCount}/${officialCount} OC`],
    ['notdo', TABLE_LABELS[TABLE_NAMES.OC_NOT_DO], `${listOfTable(TABLE_NAMES.OC_NOT_DO).length} 项`],
    [
      'restrict',
      TABLE_LABELS[TABLE_NAMES.RESTRICTION_OC_LIST],
      `${listOfTable(TABLE_NAMES.RESTRICTION_OC_LIST).length} 项`,
    ],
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
    '<p>可视化编辑 · 基线读取自 main 分支（人工策略 policy.json、官方快照 torn-organizedcrimes.json、权重 data.json）</p></div></div>' +
    `<div class="top-actions" id="live-summary">${renderSummaryActions()}</div>` +
    '</header>' +
    `<div id="live-status">${renderStatusBanners()}</div>` +
    renderTabsHtml() +
    '<div id="tab-body"></div>'
  );
}

function paintReady(app) {
  app.innerHTML = renderReadyShell();
  renderTabBody();
}

function refreshLiveStatus() {
  const summary = document.getElementById('live-summary');
  if (summary) summary.innerHTML = renderSummaryActions();
  const status = document.getElementById('live-status');
  if (status) status.innerHTML = renderStatusBanners();
}

function renderAll(options = {}) {
  const preserveScroll = options.preserveScroll !== false;
  const region = document.getElementById('list-region');
  const scrollTop = preserveScroll && region ? region.scrollTop : 0;
  rebuildCatalog();
  ensureSelectionValid();
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = renderReadyShell();
  renderTabBody();
  if (preserveScroll) {
    const next = document.getElementById('list-region');
    if (next) next.scrollTop = scrollTop;
  }
}

async function retryWeights() {
  const { weights, weightsError } = await loadWeights();
  if (!state.baseline) return;
  state.baseline.weights = weights;
  state.baseline.weightsError = weightsError;
  if (state.phase === 'ready' && state.editor) renderAll({ preserveScroll: true });
}

function formatIssueValue(value) {
  if (value === undefined) return '（缺失）';
  let text;
  try {
    const json = JSON.stringify(value);
    text = json === undefined ? String(value) : json;
  } catch {
    text = String(value);
  }
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

function renderErrorIssueList(error) {
  const issues = error && Array.isArray(error.issues) ? error.issues : [];
  if (issues.length > 0) {
    return (
      '<ul class="error-list error-issues" data-error-issues>' +
      issues
        .map((item) => {
          const hasValue = Object.prototype.hasOwnProperty.call(item, 'value');
          return (
            `<li data-error-path="${esc(item.path || '')}">` +
            `<code class="err-path">${esc(item.path || '（未知位置）')}</code>` +
            `<span class="err-msg">${esc(item.message || '')}</span>` +
            (hasValue
              ? `<span class="err-value">当前值：<code>${esc(formatIssueValue(item.value))}</code></span>`
              : '') +
            '</li>'
          );
        })
        .join('') +
      '</ul>'
    );
  }
  const lines =
    error && Array.isArray(error.errors) && error.errors.length > 0
      ? error.errors
      : [error && error.error ? error.error : '未知错误'];
  return `<ul class="error-list">${lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>`;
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
    const isPolicyStructure = !!state.error && state.error.errorKind === 'policy-structure';
    app.innerHTML =
      '<div class="state-wrap"><div class="panel state-panel error-state" data-error-state>' +
      `<h2>${isPolicyStructure ? '人工策略结构错误' : '基线加载失败'}</h2>` +
      `<p>${
        isPolicyStructure
          ? 'main 上的人工策略存在结构性错误，无法安全进入编辑；错误明细（位置与当前值）如下，修正并合并后请重试。'
          : '无法从 main 读取有效的基线数据；基线未知时不会显示任何策略内容。'
      }</p>` +
      renderErrorIssueList(state.error) +
      '<p class="muted" style="margin-top:10px">请检查网络连接后重试；若 main 上的 JSON 有结构错误，请先修复并合并。</p>' +
      '<button class="btn primary" type="button" data-action="retry" data-error-retry>重试</button>' +
      '</div></div>';
    return;
  }

  paintReady(app);
}

/* ---------- Toast ---------- */

let toastTimer = null;

function showToast(message) {
  let element = document.getElementById('toast');
  if (!element) {
    element = document.createElement('div');
    element.id = 'toast';
    element.className = 'toast';
    element.setAttribute('role', 'status');
    element.setAttribute('aria-live', 'polite');
    document.body.appendChild(element);
  }
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.classList.remove('show');
  }, 2600);
}

/* ---------- 交互 ---------- */

function updateListRegion(options = {}) {
  const region = document.getElementById('list-region');
  if (!region) return;
  const preserveScroll = options.preserveScroll !== false;
  const scrollTop = preserveScroll ? region.scrollTop : 0;
  const table = tableOfTab(state.tab);
  region.innerHTML =
    table === null
      ? renderCprListContent()
      : renderListGroups(table, getUnknownListEntries(table));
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

function ensureGroupExpandedFor(ocName) {
  const unit = state.catalog.unitOf.get(ocName);
  if (!unit) return;
  for (const group of state.catalog.groups) {
    if (group.units.includes(unit)) delete state.collapsedGroups[group.name];
  }
}

function updateStatusButtons() {
  document.querySelectorAll('[data-action="status-filter"]').forEach((button) => {
    button.classList.toggle('on', button.dataset.filter === state.filter.status);
  });
}

function handleAddOcCpr(ocName) {
  const next = addOcCpr(state.editor, ocName);
  if (next === state.editor) return;
  state.editor = next;
  rebuildCatalog();
  state.selectedOC = ocName;
  ensureGroupExpandedFor(ocName);
  renderAll({ preserveScroll: true });
  showToast(`已为「${ocName}」添加 CPR 区间（按官方岗位预填 绿 65–100 / 黄 0–0）`);
}

function handleRemoveOcCpr(ocName) {
  const next = removeOcCpr(state.editor, ocName);
  if (next === state.editor) return;
  state.editor = next;
  rebuildCatalog();
  renderAll({ preserveScroll: true });
  showToast(`已移除「${ocName}」的整个 CPR 区间`);
}

function handleRemoveSlot(ocName, label) {
  const next = removeSlotRange(state.editor, ocName, label);
  if (next === state.editor) return;
  state.editor = next;
  rebuildCatalog();
  renderAll({ preserveScroll: true });
  showToast(`已移除岗位区间「${label}」`);
}

function handleAddSlot(ocName) {
  const select = document.querySelector('select[data-add-slot]');
  if (!select || !select.value) return;
  const label = select.value;
  const next = addSlotRange(state.editor, ocName, label);
  if (next === state.editor) return;
  state.editor = next;
  rebuildCatalog();
  renderAll({ preserveScroll: true });
  showToast(`已添加岗位区间「${label}」`);
}

function handleToggleList(table, ocName) {
  if (!LIST_TABLES.includes(table)) return;
  const next = toggleListMembership(state.editor, table, ocName);
  if (next === state.editor) return;
  state.editor = next;
  rebuildCatalog();
  ensureSelectionValid();
  renderAll({ preserveScroll: true });
}

function handleResetAll() {
  const dirty = getExportStatus(state.editor).status !== 'clean';
  state.editor = resetAll(state.editor);
  rebuildCatalog();
  ensureSelectionValid();
  renderAll({ preserveScroll: true });
  showToast(dirty ? '已放弃全部改动，恢复 main 基线' : '当前已是 main 基线，没有可放弃的改动');
}

function handleResetSnapshot() {
  state.editor = resetSnapshot(state.editor);
  rebuildCatalog();
  ensureSelectionValid();
  renderAll({ preserveScroll: true });
  showToast('已还原为仓库里的官方快照');
}

async function load() {
  state.phase = 'loading';
  state.error = null;
  state.modal = null;
  renderModal();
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
  let editor;
  try {
    editor = createEditorState(result.policy, result.snapshot);
    catalog = buildCatalog(editor.snapshot, editor.policy);
  } catch (error) {
    state.phase = 'error';
    state.error = { errors: [`目录构建失败：${errorMessage(error)}`] };
    renderRoot();
    return;
  }

  state.baseline = result;
  state.editor = editor;
  state.catalog = catalog;
  state.tab = 'cpr';
  state.filter = { spawnName: '', difficulty: '', query: '', status: 'all' };
  state.collapsedGroups = Object.create(null);
  const cpr = state.editor.policy[TABLE_NAMES.CPRRange];
  const cprNames = isPlainObject(cpr) ? Object.keys(cpr) : [];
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
  } else if (action === 'add-oc-cpr') {
    handleAddOcCpr(target.dataset.oc);
  } else if (action === 'remove-oc-cpr') {
    handleRemoveOcCpr(target.dataset.oc);
  } else if (action === 'remove-slot') {
    handleRemoveSlot(target.dataset.oc, target.dataset.slot);
  } else if (action === 'add-slot') {
    handleAddSlot(target.dataset.oc);
  } else if (action === 'toggle-list') {
    handleToggleList(target.dataset.table, target.dataset.oc);
  } else if (action === 'reset-all') {
    handleResetAll();
  } else if (action === 'reset-snapshot') {
    handleResetSnapshot();
  } else if (action === 'open-refresh') {
    openRefreshModal();
  } else if (action === 'open-export') {
    openExportModal();
  }
}

function handleInput(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (target.matches('input[data-search]')) {
    state.filter.query = target.value;
    updateListRegion({ preserveScroll: false });
    return;
  }

  const fieldInput = target.closest('input[data-field]');
  if (!fieldInput) return;
  const ocName = fieldInput.dataset.oc;
  const label = fieldInput.dataset.slot;
  const field = fieldInput.dataset.field;
  state.editor = setRangeValue(state.editor, ocName, label, field, fieldInput.value);

  const row = fieldInput.closest('.slot-row');
  if (row) {
    const slotRanges = cprSlotRanges(ocName);
    const item = slotRanges ? slotRanges[label] : null;
    applyBarToRow(row, item);
    const validation = currentValidation();
    const errors = issuesForCprSlot(validation.errors, ocName, label);
    const warnings = issuesForCprSlot(validation.warnings, ocName, label);
    const issues = row.querySelector('.slot-issues');
    if (issues) issues.innerHTML = slotIssuesHtml(errors, warnings);
    row.classList.toggle('has-error', errors.length > 0);
  }
  refreshLiveStatus();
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
const modalRoot = document.getElementById('modal-root');
if (modalRoot) {
  modalRoot.addEventListener('click', handleModalClick);
  modalRoot.addEventListener('keydown', (event) => {
    if (
      event.key === 'Enter' &&
      event.target instanceof Element &&
      event.target.matches('[data-torn-key]')
    ) {
      event.preventDefault();
      handleRefreshRun();
    }
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.modal) closeModal();
});
load();
