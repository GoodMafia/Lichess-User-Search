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

// Type first: large words, then what backs them.
SCENES.poster = (ctx, spec) => {
  const d = spec.data;
  identityHead(ctx, d);
  cardTitle(ctx, d.type, 68, 262, { max: 944, color: ink.goldText, size: 118, lines: 2 });
  d.traits.forEach((trait, i) => {
    const y = 488 + i * 92;
    checker(ctx, 72, y - 34, 40);
    cardText(ctx, trait.text, 140, y, { size: 40, weight: 800, max: 760 });
    cardText(ctx, num(Math.round(trait.value)), 1008, y, { size: 44, display: true, color: ink.muted, align: 'right', max: 100 });
  });
  d.openings.forEach((side, i) => {
    const x = 72 + i * 478,
      light = i === 0;
    ctx.fillStyle = light ? '#efe8d6' : '#17171a';
    ctx.fillRect(x, 750, 458, 270);
    ctx.strokeStyle = ink.gold;
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, 751.5, 455, 267);
    const color = light ? '#17130a' : '#ededed';
    cardText(ctx, side.color, x + 30, 804, { size: 32, weight: 800, color: light ? '#6a4d06' : '#e6bb62', max: 400 });
    cardTitle(ctx, side.name, x + 30, 872, { max: 398, color, size: 52, lines: 2, min: 36 });
    cardText(ctx, side.share, x + 30, 992, { size: 30, color: light ? '#4a4436' : '#b9b9be', max: 398 });
  });
  if (d.fact) {
    cardBox(ctx, 72, 1050, 936, 120, ink.chip);
    cardText(ctx, d.factTitle, 104, 1096, { size: 26, color: ink.chipText, max: 870 });
    cardText(ctx, d.fact, 104, 1146, { size: 42, display: true, max: 870 });
  }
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
    paper = '#f3eee0',
    pen = '#1c1a15',
    faded = '#6b6353',
    rule = '#c9bfa5',
    gold = '#8a6408';
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = i % 2 ? '#d9a94a' : pen;
    ctx.fillRect(i * 60, 0, 60, 14);
  }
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

// Two players, mirrored around "VS": types, openings, three differences, results.
SCENES.versus = (ctx, spec) => {
  const sides = [
    { x: 72, align: 'left', color: ink.goldText },
    { x: 1008, align: 'right', color: ink.rival },
  ];
  cardText(ctx, 'Chess Identity', 540, 80, { size: 34, weight: 800, color: ink.muted, align: 'center' });
  sides.forEach(({ x, align, color }, i) => {
    cardName(ctx, spec.names[i], x, 182, align, 390);
    cardText(ctx, spec.sites[i], x, 270, { size: 28, color: ink.muted, align, max: 390 });
    const words = (spec.types[i] || '—').split(' '),
      half = words.length > 2 ? Math.ceil(words.length / 2) : words.length,
      lines = [words.slice(0, half).join(' '), words.slice(half).join(' ')].filter(Boolean);
    lines.forEach((text, row) => cardText(ctx, text, x, 344 + row * 52, { size: 46, display: true, color, align, max: 430 }));
  });
  ctx.save();
  ctx.translate(540, 190);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = ink.chip;
  ctx.fillRect(-52, -52, 104, 104);
  ctx.strokeStyle = ink.gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(-52, -52, 104, 104);
  ctx.restore();
  cardText(ctx, 'VS', 540, 207, { size: 46, display: true, color: ink.goldText, align: 'center' });

  let y = 440;
  if (spec.openings.length) {
    cardBox(ctx, 72, y, 936, 236);
    spec.openings.forEach(([label, left, right], row) => {
      const top = y + 24 + row * 104;
      cardText(ctx, label, 540, top + 22, { size: 26, color: ink.muted, align: 'center', max: 300 });
      cardText(ctx, left, 104, top + 74, { size: 34, weight: 800, color: ink.text, max: 420 });
      cardText(ctx, right, 976, top + 74, { size: 34, weight: 800, color: ink.text, align: 'right', max: 420 });
    });
    y += 260;
  }
  if (spec.differences.length) {
    cardText(ctx, spec.differencesTitle, 540, y + 30, { size: 30, weight: 800, color: ink.goldText, align: 'center', max: 900 });
    cardRows(ctx, spec.differences, y + 44, y + 44 + spec.differences.length * 84);
    y += 60 + spec.differences.length * 84;
  }
  if (spec.results.length) {
    cardBox(ctx, 72, y, 936, 30 + spec.results.length * 78);
    cardRows(ctx, spec.results, y + 12, y + 18 + spec.results.length * 78);
  }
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
    Object.assign(current, chosen.spec(), { event });
  };
  host.innerHTML = `<div class="studio"><div class="studio-view" role="img"></div><div class="studio-side">
    <div class="seg" role="group" aria-label="${esc(t('identity.template'))}">${templates.map((x) => `<button type="button" data-template="${x.key}">${esc(x.label)}</button>`).join('')}</div>
    ${shareButtons('secondary')}</div></div>`;
  const view = host.querySelector('.studio-view');
  let turn = 0;
  const refresh = async () => {
    fill();
    host.querySelectorAll('[data-template]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.template === chosen.key)));
    const mine = ++turn;
    await cardFonts(current);
    if (mine !== turn || !view.isConnected) return;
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
  fill();
  bindShare(host, current, filename);
  refresh();
  return { refresh };
}
