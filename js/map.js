// map.js — 词坠城攀登图：六章自下而上的全屏关卡地图
// 只负责地图这一屏：章节/台阶/云锁/角色/掉落词/HUD；开局与页面切换通过 handlers 回调交给 ui.js
import { LEVELS, LEVELS_PER_CHAPTER, MAX_STARS, CHAPTERS, ALL_CHAPTERS, FULL_LEVELS, ROLE_NAMES, IS_DEMO_BUILD, assetUrl } from './config.js';
import { state, totalStars, clearedLevels, levelRecord, starsRequiredForChapter, chapterGateStatus } from './store.js';
import { chapterOf, gateOf } from './quiz.js';
import { pool, glosses, richMap, normalizeWord, cleanGloss, escapeHtml, shuffle } from './data.js';
import { speakWord } from './audio.js';

const $ = selector => document.querySelector(selector);
const MAX_FALLING = 5;
const FALL_INTERVAL = 1400;

let handlers = {};
let mapOpen = false;
let fallTimer = null;
let bubbleTimer = null;
let resizeTimer = null;
let bagCount = 0;
let fallQueue = [];

function reduceMotion() {
  return typeof document !== 'undefined' && document.body.classList.contains('reduce-motion');
}

function chapterName(index) {
  return CHAPTERS[index - 1]?.name || `第 ${index} 章`;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function starsMarkup(stars) {
  return [1, 2, 3].map(i => `<i class="${i <= stars ? 'on' : ''}">★</i>`).join('');
}

function chapterStarTotal(chapter) {
  let sum = 0;
  for (let gate = 1; gate <= LEVELS_PER_CHAPTER; gate++) {
    sum += Number(levelRecord((chapter - 1) * LEVELS_PER_CHAPTER + gate)?.stars) || 0;
  }
  return sum;
}

// 下一个尚未解锁的章节（全部解锁返回 0）
function nextLockedChapter() {
  if (state.unlocked >= LEVELS) return 0;
  for (let chapter = 1; chapter <= CHAPTERS.length; chapter++) {
    const firstLevel = (chapter - 1) * LEVELS_PER_CHAPTER + 1;
    if (firstLevel > state.unlocked) return chapter;
  }
  return 0;
}

// 章末关已通过但累计星光不足时，返回“下一章”的星光缺口；否则 null
function starBlockedNext(level) {
  if (gateOf(level) !== LEVELS_PER_CHAPTER || level >= LEVELS) return null;
  if (level + 1 <= state.unlocked) return null;
  const gate = chapterGateStatus(chapterOf(level + 1));
  return gate.met ? null : gate;
}

/* ---------- DOM 骨架 ---------- */

function ensureMap() {
  if ($('#chapterMap')) return;
  const root = document.createElement('div');
  root.id = 'chapterMap';
  root.className = 'chapter-map';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '词坠城攀登图');
  root.innerHTML = `
    <div class="map-veil" aria-hidden="true"></div>
    <header class="map-hud">
      <button class="map-back" id="mapBack" type="button" aria-label="返回首页">‹ 返回</button>
      <div class="map-now">
        <span class="map-kicker">${IS_DEMO_BUILD ? 'WORDFALL · 词坠城 · 演示版 DEMO' : 'WORDFALL · 词坠城'}</span>
        <strong id="mapNow">第 1 章 · 雨幕底层 · 第 1 关</strong>
        <small id="mapSub">已通过 0/30 关 · 答对 1 题即可通过</small>
      </div>
      <div class="map-hud-right">
        <span class="map-chip map-star-chip" id="mapStars" aria-label="总星数"><i aria-hidden="true">★</i><b>0</b><span>/ ${MAX_STARS}</span></span>
        <span class="map-chip map-bag-chip" id="mapBag" title="本次浏览中接住的词语，不写入存档">词袋 0</span>
        <button class="map-hud-btn map-role" id="mapRole" type="button" aria-label="角色形态与切换">
          <img id="mapRoleAvatar" src="${assetUrl('avatars/level-1-thumb.webp')}" alt="" width="34" height="34">
          <span id="mapRoleName">FORM 1</span>
        </button>
        <button class="map-hud-btn map-wrong" id="mapWrong" type="button" aria-label="打开记忆裂缝">记忆裂缝 <b id="mapWrongCount">0</b></button>
      </div>
    </header>
    <div class="map-scroll" id="mapScroll" tabindex="-1">
      <div class="map-world" id="mapWorld">
        <div class="map-sky" aria-hidden="true"><i></i><i></i><i></i></div>
        <svg class="map-trail" id="mapTrail" aria-hidden="true" focusable="false"><path d=""></path></svg>
        <div class="map-summit" id="mapSummit"></div>
        <div class="map-chapters" id="mapChapters"></div>
        <div class="map-base" aria-hidden="true"><span>词坠城 · 雨幕入口</span><small>从这里开始向上攀爬</small></div>
      </div>
    </div>
    <div class="map-fall" id="mapFall" aria-hidden="true"></div>
    <div class="map-bubble" id="mapBubble" role="status" aria-live="polite"></div>
  `;
  document.body.appendChild(root);
  $('#mapBack').addEventListener('click', () => handlers.onClose?.());
  $('#mapWrong').addEventListener('click', () => handlers.onWrongBook?.());
  $('#mapRole').addEventListener('click', () => handlers.onCharacter?.());
  window.addEventListener('resize', () => {
    if (!mapOpen) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => buildTrail(), 160);
  });
}

