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
        document.querySelector(`[data-tab="${tab}"]`)?.focus({ preventScroll: true });
      }),
  );
}

const goButton = (target, label, kind = 'secondary') =>
  `<button type="button" class="${kind} go" data-go="${target}">${t(label)}</button>`;
const tag = (kind) => `<span class="tag tag-${kind}">${t('tag.' + kind)}</span>`;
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
const openingText = (x) => t(`simple.opening.${x.gap > 0 ? 'better' : 'worse'}`, { score: pct(x.score), n: num(x.n) });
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
  const [white, black] = ['white', 'black'].map((c) => (r.colors || []).find((x) => x.color === c));
  if (white?.n >= 30 && black?.n >= 30)
    add(6, 'colors', 'fact', t('simple.colors'), t('simple.colors.text', { white: pct(white.winRate), black: pct(black.winRate) }));
  return out.sort((a, b) => a.rank - b.rank);
}

// One thing to work on, only when the data points at it.
function improvement(r) {
  const weak = pickOpening(r.openings, 'weak');
  if (weak)
    return { id: 'weak', kind: weak.verdict === 'weak' ? 'sure' : 'maybe', title: openingLabel(weak), text: openingText(weak), advice: t('simple.advice.opening'), extra: gameLinks(weak.ids), tab: 'openings' };
  if (r.tilt?.verdict === 'declined')
    return { id: 'tilt', kind: 'sure', title: t('tilt.title'), text: t('tilt.text.declined'), advice: t('simple.advice.losses'), tab: 'time' };
  const row = speedRow(r);
  if (speedVerdict(row) === 'below')
    return { id: 'speed', kind: 'sure', title: speedName(row.speed), text: t('simple.speed.below'), advice: t('simple.advice.speed'), tab: 'performance' };
  return null;
}

function overviewStats(r) {
  const score = r.score ?? (r.total ? (r.wins + r.draws / 2) / r.total : null);
  return `<div class="stat-row">${bigStat(t('simple.winRate'), pct(r.winRate), t('overview.winsOf', { wins: r.wins, count: r.total }))}${bigStat(t('simple.points'), pct(score), t('simple.scoringShort'))}${bigStat(t('simple.ratingChange'), signed(r.ratingChange), t('simple.ratingNow', { rating: num(r.rating) }))}</div>`;
}

const teaser = (title, text, metrics) =>
  `<article class="card archetype-teaser gap" id="teaser"><div><p class="muted">${t('tab.dna')}</p><h2>${esc(title)}</h2><p>${esc(text)}</p></div>${metrics ? strandList(metrics) : ''}${goButton('dna', 'simple.openDna')}</article>`;

function simpleOverview() {
  const r = state.report,
    target = $('#tab-content');
  if (!state.dataset) {
    // The saved example: the same first screen, with the style numbers saved next to it.
    target.innerHTML = `${overviewStats(r)}<div class="split">${chartCard(r)}${teaser(t('archetype.' + EXAMPLE_DNA.archetype), t(`archetype.${EXAMPLE_DNA.archetype}.text`), topTraits(EXAMPLE_DNA.metrics.map((m) => ({ ...m, group: 'style' }))))}</div>`;
    bindChart(r);
    return;
  }
  const next = improvement(r);
  const seen = observations(r).find((x) => x.id !== next?.id);
  target.innerHTML = `${overviewStats(r)}<div class="split">${chartCard(r)}${teaser(t('common.calculating'), '')}</div>
    <div class="picks duo gap"><section><h2 class="block-title">${t('simple.noticed')}</h2>${seen ? `<article class="note"><h3>${esc(seen.title)}</h3>${tag(seen.kind)}<p>${esc(seen.text)}</p></article>` : `<p class="muted">${t('simple.fewGames')}</p>`}</section>
    <section><h2 class="block-title">${t('simple.improve')}</h2>${
      next
        ? `<article class="card next"><h3>${esc(next.title)}</h3>${tag(next.kind)}<p><strong>${esc(next.advice)}</strong></p>${goButton(next.tab, 'simple.more')}</article>`
        : `<article class="card next none"><p>${t('simple.improve.none')}</p>${goButton('openings:advanced', 'simple.allOpenings')}</article>`
    }</section></div>
    <div class="more-row">${goButton('overview:advanced', 'simple.detailed')}</div>`;
  bindChart(r);
  const token = ++state.view;
  report('dna', state.dataset, { window: viewState.dnaWindow, speed: viewState.dnaSpeed || null })
    .then((d) => {
      if (token !== state.view) return;
      const a = d.enough && d.archetype;
      $('#teaser').outerHTML = teaser(a ? t(`archetype.${a.key}`) : t('dna.noArchetype'), a ? t(`simple.archetype.${a.key}`) : d.enough ? t('dna.noArchetypeText') : t('dna.tooFew', { min: d.minGames, n: d.n }), a && topTraits(d.metrics));
      bindSimple($('#tab-content'));
    })
    .catch((error) => {
      if (token === state.view) $('#teaser').textContent = errorText(error);
    });
}

