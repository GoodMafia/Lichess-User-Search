// Wrapped cards: six pictures of one period, each with its own layout. The page shows
// the very canvas that is downloaded, so a preview and its PNG cannot differ.
// Text is at least 40 of 1080 units (the footer aside), so it reads at gallery size.

const monthShort = (m) => new Date(`${m}-15T00:00:00`).toLocaleDateString(locale(), { month: 'short' }).replace('.', '').slice(0, 3);

function sceneHead(ctx, spec, color = ink.goldText, name = ink.text) {
  cardText(ctx, spec.player, 72, 116, { size: 46, weight: 800, color: name, max: 640 });
  cardText(ctx, t('tab.wrapped'), 1008, 116, { size: 40, weight: 800, color, align: 'right' });
  cardText(ctx, spec.title, 72, 214, { size: 76, display: true, color: name, max: 936 });
  cardText(ctx, spec.period, 72, 272, { size: 40, color, max: 936 });
}

function sceneFooter(ctx, spec, color = ink.faint, brand = ink.goldText) {
  cardText(ctx, spec.note, 72, CARD_H - 96, { size: 28, color, max: 936 });
  cardText(ctx, 'ChessPixels', 72, CARD_H - 46, { size: 30, weight: 800, color: brand });
  cardText(ctx, CARD_SITE, 1008, CARD_H - 46, { size: 28, color, align: 'right', max: 600 });
}

// A large value over its name.
function sceneFact(ctx, x, y, value, label, { max = 444, color = ink.text, soft = ink.label, size = 92 } = {}) {
  cardText(ctx, value, x, y, { size, display: true, color, max });
  cardText(ctx, label, x, y + 58, { size: 40, color: soft, max });
}

const SCENES = {
  // How much was played, month by month.
  games(ctx, spec) {
    sceneHead(ctx, spec);
    cardText(ctx, spec.total, 64, 590, { size: 330, display: true, color: ink.goldText, max: 950 });
    cardText(ctx, spec.totalLabel, 72, 668, { size: 56, weight: 800, max: 930 });
    spec.facts.forEach(([value, label], i) => sceneFact(ctx, 72 + i * 488, 800, value, label));
    const bars = spec.months,
      top = Math.max(1, ...bars.map((m) => m.n)),
      gap = 16,
      width = Math.min(150, (936 - gap * (bars.length - 1)) / bars.length);
    bars.forEach((m, i) => {
      const x = 72 + i * (width + gap),
        height = Math.max(8, (m.n / top) * 210);
      ctx.fillStyle = m.n === top ? ink.gold : ink.track;
      ctx.fillRect(x, 1150 - height, width, height);
      // Twelve names do not fit side by side: every second one is written.
      if (bars.length <= 8 || (bars.length - 1 - i) % 2 === 0) cardText(ctx, m.label, x + width / 2, 1202, { size: 36, color: ink.muted, align: 'center', max: width * 1.8 });
    });
    sceneFooter(ctx, spec);
  },
  // Points scored, how games ended, and the two colors as two squares of a board.
  results(ctx, spec) {
    sceneHead(ctx, spec);
    cardText(ctx, spec.score, 540, 505, { size: 230, display: true, color: ink.goldText, align: 'center', max: 940 });
    cardText(ctx, spec.scoreLabel, 540, 606, { size: 48, weight: 800, align: 'center', max: 900 });
    const total = spec.record.reduce((sum, [v]) => sum + v, 0) || 1,
      fills = [ink.gold, ink.track, ink.faint];
    let x = 72;
    spec.record.forEach(([v], i) => {
      const width = (v / total) * 936;
      ctx.fillStyle = fills[i];
      ctx.fillRect(x, 640, Math.max(0, width - 6), 46);
      x += width;
    });
    spec.record.forEach(([v, label], i) => {
      const at = [72, 540, 1008][i],
        align = ['left', 'center', 'right'][i];
      cardText(ctx, num(v), at, 782, { size: 80, display: true, align, max: 290 });
      cardText(ctx, label, at, 836, { size: 40, color: ink.label, align, max: 290 });
    });
    spec.colors.forEach(([value, label], i) => {
      const at = 72 + i * 478,
        light = i === 0;
      ctx.fillStyle = light ? '#ffffff' : cssColor('--ink');
      ctx.fillRect(at, 890, 458, 300);
      ctx.strokeStyle = ink.gold;
      ctx.lineWidth = 4;
      ctx.strokeRect(at + 2, 892, 454, 296);
      cardText(ctx, label, at + 229, 968, { size: 44, weight: 800, color: light ? cssColor('--ink') : '#ffffff', align: 'center', max: 420 });
      cardText(ctx, value, at + 229, 1120, { size: 120, display: true, color: light ? cssColor('--ink') : cssColor('--yellow'), align: 'center', max: 420 });
    });
    sceneFooter(ctx, spec);
  },
  // The opening met most often with each color.
  openings(ctx, spec) {
    sceneHead(ctx, spec);
    spec.sides.forEach((side, i) => {
      const top = 340 + i * 420;
      ctx.fillStyle = i ? cssColor('--ink') : '#ffffff';
      ctx.fillRect(72, top, 936, 390);
      const color = i ? '#ffffff' : cssColor('--ink'),
        soft = i ? cssColor('--yellow') : cssColor('--ink-soft');
      cardText(ctx, side.color, 116, top + 72, { size: 44, weight: 800, color: soft, max: 840 });
      if (!side.name) return cardText(ctx, spec.none, 116, top + 200, { size: 52, color, max: 850 });
      cardTitle(ctx, side.name, 116, top + 164, { max: 848, color, size: 92 });
      cardText(ctx, side.games, 116, top + 350, { size: 44, color: soft, max: 848 });
    });
    sceneFooter(ctx, spec);
  },
  // Chess DNA of the period: the type and the piece.
  style(ctx, spec) {
    sceneHead(ctx, { ...spec, title: spec.title });
    cardTitle(ctx, spec.type, 72, 392, { max: 936, color: ink.goldText, size: 100, lines: 1 });
    cardLevels(ctx, cardPiece(ctx, spec.piece, 300, 1196, 690), 610, 306);
    sceneFooter(ctx, spec);
  },
  // The longest run of wins, one square per game.
  streak(ctx, spec) {
    sceneHead(ctx, spec);
    cardText(ctx, spec.streak, 64, 590, { size: 340, display: true, color: ink.goldText, max: 950 });
    cardText(ctx, spec.streakLabel, 72, 668, { size: 56, weight: 800, max: 930 });
    cardText(ctx, spec.when, 72, 724, { size: 40, color: ink.muted, max: 930 });
    // The squares are as large as the place allows.
    const squares = Math.min(spec.run, 30),
      gap = 16;
    let size = 210,
      row = 1;
    do {
      size -= 2;
      row = Math.floor((936 + gap) / (size + gap));
    } while (squares && Math.ceil(squares / row) * (size + gap) > 262);
    for (let i = 0; i < squares; i++) {
      ctx.fillStyle = ink.gold;
      ctx.globalAlpha = 0.45 + (0.55 * (i + 1)) / squares;
      ctx.fillRect(72 + (i % row) * (size + gap), 766 + Math.floor(i / row) * (size + gap), size, size);
    }
    ctx.globalAlpha = 1;
    spec.facts.forEach(([value, label], i) => sceneFact(ctx, 72 + i * 488, 1130, value, label));
    sceneFooter(ctx, spec);
  },
  // Three games or people worth remembering.
  moments(ctx, spec) {
    sceneHead(ctx, spec);
    if (!spec.moments.length) cardText(ctx, spec.none, 72, 700, { size: 52, color: ink.muted, max: 936 });
    spec.moments.forEach(([label, value, detail], i) => {
      const top = 330 + i * 290;
      cardBox(ctx, 72, top, 936, 262);
      ctx.fillStyle = ink.gold;
      ctx.fillRect(72, top + 30, 12, 202);
      cardText(ctx, label, 124, top + 70, { size: 42, color: ink.label, max: 850 });
      cardText(ctx, value, 124, top + 164, { size: 84, display: true, color: ink.goldText, max: 850 });
      cardText(ctx, detail, 124, top + 228, { size: 40, weight: 800, max: 850 });
    });
    sceneFooter(ctx, spec);
  },
};

