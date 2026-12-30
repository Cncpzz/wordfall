// quiz.js — 出题、选项生成、判分（纯逻辑 + 读取 state，可在 Node 中测试）
import { TOTAL, LEVELS, LEVELS_PER_CHAPTER } from './config.js';
import {
  pool, glosses, rich, richMap,
  normalizeWord, cleanGloss, wordStem, sameStem, glossItems, makeWord, wordMeta
} from './data.js';
import { state, save } from './store.js';

export function chapterOf(level) {
  return Math.floor((level - 1) / LEVELS_PER_CHAPTER) + 1;
}

export function gateOf(level) {
  return ((level - 1) % LEVELS_PER_CHAPTER) + 1;
}

// 章节目标难度档：6 章自下而上，章内一致、跨云层抬升，1.0 → 5.0。
// 第 1 章 1.0；第 2 章 1.75；第 3 章 2.5；第 4 章 3.25；第 5 章 4.0；第 6 章 5.0
const CHAPTER_TARGETS = [1, 1.75, 2.5, 3.25, 4, 5];
// 相邻档衰减半径：1.2 时，整数目标档的分布为 目标 75% + 左右邻档各 12.5%；
// 边缘档（1 或 5）自动收成 86% / 14%，且永远不会抽到档差 ≥ 2 的词
const BAND_FALLOFF = 1.2;

export function targetForLevel(level) {
  const lv = Math.min(LEVELS, Math.max(1, Math.trunc(Number(level) || 1)));
  return CHAPTER_TARGETS[chapterOf(lv) - 1] ?? 5;
}

// 各原始档（L1–L5，下标 0–4）相对目标档的抽取权重；只取决于档位，与该档词量无关
export function bandWeights(target, falloff = BAND_FALLOFF) {
  const weights = [];
  for (let band = 1; band <= 5; band++) {
    weights.push(Math.max(0, 1 - Math.abs(band - target) / falloff));
  }
  return weights;
}

// 先按档权选难度档，再在档内等概率取词。只在「有候选且权重 > 0」的档里选；
// 没有任何可用档时返回 null，由调用方兜底。
export function pickBand(weights, available, rand = Math.random) {
  const usable = [...available]
    .map(band => [band, weights[band - 1] || 0])
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => a[0] - b[0]);
  const total = usable.reduce((sum, [, weight]) => sum + weight, 0);
  if (!usable.length || total <= 0) return null;
  let roll = rand() * total;
  for (const [band, weight] of usable) {
    roll -= weight;
    if (roll < 0) return band;
  }
  return usable[usable.length - 1][0];
}

// 题型配额：拼写题按章固定（第 1–2 章 1 道、第 3–4 章 2 道、第 5–6 章 3 道），
// 其余题位在 meaning / translate 间随机；第 2 章起每关再保留 1 个精讲题位。
export const SPELL_QUOTA_BY_CHAPTER = [1, 1, 2, 2, 3, 3];
export const RICH_FIRST_CHAPTER = 2;
export const RICH_SLOT_MODES = ['meaning', 'translate', 'scene', 'synonym'];
// 关卡内每关最多插入几条到期复习词（错题本另做专项复习，不占关卡配额）
export const REVIEW_PER_LEVEL = 2;

