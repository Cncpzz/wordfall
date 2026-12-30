import test from 'node:test';
import assert from 'node:assert/strict';

const { sanitizeCampaign, loadCampaign, saveCampaign, buildPayload } = await import('../js/storage.js');

function memStorage(initial = {}, failWhen = null) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (failWhen && failWhen(key, value, map)) {
        const error = new Error('quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
      map.set(key, String(value));
    },
    removeItem: key => map.delete(key),
    dump: () => Object.fromEntries(map)
  };
}

function sampleState(overrides = {}) {
  return {
    level: 3,
    currentLevel: 3,
    unlocked: 4,
    role: 2,
    wrongWords: ['school', 'city'],
    seenWords: new Set(['school', 'city', 'years']),
    wrongAttempts: { school: 2 },
    correctStreak: 5,
    mastery: { school: { level: 2, wrongCount: 2, correctStreak: 1, lastAnsweredAt: 1000, nextReviewAt: 2000, mastered: false } },
    levels: {
      1: { stars: 3, bestCorrect: 10, clearedAt: 111 },
      2: { stars: 1, bestCorrect: 2, clearedAt: 222 }
    },
    ...overrides
  };
}

test('脏数据规范化：字段类型、范围、去重', () => {
  const cleaned = sanitizeCampaign({
    level: 'abc', unlocked: 99, role: -3,
    wrongWords: 'not-array',
    seenWords: ['A', 'a', null, 'b'],
    wrongAttempts: { A: '3', x: -2, '': 5 },
    mastery: { Word: { level: 99, wrongCount: -5, mastered: 1 }, bad: null }
  });
  assert.equal(cleaned.version, 3);
  assert.equal(cleaned.level, 1);
  assert.equal(cleaned.unlocked, 30);
  assert.equal(cleaned.role, 1);
  assert.deepEqual(cleaned.wrongWords, []);
  assert.deepEqual(cleaned.seenWords, ['a', 'b']);
  assert.deepEqual(cleaned.wrongAttempts, { a: 3, x: 0 });
  assert.equal(cleaned.mastery.word.level, 6);
  assert.equal(cleaned.mastery.word.wrongCount, 0);
  assert.equal(cleaned.mastery.word.mastered, true);
  assert.equal(cleaned.mastery.bad, undefined);
  // 旧式存档（无 levels 字段）按已解锁进度补 1★
  assert.equal(Object.keys(cleaned.levels).length, 30);
  assert.deepEqual(cleaned.levels['1'], { stars: 1, bestCorrect: 0, clearedAt: 0 });
  assert.deepEqual(cleaned.levels['30'], { stars: 1, bestCorrect: 0, clearedAt: 0 });
});

test('v3 关卡记录校验：越界、脏值丢弃，键按关卡升序', () => {
  const cleaned = sanitizeCampaign({
    version: 3, level: 4, unlocked: 5, levels: {
      5: { stars: 2, bestCorrect: 7, clearedAt: 500 },
      1: { stars: 99, bestCorrect: -4, clearedAt: 'x' },
      '2': { stars: 'bad', bestCorrect: 'bad' },
      x: { stars: 3, bestCorrect: 10 },
      31: { stars: 3, bestCorrect: 10 },
      4: null
    }
  });
  assert.deepEqual(Object.keys(cleaned.levels), ['1', '5']);
  assert.deepEqual(cleaned.levels['1'], { stars: 3, bestCorrect: 0, clearedAt: 0 });
  assert.deepEqual(cleaned.levels['5'], { stars: 2, bestCorrect: 7, clearedAt: 500 });
});

test('旧版无 version 存档可直接迁移读取', () => {
  const legacy = JSON.stringify({ level: 5, unlocked: 5, role: 1, wrongWords: ['city'], seenWords: ['city'], mastery: { city: { level: 1 } } });
  const store = memStorage({ 'wordfall-campaign': legacy });
  const { data, warning } = loadCampaign(store);
  assert.equal(warning, null);
  assert.equal(data.version, 3);
  assert.equal(data.level, 5);
  assert.deepEqual(data.wrongWords, ['city']);
  assert.equal(data.mastery.city.level, 1);
  // unlocked=5 的旧玩家：第 1–4 关视为已通过补 1★，第 5 关（当前关）不补
  assert.deepEqual(Object.keys(data.levels), ['1', '2', '3', '4']);
  for (const key of ['1', '2', '3', '4']) assert.equal(data.levels[key].stars, 1);
});

test('旧存档 unlocked=30：1–29 与第 30 关都补 1★；新玩家 unlocked=1 不补', () => {
  const veteran = sanitizeCampaign({ level: 30, unlocked: 30, role: 8 });
  assert.equal(Object.keys(veteran.levels).length, 30);
  assert.equal(veteran.levels['30'].stars, 1);
  const fresh = sanitizeCampaign({ version: 3, level: 1, unlocked: 1, levels: {} });
  assert.deepEqual(fresh.levels, {});
});

