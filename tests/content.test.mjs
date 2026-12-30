import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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

const DIRTY = /[<>\[\]()（）]|(?:^|[^A-Za-z])(?:vt|vi|vbl|v|n|adj|adv|prep|conj|pron|num|int|pl)\./i;
const MAX_GLOSS_LEN = 24;

test('cleanGloss：去语域/学科标记、括号注释与词性缩写，去重并截短', () => {
  assert.equal(data.cleanGloss('政府、<英>内阁、政治'), '政府、内阁、政治');
  assert.equal(data.cleanGloss('公园、停车场、炮场vt.停放'), '公园、停车场、炮场');
  assert.equal(data.cleanGloss('约克角[澳大利亚东北部]、<板球>使击球员出局'), '约克角、使击球员出局');
  assert.equal(data.cleanGloss('歪曲(真理'), '歪曲');
  assert.equal(data.cleanGloss('四、四个、第四(卷'), '四、四个、第四');
  // 整条释义都被未闭合括号包住时，退回保留正文而不是丢成空
  assert.equal(data.cleanGloss('(私人、社团、医院'), '私人、社团、医院');
  assert.equal(data.cleanGloss('年、年、年龄'), '年、年龄');
  // 过长释义最多 3 个义项、总长 ≤ 24 字
  const long = data.cleanGloss('两倍、[计] 双精度型adj.两倍的、双重的vt.使加倍vi.加倍');
  assert.equal(long, '两倍、双精度型、两倍的');
  assert.ok(long.length <= MAX_GLOSS_LEN);

  // 全量扫描：5731 条释义清洗后无脏字符、无词性缩写、长度受控、非空
  let placeholders = 0;
  for (const [word, raw] of Object.entries(data.glosses)) {
    const cleaned = data.cleanGloss(raw);
    assert.ok(cleaned && typeof cleaned === 'string', `${word} 清洗后为空`);
    assert.ok(!DIRTY.test(cleaned), `${word} 清洗后仍有脏字符/词性缩写: ${cleaned}`);
    assert.ok(cleaned.length <= MAX_GLOSS_LEN, `${word} 清洗后过长(${cleaned.length}): ${cleaned}`);
    if (cleaned === '暂无释义') placeholders++;
  }
  // 唯一一条整条释义都是语域标记的条目（bible: <<圣经>>）允许退回占位
  assert.ok(placeholders <= 1, `清洗后退回「暂无释义」的条目过多: ${placeholders}`);
});

test('glossItems 与 wordStem：共享义项与同源词判定', () => {
  assert.deepEqual(data.glossItems('学校、学院、学习'), ['学校', '学院', '学习']);
  assert.equal(data.cleanGloss('学校、学院、学习').split('、').length, 3);
  const pairs = [['year', 'years'], ['year', 'yearly'], ['state', 'states'], ['study', 'studies'], ['build', 'building'], ['use', 'used'], ['school', 'schools'], ['city', 'cities']];
  for (const [a, b] of pairs) assert.ok(data.sameStem(a, b), `${a} / ${b} 应判为同源`);
  assert.equal(data.sameStem('art', 'artist'), false);
  assert.equal(data.sameStem('year', 'city'), false);
});

test('精讲词：使用内置精讲释义；scene 改为三句译文选一；meaning 唯一正确', () => {
  for (const item of data.rich) {
    const q = data.makeWord(item.w);
    assert.equal(q.rich, true);
    assert.equal(q.m, item.m, `${item.w} 应使用内置精讲释义`);
    assert.equal(data.wordMeta(q).meaning, data.cleanGloss(item.m));
    const scene = quiz.buildOptions(q, 'scene');
    assert.equal(scene.length, 3, `${item.w} 场景题应给出三句译文`);
    assert.deepEqual([...scene].sort(), [...new Set(item.dialog)].sort());
    assert.equal(scene.filter(option => quiz.isCorrectAnswer(q, 'scene', option)).length, 1);
    assert.equal(quiz.isCorrectAnswer(q, 'scene', item.dialog[0]), true);
    assert.equal(quiz.isCorrectAnswer(q, 'scene', item.dialog[1]), false);
    const meaning = quiz.buildOptions(q, 'meaning', undefined, { targetLevel: 2 });
    assert.equal(meaning.length, 4);
    assert.equal(new Set(meaning).size, 4);
    assert.equal(meaning.filter(option => quiz.isCorrectAnswer(q, 'meaning', option)).length, 1);
  }
  const reluctant = data.makeWord('reluctant');
  assert.equal(reluctant.m, '不情愿的');
  assert.notEqual(reluctant.m, data.glosses.reluctant);
});

