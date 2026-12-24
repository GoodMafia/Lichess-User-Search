// PNG share cards, drawn directly on a canvas (no screenshot library).
const CARD_W = 1080;
const CARD_H = 1350;

const cardFont = (ctx, weight, size, display) =>
  (ctx.font = display ? `700 ${size}px Bitter, Georgia, serif` : `${weight} ${size}px Manrope, system-ui, sans-serif`);

// The exported card uses the theme the person is looking at.
const CARD_THEMES = {
  dark: { bg: '#000000', box: '#0e0e0f', track: '#323236', text: '#ededed', strong: '#ffffff', soft: '#d6d6d6', muted: '#a3a3a8', faint: '#8a8a90', label: '#c0c0c4', gold: '#d9a94a', goldText: '#d9a94a', chip: '#231c0c', chipText: '#eec877', rival: '#7fb0e0' },
  light: { bg: '#fbfbf9', box: '#ffffff', track: '#dddbd5', text: '#17181b', strong: '#17181b', soft: '#3c4048', muted: '#545964', faint: '#666b75', label: '#4a4f59', gold: '#d6a23f', goldText: '#755200', chip: '#f6e9c9', chipText: '#5c4000', rival: '#2b64a0' },
};
let ink = CARD_THEMES.dark;

// Text is never cut off silently: it shrinks first and is shortened only as a last resort.
function cardText(ctx, value, x, y, { size = 32, weight = 500, color = ink.text, align = 'left', max, display } = {}) {
  let text = String(value),
    fitted = size;
  cardFont(ctx, weight, fitted, display);
  while (max && fitted > size * 0.6 && ctx.measureText(text).width > max) cardFont(ctx, weight, --fitted, display);
  if (max && ctx.measureText(text).width > max) {
    while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
    text += '…';
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
}

function cardBox(ctx, x, y, w, h, color = ink.box) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 24);
  ctx.fill();
}

// The site address goes on every picture: someone who sees it can try it.
const CARD_SITE = 'goodmafia.github.io/Lichess-User-Search';
function cardFooter(ctx, spec) {
  ctx.fillStyle = ink.track;
  ctx.fillRect(72, CARD_H - 150, 936, 2);
  cardText(ctx, spec.note, 72, CARD_H - 106, { size: 24, color: ink.faint, max: 936 });
  cardText(ctx, 'Lichess Data Analyzer', 72, CARD_H - 54, { size: 28, weight: 800, color: ink.goldText });
  cardText(ctx, CARD_SITE, 1008, CARD_H - 54, { size: 24, weight: 500, color: ink.muted, align: 'right', max: 560 });
}

// Ten squares, filled to the value. Missing data keeps the empty squares.
function cardMeter(ctx, x, y, w, h, value, color = ink.gold) {
  const gap = 6,
    size = (w - 9 * gap) / 10;
  for (let i = 0; i < 10; i++) {
    const at = x + i * (size + gap);
    ctx.fillStyle = ink.track;
    ctx.fillRect(at, y, size, h);
    ctx.fillStyle = color;
    ctx.fillRect(at, y, size * (value == null ? 0 : Math.max(0, Math.min(1, value / 10 - i))), h);
  }
}

// Chess DNA: the player, the type, and the same five bars as on the page.
function drawBars(ctx, spec) {
  cardText(ctx, spec.overline, 72, 118, { size: 40, weight: 800, max: 620 });
  cardText(ctx, spec.kicker, 1008, 118, { size: 28, weight: 800, color: ink.goldText, align: 'right', max: 300 });
  cardText(ctx, spec.title, 72, 236, { size: 88, display: true, color: ink.goldText, max: 936 });
  let y = cardLines(ctx, spec.text, 72, 300, { size: 34, color: ink.soft, lines: 2 });
  y = Math.max(y, 330) + 70;
  const step = Math.min(142, (CARD_H - 210 - y) / spec.bars.length);
  for (const bar of spec.bars) {
    cardText(ctx, bar.label, 72, y, { size: 34, weight: 800, max: 700 });
    cardText(ctx, bar.text, 1008, y, { size: 44, display: true, align: 'right', max: 230, color: bar.value == null ? ink.faint : ink.text });
    cardMeter(ctx, 72, y + 22, 936, 30, bar.value);
    y += step;
  }
  cardText(ctx, spec.subtitle, 72, CARD_H - 176, { size: 24, color: ink.muted, max: 936 });
}

