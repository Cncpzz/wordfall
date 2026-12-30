// ui.js — 界面渲染、答题交互与弹层
import {
  TOTAL, LEVELS, CHAPTERS, ALL_CHAPTERS, FULL_LEVELS, IS_DEMO_BUILD, assetUrl, bossAssets, bossMethods, bossNames, bossIcons,
  ROLE_NAMES, MODE_LABELS
} from './config.js';
import {
  normalizeWord, sentenceCase, escapeHtml, escapeRegExp, makeWord, wordMeta,
  richMap, allWords
} from './data.js';
import {
  state, save, recordFor, updateMastery, formatReviewTime, formatAnsweredTime,
  masteryStatus, recordLevelResult, resolveClear, totalStars, clearedRun
} from './store.js';
import { chapterOf, gateOf, progressLabel, modeFor, buildOptions, isCorrectAnswer, nextWord, buildModePlan, nextRichWord, targetForLevel } from './quiz.js';
import { playMusic, stopMusic, playBossSfx, playTone, speakWord } from './audio.js';
import { openChapterMap, closeChapterMap, refreshChapterMapHud } from './map.js';

const $ = selector => document.querySelector(selector);
const avatarCache = new Map();

// 通关后回到地图时触发攀爬动画：从刚通过的台阶爬到新解锁的台阶
let pendingClimbFrom = 0;
let pendingOpenedChapter = 0;
// 星光不足时从结算页点「返回攀登图补星」：打开地图后自动跳到可补星的台阶
let pendingStarFarm = 0;
// 错词本当前筛选/排序后的可见词列表（未勾选时「专项复习」默认练这一批）
let lastVisibleWrong = [];
// 答题对错全屏特效的定时器：连续作答时先清掉上一次，避免上一题的收尾把当前特效提前关掉
let burstTimer = 0;

function setRpgTitle(text) {
  const title = $('.rpg-title');
  if (title && title.firstChild) title.firstChild.textContent = text;
}

export function warmAvatars(roles = [state.role]) {
  if (typeof Image === 'undefined') return;
  for (const role of new Set(roles)) {
    if (role < 1 || role > 8) continue;
    const src = assetUrl(`avatars/level-${role}-transparent.webp`);
    if (!avatarCache.has(src)) {
      const image = new Image();
      image.decoding = 'async';
      image.src = src;
      avatarCache.set(src, image);
    }
  }
}

function metaFacts(meta) {
  const facts = [];
  if (meta.pos) facts.push(`词性：${meta.pos}`);
  if (meta.phonetic) facts.push(`音标：${meta.phonetic}`);
  return facts.join(' · ');
}

function buildFeedbackHtml(ok, meta) {
  const rows = [];
  // 精讲词的细节由下方精讲卡完整展示，这里只保留判定行与动作按钮，避免重复
  if (!state.current?.rich) {
    const facts = metaFacts(meta);
    if (facts) rows.push(`<span>${escapeHtml(facts)}</span>`);
    if (meta.meaning && meta.meaning !== '暂无释义') rows.push(`<span>释义：${escapeHtml(meta.meaning)}</span>`);
    if (meta.sentence) {
      rows.push(`<span>例句：${escapeHtml(sentenceCase(meta.sentence))}</span>`);
      if (meta.sentenceZh) rows.push(`<span>译文：${escapeHtml(meta.sentenceZh)}</span>`);
    }
    if (meta.collocation) rows.push(`<span>搭配：${escapeHtml(meta.collocation)}</span>`);
    if (!ok && meta.confuse) rows.push(`<span>易混淆提示：${escapeHtml(meta.confuse)}</span>`);
  }
  if (ok) {
    const speak = state.current?.rich ? '' : '<button type="button" class="speak-word" id="speakCurrent">🔊 发音</button>';
    return `<strong>回答正确 · COMBO ${state.combo} · PERFECT</strong>${rows.join('')}${speak}`
      + '<div class="feedback-actions"><button type="button" id="reviewCurrent">再复习一次</button>'
      + '<button type="button" id="nextFromFeedback">下一题</button></div>';
  }
  return `<strong>回答错误 · 正确答案：${escapeHtml(state.current.w)}</strong>${rows.join('')}`
    + '<div class="feedback-actions"><button type="button" id="retryCurrent">立即再试一次</button>'
    + '<button type="button" id="laterReview">稍后复习</button>'
    + '<button type="button" id="nextFromFeedback">下一题</button></div>';
}

// 精讲卡：精讲词无论答对答错都展开完整词条（词性/音标、释义、搭配、例句+译文、近义/易混、三句对话、吐槽）
function buildRichCard(q) {
  const meta = wordMeta(q);
  const head = [meta.pos, meta.phonetic].filter(Boolean).join(' · ');
  const rows = [];
  rows.push(`<div class="rich-head"><span class="rich-tag">精讲</span><b>${escapeHtml(q.w)}</b>`
    + (head ? `<small>${escapeHtml(head)}</small>` : '') + '</div>');
  if (meta.meaning && meta.meaning !== '暂无释义') rows.push(`<p><em>释义</em>${escapeHtml(meta.meaning)}</p>`);
  if (meta.collocation) rows.push(`<p><em>搭配</em>${escapeHtml(meta.collocation)}</p>`);
  if (meta.sentence) {
    rows.push(`<p><em>例句</em>${escapeHtml(sentenceCase(meta.sentence))}`
      + (meta.sentenceZh ? `<span class="rich-zh">${escapeHtml(meta.sentenceZh)}</span>` : '') + '</p>');
  }
  if (Array.isArray(q.syn) && q.syn.length >= 3) {
    rows.push(`<p><em>近义 / 易混</em>≈ ${escapeHtml(q.syn[0])} · 别和 ${q.syn.slice(1).map(escapeHtml).join(' / ')} 混了</p>`);
  }
  if (meta.confuse) rows.push(`<p class="rich-confuse"><em>易混提示</em>${escapeHtml(meta.confuse)}</p>`);
  if (Array.isArray(q.dialog) && q.dialog.length >= 3) {
    rows.push('<div class="rich-dialog"><em>m-0chi 的三句话</em>'
      + `<span class="ok">✓ ${escapeHtml(q.dialog[0])}</span>`
      + `<span class="no">✗ ${escapeHtml(q.dialog[1])}</span>`
      + `<span class="no">✗ ${escapeHtml(q.dialog[2])}</span></div>`);
  }
  if (q.roast) rows.push(`<p class="rich-roast">m-0chi：${escapeHtml(q.roast)}</p>`);
  rows.push('<button type="button" class="rich-speak" aria-label="播放发音">🔊 发音</button>');
  return `<section class="rich-card" aria-label="${escapeHtml(q.w)} 精讲卡">${rows.join('')}</section>`;
}