/* ---------- 章节与平台渲染 ---------- */

function buildGate(level) {
  const gate = gateOf(level);
  const chapter = chapterOf(level);
  const record = levelRecord(level);
  const stars = Number(record?.stars) || 0;
  const best = Number(record?.bestCorrect) || 0;
  const unlocked = level <= state.unlocked;
  const current = level === state.currentLevel;
  const cleared = stars > 0;
  const blocked = cleared ? starBlockedNext(level) : null;
  const side = level % 2 === 1 ? 'left' : 'right';

  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.level = String(level);
  button.className = [
    'map-gate',
    `side-${side}`,
    unlocked ? 'unlocked' : 'locked',
    cleared ? 'cleared' : '',
    current ? 'current' : '',
    gate === LEVELS_PER_CHAPTER ? 'is-final' : ''
  ].filter(Boolean).join(' ');
  button.disabled = !unlocked;

  let meta;
  if (!unlocked) meta = `完成第 ${level - 1} 关后解锁`;
  else if (current && cleared && blocked) meta = `当前所在 · 云层未散，还差 ${blocked.missing}★`;
  else if (cleared && blocked) meta = `已通过 · 云层未散，还差 ${blocked.missing}★`;
  else if (current && cleared) meta = `当前所在 · 历史最佳 ${best}/10`;
  else if (current) meta = '当前所在 · 答对 1 题即可通过';
  else if (cleared) meta = `已通过 · 历史最佳 ${best}/10`;
  else meta = '可挑战 · 答对 1 题即可通过';

  const stateLabel = !unlocked ? '未解锁' : current ? '当前关卡' : cleared ? `已通过，${stars} 星` : '可挑战';
  button.setAttribute('aria-label', `第 ${level} 关，第 ${chapter} 章 ${chapterName(chapter)} 第 ${gate} 阶，${stateLabel}${cleared ? `，历史最佳答对 ${best} 题` : ''}`);

  const avatarSrc = assetUrl(`avatars/level-${Math.min(8, Math.max(1, state.role))}-transparent.webp`);
  button.innerHTML = `
    <span class="gate-no" aria-hidden="true">${pad2(gate)}</span>
    <span class="gate-copy">
      <strong class="gate-title">第 ${gate} 关</strong>
      <span class="gate-stars" aria-hidden="true">${unlocked ? starsMarkup(stars) : '<i class="lock">🔒</i>'}</span>
      <small class="gate-meta">${escapeHtml(meta)}</small>
    </span>
    ${current ? `<img class="gate-avatar" id="mapGateAvatar" src="${avatarSrc}" alt="" draggable="false">` : ''}
  `;

  button.addEventListener('click', () => {
    if (!unlocked) return;
    // 先取出回调：closeChapterMap() 会清空 handlers
    const start = handlers.onStart;
    closeChapterMap();
    start?.(level);
  });
  return button;
}

