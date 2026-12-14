import { yin, rms, freqToMidi, noteName, analyseSignal } from './pitch.js';
import { scoreTake, weakestSkill, rankSkills, verdict, MIN_VOICED_SECONDS, NARROW_RANGE } from './score.js';
import { synthMelody } from './synth.js';
import { fitCanvas, drawLanes, drawTrace, drawTake, palette } from './roll.js';
import { buildPlan, PLAN_HEADLINE, SKILL_LABEL } from './plan.js';
import { shareCard } from './share.js';

const TAKE_SECONDS = 15;
const MIN_TAKE_SECONDS = 5;
const MAX_FILE_SECONDS = 30;
const DEMO = new URLSearchParams(location.search).has('demo'); // synthetic singer, no mic needed

const $ = (sel, root = document) => root.querySelector(sel);
const slot = (name) => $(`[data-slot="${name}"]`);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Storage ---------- */
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`vs.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`vs.${key}`, JSON.stringify(value)); } catch { /* private mode */ } },
};

const state = {
  profile: store.get('profile', {}),
  history: store.get('history', []),
  pro: store.get('pro', false),
  result: null,
};

/* ---------- Navigation ---------- */
let current = 'welcome';
function show(name) {
  if (current === 'record' && name !== 'record') stopCapture();
  for (const s of document.querySelectorAll('[data-screen]')) s.hidden = s.dataset.screen !== name;
  current = name;
  window.scrollTo(0, 0);
  const screen = $(`[data-screen="${name}"]`);
  const heading = screen.querySelector('h1, h2');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  if (name === 'record') enterRecord();
  if (name === 'results') requestAnimationFrame(drawMini);
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) show(go.dataset.go);
});

/* ---------- Toast ---------- */
let toastTimer;
function toast(message) {
  const t = slot('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

/* ---------- Welcome hero lanes ---------- */
(function heroLanes() {
  const g = $('.hero-roll__lanes');
  const lanes = 12, h = 200 / lanes;
  const black = [1, 3, 6, 8, 10];
  for (let i = 0; i < lanes; i++) {
    if (!black.includes(i)) continue;
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    Object.entries({ x: 0, y: i * h, width: 360, height: h }).forEach(([k, v]) => r.setAttribute(k, v));
    g.append(r);
  }
})();

/* ---------- Quiz ---------- */
for (const group of document.querySelectorAll('.choices')) {
  group.addEventListener('click', (e) => {
    const btn = e.target.closest('.choice');
    if (!btn) return;
    for (const b of group.querySelectorAll('.choice')) b.setAttribute('aria-checked', String(b === btn));
    state.profile[group.dataset.field] = btn.dataset.value;
    store.set('profile', state.profile);
    const next = group.dataset.field === 'goal' ? 'level' : 'mic';
    setTimeout(() => show(next), reduceMotion ? 0 : 220);
  });
}

/* ---------- Microphone ---------- */
let micStream = null;

async function getMic() {
  if (DEMO) return null;
  if (micStream) return micStream;
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  return micStream;
}

function micErrorMessage(err) {
  if (err.name === 'NotAllowedError') return 'Microphone access is blocked. Allow it in your browser\'s site settings, or use a recording instead.';
  if (err.name === 'NotFoundError') return 'No microphone found. Plug one in, or use a recording instead.';
  if (err.name === 'NotSupportedError') return 'This browser can\'t record audio. Open the app in Chrome or Safari, or use a recording instead.';
  return 'The microphone didn\'t start. Close other apps using it and try again.';
}

$('[data-action="allow-mic"]').addEventListener('click', async () => {
  const err = slot('mic-error');
  err.hidden = true;
  try {
    await getMic();
    store.set('onboarded', true);
    show('record');
  } catch (e) {
    err.textContent = micErrorMessage(e);
    err.hidden = false;
  }
});

/* ---------- Upload a recording ---------- */
$('[data-action="upload"]').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const err = slot('mic-error');
  err.hidden = true;
  show('analysing');
  const ticking = tickChecklist();
  try {
    const ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    ctx.close();
    const len = Math.min(audio.length, MAX_FILE_SECONDS * audio.sampleRate);
    const mono = new Float32Array(len);
    for (let ch = 0; ch < audio.numberOfChannels; ch++) {
      const data = audio.getChannelData(ch);
      for (let i = 0; i < len; i++) mono[i] += data[i] / audio.numberOfChannels;
    }
    await new Promise((r) => setTimeout(r, 30)); // let the analysing screen paint
    const frames = analyseSignal(mono, audio.sampleRate, { hop: 768 });
    await ticking;
    store.set('onboarded', true);
    finishTake(scoreTake(frames), 'mic');
  } catch {
    await ticking;
    show('mic');
    err.textContent = 'That file couldn\'t be read. Try an MP3, M4A or WAV voice memo.';
    err.hidden = false;
  }
});

/* ---------- Record ---------- */
const rec = $('[data-action="record"]');
const ring = slot('ring');
const RING_LEN = 2 * Math.PI * 46;
let capture = null; // { ctx, analyser, src, frames, t0, timer, raf, offset sums }

function updateBestChip() {
  const chip = slot('best');
  if (!state.history.length) { chip.hidden = true; return; }
  const best = Math.max(...state.history.map((h) => h.overall));
  chip.textContent = `Best ${best} · ${state.history.length} ${state.history.length === 1 ? 'take' : 'takes'}`;
  chip.hidden = false;
}

function enterRecord() {
  updateBestChip();
  setRecUI('idle');
  slot('record-error').hidden = true;
  requestAnimationFrame(() => drawLive([], 60));
}

function setRecUI(mode, secondsLeft = TAKE_SECONDS) {
  const live = mode === 'live';
  rec.classList.toggle('is-live', live);
  rec.setAttribute('aria-label', live ? 'Finish recording' : 'Start recording');
  slot('rec-icon').setAttribute('href', live ? '#i-stop' : '#i-mic');
  slot('timer').textContent = `0:${String(Math.ceil(secondsLeft)).padStart(2, '0')}`;
  ring.style.strokeDashoffset = live ? RING_LEN * (secondsLeft / TAKE_SECONDS) : RING_LEN;
  if (mode === 'idle') {
    slot('hint').textContent = DEMO ? 'Demo mode: a synthetic singer will perform.' : 'Tap to start. You\'ll get 15 seconds.';
    slot('note').textContent = '–';
    slot('cents').textContent = 'Sing to see your pitch';
    slot('needle').style.opacity = .2;
    slot('needle').style.left = '50%';
  }
}

rec.addEventListener('click', () => {
  if (!capture) startCapture();
  else {
    const elapsed = capture.ctx.currentTime - capture.t0;
    if (elapsed < MIN_TAKE_SECONDS) {
      slot('hint').textContent = `Keep going, at least ${MIN_TAKE_SECONDS} seconds.`;
      return;
    }
    endCapture();
  }
});

async function startCapture() {
  slot('record-error').hidden = true;
  let stream;
  try {
    stream = await getMic();
  } catch (e) {
    const err = slot('record-error');
    err.textContent = micErrorMessage(e);
    err.hidden = false;
    return;
  }
  const ctx = new AudioContext();
  await ctx.resume();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  let src;
  if (DEMO) {
    const samples = synthMelody(ctx.sampleRate, undefined, { detune: 14, wobble: 8, seed: Date.now() % 997 + 1 });
    const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buf.copyToChannel(samples, 0);
    src = ctx.createBufferSource();
    src.buffer = buf;
    const quiet = ctx.createGain();
    quiet.gain.value = 0.25;
    src.connect(analyser);
    src.connect(quiet).connect(ctx.destination);
    src.start();
  } else {
    src = ctx.createMediaStreamSource(stream);
    src.connect(analyser);
  }

  const buf = new Float32Array(analyser.fftSize);
  capture = { ctx, analyser, src, frames: [], t0: ctx.currentTime, sin: 0, cos: 0, last: null };
  setRecUI('live');
  slot('hint').textContent = 'Singing… hold a few notes.';

  // Analysis on a timer so it keeps running if the tab is briefly backgrounded
  capture.timer = setInterval(() => {
    if (!capture) return;
    const t = ctx.currentTime - capture.t0;
    analyser.getFloatTimeDomainData(buf);
    let midi = null;
    if (rms(buf) > 0.008) {
      const p = yin(buf, ctx.sampleRate);
      if (p && p.clarity > 0.8) midi = freqToMidi(p.freq);
    }
    capture.frames.push({ t, midi });
    if (midi != null) {
      const a = 2 * Math.PI * (midi - Math.round(midi));
      capture.sin += Math.sin(a);
      capture.cos += Math.cos(a);
      capture.last = midi;
    }
    if (t >= TAKE_SECONDS) endCapture();
  }, 23);

  const loop = () => {
    if (!capture) return;
    const t = ctx.currentTime - capture.t0;
    setRecUI('live', Math.max(0, TAKE_SECONDS - t));
    updateReadout();
    drawLive(capture.frames, capture.last ?? 60, t);
    capture.raf = requestAnimationFrame(loop);
  };
  capture.raf = requestAnimationFrame(loop);
}

function liveOffset() {
  return capture && (capture.sin || capture.cos) ? Math.atan2(capture.sin, capture.cos) / (2 * Math.PI) : 0;
}

function updateReadout() {
  const f = capture.frames[capture.frames.length - 1];
  const needle = slot('needle');
  if (!f || f.midi == null) {
    needle.style.opacity = .2;
    return;
  }
  const rel = f.midi - liveOffset();
  const cents = Math.round((rel - Math.round(rel)) * 100);
  slot('note').textContent = noteName(rel);
  slot('cents').textContent = cents === 0 ? 'Dead centre' : `${Math.abs(cents)} cents ${cents > 0 ? 'sharp' : 'flat'}`;
  needle.style.opacity = 1;
  needle.style.left = `${50 + cents}%`;
  needle.style.backgroundColor = Math.abs(cents) <= 25 ? 'var(--teal)' : 'var(--tangerine)';
}

let viewCenter = 60;
function drawLive(frames, focus, now = 0) {
  const canvas = slot('roll');
  const { ctx, w, h } = fitCanvas(canvas);
  const colors = palette();
  viewCenter += (focus - viewCenter) * 0.08;
  const half = 9;
  const lo = Math.round(viewCenter) - half, hi = Math.round(viewCenter) + half;
  const gutter = 40;
  const { y } = drawLanes(ctx, { x: 0, y: 0, w, h }, lo, hi, colors, { gutter, labels: true });
  const windowS = 6;
  const playhead = w - 56;
  const x = (t) => playhead - (now - t) * ((playhead - gutter) / windowS);
  const pts = [];
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (now - f.t > windowS + 0.2) break;
    if (f.midi != null) pts.unshift([f.t, f.midi]);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(gutter, 0, w - gutter, h);
  ctx.clip();
  drawTrace(ctx, pts, x, y, colors, { width: 3.5, offset: liveOffset() });
  const lastFrame = frames[frames.length - 1];
  if (lastFrame && lastFrame.midi != null) {
    ctx.fillStyle = colors.tangerine;
    ctx.beginPath();
    ctx.arc(x(lastFrame.t), y(lastFrame.midi), 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // playhead
  ctx.fillStyle = colors.line;
  ctx.fillRect(playhead, 0, 1, h);
}

function stopCapture() {
  if (!capture) return null;
  const c = capture;
  capture = null;
  clearInterval(c.timer);
  cancelAnimationFrame(c.raf);
  try { c.src.disconnect(); if (DEMO) c.src.stop(); } catch { /* already stopped */ }
  c.ctx.close();
  return c;
}

async function endCapture() {
  const c = stopCapture();
  if (!c) return;
  const result = scoreTake(c.frames);
  if (result.error) {
    finishTake(result, 'record');
    return;
  }
  show('analysing');
  await tickChecklist();
  finishTake(result, 'record');
}

function tickChecklist() {
  const items = [...slot('checklist').children];
  items.forEach((li) => li.classList.remove('done'));
  const step = reduceMotion ? 0 : 420;
  return new Promise((resolve) => {
    items.forEach((li, i) => setTimeout(() => li.classList.add('done'), step * (i + 1)));
    setTimeout(resolve, step * (items.length + 1));
  });
}

function finishTake(result, from) {
  if (result.error) {
    const back = from === 'mic' ? 'mic' : 'record';
    show(back);
    const err = slot(back === 'mic' ? 'mic-error' : 'record-error');
    err.textContent = result.error === 'too-short'
      ? `We heard ${result.voicedSeconds.toFixed(1)} seconds of singing. Sing for at least ${MIN_VOICED_SECONDS} seconds, a little closer to the mic.`
      : 'We couldn\'t find any held notes. Sing a melody and hold some notes for half a second or more.';
    err.hidden = false;
    return;
  }
  state.result = result;
  state.history.push({ at: Date.now(), overall: result.overall, accuracy: result.accuracy.score, stability: result.stability.score, range: result.range.score });
  store.set('history', state.history.slice(-50));
  store.set('last', result);
  renderResults(result);
  show('results');
}

/* ---------- Results ---------- */
function accuracyText(r) {
  const c = r.accuracy.cents;
  let t = c <= 10
    ? `Your notes landed ${c} cents from centre on average. That's tighter than most listeners can hear.`
    : c <= 20
      ? `Your notes landed ${c} cents from centre on average. Close: trained ears start to notice around 20.`
      : `Your notes landed ${c} cents from centre on average. Most listeners hear that as slightly off.`;
  const off = r.tuningOffsetCents;
  if (Math.abs(off) >= 15) t += ` You sang ${Math.abs(off)} cents ${off > 0 ? 'sharp' : 'flat'} overall, which doesn't count against you.`;
  return t;
}
function stabilityText(r) {
  const d = r.stability.cents;
  if (d <= 6) return 'Your held notes stayed steady from start to finish.';
  if (d <= 12) return 'Held notes mostly stayed put, with some drift on the longer ones.';
  return 'Held notes drifted as you held them. Breath support fixes most of this.';
}
function rangeText(r) {
  const { lowName, highName, span } = r.range;
  if (span < NARROW_RANGE) return `You sang from ${lowName} to ${highName}, ${span} semitones. Choose a song that climbs higher to show more of your range.`;
  if (span < 16) return `You sang from ${lowName} to ${highName}, ${span} semitones. That's a typical span for one chorus.`;
  return `You sang from ${lowName} to ${highName}, ${span} semitones. That's a wide stretch for 15 seconds.`;
}

