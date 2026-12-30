// data.js — 静态数据与文本工具（无 DOM 依赖，可在 Node 中直接测试）
// 数据来源：vocab-data.js（词库）、gloss-data.js（CEDICT 释义）、下方内置精讲词条。
const root = typeof window !== 'undefined' ? window : globalThis;

export const pool = (root.WORDFALL_POOL || []).filter(item => Array.isArray(item));
export const glosses = root.WORDFALL_GLOSSES || {};

export const rich = [
  {w:'reluctant',m:'不情愿的',syn:['unwilling','eager','reliable'],sentence:'The robot was reluctant to board the midnight flight.',dialog:['我不想上这班飞机。','这个词表示“不情愿”，不是“可靠”。','我超级期待上飞机！'],roast:'嘴上说不想，脚已经踩进登机口了。'},
  {w:'substantial',m:'大量的，实质的',syn:['significant','minor','temporary'],sentence:'The repair requires a substantial amount of energy.',dialog:['只需要一点点能量。','需要相当多的能量。','这只是临时故障。'],roast:'这次故障的体量已经不是“一点点”了。'},
  {w:'retain',m:'保留，保持',syn:['maintain','release','forget'],sentence:'Retain the boarding pass until the final gate.',dialog:['把登机牌留到最后。','现在把它扔掉。','把路线全部忘掉。'],roast:'记忆可以掉线，登机牌不能。'},
  {w:'allocate',m:'分配，拨出',syn:['assign','waste','remove'],sentence:'Allocate more power to the broken terminal.',dialog:['把能量分给终端。','把能量全部浪费掉。','把终端拆掉。'],roast:'资源有限，帅气不能代替分配。'},
  {w:'distort',m:'扭曲，歪曲',syn:['twist','clarify','preserve'],sentence:'The signal can distort the meaning of a word.',dialog:['信号会扭曲含义。','信号会让含义更清楚。','信号会保持原样。'],roast:'这只小怪最擅长把话说歪。'},
  {w:'notion',m:'观念，想法',syn:['concept','machine','delay'],sentence:'The robot has a strange notion about courage.',dialog:['它对勇气有个奇怪想法。','它修好了一台机器。','它制造了延误。'],roast:'想法很酷，先别把它当机器零件。'},
  {w:'inevitable',m:'不可避免的',syn:['unavoidable','optional','fragile'],sentence:'A boss battle is inevitable after three gates.',dialog:['boss战不可避免。','boss战是可选的。','boss战非常脆弱。'],roast:'别躲了，boss已经在地图上点名。'},
  {w:'convey',m:'传达，表达',syn:['communicate','hide','cancel'],sentence:'Choose a sentence that conveys your real attitude.',dialog:['表达真实态度。','把态度藏起来。','取消这句话。'],roast:'说清楚，比摆酷更有效。'},
  {w:'coherent',m:'连贯的，有条理的',syn:['logical','broken','random'],sentence:'Build a coherent sentence before the alarm rings.',dialog:['组成连贯的句子。','把句子弄得支离破碎。','随机敲几个字。'],roast:'语法也想要一条顺畅的跑道。'},
  {w:'subtle',m:'微妙的，不明显的',syn:['delicate','obvious','massive'],sentence:'Notice the subtle difference between the two signals.',dialog:['注意细微差别。','差别非常明显。','差别巨大。'],roast:'真正的陷阱通常不会举牌子。'}
];