function renderMap({ openedChapter } = {}) {
  const chaptersEl = $('#mapChapters');
  if (!chaptersEl) return;
  chaptersEl.innerHTML = '';
  const currentChapter = chapterOf(state.currentLevel);

  for (let chapter = CHAPTERS.length; chapter >= 1; chapter--) {
    const firstLevel = (chapter - 1) * LEVELS_PER_CHAPTER + 1;
    const chapterUnlocked = firstLevel <= state.unlocked;
    const meta = CHAPTERS[chapter - 1];
    const chapterStars = chapterStarTotal(chapter);

    const section = document.createElement('section');
    section.className = [
      'map-chapter',
      `chapter-${chapter}`,
      chapterUnlocked ? '' : 'cloud-locked',
      chapter === currentChapter ? 'is-current-chapter' : '',
      openedChapter === chapter ? 'just-opened' : ''
    ].filter(Boolean).join(' ');
    section.dataset.chapter = String(chapter);
    section.setAttribute('aria-label', `第 ${chapter} 章 · ${meta.name}`);

    const gates = document.createElement('div');
    gates.className = 'chapter-gates';
    for (let gate = LEVELS_PER_CHAPTER; gate >= 1; gate--) {
      gates.appendChild(buildGate((chapter - 1) * LEVELS_PER_CHAPTER + gate));
    }

    const body = document.createElement('div');
    body.className = 'chapter-body';
    body.innerHTML = `
      <header class="chapter-head">
        <span class="chapter-index">CHAPTER ${pad2(chapter)}</span>
        <div class="chapter-title">
          <h3 class="chapter-name">${escapeHtml(meta.name)}</h3>
          <span class="chapter-star-sum" aria-label="本章已获得 ${chapterStars} / 15 星">★ ${chapterStars}/15</span>
        </div>
        <p class="chapter-tagline">${escapeHtml(meta.tagline)}</p>
      </header>
    `;
    body.appendChild(gates);
    section.appendChild(body);

    if (!chapterUnlocked) {
      const need = starsRequiredForChapter(chapter);
      const gate = chapterGateStatus(chapter);
      const prevGate = firstLevel - 1;
      const prevCleared = prevGate >= 1 && (Number(levelRecord(prevGate)?.stars) || 0) > 0;
      // 已通关上一章章末但累计星光不足：云层因星光未散，给出缺口、进度与「去补星」入口
      const blocked = prevCleared && gate.missing > 0;
      const veil = document.createElement('div');
      veil.className = 'cloud-veil';
      if (blocked) {
        const pct = need > 0 ? Math.max(0, Math.min(100, Math.round((gate.have / need) * 100))) : 100;
        veil.innerHTML = '<div class="veil-lock veil-star">'
          + '<span class="veil-glyph" aria-hidden="true">☁</span>'
          + `<strong>第 ${chapter} 章 · ${escapeHtml(meta.name)}</strong>`
          + `<small class="veil-need">已抵云层 · 还差 ${gate.missing}★（累计 ${gate.have}/${need}★）</small>`
          + `<span class="veil-progress" role="img" aria-label="累计星光 ${gate.have} / ${need}"><i style="width:${pct}%"></i></span>`
          + '<button class="veil-farm" type="button">去补星</button>'
          + '</div>';
      } else {
        veil.innerHTML = '<div class="veil-lock">'
          + '<span class="veil-glyph" aria-hidden="true">☁</span>'
          + `<strong>第 ${chapter} 章 · ${escapeHtml(meta.name)}</strong>`
          + `<small>完成第 ${prevGate} 关并累计 ${need}★ 后云雾散开</small>`
          + `<small class="veil-have">当前累计 ${gate.have}★ · 还差 ${gate.missing}★</small>`
          + '</div>';
      }
      const farm = veil.querySelector('.veil-farm');
      if (farm) farm.addEventListener('click', () => jumpToStarFarm(chapter));
      section.appendChild(veil);
    }
    chaptersEl.appendChild(section);

    // 章节底部的云带：位于该章与下一章之间，锁定时更厚，解锁时向两侧散开
    if (chapter > 1) {
      const band = document.createElement('div');
      band.className = `cloud-band cloud-band-${chapter}${chapterUnlocked ? '' : ' is-locked'}${openedChapter === chapter ? ' is-parting' : ''}`;
      band.setAttribute('aria-hidden', 'true');
      band.innerHTML = '<i></i><i></i><i></i>';
      chaptersEl.appendChild(band);
    }
  }
}

