import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('../vocab-data.js');
await import('../gloss-data.js');
const data = await import('../js/data.js');
const quiz = await import('../js/quiz.js');
const { state } = await import('../js/store.js');

const { wordLevel, normalizeWord } = data;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resetPlay(level) {
  state.level = level;
  state.used = new Set();
  state.seenWords = new Set();
  state.mastery = {};
  state.levelReviewCount = 0;
}

test('目标难度档按章阶梯：章内一致，跨云层抬升，不再在第 6 关退回档 1', () => {
  for (const lv of [1, 2, 3, 4, 5]) assert.equal(quiz.targetForLevel(lv), 1, `第 ${lv} 关应属第 1 章档 1.0`);
  for (const lv of [6, 7, 10]) assert.equal(quiz.targetForLevel(lv), 1.75, `第 ${lv} 关应属第 2 章档 1.75`);
  for (const lv of [11, 15]) assert.equal(quiz.targetForLevel(lv), 2.5);
  for (const lv of [16, 20]) assert.equal(quiz.targetForLevel(lv), 3.25);
  for (const lv of [21, 25]) assert.equal(quiz.targetForLevel(lv), 4);
  for (const lv of [26, 30]) assert.equal(quiz.targetForLevel(lv), 5);
  // 跨章单调上升，章内不变
  for (let lv = 2; lv <= 30; lv++) {
    assert.ok(quiz.targetForLevel(lv) >= quiz.targetForLevel(lv - 1), `第 ${lv} 关目标档不应回落`);
    if (lv % 5 !== 1) assert.equal(quiz.targetForLevel(lv), quiz.targetForLevel(lv - 1), `第 ${lv} 关与前一关同章应同档`);
  }
  // 每一章的起点都不比上一章的终点低，且每过一层云至少抬升一次
  assert.ok(quiz.targetForLevel(6) > quiz.targetForLevel(5));
  assert.ok(quiz.targetForLevel(11) > quiz.targetForLevel(10));
  assert.ok(quiz.targetForLevel(16) > quiz.targetForLevel(15));
  assert.ok(quiz.targetForLevel(21) > quiz.targetForLevel(20));
  assert.ok(quiz.targetForLevel(26) > quiz.targetForLevel(25));
  // 脏输入兜底
  assert.equal(quiz.targetForLevel(0), 1);
  assert.equal(quiz.targetForLevel(-5), 1);
  assert.equal(quiz.targetForLevel(999), 5);
  assert.equal(quiz.targetForLevel(undefined), 1);
});

test('档权曲线：整数目标 75/12.5/12.5，边缘档 86/14，档差永不超过 1', () => {
  const share = target => {
    const w = quiz.bandWeights(target);
    const sum = w.reduce((a, b) => a + b, 0);
    return w.map(x => x / sum);
  };
  // 档 3：L2/L3/L4 = 12.5 / 75 / 12.5
  const mid = share(3);
  assert.ok(Math.abs(mid[1] - 0.125) < 1e-9 && Math.abs(mid[2] - 0.75) < 1e-9 && Math.abs(mid[3] - 0.125) < 1e-9);
  assert.equal(mid[0], 0);
  assert.equal(mid[4], 0);
  // 档 1：L1/L2 = 85.7 / 14.3
  const low = share(1);
  assert.ok(Math.abs(low[0] - 1 / 1.1666666667) < 1e-6);
  assert.equal(low[2], 0);
  assert.equal(low[3], 0);
  assert.equal(low[4], 0);
  // 档 5：L4/L5 = 14.3 / 85.7
  const high = share(5);
  assert.ok(Math.abs(high[4] - 0.857142857) < 1e-6);
  assert.equal(high[2], 0);
  assert.equal(high[1], 0);
  assert.equal(high[0], 0);
  // 分数目标：2.5 → L2/L3 各 50%
  const half = share(2.5);
  assert.ok(Math.abs(half[1] - 0.5) < 1e-9 && Math.abs(half[2] - 0.5) < 1e-9);
  assert.equal(half[0], 0);
  assert.equal(half[3], 0);
  // 所有章节目标档：非零权重的档位与目标档差 ≤ 1
  for (let lv = 1; lv <= 30; lv++) {
    const target = quiz.targetForLevel(lv);
    const w = quiz.bandWeights(target);
    w.forEach((weight, index) => {
      if (weight > 0) assert.ok(Math.abs((index + 1) - target) <= 1 + 1e-9, `第 ${lv} 关出现档差 > 1 的档 ${index + 1}`);
    });
  }
});