function updateProgress() {
  const label = progressLabel();
  const live = $('#chapterProgressText');
  if (live) live.textContent = label;
  const bar = $('#chapterProgressBar');
  const session = state.reviewSession;
  if (bar) {
    const ratio = session && session.words?.length ? session.index / session.words.length : state.correct / TOTAL;
    bar.style.width = `${Math.min(100, ratio * 100)}%`;
  }
  const footer = $('#rpgProgress');
  if (footer) footer.textContent = label;
  const header = $('#chapterProgress');
  if (header && typeof header.querySelector === 'function') {
    const span = header.querySelector('span');
    if (span) span.textContent = label;
    header.setAttribute('aria-label', label);
  }
  const current = $('#rpgChapter');
  if (current) current.textContent = label;
  updateWrongLauncher();
}

function updateWrongLauncher() {
  const text = `记忆裂缝${state.wrongWords.length ? ` · ${state.wrongWords.length}` : ''}`;
  const button = $('#free');
  if (button) button.textContent = text;
  const launcher = $('#wrongBookLauncher');
  if (launcher) launcher.textContent = text;
}

function updateChapterHud() {
  const set = (selector, value) => {
    const el = $(selector);
    if (el) el.textContent = value;
    return el;
  };
  const inReview = Boolean(state.reviewSession) || Boolean(state.reviewOnly);
  set('#rpgLevel', inReview ? '—' : state.level);
  set('#rpgXp', inReview ? '记忆裂缝' : `第 ${chapterOf(state.level)} 章 · 第 ${gateOf(state.level)} 关`);
  set('#levelLabel', state.role);
  const currentForm = Math.min(8, Math.max(1, Math.ceil(state.unlocked / 4)));
  const nextUnlock = currentForm < 8 ? currentForm * 4 + 1 : LEVELS + 1;
  const remaining = currentForm < 8 ? Math.max(0, nextUnlock - state.unlocked) : 0;
  set('#levelNeed', remaining);
  const formStart = currentForm === 8 ? 25 : (currentForm - 1) * 4 + 1;
  const formSpan = currentForm === 8 ? 5 : 4;
  const bar = Math.min(100, Math.max(0, ((state.unlocked - formStart) / formSpan) * 100));
  const track = $('#levelBar');
  if (track) track.style.width = `${bar}%`;
  set('#displayLevel', state.role);
  set('#rpgCombo', state.combo);
  set('#rpgMultiplier', `×${Math.max(1, Math.min(4, 1 + Math.floor(state.combo / 3)))}`);
  const role = Math.min(8, Math.max(1, state.role));
  const avatar = $('#displayAvatar');
  if (avatar) avatar.src = assetUrl(`avatars/level-${role}-transparent.webp`);
  const stage = $('#displayStage');
  if (stage) stage.className = `avatar-stage lv-${role}`;
  save();
}

export function ensureUI() {
  const card = $('#rpgModal .word-card');
  const feedback = $('#rpgFeedback');
  if (feedback) {
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'assertive');
    feedback.setAttribute('aria-atomic', 'true');
  }
  if (card && !$('#nextQuestion')) {
    const next = document.createElement('button');
    next.id = 'nextQuestion';
    next.className = 'rpg-btn next-question';
    next.type = 'button';
    next.textContent = '下一题';
    next.style.display = 'none';
    card.appendChild(next);
    next.onclick = nextQuestion;
  }
  ensureWrongBook();
  if (!$('#chapterProgress')) {
    const progress = document.createElement('div');
    progress.id = 'chapterProgress';
    progress.className = 'chapter-progress';
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    progress.innerHTML = '<span id="chapterProgressText">第 1 章 · 第 1 关 · 第 1/10 题 · 正确 0 题</span>'
      + '<i><em id="chapterProgressBar"></em></i>';
    const head = $('.rpg-head');
    if (head) head.appendChild(progress);
  }
}

export function openChapterSelect() {
  ensureUI();
  const climbFrom = pendingClimbFrom;
  const openedChapter = pendingOpenedChapter;
  const starFarmChapter = pendingStarFarm;
  pendingClimbFrom = 0;
  pendingOpenedChapter = 0;
  pendingStarFarm = 0;
  openChapterMap({
    climbFrom,
    openedChapter,
    starFarmChapter,
    handlers: {
      onStart: level => startLevel(level),
      onClose: () => closeChapterSelect(),
      onWrongBook: () => wrongBook(),
      onCharacter: () => openCharacterDrawer()
    }
  });
}

export function closeChapterSelect() {
  closeChapterMap();
  const play = $('#play');
  if (play && typeof play.focus === 'function' && !$('#rpgModal')?.classList.contains('show')) play.focus();
}

