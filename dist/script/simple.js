// Simple view (the default): short answers in chess players' words. It only reads
// reports that already exist; switching views downloads and recalculates nothing
// that was calculated before. The detailed view keeps every number.
const MODE_KEY = 'lda-mode';
let uiMode = 'simple';
try {
  if (localStorage.getItem(MODE_KEY) === 'advanced') uiMode = 'advanced';
} catch {}
const isSimple = () => uiMode === 'simple';

function setMode(mode, tab) {
  const next = mode === 'advanced' ? 'advanced' : 'simple';
  if (next !== uiMode) track('mode_changed', { mode: next });
  uiMode = next;
  try {
    localStorage.setItem(MODE_KEY, uiMode);
  } catch {}
  if (tab) state.tab = tab;
  render();
}

function bindSimple(container) {
  container.querySelectorAll('[data-go]').forEach(
    (b) =>
      (b.onclick = () => {
        const [tab, mode] = b.dataset.go.split(':');
        const from = scrollY;
        setMode(mode || uiMode, tab);
        scrollToSection(from);
        if (mode === 'advanced') jumpToDetail(tab);
        document.querySelector(`[data-tab="${tab}"]`)?.focus({ preventScroll: true });
      }),
  );
}

const goButton = (target, label, kind = 'secondary') =>
  `<button type="button" class="${kind} go" data-go="${target}">${t(label)}</button>`;
// One scale everywhere: sure, likely, too few games. A plain count needs no tag.
const tag = (kind) => (['sure', 'maybe', 'few'].includes(kind) ? `<span class="tag tag-${kind}" title="${esc(t('tag.' + kind + '.note'))}">${t('tag.' + kind)}</span>` : '');
const bigStat = (label, value, sub = '') =>
  `<div class="card stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sub)}</small></div>`;
const answer = (question, headline, text, extra = '') =>
  `<article class="card answer"><h3>${t(question)}</h3><p class="answer-head">${esc(headline)}</p>${text ? `<p class="answer-text">${esc(text)}</p>` : ''}${extra}</article>`;
const scoringRule = () => `<p class="table-note">${t('simple.scoring')}</p>`;
const gameLinks = (ids) =>
  (ids || []).length
    ? `<p class="game-links">${t('simple.lookAt')} ${ids
        .slice(-3)
        .map((id, i) => `<a href="${gameUrl(id)}" target="_blank" rel="noopener noreferrer">${t('simple.gameN', { n: i + 1 })} ↗</a>`)
        .join(' ')}</p>`
    : '';

// The clearest opening on one side ("strong" or "weak"); a firm verdict wins over a preliminary one.
function pickOpening(openings, side) {
  const maybe = 'maybe' + side[0].toUpperCase() + side.slice(1);
  return (openings || [])
    .filter((x) => x.verdict === side || x.verdict === maybe)
    .sort((a, b) => (a.verdict === side ? 0 : 1) - (b.verdict === side ? 0 : 1) || Math.abs(b.gap) - Math.abs(a.gap))[0];
}
const openingText = (x) => x.baseline === 'rating' ? ratingGapText(x) : t(`simple.opening.${x.gap > 0 ? 'better' : 'worse'}`, { score: pct(x.score), n: num(x.n) });
const speedRow = (r) => (r.speedSummary || []).find((x) => x.speed === state.speed);
// "below", "above" or "usual"; null while there are too few games to say.
const speedVerdict = (row) => (!row || row.low == null ? null : row.high < 0 ? 'below' : row.low > 0 ? 'above' : 'usual');

// Things worth saying, each with how sure we are. Lower rank = shown first.
function observations(r) {
  const out = [];
  const add = (rank, id, kind, title, text) => out.push({ rank, id, kind, title, text });
  for (const side of ['weak', 'strong']) {
    const x = pickOpening(r.openings, side);
    if (x) add(x.verdict === side ? 0 : 2, side, x.verdict === side ? 'sure' : 'maybe', openingLabel(x), openingText(x));
  }
  if (r.tilt?.verdict === 'declined') add(0, 'tilt', 'sure', t('tilt.title'), t('tilt.text.declined'));
  if (r.tilt?.verdict === 'noClear') add(3, 'tilt', 'none', t('tilt.title'), t('tilt.text.noClear'));
  const row = speedRow(r),
    verdict = speedVerdict(row);
  if (verdict === 'below' || verdict === 'above')
    add(1, 'speed', 'sure', speedName(row.speed), t('simple.speed.' + verdict));
  if (r.timeManagement?.pressureRate >= 0.05 && (r.clock?.n || 0) >= 30)
    add(4, 'clock', 'fact', t('simple.clock'), t('simple.trouble.text', { share: pct(r.timeManagement.pressureRate) }));
  const top = (r.openings || [])[0];
  if (top) add(5, 'top', 'fact', openingLabel(top), t('simple.opening.most', { n: num(top.n) }));

  return out.sort((a, b) => a.rank - b.rank);
}

