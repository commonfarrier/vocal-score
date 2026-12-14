// The shareable score card: 1080×1350 (4:5), sized for feeds and stories.
import { palette, drawTake } from './roll.js';
import { verdict } from './score.js';

const W = 1080, H = 1350, M = 84;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export async function renderCard(result) {
  await Promise.all([
    document.fonts.load('900 100px "Big Shoulders Display"'),
    document.fonts.load('700 40px Figtree'),
    document.fonts.load('500 24px "IBM Plex Mono"'),
  ]).catch(() => {});

  const c = palette();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = c.paper;
  ctx.fillRect(0, 0, W, H);

  // Brand
  ctx.fillStyle = c.tangerine;
  ctx.beginPath(); ctx.arc(M + 14, M + 18, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = c.ink;
  ctx.font = '900 44px "Big Shoulders Display"';
  ctx.textBaseline = 'middle';
  ctx.fillText('VOCAL SCORE', M + 44, M + 20);

  // Score
  ctx.textBaseline = 'alphabetic';
  ctx.font = '900 420px "Big Shoulders Display"';
  const s = String(result.overall);
  ctx.fillText(s, M - 10, M + 420);
  const sw = ctx.measureText(s).width;
  ctx.fillStyle = c.muted;
  ctx.font = '900 72px "Big Shoulders Display"';
  ctx.fillText('/100', M + sw + 6, M + 420);

  ctx.fillStyle = '#00705C';
  ctx.font = '900 76px "Big Shoulders Display"';
  ctx.fillText(verdict(result.overall).toUpperCase(), M, M + 520);

  // Trace
  const box = { x: M, y: 690, w: W - M * 2, h: 330 };
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 24);
  ctx.clip();
  drawTake(ctx, box, result.trace, c, { width: 7, pad: 28 });
  ctx.restore();

  // Facts
  const facts = [
    ['VOICE TYPE', result.voiceType],
    ['RANGE', `${result.range.lowName}–${result.range.highName}`],
    ['ACCURACY', `${result.accuracy.score}`],
  ];
  const colW = (W - M * 2) / 3;
  facts.forEach(([label, value], i) => {
    const x = M + i * colW;
    ctx.fillStyle = c.muted;
    ctx.font = '500 24px "IBM Plex Mono"';
    ctx.fillText(label, x, 1100);
    ctx.fillStyle = c.ink;
    ctx.font = '700 54px Figtree';
    ctx.fillText(value, x, 1170);
  });

  ctx.fillStyle = c.line;
  ctx.fillRect(M, 1225, W - M * 2, 2);
  ctx.fillStyle = c.ink;
  ctx.font = '700 36px Figtree';
  ctx.fillText('Think you can beat it?', M, 1290);

  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Native share sheet with the image when the device supports it, otherwise a download. */
export async function shareCard(result) {
  const blob = await renderCard(result);
  const file = new File([blob], `vocal-score-${result.overall}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: `I scored ${result.overall}/100 on Vocal Score. Think you can beat it?` });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
