// 策略编辑器 Torn 刷新纯逻辑（policy-editor/refresh.mjs）离线单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TORN_API_COMMENT,
  TORN_API_URL,
  TORN_TIMEOUT_MS,
  buildTornSnapshotUrl,
  checkCandidateSnapshotReferences,
  computeSnapshotDiff,
  describeTornApiError,
  requestTornSnapshot,
  snapshotDiffSummary,
  validateTornResponse,
} from '../policy-editor/refresh.mjs';
import { validateSnapshot } from '../policy-editor/policy-schema.mjs';
import {
  applySnapshot,
  createEditorState,
  resetSnapshot,
} from '../policy-editor/editor.mjs';
import { buildPendingFile, serializePendingFile } from '../policy-editor/export.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_DIR, '..');

function makeOc(name, options = {}) {
  const labels = options.labels ?? ['Muscle'];
  const hasSpawn = Object.prototype.hasOwnProperty.call(options, 'spawn');
  const spawn = hasSpawn ? options.spawn : { level: 1, name: 'λ' };
  return {
    name,
    description: options.description ?? `${name} description`,
    difficulty: options.difficulty ?? 1,
    spawn,
    scope: { cost: 1, return: 2 },
    prerequisite: options.prerequisite === undefined ? null : options.prerequisite,
    slots: labels.map((label, index) => ({
      name: label,
      position_info: { id: `P${index + 1}`, label, number: 1 },
      required_item: null,
    })),
  };
}

function makeSnapshot(ocs) {
  return { organizedcrimes: ocs };
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const VALID_SNAPSHOT = makeSnapshot([
  makeOc('Alpha', { labels: ['Muscle', 'Driver'], difficulty: 2 }),
  makeOc('Beta', { labels: ['Hacker', 'Bomber'], prerequisite: 'Alpha' }),
  makeOc('Gamma', { labels: ['Thief'] }),
]);

test('buildTornSnapshotUrl：key 经 encodeURIComponent 编码，comment 固定为 nov-oc-policy-editor', () => {
  assert.equal(TORN_API_URL, 'https://api.torn.com/v2/torn/organizedcrimes');
  assert.equal(TORN_API_COMMENT, 'nov-oc-policy-editor');
  assert.equal(TORN_TIMEOUT_MS, 20000);
  assert.equal(
    buildTornSnapshotUrl('a+b/c=d e&f'),
    'https://api.torn.com/v2/torn/organizedcrimes?key=a%2Bb%2Fc%3Dd%20e%26f&comment=nov-oc-policy-editor',
  );
  assert.equal(
    buildTornSnapshotUrl('abcdef123456'),
    'https://api.torn.com/v2/torn/organizedcrimes?key=abcdef123456&comment=nov-oc-policy-editor',
  );
});

test('describeTornApiError：key 无效/权限不足、限流与其它错误码均为可读中文', () => {
  const invalid = describeTornApiError({ code: 2, error: 'Incorrect key' });
  assert.match(invalid, /key 无效或权限不足/);
  assert.match(invalid, /Torn code 2/);
  assert.match(invalid, /Incorrect key/);

  const limited = describeTornApiError({ code: 5, error: 'Too many requests' });
  assert.match(limited, /请求过于频繁/);
  assert.match(limited, /Torn code 5/);
  assert.match(limited, /Too many requests/);

  const other = describeTornApiError({ code: 42, error: 'Something odd' });
  assert.match(other, /Torn 返回错误/);
  assert.match(other, /code 42/);
  assert.match(other, /Something odd/);

  assert.match(describeTornApiError('plain message'), /plain message/);
  assert.match(describeTornApiError(null), /未知错误/);
});

test('validateTornResponse：合法响应原样保留完整原始对象（不裁剪任何字段）且为独立副本', () => {
  const raw = makeSnapshot([makeOc('Alpha', { labels: ['Picklock', 'Decoy'] })]);
  raw.meta = { version: 2 };
  raw.organizedcrimes[0].custom_field = { keep: true };
  raw.organizedcrimes[0].slots[0].required_item = { id: 7, name: 'Lockpicks', is_used: true };

  const result = validateTornResponse(raw);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.snapshot, raw);
  assert.notEqual(result.snapshot, raw);
  assert.equal(result.snapshot.meta.version, 2);
  assert.deepEqual(result.snapshot.organizedcrimes[0].custom_field, { keep: true });
  assert.deepEqual(result.snapshot.organizedcrimes[0].slots[0].required_item, {
    id: 7,
    name: 'Lockpicks',
    is_used: true,
  });
  // 修改返回值不影响入参
  result.snapshot.organizedcrimes[0].custom_field.keep = false;
  assert.equal(raw.organizedcrimes[0].custom_field.keep, true);
});