test('损坏 JSON：不抛异常、备份原文、重置存档并给出 warning', () => {
  const store = memStorage({ 'wordfall-campaign': '{broken json' });
  const { data, warning } = loadCampaign(store);
  assert.equal(data, null);
  assert.equal(warning, 'corrupt');
  assert.equal(store.getItem('wordfall-campaign'), null);
  assert.equal(store.getItem('wordfall-campaign:corrupt'), '{broken json');
});

test('存储不可用时返回 unavailable 且写入标记 failed', () => {
  assert.deepEqual(loadCampaign(null), { data: null, warning: 'unavailable' });
  const result = saveCampaign(sampleState(), null);
  assert.equal(result.status, 'failed');
});

test('正常写入后可完整读回，payload 带版本号与关卡记录', () => {
  const store = memStorage();
  const result = saveCampaign(sampleState(), store);
  assert.equal(result.status, 'ok');
  const raw = JSON.parse(store.getItem('wordfall-campaign'));
  assert.equal(raw.version, 3);
  assert.deepEqual(raw.seenWords, ['school', 'city', 'years']);
  assert.deepEqual(raw.levels['1'], { stars: 3, bestCorrect: 10, clearedAt: 111 });
  const { data } = loadCampaign(store);
  assert.equal(data.unlocked, 4);
  assert.deepEqual(data.wrongWords, ['school', 'city']);
  assert.equal(data.levels['2'].stars, 1);
});

test('配额不足时先丢弃 seenWords 降级保存', () => {
  const state = sampleState({ seenWords: new Set(Array.from({ length: 300 }, (_, i) => `word${i}`)) });
  const full = buildPayload(state);
  const baseline = buildPayload(state, { includeSeenWords: false });
  assert.equal(full.seenWords.length, 300);
  const threshold = JSON.stringify(baseline).length + 50;
  assert.ok(JSON.stringify(full).length > threshold);
  const store = memStorage({}, (key, value) => value.length > threshold);
  const result = saveCampaign(state, store);
  assert.deepEqual(result, { status: 'trimmed', reason: 'quota-seen-words' });
  const raw = JSON.parse(store.getItem('wordfall-campaign'));
  assert.equal(raw.seenWords, undefined);
  assert.equal(raw.level, 3);
  assert.equal(raw.levels['1'].stars, 3);
});

test('进度指针持久化：重玩旧关时 level 写 currentLevel，而不是正在游玩的关卡', () => {
  const store = memStorage();
  // 已推进到第 9 关，但正在重玩第 3 关
  const state = sampleState({ level: 3, currentLevel: 9, unlocked: 9 });
  saveCampaign(state, store);
  const raw = JSON.parse(store.getItem('wordfall-campaign'));
  assert.equal(raw.level, 9);
  assert.equal(raw.unlocked, 9);
  // 兼容旧调用方：没有 currentLevel 时退回 level
  const legacy = buildPayload(sampleState({ level: 5, currentLevel: undefined, unlocked: 6 }));
  assert.equal(legacy.level, 5);
});

test('严重配额不足时退到最小进度存档（保留星级与错词），仍失败则返回 failed', () => {
  const state = sampleState();
  // 先探测三级写入各自会产生的负载长度：完整 → 去掉 seenWords → 最小进度
  const probe = () => {
    const lengths = [];
    const spy = memStorage({}, (key, value) => { lengths.push(value.length); return true; });
    saveCampaign(state, spy);
    return lengths;
  };
  const [fullLen, trimmedLen, minimalLen] = probe();
  assert.ok(fullLen > trimmedLen && trimmedLen > minimalLen);

  // 只放得下最小进度存档
  const tiny = memStorage({}, (key, value) => value.length > minimalLen);
  const trimmed = saveCampaign(state, tiny);
  assert.deepEqual(trimmed, { status: 'trimmed', reason: 'quota-minimal' });
  const minimal = JSON.parse(tiny.getItem('wordfall-campaign'));
  assert.deepEqual(Object.keys(minimal).sort(), ['level', 'levels', 'role', 'unlocked', 'version', 'wrongWords']);
  assert.equal(minimal.level, 3);
  assert.deepEqual(minimal.wrongWords, ['school', 'city']);
  assert.deepEqual(minimal.levels['1'], { stars: 3, bestCorrect: 10, clearedAt: 111 });
  assert.equal(minimal.levels['2'].stars, 1);
  assert.equal(minimal.mastery, undefined);
  assert.equal(minimal.seenWords, undefined);
  // 读回后星级不丢
  const { data } = loadCampaign(tiny);
  assert.equal(data.unlocked, 4);
  assert.equal(data.levels['1'].stars, 3);
  assert.deepEqual(data.wrongWords, ['school', 'city']);

  // 连最小进度都放不下 → failed
  const broken = memStorage({}, () => true);
  const failed = saveCampaign(state, broken);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.reason, 'QuotaExceededError');
});