export function startLevel(level) {
  closeChapterMap();
  state.level = level;
  state.question = 0;
  state.startedAt = Date.now();
  state.levelWrongStart = [];
  state.levelWrongCount = 0;
  state.levelMastered = [];
  state.reviewOnly = false;
  state.reviewSession = null;
  state.levelReviewCount = 0;
  setRpgTitle(`词汇失控 · 第 ${chapterOf(level)} 章 · 第 ${gateOf(level)} 关`);
  playMusic();
  state.correct = 0;
  state.combo = 0;
  state.maxCombo = 0;
  state.correctStreak = 0;
  state.answered = false;
  state.used = new Set();
  // 每局重新生成题位计划：拼写题数由章节配额固定，题位顺序每局洗牌
  state.modePlan = buildModePlan(level);
  pickQuestion();
  const modal = $('#rpgModal');
  if (modal) modal.classList.add('show');
  updateChapterHud();
  renderQuestion();
}

// 按题位计划抽当前题的词与题型；题位耗尽或缺失时退回旧的随机题型（兼容错词本等场景）
function pickQuestion(rand = Math.random) {
  const plan = Array.isArray(state.modePlan) && state.modePlan.length === TOTAL ? state.modePlan : null;
  const slot = plan ? plan[Math.min(TOTAL - 1, Math.max(0, state.question))] : null;
  if (slot) {
    state.current = slot.source === 'rich' ? nextRichWord(rand) : nextWord();
    state.mode = slot.mode;
  } else {
    state.current = nextWord();
    state.mode = modeFor(state.current);
  }
}

function renderQuestion() {
  const q = state.current;
  const meta = wordMeta(q);
  state.answered = false;
  const nextQuestionButton = $('#nextQuestion');
  if (nextQuestionButton) nextQuestionButton.style.display = 'none';
  const feedback = $('#rpgFeedback');
  feedback.innerHTML = '';
  feedback.style.color = '';
  const answersEl = $('#rpgAnswers');
  answersEl.innerHTML = '';
  answersEl.setAttribute('role', 'radiogroup');
  answersEl.setAttribute('aria-label', '答案选项，只能选择一个');
  answersEl.onkeydown = event => {
    const buttons = [...answersEl.querySelectorAll('.rpg-answer')];
    const current = buttons.indexOf(document.activeElement);
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      buttons[(current + delta + buttons.length) % buttons.length]?.focus();
    } else if ((event.key === 'Enter' || event.key === ' ') && document.activeElement?.classList.contains('rpg-answer')) {
      event.preventDefault();
      document.activeElement.click();
    }
  };
  $('#rpgSpell').style.display = 'none';
  const spellInput = $('#spellInput');
  spellInput.value = '';
  spellInput.disabled = false;
  const wordEl = $('#rpgWord');
  wordEl.style.cssText = '';
  const inReview = Boolean(state.reviewSession) || Boolean(state.reviewOnly);
  const richQuestion = Boolean(q.rich);
  $('#rpgMode').textContent = `${richQuestion ? '精讲 · ' : ''}${MODE_LABELS[state.mode] || '词汇挑战'}`;
  const wordCard = $('#rpgModal .word-card');
  if (wordCard) wordCard.classList.toggle('rich-active', richQuestion);
  wordEl.textContent = q.w;
  wordEl.setAttribute('aria-live', 'polite');
  const chapterEl = $('#rpgChapter');
  chapterEl.textContent = progressLabel();
  chapterEl.setAttribute('aria-live', 'polite');
  $('#rpgStory').textContent = inReview
    ? '记忆裂缝 · 这里只考你答错过的词：答对会延长下次复习间隔，答错会留在错词本。'
    : `第 ${state.level} 关。击败 ${bossNames[Math.floor((state.level - 1) / 4) % bossNames.length]}，把词汇带回城市。`;
  $('#npcText').innerHTML = `<b>m-0chi：</b>${escapeHtml(q.roast)}`;
  updateProgress();

  if (state.mode === 'spell') {
    let prompt;
    let hint;
    if (meta.hasRealSentence) {
      prompt = sentenceCase(meta.sentence).replace(new RegExp(escapeRegExp(q.w), 'ig'), '________');
      hint = `中文翻译：${meta.meaning}。根据句子输入英文拼写。`;
    } else {
      // 无真实例句的词不出“挖空例句”，改为释义拼写题，并给首字母与词长线索
      prompt = meta.meaning;
      hint = `根据中文释义拼写英文单词 · 首字母 ${String(q.w[0] || '').toUpperCase()}，共 ${q.w.length} 个字母。`;
    }
    wordEl.textContent = prompt;
    wordEl.style.cssText = 'font-size:18px;letter-spacing:0;text-transform:none;line-height:1.5';
    $('#rpgHint').textContent = hint;
    $('#rpgSpell').style.display = 'flex';
    setTimeout(() => spellInput.focus(), 30);
    return;
  }

  // 关卡内的选项按所在章目标档取干扰项；错词本复习按词本身档位
  const targetLevel = inReview ? (Number(q.level) || targetForLevel(state.level)) : targetForLevel(state.level);
  const options = buildOptions(q, state.mode, meta, { targetLevel });
  if (state.mode === 'translate') wordEl.textContent = meta.meaning;
  if (state.mode === 'scene') {
    // 场景题改为「英文原句 → 三句译文选一」，用上精讲词内置的三句对话（无对话数据时回退选释义）
    if (meta.sentence) {
      wordEl.textContent = meta.sentence;
      wordEl.style.cssText = 'font-size:20px;letter-spacing:0;text-transform:none;line-height:1.5';
      $('#rpgHint').textContent = `场景线索：${q.w} 出现在这句话里 · 选择最贴切的中文译文。`;
    } else {
      wordEl.textContent = q.w;
      $('#rpgHint').textContent = '选择最准确的中文释义。';
    }
  } else if (state.mode === 'meaning') {
    const facts = metaFacts(meta);
    $('#rpgHint').textContent = `${facts ? `${facts} · ` : ''}选择最准确的中文释义。`;
  } else if (state.mode === 'synonym') {
    $('#rpgHint').textContent = `选择与 ${q.w} 意思最接近的英文词。`;
  } else if (state.mode === 'translate') {
    $('#rpgHint').textContent = `中文提示：${meta.meaning} · 选择对应英文单词。`;
  }
  options.forEach(option => {
    const button = document.createElement('button');
    button.className = 'rpg-answer';
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');
    button.textContent = String(option).toLowerCase();
    button.onclick = () => answer(option, button);
    answersEl.appendChild(button);
  });
  const firstAnswer = answersEl.querySelector('.rpg-answer');
  if (firstAnswer && typeof firstAnswer.focus === 'function') firstAnswer.focus();
}