test('validateTornResponse：顶层缺失/为空 organizedcrimes 与 Torn error 对象', () => {
  assert.match(validateTornResponse(null).errors[0], /不是有效的对象/);
  assert.match(validateTornResponse([]).errors[0], /不是有效的对象/);
  assert.match(validateTornResponse({}).errors[0], /缺少 organizedcrimes 数组/);
  assert.match(validateTornResponse({ organizedcrimes: {} }).errors[0], /缺少 organizedcrimes 数组/);
  const empty = validateTornResponse({ organizedcrimes: [] });
  assert.match(empty.errors[0], /organizedcrimes 为空/);
  assert.equal(empty.snapshot, null);

  const tornError = validateTornResponse({ error: { code: 2, error: 'Incorrect key' } });
  assert.equal(tornError.snapshot, null);
  assert.match(tornError.errors[0], /key 无效或权限不足/);
  const limited = validateTornResponse({ error: { code: 5, error: 'Too many requests' } });
  assert.match(limited.errors[0], /请求过于频繁/);
});

test('validateTornResponse：重复 OC 名、缺少 name / slots / position_info.label 均报错', () => {
  const duplicate = validateTornResponse(makeSnapshot([makeOc('Alpha'), makeOc('alpha')]));
  assert.ok(duplicate.errors.some((message) => message.includes('重复')));
  assert.equal(duplicate.snapshot, null);

  const noName = makeOc('X');
  delete noName.name;
  const missingName = validateTornResponse(makeSnapshot([noName]));
  assert.ok(missingName.errors.some((message) => message.includes('name')));

  const noSlots = makeOc('X');
  delete noSlots.slots;
  const missingSlots = validateTornResponse(makeSnapshot([noSlots]));
  assert.ok(missingSlots.errors.some((message) => message.includes('slots')));

  const emptySlots = validateTornResponse(makeSnapshot([makeOc('X', { labels: [] })]));
  assert.ok(emptySlots.errors.some((message) => message.includes('slots')));

  const noItem = makeOc('X');
  delete noItem.slots[0].position_info;
  const missingPositionInfo = validateTornResponse(makeSnapshot([noItem]));
  assert.ok(missingPositionInfo.errors.some((message) => message.includes('position_info')));

  const noLabel = makeOc('X');
  delete noLabel.slots[0].position_info.label;
  const missingLabel = validateTornResponse(makeSnapshot([noLabel]));
  assert.ok(missingLabel.errors.some((message) => message.includes('position_info.label')));

  const badOc = validateTornResponse({ organizedcrimes: ['not-an-object'] });
  assert.ok(badOc.errors.length > 0);
});