function renderSummit() {
  const summit = $('#mapSummit');
  if (!summit) return;
  const total = totalStars();
  const cleared = clearedLevels();
  const allClear = cleared >= LEVELS;
  // 演示版只开放前 2 章，登顶区改为「演示版终点」；完全版保持天穹裂隙文案
  const summitKicker = IS_DEMO_BUILD ? 'DEMO · 试玩终点' : 'THE RIFT · 裂隙之巅';
  const summitTitle = IS_DEMO_BUILD ? '演示版终点' : '天穹裂隙';
  const summitDesc = IS_DEMO_BUILD
    ? `演示版开放前 ${CHAPTERS.length} 章 ${LEVELS} 关；完整版共 ${ALL_CHAPTERS.length} 章 ${FULL_LEVELS} 关，继续向上直至天穹裂隙。`
    : '所有坠落的词，都在这里等你接住。';
  summit.innerHTML = `
    <span class="summit-kicker">${summitKicker}</span>
    <h2>${summitTitle}</h2>
    <p class="summit-desc">${summitDesc}</p>
    <div class="summit-stars" aria-label="总星数 ${total} / ${MAX_STARS}">
      <i aria-hidden="true">★</i><strong>${total}</strong><span>/ ${MAX_STARS}</span>
    </div>
    ${allClear
      ? `<span class="summit-badge">${IS_DEMO_BUILD ? '演示版通关' : '已登顶'}</span>`
      : `<small class="summit-hint">已通过 ${cleared}/${LEVELS} 关 · 完成第 ${LEVELS} 关后${IS_DEMO_BUILD ? '抵达演示版终点' : '登顶'}</small>`}
  `;
}

function updateHud() {
  const chapter = chapterOf(state.currentLevel);
  const gate = gateOf(state.currentLevel);
  const now = $('#mapNow');
  if (now) now.textContent = `第 ${chapter} 章 · ${chapterName(chapter)} · 第 ${gate} 关`;
  const sub = $('#mapSub');
  if (sub) sub.textContent = `已通过 ${clearedLevels()}/${LEVELS} 关 · 答对 1 题即可通过`;
  const starChip = $('#mapStars');
  if (starChip) {
    const total = totalStars();
    const lockedChapter = nextLockedChapter();
    const gate = lockedChapter ? chapterGateStatus(lockedChapter) : null;
    const needTag = gate && gate.missing > 0 ? `<em class="map-star-need">距第 ${lockedChapter} 章 −${gate.missing}★</em>` : '';
    starChip.innerHTML = `<i aria-hidden="true">★</i><b>${total}</b><span>/ ${MAX_STARS}</span>${needTag}`;
    starChip.setAttribute('aria-label', `总星数 ${total} / ${MAX_STARS}${gate && gate.missing > 0 ? `，距第 ${lockedChapter} 章还差 ${gate.missing} 星` : ''}`);
  }
  const wrongCount = $('#mapWrongCount');
  if (wrongCount) wrongCount.textContent = String(state.wrongWords.length);
  const bag = $('#mapBag');
  if (bag) bag.textContent = `词袋 ${bagCount}`;
  const role = Math.min(8, Math.max(1, state.role));
  const avatar = $('#mapRoleAvatar');
  if (avatar) avatar.src = assetUrl(`avatars/level-${role}-thumb.webp`);
  const roleName = $('#mapRoleName');
  if (roleName) roleName.textContent = `FORM ${role} · ${ROLE_NAMES[role - 1]}`;
}

// 角色切换 / 错词本操作后刷新地图上的角色与计数
export function refreshChapterMapHud() {
  if (!mapOpen) return;
  updateHud();
  const gateAvatar = $('#mapGateAvatar');
  if (gateAvatar) gateAvatar.src = assetUrl(`avatars/level-${Math.min(8, Math.max(1, state.role))}-transparent.webp`);
}

/* ---------- 轨迹线与定位 ---------- */