// One thing to work on, only when the data points at it. The training plan knows most of
// them; a time control below its ratings is the only one it does not look at.
function weakCard(r, x) {
  const row = speedRow(r);
  if (!x && speedVerdict(row) === 'below')
    return `<h3>${esc(speedName(row.speed))}</h3>${tag('sure')}<p>${esc(t('simple.speed.below'))}. ${esc(t('simple.advice.speed'))}</p><div class="more-row">${goButton('performance', 'simple.more', 'primary')}</div>`;
  if (!x) return `<p>${t('simple.improve.none')}</p>${goButton('openings', 'simple.openOpenings')}`;
  const words = coachWords(x);
  // The moves are shown below the board. Keep the title short, but leave
  // the sequence in the text where there is no board (the detailed report).
  const compactLine = isSimple() && x.kind === 'leak' && x.name && x.moves?.length;
  const title = compactLine ? openingLabel(x) : words.title;
  const review = compactLine ? t('ux.lineReview') : words.review;
  const fallback = ratingReference(x, r);
  const fact = fallback ? ratingGapText(fallback) : isOpeningKind(x) ? t('advice.opening', { score: pct(x.score), games: gameCount(x.n), drop: coachPoints(x.drop) }) : words.data;
  return `<h3>${esc(title)}</h3>${tag(COACH_SURE[x.level])}<p>${esc(fact)}</p><p><b>${t('advice.do')}</b> ${esc(review)}</p><div class="more-row">${goButton('coach', 'advice.plan', 'primary')}${isOpeningKind(x) ? puzzleLink(x) : ''}</div>${isOpeningKind(x) ? '<div class="mini-board"></div>' : ''}`;
}

const unfolded = new Set();
function fold(box, key, on) {
  box.querySelector(':scope > .fold-btn')?.remove();
  box.classList.toggle('foldable', on);
  if (!on) return box.classList.remove('folded');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary fold-btn';
  const paint = () => {
    const open = unfolded.has(key);
    box.classList.toggle('folded', !open);
    button.setAttribute('aria-expanded', String(open));
    button.textContent = t(open ? 'fold.hide' : 'fold.show');
  };
  button.onclick = () => {
    unfolded.has(key) ? unfolded.delete(key) : unfolded.add(key);
    paint();
  };
  paint();
  box.append(button);
}
function overviewStats(r) {
  const score = r.score ?? (r.total ? (r.wins + r.draws / 2) / r.total : null);
  return `<div class="stat-row">${bigStat(t('simple.winRate'), pct(r.winRate), t('overview.winsOf', { wins: r.wins, count: r.total }))}${bigStat(t('simple.points'), pct(score), t('simple.scoringShort'))}${bigStat(t('simple.ratingChange'), signed(r.ratingChange), t('simple.ratingNow', { rating: num(r.rating) }))}</div>`;
}

// The player's type on the yellow copy, with the piece that the games make.
const teaser = (title, text, metrics, games = 420) =>
  `<article class="card sheet yellow archetype-teaser" id="teaser"><div><p class="card-title">${t('teaser.title')}</p><h2>${esc(title)}</h2><p>${esc(text)}</p>${goButton('dna', 'simple.openDna')}</div>${metrics ? pieceSVG(metrics, Math.min(500, games)) : ''}</article>`;