const lexicalNotes = {reluctant:{pos:'adj.',phonetic:'/rɪˈlʌktənt/',collocation:'be reluctant to do sth.',confuse:'reluctant 表示“不情愿”，不要和 reliable（可靠的）混淆。'},substantial:{pos:'adj.',phonetic:'/səbˈstænʃəl/',collocation:'a substantial amount of'},retain:{pos:'v.',phonetic:'/rɪˈteɪn/',collocation:'retain control / retain information'},allocate:{pos:'v.',phonetic:'/ˈæləkeɪt/',collocation:'allocate resources to'},distort:{pos:'v.',phonetic:'/dɪˈstɔːrt/',collocation:'distort the truth / distort a signal'},notion:{pos:'n.',phonetic:'/ˈnoʊʃən/',collocation:'a notion of'},inevitable:{pos:'adj.',phonetic:'/ɪnˈevɪtəbəl/',collocation:'an inevitable consequence'},convey:{pos:'v.',phonetic:'/kənˈveɪ/',collocation:'convey a message / convey an idea'},coherent:{pos:'adj.',phonetic:'/koʊˈhɪrənt/',collocation:'a coherent argument'},subtle:{pos:'adj.',phonetic:'/ˈsʌtəl/',collocation:'a subtle difference'},school:{pos:'n.',phonetic:'/skuːl/',collocation:'go to school / school system'},system:{pos:'n.',phonetic:'/ˈsɪstəm/',collocation:'a complex system'},research:{pos:'n./v.',phonetic:'/rɪˈsɜːrtʃ/',collocation:'conduct research'},develop:{pos:'v.',phonetic:'/dɪˈveləp/',collocation:'develop a skill / develop rapidly'},support:{pos:'n./v.',phonetic:'/səˈpɔːrt/',collocation:'provide support'},significant:{pos:'adj.',phonetic:'/sɪɡˈnɪfɪkənt/',collocation:'a significant difference'},available:{pos:'adj.',phonetic:'/əˈveɪləbəl/',collocation:'be available to'},environment:{pos:'n.',phonetic:'/ɪnˈvaɪrənmənt/',collocation:'protect the environment'},opportunity:{pos:'n.',phonetic:'/ˌɑːpərˈtuːnəti/',collocation:'an opportunity to do sth.'}};

const sentenceTranslations = {reluctant:'机器人不情愿登上午夜航班。',substantial:'修复需要大量能量。',retain:'请把登机牌保留到最后一个登机口。',allocate:'请把更多电力分配给损坏的终端。',distort:'信号可能会扭曲一个单词的含义。',notion:'这个机器人对勇气有一个奇怪的观念。',inevitable:'三道关卡之后，BOSS 战不可避免。',convey:'请选择一句能传达真实态度的话。',coherent:'请在警报响起前写出连贯的句子。',subtle:'请注意两个信号之间的细微差别。'};


export const richMap = Object.fromEntries(rich.map(item => [item.w, item]));
export const allWords = Array.from(new Set([...pool.map(item => item[0]), ...Object.keys(glosses)].filter(Boolean)));
export const wordLevel = new Map(pool.map(([word, level]) => [word, Number(level) || 1]));

export function normalizeWord(value) {
  return String(value || '').toLowerCase().trim();
}

