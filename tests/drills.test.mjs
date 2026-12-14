import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseSignal } from '../js/pitch.js';
import { synthMelody } from '../js/synth.js';
import { buildDrill, scoreDrill, todaysDrills, drillSynthNotes, comfortZone, LEAD_IN } from '../js/drills.js';
import { streak, lastWeek, trend } from '../js/progress.js';

const SR = 44100;
const zone = comfortZone({ range: { low: 55, high: 69 } });

function sing(drill, opts) {
  const frames = analyseSignal(synthMelody(SR, drillSynthNotes(drill), opts), SR);
  return frames.map((f) => ({ t: f.t - LEAD_IN, midi: f.midi })).filter((f) => f.t >= 0);
}

test('every drill type builds notes inside a sensible range', () => {
  for (const type of ['hold', 'steps', 'leaps', 'climb']) {
    const d = buildDrill(type, zone);
    assert.ok(d.notes.length >= 3, type);
    assert.ok(d.high <= zone.high + 2, `${type} too high: ${d.high}`);
    assert.ok(d.duration > 4 && d.duration < 20, `${type} duration ${d.duration}`);
  }
});

test('singing the drill accurately scores high', () => {
  for (const type of ['hold', 'steps', 'leaps', 'climb']) {
    const d = buildDrill(type, zone);
    const r = scoreDrill(d, sing(d, { vibrato: 15 }));
    assert.ok(r.score >= 85, `${type}: ${r.score}`);
  }
});

test('singing a semitone flat scores low and gets the flat tip', () => {
  const d = buildDrill('steps', zone);
  const flat = { ...d, notes: d.notes.map((n) => ({ ...n, midi: n.midi + 1 })) };
  const r = scoreDrill(flat, sing(d, { vibrato: 0 }));
  assert.ok(r.score < 20, `score ${r.score}`);
  assert.match(r.tip, /under the notes/);
});

test('silence scores zero and says so', () => {
  const d = buildDrill('hold', zone);
  const frames = Array.from({ length: 800 }, (_, i) => ({ t: i * 0.0116, midi: null }));
  const r = scoreDrill(d, frames);
  assert.equal(r.score, 0);
  assert.match(r.tip, /didn't hear you/);
});

test('today\'s drills: three different drills, weakest skill first', () => {
  for (let day = 0; day < 6; day++) {
    const set = todaysDrills('stability', day);
    assert.equal(set[0], 'hold');
    assert.equal(new Set(set).size, 3);
  }
  assert.ok(['steps', 'leaps'].includes(todaysDrills('accuracy', 3)[0]));
});

test('streaks count consecutive days and survive until midnight', () => {
  const now = new Date(2026, 11, 14, 20).getTime();
  const day = 86400000;
  assert.equal(streak([now, now - day, now - 2 * day], now), 3);
  assert.equal(streak([now - day, now - 2 * day], now), 2);
  assert.equal(streak([now - 3 * day], now), 0);
  assert.equal(lastWeek([now], now).filter((d) => d.active).length, 1);
});

test('trend reports change since the first take and range gained', () => {
  const t = trend([{ overall: 68, low: 57, high: 69 }, { overall: 71, low: 55, high: 69 }, { overall: 74, low: 56, high: 71 }]);
  assert.equal(t.delta, 6);
  assert.equal(t.best, 74);
  assert.equal(t.rangeGain, 3);
});
