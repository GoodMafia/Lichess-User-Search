// Chess Identity: cards a player posts about themselves, and one about two players.
// The page shows the canvas that is downloaded, so a preview and its PNG cannot differ.
// Style scores say how games look, never how strong someone is, and every card says so.

const IDENTITY_TEMPLATES = ['poster', 'board', 'sheet', 'bars'];
const identityStore = {
  get: (key) => { try { return localStorage.getItem('lda-card-' + key) || ''; } catch { return ''; } },
  set: (key, value) => { try { localStorage.setItem('lda-card-' + key, value); } catch {} },
};

// The same trait said about somebody else: a card is read by others.
const traitPhrase = (metric) => t(`identity.trait.${metric.key}.${styleLevel(metric.value)}`);

// What both the card and the page need from a Chess DNA report.
function identityData(d, dataset, speed) {
  const opening = (color) => {
    const top = d.openings?.[color]?.[0];
    return top ? { name: openingName(top.name), share: t('identity.share', { share: pct(top.share) }) } : null;
  };
  const fact = d.fact && hasText('identity.fact.' + d.fact.key) ? t('identity.fact.' + d.fact.key, { count: d.fact.value }) : '';
  return {
    player: dataset.username,
    // A file may come from anywhere: its card names a site only when the games say so.
    site: dataset.origin === 'file' ? '' : siteName(dataset.platform),
    type: d.archetype ? t(`archetype.${d.archetype.key}`) : t('card.dnaTitle'),
    about: d.archetype ? t(`archetype.${d.archetype.key}.text`) : '',
    piece: { metrics: d.metrics, n: d.n },
    traits: topTraits(d.metrics).map((m) => ({ text: traitPhrase(m), name: t('metric.' + m.key), value: m.value })),
    openings: [
      { color: t('identity.asWhite'), ...(opening('white') || { name: t('identity.noOpening'), share: '' }) },
      { color: t('identity.asBlack'), ...(opening('black') || { name: t('identity.noOpening'), share: '' }) },
    ],
    fact,
    factTitle: t('identity.factTitle'),
    sample: t('identity.sample', {
      games: gameCount(d.n),
      speed: speed ? speedName(speed) : t('speed.all.inline'),
      period: `${date(d.from)} – ${date(d.to)}`,
    }),
    note: t('identity.note'),
  };
}

// ---- Templates -------------------------------------------------------------

function identityFooter(ctx, spec, { sample = ink.muted, note = ink.faint, brand = ink.goldText } = {}) {
  cardText(ctx, spec.data.sample, 72, CARD_H - 132, { size: 28, color: sample, max: 936 });
  cardText(ctx, spec.data.note, 72, CARD_H - 94, { size: 26, color: note, max: 936 });
  cardText(ctx, 'Lichess Data Analyzer', 72, CARD_H - 44, { size: 30, weight: 800, color: brand });
  cardText(ctx, CARD_SITE, 1008, CARD_H - 44, { size: 26, color: note, align: 'right', max: 580 });
}

function identityHead(ctx, { player, site }, { name = ink.text, mark = ink.goldText } = {}) {
  cardText(ctx, player, 72, 112, { size: 52, weight: 800, color: name, max: 660 });
  cardText(ctx, site, 1008, 112, { size: 34, weight: 800, color: mark, align: 'right', max: 250 });
}

// A small piece of a chessboard: the mark in front of each trait.
function checker(ctx, x, y, size, color = ink.gold) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, size / 2, size / 2);
  ctx.fillRect(x + size / 2, y + size / 2, size / 2, size / 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, size, size);
}

