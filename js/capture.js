// Live pitch capture from the microphone, or from a synthetic singer in demo mode.
import { yin, rms, freqToMidi, midiToFreq } from './pitch.js';
import { synthMelody } from './synth.js';

let micStream = null;

export async function getMic() {
  if (micStream) return micStream;
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  return micStream;
}

export function micErrorMessage(err) {
  if (err.name === 'NotAllowedError') return 'Microphone access is blocked. Allow it in your browser\'s site settings, or use a recording instead.';
  if (err.name === 'NotFoundError') return 'No microphone found. Plug one in, or use a recording instead.';
  if (err.name === 'NotSupportedError') return 'This browser can\'t record audio. Open the app in Chrome or Safari, or use a recording instead.';
  return 'The microphone didn\'t start. Close other apps using it and try again.';
}

/**
 * Starts capturing. onFrame({ t, midi }) is called about 40 times a second.
 * demo: null for the mic, or { notes, opts } to synthesise a singer.
 * reference: optional MIDI note to play as a 1-second piano-ish tone at the start.
 */
export async function startCapture({ demo = null, reference = null, onFrame }) {
  const stream = demo ? null : await getMic();
  const ctx = new AudioContext();
  await ctx.resume();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  let src;
  if (demo) {
    const samples = synthMelody(ctx.sampleRate, demo.notes, demo.opts);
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

  if (reference != null) playTone(ctx, reference, 0.05, 0.9);

  const t0 = ctx.currentTime;
  const data = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    let midi = null;
    if (rms(data) > 0.008) {
      const p = yin(data, ctx.sampleRate);
      if (p && p.clarity > 0.8) midi = freqToMidi(p.freq);
    }
    onFrame({ t: ctx.currentTime - t0, midi });
  }, 23);

  return {
    ctx,
    now: () => ctx.currentTime - t0,
    stop() {
      clearInterval(timer);
      try { src.disconnect(); if (demo) src.stop(); } catch { /* already stopped */ }
      ctx.close();
    },
  };
}

/** A soft, bell-like reference tone. */
export function playTone(ctx, midi, at = 0, dur = 0.9) {
  const start = ctx.currentTime + at;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
  gain.connect(ctx.destination);
  for (const [mult, level] of [[1, 1], [2, 0.35], [3, 0.12]]) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = level;
    osc.frequency.value = midiToFreq(midi) * mult;
    osc.connect(g).connect(gain);
    osc.start(start);
    osc.stop(start + dur);
  }
}