function answer(value, button) {
  if (state.answered) return;
  const q = state.current;
  const ok = isCorrectAnswer(q, state.mode, value);
  resolve(ok, button);
}

export function submitSpell() {
  const value = $('#spellInput').value;
  if (!String(value || '').trim()) return;
  answer(value, null);
}

function resolve(ok, button) {
  if (state.answered) return;
  state.answered = true;
  const session = state.reviewSession;
  if (!session) state.question++;
  playTone(ok);
  updateMastery(state.current.w, ok);
  if (button) {
    button.classList.add(ok ? 'ok' : 'no');
    button.setAttribute('aria-checked', ok ? 'true' : 'false');
    button.setAttribute('aria-label', `${button.textContent}，${ok ? '正确' : '错误'}`);
  }
  const answerButtons = [...document.querySelectorAll('.rpg-answer')];
  if (!ok && state.mode !== 'spell') {
    answerButtons.forEach(item => {
      if (isCorrectAnswer(state.current, state.mode, item.textContent)) {
        item.classList.add('ok');
        item.setAttribute('aria-checked', 'true');
        item.setAttribute('aria-label', `${item.textContent}，正确答案`);
      }
    });
  }
  answerButtons.forEach(item => {
    item.disabled = true;
    item.setAttribute('aria-disabled', 'true');
  });
  if (state.mode === 'spell') $('#spellInput').disabled = true;

  const meta = wordMeta(state.current);
  const feedback = $('#rpgFeedback');
  const richCard = state.current.rich ? buildRichCard(state.current) : '';
  if (ok) {
    if (session) session.correct++;
    else state.correct++;
    state.combo++;
    state.correctStreak++;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    feedback.innerHTML = buildFeedbackHtml(true, meta) + richCard;
    feedback.style.color = '#a7f4dc';
    showBurst('correct');
  } else {
    state.combo = 0;
    state.correctStreak = 0;
    state.levelWrongCount++;
    const bad = state.current.w;
    if (!state.wrongWords.includes(bad)) state.wrongWords.unshift(bad);
    state.wrongWords = state.wrongWords.slice(0, 200);
    save();
    feedback.innerHTML = buildFeedbackHtml(false, meta) + richCard;
    feedback.style.color = '#ffabc5';
    showBurst('wrong');
  }
  $('#reviewCurrent')?.addEventListener('click', () => showWord(state.current.w));
  $('#speakCurrent')?.addEventListener('click', () => speakWord(state.current.w));
  $('.rich-speak')?.addEventListener('click', () => speakWord(state.current.w));
  // 精讲卡较长（窄屏/小窗口需滚动），答完自动把卡片滚进视野顶部
  const richEl = feedback.querySelector('.rich-card');
  if (richEl && typeof richEl.scrollIntoView === 'function') richEl.scrollIntoView({ block: 'nearest' });
  $('#retryCurrent')?.addEventListener('click', () => {
    state.answered = false;
    state.question = Math.max(0, state.question - 1);
    renderQuestion();
  });
  $('#laterReview')?.addEventListener('click', wrongBook);
  $('#nextFromFeedback')?.addEventListener('click', nextQuestion);
  updateChapterHud();
  updateProgress();
  const nextButton = $('#nextQuestion');
  if (nextButton) nextButton.style.display = 'inline-flex';
  const announcement = $('#wrongBookStatus');
  if (!ok && announcement) {
    announcement.textContent = `${state.current.w} 已加入记忆裂缝，${formatReviewTime(recordFor(state.current.w).nextReviewAt)}可复习。`;
  }
  const focusTarget = $('#nextFromFeedback') || $('#nextQuestion');
  if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
}

function nextQuestion() {
  if (!state.answered) return;
  const session = state.reviewSession;
  if (session) {
    if (session.index + 1 < session.words.length) {
      session.index++;
      loadReviewQuestion(session.words[session.index]);
      renderQuestion();
      return;
    }
    const total = session.words.length;
    const correct = Number(session.correct) || 0;
    state.reviewSession = null;
    $('#rpgModal').classList.remove('show');
    wrongBook();
    const status = $('#wrongBookStatus');
    if (status) status.textContent = `专项复习完成：答对 ${correct}/${total} 题，已按结果更新熟练度。`;
    return;
  }
  if (state.reviewOnly) {
    state.reviewOnly = false;
    $('#rpgModal').classList.remove('show');
    wrongBook();
    return;
  }
  if (state.question >= TOTAL) {
    finishLevel();
    return;
  }
  pickQuestion();
  renderQuestion();
}

function showBurst(kind) {
  const burst = $('#feedbackBurst');
  const core = $('#burstCore');
  if (!burst || !core) return;
  const wrong = kind === 'wrong';
  // 主符号与下方文案都由对错决定：答对才是「PERFECT」，答错是红色 × 与「MISS · 再接再厉」
  core.textContent = wrong ? '×' : '✦';
  burst.classList.remove('show', 'wrong-burst', 'correct-burst');
  burst.classList.add(wrong ? 'wrong-burst' : 'correct-burst');
  void burst.offsetWidth;
  burst.classList.add('show');
  clearTimeout(burstTimer);
  // 淡出动画 burstFade 长 1.15s，等它播完再摘掉 show，避免特效被提前截断
  burstTimer = setTimeout(() => burst.classList.remove('show', 'wrong-burst', 'correct-burst'), 1150);
}

