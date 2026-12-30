import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
await import('../vocab-data.js');
await import('../gloss-data.js');
const data = await import('../js/data.js');
const quiz = await import('../js/quiz.js');

const RICH_MODES = new Set(['meaning', 'translate', 'spell', 'scene', 'synonym']);
const PLAIN_MODES = new Set(['meaning', 'translate', 'spell']);

test('精讲词的题型包含全部 5 种，普通词只出 3 种', () => {
  const richSeen = new Set();
  for (let i = 0; i < 600; i++) richSeen.add(quiz.modeFor(data.makeWord('reluctant')));
  assert.deepEqual([...richSeen].sort(), [...RICH_MODES].sort());

  for (const word of ['years', 'school', 'world']) {
    for (let i = 0; i < 300; i++) {
      assert.ok(PLAIN_MODES.has(quiz.modeFor(data.makeWord(word))), `${word} 出现了不该有的题型`);
    }
  }
});

test('同义词题：只有 syn[0] 正确，且选项来自人工标注的三元组', () => {
  for (const word of Object.keys(data.richMap)) {
    const q = data.makeWord(word);
    assert.equal(q.syn.length, 3, `${word} 应有 3 个同义/干扰词`);
    const options = quiz.buildOptions(q, 'synonym');
    assert.equal(options.length, 3);
    assert.equal(new Set(options).size, 3);
    assert.deepEqual([...options].sort(), [...q.syn].sort());
    assert.equal(quiz.isCorrectAnswer(q, 'synonym', q.syn[0]), true);
    assert.equal(quiz.isCorrectAnswer(q, 'synonym', q.syn[1]), false);
    assert.equal(quiz.isCorrectAnswer(q, 'synonym', q.syn[2]), false);
  }
  // 原数据里 hesitant 也是 reluctant 的近义词，会造成双正确项，已替换
  assert.ok(!data.richMap.reluctant.syn.includes('hesitant'));
});

test('中选英 / 英选中：选项数量、去重、唯一正确答案', () => {
  for (const word of ['school', 'reluctant', 'opportunity', 'city']) {
    const q = data.makeWord(word);
    const translate = quiz.buildOptions(q, 'translate');
    assert.equal(translate.length, 4);
    assert.equal(new Set(translate).size, 4);
    assert.ok(translate.includes(q.w));
    assert.equal(translate.filter(option => quiz.isCorrectAnswer(q, 'translate', option)).length, 1);

    const meaning = quiz.buildOptions(q, 'meaning');
    assert.equal(meaning.length, 4);
    assert.equal(new Set(meaning).size, 4);
    assert.equal(meaning.filter(option => quiz.isCorrectAnswer(q, 'meaning', option)).length, 1);
  }
});

test('无真实数据的词不再返回假音标 / 模板例句', () => {
  const q = data.makeWord('years');
  const meta = data.wordMeta(q);
  assert.equal(meta.phonetic, '');
  assert.equal(meta.sentence, '');
  assert.equal(meta.sentenceZh, '');
  assert.equal(meta.hasRealSentence, false);
  assert.ok(meta.meaning.length > 0);

  const richMeta = data.wordMeta(data.makeWord('reluctant'));
  assert.equal(richMeta.phonetic, '/rɪˈlʌktənt/');
  assert.ok(richMeta.sentence.length > 0);
  assert.equal(richMeta.hasRealSentence, true);
  for (const meta of [data.wordMeta(q), richMeta]) {
    assert.ok(!/\/[a-z]+\//.test(meta.phonetic) || meta.phonetic === richMeta.phonetic);
    assert.ok(!meta.sentence.includes('The report uses'));
  }
});

test('拼写题判分只认正确拼写', () => {
  const q = data.makeWord('school');
  assert.equal(quiz.isCorrectAnswer(q, 'spell', ' School '), true);
  assert.equal(quiz.isCorrectAnswer(q, 'spell', 'scool'), false);
});
