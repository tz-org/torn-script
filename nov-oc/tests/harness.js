'use strict';

// jsdom 回归测试 harness。
// 唯一 seam：整脚本在 jsdom 中执行后留下的 DOM；不修改生产脚本，不注入测试钩子。
// 例外：生命周期类断言可在 beforeEval 中「只读包装」全局构造器（如 MutationObserver）
// 仅用于观测，不得改变其行为。
// 场景通过 GM 缓存初值与静态数据制品的 GET 响应编排构造。

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');

// 当前脚本固定文件名（仓库内唯一一份生产脚本）。
const DEFAULT_SCRIPT = path.join(ROOT, 'nov-oc.user.js');
if (!fs.existsSync(DEFAULT_SCRIPT)) {
  throw new Error(`harness: 未找到脚本 ${DEFAULT_SCRIPT}`);
}

const DEFAULT_FIXTURE = path.join(__dirname, 'fixtures', 'oc-page.html');
const PAGE_URL = 'https://www.torn.com/factions.php?step=your&tab=1';

// 当前脚本的 GM 存储键：表数据为 novoc_<表 key>，更新时间为 novoc_LAST_UPDATE。
const STORAGE_KEYS = {
  INFLUENCE: 'novoc_INFLUENCE',
  CPRRange: 'novoc_CPRRange',
  OC_NOT_DO: 'novoc_OC_NOT_DO',
  RESTRICTION_OC_LIST: 'novoc_RESTRICTION_OC_LIST',
  MANAGER_CARE: 'novoc_MANAGER_CARE',
  LAST_UPDATE: 'novoc_LAST_UPDATE',
};

// 静态数据制品的合法整包形状（五张表）：数组 = 名单表，对象 = 映射表。
// overrides 覆盖指定表，用于构造「部分表有数据」的载荷。
function payload(overrides = {}) {
  return {
    OC_NOT_DO: [],
    INFLUENCE: {},
    CPRRange: {},
    RESTRICTION_OC_LIST: [],
    MANAGER_CARE: [],
    ...overrides,
  };
}

// 新鲜缓存：默认不触发网络拉取，保证基线确定。
// 传 cache: null 得到空缓存（shouldRefreshData 为真，触发 GET 静态数据制品）。
function freshCache() {
  return {
    [STORAGE_KEYS.INFLUENCE]: {},
    [STORAGE_KEYS.CPRRange]: {},
    [STORAGE_KEYS.OC_NOT_DO]: [],
    [STORAGE_KEYS.RESTRICTION_OC_LIST]: [],
    [STORAGE_KEYS.MANAGER_CARE]: [],
    [STORAGE_KEYS.LAST_UPDATE]: Date.now(),
  };
}

function stripUserscriptHeader(source) {
  return source.replace(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==\s*/, '');
}

// 把 data 选项解析为一次 GET 的响应：
// - { status }：HTTP 失败，走 onerror；
// - { text }：原样返回 responseText（用于非 JSON / 坏响应）；
// - 其余值：当作整包载荷 JSON 序列化（缺省为五表全空的合法载荷）。
function resolveResponse(data, request, callIndex) {
  const spec = typeof data === 'function' ? data(request, callIndex) : data;
  if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
    if (Object.prototype.hasOwnProperty.call(spec, 'status')) {
      return { status: spec.status };
    }
    if (Object.prototype.hasOwnProperty.call(spec, 'text')) {
      return { responseText: String(spec.text) };
    }
  }
  return { responseText: JSON.stringify(spec === undefined ? payload() : spec) };
}

/**
 * 在 jsdom 中加载并执行整个油猴脚本。
 *
 * @param {object}  [options]
 * @param {object|null} [options.cache]     GM 缓存初值；null=空缓存。其余值与 freshCache() 合并。
 * @param {object|Function} [options.data]  静态数据制品的 GET 响应：整包载荷（用 payload() 构造），
 *                                          或 { status } 模拟 HTTP 失败、{ text } 模拟原始响应体，
 *                                          或 (request, callIndex) => 上述之一；缺省为五表全空的合法载荷。
 * @param {(window)=>void} [options.beforeEval] eval 前调整 DOM（如切换激活页签）。
 * @returns {Promise<{window, document, store, requests, errors, close:()=>void}>}
 */
async function loadOC(options = {}) {
  const { cache, data, beforeEval } = options;

  const html = fs.readFileSync(DEFAULT_FIXTURE, 'utf-8');
  const script = stripUserscriptHeader(fs.readFileSync(DEFAULT_SCRIPT, 'utf-8'));
  const store = cache === null ? {} : { ...freshCache(), ...(cache || {}) };
  const requests = [];
  const errors = [];

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: PAGE_URL,
    beforeParse(window) {
      window.GM_getValue = (key, fallback) =>
        Object.prototype.hasOwnProperty.call(store, key) ? store[key] : fallback;
      window.GM_setValue = (key, value) => {
        store[key] = value;
      };
      window.GM_xmlhttpRequest = (request) => {
        const callIndex = requests.length;
        requests.push(request);
        setTimeout(() => {
          const resolved = resolveResponse(data, request, callIndex);
          if (resolved.status >= 400) {
            request.onerror?.({ status: resolved.status });
            return;
          }
          request.onload?.({
            responseText: resolved.responseText,
            responseType: 'text',
            status: 200,
          });
        }, 0);
      };
      window.GM_addStyle = () => {};
      window.GM_info = { script: { version: 'test' } };
      window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
      window.alert = () => {};
      window.onerror = (msg) => errors.push(`onerror: ${msg}`);
      const origError = window.console.error.bind(window.console);
      window.console.error = (...args) => {
        errors.push(`console.error: ${args.join(' ')}`);
        origError(...args);
      };
      window.console.log = () => {};
    },
  });

  const { window } = dom;
  try {
    beforeEval?.(window);
    window.eval(script);
    // 脚本用 MutationObserver 惰性响应 [data-oc-id]；eval 后注入一次变更触发它。
    window.document.body.appendChild(window.document.createElement('div'));
  } catch (e) {
    errors.push(`eval: ${e.stack}`);
  }

  // 等待 observer 回调 + rAF（被 stub 成 setTimeout 0）+ 数据响应落地。
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return {
    window,
    document: window.document,
    store,
    requests,
    errors,
    close: () => window.close(),
  };
}

module.exports = { loadOC, freshCache, payload, STORAGE_KEYS };
