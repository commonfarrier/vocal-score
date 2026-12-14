// Turns pitch frames into a vocal score. Pure functions, no DOM.
import { noteName } from './pitch.js';

const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
};

export const MIN_VOICED_SECONDS = 3;
export const MIN_NOTE_SECONDS = 0.25;

// Rough voice-type bands by the median pitch you sang at (MIDI numbers).
const VOICE_TYPES = [
  { max: 50, name: 'Bass' },      // below D3
  { max: 55, name: 'Baritone' },  // below G3
  { max: 59.5, name: 'Tenor' },   // up to B3
  { max: 64, name: 'Alto' },      // up to E4
  { max: 67, name: 'Mezzo' },     // up to G4
  { max: Infinity, name: 'Soprano' },
];

/** Median-filter voiced frames to remove single-frame glitches and octave jumps. */
function smooth(voiced, radius = 2) {
  return voiced.map((f, i) => {
    const win = [];
    for (let j = i - radius; j <= i + radius; j++) {
      const g = voiced[j];
      if (g && Math.abs(g.t - f.t) < 0.12) win.push(g.midi);
    }
    return { t: f.t, midi: median(win) };
  });
}

/** Overall tuning offset (in semitones) so singers who are consistently sharp/flat aren't punished. */
function tuningOffset(frames) {
  let s = 0, c = 0;
  for (const f of frames) {
    const a = 2 * Math.PI * (f.midi - Math.round(f.midi));
    s += Math.sin(a);
    c += Math.cos(a);
  }
  return Math.atan2(s, c) / (2 * Math.PI);
}

/** Split into held notes: runs that stay within ~¾ semitone without a gap. */
function segment(frames) {
  const notes = [];
  let cur = null;
  for (const f of frames) {
    const fits = cur && f.t - cur.end < 0.09 && Math.abs(f.midi - cur.anchor) < 0.75;
    if (fits) {
      cur.vals.push(f.midi);
      cur.times.push(f.t);
      cur.end = f.t;
      if (cur.vals.length <= 6) cur.anchor = median(cur.vals);
    } else {
      if (cur) notes.push(cur);
      cur = { start: f.t, end: f.t, anchor: f.midi, vals: [f.midi], times: [f.t] };
    }
  }
  if (cur) notes.push(cur);
  return notes.filter((n) => n.end - n.start >= MIN_NOTE_SECONDS);
}

/** Slow drift inside a note: spread of a ~150 ms moving average, in cents. Vibrato averages out. */
function drift(note) {
  const avg = note.vals.map((_, i) => {
    let sum = 0, n = 0;
    for (let j = 0; j < note.vals.length; j++) {
      if (Math.abs(note.times[j] - note.times[i]) <= 0.075) { sum += note.vals[j]; n++; }
    }
    return sum / n;
  });
  const mean = avg.reduce((a, b) => a + b, 0) / avg.length;
  const variance = avg.reduce((a, b) => a + (b - mean) ** 2, 0) / avg.length;
  return Math.sqrt(variance) * 100;
}

/**
 * frames: [{ t: seconds, midi: number|null }]
 * Returns a result object, or { error } with a code the UI explains.
 */
export function scoreTake(frames) {
  const voicedRaw = frames.filter((f) => f.midi != null);
  if (voicedRaw.length < 2) return { error: 'too-short', voicedSeconds: 0 };

  const dts = [];
  for (let i = 1; i < frames.length; i++) dts.push(frames[i].t - frames[i - 1].t);
  const frameDt = dts.length ? median(dts) : 0.0116;
  const voicedSeconds = voicedRaw.length * frameDt;
  if (voicedSeconds < MIN_VOICED_SECONDS) return { error: 'too-short', voicedSeconds };

  const voiced = smooth(voicedRaw);
  const offset = tuningOffset(voiced);
  const rel = voiced.map((f) => ({ t: f.t, midi: f.midi - offset }));

  const held = segment(rel);
  if (held.length < 2) return { error: 'no-notes', voicedSeconds };

  let weight = 0, centsSum = 0, driftSum = 0;
  const notes = held.map((n) => {
    const med = median(n.vals);
    const target = Math.round(med);
    const cents = (med - target) * 100;
    const dur = n.end - n.start;
    const dr = drift(n);
    weight += dur;
    centsSum += Math.abs(cents) * dur;
    driftSum += dr * dur;
    return { midi: target, name: noteName(target), start: n.start, end: n.end, cents: Math.round(cents), drift: Math.round(dr) };
  });

  const avgCents = centsSum / weight;
  const avgDrift = driftSum / weight;
  const pitches = rel.map((f) => f.midi);
  const low = Math.round(percentile(pitches, 5));
  const high = Math.round(percentile(pitches, 95));
  const span = Math.max(0, high - low);
  const center = median(pitches);

  const accuracy = Math.round(clamp(100 - avgCents * 1.6));
  const stability = Math.round(clamp(100 - avgDrift * 2.2));
  const range = Math.round(clamp((span / 19) * 100));
  const overall = Math.round(accuracy * 0.5 + stability * 0.3 + range * 0.2);

  const longest = notes.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const voiceType = VOICE_TYPES.find((v) => center < v.max).name;

  return {
    overall,
    accuracy: { score: accuracy, cents: Math.round(avgCents) },
    stability: { score: stability, cents: Math.round(avgDrift) },
    range: { score: range, low, high, span, lowName: noteName(low), highName: noteName(high) },
    voiceType,
    tuningOffsetCents: Math.round(offset * 100),
    notes,
    longestNote: { name: longest.name, seconds: +(longest.end - longest.start).toFixed(1) },
    voicedSeconds: +voicedSeconds.toFixed(1),
    trace: rel.map((f) => [+f.t.toFixed(3), +f.midi.toFixed(2)]),
  };
}

/** A chorus normally spans about an octave, so range is only a weakness when the take stayed narrower. */
export const NARROW_RANGE = 12;

/** Skills ranked weakest first. Range only counts when the take was narrow. */
export function rankSkills(result) {
  const skills = [['accuracy', result.accuracy.score], ['stability', result.stability.score]];
  if (result.range.span < NARROW_RANGE) skills.push(['range', result.range.score]);
  else skills.push(['range', Infinity]);
  return skills.sort((a, b) => a[1] - b[1]).map(([k]) => k);
}

export const weakestSkill = (result) => rankSkills(result)[0];

export function verdict(overall) {
  if (overall >= 90) return 'Studio-ready';
  if (overall >= 80) return 'Seriously good';
  if (overall >= 70) return 'Strong voice';
  if (overall >= 55) return 'Solid start';
  return 'Room to grow';
}