test('pickBand：按权重挑档、只在有候选的档里挑、无可用档返回 null', () => {
  const w = quiz.bandWeights(3); // 档 2 / 3 / 4 = 1/6、1、1/6
  assert.equal(quiz.pickBand(w, [1, 2, 3, 4, 5], () => 0), 2);
  assert.equal(quiz.pickBand(w, [1, 2, 3, 4, 5], () => 0.5), 3);
  assert.equal(quiz.pickBand(w, [1, 2, 3, 4, 5], () => 0.999), 4);
  assert.equal(quiz.pickBand(w, [2], () => 0.999), 2, '其余候选档被抽空时应落在仍可用的档');
  assert.equal(quiz.pickBand(w, [1, 5]), null, '只有零权重档有候选时返回 null');
  assert.equal(quiz.pickBand(w, []), null);
});

function sampleDistribution(level, n, seed = 20261230) {
  const rand = mulberry32(seed);
  const target = quiz.targetForLevel(level);
  const counts = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    // 每次抽取前清空 used/seen，保证每道题都是「关卡开头」的满池条件
    resetPlay(level);
    const q = quiz.sourceWord(rand);
    const band = wordLevel.get(normalizeWord(q.w));
    assert.ok(band >= 1 && band <= 5, `可能抽到了非词库词: ${q.w}`);
    assert.ok(Math.abs(band - target) <= 1 + 1e-9, `第 ${level} 关抽到档差 > 1 的词 ${q.w}（档 ${band}）`);
    counts[band]++;
  }
  return counts.map(c => c / n);
}

test('两步抽词：章节目标的实际档位分布符合 75/12.5/12.5 与边缘 86/14', () => {
  const tol = 0.04;
  const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < tol, `${label}: 实际 ${(actual * 100).toFixed(1)}% 期望 ${(expected * 100).toFixed(1)}%`);

  // 第 1 章（target 1.0）：L1 ≈ 85.7%，L2 ≈ 14.3%，绝不出 L3–L5
  let d = sampleDistribution(1, 1600);
  near(d[1], 0.857, '第 1 章 L1');
  near(d[2], 0.143, '第 1 章 L2');
  assert.equal(d[3] + d[4] + d[5], 0);

  // 第 3 章（target 2.5）：L2 / L3 各 ≈ 50%，无 L1 / L4 / L5
  d = sampleDistribution(13, 1600);
  near(d[2], 0.5, '第 3 章 L2');
  near(d[3], 0.5, '第 3 章 L3');
  assert.equal(d[1] + d[4] + d[5], 0);

  // 第 5 章（target 4.0）：L3 / L4 / L5 = 12.5 / 75 / 12.5
  d = sampleDistribution(22, 1600);
  near(d[3], 0.125, '第 5 章 L3');
  near(d[4], 0.75, '第 5 章 L4');
  near(d[5], 0.125, '第 5 章 L5');
  assert.equal(d[1] + d[2], 0);

  // 第 6 章（target 5.0）：L5 ≈ 85.7%，L4 ≈ 14.3%，其余为 0
  d = sampleDistribution(30, 1600);
  near(d[5], 0.857, '第 6 章 L5');
  near(d[4], 0.143, '第 6 章 L4');
  assert.equal(d[1] + d[2] + d[3], 0);
});

test('两步抽词：邻档被抽空时权重在剩余可用档内归一，不越档硬凑', () => {
  const poolL1 = data.pool.filter(([w, l]) => l === 1).map(([w]) => normalizeWord(w));
  state.level = 1; // target 1.0 → 只允许 L1 / L2
  state.mastery = {};
  state.seenWords = new Set(poolL1);
  const rand = mulberry32(7);
  for (let i = 0; i < 60; i++) {
    state.used = new Set();
    const q = quiz.sourceWord(rand);
    assert.equal(wordLevel.get(q.w), 2, `L1 被抽空后应全出 L2，实际 ${q.w}（档 ${wordLevel.get(q.w)}）`);
  }

  // ±1 档全空、只剩 L5 词：退到离目标档最近的可用档，而不是报错
  const notL5 = data.pool.filter(([w, l]) => l !== 5).map(([w]) => normalizeWord(w));
  state.level = 1;
  state.seenWords = new Set(notL5);
  state.used = new Set();
  const q = quiz.sourceWord(mulberry32(11));
  assert.equal(wordLevel.get(q.w), 5);
});

