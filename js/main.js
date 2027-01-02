// main.js — 事件绑定、启动与全局快捷键
import { state } from './store.js';
import {
  initUI, openChapterSelect, closeChapterSelect, closeDungeon, wrongBook,
  openCharacterDrawer, showCharacterPreview, submitSpell
} from './ui.js';
import { isChapterMapOpen, refreshChapterMapMotion } from './map.js';
import { IS_DEMO_BUILD, DEMO_UNLOCK_ALL, CHAPTERS, LEVELS, LEVELS_PER_CHAPTER, ALL_CHAPTERS, FULL_LEVELS } from './config.js';
import { pool } from './data.js';

const $ = selector => document.querySelector(selector);
let heroPortraitReady = false;

const STORAGE_MESSAGES = {
  corrupt: '检测到存档数据损坏，已重置为初始进度，并备份了原始数据。',
  unavailable: '浏览器本地存储不可用，本次进度可能无法保存。',
  'quota-seen-words': '本地存储空间不足，已精简进度数据（未保存已见词记录）。',
  'quota-minimal': '本地存储空间严重不足，仅保留了关卡与角色进度。',
  failed: '本地存储写入失败，本次进度可能无法保存。'
};

function showStorageNotice(message) {
  let notice = $('#storageNotice');
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'storageNotice';
    notice.className = 'storage-notice';
    notice.setAttribute('role', 'status');
    notice.setAttribute('aria-live', 'polite');
    document.body.appendChild(notice);
  }
  notice.innerHTML = `<span>${message}</span><button type="button" aria-label="关闭提示">×</button>`;
  notice.querySelector('button').onclick = () => notice.classList.remove('show');
  notice.classList.add('show');
}

function syncAmbientMotion() {
  const video = $('.wallpaper-video');
  if (!video) return;
  if (!heroPortraitReady || document.hidden || document.body.classList.contains('reduce-motion') || isChapterMapOpen()) {
    video.pause();
    return;
  }
  if (video.paused) video.play().catch(() => {});
}

function startAmbientAfterPortrait() {
  const avatar = $('#displayAvatar');
  if (!avatar) {
    heroPortraitReady = true;
    syncAmbientMotion();
    return;
  }
  const revealBackground = () => {
    heroPortraitReady = true;
    syncAmbientMotion();
  };
  if (avatar.complete && avatar.naturalWidth > 0) {
    revealBackground();
    return;
  }
  avatar.addEventListener('load', revealBackground, { once: true });
  avatar.addEventListener('error', revealBackground, { once: true });
  if (typeof avatar.decode === 'function') avatar.decode().then(revealBackground, () => {
    if (avatar.complete) revealBackground();
  });
}

function initMotionToggle() {
  const motionKey = 'wordfall-reduce-motion';
  const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let storedMotion = null;
  try {
    storedMotion = localStorage.getItem(motionKey);
  } catch { /* 存储不可用时按系统偏好处理 */ }
  let hasUserPreference = storedMotion !== null;
  const applyPreference = reduced => {
    const changed = document.body.classList.contains('reduce-motion') !== reduced;
    document.body.classList.toggle('reduce-motion', reduced);
    if (changed) refreshChapterMapMotion();
    syncAmbientMotion();
  };
  applyPreference(storedMotion === '1' || (storedMotion === null && Boolean(motionPreference?.matches)));
  motionPreference?.addEventListener?.('change', event => {
    if (!hasUserPreference) applyPreference(event.matches);
  });
  document.addEventListener('visibilitychange', syncAmbientMotion);
  document.addEventListener('wordfall:mapchange', syncAmbientMotion);
  startAmbientAfterPortrait();
  if ($('#motionToggle')) return;
  const motion = document.createElement('button');
  motion.id = 'motionToggle';
  motion.type = 'button';
  motion.className = 'motion-toggle';
  motion.setAttribute('aria-label', '减少动画设置');
  const refreshMotionLabel = () => {
    const reduced = document.body.classList.contains('reduce-motion');
    motion.textContent = reduced ? '减少动画：开' : '减少动画：关';
    motion.setAttribute('aria-pressed', reduced);
  };
  refreshMotionLabel();
  motion.onclick = () => {
    const off = !document.body.classList.contains('reduce-motion');
    hasUserPreference = true;
    try { localStorage.setItem(motionKey, off ? '1' : '0'); } catch { /* 存储不可用时仅本次会话生效 */ }
    applyPreference(off);
    refreshMotionLabel();
  };
  document.body.appendChild(motion);
}

