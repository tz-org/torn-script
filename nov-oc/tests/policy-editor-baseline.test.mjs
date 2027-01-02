// 策略编辑器权重读取（policy-editor/weights.mjs）与基线加载（policy-editor/baseline.mjs）离线单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINE_URLS, loadBaseline, loadWeights } from '../policy-editor/baseline.mjs';
import {
  extractWeights,
  formatWeight,
  formatWeightLabel,
  getWeight,
  weightBadgeHtml,
} from '../policy-editor/weights.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

const URLS = {
  policy: 'https://test.local/policy.json',
  snapshot: 'https://test.local/snapshot.json',
  weights: 'https://test.local/data.json',
};

function jsonResponse(body, status = 200) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function makeFetch(map) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const entry = map[url];
    if (entry === undefined) return jsonResponse('not found', 404);
    if (entry instanceof Error) throw entry;
    if (typeof entry === 'function') return entry(url, init);
    return entry;
  };
  return { fetchImpl, calls };
}

const SNAPSHOT = {
  organizedcrimes: [
    {
      name: 'Alpha',
      difficulty: 2,
      spawn: { level: 1, name: 'λ' },
      prerequisite: null,
      slots: [
        { name: 'Muscle', position_info: { id: 'P1', label: 'Muscle', number: 1 } },
        { name: 'Driver', position_info: { id: 'P2', label: 'Driver', number: 1 } },
      ],
    },
  ],
};

const POLICY = {
  OC_NOT_DO: [],
  CPRRange: {
    Alpha: {
      Muscle: { greenRange: [65, 100], yellowRange: [0, 0] },
    },
  },
  RESTRICTION_OC_LIST: [],
};

const DATA_JSON = {
  OC_NOT_DO: [],
  INFLUENCE: {
    Alpha: { Muscle: 12.6, Driver: 0 },
  },
  CPRRange: {},
  RESTRICTION_OC_LIST: [],
};

test('weights：从 data.json 读取 INFLUENCE，取整展示，缺失返回 —', () => {
  assert.equal(extractWeights(null), null);
  assert.equal(extractWeights([]), null);
  assert.equal(extractWeights({}), null);
  assert.equal(extractWeights({ INFLUENCE: [] }), null);
  const weights = extractWeights(DATA_JSON);
  assert.deepEqual(weights, DATA_JSON.INFLUENCE);

  assert.equal(getWeight(weights, 'Alpha', 'Muscle'), 12.6);
  assert.equal(getWeight(weights, 'Alpha', 'Driver'), 0);
  assert.equal(getWeight(weights, 'Alpha', 'Missing'), null);
  assert.equal(getWeight(weights, 'Missing', 'Muscle'), null);
  assert.equal(getWeight(null, 'Alpha', 'Muscle'), null);
  assert.equal(getWeight({ Alpha: { Muscle: '12' } }, 'Alpha', 'Muscle'), null);
  assert.equal(getWeight({ Alpha: { Muscle: NaN } }, 'Alpha', 'Muscle'), null);

  assert.equal(formatWeight(12.6), '13');
  assert.equal(formatWeight(12.4), '12');
  assert.equal(formatWeight(0), '0');
  assert.equal(formatWeight(-0.2), '0');
  assert.equal(formatWeight(null), '—');
  assert.equal(formatWeight(undefined), '—');

  // 缺失与有值统一走同一格式化体系：文案同源，徽标标记只由 weightBadgeHtml 决定。
  assert.equal(formatWeightLabel(12.6), '权重 13');
  assert.equal(formatWeightLabel(null), '权重 —');
  assert.equal(
    weightBadgeHtml(12.6),
    '<span class="slot-weight">权重<b>13</b></span>',
  );
  assert.equal(
    weightBadgeHtml(null),
    '<span class="slot-weight">权重 —</span>',
  );
  assert.equal(
    weightBadgeHtml(undefined),
    '<span class="slot-weight">权重 —</span>',
  );
});

test('真实 data.json：权重可用，占位 0 如实显示 0，缺失显示 —', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data.json'), 'utf8'));
  const weights = extractWeights(data);
  assert.ok(weights !== null);
  const raw = getWeight(weights, 'Blast from the Past', 'Hacker');
  assert.equal(typeof raw, 'number');
  assert.equal(formatWeight(raw), String(Math.round(raw)));

  const placeholder = getWeight(weights, 'Caught in the Crossfire', 'Assassin #1');
  assert.equal(placeholder, 0);
  assert.equal(formatWeight(placeholder), '0');
  assert.equal(getWeight(weights, 'Not An OC', 'Muscle'), null);
  assert.equal(getWeight(weights, 'Blast from the Past', 'Not A Slot'), null);
});