function buildTrail() {
  if (!mapOpen) return;
  const world = $('#mapWorld');
  const trail = $('#mapTrail');
  const path = trail?.querySelector('path');
  if (!world || !trail || !path) return;
  const worldRect = world.getBoundingClientRect();
  const points = [];
  const base = $('#mapBase');
  if (base) {
    const rect = base.getBoundingClientRect();
    points.push({ x: rect.left + rect.width / 2 - worldRect.left, y: rect.top - worldRect.top + 6 });
  }
  const gates = [...world.querySelectorAll('.map-gate')].sort((a, b) => Number(a.dataset.level) - Number(b.dataset.level));
  for (const gate of gates) {
    const rect = gate.getBoundingClientRect();
    points.push({ x: rect.left + rect.width / 2 - worldRect.left, y: rect.top + rect.height / 2 - worldRect.top });
  }
  const summit = $('#mapSummit');
  if (summit) {
    const rect = summit.getBoundingClientRect();
    points.push({ x: rect.left + rect.width / 2 - worldRect.left, y: rect.bottom - worldRect.top - 26 });
  }
  if (points.length < 2) return;
  const width = Math.max(1, world.offsetWidth);
  const height = Math.max(1, world.scrollHeight);
  trail.setAttribute('viewBox', `0 0 ${width} ${height}`);
  trail.setAttribute('width', width);
  trail.setAttribute('height', height);
  path.setAttribute('d', points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' '));
}

function scrollToCurrent() {
  const scroll = $('#mapScroll');
  const gate = $('.map-gate.current') || $('.map-gate');
  if (!scroll || !gate) return;
  const scrollRect = scroll.getBoundingClientRect();
  const gateRect = gate.getBoundingClientRect();
  const target = scroll.scrollTop + (gateRect.top - scrollRect.top) - scroll.clientHeight * 0.54;
  const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
  scroll.scrollTop = Math.max(0, Math.min(max, target));
}

/* ---------- 补星引导：云层星光不足时跳到最值得补的一阶 ---------- */

