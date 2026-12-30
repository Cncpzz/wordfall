// store.js — 运行时状态、学习记录与持久化入口
import { LEVELS, LEVELS_PER_CHAPTER, CHAPTERS, TOTAL, STAR_THRESHOLDS, STAR_GATE_STEP, DEMO_UNLOCK_ALL } from './config.js';
import { normalizeWord } from './data.js';
import { loadCampaign, saveCampaign } from './storage.js';

const loaded = loadCampaign();
const saved = loaded.data || {};

export const state = {
  // 正在游玩的关卡（选关、重玩、结算时使用，不直接代表进度）
  level: Math.min(LEVELS, Math.max(1, saved.level || 1)),
  // 进度指针：玩家当前推进到的关卡，由存档 level 字段持久化，重玩旧关不会回退
  currentLevel: Math.min(LEVELS, Math.max(1, saved.level || 1)),
  unlocked: DEMO_UNLOCK_ALL ? LEVELS : Math.min(LEVELS, Math.max(1, saved.unlocked || saved.level || 1)),
  question: 0,
  correct: 0,
  answered: false,
  current: null,
  mode: 'meaning',
  used: new Set(),
  seenWords: new Set(saved.seenWords || []),
  wrongWords: saved.wrongWords || [],
  role: Math.min(8, Math.max(1, saved.role || 1)),
  combo: 0,
  maxCombo: 0,
  startedAt: 0,
  wrongAttempts: saved.wrongAttempts || {},
  correctStreak: saved.correctStreak || 0,
  mastery: saved.mastery || {},
  levels: saved.levels || {},
  levelWrongStart: [],
  levelWrongCount: 0,
  levelMastered: [],
  reviewOnly: false,
  // 错词本专项复习会话：{ words: string[], index: number, correct: number } | null
  reviewSession: null,
  // 本关已插入的到期复习词数量（每关 startLevel 归零，quiz.sourceWord 限流用）
  levelReviewCount: 0,
  modePlan: [],
  richBag: [],
  lastRichWord: '',
  audio: null,
  musicContext: null,
  musicGain: null,
  musicTimer: null,
  musicTheme: '',
  bossTrack: null,
  storageWarning: loaded.warning,
  storageStatus: 'ok'
};

export function save() {
  if (DEMO_UNLOCK_ALL) state.unlocked = LEVELS;
  const result = saveCampaign(state);
  const previous = state.storageStatus;
  state.storageStatus = result.status;
  if (result.status !== 'ok' && previous !== result.status) {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('wordfall:storage', { detail: result }));
    }
  }
  return result;
}

// 星级规则：答对 0 题不通过（0★）；1–5 题通过 1★；6–8 题 2★；9–10 题 3★ 满星
export function starsForCorrect(correct) {
  const n = Math.max(0, Math.min(TOTAL, Math.trunc(Number(correct) || 0)));
  if (n <= 0) return 0;
  if (n >= STAR_THRESHOLDS.three) return 3;
  if (n >= STAR_THRESHOLDS.two) return 2;
  return 1;
}

export function levelRecord(level) {
  return state.levels[String(level)] || null;
}

// 关卡 → 章节 / 台阶（与 quiz.js 的 chapterOf / gateOf 同义，避免 store ↔ quiz 循环依赖）
function chapterOfLevel(level) {
  return Math.floor((level - 1) / LEVELS_PER_CHAPTER) + 1;
}

function gateOfLevel(level) {
  return ((level - 1) % LEVELS_PER_CHAPTER) + 1;
}

// 云层星光门槛：解锁第 N 章需累计总星数 ≥ 8 × (N − 1)，第 1 章无门槛
export function starsRequiredForChapter(chapter) {
  const n = Math.max(1, Math.trunc(Number(chapter) || 1));
  return STAR_GATE_STEP * (n - 1);
}

// 某一章的星光达标情况：{ chapter, need, have, met, missing }
export function chapterGateStatus(chapter, stars = totalStars()) {
  const n = Math.min(CHAPTERS.length, Math.max(1, Math.trunc(Number(chapter) || 1)));
  const need = starsRequiredForChapter(n);
  const have = Math.max(0, Math.trunc(Number(stars) || 0));
  return { chapter: n, need, have, met: have >= need, missing: Math.max(0, need - have) };
}

// 从第 1 关起连续通过的关数（用于推进解锁：上一关通过才解锁下一关）
export function clearedRun() {
  let run = 0;
  while (run < LEVELS && (Number(state.levels[String(run + 1)]?.stars) || 0) > 0) run++;
  return run;
}

