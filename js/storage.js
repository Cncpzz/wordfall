// storage.js — 存档读取、校验、迁移与容错写入
import { STORAGE_KEY, SCHEMA_VERSION, LEVELS, TOTAL } from './config.js';

const BACKUP_SUFFIX = ':corrupt';
const MAX_MASTERY_RECORDS = 6000;

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function sanitizeWords(list, max) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const word = String(item || '').toLowerCase().trim();
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

function sanitizeCounterMap(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(map)) {
    const key = String(rawKey || '').toLowerCase().trim();
    if (!key) continue;
    out[key] = clampInt(rawValue, 0, 999999, 0);
    if (++count >= MAX_MASTERY_RECORDS) break;
  }
  return out;
}

function sanitizeMastery(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out = {};
  let count = 0;
  for (const [rawKey, rawRecord] of Object.entries(map)) {
    const key = String(rawKey || '').toLowerCase().trim();
    if (!key || !rawRecord || typeof rawRecord !== 'object' || Array.isArray(rawRecord)) continue;
    out[key] = {
      level: clampInt(rawRecord.level, 0, 6, 0),
      wrongCount: clampInt(rawRecord.wrongCount, 0, 999999, 0),
      correctStreak: clampInt(rawRecord.correctStreak, 0, 999999, 0),
      lastAnsweredAt: clampInt(rawRecord.lastAnsweredAt, 0, Number.MAX_SAFE_INTEGER, 0),
      nextReviewAt: clampInt(rawRecord.nextReviewAt, 0, Number.MAX_SAFE_INTEGER, 0),
      mastered: Boolean(rawRecord.mastered)
    };
    if (++count >= MAX_MASTERY_RECORDS) break;
  }
  return out;
}

// 每关记录：{ "1": { stars, bestCorrect, clearedAt }, ... }，键为关卡号
function sanitizeLevelRecords(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out = {};
  for (const [rawKey, rawRecord] of Object.entries(map)) {
    const level = Number(rawKey);
    if (!Number.isInteger(level) || level < 1 || level > LEVELS) continue;
    if (!rawRecord || typeof rawRecord !== 'object' || Array.isArray(rawRecord)) continue;
    const stars = clampInt(rawRecord.stars, 0, 3, 0);
    const bestCorrect = clampInt(rawRecord.bestCorrect, 0, TOTAL, 0);
    if (!stars && !bestCorrect) continue;
    out[String(level)] = {
      stars,
      bestCorrect,
      clearedAt: clampInt(rawRecord.clearedAt, 0, Number.MAX_SAFE_INTEGER, 0)
    };
  }
  return out;
}

// 固定按关卡号 1..LEVELS 输出，保证存档键顺序稳定
function orderLevelRecords(records) {
  const out = {};
  for (let level = 1; level <= LEVELS; level++) {
    const record = records[String(level)];
    if (record) out[String(level)] = record;
  }
  return out;
}

// 将任意版本/任意脏数据规范化为当前 schema；旧版无 version 的存档走同一套字段兼容逻辑
export function sanitizeCampaign(raw) {
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const level = clampInt(data.level, 1, LEVELS, 1);
  const unlocked = clampInt(data.unlocked ?? data.level, 1, LEVELS, level);
  const records = sanitizeLevelRecords(data.levels);
  // v2 及更早存档没有 levels 字段：已解锁的关卡视为已通过，补 1★（第 30 关已解锁时同样按通过处理）
  if (!data.levels) {
    for (let i = 1; i < unlocked; i++) {
      records[String(i)] = { stars: 1, bestCorrect: 0, clearedAt: 0 };
    }
    if (unlocked >= LEVELS) {
      records[String(LEVELS)] = { stars: 1, bestCorrect: 0, clearedAt: 0 };
    }
  }
  return {
    version: SCHEMA_VERSION,
    level,
    unlocked,
    role: clampInt(data.role, 1, 8, 1),
    wrongWords: sanitizeWords(data.wrongWords, 200),
    seenWords: sanitizeWords(data.seenWords, 7000),
    wrongAttempts: sanitizeCounterMap(data.wrongAttempts),
    correctStreak: clampInt(data.correctStreak, 0, 999999, 0),
    mastery: sanitizeMastery(data.mastery),
    levels: orderLevelRecords(records)
  };
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// 返回 { data, warning }；warning: null | 'unavailable' | 'corrupt'
// 损坏的原始字符串会尽量备份到 wordfall-campaign:corrupt，避免用户数据被无声抹掉
export function loadCampaign(storage) {
  const store = resolveStorage(storage);
  if (!store) return { data: null, warning: 'unavailable' };
  let raw;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return { data: null, warning: 'unavailable' };
  }
  if (!raw) return { data: null, warning: null };
  let parsed;
  try {
    parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid-shape');
  } catch {
    try { store.setItem(STORAGE_KEY + BACKUP_SUFFIX, raw); } catch { /* 备份失败不阻塞应用启动 */ }
    try { store.removeItem(STORAGE_KEY); } catch { /* 忽略清理失败 */ }
    return { data: null, warning: 'corrupt' };
  }
  return { data: sanitizeCampaign(parsed), warning: null };
}

// 存档里的 level 字段表示“进度指针”（当前关卡），不是本次正在重玩的关卡
function pointerLevel(state) {
  return state.currentLevel ?? state.level;
}

export function buildPayload(state, { includeSeenWords = true } = {}) {
  const payload = {
    version: SCHEMA_VERSION,
    level: pointerLevel(state),
    unlocked: state.unlocked,
    role: state.role,
    wrongWords: state.wrongWords,
    wrongAttempts: state.wrongAttempts,
    correctStreak: state.correctStreak,
    mastery: state.mastery,
    levels: state.levels || {}
  };
  if (includeSeenWords) payload.seenWords = [...state.seenWords];
  return payload;
}

// 返回 { status: 'ok' | 'trimmed' | 'failed', reason? }
// 配额不足时分级降级：先去掉 seenWords，再退化为最小进度存档
export function saveCampaign(state, storage) {
  const store = resolveStorage(storage);
  if (!store) return { status: 'failed', reason: 'unavailable' };
  const attempt = payload => {
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (error) {
      return error;
    }
  };

  let result = attempt(buildPayload(state));
  if (result === true) return { status: 'ok' };

  result = attempt(buildPayload(state, { includeSeenWords: false }));
  if (result === true) return { status: 'trimmed', reason: 'quota-seen-words' };

  // 最小进度存档：保留星级记录与错词（合计约 1–2KB），只丢弃可以重建的熟练度与已见词
  result = attempt({
    version: SCHEMA_VERSION,
    level: pointerLevel(state),
    unlocked: state.unlocked,
    role: state.role,
    wrongWords: state.wrongWords || [],
    levels: state.levels || {}
  });
  if (result === true) return { status: 'trimmed', reason: 'quota-minimal' };

  return { status: 'failed', reason: String(result?.name || result) };
}