test('validateTornResponse：字段类型异常逐项报可读中文错误', () => {
  const cases = [
    {
      name: 'difficulty 为字符串',
      mutate: (oc) => {
        oc.difficulty = '2';
      },
      pattern: /difficulty/,
    },
    {
      name: 'difficulty 缺失',
      mutate: (oc) => {
        delete oc.difficulty;
      },
      pattern: /difficulty/,
    },
    {
      name: 'spawn 非对象',
      mutate: (oc) => {
        oc.spawn = [];
      },
      pattern: /spawn 字段类型异常/,
    },
    {
      name: 'spawn.name 非字符串',
      mutate: (oc) => {
        oc.spawn.name = 123;
      },
      pattern: /spawn\.name/,
    },
    {
      name: 'spawn.level 非数字',
      mutate: (oc) => {
        oc.spawn.level = '1';
      },
      pattern: /spawn\.level/,
    },
    {
      name: 'prerequisite 非字符串或 null',
      mutate: (oc) => {
        oc.prerequisite = 7;
      },
      pattern: /prerequisite/,
    },
    {
      name: '岗位 label 非字符串',
      mutate: (oc) => {
        oc.slots[0].position_info.label = 99;
      },
      pattern: /position_info\.label/,
    },
    {
      name: 'slot id 非法',
      mutate: (oc) => {
        oc.slots[0].position_info.id = 'X1';
      },
      pattern: /position_info\.id/,
    },
    {
      name: 'description 非字符串',
      mutate: (oc) => {
        oc.description = 123;
      },
      pattern: /description/,
    },
    {
      name: 'scope 非对象',
      mutate: (oc) => {
        oc.scope = [];
      },
      pattern: /scope/,
    },
    {
      name: 'scope.cost 非数字',
      mutate: (oc) => {
        oc.scope.cost = '1';
      },
      pattern: /scope\.cost/,
    },
    {
      name: 'scope.return 非数字',
      mutate: (oc) => {
        oc.scope.return = '2';
      },
      pattern: /scope\.return/,
    },
    {
      name: 'slot.name 非字符串',
      mutate: (oc) => {
        oc.slots[0].name = 42;
      },
      pattern: /slots\[0\].*name/,
    },
    {
      name: 'position_info.number 非数字',
      mutate: (oc) => {
        oc.slots[0].position_info.number = '1';
      },
      pattern: /position_info\.number/,
    },
    {
      name: 'required_item 非对象',
      mutate: (oc) => {
        oc.slots[0].required_item = 'Lockpicks';
      },
      pattern: /required_item/,
    },
    {
      name: 'required_item.id 非数字',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: '1203', name: 'Lockpicks', is_used: false };
      },
      pattern: /required_item\.id/,
    },
    {
      name: 'required_item.name 非字符串',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: 1203, name: 7, is_used: false };
      },
      pattern: /required_item\.name/,
    },
    {
      name: 'required_item.is_used 非布尔值',
      mutate: (oc) => {
        oc.slots[0].required_item = { id: 1203, name: 'Lockpicks', is_used: 'false' };
      },
      pattern: /required_item\.is_used/,
    },
  ];
  for (const item of cases) {
    const oc = makeOc('Alpha', { labels: ['Muscle'] });
    item.mutate(oc);
    const result = validateTornResponse(makeSnapshot([oc]));
    assert.ok(
      result.errors.some((message) => item.pattern.test(message)),
      `${item.name} 应报错（实际：${result.errors.join(' / ')}）`,
    );
    assert.equal(result.snapshot, null, `${item.name} 不应返回快照`);
  }

  // prerequisite 为空串或 null 均视为无前置，合法
  assert.deepEqual(validateTornResponse(makeSnapshot([makeOc('A', { prerequisite: '' })])).errors, []);
});

test('validateTornResponse：字段类型异常复用共享快照校验标准（同一条 issue 文案加来源前缀）', () => {
  const raw = makeSnapshot([makeOc('Alpha')]);
  raw.organizedcrimes[0].difficulty = '2';
  raw.organizedcrimes[0].spawn = { level: '1', name: '' };
  raw.organizedcrimes[0].slots[0].position_info.number = '1';
  raw.organizedcrimes[0].slots[0].required_item = { id: '7', name: 7, is_used: 'no' };

  const shared = validateSnapshot(raw);
  assert.ok(shared.errors.length >= 5);
  const result = validateTornResponse(raw);
  assert.equal(result.snapshot, null);
  // 刷新流程中来自共享校验的错误统一带来源前缀；共享校验模块消息本身不变。
  assert.deepEqual(
    result.errors,
    Array.from(new Set(shared.errors.map((item) => `Torn 返回的数据有误：${item.message}`))),
  );
  for (const message of result.errors) {
    assert.match(message, /^Torn 返回的数据有误：官方快照结构非法：/);
  }
});

