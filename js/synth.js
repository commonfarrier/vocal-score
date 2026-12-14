// A simple "sung" melody generator: harmonics, vibrato, optional detuning and wobble.
// Used by the tests and by the ?demo=1 mode (lets you try the app without a microphone).
import { midiToFreq } from './pitch.js';

export const DEMO_MELODY = [
  [57, 1.2], [60, 1.0], [64, 1.4], [62, 0.9], [60, 1.1], [null, 0.25],
  [64, 1.0], [67, 1.4], [69, 1.6], [67, 0.9], [64, 1.2], [null, 0.25],
  [62, 1.0], [60, 1.6],
];

/**
 * notes: [[midi|null, seconds], ...]
 * detune: max random cents off per note; wobble: slow drift depth in cents.
 */
export function synthMelody(sampleRate, notes = DEMO_MELODY, { detune = 0, wobble = 0, vibrato = 20, seed = 7 } = {}) {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const total = notes.reduce((a, [, d]) => a + d, 0);
  const out = new Float32Array(Math.ceil(total * sampleRate));
  let pos = 0, phase = 0;
  for (const [midi, dur] of notes) {
    const n = Math.floor(dur * sampleRate);
    const off = rand() * detune;
    const wobblePhase = Math.abs(rand()) * Math.PI;
    for (let i = 0; i < n && pos < out.length; i++, pos++) {
      if (midi == null) { out[pos] = 0; continue; }
      const t = i / sampleRate;
      const cents = off + vibrato * Math.sin(2 * Math.PI * 5.5 * t) + wobble * Math.sin(2 * Math.PI * 0.9 * t + wobblePhase);
      const f = midiToFreq(midi + cents / 100);
      phase += (2 * Math.PI * f) / sampleRate;
      const env = Math.min(1, i / (0.04 * sampleRate), (n - i) / (0.04 * sampleRate));
      out[pos] = 0.3 * env * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase) + 0.12 * Math.sin(4 * phase));
    }
  }
  return out;
}