function compareScore(a, b) {
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

// 优先上一章里星数最低（1★→2★ 门槛最低）的已通关台阶；同星数靠近章末的优先；没有再全校找
function starFarmTarget(chapter) {
  const prevChapter = Math.max(1, chapter - 1);
  let best = null;
  for (let level = 1; level <= LEVELS && level <= state.unlocked; level++) {
    const stars = Number(levelRecord(level)?.stars) || 0;
    if (stars >= 3) continue;
    const inPrev = chapterOf(level) === prevChapter;
    const score = [
      inPrev ? 0 : 1,
      stars,
      Math.abs(level - prevChapter * LEVELS_PER_CHAPTER),
      level
    ];
    if (!best || compareScore(score, best.score) < 0) best = { level, score };
  }
  return best ? best.level : 0;
}

function jumpToStarFarm(chapter) {
  const target = starFarmTarget(chapter);
  if (!target) return;
  const scroll = $('#mapScroll');
  const gate = document.querySelector(`.map-gate[data-level="${target}"]`);
  if (!scroll || !gate || gate.disabled) return;
  const scrollRect = scroll.getBoundingClientRect();
  const gateRect = gate.getBoundingClientRect();
  const top = scroll.scrollTop + (gateRect.top - scrollRect.top) - scroll.clientHeight * 0.5;
  const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
  scroll.scrollTo({
    top: Math.max(0, Math.min(max, top)),
    behavior: reduceMotion() ? 'auto' : 'smooth'
  });
  document.querySelectorAll('.map-gate.star-target').forEach(el => el.classList.remove('star-target'));
  gate.classList.add('star-target');
  setTimeout(() => gate.classList.remove('star-target'), 3200);
  try { gate.focus({ preventScroll: true }); } catch { gate.focus(); }
}

function animateClimb(climbFrom) {
  if (!climbFrom || climbFrom === state.currentLevel) return;
  const oldGate = document.querySelector(`.map-gate[data-level="${climbFrom}"]`);
  const avatar = document.querySelector('.map-gate.current .gate-avatar');
  if (!oldGate || !avatar) return;
  const charRect = avatar.getBoundingClientRect();
  const oldRect = oldGate.getBoundingClientRect();
  const dx = (oldRect.left + oldRect.width * 0.68) - (charRect.left + charRect.width / 2);
  const dy = (oldRect.top + oldRect.height / 2) - (charRect.top + charRect.height / 2);
  avatar.style.setProperty('--climb-x', `${dx.toFixed(1)}px`);
  avatar.style.setProperty('--climb-y', `${dy.toFixed(1)}px`);
  avatar.classList.remove('climbing');
  void avatar.offsetWidth;
  avatar.classList.add('climbing');
  setTimeout(() => avatar.classList.remove('climbing'), 1700);
}

/* ---------- 掉落词语 ---------- */

function collectFallWords(level, count) {
  const targets = [level, Math.min(LEVELS, level + 1)].map(item => Math.min(5, 1 + Math.floor((item - 1) / 6)));
  const candidates = [];
  const seen = new Set();
  for (const [rawWord, rawLevel] of pool) {
    const word = normalizeWord(rawWord);
    if (!word || seen.has(word)) continue;
    const gloss = glosses[word];
    if (!gloss) continue;
    const meaning = cleanGloss(gloss);
    if (!meaning || meaning === '暂无释义') continue;
    const wordLevel = Number(rawLevel) || 1;
    if (!targets.some(target => Math.abs(wordLevel - target) <= 1)) continue;
    seen.add(word);
    candidates.push(word);
  }
  return shuffle(candidates).slice(0, count);
}

function nextFallWord() {
  if (!fallQueue.length) fallQueue = collectFallWords(state.currentLevel, 16);
  return fallQueue.shift() || '';
}

function stopFallingWords() {
  if (fallTimer) {
    clearInterval(fallTimer);
    fallTimer = null;
  }
  const layer = $('#mapFall');
  if (layer) layer.innerHTML = '';
  fallQueue = [];
}

function showWordBubble(word, anchor) {
  const bubble = $('#mapBubble');
  if (!bubble) return;
  const meaning = cleanGloss(glosses[word] || '') || '暂无释义';
  const phonetic = richMap[word]?.phonetic ? `<i>${escapeHtml(richMap[word].phonetic)}</i>` : '';
  bubble.innerHTML = `<strong>${escapeHtml(word)}</strong>${phonetic}<span>${escapeHtml(meaning)}</span>`;
  bubble.classList.remove('show', 'below');
  let left = window.innerWidth / 2;
  let top = 132;
  let below = false;
  if (anchor && anchor.isConnected) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom > 60 && rect.top < window.innerHeight - 20) {
      left = rect.left + rect.width / 2;
      if (rect.top < 190) {
        below = true;
        top = rect.bottom + 12;
      } else {
        top = rect.top - 14;
      }
    }
  }
  const margin = 148;
  bubble.style.left = `${Math.max(margin, Math.min(window.innerWidth - margin, left))}px`;
  bubble.style.top = `${top}px`;
  if (below) bubble.classList.add('below');
  void bubble.offsetWidth;
  bubble.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => bubble.classList.remove('show', 'below'), 2800);
}

function catchFallingWord(button, word) {
  if (!button.isConnected || button.classList.contains('caught')) return;
  const avatar = document.querySelector('.map-gate.current .gate-avatar');
  const wordRect = button.getBoundingClientRect();
  // 固定到当前位置后再做飞向角色的动画，避免动画被重置时位置跳变
  button.style.animation = 'none';
  button.style.position = 'fixed';
  button.style.left = `${wordRect.left}px`;
  button.style.top = `${wordRect.top}px`;
  button.style.margin = '0';
  button.style.width = `${wordRect.width}px`;
  button.style.height = `${wordRect.height}px`;
  if (avatar && !reduceMotion()) {
    const charRect = avatar.getBoundingClientRect();
    button.style.setProperty('--fly-x', `${(charRect.left + charRect.width / 2 - (wordRect.left + wordRect.width / 2)).toFixed(0)}px`);
    button.style.setProperty('--fly-y', `${(charRect.top + charRect.height / 2 - (wordRect.top + wordRect.height / 2)).toFixed(0)}px`);
  }
  void button.offsetWidth;
  button.classList.add('caught');
  setTimeout(() => button.remove(), 600);
  bagCount += 1;
  const bag = $('#mapBag');
  if (bag) bag.textContent = `词袋 ${bagCount}`;
  showWordBubble(word, avatar);
  speakWord(word);
}

