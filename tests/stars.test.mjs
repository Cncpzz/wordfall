import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('../vocab-data.js');
await import('../gloss-data.js');
const { state, starsForCorrect, recordLevelResult, levelRecord, totalStars, clearedLevels, resolveClear } = await import('../js/store.js');
const { MAX_STARS } = await import('../js/config.js');

test('星级规则：0 题不通过，1–5 题 1★，6–8 题 2★，9–10 题 3★', () => {
  assert.equal(starsForCorrect(0), 0);
  assert.equal(starsForCorrect(-3), 0);
  assert.equal(starsForCorrect('abc'), 0);
  for (const n of [1, 2, 3, 4, 5]) assert.equal(starsForCorrect(n), 1, `${n} 题应为 1★`);
  for (const n of [6, 7, 8]) assert.equal(starsForCorrect(n), 2, `${n} 题应为 2★`);
  for (const n of [9, 10]) assert.equal(starsForCorrect(n), 3, `${n} 题应为 3★`);
  assert.equal(starsForCorrect(99), 3);
  assert.equal(starsForCorrect('7'), 2);
});

test('单关成绩：保留最高星数与最佳答对数，失败不覆盖历史成绩', () => {
  state.levels = {};
  let result = recordLevelResult(1, 6);
  assert.equal(result.passed, true);
  assert.equal(result.stars, 2);
  assert.deepEqual(levelRecord(1), { stars: 2, bestCorrect: 6, clearedAt: result.record.clearedAt });
  assert.ok(result.record.clearedAt > 0);

  // 重打低分：星数与最佳成绩不回退
  result = recordLevelResult(1, 3);
  assert.equal(result.passed, true);
  assert.equal(levelRecord(1).stars, 2);
  assert.equal(levelRecord(1).bestCorrect, 6);
  // 重打满分：升到 3★
  result = recordLevelResult(1, 10);
  assert.equal(levelRecord(1).stars, 3);
  assert.equal(levelRecord(1).bestCorrect, 10);

  // 0 题：不通过，不创建记录
  result = recordLevelResult(2, 0);
  assert.equal(result.passed, false);
  assert.equal(result.stars, 0);
  assert.equal(levelRecord(2), null);
});

test('总星数与通过关数统计', () => {
  state.levels = {};
  assert.equal(totalStars(), 0);
  assert.equal(clearedLevels(), 0);
  recordLevelResult(1, 10);
  recordLevelResult(2, 5);
  recordLevelResult(3, 7);
  assert.equal(totalStars(), 3 + 1 + 2);
  assert.equal(clearedLevels(), 3);
  assert.equal(MAX_STARS, 90);
});

test('通关推进：进度指针只前进，重玩已通过的低关卡不会把当前关卡拉回去', () => {
  const idle = { openedChapter: 0, starBlocked: null };
  // 正常推进：第 1 关满分 → 解锁并指向第 2 关
  assert.deepEqual(
    resolveClear({ playedLevel: 1, currentLevel: 1, unlocked: 1, correct: 10 }),
    { stars: 3, passed: true, nextUnlocked: 2, nextCurrentLevel: 2, advanced: true, ...idle }
  );
  // 重玩旧关（已到第 11 关，重打第 3 关）：解锁与指针都不动
  assert.deepEqual(
    resolveClear({ playedLevel: 3, currentLevel: 11, unlocked: 11, correct: 10 }),
    { stars: 3, passed: true, nextUnlocked: 11, nextCurrentLevel: 11, advanced: false, ...idle }
  );
  // 在指针处压线通过（只对 1 题）：1★ 也推进（章内不设星门槛）
  assert.deepEqual(
    resolveClear({ playedLevel: 11, currentLevel: 11, unlocked: 11, correct: 1 }),
    { stars: 1, passed: true, nextUnlocked: 12, nextCurrentLevel: 12, advanced: true, ...idle }
  );
  // 0 题不通过：解锁与指针都不动
  assert.deepEqual(
    resolveClear({ playedLevel: 11, currentLevel: 11, unlocked: 12, correct: 0 }),
    { stars: 0, passed: false, nextUnlocked: 12, nextCurrentLevel: 11, advanced: false, ...idle }
  );
  // 第 30 关封顶：不再前进，也不越界
  assert.deepEqual(
    resolveClear({ playedLevel: 30, currentLevel: 30, unlocked: 30, correct: 10 }),
    { stars: 3, passed: true, nextUnlocked: 30, nextCurrentLevel: 30, advanced: false, ...idle }
  );
  // 脏输入按第 1 关兜底
  assert.deepEqual(
    resolveClear({ playedLevel: 'abc', currentLevel: 1, unlocked: 1, correct: 6 }),
    { stars: 2, passed: true, nextUnlocked: 2, nextCurrentLevel: 2, advanced: true, ...idle }
  );
});