// The piece itself: the type in large words, the five scores on their levels.
SCENES.poster = (ctx, spec) => {
  const d = spec.data;
  identityHead(ctx, d);
  cardTitle(ctx, d.type, 66, 254, { max: 948, color: ink.text, size: 124, lines: 2, min: 84 });
  cardLevels(ctx, cardPiece(ctx, d.piece, 300, 1022, 556), 590, 330);
  d.openings.forEach((side, i) => {
    const x = 72 + i * 478;
    cardText(ctx, side.color, x, 1076, { size: 28, color: ink.muted, max: 440 });
    cardText(ctx, side.name, x, 1120, { size: 38, weight: 700, max: 440 });
  });
  if (d.fact) cardText(ctx, d.fact, 72, 1172, { size: 30, max: 936 });
  identityFooter(ctx, spec);
};

// Each trait is a rank of the board: eight squares, filled from the a-file.
SCENES.board = (ctx, spec) => {
  const d = spec.data,
    size = 117;
  identityHead(ctx, d);
  cardTitle(ctx, d.type, 68, 232, { max: 944, color: ink.goldText, size: 96, lines: 1 });
  d.traits.forEach((trait, row) => {
    const top = 300 + row * 190;
    cardText(ctx, trait.text, 72, top + 40, { size: 34, weight: 800, max: 800 });
    cardText(ctx, num(Math.round(trait.value)), 1008, top + 40, { size: 40, display: true, color: ink.goldText, align: 'right', max: 100 });
    const filled = (trait.value / 100) * 8;
    for (let file = 0; file < 8; file++) {
      const x = 72 + file * size,
        dark = (file + row) % 2;
      ctx.fillStyle = dark ? ink.track : ink.box;
      ctx.fillRect(x, top + 62, size, size);
      const part = Math.max(0, Math.min(1, filled - file));
      if (part) {
        ctx.fillStyle = ink.gold;
        ctx.globalAlpha = dark ? 1 : 0.8;
        ctx.fillRect(x, top + 62, size * part, size);
        ctx.globalAlpha = 1;
      }
    }
  });
  const y = 300 + Math.max(1, d.traits.length) * 190 + 40;
  d.openings.forEach((side, i) => {
    const x = 72 + i * 478;
    cardText(ctx, side.color, x, y, { size: 30, weight: 800, color: ink.muted, max: 440 });
    cardTitle(ctx, side.name, x, y + 56, { max: 440, color: ink.text, size: 46, lines: 2, min: 34 });
  });
  if (d.fact) cardText(ctx, d.fact, 72, 1166, { size: 38, display: true, color: ink.goldText, max: 936 });
  identityFooter(ctx, spec);
};

// A tournament score sheet: paper, ruled lines, the traits written where moves go.
SCENES.sheet = (ctx, spec) => {
  const d = spec.data,
    pen = ink.text,
    faded = ink.muted,
    rule = '#11175c59',
    gold = ink.text;
  const line = (y, from = 72, to = 1008) => {
    ctx.fillStyle = rule;
    ctx.fillRect(from, y, to - from, 2);
  };
  const field = (label, value, y, size = 46, x = 72, max = 936) => {
    cardText(ctx, label, x, y - size - 12, { size: 26, color: faded, max });
    cardText(ctx, value, x, y - 14, { size, display: true, color: pen, max });
    line(y, x, x + max);
  };
  field(t('identity.sheet.player'), d.player, 160, 58, 72, 640);
  field(t('identity.sheet.site'), d.site || '—', 160, 40, 744, 264);
  cardText(ctx, t('identity.sheet.style'), 72, 222, { size: 26, color: faded });
  cardTitle(ctx, d.type, 72, 310, { max: 936, color: gold, size: 88, lines: 1 });
  line(346);
  d.traits.forEach((trait, i) => {
    const y = 446 + i * 96;
    cardText(ctx, `${i + 1}.`, 72, y - 18, { size: 38, weight: 800, color: faded, max: 60 });
    cardText(ctx, trait.text, 140, y - 18, { size: 38, weight: 800, color: pen, max: 760 });
    cardText(ctx, num(Math.round(trait.value)), 1008, y - 18, { size: 40, display: true, color: gold, align: 'right', max: 100 });
    line(y);
  });
  d.openings.forEach((side, i) => {
    const y = 790 + i * 130;
    field(side.color, side.name, y, 46, 72, 700);
    cardText(ctx, side.share, 1008, y - 14, { size: 30, color: faded, align: 'right', max: 220 });
    line(y);
  });
  if (d.fact) field(d.factTitle, d.fact, 1100, 44);
  identityFooter(ctx, spec, { sample: pen, note: faded, brand: gold });
};

