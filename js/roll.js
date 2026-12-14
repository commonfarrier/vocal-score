// Piano-roll drawing: lanes for every semitone, the voice as a line on top.
import { isBlackKey, noteName } from './pitch.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const palette = () => ({
  paper: css('--paper'), lane: css('--paper-2'), line: css('--line'), surface: css('--surface'),
  ink: css('--ink'), muted: css('--muted'), teal: css('--teal'), tangerine: css('--tangerine'),
});

export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: width, h: height };
}

/** Lanes between lo..hi (MIDI), drawn inside the box. Returns a midi→y mapper. */
export function drawLanes(ctx, box, lo, hi, colors, { gutter = 0, labels = false, font = '500 11px "IBM Plex Mono", monospace' } = {}) {
  const lanes = hi - lo + 1;
  const laneH = box.h / lanes;
  const y = (midi) => box.y + (hi - midi + 0.5) * laneH;
  ctx.fillStyle = colors.surface;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  for (let m = lo; m <= hi; m++) {
    const top = box.y + (hi - m) * laneH;
    if (isBlackKey(m)) {
      ctx.fillStyle = colors.lane;
      ctx.fillRect(box.x + gutter, top, box.w - gutter, laneH);
    }
    if (m % 12 === 0) {
      ctx.fillStyle = colors.line;
      ctx.fillRect(box.x + gutter, top + laneH - 1, box.w - gutter, 1);
      if (labels) {
        ctx.fillStyle = colors.muted;
        ctx.font = font;
        ctx.textBaseline = 'middle';
        ctx.fillText(noteName(m), box.x + 8, top + laneH / 2);
      }
    }
  }
  if (gutter) {
    ctx.fillStyle = colors.line;
    ctx.fillRect(box.x + gutter - 1, box.y, 1, box.h);
  }
  return { y, laneH };
}

/**
 * Draw [t, midi] points. Teal when within ±25 cents of a note (after tuning offset), tangerine otherwise.
 * Breaks the line on silences and big jumps.
 */
export function drawTrace(ctx, pts, x, y, colors, { width = 3, offset = 0 } = {}) {
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const [t0, m0] = pts[i - 1];
    const [t1, m1] = pts[i];
    if (t1 - t0 > 0.12 || Math.abs(m1 - m0) > 2.5) continue;
    // Colour by the local average so vibrato doesn't flicker between colours
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - 4); j <= Math.min(pts.length - 1, i + 4); j++) {
      if (Math.abs(pts[j][0] - t1) <= 0.1) { sum += pts[j][1]; n++; }
    }
    const rel = sum / n - offset;
    const inTune = Math.abs(rel - Math.round(rel)) <= 0.25;
    ctx.strokeStyle = inTune ? colors.teal : colors.tangerine;
    ctx.beginPath();
    ctx.moveTo(x(t0), y(m0));
    ctx.lineTo(x(t1), y(m1));
    ctx.stroke();
  }
}

/** Whole-take trace fitted to its own range (results + share card). */
export function drawTake(ctx, box, trace, colors, opts = {}) {
  if (!trace.length) return;
  const ms = trace.map((p) => p[1]);
  const lo = Math.floor(Math.min(...ms)) - 2;
  const hi = Math.ceil(Math.max(...ms)) + 2;
  const { y } = drawLanes(ctx, box, lo, hi, colors, opts);
  const t0 = trace[0][0];
  const span = Math.max(0.001, trace[trace.length - 1][0] - t0);
  const pad = opts.pad ?? 12;
  const x = (t) => box.x + (opts.gutter || 0) + pad + ((t - t0) / span) * (box.w - (opts.gutter || 0) - pad * 2);
  drawTrace(ctx, trace, x, y, colors, { width: opts.width ?? 3 });
}
