// PNG share cards, drawn directly on a canvas (no screenshot library).
const CARD_W = 1080;
const CARD_H = 1350;
// A story is the same card on a taller sheet. Apps cover the top and the bottom of a story
// with their own buttons, so only squares of the board stand there.
const STORY_H = 1920;
const CARD_FORMATS = ['post', 'story'];
let cardStory = false;
try { cardStory = localStorage.getItem('lda-card-format') === 'story'; } catch {}
const formatSwitch = () =>
  `<div class="seg card-format" role="group" aria-label="${esc(t('card.format'))}">${CARD_FORMATS.map((f) => `<button type="button" data-format="${f}" aria-pressed="${(f === 'story') === cardStory}">${t('card.format.' + f)}</button>`).join('')}</div>`;
function bindFormat(root, redraw) {
  const buttons = root.querySelectorAll('[data-format]');
  buttons.forEach((button) => {
    button.onclick = () => {
      cardStory = button.dataset.format === 'story';
      try { localStorage.setItem('lda-card-format', button.dataset.format); } catch {}
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      redraw();
    };
  });
}
function storyBoard(ctx) {
  const size = CARD_W / 8;
  ctx.fillStyle = [cssColor('--yellow'), cssColor('--pink')].includes(ink.bg) ? ink.box : ink.track; // on coloured paper the light square, as in the menu
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 8; col++)
      if ((row + col) % 2) for (const y of [row * size, STORY_H - (row + 1) * size]) ctx.fillRect(col * size, y, size, size);
}

const cardFont = (ctx, weight, size, display) =>
  (ctx.font = `${display ? 800 : weight} ${size}px 'Fira Sans', system-ui, sans-serif`);

// The exported card uses the theme the person is looking at.
const CARD_THEMES = {
  dark: { bg: '#11175c', box: '#1b2272', track: '#2d3696', text: '#f3f4ff', strong: '#ffffff', soft: '#d9ddfb', muted: '#b9c0f2', faint: '#99a2e6', label: '#c9cff7', gold: '#ffe14d', goldText: '#ffe14d', chip: '#283190', chipText: '#ffe14d', rival: '#ff9db6' },
  light: { bg: '#ffffff', box: '#f3f4fd', track: '#dfe3f9', text: '#11175c', strong: '#11175c', soft: '#3b4186', muted: '#525b9b', faint: '#6a73b0', label: '#3f4790', gold: '#2433c0', goldText: '#2433c0', chip: '#e4e7fa', chipText: '#2433c0', rival: '#c42e64' },
};
// The copies of a scoresheet: some cards are printed on yellow, pink or white, in ink.
const paper = (bg) => ({ bg, box: '#ffffff80', track: '#11175c2e', text: '#11175c', strong: '#11175c', soft: '#11175c', muted: '#3b4186', faint: '#3b4186', label: '#3b4186', gold: '#11175c', goldText: '#11175c', chip: '#ffffff80', chipText: '#3b4186', rival: '#11175c' });
const CARD_PAPER = { yellow: paper('#ffe14d'), pink: paper('#ffb3c7'), white: paper('#ffffff') };
const CARD_GROUND = { poster: 'yellow', sheet: 'pink', versus: 'yellow', openings: 'yellow', results: 'white', style: 'yellow', streak: 'pink' };
let ink = CARD_THEMES.dark;
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function cardInk(ground) {
  const light = document.documentElement.dataset.theme === 'light';
  if (!document.documentElement.dataset.palette) return CARD_PAPER[ground] || CARD_THEMES[light ? 'light' : 'dark'];
  const [deep, soft] = [cssColor('--ink'), cssColor('--ink-soft')];
  if (ground) {
    const bg = ground === 'white' ? '#ffffff' : cssColor('--' + ground);
    return { bg, box: '#ffffff80', track: deep + '2e', text: deep, strong: deep, soft: deep, muted: soft, faint: soft, label: soft, gold: deep, goldText: deep, chip: '#ffffff80', chipText: soft, rival: deep };
  }
  const text = cssColor('--text'),
    muted = cssColor('--muted'),
    accent = cssColor('--accent');
  return { bg: cssColor('--bg'), box: cssColor('--card'), track: cssColor('--track'), text, strong: light ? deep : '#ffffff', soft: text, muted, faint: muted, label: muted, gold: accent, goldText: accent, chip: cssColor('--raised'), chipText: accent, rival: cssColor('--rival') };
}

