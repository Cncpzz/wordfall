// audio.js — 程序化背景音乐、音效与单词发音
let audioCtx = null;
let musicCtx = null;
let musicGain = null;
let musicTimer = null;
let musicTheme = '';
let bossTrack = null;

function warnAudio(scope, error) {
  if (typeof console !== 'undefined') console.debug(`[wordfall:audio:${scope}]`, error?.message || error);
}

export function playMusic(theme = 'field') {
  try {
    if (theme === 'boss') {
      const track = document.getElementById('bossMusic');
      if (track) {
        if (track.preload === 'none' && typeof track.load === 'function') track.load();
        track.volume = 0.78;
        track.currentTime = 0;
        track.play().catch(error => warnAudio('boss-track', error));
        bossTrack = track;
        musicTheme = 'boss';
        return;
      }
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = musicCtx || (musicCtx = new AC());
    if (ctx.state === 'suspended') ctx.resume();
    if (musicTheme === theme && musicTimer) return;
    if (musicTimer) clearInterval(musicTimer);
    if (musicGain) {
      musicGain.gain.cancelScheduledValues(ctx.currentTime);
      musicGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
    }
    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);
    master.gain.setTargetAtTime(theme === 'boss' ? 0.11 : 0.025, ctx.currentTime + 0.03, 0.06);
    musicGain = master;
    musicTheme = theme;
    const hz = m => 440 * Math.pow(2, (m - 69) / 12);
    const beat = theme === 'boss' ? 0.36 : 0.58;
    const steps = 16;
    const loop = beat * steps;
    const env = (node, start, length, level) => {
      node.gain.setValueAtTime(0.0001, start);
      node.gain.exponentialRampToValueAtTime(level, start + 0.012);
      node.gain.exponentialRampToValueAtTime(0.0001, start + length);
    };
    const tone = (when, note, level, duration, type = 'sine', detune = 0) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = hz(note);
      o.detune.value = detune;
      env(g, when, duration, level);
      o.connect(g).connect(master);
      o.start(when);
      o.stop(when + duration + 0.025);
    };
    const noise = (when, level, duration, filterHz) => {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      src.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.value = filterHz;
      filter.Q.value = 0.8;
      env(g, when, duration, level);
      src.connect(filter).connect(g).connect(master);
      src.start(when);
      src.stop(when + duration + 0.02);
    };
    const schedule = () => {
      const base = ctx.currentTime + 0.04;
      if (theme !== 'boss') {
        const roots = [45, 52, 48, 55];
        const melody = [69, 72, 76, 79, 76, 72, 69, 72, 67, 71, 74, 79, 74, 71, 67, 71];
        roots.forEach((root, index) => {
          const at = base + index * beat * 4;
          tone(at, root, 0.012, beat * 3.7, 'triangle');
          tone(at, root + 12, 0.007, beat * 3.7, 'sine');
        });
        melody.forEach((note, index) => tone(base + index * beat / 2, note, 0.009, beat * 0.35, 'triangle'));
        return;
      }
      const roots = [50, 50, 46, 46, 53, 53, 45, 45];
      roots.forEach((root, bar) => {
        const at = base + bar * beat * 2;
        tone(at, root, 0.035, beat * 1.8, 'sawtooth');
        tone(at, root + 12, 0.018, beat * 1.8, 'square', -7);
        tone(at, root + 19, 0.012, beat * 1.8, 'triangle', 7);
      });
      for (let step = 0; step < steps; step++) {
        const at = base + step * beat;
        if (step % 4 === 0) { tone(at, 38, 0.09, 0.18, 'sine'); noise(at, 0.035, 0.14, 110); }
        if (step % 4 === 2) { tone(at, 170, 0.035, 0.08, 'triangle'); noise(at, 0.055, 0.12, 1850); }
        noise(at + beat * 0.5, 0.018, 0.035, 5200);
      }
      const lead = [74, 74, 77, 81, 84, 81, 79, 77, 74, 77, 81, 86, 89, 86, 84, 81];
      lead.forEach((note, index) => {
        const at = base + index * beat;
        tone(at, note, 0.024, beat * 0.62, 'sawtooth');
        tone(at, note + 12, 0.008, beat * 0.35, 'triangle', index % 2 ? 8 : -8);
      });
      [0, 4, 8, 12].forEach(step => {
        const at = base + step * beat;
        noise(at, 0.06, 0.16, 3400);
        tone(at, 98, 0.045, 0.38, 'square');
      });
    };
    schedule();
    musicTimer = setInterval(schedule, loop * 1000);
  } catch (error) {
    warnAudio('music', error);
  }
}

export function stopMusic() {
  if (musicTimer) {
    clearInterval(musicTimer);
    musicTimer = null;
  }
  if (musicGain && musicCtx) musicGain.gain.setTargetAtTime(0.0001, musicCtx.currentTime, 0.12);
  if (bossTrack) {
    bossTrack.pause();
    bossTrack.currentTime = 0;
  }
  musicTheme = '';
}

export function playBossSfx(tier) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = musicCtx || (musicCtx = new AC());
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime;
    const sweep = ctx.createOscillator();
    const sg = ctx.createGain();
    sweep.type = tier === 0 ? 'triangle' : tier === 1 ? 'sawtooth' : 'square';
    sweep.frequency.setValueAtTime(tier === 0 ? 980 : tier === 1 ? 720 : 560, now);
    sweep.frequency.exponentialRampToValueAtTime(tier === 0 ? 120 : tier === 1 ? 80 : 42, now + 0.72);
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.exponentialRampToValueAtTime(0.12, now + 0.04);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);
    sweep.connect(sg).connect(ctx.destination);
    sweep.start(now);
    sweep.stop(now + 0.8);
    const impact = ctx.createOscillator();
    const ig = ctx.createGain();
    impact.type = 'sine';
    impact.frequency.setValueAtTime(tier === 2 ? 90 : 120, now + 0.72);
    impact.frequency.exponentialRampToValueAtTime(38, now + 1.2);
    ig.gain.setValueAtTime(0.0001, now + 0.7);
    ig.gain.exponentialRampToValueAtTime(0.16, now + 0.75);
    ig.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
    impact.connect(ig).connect(ctx.destination);
    impact.start(now + 0.7);
    impact.stop(now + 1.3);
  } catch (error) {
    warnAudio('boss-sfx', error);
  }
}

export function playTone(ok) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx ||= new AC();
    playMusic();
    const ctx = audioCtx;
    if (ctx.state === 'suspended') ctx.resume();
    const gain = ctx.createGain();
    const osc = ctx.createOscillator();
    osc.type = ok ? 'triangle' : 'sawtooth';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(ok ? 520 : 180, now);
    osc.frequency.exponentialRampToValueAtTime(ok ? 920 : 110, now + 0.22);
    gain.gain.setValueAtTime(ok ? 0.055 : 0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch (error) {
    warnAudio('tone', error);
  }
}

export function speakWord(word) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(word || '').toLowerCase());
    utterance.lang = 'en-US';
    utterance.rate = 0.82;
    utterance.pitch = 1.02;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    warnAudio('speak', error);
  }
}