function countUp(el, to) {
  if (reduceMotion) { el.textContent = to; return; }
  const start = performance.now(), dur = 900;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderResults(r) {
  countUp(slot('score'), r.overall);
  slot('verdict').textContent = verdict(r.overall);
  slot('voice-type').textContent = r.voiceType;
  slot('range-names').textContent = `${r.range.lowName}–${r.range.highName}`;
  slot('longest').textContent = `${r.longestNote.seconds}s on ${r.longestNote.name}`;

  const weak = weakestSkill(r);
  for (const key of ['accuracy', 'stability', 'range']) {
    slot(`${key}-score`).textContent = r[key].score;
    slot(`${key}-bar`).style.width = '0';
    $(`[data-metric="${key}"]`).classList.toggle('is-weakest', key === weak);
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const key of ['accuracy', 'stability', 'range']) slot(`${key}-bar`).style.width = `${r[key].score}%`;
  }));
  slot('accuracy-text').textContent = accuracyText(r);
  slot('stability-text').textContent = stabilityText(r);
  slot('range-text').textContent = rangeText(r);

  slot('plan-headline').textContent = PLAN_HEADLINE[weak];
  slot('plan-sub').textContent = `Your ${SKILL_LABEL[weak]} scored ${r[weak].score}. Seven short sessions, about 6 minutes a day, built from this take.`;

}