function makeFallingButton(word) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fall-word';
  button.tabIndex = -1;
  button.setAttribute('aria-hidden', 'true');
  button.textContent = word;
  button.dataset.word = word;
  button.addEventListener('click', () => catchFallingWord(button, word));
  return button;
}

function spawnFallingWord() {
  if (!mapOpen || document.hidden) return;
  const layer = $('#mapFall');
  if (!layer) return;
  if (layer.querySelectorAll('.fall-word:not(.caught)').length >= MAX_FALLING) return;
  const word = nextFallWord();
  if (!word) return;
  const button = makeFallingButton(word);
  button.style.left = `${(5 + Math.random() * 82).toFixed(1)}vw`;
  button.style.fontSize = `${(13 + Math.random() * 11).toFixed(0)}px`;
  const duration = 9 + Math.random() * 5;
  button.style.setProperty('--dur', `${duration.toFixed(1)}s`);
  button.style.setProperty('--sway', `${(Math.random() * 90 - 45).toFixed(0)}px`);
  button.style.animationDelay = `${(Math.random() * 0.5).toFixed(2)}s`;
  button.addEventListener('animationend', event => {
    if (event.animationName === 'wordFall') button.remove();
  });
  layer.appendChild(button);
  setTimeout(() => { if (button.isConnected && !button.classList.contains('caught')) button.remove(); }, (duration + 1.5) * 1000);
}

function startFallingWords() {
  stopFallingWords();
  const layer = $('#mapFall');
  if (!layer) return;
  if (reduceMotion()) {
    // 减少动效：不飘落，改为静置在画面上的词语（仍可点击）
    const words = collectFallWords(state.currentLevel, 8);
    words.forEach((word, index) => {
      const button = makeFallingButton(word);
      button.classList.add('static');
      button.style.left = `${8 + ((index * 37 + 13) % 76)}vw`;
      button.style.top = `${18 + ((index * 23 + 7) % 58)}vh`;
      button.style.fontSize = `${13 + (index % 4) * 2}px`;
      layer.appendChild(button);
    });
    return;
  }
  spawnFallingWord();
  fallTimer = setInterval(spawnFallingWord, FALL_INTERVAL);
}

/* ---------- 对外入口 ---------- */

export function isChapterMapOpen() {
  return mapOpen;
}

export function refreshChapterMapMotion() {
  if (mapOpen) startFallingWords();
}

export function openChapterMap(options = {}) {
  ensureMap();
  handlers = options.handlers || {};
  const { climbFrom = null, openedChapter = null, starFarmChapter = 0 } = options;
  mapOpen = true;
  bagCount = 0;

  renderMap({ openedChapter });
  renderSummit();
  updateHud();

  const root = $('#chapterMap');
  root.classList.add('show');
  document.body.classList.add('map-open');
  document.dispatchEvent(new Event('wordfall:mapchange'));

  const scroll = $('#mapScroll');
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
  requestAnimationFrame(() => {
    scrollToCurrent();
    requestAnimationFrame(() => {
      buildTrail();
      animateClimb(climbFrom);
    });
  });

  startFallingWords();
  const currentGate = document.querySelector('.map-gate.current');
  if (currentGate && typeof currentGate.focus === 'function') {
    try { currentGate.focus({ preventScroll: true }); } catch { currentGate.focus(); }
  }
  // 从结算页「返回攀登图补星」进来：等首帧定位完成后再滚到最值得补的台阶并高亮
  if (starFarmChapter) {
    setTimeout(() => { if (mapOpen) jumpToStarFarm(starFarmChapter); }, reduceMotion() ? 60 : 420);
  }
}

export function closeChapterMap() {
  mapOpen = false;
  stopFallingWords();
  clearTimeout(bubbleTimer);
  clearTimeout(resizeTimer);
  $('#mapBubble')?.classList.remove('show', 'below');
  $('#chapterMap')?.classList.remove('show');
  document.body.classList.remove('map-open');
  document.dispatchEvent(new Event('wordfall:mapchange'));
  handlers = {};
}
