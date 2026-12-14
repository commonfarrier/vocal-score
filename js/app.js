import { noteName, analyseSignal } from './pitch.js';
import { scoreTake, weakestSkill, rankSkills, verdict, MIN_VOICED_SECONDS, NARROW_RANGE } from './score.js';
import { fitCanvas, drawLanes, drawTrace, drawTake, palette } from './roll.js';
import { buildPlan, PLAN_HEADLINE, SKILL_LABEL } from './plan.js';
import { shareCard } from './share.js';
import { startCapture, getMic, micErrorMessage } from './capture.js';
import { DRILL_TYPES, LEAD_IN, buildDrill, scoreDrill, todaysDrills, comfortZone, drillSynthNotes } from './drills.js';
import { dayIndex, streak, lastWeek, trend } from './progress.js';
import { createAds } from './ads.js';

const TAKE_SECONDS = 15;
const MIN_TAKE_SECONDS = 5;
const MAX_FILE_SECONDS = 30;
const FREE_DRILLS_PER_DAY = 1;
const DEMO = new URLSearchParams(location.search).has('demo'); // synthetic singer, no mic needed
const TABBED = ['record', 'results', 'practice', 'progress'];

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
  history: store.get('history', []),   // score takes
  drills: store.get('drills', []),     // completed drills
  pro: store.get('pro', false),
  adFree: store.get('adFree', false),
  completed: store.get('completed', 0), // recordings finished (takes + drills), drives ad frequency
  unlocks: store.get('unlocks', { day: -1, types: [] }),
  result: null,
};
const save = (key) => store.set(key, state[key]);

/* ---------- Toast ---------- */
let toastTimer;
function toast(message) {
  const t = slot('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4600);
}

/* ---------- Ads & purchases ---------- */
const paywall = slot('paywall');
const removeAdsDialog = slot('remove-ads');
const ads = createAds({
  dialog: slot('ad'),
  creativeEl: slot('ad-creative'),
  closeBtn: slot('ad-close'),
  isAdFree: () => state.pro || state.adFree,
  onRemoveAds: () => removeAdsDialog.showModal(),
});

function unlockAll() {
  ads.renderBanners();
  if (current === 'practice') renderPractice();
  if (current === 'plan') renderPlan();
}

removeAdsDialog.addEventListener('close', () => {
  if (removeAdsDialog.returnValue === 'buy') {
    // Prototype: no payment provider is connected yet.
    state.adFree = true;
    save('adFree');
    unlockAll();
    toast('Prototype: no payment was taken. Ads are removed on this device.');
  } else if (removeAdsDialog.returnValue === 'pro') {
    paywall.showModal();
  }
});

paywall.addEventListener('close', () => {
  if (paywall.returnValue !== 'buy') return;
  // Prototype: no payment provider is connected yet.
  state.pro = true;
  save('pro');
  unlockAll();
  toast('Prototype: no payment was taken. Pro is unlocked on this device so you can try it.');
});
for (const d of [paywall, removeAdsDialog]) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

/* ---------- Navigation ---------- */
let current = 'welcome';
function show(name) {
  if (current === 'record' && name !== 'record') stopTake();
  if (current === 'drill' && name !== 'drill') stopDrill();
  for (const s of document.querySelectorAll('[data-screen]')) s.hidden = s.dataset.screen !== name;
  current = name;
  const bar = slot('tabbar');
  bar.hidden = !TABBED.includes(name);
  for (const b of bar.querySelectorAll('[data-tab]')) {
    if (b.dataset.tab === (name === 'results' ? 'record' : name)) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  const heading = $(`[data-screen="${name}"]`).querySelector('h1, h2');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  if (name === 'record') enterRecord();
  if (name === 'results') requestAnimationFrame(drawMini);
  if (name === 'practice') renderPractice();
  if (name === 'progress') renderProgress();
  if (['results', 'progress'].includes(name)) ads.renderBanners();
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go], [data-tab]');
  if (go) show(go.dataset.go ?? go.dataset.tab);
});