function drawMini() {
  if (!state.result) return;
  const { ctx, w, h } = fitCanvas(slot('mini-roll'));
  drawTake(ctx, { x: 0, y: 0, w, h }, state.result.trace, palette(), { width: 2.5 });
}

$('[data-action="again"]').addEventListener('click', () => show('record'));

$('[data-action="share"]').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const outcome = await shareCard(state.result);
    if (outcome === 'downloaded') toast('Card saved. Post it to your story and tag a friend to beat it.');
  } catch {
    toast('The card couldn\'t be created. Try again.');
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Plan & paywall ---------- */
const paywall = slot('paywall');

function renderPlan() {
  const r = state.result;
  const ranked = rankSkills(r);
  const days = buildPlan(ranked[0], ranked[1]);
  slot('plan-intro').textContent = state.pro
    ? `Built from your take: your ${SKILL_LABEL[ranked[0]]} scored ${r[ranked[0]].score}. One session a day.`
    : `Built from your take: your ${SKILL_LABEL[ranked[0]]} scored ${r[ranked[0]].score}. Day 1 is free.`;
  const list = slot('days');
  list.replaceChildren();
  for (const d of days) {
    const locked = !state.pro && d.day > 1;
    const li = document.createElement('li');
    li.className = `day${locked ? ' is-locked' : ''}`;
    li.innerHTML = `
      <div class="day__head"><span class="day__num">Day ${d.day}</span><span class="day__title"></span><span class="day__time">${d.minutes} min</span></div>
      <ul>${d.items.map(() => '<li><strong></strong> <span></span></li>').join('')}</ul>`;
    li.querySelector('.day__title').textContent = d.title;
    li.querySelectorAll('ul li').forEach((item, i) => {
      item.querySelector('strong').textContent = `${d.items[i][0]}.`;
      item.querySelector('span').textContent = d.items[i][1];
    });
    if (locked) {
      li.querySelector('ul').setAttribute('aria-hidden', 'true');
      const b = document.createElement('button');
      b.className = 'day__unlock';
      b.innerHTML = '<svg class="icon" style="width:16px;height:16px"><use href="#i-lock"/></svg> Unlock with Pro';
      b.addEventListener('click', () => paywall.showModal());
      li.append(b);
    } else if (d.retest) {
      const b = document.createElement('button');
      b.className = 'day__unlock';
      b.textContent = 'Sing again';
      b.addEventListener('click', () => show('record'));
      li.append(b);
    }
    list.append(li);
  }
}

$('[data-action="open-plan"]').addEventListener('click', () => {
  renderPlan();
  show('plan');
  if (!state.pro) setTimeout(() => paywall.showModal(), reduceMotion ? 0 : 600);
});

paywall.addEventListener('close', () => {
  if (paywall.returnValue !== 'buy') return;
  // Prototype: no payment provider is connected yet.
  state.pro = true;
  store.set('pro', true);
  renderPlan();
  toast('Prototype: no payment was taken. Pro is unlocked on this device so you can try it.');
});
paywall.addEventListener('click', (e) => { if (e.target === paywall) paywall.close(); });

/* ---------- Start ---------- */
window.addEventListener('resize', () => {
  if (current === 'results') drawMini();
  else if (current === 'record' && !capture) drawLive([], viewCenter);
});

const last = store.get('last', null);
if (store.get('onboarded', false)) {
  if (last && !last.error) { state.result = last; renderResults(last); }
  show('record');
}
