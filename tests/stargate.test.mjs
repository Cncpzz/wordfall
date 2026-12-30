// 云层星光门槛测试：解锁第 N 章需累计总星 ≥ 8 × (N − 1)
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || undefined;
const { STAR_GATE_STEP } = await import('../js/config.js');
const {
  state, starsRequiredForChapter, chapterGateStatus, clearedRun,
  resolveClear, totalStars
} = await import('../js/store.js');

test('星光门槛数值：第 2–6 章依次需累计 8 / 16 / 24 / 32 / 40 星', () => {
  assert.equal(STAR_GATE_STEP, 8);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map(starsRequiredForChapter),
    [0, 8, 16, 24, 32, 40]
  );
  assert.equal(starsRequiredForChapter(0), 0);
  assert.equal(starsRequiredForChapter('abc'), 0);
  assert.deepEqual(chapterGateStatus(2, 5), { chapter: 2, need: 8, have: 5, met: false, missing: 3 });
  assert.deepEqual(chapterGateStatus(2, 8), { chapter: 2, need: 8, have: 8, met: true, missing: 0 });
  assert.deepEqual(chapterGateStatus(2, 20), { chapter: 2, need: 8, have: 20, met: true, missing: 0 });
});

test('通关章末关但星光不足：云层不散，进度停在章末并返回缺口', () => {
  const blocked = resolveClear({
    playedLevel: 5, currentLevel: 5, unlocked: 5, correct: 10, starsAfter: 5, clearedThrough: 5
  });
  assert.deepEqual(blocked, {
    stars: 3, passed: true,
    nextUnlocked: 5, nextCurrentLevel: 5, advanced: false,
    openedChapter: 0,
    starBlocked: { chapter: 2, need: 8, have: 5, missing: 3 }
  });
  // 差 1★ 也不行
  const short = resolveClear({
    playedLevel: 5, currentLevel: 5, unlocked: 5, correct: 1, starsAfter: 7, clearedThrough: 5
  });
  assert.equal(short.passed, true);
  assert.equal(short.nextUnlocked, 5);
  assert.deepEqual(short.starBlocked, { chapter: 2, need: 8, have: 7, missing: 1 });
});

test('累计星刚好达标：跨章解锁下一章第 1 阶并触发开章', () => {
  const opened = resolveClear({
    playedLevel: 5, currentLevel: 5, unlocked: 5, correct: 10, starsAfter: 8, clearedThrough: 5
  });
  assert.deepEqual(opened, {
    stars: 3, passed: true,
    nextUnlocked: 6, nextCurrentLevel: 6, advanced: true,
    openedChapter: 2, starBlocked: null
  });
});

test('章内推进不受星门槛限制；第 6 章同样需要累计 40 星', () => {
  // 第 2 章第 1 阶（第 6 关）→ 第 7 关：章内只要求上一关通过
  const within = resolveClear({
    playedLevel: 6, currentLevel: 6, unlocked: 6, correct: 1, starsAfter: 8, clearedThrough: 6
  });
  assert.equal(within.nextUnlocked, 7);
  assert.equal(within.openedChapter, 0);
  assert.equal(within.starBlocked, null);

  // 第 5 章末（第 25 关）→ 第 6 章：差 1 星被拦
  const blocked = resolveClear({
    playedLevel: 25, currentLevel: 25, unlocked: 25, correct: 10, starsAfter: 39, clearedThrough: 25
  });
  assert.equal(blocked.nextUnlocked, 25);
  assert.deepEqual(blocked.starBlocked, { chapter: 6, need: 40, have: 39, missing: 1 });
  // 40 星放行
  const opened = resolveClear({
    playedLevel: 25, currentLevel: 25, unlocked: 25, correct: 10, starsAfter: 40, clearedThrough: 25
  });
  assert.equal(opened.nextUnlocked, 26);
  assert.equal(opened.nextCurrentLevel, 26);
  assert.equal(opened.openedChapter, 6);
});

test('卡在云层时重玩旧关补星：星够的那次结算立刻放行（从当前台阶爬升）', () => {
  const stillShort = resolveClear({
    playedLevel: 2, currentLevel: 5, unlocked: 5, correct: 6, starsAfter: 7, clearedThrough: 5
  });
  assert.equal(stillShort.passed, true);
  assert.equal(stillShort.nextUnlocked, 5);
  assert.equal(stillShort.nextCurrentLevel, 5);
  assert.equal(stillShort.advanced, false);
  assert.deepEqual(stillShort.starBlocked, { chapter: 2, need: 8, have: 7, missing: 1 });

  const opened = resolveClear({
    playedLevel: 2, currentLevel: 5, unlocked: 5, correct: 6, starsAfter: 8, clearedThrough: 5
  });
  assert.equal(opened.nextUnlocked, 6);
  assert.equal(opened.nextCurrentLevel, 6);
  assert.equal(opened.advanced, true);
  assert.equal(opened.openedChapter, 2);
  assert.equal(opened.starBlocked, null);
});

test('老存档已解锁不回收：星少也不把已开的章节锁回去', () => {
  const stale = resolveClear({
    playedLevel: 3, currentLevel: 11, unlocked: 11, correct: 10, starsAfter: 6, clearedThrough: 10
  });
  assert.equal(stale.nextUnlocked, 11);
  assert.equal(stale.nextCurrentLevel, 11);
  assert.equal(stale.advanced, false);
  assert.equal(stale.starBlocked, null);
  // 已解锁到第 3 章（11 关）后再通关第 11 关：章内照常推进到第 12 关
  const next = resolveClear({
    playedLevel: 11, currentLevel: 11, unlocked: 11, correct: 1, starsAfter: 6, clearedThrough: 11
  });
  assert.equal(next.nextUnlocked, 12);
  assert.equal(next.openedChapter, 0);
});

test('0 题不通过：即使处于云层缺口也不产生 starBlocked', () => {
  const failed = resolveClear({
    playedLevel: 5, currentLevel: 5, unlocked: 5, correct: 0, starsAfter: 4, clearedThrough: 4
  });
  assert.equal(failed.passed, false);
  assert.equal(failed.nextUnlocked, 5);
  assert.equal(failed.nextCurrentLevel, 5);
  assert.equal(failed.starBlocked, null);
});

test('状态辅助：连续通过关数、总星数与章节门槛联动', () => {
  state.levels = {
    1: { stars: 3, bestCorrect: 10, clearedAt: 1 },
    2: { stars: 2, bestCorrect: 7, clearedAt: 2 },
    3: { stars: 1, bestCorrect: 3, clearedAt: 3 }
  };
  assert.equal(clearedRun(), 3);
  assert.equal(totalStars(), 6);
  assert.deepEqual(chapterGateStatus(2), { chapter: 2, need: 8, have: 6, met: false, missing: 2 });

  state.levels['4'] = { stars: 2, bestCorrect: 8, clearedAt: 4 };
  state.levels['5'] = { stars: 0, bestCorrect: 0, clearedAt: 0 };
  assert.equal(clearedRun(), 4);
  assert.equal(totalStars(), 8);
  assert.equal(chapterGateStatus(2).met, true);

  // 中间有缺档：连续通过只算到第 1 关，但总星数照常统计
  state.levels = {
    1: { stars: 3, bestCorrect: 10, clearedAt: 1 },
    3: { stars: 3, bestCorrect: 10, clearedAt: 3 }
  };
  assert.equal(clearedRun(), 1);
  assert.equal(totalStars(), 6);
  state.levels = {};
  assert.equal(clearedRun(), 0);
  assert.equal(totalStars(), 0);
});