// A name in the display face over at most ``lines`` lines, shrinking before it is cut.
function cardTitle(ctx, value, x, y, { max, color, size = 76, lines = 2, min = 52 }) {
  const words = String(value).split(' ');
  const wrap = (s) => {
    cardFont(ctx, 700, s, true);
    const out = [''];
    for (const word of words) {
      const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
      if (ctx.measureText(next).width > max && out.at(-1)) out.push(word);
      else out[out.length - 1] = next;
    }
    return out;
  };
  let fitted = size,
    out = wrap(fitted);
  while (fitted > min && (out.length > lines || out.some((line) => ctx.measureText(line).width > max))) out = wrap((fitted -= 4));
  out.slice(0, lines).forEach((line, i) => cardText(ctx, i === lines - 1 && out.length > lines ? line + '…' : line, x, y + i * fitted * 1.15, { size: fitted, display: true, color, max }));
}

// ---- The six cards of a period
function wrappedCards(w, note) {
  const player = state.dataset.username,
    period = `${periodLabel(w.period)}, ${date(w.first)} – ${date(w.last)}`;
  const card = (scene, title, data, alt) => ({ scene, title, player, period, note, event: 'wrapped_exported', ...data, alt: [title, ...alt].filter(Boolean).join('. ') });
  const found = (key) => w.achievements.find((a) => a.key === key);
  const days = num(found('activeDays').value),
    time = w.time.measured ? duration(w.time.seconds) : '—',
    months = w.monthly.slice(-12).map((m) => ({ n: m.n, label: monthShort(m.month) }));
  const busiest = found('busiestDay'),
    top = found('topWin'),
    upset = found('upset');

  const cards = [];
  const total = { total: num(w.n), totalLabel: t('card.gamesPlayed', { count: w.n }), facts: [[time, t('wrapped.time')], [days, t('wrapped.activeDays')]], months };
  cards.push(card('games', t('story.overview'), total, [`${total.total} ${total.totalLabel}`, ...total.facts.map(([v, l]) => `${l}: ${v}`)]));

  const results = {
    score: pct(w.record.score),
    scoreLabel: t('record.score'),
    record: [
      [w.record.wins, t('story.wins')],
      [w.record.draws, t('story.draws')],
      [w.record.losses, t('story.losses')],
    ],
    colors: ['white', 'black'].map((c) => [pct(w.colors[c].winRate), t(c === 'white' ? 'wrapped.winWhite' : 'wrapped.winBlack')]),
  };
  cards.push(card('results', t('story.results'), results, [`${results.scoreLabel}: ${results.score}`, ...results.record.map(([v, l]) => `${l}: ${v}`), ...results.colors.map(([v, l]) => `${l}: ${v}`)]));

  const sides = ['white', 'black'].map((c) => {
    const o = w.openings[c][0];
    return { color: t('color.' + c), name: o && openingName(o.name), games: o && gameCount(o.n) };
  });
  cards.push(card('openings', t('story.openings'), { sides, none: t('common.noData') }, sides.map((s) => `${s.color}: ${s.name ? `${s.name}, ${s.games}` : t('common.noData')}`)));

  if (w.style) {
    const bars = w.style.metrics.map((m) => ({ label: t('metric.' + m.key), value: m.value, text: m.value == null ? t('card.noData') : num(Math.round(m.value)) }));
    const type = t(`archetype.${w.style.key}`);
    cards.push(card('style', t('story.styleTitle'), { type, piece: { metrics: w.style.metrics, n: w.n }, note: t('simple.styleNotStrength') }, [type, ...bars.map((b) => `${b.label}: ${b.text}`)]));
  } else {
    const best = w.bestMonth;
    const moments = best ? [[t('wrapped.bestMonth'), monthTitle(best.month), t('wrapped.monthScore', { score: pct(best.score), n: best.n })]] : [];
    cards.push(card('moments', t('wrapped.bestMonth'), { moments, none: t('wrapped.monthNeeds') }, moments.map((m) => m.join(', '))));
  }

  const streak = w.winStreak,
    facts = [
      [w.longestGame ? num(w.longestGame.moves) : '—', t('story.longestMoves')],
      [num(busiest.value), t('story.busiestOn', { date: dayDate(busiest.date) })],
    ];
  const run = {
    streak: num(streak.length),
    run: streak.length,
    streakLabel: t('story.streakLabel'),
    when: !streak.length ? t('wrapped.noStreak') : date(streak.from) === date(streak.to) ? date(streak.to) : `${date(streak.from)} – ${date(streak.to)}`,
    facts,
  };
  cards.push(card('streak', t('wrapped.streak'), run, [`${run.streak}, ${run.when}`, ...facts.map(([v, l]) => `${l}: ${v}`)]));

  const moments = [
    top && [t('achievement.topWin'), num(top.value), opponentName(top.opponent)],
    upset && [t('achievement.upset'), signed(upset.value), opponentName(upset.opponent)],
    w.rival && [t('story.rival'), w.rival.name, `${gameCount(w.rival.n)}: ${num(w.rival.wins)} / ${num(w.rival.draws)} / ${num(w.rival.losses)}`],
  ].filter(Boolean);
  cards.push(card('moments', t('story.moments'), { moments, none: t('common.noData') }, moments.map((m) => m.join(', '))));
  return cards;
}

