// Pitch detection (YIN) and note helpers. No DOM access, so it runs in Node tests too.

export const MIN_FREQ = 65;   // ~C2
export const MAX_FREQ = 1100; // ~C#6

/**
 * YIN fundamental-frequency estimate for one frame.
 * Returns { freq, clarity } or null when the frame has no clear pitch.
 */
export function yin(buf, sampleRate, threshold = 0.15) {
  const half = buf.length >> 1;
  const d = new Float32Array(half);
  const minTau = Math.max(2, Math.floor(sampleRate / MAX_FREQ));
  const maxTau = Math.min(half - 2, Math.ceil(sampleRate / MIN_FREQ));

  for (let tau = 1; tau <= maxTau + 1; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const diff = buf[i] - buf[i + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  // Cumulative mean normalised difference
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau + 1; tau++) {
    running += d[tau];
    d[tau] = running ? (d[tau] * tau) / running : 1;
  }

  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= maxTau && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  // Parabolic interpolation around the dip for sub-sample accuracy
  const x0 = d[tau - 1], x1 = d[tau], x2 = d[tau + 1];
  const denom = x0 + x2 - 2 * x1;
  const refined = denom ? tau + (x0 - x2) / (2 * denom) : tau;
  return { freq: sampleRate / refined, clarity: 1 - x1 };
}

export function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

export const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);
export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(midi) {
  const m = Math.round(midi);
  return NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}
export const isBlackKey = (midi) => [1, 3, 6, 8, 10].includes(((Math.round(midi) % 12) + 12) % 12);

/**
 * Run YIN across a whole mono signal (e.g. a decoded file or test tone).
 * Returns frames: [{ t, midi|null, level }]
 */
export function analyseSignal(samples, sampleRate, { frameSize = 2048, hop = 512, gate = 0.01 } = {}) {
  const frames = [];
  for (let start = 0; start + frameSize <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + frameSize);
    const level = rms(frame);
    let midi = null;
    if (level > gate) {
      const p = yin(frame, sampleRate);
      if (p && p.clarity > 0.8) midi = freqToMidi(p.freq);
    }
    frames.push({ t: start / sampleRate, midi, level });
  }
  return frames;
}
