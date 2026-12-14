// Run with: node --test tests
import test from 'node:test';
import assert from 'node:assert/strict';
import { yin, freqToMidi, noteName, analyseSignal } from '../js/pitch.js';
import { scoreTake } from '../js/score.js';
import { synthMelody } from '../js/synth.js';

const SR = 44100;

test('YIN finds A3 on a harmonic-rich tone without octave errors', () => {
  for (const midi of [45, 57, 64, 72, 81]) {
    const sig = synthMelody(SR, [[midi, 0.2]], { vibrato: 0 });
    const p = yin(sig.subarray(2048, 4096), SR);
    assert.ok(p, `no pitch for ${midi}`);
    assert.ok(Math.abs(freqToMidi(p.freq) - midi) < 0.1, `${midi} -> ${freqToMidi(p.freq)}`);
  }
});

test('note names', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(57), 'A3');
  assert.equal(noteName(69.4), 'A4');
});

test('an in-tune take scores well', () => {
  const r = scoreTake(analyseSignal(synthMelody(SR), SR));
  assert.ok(!r.error, r.error);
  assert.ok(r.accuracy.score >= 90, `accuracy ${r.accuracy.score}`);
  assert.ok(r.stability.score >= 85, `stability ${r.stability.score}`);
  assert.equal(r.range.lowName, 'A3');
  assert.equal(r.range.highName, 'A4');
  assert.ok(r.overall >= 80, `overall ${r.overall}`);
});

test('a consistently flat singer is not punished (tuning offset)', () => {
  const notes = [[57, 1.2], [60, 1.0], [64, 1.4], [62, 1.0], [60, 1.2]].map(([m, d]) => [m - 0.3, d]);
  const r = scoreTake(analyseSignal(synthMelody(SR, notes), SR));
  assert.ok(!r.error);
  assert.ok(r.accuracy.score >= 90, `accuracy ${r.accuracy.score}`);
  assert.ok(Math.abs(r.tuningOffsetCents + 30) <= 3, `offset ${r.tuningOffsetCents}`);
});

test('an off-key take scores lower than an in-tune one', () => {
  const good = scoreTake(analyseSignal(synthMelody(SR), SR));
  const bad = scoreTake(analyseSignal(synthMelody(SR, undefined, { detune: 40, seed: 3 }), SR));
  assert.ok(bad.accuracy.score < good.accuracy.score - 15, `${bad.accuracy.score} vs ${good.accuracy.score}`);
});

test('a wobbly take loses stability', () => {
  const good = scoreTake(analyseSignal(synthMelody(SR), SR));
  const wobbly = scoreTake(analyseSignal(synthMelody(SR, undefined, { wobble: 35 }), SR));
  assert.ok(wobbly.stability.score < good.stability.score - 15, `${wobbly.stability.score} vs ${good.stability.score}`);
});

test('silence and very short takes are rejected with a reason', () => {
  assert.equal(scoreTake(analyseSignal(new Float32Array(SR * 5), SR)).error, 'too-short');
  assert.equal(scoreTake(analyseSignal(synthMelody(SR, [[60, 1.5]]), SR)).error, 'too-short');
});

test('range is not flagged as the weakness when the take spans an octave', async () => {
  const { weakestSkill } = await import('../js/score.js');
  const r = scoreTake(analyseSignal(synthMelody(SR, undefined, { detune: 20, seed: 5 }), SR));
  assert.equal(r.range.span, 12);
  assert.notEqual(weakestSkill(r), 'range');
  const narrow = scoreTake(analyseSignal(synthMelody(SR, [[60, 1], [62, 1], [64, 1], [62, 1], [60, 1]]), SR));
  assert.equal(weakestSkill(narrow), 'range');
});