// Nine one-word sections say little to a newcomer: each gets the question it answers.
const MAP_SECTIONS = ['coach', 'openings', 'time', 'performance', 'dna', 'scout', 'compare', 'wrapped'];
const siteMap = () =>
  `<nav class="where" aria-labelledby="where-title"><h2 class="block-title" id="where-title">${t('where.title')}</h2><div class="where-grid">${MAP_SECTIONS.map(
    (id) => `<button type="button" data-where="${id}"><strong>${t(`where.${id}`)}</strong><span>${t(`tab.${id}`)}</span></button>`,
  ).join('')}</div></nav>`;
const bindSiteMap = (root) => root.querySelectorAll('[data-where]').forEach((b) => (b.onclick = () => openTab(b.dataset.where)));

// What to do, what was noticed and who you are stand above the squares; the numbers follow.
function colorBreakdown(r) {
  const rows = (r.colors || []).filter((row) => row.n && row.winRate != null);
  if (!rows.length) return '';
  return `<div class="color-breakdown"><h3>${t('ux.byColor')}</h3>${rows.map(row =>
    `<div><b>${t('color.' + row.color)}</b><span>${gameCount(row.n)}</span><strong>${pct(row.winRate)}</strong></div>`).join('')}</div>`;
}

function simpleOverview() {
  const r = state.report,
    target = $('#tab-content'),
    lead = $('#lead');
  if (!state.dataset) {
    // The saved example: the same first screen, with the style numbers saved next to it.
    lead.innerHTML = `<div class="copies">${teaser(t('archetype.' + EXAMPLE_DNA.archetype), t(`archetype.${EXAMPLE_DNA.archetype}.text`), EXAMPLE_DNA.metrics, EXAMPLE_DNA.n)}</div>${overviewStats(r)}`;
    target.innerHTML = siteMap() + chartCard(r, true);
    bindSiteMap(target);
    bindChart(r);
    return;
  }
  const wait = `<p role="status"><span class="spinner"></span> ${t('common.calculating')}</p>`,
    held = holding();
  const paint = (weak, noticed, type) =>
    `<div class="copies"><section class="card sheet pink next" id="main-advice"><h2 class="block-title">${t('simple.improve')}</h2>${weak}</section>
    <section class="card sheet white note"><h2 class="block-title">${t('simple.noticed')}</h2>${noticed}${colorBreakdown(r)}</section>${type}</div>${overviewStats(r)}`;
  lead.innerHTML = held ? holdCard() + overviewStats(r) : paint(wait, wait, teaser(t('common.calculating'), ''));
  target.innerHTML = `${siteMap()}${chartCard(r, true)}
    <div class="more-row">${goButton('performance', 'simple.openRating')}${goButton('overview:advanced', 'simple.detailed')}</div>`;
  bindSiteMap(target);
  bindChart(r);
  const chart = target.querySelector('.chart-card, .card');
  if (chart) fold(chart, 'rating', true);
  const token = ++state.view;
  if (held) return;
  Promise.all([report('dna', state.dataset, dnaOptions()), mainWeak()])
    .then(([d, weak]) => {
      if (token !== state.view) return;
      const type = typeWords(d);
      // The same subject is not told twice.
      const same = { leak: ['weak'], opening: ['weak'], tilt: ['tilt'] }[weak?.kind] || (weak ? [] : ['speed']);
      const seen = observations(r).find((x) => !(x.id === 'top' && isOpeningKind(weak)) && !same.includes(x.id) && !(x.id === 'weak' && !weak));
      const noticed = seen ? `<h3>${esc(seen.title)}</h3>${tag(seen.kind)}<p>${esc(seen.text)}</p>` : r.colors?.some(x => x.n) ? '' : `<p>${t('simple.fewGames')}</p>`;
      lead.innerHTML = paint(weakCard(r, weak), noticed, teaser(type ? type.title : t('dna.noArchetype'), type ? type.text : d.enough ? t('dna.noArchetypeText') : t('dna.tooFew', { min: d.minGames, n: d.n }), type && d.metrics, d.n));
      bindSimple(lead);
      if (isOpeningKind(weak))
        loadTree().then((tree) => {
          const card = $('#main-advice');
          if (token === state.view && card) drawLine(card, weak.moves ? { node: treeNode(tree, weak.color, weak.moves), path: weak.moves } : openingLine(tree, weak.name, weak.color), weak.color);
        }, () => {});
    })
    .catch((error) => {
      if (token === state.view) lead.innerHTML = `${overviewStats(r)}<p class="notice" role="alert">${esc(errorText(error))}</p>`;
    });
}