function bindEvents() {
  $('#play').onclick = () => openChapterSelect();
  $('#rpgClose').onclick = closeDungeon;
  $('#rpgExit').onclick = closeDungeon;
  $('#spellSubmit').onclick = submitSpell;
  $('#spellInput')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitSpell();
    }
  });
  const free = $('#free');
  free.textContent = '记忆裂缝';
  free.onclick = wrongBook;
  $('#levelPanel').onclick = openCharacterDrawer;
  $('#characterDisplay').onclick = () => showCharacterPreview(state.role);
  $('#previewClose').onclick = () => {
    $('#characterPreview').classList.remove('show');
    $('#characterPreview').setAttribute('aria-hidden', 'true');
  };
  $('#characterPreview').onclick = event => {
    if (event.target === $('#characterPreview')) $('#previewClose').click();
  };
  $('#characterPreview').addEventListener('keydown', event => {
    if (event.key === 'Escape') $('#previewClose').click();
  });

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if ($('#wordDetail')?.classList.contains('show')) {
        $('#wordDetail').click();
        return;
      }
      if ($('#characterPreview')?.classList.contains('show')) {
        $('#previewClose').click();
        return;
      }
      if ($('#levelDrawer')?.classList.contains('show')) {
        $('#levelDrawer').classList.remove('show');
        return;
      }
      if ($('#wrongBook')?.classList.contains('show')) {
        $('#wrongBookClose').click();
        return;
      }
      if (isChapterMapOpen()) {
        closeChapterSelect();
        return;
      }
      if ($('#rpgModal')?.classList.contains('show')) {
        closeDungeon();
        return;
      }
    }
    if ($('#rpgModal')?.classList.contains('show') && !state.answered && ['1', '2', '3', '4'].includes(event.key)) {
      const buttons = [...document.querySelectorAll('.rpg-answer')];
      const target = buttons[Number(event.key) - 1];
      if (target) {
        event.preventDefault();
        target.click();
      }
    }
  });
}

function reportStorageStatus() {
  if (state.storageWarning === 'corrupt') showStorageNotice(STORAGE_MESSAGES.corrupt);
  else if (state.storageWarning === 'unavailable') showStorageNotice(STORAGE_MESSAGES.unavailable);
  window.addEventListener('wordfall:storage', event => {
    const { status, reason } = event.detail || {};
    if (status === 'ok') return;
    const message = status === 'trimmed'
      ? STORAGE_MESSAGES[reason] || STORAGE_MESSAGES['quota-seen-words']
      : STORAGE_MESSAGES.failed;
    showStorageNotice(message);
  });
}

// 演示版（构建风味 demo）：改标题、在品牌旁加演示版徽标；两份构建都显示真实词库规模
function applyBuildFlavor() {
  const poolCount = $('#poolCount');
  if (poolCount) poolCount.textContent = pool.length.toLocaleString('en-US');
  const current = Math.min(LEVELS, Math.max(1, Number(state.currentLevel) || 1));
  const chapter = Math.floor((current - 1) / LEVELS_PER_CHAPTER);
  const gate = ((current - 1) % LEVELS_PER_CHAPTER) + 1;
  const checkpoint = $('#campaignCheckpoint');
  const unlocks = $('#campaignUnlocks');
  const progress = $('#campaignProgressBar');
  if (checkpoint) checkpoint.textContent = `第 ${chapter + 1} 章 · 第 ${gate} 关`;
  if (unlocks) unlocks.textContent = `开放 ${state.unlocked} / ${LEVELS} 关${DEMO_UNLOCK_ALL ? ' · 全开' : ''}`;
  if (progress) progress.style.width = `${Math.max(3, Math.min(100, (state.unlocked / LEVELS) * 100))}%`;
  if (IS_DEMO_BUILD) document.title = 'Wordfall · 词坠城（演示版）';
  if (!IS_DEMO_BUILD && !DEMO_UNLOCK_ALL) return;
  const brand = document.querySelector('.brand');
  if (brand && !brand.querySelector('.build-badge')) {
    const badge = document.createElement('span');
    badge.className = 'build-badge';
    const label = IS_DEMO_BUILD
      ? `演示版 · 前 ${CHAPTERS.length} 章 ${LEVELS} 关 / 完整版 ${ALL_CHAPTERS.length} 章 ${FULL_LEVELS} 关`
      : `全关演示 · ${LEVELS} 关全开`;
    badge.innerHTML = `<span class="badge-long">${label}</span><span class="badge-short">${IS_DEMO_BUILD ? '演示版' : '全关演示'}</span>`;
    brand.appendChild(badge);
  }
}

function init() {
  applyBuildFlavor();
  initUI();
  initMotionToggle();
  bindEvents();
  reportStorageStatus();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
