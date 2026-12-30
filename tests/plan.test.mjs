import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('../vocab-data.js');
await import('../gloss-data.js');
const data = await import('../js/data.js');
const quiz = await import('../js/quiz.js');
const { state } = await import('../js/store.js');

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

const CHAPTER_SPELL = [1, 1, 2, 2, 3, 3];
const POOL_MODES = new Set(['meaning', 'translate', 'spell']);
const RICH_SLOT_MODES = new Set(['meaning', 'translate', 'scene', 'synonym']);
const chapterOf = level => Math.floor((level - 1) / 5) + 1;

test('题型配额：每关恒 10 题，拼写数严格按章 1/1/2/2/3/3，第 2 章起固定 1 个精讲题位', () => {
  for (let lv = 1; lv <= 30; lv++) {
    const ch = chapterOf(lv);
    const spellQuota = CHAPTER_SPELL[ch - 1];
    const hasRich = ch >= 2;
    for (let t = 0; t < 60; t++) {
      const plan = quiz.buildModePlan(lv, mulberry32(lv * 1000 + t));
      assert.equal(plan.length, 10, `第 ${lv} 关题位应为 10 个`);
      const spells = plan.filter(slot => slot.mode === 'spell').length;
      assert.equal(spells, spellQuota, `第 ${lv} 关拼写题应为 ${spellQuota} 道，实际 ${spells}`);
      const richSlots = plan.filter(slot => slot.source === 'rich');
      assert.equal(richSlots.length, hasRich ? 1 : 0, `第 ${lv} 关精讲题位数量错误`);
      for (const slot of plan) {
        assert.ok(slot.source === 'pool' || slot.source === 'rich', `非法题位来源 ${slot.source}`);
        if (slot.source === 'rich') {
          assert.ok(RICH_SLOT_MODES.has(slot.mode), `精讲题位不应出 ${slot.mode}`);
          assert.notEqual(slot.mode, 'spell', '精讲题位不出拼写，否则拼写数会波动');
        } else {
          assert.ok(POOL_MODES.has(slot.mode), `普通题位出现未知题型 ${slot.mode}`);
        }
      }
      const choice = plan.filter(slot => slot.source === 'pool' && slot.mode !== 'spell');
      assert.equal(choice.length, 10 - spellQuota - (hasRich ? 1 : 0));
      assert.ok(choice.every(slot => slot.mode === 'meaning' || slot.mode === 'translate'), '选择题位只应出现 meaning / translate');
    }
  }

  // 第 1 章没有精讲题；第 2–6 章每关都有；精讲题四种题型都能出现
  for (let lv = 1; lv <= 5; lv++) {
    const plan = quiz.buildModePlan(lv, mulberry32(lv));
    assert.equal(plan.filter(slot => slot.source === 'rich').length, 0, `第 ${lv} 关不应有精讲题位`);
  }
  for (let lv = 6; lv <= 30; lv++) {
    const modes = new Set();
    for (let t = 0; t < 80; t++) {
      const plan = quiz.buildModePlan(lv, mulberry32(lv * 77 + t));
      const slot = plan.find(s => s.source === 'rich');
      modes.add(slot.mode);
    }
    assert.deepEqual([...modes].sort(), ['meaning', 'scene', 'synonym', 'translate'], `第 ${lv} 关精讲题位题型覆盖不全`);
  }
});

test('每局洗牌：同一关重复生成时题位顺序与拼写位置都会变，但拼写数量不变', () => {
  const sequences = new Set();
  const spellPositions = new Set();
  let meaningTotal = 0;
  for (let t = 0; t < 100; t++) {
    const plan = quiz.buildModePlan(3, mulberry32(100 + t)); // 第 1 章：1 道拼写 + 9 道选择题
    sequences.add(plan.map(slot => slot.mode).join(','));
    spellPositions.add(plan.findIndex(slot => slot.mode === 'spell'));
    meaningTotal += plan.filter(slot => slot.mode === 'meaning').length;
    // 每局都必须满足同样的配额
    assert.equal(plan.filter(slot => slot.mode === 'spell').length, 1);
  }
  assert.ok(spellPositions.size >= 8, `拼写位置应随每局变化，实际只出现 ${spellPositions.size} 个位置`);
  assert.ok(spellPositions.size <= 10);
  assert.ok(sequences.size >= 90, `题位顺序应几乎每局不同，实际 ${sequences.size} 种`);
  const avgMeaning = meaningTotal / 100;
  assert.ok(avgMeaning > 3.6 && avgMeaning < 5.4, `meaning / translate 应随机均分，实际平均 meaning ${avgMeaning}`);
});

test('精讲词袋：每 10 次恰好覆盖全部 10 个精讲词且不重复，跨轮不连续抽到同一个', () => {
  state.richBag = [];
  state.lastRichWord = '';
  state.used = new Set();
  state.seenWords = new Set();
  const rand = mulberry32(99);
  const draws = [];
  for (let i = 0; i < 30; i++) draws.push(quiz.nextRichWord(rand).w);
  const richWords = data.rich.map(item => item.w).sort();
  for (let round = 0; round < 3; round++) {
    const chunk = draws.slice(round * 10, round * 10 + 10).sort();
    assert.deepEqual(chunk, richWords, `第 ${round + 1} 轮应覆盖全部 10 个精讲词且不重复`);
  }
  for (let i = 1; i < draws.length; i++) {
    assert.notEqual(draws[i], draws[i - 1], `第 ${i} 次与上一次连续抽到同一个精讲词 ${draws[i]}`);
  }
});

test('普通题位只从主词库抽词，精讲词只走精讲题位', () => {
  const richSet = new Set(data.rich.map(item => item.w));
  const poolSet = new Set(data.pool.map(([word]) => data.normalizeWord(word)));
  for (const lv of [1, 10, 20, 30]) {
    state.level = lv;
    state.mastery = {};
    for (let i = 0; i < 50; i++) {
      state.used = new Set();
      state.seenWords = new Set();
      const q = quiz.nextWord();
      assert.ok(!richSet.has(q.w), `第 ${lv} 关普通题位抽到了精讲词 ${q.w}`);
      assert.ok(poolSet.has(q.w), `第 ${lv} 关普通题位抽到了词库外的词 ${q.w}`);
    }
  }
});

test('错词本单题复习仍走 modeFor：普通词只出 3 种题型，精讲词可出 5 种', () => {
  for (const word of ['school', 'world']) {
    for (let i = 0; i < 150; i++) {
      assert.ok(['meaning', 'translate', 'spell'].includes(quiz.modeFor(data.makeWord(word))));
    }
  }
  const richModes = new Set();
  for (let i = 0; i < 500; i++) richModes.add(quiz.modeFor(data.makeWord('reluctant')));
  assert.deepEqual([...richModes].sort(), ['meaning', 'scene', 'spell', 'synonym', 'translate']);
});