/* ---------- Welcome hero lanes ---------- */
(function heroLanes() {
  const g = $('.hero-roll__lanes');
  const h = 200 / 12;
  for (const i of [1, 3, 6, 8, 10]) {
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
    save('profile');
    setTimeout(() => show(group.dataset.field === 'goal' ? 'level' : 'mic'), reduceMotion ? 0 : 220);
  });
}

/* ---------- Microphone permission ---------- */
$('[data-action="allow-mic"]').addEventListener('click', async () => {
  const err = slot('mic-error');
  err.hidden = true;
  try {
    if (!DEMO) await getMic();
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

/* ---------- Score take ---------- */
const rec = $('[data-action="record"]');
const ring = slot('ring');
const RING_LEN = 2 * Math.PI * 46;
let take = null; // { cap, frames, raf, sin, cos, last }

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
  if (!take) { startTake(); return; }
  if (take.cap.now() < MIN_TAKE_SECONDS) {
    slot('hint').textContent = `Keep going, at least ${MIN_TAKE_SECONDS} seconds.`;
    return;
  }
  endTake();
});

async function startTake() {
  slot('record-error').hidden = true;
  const t = { frames: [], sin: 0, cos: 0, last: null };
  try {
    t.cap = await startCapture({
      demo: DEMO ? { notes: undefined, opts: { detune: 14, wobble: 8, seed: Date.now() % 997 + 1 } } : null,
      onFrame(f) {
        t.frames.push(f);
        if (f.midi != null) {
          const a = 2 * Math.PI * (f.midi - Math.round(f.midi));
          t.sin += Math.sin(a);
          t.cos += Math.cos(a);
          t.last = f.midi;
        }
        if (f.t >= TAKE_SECONDS && take === t) endTake();
      },
    });
  } catch (e) {
    const err = slot('record-error');
    err.textContent = micErrorMessage(e);
    err.hidden = false;
    return;
  }
  take = t;
  setRecUI('live');
  slot('hint').textContent = 'Singing… hold a few notes.';
  const loop = () => {
    if (take !== t) return;
    const now = t.cap.now();
    setRecUI('live', Math.max(0, TAKE_SECONDS - now));
    updateReadout();
    drawLive(t.frames, t.last ?? 60, now);
    t.raf = requestAnimationFrame(loop);
  };
  t.raf = requestAnimationFrame(loop);
}

const liveOffset = () => (take && (take.sin || take.cos) ? Math.atan2(take.sin, take.cos) / (2 * Math.PI) : 0);

function updateReadout() {
  const f = take.frames[take.frames.length - 1];
  const needle = slot('needle');
  if (!f || f.midi == null) { needle.style.opacity = .2; return; }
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
  const { ctx, w, h } = fitCanvas(slot('roll'));
  const colors = palette();
  viewCenter += (focus - viewCenter) * 0.08;
  const lo = Math.round(viewCenter) - 9, hi = Math.round(viewCenter) + 9;
  const gutter = 40;
  const { y } = drawLanes(ctx, { x: 0, y: 0, w, h }, lo, hi, colors, { gutter, labels: true });
  const windowS = 6, playhead = w - 56;
  const x = (t) => playhead - (now - t) * ((playhead - gutter) / windowS);
  const pts = [];
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    if (now - f.t > windowS + 0.2) break;
    if (f.midi != null) pts.unshift([f.t, f.midi]);
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(gutter, 0, w - gutter, h); ctx.clip();
  drawTrace(ctx, pts, x, y, colors, { width: 3.5, offset: liveOffset() });
  const last = frames[frames.length - 1];
  if (last && last.midi != null) {
    ctx.fillStyle = colors.tangerine;
    ctx.beginPath(); ctx.arc(x(last.t), y(last.midi), 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = colors.line;
  ctx.fillRect(playhead, 0, 1, h);
}

function stopTake() {
  if (!take) return null;
  const t = take;
  take = null;
  cancelAnimationFrame(t.raf);
  t.cap.stop();
  return t;
}

async function endTake() {
  const t = stopTake();
  if (!t) return;
  const result = scoreTake(t.frames);
  if (result.error) { finishTake(result, 'record'); return; }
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

/** Counts a finished recording and shows a full-screen ad when it's due. */
async function countRecording() {
  state.completed += 1;
  save('completed');
  await ads.afterRecording(state.completed);
}

async function finishTake(result, from) {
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
  state.history.push({
    at: Date.now(), overall: result.overall, accuracy: result.accuracy.score, stability: result.stability.score, range: result.range.score,
    low: result.range.low, high: result.range.high, lowName: result.range.lowName, highName: result.range.highName,
  });
  state.history = state.history.slice(-100);
  save('history');
  store.set('last', result);
  await countRecording();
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
  slot('plan-sub').textContent = `Your ${SKILL_LABEL[weak]} scored ${r[weak].score}. Three short drills a day, scored live, built from this take.`;
  $('[data-action="open-plan"]').textContent = 'Start today\'s practice';
}

function drawMini() {
  if (!state.result) return;
  const { ctx, w, h } = fitCanvas(slot('mini-roll'));
  drawTake(ctx, { x: 0, y: 0, w, h }, state.result.trace, palette(), { width: 2.5 });
}

$('[data-action="again"]').addEventListener('click', () => show('record'));
$('[data-action="open-plan"]').addEventListener('click', () => show('practice'));
$('[data-action="open-week-plan"]').addEventListener('click', () => { renderPlan(); show('plan'); });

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

/* ---------- 7-day plan (Pro) ---------- */
function renderPlan() {
  const r = state.result;
  if (!r) return;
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
      b.innerHTML = '<svg class="icon icon--sm"><use href="#i-lock"/></svg> Unlock with Pro';
      b.addEventListener('click', () => paywall.showModal());
      li.append(b);
    }
    list.append(li);
  }
}

/* ---------- Practice ---------- */
const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const activity = () => [...state.history.map((h) => h.at), ...state.drills.map((d) => d.at)];
const today = () => dayIndex();

function todaysSet() {
  const weak = state.result ? weakestSkill(state.result) : 'accuracy';
  const zone = comfortZone(state.result);
  return { weak, zone, types: todaysDrills(weak, today()) };
}

function drillUnlocked(i, type) {
  if (state.pro || i < FREE_DRILLS_PER_DAY) return true;
  return state.unlocks.day === today() && state.unlocks.types.includes(type);
}

function bestToday(type) {
  const scores = state.drills.filter((d) => d.type === type && d.day === today()).map((d) => d.score);
  return scores.length ? Math.max(...scores) : null;
}

function renderPractice() {
  const { weak, zone, types } = todaysSet();
  const n = streak(activity());
  const chip = slot('streak-chip');
  chip.classList.toggle('is-hot', n > 0);
  slot('streak-text').textContent = n > 0 ? `${n}-day streak` : 'No streak yet';

  const minutes = Math.round(types.reduce((a, t) => a + buildDrill(t, zone).duration + LEAD_IN + 20, 0) / 60);
  slot('practice-intro').textContent = zone.fromTake
    ? `Three drills fitted to your voice, starting with your ${SKILL_LABEL[weak]}. About ${minutes} minutes.`
    : `Do a score take first and these will fit your voice. For now they use a middle range.`;

  const week = slot('week');
  week.replaceChildren(...lastWeek(activity()).map((d) => {
    const li = document.createElement('li');
    li.className = `${d.active ? 'is-active' : ''} ${d.today ? 'is-today' : ''}`;
    const date = new Date(d.day * 86400000);
    li.innerHTML = `<i></i><span>${WEEKDAY[date.getUTCDay()]}</span>`;
    li.setAttribute('aria-label', `${date.toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' })}: ${d.active ? 'practised' : 'no practice'}`);
    return li;
  }));

  $('[data-action="open-week-plan"]').hidden = !state.result;
  const list = slot('drill-list');
  list.replaceChildren();
  types.forEach((type, i) => {
    const info = DRILL_TYPES[type];
    const drill = buildDrill(type, zone);
    const best = bestToday(type);
    const unlocked = drillUnlocked(i, type);
    const li = document.createElement('li');
    const card = document.createElement(unlocked ? 'button' : 'div');
    card.className = `drill-card${best != null ? ' is-done' : ''}${unlocked ? '' : ' is-locked'}`;
    card.innerHTML = `
      <span class="drill-card__name"></span>
      <span class="drill-card__meta"></span>
      <span class="drill-card__state"></span>`;
    card.querySelector('.drill-card__name').textContent = info.name;
    card.querySelector('.drill-card__meta').textContent = `${SKILL_LABEL[info.skill][0].toUpperCase()}${SKILL_LABEL[info.skill].slice(1)} · ${Math.round(drill.duration + LEAD_IN)} sec · ${noteName(drill.low)}–${noteName(drill.high)}`;
    const stateEl = card.querySelector('.drill-card__state');
    if (best != null) { stateEl.textContent = best; stateEl.setAttribute('aria-label', `Best today ${best}`); }
    else if (!unlocked) stateEl.innerHTML = '<svg class="icon"><use href="#i-lock"/></svg>';
    else stateEl.innerHTML = '<svg class="icon"><use href="#i-play"/></svg>';
    if (unlocked) {
      card.addEventListener('click', () => openDrill(i));
    } else {
      const row = document.createElement('div');
      row.className = 'drill-card__unlock';
      row.innerHTML = '<button class="mini-btn mini-btn--ink" data-unlock="ad"><svg class="icon icon--sm"><use href="#i-play"/></svg> Watch an ad to unlock</button><button class="mini-btn mini-btn--quiet" data-unlock="pro">Go Pro</button>';
      row.querySelector('[data-unlock="ad"]').addEventListener('click', async () => {
        const earned = await ads.rewarded();
        if (!earned) return;
        if (state.unlocks.day !== today()) state.unlocks = { day: today(), types: [] };
        state.unlocks.types.push(type);
        save('unlocks');
        renderPractice();
        toast(`${info.name} unlocked for today.`);
      });
      row.querySelector('[data-unlock="pro"]').addEventListener('click', () => paywall.showModal());
      card.append(row);
    }
    li.append(card);
    list.append(li);
  });
}

/* ---------- Drill ---------- */
let drillIndex = 0;
let currentDrill = null;
let run = null; // { cap, frames, raf, done }

function openDrill(i) {
  const { zone, types } = todaysSet();
  drillIndex = i;
  currentDrill = buildDrill(types[i], zone);
  slot('drill-count').textContent = `Drill ${i + 1} of ${types.length}`;
  slot('drill-name').textContent = currentDrill.name;
  slot('drill-how').textContent = currentDrill.how;
  resetDrillUI();
  show('drill');
  requestAnimationFrame(() => drawDrill([], -LEAD_IN));
}

function resetDrillUI() {
  slot('drill-result').hidden = true;
  slot('drill-error').hidden = true;
  $('[data-action="start-drill"]').hidden = false;
  slot('drill-status').textContent = `Sing along as the bars reach the line. First note: ${noteName(currentDrill.notes[0].midi)}.`;
}

$('[data-action="start-drill"]').addEventListener('click', startDrill);
$('[data-action="retry-drill"]').addEventListener('click', () => { resetDrillUI(); drawDrill([], -LEAD_IN); });
$('[data-action="next-drill"]').addEventListener('click', () => {
  const { types } = todaysSet();
  const next = drillIndex + 1;
  if (next < types.length && drillUnlocked(next, types[next])) openDrill(next);
  else show('practice');
});

async function startDrill() {
  slot('drill-error').hidden = true;
  const d = currentDrill;
  const r = { frames: [], done: false };
  try {
    r.cap = await startCapture({
      demo: DEMO ? { notes: drillSynthNotes(d), opts: { detune: 18, vibrato: 12, seed: Date.now() % 997 + 1 } } : null,
      reference: d.notes[0].midi,
      onFrame(f) {
        r.frames.push({ t: f.t - LEAD_IN, midi: f.midi });
        if (f.t - LEAD_IN > d.duration + 0.3 && run === r) endDrill();
      },
    });
  } catch (e) {
    const err = slot('drill-error');
    err.textContent = micErrorMessage(e);
    err.hidden = false;
    return;
  }
  run = r;
  $('[data-action="start-drill"]').hidden = true;
  const loop = () => {
    if (run !== r) return;
    const now = r.cap.now() - LEAD_IN;
    slot('drill-status').textContent = now < -1 ? `Listen: this is ${noteName(d.notes[0].midi)}` : now < 0 ? 'Breathe in…' : 'Sing!';
    drawDrill(r.frames, now);
    r.raf = requestAnimationFrame(loop);
  };
  r.raf = requestAnimationFrame(loop);
}

function stopDrill() {
  if (!run) return null;
  const r = run;
  run = null;
  cancelAnimationFrame(r.raf);
  r.cap.stop();
  return r;
}

async function endDrill() {
  const r = stopDrill();
  if (!r) return;
  const d = currentDrill;
  const result = scoreDrill(d, r.frames.filter((f) => f.t >= 0));
  drawDrill(r.frames, d.duration + 0.3);
  state.drills.push({ at: Date.now(), day: today(), type: d.type, score: result.score });
  state.drills = state.drills.slice(-300);
  save('drills');
  await countRecording();
  slot('drill-status').textContent = '';
  slot('drill-score').textContent = result.score;
  slot('drill-tip').textContent = result.tip;
  const { types } = todaysSet();
  const next = drillIndex + 1;
  const nextBtn = $('[data-action="next-drill"]');
  nextBtn.textContent = next < types.length
    ? (drillUnlocked(next, types[next]) ? 'Next drill' : 'See more drills')
    : 'Done for today';
  slot('drill-result').hidden = false;
  nextBtn.focus();
}

function drawDrill(frames, now) {
  const d = currentDrill;
  const { ctx, w, h } = fitCanvas(slot('drill-roll'));
  const colors = palette();
  const pad = Math.max(3, Math.ceil((14 - (d.high - d.low)) / 2));
  const lo = d.low - pad, hi = d.high + pad;
  const gutter = 40;
  const { y, laneH } = drawLanes(ctx, { x: 0, y: 0, w, h }, lo, hi, colors, { gutter, labels: true });
  const playhead = gutter + (w - gutter) * 0.3;
  const pxPerSec = (w - gutter) / 5;
  const x = (t) => playhead + (t - now) * pxPerSec;

  ctx.save();
  ctx.beginPath(); ctx.rect(gutter, 0, w - gutter, h); ctx.clip();

  // Target bars
  const barH = Math.max(8, laneH * 0.72);
  for (const n of d.notes) {
    const x0 = x(n.start), x1 = x(n.end);
    if (x1 < gutter || x0 > w) continue;
    ctx.fillStyle = 'rgba(29, 20, 51, 0.13)';
    ctx.beginPath(); ctx.roundRect(x0 + 1, y(n.midi) - barH / 2, x1 - x0 - 2, barH, 4); ctx.fill();
  }
  // Hits fill the bars in teal
  ctx.fillStyle = colors.teal;
  for (const f of frames) {
    if (f.midi == null || f.t < 0) continue;
    const n = d.notes.find((m) => f.t >= m.start && f.t <= m.end);
    if (!n || Math.abs(f.midi - n.midi) > 0.5) continue;
    const fx = x(f.t);
    if (fx < gutter || fx > w) continue;
    ctx.fillRect(fx - 2, y(n.midi) - barH / 2, 5, barH);
  }
  // Note names on upcoming bars
  ctx.fillStyle = colors.ink;
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  for (const n of d.notes) {
    const x0 = x(n.start);
    if (x0 > playhead && x0 < w - 20) ctx.fillText(noteName(n.midi), x0 + 6, y(n.midi));
  }
  // The voice
  const pts = frames.filter((f) => f.midi != null && f.t > now - 2 && f.t <= now).map((f) => [f.t, f.midi]);
  ctx.globalAlpha = 0.9;
  drawTrace(ctx, pts, x, y, { ...colors, teal: colors.ink, tangerine: colors.ink }, { width: 2.5 });
  ctx.globalAlpha = 1;
  const last = frames[frames.length - 1];
  if (last && last.midi != null && last.t > now - 0.1) {
    ctx.fillStyle = colors.tangerine;
    ctx.beginPath(); ctx.arc(x(last.t), y(last.midi), 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  ctx.fillStyle = colors.ink;
  ctx.fillRect(playhead - 1, 0, 2, h);
}

/* ---------- Progress ---------- */
function renderProgress() {
  const takes = state.history;
  slot('progress-empty').hidden = takes.length > 0;
  slot('progress-body').hidden = takes.length === 0;
  if (!takes.length) return;
  const t = trend(takes);
  const num = slot('delta');
  if (t.count === 1) {
    num.textContent = t.latest;
    num.classList.remove('is-up');
    slot('delta-label').textContent = 'Your first score. Practise for a few days, then re-test to see it move.';
  } else {
    num.textContent = t.delta > 0 ? `+${t.delta}` : `${t.delta}`;
    num.classList.toggle('is-up', t.delta > 0);
    slot('delta-label').textContent = `points since your first take (${t.first} to ${t.latest})`;
  }
  const last = takes[takes.length - 1];
  slot('p-best').textContent = t.best;
  slot('p-takes').textContent = t.count;
  slot('p-range').textContent = last.lowName ? `${last.lowName}–${last.highName}` : '–';
  slot('p-drills').textContent = state.drills.length;
  requestAnimationFrame(() => drawChart(takes.slice(-20)));
}

function drawChart(takes) {
  const svg = slot('chart');
  const { width: w, height: h } = svg.getBoundingClientRect();
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const scores = takes.map((t) => t.overall);
  const lo = Math.max(0, Math.floor((Math.min(...scores) - 10) / 10) * 10), hi = 100;
  const padL = 34, padR = 16, padT = 14, padB = 14;
  const x = (i) => padL + (takes.length === 1 ? (w - padL - padR) / 2 : (i / (takes.length - 1)) * (w - padL - padR));
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);
  let out = '';
  for (let v = lo; v <= hi; v += (hi - lo) / 2) {
    out += `<line class="grid" x1="${padL}" x2="${w - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="6" y="${y(v) + 4}">${Math.round(v)}</text>`;
  }
  out += `<polyline class="line" points="${scores.map((s, i) => `${x(i)},${y(s)}`).join(' ')}"/>`;
  scores.forEach((s, i) => { out += `<circle class="dot${i === scores.length - 1 ? ' dot--last' : ''}" cx="${x(i)}" cy="${y(s)}" r="4.5"/>`; });
  svg.innerHTML = out;
  svg.setAttribute('aria-label', `Score after each take: ${scores.join(', ')}`);
}

/* ---------- Start ---------- */
window.addEventListener('resize', () => {
  if (current === 'results') drawMini();
  else if (current === 'record' && !take) drawLive([], viewCenter);
  else if (current === 'drill' && !run && currentDrill) drawDrill([], -LEAD_IN);
  else if (current === 'progress' && state.history.length) drawChart(state.history.slice(-20));
});

const last = store.get('last', null);
if (store.get('onboarded', false)) {
  if (last && !last.error) { state.result = last; renderResults(last); }
  show('record');
}
