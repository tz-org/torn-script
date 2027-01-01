// 策略编辑器基线加载：从 main 的 raw 地址读取人工策略、官方快照与权重（data.json 的 INFLUENCE）。
//
// 约定：
//   - policy.json 或官方快照加载/解析失败，或官方快照未通过共享校验 → ok:false（阻断，不进入页面）。
//   - 仅权重（data.json）加载/解析失败 → ok:true，weights:null 且 weightsError 有值，其余功能不受阻。
//   - 人工策略通过共享校验模块校验；结构问题保留在 policyValidation 中供界面提示（不阻断只读浏览，
//     以便孤儿引用能被看到并修正）。

import { validatePolicy, validateSnapshot } from './policy-schema.mjs';
import { extractWeights } from './weights.mjs';
import { errorMessage } from './util.mjs';

export const RAW_BASE = 'https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/';

export const BASELINE_URLS = Object.freeze({
  policy: `${RAW_BASE}data/policy.json`,
  snapshot: `${RAW_BASE}data/torn-organizedcrimes.json`,
  weights: `${RAW_BASE}data.json`,
});

function resolveOptions(options) {
  return {
    fetchImpl:
      typeof options.fetchImpl === 'function' ? options.fetchImpl : (...args) => fetch(...args),
    urls: { ...BASELINE_URLS, ...(options.urls || {}) },
  };
}

async function fetchJson(fetchImpl, url) {
  let response;
  try {
    response = await fetchImpl(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  } catch (error) {
    throw new Error(`网络请求失败（${errorMessage(error)}）`);
  }
  if (!response || typeof response !== 'object') {
    throw new Error('响应为空');
  }
  const status = typeof response.status === 'number' ? response.status : (response.ok ? 200 : 0);
  if (response.ok === false || status < 200 || status >= 300) {
    throw new Error(`HTTP ${status || '错误'}`);
  }
  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw new Error(`读取响应失败（${errorMessage(error)}）`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('返回内容不是有效的 JSON');
  }
}

/** 只加载权重（data.json 的 INFLUENCE）；失败不抛出，返回 { weights: null, weightsError }。 */
export async function loadWeights(options = {}) {
  const { fetchImpl, urls } = resolveOptions(options);
  try {
    const data = await fetchJson(fetchImpl, urls.weights);
    const weights = extractWeights(data);
    if (weights === null) {
      return { weights: null, weightsError: 'data.json 缺少有效的 INFLUENCE 对象' };
    }
    return { weights, weightsError: null };
  } catch (error) {
    return { weights: null, weightsError: errorMessage(error) };
  }
}

/**
 * 并行读取三份基线文件并校验。
 *
 * @param {{ fetchImpl?: Function, urls?: {policy?: string, snapshot?: string, weights?: string} }} [options]
 * @returns {Promise<object>} ok:false 时含 errors: string[]；ok:true 时含 policy/snapshot/weights/
 *   weightsError/snapshotValidation/policyValidation。
 */
export async function loadBaseline(options = {}) {
  const { fetchImpl, urls } = resolveOptions(options);

  const [policyResult, snapshotResult, weightsResult] = await Promise.allSettled([
    fetchJson(fetchImpl, urls.policy),
    fetchJson(fetchImpl, urls.snapshot),
    loadWeights({ fetchImpl, urls }),
  ]);

  const errors = [];
  let policy = null;
  let snapshot = null;

  if (policyResult.status === 'rejected') {
    errors.push(`人工策略 policy.json 加载失败：${errorMessage(policyResult.reason)}`);
  } else {
    policy = policyResult.value;
  }

  let snapshotValidation = null;
  if (snapshotResult.status === 'rejected') {
    errors.push(`官方快照 torn-organizedcrimes.json 加载失败：${errorMessage(snapshotResult.reason)}`);
  } else {
    snapshot = snapshotResult.value;
    snapshotValidation = validateSnapshot(snapshot);
    for (const item of snapshotValidation.errors) {
      errors.push(`官方快照结构非法：${item.message}`);
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      error: errors.join('；'),
      policy: null,
      snapshot: null,
      weights: null,
      weightsError: null,
      snapshotValidation: null,
      policyValidation: null,
    };
  }

  const policyValidation = validatePolicy(policy, snapshotValidation.ocs);
  let weights = null;
  let weightsError = null;
  if (weightsResult.status === 'fulfilled') {
    weights = weightsResult.value.weights;
    weightsError = weightsResult.value.weightsError;
  } else {
    weightsError = errorMessage(weightsResult.reason);
  }

  return {
    ok: true,
    error: null,
    policy,
    snapshot,
    weights,
    weightsError,
    snapshotValidation,
    policyValidation,
  };
}