// Two copies of one sheet, yellow and pink: two pieces, types, openings, differences.
SCENES.versus = (ctx, spec) => {
  ctx.fillStyle = CARD_PAPER.pink.bg;
  ctx.fillRect(540, -STORY_H, 540, STORY_H * 3);
  [{ x: 72, align: 'left', cx: 270 }, { x: 1008, align: 'right', cx: 810 }].forEach(({ x, align, cx }, i) => {
    cardName(ctx, spec.names[i], x, 112, align, 430);
    cardText(ctx, spec.types[i] || '—', x, 212, { size: 38, weight: 700, align, max: 430 });
    cardText(ctx, spec.sites[i], x, 256, { size: 28, color: ink.muted, align, max: 430 });
    if (spec.pieces?.[i]) cardPiece(ctx, spec.pieces[i], cx, 740, 450);
  });
  const rows = [
    ...spec.openings.map(([label, left, right]) => [left, label, right, 28]),
    ...spec.differences.map(([left, label, right]) => [left, label, right, 44]),
    ...spec.results.map(([left, label, right]) => [left, label, right, 44]),
  ];
  const step = Math.min(66, 410 / Math.max(1, rows.length));
  rows.forEach(([left, label, right, size], i) => {
    const y = 778 + step * (i + 0.5) + 10,
      words = size < 40;
    ctx.fillStyle = ink.track;
    ctx.fillRect(72, 778 + step * i, 936, 2);
    const draw = words ? cardWords : cardText;
    draw(ctx, left, 72, y, { size, display: true, max: words ? 330 : 170 });
    cardText(ctx, label, 540, y - 2, { size: 26, color: ink.muted, align: 'center', max: words ? 200 : 520 });
    draw(ctx, right, 1008, y, { size, display: true, align: 'right', max: words ? 330 : 170 });
  });
  cardFooter(ctx, spec);
};

// ---- The studio: choose a template, see it, take it --------------------------

// ``templates``: [{ key, label, spec: () => spec }]. Returns ``refresh`` for data that arrives later.
function cardStudio(host, { templates, filename, event, store }) {
  let chosen = templates.find((x) => x.key === identityStore.get(store)) || templates[0];
  // One object for the buttons: they read it when pressed.
  const current = {};
  const fill = () => {
    Object.keys(current).forEach((key) => delete current[key]);
    Object.assign(current, chosen.spec(), { event, story: cardStory });
  };
  host.innerHTML = `<div class="studio"><div class="studio-view" role="img"></div><div class="studio-side">
    <div class="seg" role="group" aria-label="${esc(t('identity.template'))}">${templates.map((x) => `<button type="button" data-template="${x.key}">${esc(x.label)}</button>`).join('')}</div>
    ${formatSwitch()}
    ${shareButtons('secondary')}</div></div>`;
  const view = host.querySelector('.studio-view');
  let turn = 0;
  const refresh = async () => {
    fill();
    host.querySelectorAll('[data-template]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.template === chosen.key)));
    const mine = ++turn;
    await cardFonts(current);
    if (mine !== turn || !view.isConnected) return;
    view.classList.toggle('is-story', cardStory);
    view.setAttribute('aria-label', t('identity.preview', { title: current.title || '' }));
    view.replaceChildren(drawCard(current));
  };
  host.querySelectorAll('[data-template]').forEach((button) => {
    button.onclick = () => {
      chosen = templates.find((x) => x.key === button.dataset.template);
      identityStore.set(store, chosen.key);
      refresh();
    };
  });
  bindFormat(host, refresh);
  fill();
  bindShare(host, current, filename);
  refresh();
  return { refresh };
}