// A descriptive contrast only. The existing model's interval gates each
// entry. It is not a significance test of the difference between controls.
function speedSummaryNote(r) {
  const scores = (r.speedSummary || []).filter(x => Number.isFinite(x.score))
    .sort((a, b) => b.score - a.score);
  if (scores.length < 2) return '';
  if (scores.some(x => x.low == null || x.high == null)) return `<p class="table-note">${t('ux.low')}</p>`;
  const [first, second] = scores;
  const gap = Math.round((first.score - second.score) * 1000) / 10;
  if (gap <= 0 || pct(first.score) === pct(second.score)) return '';
  const description = t('ux.best', { first: speedName(first.speed), second: speedName(second.speed), gap });
  return `<p class="score-insight">${esc(description)}</p><p class="table-note">${t('ux.context')}</p>`;
}
function simplePerformance() {
  const r = state.report,
    row = speedRow(r),
    verdict = speedVerdict(row);
  const list = [...(r.speedSummary || [])].sort((a, b) => b.score - a.score)
    .map((x) => `<div class="mini-row speed-row"><span class="label"><b>${speedName(x.speed)}</b><span class="muted">${gameCount(x.n)}</span></span><strong>${pct(x.score)}</strong><span class="row-verdict">${t('simple.short.' + (speedVerdict(x) || 'few'))}</span></div>`)
    .join('');
  $('#lead').innerHTML = `<div class="answers"><article class="card answer"><h3>${t('simple.q.level', { speed: speedName(state.speed) })}</h3><p class="answer-head">${verdict ? t('simple.speed.' + verdict) : state.dataset ? t('simple.fewGames') : t('overview.winsOf', { wins: r.wins, count: r.total })}</p><div id="odds"></div></article>
    ${list ? `<article class="card"><h3>${t('ux.scoreSpeed')}</h3>${speedSummaryNote(r)}<div class="mini-list">${list}</div><details class="explain"><summary>${t('ux.interval')}</summary><p>${t('ux.intervalText')}</p></details></article>` : ''}</div>`;
  if (list) $('#lead').insertAdjacentHTML('beforeend', `<p class="table-note">${t('ux.score')}</p>`);
  $('#tab-content').innerHTML = `${chartCard(r)}
    <div class="more-row">${goButton('compare', 'simple.predictRival')}${goButton('performance:advanced', 'simple.forecastDetails')}</div>`;
  bindChart(r);
  // The next game against an equal, in one line; the sliders are in the detailed view.
  const token = state.view;
  if (r.model?.defaults && r.rating)
    // The colour is not known in advance, so both are asked for and averaged.
    Promise.all(['white', 'black'].map((color) => predict(r.model, { ...r.model.defaults, opponentRating: r.rating, rating: r.rating, color }))).then(([a, b]) => {
      const [win, draw, loss] = wholePercents(['win', 'draw', 'loss'].map(key => (a[key] + b[key]) / 2));
      if (token === state.view && $('#odds')) $('#odds').innerHTML = `<p class="answer-text">${esc(t('simple.odds', { win, draw, loss }))}</p>`;
    }, () => {});
}