test('baseline：默认从 main 的 raw 地址读取三份文件且请求不带缓存', async () => {
  assert.equal(
    BASELINE_URLS.policy,
    'https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/data/policy.json',
  );
  assert.equal(
    BASELINE_URLS.snapshot,
    'https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/data/torn-organizedcrimes.json',
  );
  assert.equal(
    BASELINE_URLS.weights,
    'https://raw.githubusercontent.com/tz-org/torn-script/main/nov-oc/data.json',
  );

  const { fetchImpl, calls } = makeFetch({
    [URLS.policy]: jsonResponse(POLICY),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, true);
  assert.deepEqual(result.policyValidation.errors, []);
  assert.deepEqual(result.policyValidation.warnings, []);
  assert.equal(result.weightsError, null);
  assert.deepEqual(result.weights, DATA_JSON.INFLUENCE);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.init.cache, 'no-store');
  }
});

test('baseline：policy.json 加载失败 → ok:false 并给出明确错误', async () => {
  const { fetchImpl } = makeFetch({
    [URLS.policy]: jsonResponse('missing', 404),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /policy\.json 加载失败：HTTP 404/);
  assert.equal(result.policy, null);
});

test('baseline：官方快照解析或结构校验失败 → ok:false', async () => {
  const invalidJson = makeFetch({
    [URLS.policy]: jsonResponse(POLICY),
    [URLS.snapshot]: jsonResponse('{not json'),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const r1 = await loadBaseline({ fetchImpl: invalidJson.fetchImpl, urls: URLS });
  assert.equal(r1.ok, false);
  assert.match(r1.errors.join('；'), /torn-organizedcrimes\.json 加载失败：返回内容不是有效的 JSON/);

  const invalidShape = makeFetch({
    [URLS.policy]: jsonResponse(POLICY),
    [URLS.snapshot]: jsonResponse({ organizedcrimes: [] }),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const r2 = await loadBaseline({ fetchImpl: invalidShape.fetchImpl, urls: URLS });
  assert.equal(r2.ok, false);
  assert.match(r2.errors.join('；'), /官方快照结构非法：.*organizedcrimes 为空/);
});

test('baseline：网络异常时给出网络错误', async () => {
  const { fetchImpl } = makeFetch({
    [URLS.policy]: new TypeError('fetch failed'),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('；'), /policy\.json 加载失败：网络请求失败（fetch failed）/);
});

test('loadWeights：只请求权重并返回 { weights, weightsError }', async () => {
  const ok = makeFetch({ [URLS.weights]: jsonResponse(DATA_JSON) });
  const loaded = await loadWeights({ fetchImpl: ok.fetchImpl, urls: URLS });
  assert.deepEqual(loaded, { weights: DATA_JSON.INFLUENCE, weightsError: null });
  assert.deepEqual(ok.calls.map((call) => call.url), [URLS.weights]);

  const bad = makeFetch({ [URLS.weights]: jsonResponse('nope', 503) });
  const failed = await loadWeights({ fetchImpl: bad.fetchImpl, urls: URLS });
  assert.equal(failed.weights, null);
  assert.match(failed.weightsError, /HTTP 503/);
});

test('baseline：仅权重加载/解析失败 → 仍可就绪，权重为 null 并带提示', async () => {
  const cases = [
    [jsonResponse('nope', 500), /HTTP 500/],
    [jsonResponse('<html>'), /不是有效的 JSON/],
    [jsonResponse({ INFLUENCE: null }), /缺少有效的 INFLUENCE 对象/],
    [new TypeError('fetch failed'), /网络请求失败（fetch failed）/],
  ];
  for (const [weightsResponse, pattern] of cases) {
    const { fetchImpl } = makeFetch({
      [URLS.policy]: jsonResponse(POLICY),
      [URLS.snapshot]: jsonResponse(SNAPSHOT),
      [URLS.weights]: weightsResponse,
    });
    const result = await loadBaseline({ fetchImpl, urls: URLS });
    assert.equal(result.ok, true);
    assert.equal(result.weights, null);
    assert.match(result.weightsError, pattern);
    assert.deepEqual(result.policy, POLICY);
    assert.deepEqual(result.policyValidation.errors, []);
  }
});

test('baseline：人工策略引用未知 OC 时保留为校验问题（供孤儿展示），不阻断加载', async () => {
  const orphanPolicy = {
    ...POLICY,
    CPRRange: {
      ...POLICY.CPRRange,
      'Ghost OC': { Muscle: { greenRange: [50, 100], yellowRange: [0, 0] } },
    },
  };
  const { fetchImpl } = makeFetch({
    [URLS.policy]: jsonResponse(orphanPolicy),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, true);
  assert.equal(result.policyValidation.policy, null);
  assert.deepEqual(result.policyValidation.structuralErrors, []);
  assert.equal(result.policyValidation.referenceErrors.length, 1);
  assert.equal(result.policyValidation.referenceErrors[0].code, 'policy.cpr_unknown_oc');
  assert.equal(result.policyValidation.referenceErrors[0].path, 'policy.CPRRange["Ghost OC"]');
  assert.deepEqual(result.policyValidation.referenceErrors[0].value, {
    Muscle: { greenRange: [50, 100], yellowRange: [0, 0] },
  });
  assert.ok(
    result.policyValidation.errors.some((item) => item.code === 'policy.cpr_unknown_oc'),
  );
  assert.deepEqual(result.policy.CPRRange['Ghost OC'], orphanPolicy.CPRRange['Ghost OC']);
});

test('baseline：人工策略结构错误 → ok:false，带位置与当前值的结构化错误明细', async () => {
  const brokenPolicy = {
    OC_NOT_DO: 'Manifest Cruelty',
    CPRRange: {
      Alpha: {
        Muscle: { greenRange: [67, 150], yellowRange: [0, 0] },
      },
      'Ghost OC': { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } },
    },
    RESTRICTION_OC_LIST: ['Alpha', 'Alpha', 7],
  };
  const { fetchImpl } = makeFetch({
    [URLS.policy]: jsonResponse(brokenPolicy),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, false);
  assert.equal(result.errorKind, 'policy-structure');
  assert.equal(result.policy, null);
  assert.equal(result.snapshot, null);
  assert.equal(result.weights, null);
  assert.deepEqual(
    result.policyValidation.structuralErrors.map((item) => item.code).sort(),
    [
      'policy.cpr_range_out_of_bounds',
      'policy.duplicate_oc',
      'policy.list_item_not_string',
      'policy.list_not_array',
    ],
  );
  assert.deepEqual(
    result.policyValidation.referenceErrors.map((item) => item.code),
    ['policy.cpr_unknown_oc'],
  );
  // 阻断明细保留结构化问题（位置 path 与当前值 value）
  assert.equal(result.issues.length, 5);
  assert.equal(result.issues.length, result.policyValidation.errors.length);
  for (const item of result.issues) {
    assert.equal(typeof item.path, 'string');
    assert.equal(typeof item.message, 'string');
    assert.equal(Object.prototype.hasOwnProperty.call(item, 'value'), true, item.code);
  }
  const outOfBounds = result.issues.find(
    (item) => item.code === 'policy.cpr_range_out_of_bounds',
  );
  assert.equal(outOfBounds.path, 'policy.CPRRange["Alpha"]["Muscle"].greenRange');
  assert.deepEqual(outOfBounds.value, [67, 150]);
  assert.ok(
    result.errors.some(
      (line) =>
        line.includes('policy.CPRRange["Alpha"]["Muscle"].greenRange') &&
        line.includes('当前值') &&
        line.includes('[67,150]'),
    ),
  );
  assert.ok(
    result.errors.some(
      (line) => line.includes('policy.OC_NOT_DO') && line.includes('"Manifest Cruelty"'),
    ),
  );
});

test('baseline：人工策略仅有语义警告 → ok:true，归入 warnings 且不阻断', async () => {
  const warnedPolicy = {
    OC_NOT_DO: [],
    CPRRange: {
      Alpha: {
        Muscle: { greenRange: [80, 20], yellowRange: [0, 0] },
      },
    },
    RESTRICTION_OC_LIST: [],
  };
  const { fetchImpl } = makeFetch({
    [URLS.policy]: jsonResponse(warnedPolicy),
    [URLS.snapshot]: jsonResponse(SNAPSHOT),
    [URLS.weights]: jsonResponse(DATA_JSON),
  });
  const result = await loadBaseline({ fetchImpl, urls: URLS });
  assert.equal(result.ok, true);
  assert.equal(result.errorKind, undefined);
  assert.deepEqual(result.policyValidation.structuralErrors, []);
  assert.deepEqual(result.policyValidation.referenceErrors, []);
  assert.deepEqual(result.policyValidation.errors, []);
  assert.deepEqual(
    result.policyValidation.warnings.map((item) => item.code),
    ['policy.green_range_inverted'],
  );
  assert.notEqual(result.policyValidation.policy, null);
  assert.deepEqual(result.policy, warnedPolicy);
});