// ---- Gallery
let galleryDraw = null; // redraws the cards on screen, for a change of theme

const galleryHTML = (cards) =>
  `<div class="gallery-head">${formatSwitch()}<button type="button" class="secondary" id="gallery-all">${t('story.all')}</button></div><ul class="gallery" aria-label="${esc(t('story.title'))}">${cards
    .map((card, i) => `<li data-card="${i}"><div class="gallery-view"></div>${shareButtons('secondary')}</li>`)
    .join('')}</ul>`;

function mountGallery(cards, filename) {
  const list = $('.shell .gallery');
  if (!list) return;
  const items = [...list.children];
  items.forEach((item, i) => bindShare(item, cards[i], `${filename}-${i + 1}.png`));
  const show = async () => {
    await cardFonts(cards);
    if (!list.isConnected) return;
    list.classList.toggle('is-story', cardStory);
    items.forEach((item, i) => {
      cards[i].story = cardStory;
      const canvas = drawCard(cards[i]);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', cards[i].alt);
      item.firstElementChild.replaceChildren(canvas);
    });
  };
  bindFormat(list.previousElementSibling, show);
  // One file after another: a browser may drop downloads that start together.
  $('#gallery-all').onclick = async () => {
    $('#gallery-all').disabled = true;
    for (const item of items) {
      item.querySelector('[data-share=download]').click();
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if ($('#gallery-all')) $('#gallery-all').disabled = false;
  };
  galleryDraw = () => list.isConnected && show();
  show();
}

new MutationObserver(() => galleryDraw?.()).observe(document.documentElement, { attributeFilter: ['data-theme'] });