// Two openings with their first moves: the one that goes best and the one to study.
function simpleOpenings() {
  const r = state.report,
    openings = r.openings || [];
  const enough = openings.filter((x) => x.n >= LOW_SAMPLE);
  const assessed = openings.some((x) => x.verdict !== undefined);
  const strong = pickOpening(openings, 'strong'),
    weak = pickOpening(openings, 'weak') || (isExample() ? exampleOpening() : null);
  // Without a clear strength the highest score is shown, and said to be no more than that.
  const best = strong || [...enough].filter((x) => x !== weak).sort((a, b) => b.score - a.score || b.n - a.n)[0];
  const none = (side) => t(!assessed ? 'simple.needLoad' : enough.length ? `simple.opening.no.${side}` : 'simple.opening.few');
  const card = (id, title, x, kind, text, empty, extra = '') =>
    `<article class="card pick opening-pick${x ? ` sheet ${id === 'best-card' ? 'yellow' : 'pink'}` : ''}" id="${id}"><h3>${t(title)}</h3>${x ? `<p class="answer-head">${esc(openingLabel(x))}</p>${kind ? tag(kind) : ''}<p class="answer-text">${esc(text)}</p><div class="mini-board" data-line="${id}"></div>${extra}` : `<p class="answer-text">${esc(empty)}</p>`}</article>`;
  $('#lead').innerHTML = `<div class="picks duo${weak ? '' : ' solo'}">${card('best-card', strong ? 'simple.opening.good' : 'simple.opening.best', best, strong ? (strong.verdict === 'strong' ? 'sure' : 'maybe') : '', strong ? openingText(strong) : best && t('simple.opening.bestText', { score: pct(best.score), n: num(best.n) }), none('strong'))}
    ${card('study-card', 'simple.opening.toStudy', weak, weak?.verdict && (weak.verdict === 'weak' ? 'sure' : 'maybe'), weak && (isExample() ? $('#demo-finding').textContent : openingText(weak)), none('weak'), weak ? `<p><strong>${t('simple.advice.opening')}</strong></p>${gameLinks(weak.ids)}<div class="more-row">${puzzleLink(weak)}</div>` : '')}</div>`;
  $('#lead').insertAdjacentHTML('beforeend', `<p class="table-note">${t('ux.score')}</p>`);
  $('#tab-content').innerHTML = `<div class="more-row">${goButton('openings:advanced', 'simple.allOpenings')}</div>`;
  if (!state.dataset) return;
  const token = state.view;
  Promise.all([loadTree(), mainWeak()])
    .then(([tree, main]) => {
      const study = $('#study-card');
      if (token !== state.view || !study?.isConnected) return;
      // One line of moves may stand out more than a whole opening. The one that the
      // training plan is about comes first, so both sections name the same thing.
      const at = tree.leaks.findIndex((x) => main?.kind === 'leak' && x.color === main.color && x.moves.join() === main.moves.join());
      const leak = tree.leaks[at] || (weak ? null : tree.leaks[0]);
      if (leak) {
        study.classList.add('sheet', 'pink');
        study.parentElement.classList.remove('solo');
        study.innerHTML = `<h3>${t('simple.opening.toStudy')}</h3><p class="answer-head">${esc(branchTitle(leak))}</p>${leakTag(leak.level)}${at < 0 ? `<p class="answer-text">${esc(t('advice.opening', { score: pct(leak.s), games: gameCount(leak.n), drop: num(Math.round(Math.abs(leak.drop) * 100)) }))}</p>` : ''}<div class="mini-board" data-line="study-card"></div><div class="more-row">${at < 0 ? puzzleLink(leak) : goButton('coach', 'advice.plan', 'primary')}<button type="button" class="secondary" data-leak="0">${t('leak.show')}</button></div>`;
        bindSimple(study);
        drawLine(study, { node: treeNode(tree, leak.color, leak.moves), path: leak.moves }, leak.color);
        study.querySelector('[data-leak]').onclick = () => {
          showLeak(tree, tree.leaks.indexOf(leak));
          setMode('advanced', 'openings');
          loadTree().then(() => requestAnimationFrame(() => $('#explorer-title')?.scrollIntoView({ block: 'start' })));
        };
      } else if (weak) drawLine(study, openingLine(tree, weak.name, weak.color), weak.color);
      if (best) drawLine($('#best-card'), openingLine(tree, best.name, best.color), best.color);
    })
    .catch((error) => {
      if (token === state.view) document.querySelectorAll('.mini-board').forEach((box) => (box.textContent = errorText(error)));
    });
}