// Text is never cut off silently: it shrinks first and is shortened only as a last resort.
function cardText(ctx, value, x, y, { size = 32, weight = 400, color = ink.text, align = 'left', max, display } = {}) {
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

// A short name: one line, or two lines of the same size around the same middle.
function cardWords(ctx, value, x, y, { size, weight = 400, display, max, ...style }) {
  const words = String(value).replace(/ — /g, '\u00a0— ').split(' ');
  cardFont(ctx, weight, size, display);
  if (words.length < 2 || ctx.measureText(value).width <= max) return cardText(ctx, value, x, y, { size, weight, display, max, ...style });
  const longest = (at) => Math.max(ctx.measureText(words.slice(0, at).join(' ')).width, ctx.measureText(words.slice(at).join(' ')).width);
  const at = words.slice(1).map((_, i) => i + 1).sort((a, b) => longest(a) - longest(b))[0];
  [words.slice(0, at), words.slice(at)].forEach((line, i) =>
    cardText(ctx, line.join(' '), x, y + (i ? 0.52 : -0.52) * size, { size, weight, display, max, ...style }));
}

function cardBox(ctx, x, y, w, h, color = ink.box) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

// The player's piece (field.js), standing on ``bottom``. Returns where its levels are.
function cardPiece(ctx, { metrics, n }, cx, bottom, height, color = ink.text) {
  const shape = pieceCells(metrics, Math.max(120, Math.min(600, n))),
    pitch = height / shape.rows,
    top = bottom - height;
  cx = Math.max(cx, 72 + (shape.half + 0.5) * pitch); // the foot keeps to the margin
  ctx.fillStyle = color;
  for (const [col, row] of shape.cells) ctx.fillRect(cx + (col - 0.5) * pitch, top + row * pitch, pitch * 0.86, pitch * 0.86);
  return shape.levels.map((l) => ({ ...l, x: cx + l.r * height * shape.scale + pitch, at: top + l.y * height * shape.scale }));
}
// The scores beside the piece, each on the level that it shapes.
function cardLevels(ctx, levels, x, max) {
  for (const level of levels) {
    ctx.fillStyle = ink.muted;
    ctx.fillRect(level.x + 6, level.at - 1.5, x - level.x - 22, 3);
    cardText(ctx, num(Math.round(level.value)), x, level.at + 20, { size: 60, display: true });
    cardWords(ctx, t('metric.' + level.key), x + 122, level.at + 12, { size: 34, weight: 700, max: max - 30 });
  }
}

// The site address goes on every picture: someone who sees it can try it.
const CARD_SITE = 'chesspixels.com';
function cardFooter(ctx, spec) {
  ctx.fillStyle = ink.track;
  ctx.fillRect(72, CARD_H - 150, 936, 2);
  cardText(ctx, spec.note, 72, CARD_H - 106, { size: 24, color: ink.faint, max: 936 });
  cardText(ctx, 'ChessPixels', 72, CARD_H - 54, { size: 28, weight: 800, color: ink.goldText });
  cardText(ctx, CARD_SITE, 1008, CARD_H - 54, { size: 24, weight: 400, color: ink.muted, align: 'right', max: 560 });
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
    if (value != null && i < (value > 0 ? Math.max(1, Math.round(value / 10)) : 0)) ctx.fillRect(at, y, size, h);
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

// spec: {kicker, title, subtitle, hero, stats, banner, note}, {…, bars}, {…, duel} or {…, scene} (story.js)
function drawCard(spec) {
  const canvas = document.createElement('canvas');
  const scale = spec.scale || 1;
  canvas.width = CARD_W * scale;
  canvas.height = (spec.story ? STORY_H : CARD_H) * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ink = cardInk(CARD_GROUND[spec.scene]);
  ctx.fillStyle = ink.bg;
  ctx.fillRect(0, 0, CARD_W, STORY_H);
  if (spec.story) ctx.translate(0, (STORY_H - CARD_H) / 2);
  const finish = () => {
    if (spec.story) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      storyBoard(ctx);
    }
    return canvas;
  };
  if (spec.scene) {
    SCENES[spec.scene](ctx, spec);
    return finish();
  }
  if (spec.duel) {
    drawDuel(ctx, spec);
    cardFooter(ctx, spec);
    return finish();
  }
  if (spec.bars) {
    drawBars(ctx, spec);
    cardFooter(ctx, spec);
    return finish();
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
  ctx.font = `400 ${size}px 'Fira Sans', sans-serif`;
  const out = [''];
  for (const word of String(value).split(' ')) {
    const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
    if (ctx.measureText(next).width > max && out.at(-1) && out.length < lines) out.push(word);
    else out[out.length - 1] = next;
  }
  out.forEach((line, i) => cardText(ctx, line, x, y + i * size * leading, { size, weight: 400, color, max }));
  return y + out.length * size * leading;
}

// A username is never shortened: it shrinks a little, then takes a second line.
function cardName(ctx, name, x, y, align, max) {
  const fits = (lines, size) => (cardFont(ctx, 700, size, true), lines.every((line) => ctx.measureText(line).width <= max));
  let lines = [name],
    size = 58;
  while (size > 40 && !fits(lines, size)) size -= 2;
  if (!fits(lines, size)) {
    // Break after a hyphen or an underscore if there is one near the middle.
    const middle = name.length / 2,
      marks = [...name].map((c, i) => (/[-_]/.test(c) ? i + 1 : 0)).filter((at) => at > name.length * 0.25 && at < name.length * 0.8);
    const at = marks.sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle))[0] || Math.ceil(middle);
    lines = [name.slice(0, at), name.slice(at)];
    size = 48;
    while (size > 16 && !fits(lines, size)) size -= 2;
  }
  lines.forEach((line, i) => cardText(ctx, line, x, y + (i - (lines.length - 1) / 2) * size * 1.12 + size * 0.35, { size, display: true, align }));
}