test('validateTornResponse：响应形态错误不带共享校验来源前缀', () => {
  for (const bad of [null, [], {}, { organizedcrimes: [] }]) {
    const result = validateTornResponse(bad);
    assert.equal(result.snapshot, null);
    assert.ok(result.errors.length > 0);
    for (const message of result.errors) {
      assert.equal(message.startsWith('Torn 返回的数据有误：'), false, `形态错误不应带前缀：${message}`);
    }
  }
  const tornError = validateTornResponse({ error: { code: 2, error: 'Incorrect key' } });
  assert.equal(tornError.errors[0].startsWith('Torn 返回的数据有误：'), false);
});

test('requestTornSnapshot：空 key 不发请求并提示重填', async () => {
  let calls = 0;
  const result = await requestTornSnapshot('   ', {
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(VALID_SNAPSHOT);
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'empty_key');
  assert.match(result.error, /请先填入 Torn API key/);
  assert.equal(result.snapshot, null);
  assert.equal(calls, 0);
});

test('requestTornSnapshot：成功时调用正确 URL、返回完整响应且不携带 key', async () => {
  const raw = structuredClone(VALID_SNAPSHOT);
  raw.meta = { extra: true };
  const calls = [];
  const secretKey = 'secret-key-plus+slash/123';
  const result = await requestTornSnapshot(secretKey, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(raw);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.deepEqual(result.snapshot, raw);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, buildTornSnapshotUrl(secretKey));
  assert.equal(calls[0].url.endsWith('&comment=nov-oc-policy-editor'), true);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  assert.equal(calls[0].init.signal instanceof AbortSignal, true);
  assert.equal(JSON.stringify(result).includes(secretKey), false);
  assert.equal(JSON.stringify(result).includes(encodeURIComponent(secretKey)), false);
});

test('requestTornSnapshot：Torn error 对象（key 无效 / 限流 / 其它 code）', async () => {
  const cases = [
    { payload: { error: { code: 2, error: 'Incorrect key' } }, pattern: /key 无效或权限不足/ },
    { payload: { error: { code: 5, error: 'Too many requests' } }, pattern: /请求过于频繁/ },
    { payload: { error: { code: 77, error: 'Odd trouble' } }, pattern: /code 77.*Odd trouble/ },
  ];
  for (const item of cases) {
    const result = await requestTornSnapshot('my-valid-looking-key', {
      fetchImpl: async () => jsonResponse(item.payload, 200),
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'torn_error');
    assert.match(result.error, item.pattern);
    assert.equal(result.error.includes('my-valid-looking-key'), false);
  }
});

test('requestTornSnapshot：非 2xx、非 JSON、非对象响应与结构非法快照', async () => {
  const non2xx = await requestTornSnapshot('my-key', {
    fetchImpl: async () => jsonResponse(VALID_SNAPSHOT, 503),
  });
  assert.equal(non2xx.ok, false);
  assert.equal(non2xx.code, 'http');
  assert.match(non2xx.error, /HTTP 503/);

  const non2xxHtml = await requestTornSnapshot('my-key', {
    fetchImpl: async () => new Response('<html>bad gateway</html>', { status: 502 }),
  });
  assert.equal(non2xxHtml.ok, false);
  assert.match(non2xxHtml.error, /HTTP 502/);

  const nonJson = await requestTornSnapshot('my-key', {
    fetchImpl: async () => new Response('not json at all', { status: 200 }),
  });
  assert.equal(nonJson.ok, false);
  assert.equal(nonJson.code, 'invalid_json');
  assert.match(nonJson.error, /不是有效的 JSON/);

  const missing = await requestTornSnapshot('my-key', {
    fetchImpl: async () => jsonResponse({ ok: true }),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'invalid_snapshot');
  assert.match(missing.error, /缺少 organizedcrimes 数组/);

  const duplicate = await requestTornSnapshot('my-key', {
    fetchImpl: async () =>
      jsonResponse(makeSnapshot([makeOc('Alpha'), makeOc('alpha')])),
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'invalid_snapshot');
  assert.match(duplicate.error, /^Torn 返回的数据有误：/);
  assert.match(duplicate.error, /重复/);
});

test('requestTornSnapshot：网络失败可读中文且错误不泄露 key', async () => {
  const secretKey = 'super-secret-torn-key';
  const result = await requestTornSnapshot(secretKey, {
    fetchImpl: async () => {
      throw new Error(`network down while requesting key=${secretKey}`);
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'network');
  assert.match(result.error, /无法连接 api\.torn\.com/);
  assert.equal(result.error.includes(secretKey), false);
  assert.equal(JSON.stringify(result).includes(secretKey), false);
});

test('requestTornSnapshot：20 秒超时（可配置）与外部取消', async () => {
  // 即使 fetch 实现忽略 AbortSignal 也通过竞速按时超时
  const timedOut = await requestTornSnapshot('my-key', {
    timeoutMs: 25,
    fetchImpl: () => new Promise(() => {}),
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, 'timeout');
  assert.match(timedOut.error, /请求超时（25 毫秒）/);

  // fetch 响应 AbortSignal 的超时流程
  const abortableFetch = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  const abortedByTimeout = await requestTornSnapshot('my-key', {
    timeoutMs: 20,
    fetchImpl: abortableFetch,
  });
  assert.equal(abortedByTimeout.ok, false);
  assert.equal(abortedByTimeout.code, 'timeout');
  assert.match(abortedByTimeout.error, /请求超时/);

  // 外部取消（弹窗关闭）
  const controller = new AbortController();
  const pending = requestTornSnapshot('my-key', {
    timeoutMs: 5000,
    fetchImpl: abortableFetch,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  const cancelled = await pending;
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, 'aborted');
  assert.match(cancelled.error, /取消/);
});

test('computeSnapshotDiff：完全一致时无差异、未变化计数为全部 OC', () => {
  const diff = computeSnapshotDiff(VALID_SNAPSHOT, structuredClone(VALID_SNAPSHOT));
  assert.equal(diff.hasChanges, false);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.changed, []);
  assert.equal(diff.unchangedCount, 3);
  assert.deepEqual(diff.order, {
    changed: false,
    before: ['Alpha', 'Beta', 'Gamma'],
    after: ['Alpha', 'Beta', 'Gamma'],
    moves: [],
  });
  assert.deepEqual(diff.counts, {
    added: 0,
    removed: 0,
    changed: 0,
    renamed: 0,
    slotsAdded: 0,
    slotsRemoved: 0,
    reorder: 0,
    orderChanged: 0,
    unchanged: 3,
  });
  assert.equal(snapshotDiffSummary(diff), '无变化');
  assert.equal(snapshotDiffSummary(null), '无变化');
});

test('computeSnapshotDiff：新增/删除 OC 带 difficulty、spawn 与岗位列表', () => {
  const before = makeSnapshot([
    makeOc('Alpha', { labels: ['Muscle'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
    makeOc('Dropped', { labels: ['Spy', 'Sniper'], difficulty: 4, spawn: { level: 2, name: 'μ' } }),
  ]);
  const after = makeSnapshot([
    makeOc('Alpha', { labels: ['Muscle'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
    makeOc('Added', { labels: ['Thief', 'Bomber'], difficulty: 5, spawn: { level: 3, name: 'ω' } }),
  ]);
  const beforeCopy = structuredClone(before);
  const afterCopy = structuredClone(after);
  const diff = computeSnapshotDiff(before, after);

  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.added, [
    {
      name: 'Added',
      difficulty: 5,
      spawn: { level: 3, name: 'ω' },
      prerequisite: null,
      slots: ['Thief', 'Bomber'],
    },
  ]);
  assert.deepEqual(diff.removed, [
    {
      name: 'Dropped',
      difficulty: 4,
      spawn: { level: 2, name: 'μ' },
      prerequisite: null,
      slots: ['Spy', 'Sniper'],
    },
  ]);
  assert.deepEqual(diff.changed, []);
  assert.equal(diff.unchangedCount, 2);
  assert.equal(diff.order.changed, false);
  assert.equal(diff.counts.added, 1);
  assert.equal(diff.counts.removed, 1);
  assert.equal(diff.counts.unchanged, 2);
  assert.equal(snapshotDiffSummary(diff), '新增 OC 1 个、删除 OC 1 个');
  // 不修改入参
  assert.deepEqual(before, beforeCopy);
  assert.deepEqual(after, afterCopy);
});

test('computeSnapshotDiff：difficulty / spawn / 前置变化与岗位改名、新增、移除、顺序变化', () => {
  const before = makeSnapshot([
    makeOc('Alpha', {
      labels: ['Muscle', 'Driver'],
      difficulty: 2,
      spawn: { level: 1, name: 'λ' },
      prerequisite: 'Root',
    }),
    makeOc('Beta', { labels: ['Hacker', 'Bomber', 'Lookout'] }),
    makeOc('Gamma', { labels: ['Thief', 'Smuggler'], difficulty: 3 }),
    makeOc('Unchanged', { labels: ['Spy'] }),
    makeOc('SlotDrop', { labels: ['A', 'B', 'C'] }),
  ]);
  const after = makeSnapshot([
    makeOc('Alpha', {
      labels: ['Muscle', 'Chauffeur', 'Bomber'],
      difficulty: 3,
      spawn: { level: 2, name: 'μ' },
      prerequisite: null,
    }),
    makeOc('Beta', { labels: ['Bomber', 'Hacker', 'Lookout'] }),
    makeOc('Gamma', { labels: ['Thief', 'Smuggler'], difficulty: 3 }),
    makeOc('Unchanged', { labels: ['Spy'] }),
    makeOc('SlotDrop', { labels: ['A', 'C', 'D', 'E'] }),
  ]);
  const diff = computeSnapshotDiff(before, after);

  assert.equal(diff.hasChanges, true);
  assert.equal(diff.unchangedCount, 2);

  const alpha = diff.changed.find((item) => item.name === 'Alpha');
  assert.ok(alpha);
  assert.deepEqual(alpha.difficultyChange, { from: 2, to: 3 });
  assert.deepEqual(alpha.spawnChange, {
    from: { level: 1, name: 'λ' },
    to: { level: 2, name: 'μ' },
  });
  assert.deepEqual(alpha.prereqChange, { from: 'Root', to: null });
  assert.deepEqual(alpha.renamed, [{ from: 'Driver', to: 'Chauffeur' }]);
  assert.deepEqual(alpha.slotsAdded, ['Bomber']);
  assert.deepEqual(alpha.slotsRemoved, []);
  assert.equal(alpha.reorder, false);

  const beta = diff.changed.find((item) => item.name === 'Beta');
  assert.ok(beta);
  assert.equal(beta.difficultyChange, null);
  assert.equal(beta.spawnChange, null);
  assert.equal(beta.prereqChange, null);
  assert.deepEqual(beta.renamed, []);
  assert.deepEqual(beta.slotsAdded, []);
  assert.deepEqual(beta.slotsRemoved, []);
  assert.equal(beta.reorder, true);

  const slotDrop = diff.changed.find((item) => item.name === 'SlotDrop');
  assert.ok(slotDrop);
  assert.deepEqual(slotDrop.slotsRemoved, ['B']);
  assert.deepEqual(slotDrop.slotsAdded, ['D', 'E']);
  assert.deepEqual(slotDrop.renamed, []);
  assert.equal(slotDrop.reorder, false);

  assert.equal(diff.counts.changed, 3);
  assert.equal(diff.counts.renamed, 1);
  assert.equal(diff.counts.slotsAdded, 3);
  assert.equal(diff.counts.slotsRemoved, 1);
  assert.equal(diff.counts.reorder, 1);
  assert.equal(diff.counts.unchanged, 2);
});

test('computeSnapshotDiff：仅岗位原始顺序变化（槽位编号不变、非连续编号）识别为岗位顺序变化并明确提示', () => {
  const before = makeSnapshot([
    makeOc('Alpha', { labels: ['Alpha', 'Beta', 'Gamma'] }),
    makeOc('Beta', { labels: ['Delta'] }),
  ]);
  // 使用非连续槽位编号，且只交换 API 原始岗位数组顺序，每个岗位的 position_info 不变
  const slots = [
    { name: 'Alpha', position_info: { id: 'P10', label: 'Alpha', number: 1 }, required_item: null },
    { name: 'Beta', position_info: { id: 'P2', label: 'Beta', number: 1 }, required_item: null },
    { name: 'Gamma', position_info: { id: 'P7', label: 'Gamma', number: 1 }, required_item: null },
  ];
  before.organizedcrimes[0].slots = [slots[0], slots[1], slots[2]];
  const after = structuredClone(before);
  after.organizedcrimes[0].slots = [slots[2], slots[0], slots[1]];

  const diff = computeSnapshotDiff(before, after);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.equal(diff.changed.length, 1);
  const item = diff.changed[0];
  assert.equal(item.name, 'Alpha');
  assert.equal(item.reorder, true);
  assert.deepEqual(item.renamed, []);
  assert.deepEqual(item.slotsAdded, []);
  assert.deepEqual(item.slotsRemoved, []);
  assert.equal(item.difficultyChange, null);
  assert.equal(item.spawnChange, null);
  assert.equal(item.prereqChange, null);
  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.order.changed, false);
  assert.equal(diff.counts.changed, 1);
  assert.equal(diff.counts.reorder, 1);
  assert.equal(diff.counts.slotsAdded, 0);
  assert.equal(diff.counts.slotsRemoved, 0);
  assert.equal(snapshotDiffSummary(diff), '变更 OC 1 个（其中岗位顺序变化 1 个）');
});

test('computeSnapshotDiff：顶层 OC 顺序变化（可同时含新增/删除）也视为差异', () => {
  const before = makeSnapshot([
    makeOc('Alpha', { labels: ['Muscle'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
    makeOc('Gamma', { labels: ['Thief'] }),
  ]);
  const swapped = makeSnapshot([
    makeOc('Gamma', { labels: ['Thief'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
    makeOc('Alpha', { labels: ['Muscle'] }),
  ]);
  const diff = computeSnapshotDiff(before, swapped);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.changed, []);
  assert.equal(diff.unchangedCount, 3);
  assert.equal(diff.order.changed, true);
  assert.deepEqual(diff.order.before, ['Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(diff.order.after, ['Gamma', 'Beta', 'Alpha']);
  assert.deepEqual(diff.order.moves, [
    { name: 'Gamma', from: 3, to: 1 },
    { name: 'Alpha', from: 1, to: 3 },
  ]);
  assert.equal(diff.counts.orderChanged, 1);
  assert.equal(diff.counts.changed, 0);
  assert.equal(snapshotDiffSummary(diff), '顶层 OC 顺序变化');

  const withAdded = makeSnapshot([
    makeOc('Gamma', { labels: ['Thief'] }),
    makeOc('Delta', { labels: ['Spy'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
    makeOc('Alpha', { labels: ['Muscle'] }),
  ]);
  const mixed = computeSnapshotDiff(before, withAdded);
  assert.equal(mixed.counts.added, 1);
  assert.equal(mixed.order.changed, true);
  assert.deepEqual(mixed.order.before, ['Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(mixed.order.after, ['Gamma', 'Beta', 'Alpha']);
  assert.equal(mixed.unchangedCount, 3);
  assert.equal(snapshotDiffSummary(mixed), '新增 OC 1 个、顶层 OC 顺序变化');
});

test('computeSnapshotDiff：非法快照抛出首个校验错误；真实快照自比较无差异', () => {
  assert.throws(() => computeSnapshotDiff(VALID_SNAPSHOT, { organizedcrimes: [] }), /organizedcrimes 为空/);
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'data/torn-organizedcrimes.json'), 'utf8'),
  );
  const validated = validateTornResponse(snapshot);
  assert.deepEqual(validated.errors, []);
  assert.deepEqual(validated.snapshot, snapshot);
  const diff = computeSnapshotDiff(snapshot, snapshot);
  assert.equal(diff.hasChanges, false);
  assert.equal(diff.unchangedCount, 36);
  assert.equal(diff.order.changed, false);
  assert.equal(diff.order.moves.length, 0);
});

test('checkCandidateSnapshotReferences：列出候选快照下失效的 OC、岗位与名单引用', () => {
  const candidate = makeSnapshot([
    makeOc('Alpha', { labels: ['Muscle'] }),
    makeOc('Beta', { labels: ['Hacker'] }),
  ]);
  const policy = {
    OC_NOT_DO: ['Alpha', 'GoneList'],
    CPRRange: {
      Alpha: {
        Muscle: { greenRange: [65, 100], yellowRange: [0, 0] },
        Driver: { greenRange: [65, 100], yellowRange: [0, 0] },
      },
      'Removed OC': { X: { greenRange: [65, 100], yellowRange: [0, 0] } },
    },
    RESTRICTION_OC_LIST: ['Beta', 'GoneRestrict'],
  };
  const result = checkCandidateSnapshotReferences(policy, candidate);
  assert.equal(result.hasIssues, true);
  assert.equal(result.issues.length, 4);
  assert.ok(
    result.messages.some(
      (message) => message.includes('CPR 区间') && message.includes('Removed OC'),
    ),
  );
  assert.ok(
    result.messages.some(
      (message) =>
        message.includes('CPR 区间') && message.includes('Alpha') && message.includes('Driver'),
    ),
  );
  // 用户可见失效引用文案不出现英文键名 CPRRange
  assert.ok(result.messages.every((message) => !message.includes('CPRRange')));
  assert.ok(
    result.messages.some((message) => message.includes('不参与名单') && message.includes('GoneList')),
  );
  assert.ok(
    result.messages.some((message) => message.includes('限制名单') && message.includes('GoneRestrict')),
  );
  assert.deepEqual(result.messages, result.issues.map((item) => item.message));

  const validPolicy = {
    OC_NOT_DO: ['Alpha'],
    CPRRange: {
      Alpha: { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } },
    },
    RESTRICTION_OC_LIST: ['Beta'],
  };
  const clean = checkCandidateSnapshotReferences(validPolicy, candidate);
  assert.equal(clean.hasIssues, false);
  assert.deepEqual(clean.issues, []);
  assert.deepEqual(clean.messages, []);
  assert.deepEqual(clean.references.cprUnknownOcs, []);
});

test('含快照待提交文件：应用 Torn 候选快照后完整保存原始响应、不含 key，可还原快照', () => {
  const baseline = makeSnapshot([makeOc('Alpha', { labels: ['Muscle'] })]);
  const policy = {
    OC_NOT_DO: [],
    CPRRange: { Alpha: { Muscle: { greenRange: [65, 100], yellowRange: [0, 0] } } },
    RESTRICTION_OC_LIST: [],
  };
  const candidate = makeSnapshot([
    makeOc('Alpha', { labels: ['Muscle', 'Driver'], difficulty: 3 }),
    makeOc('Beta', { labels: ['Hacker'] }),
  ]);
  candidate.meta = { fetched: true };
  candidate.organizedcrimes[0].description = '完整官方描述';
  candidate.organizedcrimes[0].custom_extra = { keep: [1, 2, 3] };

  const validated = validateTornResponse(candidate);
  assert.deepEqual(validated.errors, []);

  const initial = createEditorState(policy, baseline);
  const applied = applySnapshot(initial, validated.snapshot);
  assert.equal(applied.snapshotRefreshed, true);
  assert.deepEqual(applied.snapshot, candidate);
  assert.deepEqual(applied.baselineSnapshot, baseline);

  const bundle = buildPendingFile(applied, { exportedAt: '2027-01-02T03:04:05.000Z' });
  assert.deepEqual(Object.keys(bundle), ['formatVersion', 'exportedAt', 'policy', 'snapshot']);
  assert.deepEqual(bundle.snapshot, candidate);
  assert.equal(bundle.snapshot.meta.fetched, true);
  assert.deepEqual(bundle.snapshot.organizedcrimes[0].custom_extra, { keep: [1, 2, 3] });
  const text = serializePendingFile(bundle);
  assert.equal(text.includes('apiKey'), false);
  assert.equal(text.includes('torn-key'), false);
  assert.equal(text.endsWith('\n'), true);
  assert.deepEqual(JSON.parse(text).snapshot, candidate);

  const restored = resetSnapshot(applied);
  assert.equal(restored.snapshotRefreshed, false);
  assert.deepEqual(restored.snapshot, baseline);
  assert.deepEqual(applied.snapshot, candidate);
});
