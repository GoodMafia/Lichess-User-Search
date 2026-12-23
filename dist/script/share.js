// PNG share cards, drawn directly on a canvas (no screenshot library).
const CARD_W = 1080;
const CARD_H = 1350;

const cardFont = (ctx, weight, size) => (ctx.font = `${weight} ${size}px Manrope, system-ui, sans-serif`);

// Text is never cut off silently: it shrinks first and is shortened only as a last resort.
function cardText(ctx, value, x, y, { size = 32, weight = 500, color = '#f5f5f5', align = 'left', max } = {}) {
  let text = String(value),
    fitted = size;
  cardFont(ctx, weight, fitted);
  while (max && fitted > size * 0.6 && ctx.measureText(text).width > max) cardFont(ctx, weight, --fitted);
  if (max && ctx.measureText(text).width > max) {
    while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
    text += '…';
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
}

// Up to two lines, the last one at `y`.
function cardNote(ctx, value, x, y, style) {
  cardFont(ctx, style.weight || 500, style.size);
  const lines = [''];
  for (const word of String(value).split(' ')) {
    const next = `${lines.at(-1)} ${word}`.trim();
    if (ctx.measureText(next).width > style.max && lines.length < 2) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  lines.forEach((line, i) => cardText(ctx, line, x, y - (lines.length - 1 - i) * style.size * 1.4, style));
}

function cardBox(ctx, x, y, w, h, color = '#191c21') {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 24);
  ctx.fill();
}

// A labelled 0–100 bar. Missing data keeps an empty, neutral track.
function cardMeter(ctx, y, value) {
  cardBox(ctx, 72, y, 936, 12, '#30343a');
  if (value == null) return;
  const fill = ctx.createLinearGradient(72, 0, 1008, 0);
  fill.addColorStop(0, '#b8891a');
  fill.addColorStop(1, '#d4af37');
  cardBox(ctx, 72, y, Math.max(12, 9.36 * value), 12, fill);
}

// The Chess DNA layout: player, archetype, then both metric groups.
function drawSections(ctx, spec) {
  cardText(ctx, spec.kicker.toLocaleUpperCase(locale()), 72, 82, { size: 24, weight: 800, color: '#d4af37', max: 936 });
  cardText(ctx, spec.overline, 72, 134, { size: 38, weight: 800, color: '#d6d7dc', max: 936 });
  cardText(ctx, spec.title, 72, 210, { size: 68, weight: 800, max: 936 });
  cardText(ctx, spec.subtitle, 72, 254, { size: 25, color: '#a7a9b1', max: 936 });
  cardFont(ctx, 800, 21);
  cardBox(ctx, 72, 274, Math.min(936, ctx.measureText(spec.badge).width + 40), 40, '#2e2815');
  cardText(ctx, spec.badge, 92, 301, { size: 21, weight: 800, color: '#f8dd8c', max: 896 });
  let y = 362;
  // The Simple card has three features only, drawn large.
  const big = spec.large;
  if (big) y = 450;
  for (const section of spec.sections) {
    cardText(ctx, section.title, 72, y, { size: 31, weight: 800, color: '#d4af37', max: 936 });
    y += big ? 90 : 46;
    for (const bar of section.bars) {
      cardText(ctx, bar.label, 72, y, { size: big ? 40 : 26, weight: 800, max: 480 });
      cardFont(ctx, 800, big ? 40 : 26);
      const after = Math.min(480, ctx.measureText(bar.label).width);
      cardText(ctx, bar.sub, 72 + after + 16, y, { size: 19, color: '#8b8e97', max: 200 });
      cardText(ctx, bar.text, 1008, y, { size: big ? 40 : 26, weight: 800, align: 'right', max: 340, color: bar.value === null ? '#8b8e97' : '#f5f5f5' });
      if (bar.value !== undefined) cardMeter(ctx, y + (big ? 26 : 14), bar.value);
      y += big ? 220 : 79;
    }
    y += 16;
  }
}

// spec: {kicker, title, subtitle, rows?, columns?, stats?, note} or {…, sections}
function drawCard(spec) {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  bg.addColorStop(0, '#2a220d');
  bg.addColorStop(0.45, '#111317');
  bg.addColorStop(1, '#0d0f12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  let y = 300;
  if (spec.sections) drawSections(ctx, spec);
  else {
    cardText(ctx, spec.kicker.toLocaleUpperCase(locale()), 72, 96, { size: 26, weight: 800, color: '#d4af37', max: 936 });
    cardText(ctx, spec.title, 72, 178, { size: 66, weight: 800, max: 936 });
    cardText(ctx, spec.subtitle, 72, 232, { size: 28, color: '#a7a9b1', max: 936 });
  }

  if (spec.columns) {
    cardText(ctx, spec.columns[0], 72, y, { size: 36, weight: 800, max: 340 });
    cardText(ctx, spec.columns[1], 1008, y, { size: 36, weight: 800, align: 'right', max: 340 });
    y += 36;
  }
  for (const [left, label, right] of spec.rows || []) {
    cardBox(ctx, 72, y, 936, 82);
    cardText(ctx, left, 108, y + 53, { size: 34, weight: 800, max: 270 });
    cardText(ctx, label, 540, y + 51, { size: 25, color: '#a7a9b1', align: 'center', max: 340 });
    cardText(ctx, right, 972, y + 53, { size: 34, weight: 800, align: 'right', max: 270 });
    y += 96;
  }
  if (spec.hero) {
    cardText(ctx, spec.hero[0], 72, 430, { size: 170, weight: 800, color: '#ffffff', max: 936 });
    cardText(ctx, spec.hero[1], 76, 484, { size: 36, weight: 800, color: '#d4af37', max: 930 });
    y = 510;
  }
  const stats = spec.stats || [];
  stats.forEach(([label, value], i) => {
    const x = 72 + (i % 2) * 478,
      top = y + 10 + Math.floor(i / 2) * 160;
    cardBox(ctx, x, top, 458, 142);
    cardText(ctx, label, x + 30, top + 46, { size: 26, color: '#bfc1c8', max: 398 });
    cardText(ctx, value, x + 30, top + 112, { size: 54, weight: 800, max: 398 });
  });
  if (spec.banner) {
    cardBox(ctx, 72, 1010, 936, 142, '#2e2815');
    cardText(ctx, spec.banner[0], 102, 1056, { size: 26, color: '#f8dd8c', max: 876 });
    cardText(ctx, spec.banner[1], 102, 1122, { size: 50, weight: 800, max: 876 });
  }

  cardNote(ctx, spec.note, 72, CARD_H - 96, { size: 22, color: '#8b8e97', max: 936 });
  cardText(ctx, 'Lichess Data Analyzer', 72, CARD_H - 54, { size: 26, weight: 800, color: '#d4af37' });
  cardText(ctx, t('card.disclaimer'), 1008, CARD_H - 54, { size: 22, color: '#8b8e97', align: 'right', max: 500 });
  return canvas;
}

async function cardBlob(spec) {
  // The canvas does not trigger web font downloads itself: request the needed subsets first.
  const sample = JSON.stringify(spec) + t('card.noData') + t('card.disclaimer') + 'Lichess Data Analyzer';
  await Promise.allSettled([500, 800].map((weight) => document.fonts?.load(`${weight} 32px Manrope`, sample)));
  return new Promise((resolve, reject) =>
    drawCard(spec).toBlob((b) => (b ? resolve(b) : reject(Error(t('share.failed')))), 'image/png'),
  );
}

const shareButtons = () =>
  `<div class="share-actions"><button type="button" class="primary" data-share="download">${t('share.download')}</button><button type="button" class="secondary" data-share="copy">${t('share.copy')}</button><button type="button" class="secondary" data-share="native" hidden>${t('share.share')}</button><span class="share-status" role="status"></span></div>`;

function bindShare(container, spec, filename) {
  const status = container.querySelector('.share-status');
  const native = container.querySelector('[data-share="native"]');
  const probe = new File([''], 'card.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [probe] })) native.hidden = false;
  if (!window.ClipboardItem) container.querySelector('[data-share="copy"]').hidden = true;
  const actions = {
    download: async () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await cardBlob(spec));
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      status.textContent = t('share.saved');
    },
    copy: async () => {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': cardBlob(spec) })]);
      status.textContent = t('share.copied');
    },
    native: async () => {
      const file = new File([await cardBlob(spec)], filename, { type: 'image/png' });
      await navigator.share({ files: [file], title: spec.title });
    },
  };
  container.querySelectorAll('[data-share]').forEach(
    (button) =>
      (button.onclick = () =>
        actions[button.dataset.share]().catch((error) => {
          if (error.name !== 'AbortError') status.textContent = t('share.blocked');
        })),
  );
}