// 星级评价：0 题不通过；1–5 题 1★；6–8 题 2★；9–10 题 3★ 满星
function finishLevel() {
  const playedLevel = state.level;
  const beforeCurrentLevel = state.currentLevel;
  const beforeUnlocked = state.unlocked;
  const outcome = recordLevelResult(playedLevel, state.correct);
  const passed = outcome.passed;
  const stars = outcome.stars;
  const clear = resolveClear({
    playedLevel,
    currentLevel: beforeCurrentLevel,
    unlocked: beforeUnlocked,
    correct: state.correct,
    starsAfter: totalStars(),
    clearedThrough: clearedRun()
  });
  state.unlocked = clear.nextUnlocked;
  state.currentLevel = clear.nextCurrentLevel;
  // 只有进度指针真正前进时才触发爬升动画与开章动画；重玩旧关只更新星数
  if (clear.advanced) {
    pendingClimbFrom = beforeCurrentLevel;
    if (clear.openedChapter) pendingOpenedChapter = clear.openedChapter;
  }
  // 通关章末关但累计星光不足：云层未散，进度停在章末，结算页引导回旧关补星
  const starBlocked = passed && clear.starBlocked && playedLevel + 1 > state.unlocked ? clear.starBlocked : null;
  const tier = state.role <= 3 ? 0 : state.role <= 6 ? 1 : 2;
  save();
  playMusic('boss');
  playBossSfx(tier);
  $('#rpgModal').classList.remove('show');
  const rank = Math.min(8, Math.ceil(playedLevel / 4));
  const bossCine = $('#bossCine');
  const bossHero = $('#bossHero');
  if (bossHero) bossHero.src = assetUrl(`avatars/level-${Math.min(8, Math.max(1, state.role))}-transparent.webp`);
  const bossImage = $('#bossImage');
  if (bossImage) bossImage.src = assetUrl(bossAssets[tier]);
  const bossMethod = $('#bossMethod');
  if (bossMethod) bossMethod.textContent = bossMethods[tier];
  const weapon = $('#heroWeapon');
  if (weapon) weapon.textContent = '';
  const vfx = $('#combatVfx');
  if (vfx) {
    vfx.className = `combat-vfx tier-${tier}`;
    vfx.textContent = '';
  }
  if (bossCine) {
    bossCine.dataset.tier = String(tier);
    bossCine.className = `boss-cine rank-${rank} tier-${tier} show`;
  }
  const cineTitle = $('#cineTitle');
  const cineSub = $('#cineSub');
  if (cineTitle) cineTitle.textContent = '';
  if (cineSub) cineSub.textContent = '';
  setTimeout(() => {
    const cine = $('#bossCine');
    if (cine) cine.classList.remove('show');
    stopMusic();
    showLevelResult(passed, stars, playedLevel, { starBlocked });
  }, 5600);
}

function resultStarsHtml(stars) {
  return `<div class="result-stars" role="img" aria-label="${stars} 星评价">`
    + [1, 2, 3].map(index => `<i class="${index <= stars ? 'on' : ''}">★</i>`).join('')
    + '</div>';
}

function showLevelResult(passed, stars = 0, level = state.level, { starBlocked = null } = {}) {
  ensureUI();
  let result = $('#levelResult');
  if (!result) {
    result = document.createElement('div');
    result.id = 'levelResult';
    result.className = 'level-result';
    document.body.appendChild(result);
  }
  const elapsed = state.startedAt ? Math.max(1, Math.round((Date.now() - state.startedAt) / 1000)) : 0;
  const accuracy = Math.round((state.correct / TOTAL) * 100);
  const missed = state.levelWrongStart.slice(0, 12).map(escapeHtml).join(' · ') || '无';
  const mastered = [...new Set(state.levelMastered)].slice(0, 12).map(escapeHtml).join(' · ') || '暂无';
  const needsReview = [...new Set(state.levelWrongStart.filter(word => !recordFor(word)?.mastered))].slice(0, 12).map(escapeHtml).join(' · ') || '无';
  const summary = progressLabel(level, TOTAL, state.correct, true);
  const verdict = passed
    ? `答对 ${state.correct}/${TOTAL} 题 · 获得 ${stars} 星${stars === 3 ? '（满星）' : ''}`
    : `答对 ${state.correct}/${TOTAL} 题 · 至少答对 1 题即可通过`;
  // 云层星光门槛：章末关已通关但累计星不足时，不放出「进入下一关」，改为说明缺口并引导补星
  const gateNote = starBlocked
    ? `云层未散 · 还差 ${starBlocked.missing}★ 星光（第 ${starBlocked.chapter} 章需累计 ${starBlocked.need}★，当前 ${starBlocked.have}★）· 重玩本章旧关可补星`
    : '';
  // 演示版：通关最后一关（第 10 关）且未被云层拦住时，明确告知体验到此为止
  const demoEnd = IS_DEMO_BUILD && passed && !starBlocked && level >= LEVELS;
  const demoNote = demoEnd
    ? `演示版体验结束 · 已开放前 ${CHAPTERS.length} 章 ${LEVELS} 关；完整版共 ${ALL_CHAPTERS.length} 章 ${FULL_LEVELS} 关与 6006 个词，可继续向上攀登天穹裂隙。`
    : '';
  const resultTitle = passed ? (starBlocked ? '关卡完成 · 云层未散' : demoEnd ? '演示版通关' : '关卡完成') : '继续训练';
  const canNext = passed && !starBlocked && level < LEVELS && level + 1 <= state.unlocked;
  const retryClass = starBlocked ? 'rpg-btn alt' : 'rpg-btn';
  const actions = starBlocked
    ? '<button class="rpg-btn" id="resultFarm" type="button">返回攀登图补星</button>'
      + `<button class="${retryClass}" id="resultRetry" type="button">重新挑战</button>`
      + '<button class="rpg-btn alt" id="resultReview" type="button">进入记忆裂缝复习</button>'
    : '<button class="rpg-btn" id="resultRetry" type="button">重新挑战</button>'
      + '<button class="rpg-btn alt" id="resultReview" type="button">进入记忆裂缝复习</button>'
      + '<button class="rpg-btn alt" id="resultMap" type="button">返回攀登图</button>'
      + (canNext ? '<button class="rpg-btn alt" id="resultNext" type="button">进入下一关</button>' : '');
  result.innerHTML = `<div class="level-result-card" role="dialog" aria-modal="true" aria-live="assertive" aria-label="关卡结算">`
    + `<p class="result-progress">${escapeHtml(summary)}</p>`
    + `<div class="result-icon">${passed ? bossIcons[(level - 1) % bossIcons.length] : '💥'}</div>`
    + `<h2>${resultTitle}</h2>`
    + resultStarsHtml(stars)
    + `<p class="result-verdict">${escapeHtml(verdict)}</p>`
    + (gateNote ? `<p class="result-gate">${escapeHtml(gateNote)}</p>` : '')
    + (demoNote ? `<p class="result-gate result-demo">${escapeHtml(demoNote)}</p>` : '')
    + `<div class="result-stats"><span><b>${TOTAL}</b>总题数</span><span><b>${state.correct}</b>答对数量</span>`
    + `<span><b>${state.levelWrongCount}</b>答错数量</span><span><b>${accuracy}%</b>答对率</span>`
    + `<span><b>${elapsed}s</b>用时</span><span><b>${state.maxCombo}</b>最高连击</span></div>`
    + `<p class="result-missed">本关新增错词：${missed}<br>本关掌握的单词：${mastered}<br>需要复习的单词：${needsReview}</p>`
    + `<div class="result-actions">${actions}</div></div>`;
  result.classList.add('show');
  $('#resultRetry').onclick = () => {
    result.classList.remove('show');
    startLevel(level);
  };
  $('#resultReview').onclick = () => {
    result.classList.remove('show');
    wrongBook();
  };
  const mapButton = $('#resultMap');
  if (mapButton) {
    mapButton.onclick = () => {
      result.classList.remove('show');
      openChapterSelect();
    };
  }
  const farmButton = $('#resultFarm');
  if (farmButton) {
    farmButton.onclick = () => {
      result.classList.remove('show');
      pendingStarFarm = starBlocked.chapter;
      openChapterSelect();
    };
  }
  const nextButton = $('#resultNext');
  if (nextButton) {
    nextButton.onclick = () => {
      result.classList.remove('show');
      startLevel(level + 1);
    };
  }
  (farmButton || $('#resultRetry'))?.focus?.();
}