export function sentenceCase(value) {
  const text = normalizeWord(value);
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

export function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 词性缩写（vt./vi./vbl./n./adj. 等，数据中紧跟标签或直接贴在中文字旁）
const POS_ABBR = 'vbl|adj|adv|prep|conj|pron|abbr|aux|art|num|int|pl|vt|vi|v|n';
const POS_RE = new RegExp(`(?<![A-Za-z])(?:${POS_ABBR})\\.\\s*`, 'gi');

// 去掉标签：尖括号语域/学科标记、方括号标记、成对括号注释、未闭合的括号注释、孤立括号。
// 标签夹在英文之间时换成空格，夹在中文之间直接删除，避免"国立 的"之类碎空格。
function stripGlossMarkup(text) {
  const isAscii = ch => /[A-Za-z0-9]/.test(ch || '');
  const drop = (re, replacement = '') => {
    text = text.replace(re, (match, offset, full) => {
      const before = full[offset - 1] || '';
      const after = full[offset + match.length] || '';
      return isAscii(before) && isAscii(after) ? ' ' : replacement;
    });
  };
  // 成对的尖括号标签（含 <<圣经>> 这类嵌套）先于单侧处理
  drop(/<+[^<>]*>+/g);
  drop(/\[[^\[\]]*\]/g);
  drop(/[（(][^（()）]*[）)]/g);
  drop(/[（(][^（()）]*$/g); // 未闭合注释：从括号到结尾整段丢弃（如「歪曲(真理」）
  text = text.replace(/[<>[\]()（）]/g, '');
  return text;
}

function finishGloss(text) {
  let s = String(text || '').replace(POS_RE, '、');
  s = s.replace(/[,，;；]+/g, '、');
  s = s.replace(/[ \t\u3000]+/g, ' ');
  s = s.replace(/、\s*/g, '、').replace(/\s*、/g, '、');
  s = s.replace(/、{2,}/g, '、').replace(/^、+|、+$/g, '').trim();
  if (!s) return '';
  const items = [];
  for (const raw of s.split('、')) {
    const item = raw.trim();
    if (item && !items.includes(item)) items.push(item);
  }
  // 选项与词义气泡都要短：最多 3 个义项、总长不超过 24 字，保证正确答案不靠长度露馅
  const MAX_ITEMS = 3;
  const MAX_LEN = 24;
  const kept = [];
  let total = 0;
  for (const item of items.slice(0, MAX_ITEMS)) {
    const extra = (kept.length ? 1 : 0) + item.length;
    if (total + extra > MAX_LEN) {
      if (!kept.length) kept.push(item.slice(0, MAX_LEN - 1) + '…');
      break;
    }
    kept.push(item);
    total += extra;
  }
  return kept.join('、');
}

// 清洗释义：去语域/学科标记、括号注释与词性缩写，去重义项，并截短到适合选项的长度
export function cleanGloss(value) {
  const raw = String(value || '暂无释义');
  let cleaned = finishGloss(stripGlossMarkup(raw));
  if (!cleaned) {
    // 极少数整条释义都包在未闭合括号里（如 chaplain），退回去掉括号字符但保留正文
    const soft = raw.replace(/<+[^<>]*>+/g, '').replace(/[<>[\]()（）]/g, '');
    cleaned = finishGloss(soft);
  }
  return cleaned || '暂无释义';
}

// 释义义项数组，用于判断两个词是否共享义项（近义/同义）
export function glossItems(value) {
  return cleanGloss(value).split('、').map(item => item.trim()).filter(Boolean);
}

// 轻量词干：去常见屈折/派生后缀，用于排除 year/years/yearly、build/building 这类同源干扰项
export function wordStem(value) {
  let s = normalizeWord(value).replace(/[^a-z]/g, '').replace(/'(s)?$/, '');
  if (!s || s.length <= 2) return s;
  if (s.endsWith('ies') || s.endsWith('ied')) s = s.slice(0, -3) + 'y';
  else if (s.endsWith('ier') || s.endsWith('iest')) s = s.slice(0, s.endsWith('iest') ? -4 : -3) + 'y';
  else {
    for (const suffix of ['ations', 'ation', 'ings', 'ing', 'est', 'ers', 'er', 'ed', 'es', 's', 'ly', 'ment', 'ness']) {
      if (s.endsWith(suffix) && s.length - suffix.length >= 2) {
        s = s.slice(0, -suffix.length);
        break;
      }
    }
  }
  s = s.replace(/e$/, '');
  return s.replace(/(.)\1$/, '$1');
}

export function sameStem(a, b) {
  const sa = wordStem(a);
  const sb = wordStem(b);
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return short.length >= 4 && long.startsWith(short) && long.length - short.length <= 3;
}

// 将任意词转成题目对象；精讲词以内置精讲释义为准（与例句、搭配、对话口径一致）
export function makeWord(value) {
  const w = normalizeWord(value);
  const curated = richMap[w];
  return {
    w,
    m: curated?.m ?? glosses[w] ?? '',
    syn: curated?.syn ? [...curated.syn] : [],
    sentence: curated?.sentence || '',
    dialog: curated?.dialog || [],
    roast: curated?.roast || '档案词从服务器里溜出来了，抓住它。',
    rich: Boolean(curated),
    level: wordLevel.get(w) || 3
  };
}

// 单词元信息：只返回真实存在的数据（含空字符串表示无此项），由界面决定是否展示
export function wordMeta(q) {
  const key = normalizeWord(q?.w);
  const notes = { ...(lexicalNotes[key] || {}), ...(richMap[key] || {}) };
  const posMatch = String(q?.m || '').match(/(?:^|\s)(n\.|v\.|adj\.|adv\.|prep\.|conj\.)/i);
  const sentence = String(q?.sentence || '').trim();
  return {
    word: key,
    pos: notes.pos || posMatch?.[1] || '',
    phonetic: notes.phonetic || '',
    meaning: cleanGloss(q?.m),
    sentence,
    sentenceZh: notes.sentenceZh || sentenceTranslations[key] || '',
    collocation: notes.collocation || '',
    confuse: notes.confuse || '',
    hasRealSentence: Boolean(sentence)
  };
}

export function hasGloss(word) {
  const key = normalizeWord(word);
  return Object.prototype.hasOwnProperty.call(glosses, key);
}