function shuffleWith(list, rand = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 生成一关的 10 个题位（已洗牌）：{ source: 'pool' | 'rich', mode }
// - 拼写数量严格等于该章配额，不再随关卡波动
// - 其余普通词题位在 meaning / translate 间随机
// - 第 2 章起固定 1 个精讲题位，题型只从 meaning / translate / scene / synonym 里取（不出拼写，避免破坏配额）
export function buildModePlan(level, rand = Math.random) {
  const lv = Math.min(LEVELS, Math.max(1, Math.trunc(Number(level) || 1)));
  const chapter = chapterOf(lv);
  const spellCount = SPELL_QUOTA_BY_CHAPTER[chapter - 1] ?? 3;
  const hasRichSlot = chapter >= RICH_FIRST_CHAPTER;
  const choiceCount = TOTAL - spellCount - (hasRichSlot ? 1 : 0);
  const slots = [];
  for (let i = 0; i < choiceCount; i++) {
    slots.push({ source: 'pool', mode: rand() < 0.5 ? 'meaning' : 'translate' });
  }
  for (let i = 0; i < spellCount; i++) slots.push({ source: 'pool', mode: 'spell' });
  if (hasRichSlot) {
    slots.push({ source: 'rich', mode: RICH_SLOT_MODES[Math.floor(rand() * RICH_SLOT_MODES.length)] });
  }
  return shuffleWith(slots, rand);
}

// ---------------------------------------------------------------------------
// 预计算：普通题位候选与干扰项池
// ---------------------------------------------------------------------------
const richWords = new Set(rich.map(item => item.w));
const clampBand = raw => Math.min(5, Math.max(1, Math.trunc(Number(raw) || 1)));
const bandTier = (band, target) => {
  const delta = Math.abs(band - target);
  if (delta <= 0.5 + 1e-9) return 0; // 目标同档（2.5 这类半点目标，两侧最近整数档都算同档）
  if (delta <= 1.5 + 1e-9) return 1; // 邻近一档
  return 2;
};

// 普通题位的词源判定：有释义、且在词库里、不是精讲词（精讲词只走精讲题位）
export function isPoolWord(word) {
  const w = normalizeWord(word);
  return Boolean(w) && !richWords.has(w) && Boolean(glosses[w]);
}

// 主词库条目：精讲词只走精讲题位，普通题位与普通干扰项池都排除它们
const baseWords = [];
const glossPool = [];
for (const [rawWord, rawLevel] of pool) {
  const word = normalizeWord(rawWord);
  if (!word || richWords.has(word)) continue;
  const rawGloss = glosses[word];
  if (!rawGloss) continue;
  const cleaned = cleanGloss(rawGloss);
  if (!cleaned || cleaned === '暂无释义') continue;
  const entry = {
    word,
    band: clampBand(rawLevel),
    gloss: cleaned,
    items: new Set(glossItems(cleaned)),
    stem: wordStem(word)
  };
  baseWords.push(entry);
  glossPool.push(entry);
}
// 英文干扰项候选额外包含词库里没有释义的 275 个词条（与原 allWords 行为一致）
const englishPool = baseWords.slice();
const englishSeen = new Set(englishPool.map(entry => entry.word));
for (const [rawWord, rawLevel] of pool) {
  const word = normalizeWord(rawWord);
  if (!word || richWords.has(word) || englishSeen.has(word)) continue;
  englishSeen.add(word);
  englishPool.push({ word, band: clampBand(rawLevel), gloss: '', items: new Set(), stem: wordStem(word) });
}

function shareCount(itemsA, itemsB) {
  if (!itemsA || !itemsB) return 0;
  let shared = 0;
  for (const item of itemsA) if (itemsB.has(item)) shared++;
  return shared;
}

// 逐级放宽挑选：把候选按优先级分层，找到第一个数量足够的层并在层内随机取 count 个；
// 每层内部按 key 去重，保证选项不重复。所有层都不足时取最高层能取到的全部。
function pickUniqueLevels(levels, count, keyOf, rand) {
  const clean = list => {
    const seen = new Set();
    const out = [];
    for (const entry of list) {
      const key = keyOf(entry);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return out;
  };
  for (const level of levels) {
    const list = clean(level);
    if (list.length >= count) return shuffleWith(list, rand).slice(0, count);
  }
  for (let i = levels.length - 1; i >= 0; i--) {
    const list = clean(levels[i]);
    if (list.length) return shuffleWith(list, rand).slice(0, count);
  }
  return [];
}

function splitTiers(entries, target) {
  const tiers = [[], [], []];
  for (const entry of entries) tiers[bandTier(entry.band, target)].push(entry);
  return tiers;
}

// 中选英干扰项：同档优先、排除同源/同义，中文释义尽量不与答案共享义项且长度接近
function meaningDistractors(q, correct, target, rand = Math.random) {
  const correctItems = new Set(glossItems(correct));
  const lengthLimit = Math.max(4, Math.round(correct.length * 0.5));
  const qWord = normalizeWord(q?.w);
  const eligible = glossPool.filter(entry => entry.gloss !== correct && entry.word !== qWord);
  const [t0, t1, t2] = splitTiers(eligible, target);
  const near = t0.concat(t1);
  const all = near.concat(t2);
  const share = entry => shareCount(entry.items, correctItems);
  const noShare = entry => share(entry) === 0;
  const lengthClose = entry => Math.abs(entry.gloss.length - correct.length) <= lengthLimit;
  const levels = [
    t0.filter(entry => noShare(entry) && lengthClose(entry)),
    near.filter(entry => noShare(entry) && lengthClose(entry)),
    near.filter(entry => noShare(entry)),
    near.filter(entry => share(entry) <= 1),
    all.filter(entry => share(entry) <= 1),
    all
  ];
  return pickUniqueLevels(levels, 3, entry => entry.gloss, rand).map(entry => entry.gloss);
}

// 英选中干扰项：同档优先、排除同源（year/years/yearly、build/building）、排除同义（释义相同/共享≥2 义项/精讲 syn），
// 优先与题干词长接近；逐级放宽时也绝不会放入同义项，避免出现两个“都说得通”的选项
function englishDistractors(q, count = 3, target, rand = Math.random) {
  const stemWord = normalizeWord(q?.w);
  const targetLevel = Number(target) || Number(q?.level) || 3;
  const wordLength = String(stemWord).length;
  const syn = new Set((Array.isArray(q?.syn) ? q.syn : []).map(normalizeWord).filter(Boolean));
  const correctGloss = glosses[stemWord] ? cleanGloss(glosses[stemWord]) : '';
  const correctItems = new Set(correctGloss && correctGloss !== '暂无释义' ? glossItems(correctGloss) : []);
  const sameMeaning = entry => {
    if (!entry.gloss) return false;
    if (correctGloss && correctGloss !== '暂无释义' && entry.gloss === correctGloss) return true;
    if (!correctItems.size || !entry.items.size) return false;
    return shareCount(entry.items, correctItems) >= 2;
  };
  const eligible = englishPool.filter(entry => entry.word !== stemWord
    && !syn.has(entry.word)
    && !sameStem(entry.word, stemWord)
    && !sameMeaning(entry));
  const [t0, t1, t2] = splitTiers(eligible, targetLevel);
  const near = t0.concat(t1);
  const all = near.concat(t2);
  const lengthClose = entry => Math.abs(entry.word.length - wordLength) <= 2;
  // 兜底层：只保证不同源词与不同义，宁可放宽长度/档位也不出双正确项
  const fallback = englishPool.filter(entry => entry.word !== stemWord && !syn.has(entry.word) && !sameMeaning(entry));
  const levels = [
    t0.filter(lengthClose),
    near.filter(lengthClose),
    near,
    all.filter(lengthClose),
    all,
    fallback
  ];
  return pickUniqueLevels(levels, count, entry => entry.word, rand).map(entry => entry.word);
}

// 精讲词的场景题用内置 dialog 三句译文：题干英文原句 → 选出最贴切的译文
function sceneDialog(q) {
  const dialog = Array.isArray(q?.dialog) ? q.dialog.map(item => String(item ?? '').trim()).filter(Boolean) : [];
  const unique = [...new Set(dialog)];
  return unique.length >= 3 ? unique.slice(0, 3) : null;
}

// 生成选项（已打乱）。所有题型都保证只有 1 个语义正确项且选项不重复。
// ctx.targetLevel：本关所在章的目标难度档；缺省时用词本身档位（错词本单题/专项复习）。
export function buildOptions(q, mode, meta = wordMeta(q), ctx = {}) {
  const rand = typeof ctx?.rand === 'function' ? ctx.rand : Math.random;
  const target = Number(ctx?.targetLevel) || Number(q?.level) || 1;
  const correct = cleanGloss(q?.m);
  if (mode === 'meaning') {
    return shuffleWith([correct, ...meaningDistractors(q, correct, target, rand)], rand);
  }
  if (mode === 'scene') {
    const dialog = sceneDialog(q);
    if (dialog) return shuffleWith(dialog, rand);
    return buildOptions(q, 'meaning', meta, ctx);
  }
  if (mode === 'translate') {
    return shuffleWith([q.w, ...englishDistractors(q, 3, target, rand)], rand);
  }
  if (mode === 'synonym') {
    const curated = Array.isArray(q?.syn) ? [...new Set(q.syn.filter(Boolean))] : [];
    if (curated.length >= 3) return shuffleWith(curated.slice(0, 3), rand);
    return buildOptions(q, 'meaning', meta, ctx);
  }
  return [];
}

export function isCorrectAnswer(q, mode, value) {
  const normalized = normalizeWord(value);
  if (mode === 'meaning') return cleanGloss(value) === cleanGloss(q.m);
  if (mode === 'scene') {
    const dialog = sceneDialog(q);
    if (dialog) return String(value ?? '').trim() === dialog[0];
    return cleanGloss(value) === cleanGloss(q.m);
  }
  if (mode === 'translate' || mode === 'spell') return normalized === q.w;
  if (mode === 'synonym') return normalized === normalizeWord(q.syn[0]);
  return normalized === q.w;
}

// 精讲词袋：10 个精讲词洗牌后轮流抽，抽完再洗；未掌握的精讲词排在袋尾优先抽，
// 已掌握的排袋首（等未掌握这轮抽完再轮到它们）；跨关保留进度，且不连续抽到同一个词
export function nextRichWord(rand = Math.random) {
  const mastered = word => Boolean(state.mastery?.[normalizeWord(word)]?.mastered);
  if (!Array.isArray(state.richBag) || !state.richBag.length) {
    const all = rich.map(item => item.w);
    const fresh = all.filter(word => !mastered(word));
    const done = all.filter(word => mastered(word));
    // pop() 从末尾取：已掌握放在数组头部，未掌握放在尾部
    const bag = [...shuffleWith(done, rand), ...shuffleWith(fresh, rand)];
    if (bag.length > 1 && bag[bag.length - 1] === state.lastRichWord && fresh.length !== 1) {
      [bag[bag.length - 1], bag[bag.length - 2]] = [bag[bag.length - 2], bag[bag.length - 1]];
    }
    state.richBag = bag;
  }
  const word = state.richBag.pop();
  state.lastRichWord = word;
  state.used.add(word);
  state.seenWords.add(word);
  save();
  return makeWord(word);
}

export function progressLabel(level = state.level, question = state.question, correct = state.correct, answered = state.answered) {
  const session = state.reviewSession;
  if (session && Array.isArray(session.words) && session.words.length) {
    const total = session.words.length;
    const index = Math.min(total - 1, Math.max(0, Number(session.index) || 0));
    return `记忆裂缝 · 专项复习 · 第 ${index + 1}/${total} 题 · 答对 ${Number(session.correct) || 0} 题`;
  }
  if (state.reviewOnly && state.current?.w) return `记忆裂缝 · 单题复习 · ${state.current.w}`;
  const n = answered ? Math.max(1, question) : Math.min(TOTAL, question + 1);
  return `第 ${chapterOf(level)} 章 · 第 ${gateOf(level)} 关 · 第 ${n}/${TOTAL} 题 · 正确 ${correct} 题`;
}

// 题型能力门槛：
// - scene 需要真实例句与三句对话译文
// - synonym 需要内置精讲同义/干扰词组（仅 10 个精讲词）
export function modeFor(word) {
  const modes = ['meaning', 'translate', 'spell'];
  const meta = wordMeta(word);
  if (meta.hasRealSentence && Array.isArray(word?.dialog) && word.dialog.length >= 3) modes.push('scene');
  if (word?.rich && Array.isArray(word.syn) && word.syn.length >= 3) modes.push('synonym');
  return modes[Math.floor(Math.random() * modes.length)];
}

function pickFromEntries(candidates, target, rand) {
  const byBand = new Map();
  for (const entry of candidates) {
    if (!byBand.has(entry.band)) byBand.set(entry.band, []);
    byBand.get(entry.band).push(entry);
  }
  if (!byBand.size) return null;
  const weights = bandWeights(target);
  let band = pickBand(weights, byBand.keys(), rand);
  if (band == null) {
    // ±1 档候选全被抽空（极端重玩）：退到离目标档最近的可用档
    band = [...byBand.keys()].sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)[0];
  }
  const bandEntries = byBand.get(band);
  return bandEntries[Math.min(bandEntries.length - 1, Math.floor(rand() * bandEntries.length))];
}

export function sourceWord(rand = Math.random) {
  if (!baseWords.length) {
    const fallback = { ...rich[Math.floor(rand() * rich.length)], rich: true };
    state.used.add(fallback.w);
    return makeWord(fallback.w);
  }
  const now = Date.now();
  const target = targetForLevel(state.level);
  const inBandRange = level => Math.abs((Number(level) || 1) - target) <= 1;
  const reviewCount = Number(state.levelReviewCount) || 0;
  const reviewBudget = Math.max(0, REVIEW_PER_LEVEL - reviewCount);
  // 到期复习词：目标档 ±1 内、本关尚未出过（同一词本关只出一次）；每关限量插题
  const due = reviewBudget > 0 ? baseWords.filter(entry => {
    if (state.used.has(entry.word)) return false;
    const record = state.mastery?.[entry.word];
    return inBandRange(entry.band) && record && record.nextReviewAt && record.nextReviewAt <= now;
  }) : [];
  const isReview = due.length > 0;
  let candidates = due;
  if (!isReview) {
    candidates = baseWords.filter(entry => !state.used.has(entry.word) && !state.seenWords.has(entry.word));
    if (!candidates.length) {
      // 新词抽空（长期游玩后）：只重开已见记录，仍保留本关已用词，避免同一关照重复出题
      state.seenWords.clear();
      candidates = baseWords.filter(entry => !state.used.has(entry.word));
    }
    if (!candidates.length) {
      state.used.clear();
      candidates = baseWords.slice();
    }
  }
  // 两步抽取：先按档权选档（不受该档词量影响），再在档内等概率取词。
  // 这样 L3 有 1515 词、L5 只有 555 词的词量差不会再让分布偏移。
  const picked = pickFromEntries(candidates, target, rand) || baseWords[Math.floor(rand() * baseWords.length)];
  state.used.add(picked.word);
  state.seenWords.add(picked.word);
  if (isReview) state.levelReviewCount = reviewCount + 1;
  save();
  return makeWord(picked.word);
}

export function nextWord() {
  // 精讲词改由计划里的 rich 题位单独抽（nextRichWord）；普通词位只从主词库按档抽取
  return sourceWord();
}

export { richMap };