export function closeDungeon() {
  $('#rpgModal').classList.remove('show');
  stopMusic();
  // 中途关闭复习（单题或专项）时清掉会话，避免下次进入残留
  state.reviewOnly = false;
  state.reviewSession = null;
  save();
  $('#play')?.focus?.();
}

function renderWrongBook() {
  const list = $('#wrongBookList');
  if (!list) return;
  list.innerHTML = '';
  const filter = normalizeWord($('#wrongFilter')?.value || '');
  const filterLevel = $('#wrongMasteryFilter')?.value || 'all';
  const sort = $('#wrongSort')?.value || 'recent';
  let visibleWords = state.wrongWords.filter(word => word.includes(filter));
  visibleWords = visibleWords.filter(word => {
    const record = recordFor(word);
    return filterLevel === 'all'
      || (filterLevel === 'mastered' && record.mastered)
      || (filterLevel === 'learning' && !record.mastered && record.level <= 2)
      || (filterLevel === 'growing' && !record.mastered && record.level > 2);
  });
  visibleWords.sort((a, b) => {
    const ra = recordFor(a);
    const rb = recordFor(b);
    if (sort === 'review') return (ra.nextReviewAt || 0) - (rb.nextReviewAt || 0);
    if (sort === 'mastery') return (rb.level || 0) - (ra.level || 0);
    return (rb.lastAnsweredAt || 0) - (ra.lastAnsweredAt || 0);
  });
  const status = $('#wrongBookStatus');
  if (status) status.textContent = `记忆裂缝：${visibleWords.length} 个词，筛选后显示`;
  lastVisibleWrong = visibleWords.slice();
  if (!visibleWords.length) {
    list.innerHTML = '<div class="wrong-empty"><strong>记忆裂缝暂时安静</strong><span>答错的词会自动留在这里。</span></div>';
    return;
  }
  visibleWords.forEach(word => {
    const record = recordFor(word);
    const row = document.createElement('article');
    row.className = 'wrong-word-row';
    row.setAttribute('data-word', word);
    row.setAttribute('aria-label', `${word}，${masteryStatus(record)}，答错 ${record.wrongCount} 次，连续答对 ${record.correctStreak} 次`);
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'wrong-select';
    check.value = word;
    check.setAttribute('aria-label', `选择 ${word}`);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'wrong-word';
    button.textContent = word;
    button.onclick = () => showWord(word);
    const info = document.createElement('div');
    info.className = 'wrong-word-meta';
    info.innerHTML = `<span class="wrong-tag status">${escapeHtml(masteryStatus(record))}</span>`
      + `<span class="wrong-tag">熟练度 ${record.level}/6</span>`
      + `<span class="wrong-tag">答错 ${record.wrongCount} 次</span>`
      + `<span class="wrong-tag">连续答对 ${record.correctStreak} 次</span>`
      + `<span class="wrong-tag">最近：${escapeHtml(formatAnsweredTime(record.lastAnsweredAt))}</span>`
      + `<span class="wrong-tag">下次：${escapeHtml(formatReviewTime(record.nextReviewAt))}</span>`;
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'wrong-action';
    review.textContent = '立即复习';
    review.onclick = () => reviewWord(word);
    const mastered = document.createElement('button');
    mastered.type = 'button';
    mastered.className = 'wrong-action';
    mastered.textContent = record.mastered ? '已掌握' : '标记为已掌握';
    mastered.disabled = record.mastered;
    mastered.onclick = () => {
      record.mastered = true;
      record.level = 6;
      record.nextReviewAt = Date.now() + 604800000;
      save();
      renderWrongBook();
    };
    row.append(check, button, info, review, mastered);
    list.appendChild(row);
  });
}