// Chess Rivalry: names, ratings, types, the five style bars back to back, their own score.
// Nothing is smaller than 26 px of 1080, so it can be read on a phone.
function drawDuel(ctx, spec) {
  const sides = [
    { x: 72, align: 'left', color: ink.goldText, fill: ink.gold },
    { x: 1008, align: 'right', color: ink.rival, fill: ink.rival },
  ];
  cardText(ctx, spec.kicker, 540, 92, { size: 44, display: true, color: ink.goldText, align: 'center', max: 936 });
  sides.forEach(({ x, align, color }, i) => {
    cardName(ctx, spec.names[i], x, 200, align, 385);
    cardText(ctx, spec.ratings[i], x, 372, { size: 118, display: true, color, align, max: 400 });
    if (spec.types[i]) cardText(ctx, spec.types[i], x, 434, { size: 34, weight: 800, color: ink.text, align, max: 456 });
  });
  cardText(ctx, 'VS', 540, 218, { size: 40, display: true, color: ink.goldText, align: 'center' });
  cardText(ctx, spec.speed, 540, 350, { size: 30, weight: 800, color: ink.muted, align: 'center', max: 200 });

  const top = 474,
    drawn = spec.style.filter(([, a, b]) => a != null || b != null),
    extra = spec.findings.filter((f) => f.kind !== 'style').map((f) => [f.left[0], f.title, f.right[0]]),
    bottom = spec.meet || (drawn.length && extra.length) ? 1018 : 1176;
  cardBox(ctx, 72, top, 936, bottom - top);
  if (drawn.length) {
    cardText(ctx, spec.styleTitle, 540, top + 50, { size: 28, color: ink.muted, align: 'center', max: 860 });
    const step = (bottom - top - 84) / drawn.length;
    drawn.forEach(([label, a, b, holds], row) => {
      const y = top + 84 + row * step + step * 0.3,
        clear = holds && Math.abs(a - b) >= 15;
      cardText(ctx, label, 540, y - 4, { size: 30, weight: clear ? 800 : 500, color: clear ? ink.strong : ink.label, align: 'center', max: 620 });
      [a, b].forEach((value, i) => {
        const width = 312,
          part = ((value ?? 0) / 100) * width;
        ctx.fillStyle = ink.track;
        ctx.fillRect(i ? 544 : 536 - width, y + 14, width, 24);
        ctx.fillStyle = sides[i].fill;
        ctx.fillRect(i ? 544 : 536 - part, y + 14, part, 24);
        cardText(ctx, value == null ? '—' : num(Math.round(value)), i ? 976 : 104, y + 40, { size: 50, display: true, color: sides[i].color, align: sides[i].align, max: 110 });
      });
    });
  } else cardRows(ctx, [...spec.records, ...extra], top, bottom);

  if (spec.meet) {
    cardBox(ctx, 72, 1038, 936, 138);
    cardText(ctx, spec.meet.title, 104, 1098, { size: 36, weight: 800, max: 480 });
    cardText(ctx, spec.meet.text, 104, 1144, { size: 27, color: ink.muted, max: 500 });
    // Gold : blue, in the order of the names above.
    const [left, right] = spec.meet.score;
    cardText(ctx, right, 976, 1132, { size: 78, display: true, color: ink.rival, align: 'right', max: 160 });
    const edge = 976 - ctx.measureText(right).width;
    cardText(ctx, ':', edge - 24, 1126, { size: 66, display: true, color: ink.muted, align: 'center' });
    cardText(ctx, left, edge - 48, 1132, { size: 78, display: true, color: ink.goldText, align: 'right', max: 160 });
  } else if (bottom === 1018) {
    cardBox(ctx, 72, 1038, 936, 138);
    cardRows(ctx, extra.slice(0, 2), 1038, 1176);
  }
}

// Left value, what it is, right value.
function cardRows(ctx, rows, top, bottom) {
  const step = Math.min(120, (bottom - top) / rows.length),
    start = (top + bottom - step * rows.length) / 2;
  rows.forEach(([left, label, right], i) => {
    const y = start + step * (i + 0.5) + 13;
    cardText(ctx, left, 104, y, { size: 42, display: true, color: ink.goldText, max: 180 });
    cardText(ctx, label, 540, y - 2, { size: 28, color: ink.label, align: 'center', max: 520 });
    cardText(ctx, right, 976, y, { size: 42, display: true, color: ink.rival, align: 'right', max: 180 });
  });
}

// The canvas does not trigger web font downloads itself: request the needed subsets first.
async function cardFonts(spec) {
  const sample = JSON.stringify(spec) + t('card.noData') + CARD_SITE + 'ChessPixels';
  await Promise.allSettled(
    ["400 32px 'Fira Sans'", "700 32px 'Fira Sans'", "800 32px 'Fira Sans'"].map((font) => document.fonts?.load(font, sample)),
  );
}

async function cardBlob(spec) {
  await cardFonts(spec);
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
      link.download = spec.story ? filename.replace(/\.png$/, '-story.png') : filename;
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