test('到期复习词：只在目标档 ±1 内优先，每关最多 2 个且同词不重复', () => {
  const dueL1 = data.pool.filter(([w, l]) => l === 1 && data.glosses[w]).slice(0, 3).map(([w]) => w);
  const dueL5 = data.pool.filter(([w, l]) => l === 5 && data.glosses[w]).slice(0, 3).map(([w]) => w);
  const dueL1Top = data.pool.find(([w, l]) => l === 1 && data.glosses[w]);
  const dueL5Top = data.pool.find(([w, l]) => l === 5 && data.glosses[w]);
  assert.equal(dueL1.length, 3);
  assert.equal(dueL5.length, 3);
  const now = Date.now();
  const makeDue = words => Object.fromEntries(words.map(w => [w, { nextReviewAt: now - 1000 }]));
  const rand = mulberry32(3);
  const seen = new Set([...dueL1, ...dueL5]);

  // 第 1 关（target 1.0，允许 L1/L2）：前两题优先抽 L1 到期词，之后回到正常抽词；L5 到期词不插入
  state.level = 1;
  for (let round = 0; round < 6; round++) {
    state.mastery = makeDue([...dueL1, ...dueL5]);
    state.used = new Set();
    state.seenWords = new Set(seen);
    state.levelReviewCount = 0;
    const a = quiz.sourceWord(rand);
    const b = quiz.sourceWord(rand);
    assert.ok(dueL1.includes(a.w), `第 1 关第 1 题应优先复习 ±1 档到期词，实际抽到 ${a.w}`);
    assert.ok(dueL1.includes(b.w), `第 1 关第 2 题应优先复习 ±1 档到期词，实际抽到 ${b.w}`);
    assert.notEqual(a.w, b.w, '同一关同一到期词不应重复出现');
    for (let i = 0; i < 6; i++) {
      const q = quiz.sourceWord(rand);
      assert.ok(!dueL5.includes(q.w), '第 1 关不应被 L5 到期词顶掉');
      assert.ok(!dueL1.includes(q.w), '同一关已出过的到期词不应重复出现');
      assert.ok([1, 2].includes(wordLevel.get(q.w)), `到期配额用完后应回到第 1 关正常档位，实际 ${q.w}`);
    }
  }

  // 第 30 关（target 5.0，允许 L4/L5）：反过来只有 L5 的到期词生效
  state.level = 30;
  state.mastery = makeDue([...dueL1, ...dueL5]);
  state.used = new Set();
  state.seenWords = new Set(seen);
  state.levelReviewCount = 0;
  const a30 = quiz.sourceWord(rand);
  const b30 = quiz.sourceWord(rand);
  assert.ok(dueL5.includes(a30.w), `第 30 关第 1 题应优先复习 ±1 档到期词，实际抽到 ${a30.w}`);
  assert.ok(dueL5.includes(b30.w), `第 30 关第 2 题应优先复习 ±1 档到期词，实际抽到 ${b30.w}`);
  assert.notEqual(a30.w, b30.w);
  for (let i = 0; i < 6; i++) {
    const q = quiz.sourceWord(rand);
    assert.ok(!dueL1.includes(q.w), '第 30 关不应被 L1 到期词顶掉');
    assert.ok(!dueL5.includes(q.w), '同一关已出过的到期词不应重复出现');
    assert.ok([4, 5].includes(wordLevel.get(q.w)), `到期配额用完后应回到第 30 关正常档位，实际 ${q.w}`);
  }

  // 越档到期词不会因为「到期」就无视权重被抽出来
  state.level = 30;
  state.mastery = makeDue([dueL1Top[0]]);
  state.levelReviewCount = 0;
  for (let i = 0; i < 30; i++) {
    state.used = new Set();
    state.seenWords = new Set(seen);
    const q = quiz.sourceWord(rand);
    assert.notEqual(q.w, dueL1Top[0], '第 30 关不应抽出 L1 到期词');
  }
  assert.ok(dueL5Top);
});