test('中选英干扰项：同档优先、不共享义项、长度接近、无脏释义', () => {
  const rand = mulberry32(42);
  for (const word of ['school', 'year', 'city', 'world', 'constitute', 'state']) {
    const q = data.makeWord(word);
    const correct = data.cleanGloss(q.m);
    const correctItems = new Set(data.glossItems(correct));
    const lengthLimit = Math.max(4, Math.round(correct.length * 0.5));
    for (const target of [1, 2.5, 5]) {
      for (let i = 0; i < 20; i++) {
        const opts = quiz.buildOptions(q, 'meaning', undefined, { targetLevel: target, rand });
        assert.equal(opts.length, 4);
        assert.equal(new Set(opts).size, 4);
        assert.ok(opts.includes(correct));
        assert.equal(opts.filter(option => quiz.isCorrectAnswer(q, 'meaning', option)).length, 1);
        assert.ok(!opts.some(option => DIRTY.test(option)), `${word} 出现脏释义选项`);
        for (const option of opts) {
          if (option === correct) continue;
          const shared = data.glossItems(option).filter(item => correctItems.has(item)).length;
          assert.equal(shared, 0, `${word} 的干扰项「${option}」不应与答案共享义项`);
          assert.ok(Math.abs(option.length - correct.length) <= lengthLimit, `${word} 的干扰项「${option}」应尽量与答案等长`);
        }
      }
    }
  }
});

test('英选中干扰项：排除同源/同义/精讲 syn，邻档优先，唯一正确', () => {
  const rand = mulberry32(77);
  const pairs = [['year', 'years'], ['year', 'yearly'], ['state', 'states'], ['study', 'studies'], ['build', 'building'], ['school', 'schools']];
  for (const [word, banned] of pairs) {
    const q = data.makeWord(word);
    assert.ok(data.wordLevel.has(banned), `词库缺少样本 ${banned}`);
    const correctGloss = data.cleanGloss(q.m);
    const correctItems = new Set(data.glossItems(correctGloss));
    for (const target of [1, 2.5, 5]) {
      for (let i = 0; i < 8; i++) {
        const opts = quiz.buildOptions(q, 'translate', undefined, { targetLevel: target, rand });
        assert.equal(opts.length, 4);
        assert.equal(new Set(opts).size, 4);
        assert.ok(opts.includes(q.w));
        assert.equal(opts.filter(option => quiz.isCorrectAnswer(q, 'translate', option)).length, 1);
        for (const option of opts) {
          if (option === q.w) continue;
          assert.notEqual(option, banned, `${word} 的选项里不应出现同源词 ${banned}`);
          assert.ok(!data.sameStem(option, word), `${word} 的干扰项 ${option} 与题干同源`);
          assert.ok(!(q.syn || []).includes(option), `${word} 的干扰项不应是精讲同义词 ${option}`);
          const gloss = data.glosses[option] ? data.cleanGloss(data.glosses[option]) : '';
          if (gloss && gloss !== '暂无释义') {
            assert.notEqual(gloss, correctGloss, `${word} 的干扰项 ${option} 与题干释义相同`);
            const shared = data.glossItems(gloss).filter(item => correctItems.has(item)).length;
            assert.ok(shared < 2, `${word} 的干扰项 ${option} 与题干共享 ${shared} 个义项`);
          }
        }
      }
    }
  }
  // 邻档优先：各目标档下选项（不含正确项）落在目标档 ±1.5 内的比例应 ≥ 95%
  for (const [word, target] of [['school', 1], ['city', 5], ['constitute', 1], ['state', 2.5]]) {
    const q = data.makeWord(word);
    let near = 0;
    let total = 0;
    for (let i = 0; i < 80; i++) {
      for (const option of quiz.buildOptions(q, 'translate', undefined, { targetLevel: target, rand })) {
        if (option === q.w) continue;
        total++;
        const level = data.wordLevel.get(option) || 3;
        if (Math.abs(level - target) <= 1.5 + 1e-9) near++;
      }
    }
    assert.ok(total > 0 && near / total >= 0.95, `${word} 在 target=${target} 下邻档选项占比 ${(near / total * 100).toFixed(1)}%`);
  }
});

test('普通题位排除精讲词：isPoolWord 与 sourceWord 都不再产出精讲词', () => {
  for (const word of Object.keys(data.richMap)) {
    assert.equal(quiz.isPoolWord(word), false, `精讲词 ${word} 不应被视为普通词位候选`);
  }
  assert.equal(quiz.isPoolWord('school'), true);
  state.level = 16;
  state.mastery = {};
  state.levelReviewCount = 0;
  const richSet = new Set(Object.keys(data.richMap));
  const rand = mulberry32(16);
  let hits = 0;
  for (let i = 0; i < 400; i++) {
    state.used = new Set();
    state.seenWords = new Set();
    const q = quiz.sourceWord(rand);
    if (richSet.has(q.w)) hits++;
    assert.equal(quiz.isPoolWord(q.w), true, `第 16 关抽到了非普通词位词 ${q.w}`);
  }
  assert.equal(hits, 0);
  assert.equal(state.levelReviewCount, 0);
});