export function wrongBook() {
  ensureUI();
  renderWrongBook();
  const modal = $('#wrongBook');
  if (modal) modal.classList.add('show');
  updateWrongLauncher();
  refreshChapterMapHud();
}

// 单题复习或专项复习：把当前词放入答题区，题型走 modeFor，熟练度照常更新
function loadReviewQuestion(word) {
  const base = makeWord(normalizeWord(word));
  state.current = base;
  state.mode = modeFor(base);
  state.answered = false;
}

function openReviewModal(title) {
  closeChapterMap();
  $('#wrongBook')?.classList.remove('show');
  setRpgTitle(title);
  $('#rpgModal')?.classList.add('show');
  updateChapterHud();
}

function reviewWord(word) {
  state.reviewSession = null;
  state.reviewOnly = true;
  loadReviewQuestion(word);
  openReviewModal('记忆裂缝 · 单题复习');
  renderQuestion();
}

// 专项复习：用勾选的错词（未勾选则当前筛选结果）最多 10 个组一局；
// 不计星、不写 levels、不推进解锁与进度，答完回记忆裂缝
function startReviewSession(words) {
  const list = [...new Set((Array.isArray(words) ? words : []).map(normalizeWord).filter(Boolean))].slice(0, 10);
  if (!list.length) {
    const status = $('#wrongBookStatus');
    if (status) status.textContent = '没有可复习的错词。先选几个词，或在关卡里答错几道题。';
    return;
  }
  state.reviewOnly = false;
  state.reviewSession = { words: list, index: 0, correct: 0 };
  loadReviewQuestion(list[0]);
  openReviewModal('记忆裂缝 · 专项复习');
  renderQuestion();
}

export function showWord(word) {
  const key = normalizeWord(word);
  if (!key) return;
  const base = makeWord(key);
  const known = allWords.includes(key) || Object.prototype.hasOwnProperty.call(richMap, key);
  const meta = wordMeta(base);
  const title = $('#wordDetailWord');
  const meaning = $('#wordDetailMeaning');
  const sentence = $('#wordDetailSentence');
  const detail = $('#wordDetail');
  if (title) title.textContent = base.w;
  if (meaning) {
    const head = [meta.pos, meta.phonetic].filter(Boolean);
    const lines = [];
    if (head.length) lines.push(`<b>${escapeHtml(head.join(' · '))}</b>`);
    lines.push(escapeHtml(known ? meta.meaning : '未找到该词'));
    meaning.innerHTML = lines.join('<br>');
  }
  if (sentence) {
    const rows = [];
    if (known) {
      if (meta.sentence) {
        rows.push(`<p>例句：${escapeHtml(sentenceCase(meta.sentence))}</p>`);
        if (meta.sentenceZh) rows.push(`<p>译文：${escapeHtml(meta.sentenceZh)}</p>`);
      }
      if (meta.collocation) rows.push(`<p>常见搭配：${escapeHtml(meta.collocation)}</p>`);
      if (meta.confuse) rows.push(`<p class="confuse-note">易混淆提示：${escapeHtml(meta.confuse)}</p>`);
      if (base.rich && Array.isArray(base.syn) && base.syn.length >= 3) {
        rows.push(`<p>近义 / 易混：≈ ${escapeHtml(base.syn[0])} · ${escapeHtml(base.syn.slice(1).join(' / '))}</p>`);
      }
      if (base.rich && Array.isArray(base.dialog) && base.dialog.length >= 3) {
        rows.push(`<p>m-0chi 的三句话：${base.dialog.map(escapeHtml).join(' / ')}</p>`);
      }
      if (!meta.hasRealSentence) rows.push('<p class="confuse-note">该词暂无例句译文数据，先记住释义与发音。</p>');
    }
    rows.push(`<button type="button" class="speak-word" aria-label="播放 ${escapeHtml(base.w)} 的发音">🔊 发音</button>`);
    sentence.innerHTML = rows.join('');
  }
  if (detail) {
    detail.classList.add('show');
    detail.setAttribute('aria-hidden', 'false');
    detail.querySelector('.speak-word')?.addEventListener('click', event => {
      event.stopPropagation();
      speakWord(base.w);
    });
  }
}

function deleteSelectedWrong() {
  const selected = [...document.querySelectorAll('.wrong-select')].filter(el => el.checked).map(el => el.value);
  if (!selected.length) return;
  state.wrongWords = state.wrongWords.filter(word => !selected.includes(word));
  save();
  renderWrongBook();
}

