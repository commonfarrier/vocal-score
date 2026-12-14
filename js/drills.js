// Daily drills: target notes you sing along to, scored note by note. Pure functions.
import { noteName } from './pitch.js';

export const LEAD_IN = 2; // seconds: 1 s reference note, 1 s to breathe

export const DRILL_TYPES = {
  hold: { name: 'Long tones', skill: 'stability', how: 'Hold each note steady until its bar ends.' },
  steps: { name: 'Five-note scale', skill: 'accuracy', how: 'Step up and back down, one note at a time.' },
  leaps: { name: 'Jumps', skill: 'accuracy', how: 'Land each jump right on the note.' },
  climb: { name: 'Climb', skill: 'range', how: 'Each round starts one step higher.' },
};

const BY_SKILL = { accuracy: ['steps', 'leaps'], stability: ['hold'], range: ['climb'] };
const ALL = ['hold', 'steps', 'leaps', 'climb'];

/** Comfortable zone from the latest take, or a middle-of-the-road default. */
export function comfortZone(result) {
  if (!result?.range) return { low: 55, high: 67, fromTake: false };
  return { low: result.range.low, high: Math.max(result.range.high, result.range.low + 7), fromTake: true };
}

function seq(parts, gap = 0) {
  const notes = [];
  let t = 0;
  for (const [midi, dur] of parts) {
    if (midi != null) notes.push({ midi, start: t, end: t + dur });
    t += dur + gap;
  }
  return { notes, duration: t };
}

export function buildDrill(type, zone) {
  const base = Math.round(zone.low + (zone.high - zone.low) * 0.25);
  let built;
  if (type === 'hold') {
    built = seq([[base, 3], [null, 0.6], [base + 2, 3], [null, 0.6], [base + 4, 3]]);
  } else if (type === 'steps') {
    built = seq([0, 2, 4, 5, 7, 5, 4, 2, 0].map((s) => [base + s, 0.8]));
  } else if (type === 'leaps') {
    const big = zone.high - base >= 12 ? 12 : 7;
    built = seq([[0, 1.2], [5, 1.2], [0, 1.2], [7, 1.2], [0, 1.2], [big, 1.4], [0, 1.4]].map(([s, d]) => [base + s, d]), 0.15);
  } else {
    const parts = [];
    let root = base;
    for (let round = 0; round < 4 && root + 7 <= zone.high + 2; round++, root++) {
      for (const s of [0, 4, 7, 4, 0]) parts.push([root + s, 0.6]);
      parts.push([null, 0.5]);
    }
    built = seq(parts);
  }
  const { notes, duration } = built;
  return { type, ...DRILL_TYPES[type], notes, duration, low: Math.min(...notes.map((n) => n.midi)), high: Math.max(...notes.map((n) => n.midi)) };
}

/** Today's three drills: weakest skill first, rotating day to day. */
export function todaysDrills(weakest, dayIndex) {
  const primary = BY_SKILL[weakest] ?? BY_SKILL.accuracy;
  const first = primary[dayIndex % primary.length];
  const rest = ALL.filter((t) => t !== first);
  const second = rest[dayIndex % rest.length];
  const third = rest.filter((t) => t !== second)[(dayIndex + 1) % 2];
  return [first, second, third];
}

/**
 * frames: [{ t (seconds from drill start), midi|null }]
 * A frame counts as a hit within 50 cents of the target. Silence counts as a miss.
 */
export function scoreDrill(drill, frames) {
  const notes = drill.notes.map((n) => {
    const win = frames.filter((f) => f.t >= n.start + 0.15 && f.t <= n.end);
    if (!win.length) return { midi: n.midi, name: noteName(n.midi), hit: 0, cents: null };
    const voiced = win.filter((f) => f.midi != null);
    const hits = voiced.filter((f) => Math.abs(f.midi - n.midi) <= 0.5).length;
    const cents = voiced.length ? Math.round((voiced.reduce((a, f) => a + (f.midi - n.midi), 0) / voiced.length) * 100) : null;
    return { midi: n.midi, name: noteName(n.midi), hit: hits / win.length, cents };
  });
  const score = Math.round((notes.reduce((a, n) => a + n.hit, 0) / notes.length) * 100);
  const misses = notes.filter((n) => n.hit < 0.5 && n.cents != null);
  const sharp = misses.filter((n) => n.cents > 0).length;
  const flat = misses.length - sharp;
  let tip = 'Clean run. Try it again tomorrow to lock it in.';
  if (notes.every((n) => n.cents == null)) tip = 'We didn\'t hear you. Sing a little louder or move closer to the mic.';
  else if (score < 85 && flat > sharp) tip = 'You slipped under the notes. Lift your eyebrows and aim a hair higher.';
  else if (score < 85 && sharp > flat) tip = 'You pushed above the notes. Relax and let them land lower.';
  else if (score < 85) tip = 'Some notes started late. Breathe before each bar so you\'re ready when it arrives.';
  return { score, notes, tip };
}

export function drillSynthNotes(drill) {
  // For demo mode: the drill as a melody, with the lead-in as silence.
  const parts = [[null, LEAD_IN]];
  let t = 0;
  for (const n of drill.notes) {
    if (n.start > t) parts.push([null, n.start - t]);
    parts.push([n.midi, n.end - n.start]);
    t = n.end;
  }
  return parts;
}