function simpleTime() {
  const r = state.report,
    target = $('#tab-content');
  if (!r.tilt) {
    target.innerHTML = `<p class="notice">${t('time.loadFirst')}</p>`;
    return;
  }
  const after = r.tilt.rows.find((x) => x.key === 'l1');
  // Only the first row after a loss: the full ladder is in the detailed view.
  const lossRows = `<div class="mini-list">${r.tilt.rows
    .filter((x) => x.n && x.key === 'l1')
    .map((x) => `<div class="mini-row"><span class="label">${t('tilt.after.' + x.key)} <span class="muted">${gameCount(x.n)}${x.n < LOW_SAMPLE ? ' · ' + t('simple.short.few') : ''}</span></span><strong>${t('field.points', { score: pct(x.score) })}</strong></div>`)
    .join('')}<div class="mini-row"><span class="label">${t('simple.otherGames')} <span class="muted">${gameCount(r.tilt.baselineN)}</span></span><strong>${t('field.points', { score: pct(r.tilt.baselineScore) })}</strong></div></div>`;
  const losses = answer('simple.q.losses', t('simple.losses.' + r.tilt.verdict), '', after?.n ? lossRows : '');

  const positions = r.sessionStats?.positions || [];
  const first = positions.find((x) => x.key === 'p1'),
    late = positions.find((x) => x.key === 'p7');
  const longEnough = late && late.n >= 30 && first && first.n >= 30;
  const sessions = !r.sessionStats?.n
    ? answer('simple.q.sessions', t('simple.noData'), t('session.noTimes'))
    : answer('simple.q.sessions', longEnough ? t('simple.sessions.values', { first: pct(first.score), late: pct(late.score) }) : t('simple.sessions.few'));

  const c = r.clock,
    pressure = r.timeManagement?.pressureRate;
  const trouble =
    !c?.n || pressure == null
      ? answer('simple.q.trouble', t('simple.noData'), t('clock.unavailable'))
      : answer('simple.q.trouble', pressure < 0.005 ? t('simple.trouble.never') : pressure > 0.4 ? t('simple.trouble.text', { share: pct(pressure) }) : t('simple.trouble.nth', { n: Math.round(1 / pressure) }), t('simple.trouble.rule'));

  const stages = (c?.stages || []).filter((x) => x.share != null);
  const biggest = [...stages].sort((a, b) => b.share - a.share)[0];
  const spend = !biggest
    ? answer('simple.q.spend', t('simple.noData'), t('clock.unavailable'))
    : answer(
        'simple.q.spend',
        t('simple.spend.' + biggest.key, { share: pct(biggest.share) }),
        '',
        `<div class="mini-list">${stages.map((x) => `<div class="mini-row"><span class="label">${t('clock.stage.' + x.key)}</span><span class="bar"><i style="width:${x.share * 100}%"></i></span><strong>${pct(x.share)}</strong></div>`).join('')}</div>`,
      );
  // What has an answer comes first; what has none is one line at the end.
  const cards = [losses, sessions, trouble, spend],
    silent = [!['declined', 'noClear'].includes(r.tilt.verdict), !longEnough, !c?.n || pressure == null, !biggest];
  const names = ['simple.q.losses', 'simple.q.sessions', 'simple.q.trouble', 'simple.q.spend'].filter((_, i) => silent[i]);
  $('#lead').innerHTML = `<div class="answers">${cards.filter((_, i) => !silent[i]).join('')}</div>${names.length ? `<p class="table-note">${t('simple.noAnswer')} ${names.map((k) => t(k)).join(' ')}</p>` : ''}`;
  target.innerHTML = `<div class="more-row">${goButton('time:advanced', 'simple.allNumbers')}</div>`;
}

// Chess DNA in words. Levels use the same 45/55 borders as the archetype explanation.
const styleLevel = (value) => (value >= 55 ? 'high' : value <= 45 ? 'low' : 'mid');
function simpleDnaBody(d, weak) {
  const notes = [];
  if (Object.keys(d.speeds).length > 1) notes.push(t('simple.mixed'));
  if (d.provisional) notes.push(t('simple.provisional'));
  return `<div class="pair"><article class="card dna-hero"><p class="hero-sub">${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}</p>${dnaStrands(d)}${notes.map((note) => `<p class="table-note">${esc(note)}</p>`).join('')}</article><!--identity--></div>
    ${weak ? `<article class="card sheet pink gap next slim-answer"><div><h3>${t('simple.improve')}</h3><p>${esc(coachWords(weak).title)}</p></div>${goButton('coach', 'advice.plan', 'primary')}</article>` : `<article class="card sheet pink gap next wide-answer"><h3 class="block-title">${t('simple.improve')}</h3>${weakCard(state.report, weak)}</article>`}
    <details class="fold card gap"><summary>${t('method.title')}</summary>${dnaMethod(d)}</details>
    <div class="more-row">${goButton('dna:advanced', 'simple.allMetrics')}</div>`;
}
