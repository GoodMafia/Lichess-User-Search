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
  uiMode = mode === 'advanced' ? 'advanced' : 'simple';
  try {
    localStorage.setItem(MODE_KEY, uiMode);
  } catch {}
  if (tab) state.tab = tab;
  render();
}

const modeSwitch = () =>
  `<div class="view-bar"><div class="mode-switch" role="group" aria-label="${esc(t('mode.label'))}">${['simple', 'advanced']
    .map((m) => `<button type="button" data-mode="${m}" aria-pressed="${uiMode === m}">${t('mode.' + m)}</button>`)
    .join('')}</div><span class="view-note">${t(`mode.${uiMode}.note`)}</span></div>`;

function bindSimple(container) {
  container.querySelectorAll('[data-mode]').forEach(
    (b) =>
      (b.onclick = () => {
        const mode = b.dataset.mode;
        setMode(mode);
        document.querySelector(`.mode-switch [data-mode="${mode}"]`)?.focus({ preventScroll: true });
      }),
  );
  container.querySelectorAll('[data-go]').forEach(
    (b) =>
      (b.onclick = () => {
        const [tab, mode] = b.dataset.go.split(':');
        setMode(mode || uiMode, tab);
        document.querySelector(`[data-tab="${tab}"]`)?.scrollIntoView({ block: 'nearest' });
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
  `<article class="card answer"><h3>${t(question)}</h3><p class="answer-head">${esc(headline)}</p><p class="answer-text">${esc(text)}</p>${extra}</article>`;
const scoringRule = () => `<p class="table-note">${t('simple.scoring')}</p>`;
const gameLinks = (ids) =>
  (ids || []).length
    ? `<p class="game-links">${t('simple.lookAt')} ${ids
        .slice(-3)
        .map((id, i) => `<a href="https://lichess.org/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">${t('simple.gameN', { n: i + 1 })} ↗</a>`)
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
  return `<div class="stat-row">${bigStat(t('simple.winRate'), pct(r.winRate), t('overview.winsOf', { wins: r.wins, count: r.total }))}${bigStat(t('simple.points'), pct(score), gameCount(r.total))}${bigStat(t('simple.ratingChange'), signed(r.ratingChange), t('simple.ratingNow', { rating: num(r.rating) }))}</div>`;
}

function simpleOverview() {
  const r = state.report,
    target = $('#tab-content');
  if (!state.dataset || !r.speedSummary) {
    target.innerHTML = `<p class="notice example-note">${t('simple.example')}</p>${overviewStats(r)}<article class="card gap"><h3>${t('intro.title')}</h3><ul class="get-list">${['dna', 'openings', 'time'].map((k) => `<li><strong>${t('tab.' + k)}</strong> ${t('intro.' + k)}</li>`).join('')}</ul></article>${scoringRule()}`;
    return;
  }
  const next = improvement(r);
  const seen = observations(r)
    .filter((x) => x.id !== next?.id)
    .slice(0, 3);
  target.innerHTML = `${overviewStats(r)}<article class="card archetype-teaser gap" id="teaser"><span class="eyebrow">${t('tab.dna')}</span><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></article>
    <h2 class="block-title">${t('simple.noticed')}</h2><div class="notes">${seen.map((x) => `<article class="card note">${tag(x.kind)}<h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`).join('') || `<p class="muted">${t('simple.fewGames')}</p>`}</div>
    <h2 class="block-title">${t('simple.improve')}</h2>${
      next
        ? `<article class="card next">${tag(next.kind)}<h3>${esc(next.title)}</h3><p>${esc(next.text)}</p><p><strong>${esc(next.advice)}</strong></p>${next.extra || ''}${goButton(next.tab, 'simple.more')}</article>`
        : `<article class="card next"><p>${t('simple.noWeak')}</p></article>`
    }
    <div class="more-row">${goButton('overview:advanced', 'simple.detailed', 'primary')}</div>${scoringRule()}`;
  const token = ++state.view;
  report('dna', state.dataset, { window: viewState.dnaWindow, speed: viewState.dnaSpeed || null })
    .then((d) => {
      if (token !== state.view) return;
      const a = d.enough && d.archetype;
      $('#teaser').innerHTML = `<span class="eyebrow">${t('tab.dna')}</span><h2>${esc(a ? t(`archetype.${a.key}`) : t('dna.noArchetype'))}</h2><p>${esc(a ? t(`simple.archetype.${a.key}`) : d.enough ? t('dna.noArchetypeText') : t('dna.tooFew', { min: d.minGames, n: d.n }))}</p>${goButton('dna', 'simple.openDna')}`;
      bindSimple($('#teaser'));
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
  $('#tab-content').innerHTML = `${overviewStats(r)}<article class="card answer gap"><h3>${t('simple.q.level', { speed: speedName(state.speed) })}</h3><p class="answer-head">${t(verdict ? 'simple.speed.' + verdict : state.dataset ? 'simple.fewGames' : 'simple.needLoad')}</p><p class="answer-text">${t('simple.expectedMeaning')}</p><details class="explain"><summary>${t('simple.pointsVsWin')}</summary><p>${t('simple.pointsVsWin.text')}</p></details></article>
    ${list ? `<article class="card gap"><h3>${t('simple.bySpeed')}</h3><div class="mini-list">${list}</div></article>` : ''}
    <div class="more-row">${goButton('compare', 'simple.predictRival')}${goButton('performance:advanced', 'simple.forecastDetails')}</div>${scoringRule()}`;
}

function simpleOpenings() {
  const r = state.report,
    openings = r.openings || [];
  const card = (title, x, empty, kind, extra = '') =>
    `<article class="card pick"><h3>${t(title)}</h3>${x ? `<p class="answer-head">${esc(openingLabel(x))}</p>${kind ? tag(kind) : ''}<p class="answer-text">${esc(x.text)}</p>${extra}` : `<p class="answer-text">${esc(empty)}</p>`}</article>`;
  const top = openings[0];
  const assessed = openings.some((x) => x.verdict !== undefined);
  const enough = openings.some((x) => x.n >= LOW_SAMPLE);
  const none = (side) => t(!assessed ? 'simple.needLoad' : enough ? `simple.opening.no.${side}` : 'simple.opening.few');
  const judged = (side) => {
    const x = pickOpening(openings, side);
    return x && { ...x, text: openingText(x), kind: x.verdict === side ? 'sure' : 'maybe' };
  };
  const good = judged('strong'),
    weak = judged('weak');
  const colors = ['white', 'black']
    .map((c) => (r.colors || []).find((x) => x.color === c))
    .filter(Boolean)
    .map((x) => `<div class="color-score"><span>${t('color.' + x.color)}</span><strong>${pct(x.winRate)}</strong><small>${t('simple.winsOnly')} · ${gameCount(x.n)}</small></div>`)
    .join('');
  $('#tab-content').innerHTML = `<div class="section-title"><h2>${t('simple.openings.title')}</h2><p>${speedName(state.speed)}</p></div>
    <div class="picks">${card('simple.opening.popular', top && { ...top, text: t('simple.opening.most', { n: num(top.n) }) }, t('common.noData'))}${good ? card('simple.opening.good', good, '', good.kind) : ''}${weak || good ? '' : card('simple.opening.verdicts', null, assessed && enough ? t('simple.opening.no.both') : none('weak'))}${weak ? card('simple.opening.study', weak, '', weak.kind, `<p><strong>${t('simple.advice.opening')}</strong></p>${gameLinks(weak.ids)}`) : ''}<article class="card pick"><h3>${t('simple.colors')}</h3><div class="color-scores">${colors}</div></article></div>
    ${sharesCard(r).replace('gap-bottom', 'gap')}
    <div class="more-row">${goButton('openings:advanced', 'simple.allOpenings', 'primary')}</div>`;
}

function simpleTime() {
  const r = state.report,
    target = $('#tab-content');
  if (!r.tilt) {
    target.innerHTML = `<p class="notice">${t('time.loadFirst')}</p>`;
    return;
  }
  const after = r.tilt.rows.find((x) => x.key === 'l1');
  const lossRows = `<div class="mini-list">${r.tilt.rows
    .filter((x) => x.n)
    .map((x) => `<div class="mini-row"><span class="label">${t('tilt.after.' + x.key)} <span class="muted">${gameCount(x.n)}${x.n < LOW_SAMPLE ? ' · ' + t('simple.short.few') : ''}</span></span><strong>${pct(x.score)}</strong></div>`)
    .join('')}<div class="mini-row"><span class="label">${t('simple.otherGames')} <span class="muted">${gameCount(r.tilt.baselineN)}</span></span><strong>${pct(r.tilt.baselineScore)}</strong></div></div>`;
  const losses = answer('simple.q.losses', t('simple.losses.' + r.tilt.verdict), t('simple.losses.note'), after?.n ? `<details class="explain"><summary>${t('simple.showNumbers')}</summary>${lossRows}</details>` : '');

  const positions = r.sessionStats?.positions || [];
  const first = positions.find((x) => x.key === 'p1'),
    late = positions.find((x) => x.key === 'p7');
  const longEnough = late && late.n >= 30 && first && first.n >= 30;
  const sessions = !r.sessionStats?.n
    ? answer('simple.q.sessions', t('simple.noData'), t('session.noTimes'))
    : answer(
        'simple.q.sessions',
        longEnough ? t('simple.sessions.values', { first: pct(first.score), late: pct(late.score) }) : t('simple.sessions.few'),
        t(longEnough ? 'simple.sessions.note' : 'simple.sessions.fewNote', { n: num(late?.n || 0) }),
      );

  const c = r.clock,
    pressure = r.timeManagement?.pressureRate;
  const trouble =
    !c?.n || pressure == null
      ? answer('simple.q.trouble', t('simple.noData'), t('clock.unavailable'))
      : answer(
          'simple.q.trouble',
          pressure < 0.005 ? t('simple.trouble.never') : t('simple.trouble.text', { share: pct(pressure) }),
          `${t('simple.trouble.rule')}${c.timeoutLossShare == null ? '' : ' ' + t('simple.trouble.timeouts', { share: pct(c.timeoutLossShare) })}${c.n < c.games ? ' ' + t('simple.clockCoverage', { n: num(c.n), games: num(c.games) }) : ''}`,
        );

  const stages = (c?.stages || []).filter((x) => x.share != null);
  const biggest = [...stages].sort((a, b) => b.share - a.share)[0];
  const spend = !biggest
    ? answer('simple.q.spend', t('simple.noData'), t('clock.unavailable'))
    : answer(
        'simple.q.spend',
        t('simple.spend.' + biggest.key, { share: pct(biggest.share) }),
        t('simple.spend.note'),
        `<div class="mini-list">${stages.map((x) => `<div class="mini-row"><span class="label">${t('clock.stage.' + x.key)}</span><span class="bar"><i style="width:${x.share * 100}%"></i></span><strong>${pct(x.share)}</strong></div>`).join('')}</div>`,
      );
  target.innerHTML = `<div class="section-title"><h2>${t('time.title')}</h2><p>${speedName(state.speed)}</p></div><div class="answers">${losses}${sessions}${trouble}${spend}</div><div class="more-row">${goButton('time:advanced', 'simple.allNumbers', 'primary')}</div>${scoringRule()}`;
}

// Chess DNA in words. Levels use the same 45/55 borders as the archetype explanation.
const styleLevel = (value) => (value >= 55 ? 'high' : value <= 45 ? 'low' : 'mid');
function styleTraits(d) {
  return d.metrics
    .filter((m) => m.group === 'style' && m.value != null)
    .sort((a, b) => Math.abs(b.value - 50) - Math.abs(a.value - 50))
    .slice(0, 3);
}

function simpleDnaBody(d) {
  const a = d.archetype;
  const traits = styleTraits(d);
  const findings = [...(d.strengths || []), ...(d.weaknesses || []), ...(d.observations || [])]
    .filter(completeInsight)
    .filter((x) => x.subject !== 'timeLosses');
  const firm = findings.sort((x, y) => (x.level === 'confirmed' ? 0 : 1) - (y.level === 'confirmed' ? 0 : 1));
  const below = firm.find((x) => x.delta < 0),
    above = firm.find((x) => x.delta > 0);
  // The three style cards already say what stands out; do not repeat the first one.
  const interesting = above
    ? { kind: above.level === 'confirmed' ? 'sure' : 'maybe', title: t('dna.subject.' + above.subject), text: t('simple.finding.above') }
    : null;
  const notes = [t('simple.styleNotStrength')];
  if (Object.keys(d.speeds).length > 1) notes.push(t('simple.mixed'));
  if (d.provisional) notes.push(t('simple.provisional'));
  return `<article class="card dna-hero"><div class="hero-top"><span class="eyebrow">${t('tab.dna')}</span></div>
      <p class="hero-player">${esc(state.dataset.username)}</p><h2>${esc(a ? t(`archetype.${a.key}`) : t('dna.noArchetype'))}</h2><p class="hero-text">${esc(a ? t(`simple.archetype.${a.key}`) : t('dna.noArchetypeText'))}</p>
      <p class="hero-sub">${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}${a?.closeCall ? ' · ' + esc(t('dna.closeCall', { name: t('archetype.' + a.runnerUp) })) : ''}</p>${shareButtons()}</article>
    <h2 class="block-title">${t('simple.features')}</h2><div class="traits">${traits.map((m) => `<article class="card trait"><h3>${t('metric.' + m.key)}</h3><p>${t(`simple.trait.${m.key}.${styleLevel(m.value)}`)}</p>${meter(m.value)}</article>`).join('') || `<p class="muted">${t('dna.noTraits')}</p>`}</div>
    <div class="below-grid">${interesting ? `<article class="card note"><h3>${t('simple.interesting')}</h3>${tag(interesting.kind)}<p class="answer-head">${esc(interesting.title)}</p><p>${esc(interesting.text)}</p></article>` : ''}
    <article class="card note"><h3>${t('simple.study')}</h3>${
      below
        ? `${tag(below.level === 'confirmed' ? 'sure' : 'maybe')}<p class="answer-head">${esc(t('dna.subject.' + below.subject))}</p><p>${t('simple.finding.below')}</p>`
        : `<p>${t('simple.study.none')}</p>`
    }${goButton('openings', 'simple.openOpenings')}</article></div>
    <ul class="plain-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    <div class="more-row">${goButton('dna:advanced', 'simple.allMetrics', 'primary')}</div>`;
}

// The Simple comparison: ratings, results, style and openings side by side.
function simpleComparison({ data, table, speed, datasets }) {
  const { a, b } = data,
    slot = $('#comparison');
  const vs = (rows) =>
    `<div class="table-wrap"><table class="versus"><thead><tr><th scope="col">${esc(a.username)}</th><th scope="col"><span class="sr-only">${t('compare.metric')}</span></th><th scope="col">${esc(b.username)}</th></tr></thead><tbody>${rows.map(([x, label, y]) => `<tr><td><strong>${esc(x)}</strong></td><th scope="row">${esc(label)}</th><td><strong>${esc(y)}</strong></td></tr>`).join('')}</tbody></table></div>`;
  const shared = Object.keys(a.ratings).filter((s) => b.ratings[s]);
  const rows = [
    ...shared.map((s) => [num(a.ratings[s].end), t('compare.rating', { speed: speedName(s) }), num(b.ratings[s].end)]),
    [pct(a.record.winRate), t('simple.winRate'), pct(b.record.winRate)],
    [pct(a.record.score), t('simple.points'), pct(b.record.score)],
  ];
  const gap = shared.some((s) => Math.abs(a.ratings[s].end - b.ratings[s].end) >= 200);
  const openings = (p, color) =>
    p.openings[color]
      .slice(0, 3)
      .map((o) => `<div class="mini-row"><span class="label">${esc(openingName(o.name))}</span><strong>${pct(o.share)}</strong></div>`)
      .join('') || `<p class="muted">${t('compare.noOpenings')}</p>`;
  const h = data.headToHead;
  slot.innerHTML = `<article class="card hero"><span class="eyebrow">${t('compare.each', { count: data.sampleSize })}</span><h2>${esc(a.username)} vs ${esc(b.username)}</h2>${shareButtons()}</article>
    ${data.sampleSize < SMALL_SAMPLE ? `<p class="notice warn">${t('compare.small', { n: data.sampleSize })}</p>` : ''}${gap ? `<p class="notice gap">${t('compare.gap')}</p>` : ''}
    <article class="card gap">${vs(rows)}${h.n ? `<p class="table-note">${esc(t('simple.meetings', { name: a.username, wins: h.wins, draws: h.draws, losses: h.losses }))}</p>` : ''}</article>
    <div id="matchup"></div>
    <article class="card gap"><h3>${t('simple.styleDiff')}</h3><div id="compare-dna"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></div></article>
    <div class="below-grid">${[a, b].map((p) => `<article class="card"><h3>${esc(t('compare.repertoire', { name: p.username }))}</h3><p class="card-sub">${t('compare.asWhite')}</p><div class="mini-list">${openings(p, 'white')}</div><p class="card-sub">${t('compare.asBlack')}</p><div class="mini-list">${openings(p, 'black')}</div></article>`).join('')}</div>
    <div class="more-row">${goButton('compare:advanced', 'simple.allNumbers', 'primary')}</div>${scoringRule()}`;
  if (state.dataset.origin !== 'file') {
    slot.insertAdjacentHTML('beforeend', `<article class="card gap">${linkBox(t('link.shareCompare'), t('link.compareShareNote'))}</article>`);
    bindLinkBox(slot, buildLink({ compare: [a.username, b.username], speed }), `${a.username} vs ${b.username}`);
  }
  drawMatchup($('#matchup'), data.matchup, speed);
  bindShare(
    slot,
    {
      kicker: t('compare.kicker'),
      title: `${a.username} vs ${b.username}`,
      subtitle: t('compare.cardSubtitle', { count: data.sampleSize, speed: speed ? speedName(speed) : t('speed.all.inline') }),
      columns: [a.username, b.username],
      rows: rows.slice(0, 7),
      note: data.sampleSize < SMALL_SAMPLE ? t('compare.small', { n: data.sampleSize }) : '',
    },
    `compare-${a.username}-${b.username}.png`,
  );
  const target = $('#compare-dna');
  Promise.all(datasets.map((d) => report('dna', d, { window: viewState.compareWindow, speed: speed || null })))
    .then(([x, y]) => {
      if (!target.isConnected) return;
      const word = (d, key) => {
        const m = d.enough && d.metrics.find((v) => v.key === key);
        return m && m.value != null ? t('level.style.' + styleLevel(m.value)) : t('common.na');
      };
      const arch = (d) => (d.enough && d.archetype ? t('archetype.' + d.archetype.key) : t('common.na'));
      target.innerHTML = vs([
        [arch(x), t('dna.archetype'), arch(y)],
        ...['aggression', 'tactical', 'diversity', 'longGames', 'endgameReach'].map((k) => [word(x, k), t('metric.' + k), word(y, k)]),
      ]);
    })
    .catch((error) => (target.textContent = errorText(error)));
  bindSimple(slot);
}