function ensureWrongBook() {
  if ($('#wrongBook')) return;
  const box = document.createElement('div');
  box.id = 'wrongBook';
  box.className = 'wrong-book';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '记忆裂缝');
  box.innerHTML = '<div class="wrong-book-card"><button id="wrongBookClose" class="wrong-book-close" type="button" aria-label="关闭记忆裂缝">×</button>'
    + '<h2>记忆裂缝</h2><p>错答过的词会自动收集到这里，点击单词可查看详情。勾选后点「专项复习」组一局（未勾选则用当前筛选结果，最多 10 个），不计星、不推进关卡。</p>'
    + '<div class="wrong-book-tools"><button id="wrongBookBack" type="button">返回副本</button>'
    + '<label><input id="wrongSelectAll" type="checkbox"> 全选</label>'
    + '<button id="wrongDeleteSelected" type="button">删除选中</button>'
    + '<button id="wrongPractice" type="button">专项复习</button></div>'
    + '<div class="wrong-filters"><input id="wrongFilter" class="wrong-filter" aria-label="搜索记忆裂缝中的错词" placeholder="搜索错词">'
    + '<select id="wrongMasteryFilter" aria-label="按熟练度筛选"><option value="all">全部熟练度</option><option value="learning">初学中</option><option value="growing">熟练提升</option><option value="mastered">已掌握</option></select>'
    + '<select id="wrongSort" aria-label="错词排序"><option value="review">按复习时间</option><option value="recent">按最近答题</option><option value="mastery">按熟练度</option></select></div>'
    + '<p id="wrongBookStatus" class="wrong-book-status" role="status" aria-live="polite"></p><div id="wrongBookList"></div>'
    + '<div class="word-search"><input id="wordSearch" aria-label="搜索完整词库中的单词" placeholder="搜索完整词库中的单词"><button id="wordSearchBtn" type="button">查询</button></div></div></div>';
  document.body.appendChild(box);
  box.addEventListener('click', event => {
    if (event.target === box) box.classList.remove('show');
  });
  const closeWrongBook = () => {
    box.classList.remove('show');
    refreshChapterMapHud();
  };
  $('#wrongBookClose').onclick = closeWrongBook;
  $('#wrongBookBack').onclick = closeWrongBook;
  $('#wrongPractice').onclick = () => {
    const checked = [...document.querySelectorAll('.wrong-select')].filter(el => el.checked).map(el => el.value);
    startReviewSession(checked.length ? checked : lastVisibleWrong);
  };
  $('#wordSearchBtn').onclick = () => showWord(normalizeWord($('#wordSearch').value));
  $('#wordSearch')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      showWord(normalizeWord(event.target.value));
    }
  });
  $('#wrongSelectAll').onclick = event => {
    document.querySelectorAll('.wrong-select').forEach(item => { item.checked = event.target.checked; });
  };
  $('#wrongDeleteSelected').onclick = deleteSelectedWrong;
  $('#wrongFilter')?.addEventListener('input', renderWrongBook);
  $('#wrongMasteryFilter')?.addEventListener('change', renderWrongBook);
  $('#wrongSort')?.addEventListener('change', renderWrongBook);

  const detail = document.createElement('div');
  detail.id = 'wordDetail';
  detail.className = 'word-detail';
  detail.setAttribute('role', 'dialog');
  detail.setAttribute('aria-modal', 'true');
  detail.setAttribute('aria-hidden', 'true');
  detail.innerHTML = '<div class="word-detail-card"><h2 id="wordDetailWord"></h2><div id="wordDetailMeaning"></div>'
    + '<div id="wordDetailSentence"></div><small>点击屏幕任意位置退出</small></div>';
  document.body.appendChild(detail);
  detail.addEventListener('click', () => {
    detail.classList.remove('show');
    detail.setAttribute('aria-hidden', 'true');
  });
}

export function openCharacterDrawer() {
  ensureUI();
  warmAvatars();
  const drawer = $('#levelDrawer');
  if (!drawer) return;
  drawer.innerHTML = '<button class="level-close" id="levelClose" type="button">×</button><h3>角色进化档案</h3>'
    + '<p>点击已解锁角色进行切换。关卡入口在“进入副本”按钮中。</p><div class="level-list" id="characterList"></div>';
  const list = $('#characterList');
  const maxRole = Math.min(8, Math.ceil(state.unlocked / 4));
  for (let role = 1; role <= 8; role++) {
    const unlocked = role <= maxRole;
    const card = document.createElement('button');
    card.type = 'button';
    card.dataset.role = role;
    card.className = `level-item ${unlocked ? 'unlocked' : 'locked'}${role === state.role ? ' current' : ''}`;
    card.disabled = false;
    card.setAttribute('aria-disabled', 'false');
    card.setAttribute('aria-label', unlocked ? `角色形态 ${role}` : `预览锁定角色形态 ${role}`);
    card.innerHTML = `<span class="avatar-stage lv-${role}"><img src="${assetUrl(`avatars/level-${role}-thumb.webp`)}" alt="${ROLE_NAMES[role - 1]}，第 ${role} 阶角色立绘" loading="eager" fetchpriority="low" decoding="async" width="112" height="118"><i class="stage-aura"></i><i class="stage-sparks"></i><i class="stage-particles"></i></span>`
      + `<span><b>FORM ${role}</b><small>${ROLE_NAMES[role - 1]} · ${unlocked ? '已解锁' : `第 ${(role - 1) * 4 + 1} 关解锁`}</small></span>`;
    card.onclick = () => {
      if (unlocked) {
        state.role = role;
        updateChapterHud();
        refreshChapterMapHud();
        openCharacterDrawer();
      }
      showCharacterPreview(role);
    };
    list.appendChild(card);
  }
  drawer.classList.add('show');
  $('#levelClose').onclick = () => {
    drawer.classList.remove('show');
    refreshChapterMapHud();
  };
}

export function showCharacterPreview(level) {
  const form = Math.min(8, Math.max(1, Number(level) || state.role));
  const maxRole = Math.min(8, Math.ceil(state.unlocked / 4));
  $('#previewStage').className = `preview-art avatar-stage lv-${form}`;
  const previewAvatar = $('#previewAvatar');
  previewAvatar.src = assetUrl(`avatars/level-${form}-transparent.webp`);
  previewAvatar.loading = 'lazy';
  previewAvatar.decoding = 'async';
  $('#previewTitle').textContent = `LV.${form} · ${ROLE_NAMES[form - 1]}`;
  $('#previewNeed').textContent = form < 8 ? `距下一形态还差 ${Math.max(0, form * 4 + 1 - state.unlocked)} 关` : '终极形态';
  $('#previewState').textContent = form <= maxRole ? '已解锁形态 · 可装备' : '锁定预览 · 通关后可装备';
  const preview = $('#characterPreview');
  preview.classList.add('show');
  preview.setAttribute('aria-hidden', 'false');
}

export function initUI() {
  ensureUI();
  updateChapterHud();
  ensureWrongBook();
  warmAvatars();
}