// 结算一关的进度变化（纯函数）：
// 1) 通过才解锁下一关；重玩已通过的低关卡不会把“当前关卡”拉回去（指针只进不退）。
// 2) 跨章要过星光门槛：解锁第 N 章第 1 阶需累计总星 starsAfter ≥ 8 × (N − 1)；
//    未达标时解锁与指针停在章末最后一阶，starBlocked 返回缺口，补星后的任一次结算会再次尝试放行。
// 3) 老存档已解锁的章节不回退（nextUnlocked 只会 ≥ 传入的 unlocked）。
export function resolveClear({ playedLevel, currentLevel, unlocked, correct, starsAfter = 0, clearedThrough = null }) {
  const played = Math.min(LEVELS, Math.max(1, Math.trunc(Number(playedLevel) || 1)));
  const current = Math.min(LEVELS, Math.max(1, Math.trunc(Number(currentLevel) || 1)));
  const unlockedNow = Math.min(LEVELS, Math.max(1, Math.trunc(Number(unlocked) || 1)));
  const starCount = starsForCorrect(correct);
  const passed = starCount > 0;
  const stars = Math.max(0, Math.trunc(Number(starsAfter) || 0));
  const explicitCleared = clearedThrough == null ? 0 : Math.max(0, Math.trunc(Number(clearedThrough) || 0));
  const cleared = Math.min(LEVELS, Math.max(passed ? played : 0, explicitCleared));

  let nextUnlocked = unlockedNow;
  let openedChapter = 0;
  let starBlocked = null;
  while (nextUnlocked < LEVELS) {
    const next = nextUnlocked + 1;
    if (next - 1 > cleared) break; // 上一关尚未通过
    if (next > 1 && gateOfLevel(next) === 1) {
      const chapter = chapterOfLevel(next);
      const gate = chapterGateStatus(chapter, stars);
      if (!gate.met) {
        starBlocked = { chapter: gate.chapter, need: gate.need, have: gate.have, missing: gate.missing };
        break;
      }
      openedChapter = chapter;
    }
    nextUnlocked = next;
  }
  const nextCurrentLevel = passed || nextUnlocked > unlockedNow ? Math.max(current, nextUnlocked) : current;
  return {
    stars: starCount,
    passed,
    nextUnlocked,
    nextCurrentLevel,
    advanced: nextCurrentLevel > current,
    openedChapter,
    starBlocked
  };
}

export function totalStars() {
  return Object.values(state.levels).reduce((sum, record) => sum + (Number(record?.stars) || 0), 0);
}

export function clearedLevels() {
  return Object.values(state.levels).filter(record => (Number(record?.stars) || 0) > 0).length;
}

// 记录一关成绩（保留历史最高星数与最佳答对数），返回本次评定结果
export function recordLevelResult(level, correct) {
  const n = Math.max(0, Math.min(TOTAL, Math.trunc(Number(correct) || 0)));
  const stars = starsForCorrect(n);
  const key = String(level);
  const previous = state.levels[key] || { stars: 0, bestCorrect: 0, clearedAt: 0 };
  const record = {
    stars: Math.max(Number(previous.stars) || 0, stars),
    bestCorrect: Math.max(Number(previous.bestCorrect) || 0, n),
    clearedAt: Number(previous.clearedAt) || (stars > 0 ? Date.now() : 0)
  };
  if (stars > 0 || n > 0 || state.levels[key]) state.levels[key] = record;
  return { passed: stars > 0, stars, record };
}

export function recordFor(word) {
  const key = normalizeWord(word);
  if (!key) return null;
  if (!state.mastery[key]) {
    state.mastery[key] = {
      level: 0,
      wrongCount: state.wrongAttempts[key] || 0,
      correctStreak: 0,
      lastAnsweredAt: 0,
      nextReviewAt: 0,
      mastered: false
    };
  }
  const record = state.mastery[key];
  record.level = Number(record.level) || 0;
  record.wrongCount = Number(record.wrongCount) || 0;
  record.correctStreak = Number(record.correctStreak) || 0;
  record.lastAnsweredAt = Number(record.lastAnsweredAt) || 0;
  record.nextReviewAt = Number(record.nextReviewAt) || 0;
  record.mastered = Boolean(record.mastered);
  return record;
}

export function reviewDelay(record, ok) {
  if (!ok) {
    const penalty = Math.min(4, Math.max(0, record.wrongCount - 1));
    return Math.max(20, 60 - penalty * 10) * 1000;
  }
  const intervals = [60, 300, 1200, 3600, 21600, 86400, 259200];
  return intervals[Math.min(intervals.length - 1, record.correctStreak)] * 1000;
}

export function formatReviewTime(timestamp) {
  if (!timestamp) return '等待首次复习';
  const delta = timestamp - Date.now();
  if (delta <= 0) return '现在可复习';
  if (delta < 60000) return `${Math.ceil(delta / 1000)}秒后`;
  if (delta < 3600000) return `${Math.ceil(delta / 60000)}分钟后`;
  if (delta < 86400000) return `${Math.ceil(delta / 3600000)}小时后`;
  return `${Math.ceil(delta / 86400000)}天后`;
}

export function formatAnsweredTime(timestamp) {
  if (!timestamp) return '尚未答题';
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function masteryStatus(record) {
  if (record?.mastered) return '已掌握';
  if ((record?.level || 0) >= 3) return '熟练提升';
  return '初学中';
}

export function updateMastery(word, ok) {
  const key = normalizeWord(word);
  const record = recordFor(key);
  if (!record) return;
  record.lastAnsweredAt = Date.now();
  if (ok) {
    record.correctStreak++;
    record.level = Math.min(6, record.level + 1);
    record.nextReviewAt = record.lastAnsweredAt + reviewDelay(record, true);
    if (record.correctStreak >= 3 && record.level >= 3) record.mastered = true;
    if (record.mastered) {
      record.nextReviewAt = Math.max(record.nextReviewAt, record.lastAnsweredAt + 259200000);
      state.levelMastered.push(key);
    }
  } else {
    record.wrongCount++;
    record.correctStreak = 0;
    record.level = Math.max(0, record.level - 1);
    record.mastered = false;
    record.nextReviewAt = record.lastAnsweredAt + reviewDelay(record, false);
    if (!state.levelWrongStart.includes(key)) state.levelWrongStart.push(key);
  }
  state.wrongAttempts[key] = record.wrongCount;
  save();
}

export function masteryLabel(record) {
  if (!record) return '未训练';
  if (record.mastered) return '已掌握';
  return `熟练度 ${record.level}/6`;
}