test('精讲词袋：未掌握优先，已掌握排后，每 10 次仍覆盖全部 10 词且不连续重复', () => {
  const mastered = ['reluctant', 'substantial', 'retain'];
  state.mastery = Object.fromEntries(mastered.map(word => [word, { mastered: true, level: 6 }]));
  state.richBag = [];
  state.lastRichWord = '';
  state.used = new Set();
  state.seenWords = new Set();
  const rand = mulberry32(7);
  const draws = [];
  for (let i = 0; i < 10; i++) draws.push(quiz.nextRichWord(rand).w);
  const fresh = data.rich.map(item => item.w).filter(word => !mastered.includes(word));
  assert.equal(fresh.length, 7);
  assert.deepEqual([...draws.slice(0, 7)].sort(), [...fresh].sort(), '未掌握的精讲词应全部先于已掌握词出场');
  assert.deepEqual([...draws.slice(7)].sort(), [...mastered].sort(), '已掌握的精讲词应排在袋尾');
  assert.equal(new Set(draws).size, 10, '一轮应覆盖全部 10 个精讲词');
  for (let i = 1; i < draws.length; i++) assert.notEqual(draws[i], draws[i - 1], `第 ${i} 次与上一次连续重复`);

  // 全部已掌握：退回全量洗牌轮换，不再空转
  state.mastery = Object.fromEntries(data.rich.map(item => [item.w, { mastered: true, level: 6 }]));
  state.richBag = [];
  state.lastRichWord = '';
  const all = [];
  for (let i = 0; i < 10; i++) all.push(quiz.nextRichWord(rand).w);
  assert.equal(new Set(all).size, 10, '全部掌握后仍应轮换全部精讲词');
  state.mastery = {};
});

test('复习进度文案：专项复习显示第 i/N 题与答对数，单题复习显示词', () => {
  state.reviewSession = { words: ['school', 'city', 'year'], index: 1, correct: 1 };
  state.reviewOnly = false;
  try {
    assert.equal(quiz.progressLabel(), '记忆裂缝 · 专项复习 · 第 2/3 题 · 答对 1 题');
    state.reviewSession = null;
    state.reviewOnly = true;
    state.current = data.makeWord('school');
    assert.equal(quiz.progressLabel(), '记忆裂缝 · 单题复习 · school');
  } finally {
    state.reviewSession = null;
    state.reviewOnly = false;
    state.current = null;
  }
  assert.ok(quiz.progressLabel(1, 0, 0, false).includes('第 1 章 · 第 1 关 · 第 1/10 题'));
  assert.equal(quiz.REVIEW_PER_LEVEL, 2);
});

test('答错特效不出现 PERFECT：PERFECT 只在 correct-burst 下显示，wrong-burst 显示 MISS', () => {
  const baseCss = readFileSync(new URL('../css/base.css', import.meta.url), 'utf8');
  const uiJs = readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  // 未带状态类的 .burst-core:after（选择器以它自己开头）不能写死 PERFECT
  assert.equal(/(?:^|[};])\.burst-core:after\{[^}]*PERFECT/.test(baseCss), false, '裸 .burst-core:after 仍写着 PERFECT');
  assert.equal(/\.feedback-burst\.correct-burst \.burst-core:after\{[^}]*PERFECT/.test(baseCss), true, '答对态应显示 PERFECT');
  const wrongAfter = baseCss.match(/\.feedback-burst\.wrong-burst \.burst-core:after\{content:'([^']*)'/);
  assert.ok(wrongAfter, '缺少答错态 .burst-core:after 文案规则');
  assert.match(wrongAfter[1], /MISS/, '答错态文案应为 MISS');
  assert.equal(/PERFECT/i.test(wrongAfter[1]), false, '答错态文案不应含 PERFECT');

  // 状态类由 showBurst 按对错互斥设置
  assert.match(uiJs, /wrong \? 'wrong-burst' : 'correct-burst'/, 'showBurst 应设置 correct-burst / wrong-burst');
  assert.match(uiJs, /classList\.add\(wrong \? 'wrong-burst' : 'correct-burst'\)/, 'showBurst 应只保留对错其一的状态类');

  // 全屏特效是装饰性的，读屏信息交给 #rpgFeedback
  assert.match(html, /id="feedbackBurst"[^>]*aria-hidden="true"/, '#feedbackBurst 应加 aria-hidden');
});