function simplePerformance() {
  const r = state.report,
    row = speedRow(r),
    verdict = speedVerdict(row);
  const list = (r.speedSummary || [])
    .map((x) => `<div class="mini-row"><span class="label">${speedName(x.speed)} <span class="muted">${gameCount(x.n)}</span></span><strong>${pct(x.score)}</strong><span class="row-verdict">${t('simple.short.' + (speedVerdict(x) || 'few'))}</span></div>`)
    .join('');
  $('#tab-content').innerHTML = `<div class="split">${chartCard(r)}<div class="stack"><article class="card answer"><h3>${t('simple.q.level', { speed: speedName(state.speed) })}</h3><p class="answer-head">${t(verdict ? 'simple.speed.' + verdict : state.dataset ? 'simple.fewGames' : 'simple.needLoad')}</p></article>
    ${list ? `<article class="card"><h3>${t('simple.bySpeed')}</h3><div class="mini-list">${list}</div></article>` : ''}</div></div>
    <div class="more-row">${goButton('compare', 'simple.predictRival')}${goButton('performance:advanced', 'simple.forecastDetails')}</div>`;
  bindChart(r);
}

// Two openings with their first moves: the one that goes best and the one to study.
function simpleOpenings() {
  const r = state.report,
    openings = r.openings || [];
  const enough = openings.filter((x) => x.n >= LOW_SAMPLE);
  const assessed = openings.some((x) => x.verdict !== undefined);
  const strong = pickOpening(openings, 'strong'),
    weak = pickOpening(openings, 'weak');
  // Without a clear strength the highest score is shown, and said to be no more than that.
  const best = strong || [...enough].filter((x) => x !== weak).sort((a, b) => b.score - a.score || b.n - a.n)[0];
  const none = (side) => t(!assessed ? 'simple.needLoad' : enough.length ? `simple.opening.no.${side}` : 'simple.opening.few');
  const card = (id, title, x, kind, text, empty, extra = '') =>
    `<article class="card pick opening-pick" id="${id}"><h3>${t(title)}</h3>${x ? `<p class="answer-head">${esc(openingLabel(x))}</p>${kind ? tag(kind) : ''}<p class="answer-text">${esc(text)}</p><div class="mini-board" data-line="${id}"></div>${extra}` : `<p class="answer-text">${esc(empty)}</p>`}</article>`;
  $('#tab-content').innerHTML = `<div class="section-title"><h2>${t('simple.openings.title')}</h2><p>${speedName(state.speed)}</p></div>
    <div class="picks duo">${card('best-card', strong ? 'simple.opening.good' : 'simple.opening.best', best, strong ? (strong.verdict === 'strong' ? 'sure' : 'maybe') : '', strong ? openingText(strong) : best && t('simple.opening.bestText', { score: pct(best.score), n: num(best.n) }), none('strong'))}
    ${card('study-card', 'simple.opening.toStudy', weak, weak && (weak.verdict === 'weak' ? 'sure' : 'maybe'), weak && openingText(weak), none('weak'), weak ? `<p><strong>${t('simple.advice.opening')}</strong></p>${gameLinks(weak.ids)}` : '')}</div>
    <div class="more-row">${goButton('openings:advanced', 'simple.allOpenings')}</div>`;
  if (!state.dataset) return;
  const token = state.view;
  loadTree()
    .then((tree) => {
      const study = $('#study-card');
      if (token !== state.view || !study?.isConnected) return;
      // No whole opening stands out, but one line of moves may.
      if (!weak && tree.leaks[0]) {
        const leak = tree.leaks[0],
          x = { name: leak.name || '', color: leak.color };
        study.innerHTML = `<h3>${t('simple.opening.toStudy')}</h3><p class="answer-head">${esc(moveText(leak.moves))}</p>${leakTag(leak.level)}<p class="answer-text">${esc([t('color.' + x.color), x.name && openingName(x.name)].filter(Boolean).join(' · '))}. ${esc(t('leak.fact', { score: pct(leak.s), drop: num(Math.round(Math.abs(leak.drop) * 100)) }))}</p><div class="mini-board" data-line="study-card"></div><button type="button" class="secondary" data-leak="0">${t('leak.show')}</button>`;
        drawLine(study, { node: treeNode(tree, leak.color, leak.moves), path: leak.moves }, leak.color);
        study.querySelector('[data-leak]').onclick = () => {
          showLeak(tree, 0);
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
    .map((x) => `<div class="mini-row"><span class="label">${t('tilt.after.' + x.key)} <span class="muted">${gameCount(x.n)}${x.n < LOW_SAMPLE ? ' · ' + t('simple.short.few') : ''}</span></span><strong>${pct(x.score)}</strong></div>`)
    .join('')}<div class="mini-row"><span class="label">${t('simple.otherGames')} <span class="muted">${gameCount(r.tilt.baselineN)}</span></span><strong>${pct(r.tilt.baselineScore)}</strong></div></div>`;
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
      : answer('simple.q.trouble', pressure < 0.005 ? t('simple.trouble.never') : t('simple.trouble.text', { share: pct(pressure) }));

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
  target.innerHTML = `<div class="section-title"><h2>${t('time.title')}</h2><p>${speedName(state.speed)}</p></div><div class="answers">${losses}${sessions}${trouble}${spend}</div><div class="more-row">${goButton('time:advanced', 'simple.allNumbers')}</div>`;
}

// Chess DNA in words. Levels use the same 45/55 borders as the archetype explanation.
const styleLevel = (value) => (value >= 55 ? 'high' : value <= 45 ? 'low' : 'mid');
function simpleDnaBody(d) {
  const a = d.archetype;
  const findings = [...(d.strengths || []), ...(d.weaknesses || []), ...(d.observations || [])]
    .filter(completeInsight)
    .filter((x) => x.subject !== 'timeLosses');
  const firm = findings.sort((x, y) => (x.level === 'confirmed' ? 0 : 1) - (y.level === 'confirmed' ? 0 : 1));
  const below = firm.find((x) => x.delta < 0);
  const notes = [];
  if (Object.keys(d.speeds).length > 1) notes.push(t('simple.mixed'));
  if (d.provisional) notes.push(t('simple.provisional'));
  return `<div class="split"><article class="card dna-hero"><p class="hero-player">${esc(state.dataset.username)}</p><h2>${esc(a ? t(`archetype.${a.key}`) : t('dna.noArchetype'))}</h2><p class="hero-text">${esc(a ? t(`simple.archetype.${a.key}`) : t('dna.noArchetypeText'))}</p>
      <p class="hero-sub">${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}</p>${dnaStrands(d, topTraits(d.metrics))}</article>
    <div class="stack"><article class="card answer"><h3>${t('simple.study')}</h3>${
      below
        ? `${tag(below.level === 'confirmed' ? 'sure' : 'maybe')}<p class="answer-head">${esc(t('dna.subject.' + below.subject))}</p><p>${t('simple.finding.below')}</p>`
        : `<p>${t('simple.study.none')}</p>`
    }${goButton('openings', 'simple.openOpenings')}</article></div></div>
    ${notes.map((note) => `<p class="table-note">${esc(note)}</p>`).join('')}
    <div class="more-row">${goButton('dna:advanced', 'simple.allMetrics')}</div>`;
}
