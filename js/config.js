// config.js — 全局配置与常量
export const SCHEMA_VERSION = 3;
export const TOTAL = 10;
export const LEVELS_PER_CHAPTER = 5;

// 构建风味：源码与单元测试默认 'full'；scripts/build-dist.mjs 打包时用 esbuild define 注入 'demo'。
// 'demo'（演示版）只开放前 2 章 10 关、使用独立存档键，其余逻辑与完全版一致。
export const BUILD_FLAVOR = typeof __WF_BUILD__ === 'string' ? __WF_BUILD__ : 'full';
export const IS_DEMO_BUILD = BUILD_FLAVOR === 'demo';
export const DEMO_CHAPTERS = 2;

// 词坠城 6 章：自下而上（第 1 章在攀登图最底端，第 6 章在云顶）
export const ALL_CHAPTERS = [
  { name: '雨幕底层', tagline: '雨还在下，第一枚词语从霓虹里坠落。' },
  { name: '灯火夹层', tagline: '窗灯一盏盏亮起，词义藏在暖光后面。' },
  { name: '雾中回廊', tagline: '雾把街巷折成回廊，像背过又忘掉的词。' },
  { name: '极光之阶', tagline: '极光铺成台阶，越往上，夜色越薄。' },
  { name: '云端门廊', tagline: '云端的门，只为记得住的人敞开。' },
  { name: '天穹裂隙', tagline: '所有坠落的词，都在裂隙里等你接住。' }
];
export const CHAPTERS = IS_DEMO_BUILD ? ALL_CHAPTERS.slice(0, DEMO_CHAPTERS) : ALL_CHAPTERS;
export const LEVELS = CHAPTERS.length * LEVELS_PER_CHAPTER;
export const MAX_STARS = LEVELS * 3;
export const FULL_LEVELS = ALL_CHAPTERS.length * LEVELS_PER_CHAPTER;

// 完全版与演示版各用独立存档，互不污染
export const STORAGE_KEY = IS_DEMO_BUILD ? 'wordfall-demo-campaign' : 'wordfall-campaign';

// 星级规则：答对 0 题不通过；1–5 题通过 = 1★；6–8 题 = 2★；9–10 题 = 3★ 满星
export const STAR_THRESHOLDS = { two: 6, three: 9 };

// 云层星光门槛：解锁第 N 章（N ≥ 2）需累计总星数 ≥ STAR_GATE_STEP × (N − 1)
// 第 2–6 章依次需 8 / 16 / 24 / 32 / 40 ★（余星跨章结转）
export const STAR_GATE_STEP = 8;

// 演示模式默认关闭：默认情况下新用户只能进入第 1 关，通关后逐关解锁。
// 需要现场演示全部内容时使用 ?demo=1 打开（解锁全部关卡）。
const search = typeof location !== 'undefined' ? location.search : '';
const demoParam = new URLSearchParams(search).get('demo');
export const DEMO_UNLOCK_ALL = demoParam === '1' || demoParam === 'true';

// 单文件分发包会把图片/音视频内联成 data URI 并写入 window.__WF_ASSET_MAP__；
// 源码/测试环境没有映射表时原样返回相对路径。
export function assetUrl(path) {
  const map = typeof globalThis !== 'undefined' ? globalThis.__WF_ASSET_MAP__ : null;
  return (map && map[path]) || path;
}

export const bossAssets = ['boss-1.png', 'boss-2.png', 'boss-3.png'];
export const bossMethods = ['霜蓝炮击', '双管连发', '裂空追踪'];
export const bossNames = ['BOSS 1', 'BOSS 2', 'BOSS 3'];
export const bossIcons = ['🟣', '⚙️', '🗿', '🐺', '👑', '🛸', '🐉', '☄️'];
export const ROLE_NAMES = ['BEGINNER', 'ROOKIE', 'SCOUT', 'HUNTER', 'VANGUARD', 'ELITE', 'LEGEND', 'ASCENDANT'];
export const MODE_LABELS = {
  meaning: '英文选中文',
  translate: '中文选英文',
  spell: '拼写填空',
  scene: '场景猜义',
  synonym: '同义词选择'
};