// spec: {kicker, title, subtitle, hero, stats, banner, note}, {…, bars} or {…, duel}
function drawCard(spec) {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  ink = CARD_THEMES[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
  ctx.fillStyle = ink.bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  // A rank of the board along the top edge ties the card to the site.
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = i % 2 ? ink.gold : ink.track;
    ctx.fillRect(i * 60, 0, 60, 14);
  }

  if (spec.duel) {
    drawDuel(ctx, spec);
    cardFooter(ctx, spec);
    return canvas;
  }
  if (spec.bars) {
    drawBars(ctx, spec);
    cardFooter(ctx, spec);
    return canvas;
  }
  cardText(ctx, spec.player, 72, 118, { size: 40, weight: 800, max: 600 });
  cardText(ctx, spec.kicker, 1008, 118, { size: 28, weight: 800, color: ink.goldText, align: 'right', max: 320 });
  cardText(ctx, spec.hero[0], 72, 318, { size: 190, display: true, color: ink.goldText, max: 936 });
  cardText(ctx, spec.hero[1], 76, 380, { size: 40, weight: 800, max: 930 });
  cardText(ctx, spec.subtitle, 76, 426, { size: 28, color: ink.muted, max: 930 });
  spec.stats.forEach(([label, value], i) => {
    const x = 72 + (i % 2) * 478,
      top = 474 + Math.floor(i / 2) * 164;
    cardBox(ctx, x, top, 458, 144);
    cardText(ctx, label, x + 30, top + 48, { size: 26, color: ink.label, max: 398 });
    cardText(ctx, value, x + 30, top + 112, { size: 48, display: true, max: 398 });
  });
  if (spec.banner) {
    cardBox(ctx, 72, 986, 936, 150, ink.chip);
    cardText(ctx, spec.banner[0], 102, 1036, { size: 26, color: ink.chipText, max: 876 });
    cardText(ctx, spec.banner[1], 102, 1102, { size: 50, display: true, max: 876 });
  }
  cardFooter(ctx, spec);
  return canvas;
}

// Text over several lines, at most `lines`; the last one is shortened if needed.
function cardLines(ctx, value, x, y, { size = 26, color = ink.text, max = 936, lines = 2, leading = 1.35 } = {}) {
  ctx.font = `500 ${size}px Manrope, sans-serif`;
  const out = [''];
  for (const word of String(value).split(' ')) {
    const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
    if (ctx.measureText(next).width > max && out.at(-1) && out.length < lines) out.push(word);
    else out[out.length - 1] = next;
  }
  out.forEach((line, i) => cardText(ctx, line, x, y + i * size * leading, { size, weight: 500, color, max }));
  return y + out.length * size * leading;
}

// Two players face to face: ratings, how their styles differ, what stands out.
function drawDuel(ctx, spec) {
  cardText(ctx, spec.kicker.toLocaleUpperCase(locale()), 72, 90, { size: 26, weight: 800, color: ink.goldText, max: 936 });
  cardText(ctx, spec.subtitle, 72, 130, { size: 24, color: ink.muted, max: 936 });
  cardText(ctx, spec.names[0], 72, 214, { size: 50, display: true, max: 420 });
  cardText(ctx, spec.names[1], 1008, 214, { size: 50, display: true, align: 'right', max: 420 });
  cardText(ctx, 'VS', 540, 260, { size: 30, weight: 800, color: ink.faint, align: 'center' });
  cardText(ctx, spec.rating[0], 72, 306, { size: 84, display: true, color: ink.goldText });
  cardText(ctx, spec.rating[1], 1008, 306, { size: 84, display: true, color: ink.rival, align: 'right' });
  cardText(ctx, spec.ratingLabel, 540, 306, { size: 22, color: ink.muted, align: 'center', max: 380 });
  let y = 350;
  for (const [left, label, right] of spec.rows) {
    cardBox(ctx, 72, y, 936, 66);
    cardText(ctx, left, 104, y + 43, { size: 30, weight: 800, max: 220 });
    cardText(ctx, label, 540, y + 42, { size: 24, color: ink.muted, align: 'center', max: 440 });
    cardText(ctx, right, 976, y + 43, { size: 30, weight: 800, align: 'right', max: 220 });
    y += 76;
  }
  y += 22;
  for (const [label, a, b] of spec.style) {
    cardText(ctx, label, 540, y + 14, { size: 23, color: ink.label, align: 'center', max: 500 });
    cardText(ctx, a == null ? '—' : num(Math.round(a)), 72, y + 44, { size: 30, weight: 800, color: ink.goldText });
    cardText(ctx, b == null ? '—' : num(Math.round(b)), 1008, y + 44, { size: 30, weight: 800, color: ink.rival, align: 'right' });
    cardMeter(ctx, 150, y + 24, 780, 12, a);
    cardMeter(ctx, 150, y + 40, 780, 12, b, ink.rival);
    y += 74;
  }
  y += 30;
  for (const [left, label, right] of spec.top) {
    cardText(ctx, label, 540, y, { size: 22, color: ink.muted, align: 'center', max: 936 });
    cardText(ctx, left, 72, y + 34, { size: 25, weight: 800, max: 450 });
    cardText(ctx, right, 1008, y + 34, { size: 25, weight: 800, align: 'right', max: 450 });
    y += 74;
  }
  y += 12;
  for (const f of spec.findings) {
    if (y > 1120) break;
    cardText(ctx, f.label, 72, y, { size: 22, weight: 800, color: ink.goldText, max: 936 });
    y = cardLines(ctx, f.text, 72, y + 32, { size: 24 }) + 18;
  }
}

async function cardBlob(spec) {
  // The canvas does not trigger web font downloads itself: request the needed subsets first.
  const sample = JSON.stringify(spec) + t('card.noData') + CARD_SITE + 'Lichess Data Analyzer';
  await Promise.allSettled(
    ['500 32px Manrope', '800 32px Manrope', '700 32px Bitter'].map((font) => document.fonts?.load(font, sample)),
  );
  return new Promise((resolve, reject) =>
    drawCard(spec).toBlob((b) => (b ? resolve(b) : reject(Error(t('share.failed')))), 'image/png'),
  );
}

// ``copy`` is left out where a link already does the sharing.
const shareButtons = (kind = 'primary', copy = true) =>
  `<div class="share-actions"><button type="button" class="${kind}" data-share="download">${t('share.download')}</button>${copy ? `<button type="button" class="secondary" data-share="copy">${t('share.copy')}</button><button type="button" class="secondary" data-share="native" hidden>${t('share.share')}</button>` : ''}<span class="share-status" role="status"></span></div>`;

function bindShare(container, spec, filename) {
  const status = container.querySelector('.share-status');
  const native = container.querySelector('[data-share="native"]'),
    copy = container.querySelector('[data-share="copy"]');
  const probe = new File([''], 'card.png', { type: 'image/png' });
  // A phone shares the picture, a computer copies it: never both for the same purpose.
  if (native && touchShare() && navigator.canShare?.({ files: [probe] })) native.hidden = false;
  if (copy) copy.hidden = !window.ClipboardItem || !native.hidden;
  const actions = {
    download: async () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await cardBlob(spec));
      link.download = filename;
      link.click();
      if (spec.event) track(spec.event);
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
