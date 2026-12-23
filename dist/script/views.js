// Chess DNA, Performance, Wrapped and Compare views. Bundled with script.js.
const viewState = {
  dnaWindow: 500,
  dnaSpeed: '',
  period: 'all',
  rival: '',
  compareWindow: 500,
  compareSpeed: '',
  comparison: null, // the latest comparison job: pending, result, error or cancelled
};
const SMALL_SAMPLE = 30;

const options = (items, selected) =>
  items.map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`).join('');
const speedChoices = () => [['', t('speed.all')], ...datasetSpeeds().map((s) => [s, speedName(s)])];
const scorePct = (r) => (r?.n ? pct(r.score) : '—');
const versus = (v) => (v == null ? '—' : `${signed(v * 100)}`);
const tile = (label, value, sub = '') =>
  `<div class="card kpi"><div class="kpi-top">${esc(label)}</div><strong>${esc(value)}</strong><small>${esc(sub)}</small></div>`;
const gameLink = (id) =>
  id ? ` <a href="https://lichess.org/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('common.openGame'))}">↗</a>` : '';
const simpleTable = (head, body) =>
  `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body || `<tr><td colspan="${head.length}">${t('common.noData')}</td></tr>`}</tbody></table></div>`;
const recordRows = (rows) =>
  rows
    .map(([label, r]) => `<tr><td>${esc(label)}</td><td>${num(r.n)}</td><td>${pct(r.winRate)}</td><td>${scorePct(r)}</td><td>${versus(r.vsExpected)}</td></tr>`)
    .join('');
const recordHead = () => ['', t('record.games'), t('record.winRate'), t('record.score'), t('record.vsExpected')];
const opponentName = (name) => name || t('common.unknown');

// Renders an async report, ignoring answers that arrive after the user moved on.
async function withReport(tab, task, draw) {
  const token = ++state.view;
  const target = $('#tab-content');
  if (!state.dataset) {
    const name = $('#username').value || t('dataset.aPlayer');
    target.innerHTML = `<div class="card empty"><strong>${t('dataset.needTitle')}</strong>${t('dataset.needText')}<p><button type="button" class="primary" id="load-example">${esc(t('dataset.analyze', { name }))}</button></p></div>`;
    $('#load-example').onclick = () => ($('#username').value ? $('#search-form').requestSubmit() : $('#username').focus());
    return;
  }
  target.innerHTML = `<div class="card empty"><span class="spinner"></span> ${t('common.calculating')}</div>`;
  try {
    const result = await task();
    if (token === state.view && state.tab === tab) draw(result);
  } catch (error) {
    if (token === state.view && state.tab === tab)
      target.innerHTML = `<div class="card empty"><strong>${t('view.failed')}</strong>${esc(errorText(error))}</div>`;
  }
}

function dnaView() {
  withReport(
    'dna',
    () => report('dna', state.dataset, { window: viewState.dnaWindow, speed: viewState.dnaSpeed || null }),
    drawDna,
  );
}

// Small line icons for the finding cards.
const FINDING_ICONS = {
  white: '<circle cx="12" cy="7" r="3.2"/><path d="M9 20h6l-1.4-8h-3.2zM8 20h8"/>',
  black: '<circle cx="12" cy="7" r="3.2" class="fill"/><path class="fill" d="M9 20h6l-1.4-8h-3.2z"/>',
  endgame: '<path d="M6 21V4M6 5h11l-2.5 3.5L17 12H6"/>',
  endgameReach: '<path d="M4 19h16M6 19l2-9 4 4 4-4 2 9M12 4v4M10 6h4"/>',
  timeLosses: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 3h5"/>',
  diversity: '<path d="M12 21v-6M12 15 6 9V4M12 15l6-6V4M12 15V4"/>',
  longGames: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>',
  aggression: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
};

const per100 = (v) => signed(Math.round(v * 1000) / 10);

function findingItem({ icon, title, level, value, unit, text, sample }) {
  return `<li class="finding"><span class="finding-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${FINDING_ICONS[icon]}</svg></span>
    <div><div class="finding-head"><h4>${esc(title)}</h4><span class="level level-${level}">${t('level.' + level)}</span></div>
    <p class="finding-value"><strong>${esc(value)}</strong> <span>${esc(unit)}</span></p>
    <p class="finding-text">${esc(text)}</p><p class="finding-sample">${esc(sample)}</p></div></li>`;
}

// A conclusion is drawn only when all its numbers arrived.
const completeInsight = (x) =>
  hasText('dna.subject.' + x?.subject) &&
  Number.isFinite(x.n) &&
  (x.subject === 'timeLosses' ? Number.isFinite(x.rate) : [x.delta, x.low, x.high].every(Number.isFinite));

function resultFinding(x) {
  const clock = x.subject === 'timeLosses';
  return findingItem({
    icon: x.subject,
    title: t('dna.subject.' + x.subject),
    level: x.level,
    value: clock ? pct(x.rate) : per100(x.delta),
    unit: t(clock ? 'find.unit.losses' : 'find.unit.delta'),
    text: clock ? t('find.timeLosses') : t(`find.${x.level}.${x.delta > 0 ? 'above' : 'below'}`),
    sample: clock
      ? t('find.sample.losses', { n: num(x.n) })
      : `${t('find.sample.games', { n: num(x.n) })} · ${t('find.interval', { low: per100(x.low), high: per100(x.high) })}`,
  });
}

const traitFinding = (x) =>
  findingItem({
    icon: x.key,
    title: t('trait.' + x.key),
    level: 'descriptive',
    value: x.key === 'diversity' ? num(Math.round(x.raw * 10) / 10) : pct(x.raw),
    unit: t('trait.unit.' + x.key),
    text: t('trait.text.' + x.key),
    sample: `${t('find.sample.games', { n: num(x.n) })} · ${t('find.score', { value: num(Math.round(x.score)) })}`,
  });

function checkedList(checks) {
  return `<ul class="checked-list">${checks
    .map((x) => `<li><span>${esc(t('dna.subject.' + x.subject))}</span><strong>${esc(per100(x.delta))}</strong><small>${esc(t('find.sample.games', { n: num(x.n) }))}</small></li>`)
    .join('')}</ul>`;
}

// Two cards: what stands out, and results worth a closer look.
function findingCards(d) {
  const all = [...(d.strengths || []), ...(d.weaknesses || []), ...(d.observations || [])].filter(completeInsight);
  const rank = (x) => (x.level === 'confirmed' ? 0 : x.level === 'preliminary' ? 1 : 2);
  const above = all.filter((x) => x.delta > 0).sort((a, b) => rank(a) - rank(b));
  const below = all.filter((x) => !(x.delta > 0)).sort((a, b) => rank(a) - rank(b));
  const checks = (d.checks || []).filter((x) => hasText('dna.subject.' + x.subject));
  const card = (kind, content) =>
    `<article class="card insight-card ${kind}"><h3>${t('dna.' + kind)}</h3><p class="card-sub">${t(`dna.${kind}.sub`)}</p>${content}</article>`;
  const list = (items) => (items.length ? `<ul class="finding-list">${items.join('')}</ul>` : '');
  const traits = list([...above.map(resultFinding), ...(d.traits || []).map(traitFinding)]);
  let areas = list(below.map(resultFinding));
  if (!checks.length) areas += `<p class="finding-empty">${t('dna.untestable', { n: d.minGames })}</p>`;
  else if (below.length) areas += `<details class="checked"><summary>${t('dna.checked')}</summary>${checkedList(checks)}</details>`;
  else areas += `<p class="finding-empty">${t('dna.noAreas')}</p><p class="checked-title">${t('dna.checked')}</p>${checkedList(checks)}`;
  return `<div class="insight-grid gap">${card('characteristics', traits || `<p class="finding-empty">${t('dna.noTraits')}</p>`)}${card('areas', areas)}</div>`;
}

const rawValue = (part) =>
  part.key === 'effective'
    ? num(Math.round(part.raw * 10) / 10)
    : part.key === 'delta'
      ? signed(Math.round(part.raw * 1000) / 10)
      : part.key === 'change'
        ? signed(part.raw)
        : pct(part.raw);
const bound = (part, v) =>
  part.key === 'effective' ? num(v) : part.key === 'change' ? signed(v) : part.key === 'delta' ? signed(v * 100) : pct(v);

// The explanation of one metric: all of it comes from the report already on screen.
function metricTip(m) {
  const line = (label, text) => `<p><b>${label}:</b> ${esc(text)}</p>`;
  const parts = m.parts
    .map((p) => `<li>${esc(t('part.' + p.key))}: <strong>${rawValue(p)}</strong> → ${num(Math.round(p.score))}</li>`)
    .join('');
  const method = m.parts.map((p) => `${t('part.' + p.key)}: ${t('tip.range', { low: bound(p, p.low), high: bound(p, p.high) })}`).join('; ');
  return `${line(t('tip.what'), t(`tip.${m.key}.what`))}${line(t('tip.how'), t(`tip.${m.key}.how`))}
    ${parts ? `<p><b>${t('tip.sample')}:</b></p><ul>${parts}</ul>` : ''}
    ${line(t('tip.high'), t(`tip.${m.key}.high`))}${line(t('tip.limits'), t(`tip.${m.key}.limits`))}
    <details><summary>${t('tip.method')}</summary><p>${esc(t(`tip.${m.key}.method`))}</p>${method ? `<p>${esc(method)}</p>` : ''}<p>${esc(t('tip.minimum', { n: m.minN }))}</p></details>`;
}

const interval = (low, high) => t('dna.interval', { low: num(Math.round(low)), high: num(Math.round(high)) });

// First line: the sample behind the number. Further notes go below it.
function metricDetail(m) {
  const sample = t(m.key === 'consistency' ? 'dna.sampleRated' : 'dna.sampleN', { n: m.n });
  const notes = [];
  if (m.note) notes.push(t('note.' + m.note));
  if (m.key === 'consistency')
    notes.push(m.verdict ? t('dna.ratio', { ratio: num(m.ratio), low: num(m.low), high: num(m.high), blocks: m.blocks }) : t('dna.need', { n: m.minN }));
  else if (m.value == null) notes.push(t('dna.need', { n: m.minN }));
  if (m.ci) notes.push(interval(...m.ci));
  if (m.verdict && m.key === 'endgame') notes.push(t('dna.endgame.' + m.verdict));
  if (m.key === 'progression' && m.value != null) notes.push(`${speedName(m.speed)}: ${signed(m.parts[0].raw)}`);
  return { sample, notes: notes.join(' · ') };
}

// "66/100", a verdict, or n/a. Never a zero in place of missing data.
const metricValue = (m) =>
  m.key === 'consistency' && m.verdict ? t('variability.' + m.verdict) : m.value == null ? t('common.na') : `${num(Math.round(m.value))}/100`;

const meter = (value) =>
  `<span class="meter${value == null ? ' empty' : ''}" aria-hidden="true">${value == null ? '' : `<i style="width:${Math.max(0, Math.min(100, value))}%"></i>`}</span>`;

function metricRow(m) {
  const name = t('metric.' + m.key),
    detail = metricDetail(m);
  return `<div class="dna-metric" data-metric="${m.key}"><div class="dna-head"><span class="dna-name">${esc(name)}</span><button type="button" class="info" aria-expanded="false" aria-controls="tip-${m.key}" aria-label="${esc(t('tip.about', { name }))}">ⓘ</button><strong>${esc(metricValue(m))}</strong></div>
    <div class="tip" id="tip-${m.key}" role="group" aria-label="${esc(name)}" hidden><div class="tip-head"><strong>${esc(name)}</strong><button type="button" class="tip-close" aria-label="${esc(t('common.close'))}">×</button></div>${metricTip(m)}</div>
    ${m.key === 'consistency' ? '' : meter(m.value)}<small class="dna-sample">${esc(detail.sample)}</small>${detail.notes ? `<small class="muted">${esc(detail.notes)}</small>` : ''}</div>`;
}

function archetypeWhy(d) {
  const a = d.archetype;
  if (!a) return '';
  const name = (key) => t(`archetype.${key}`);
  // "High" or "low" only when the number really is on that side of the scale.
  const feature = (r) => {
    const side = r.inverted ? (r.value <= 45 ? 'low' : 'mid') : r.value >= 55 ? 'high' : 'mid';
    return t('dna.why.' + side, { metric: t('metric.' + r.metric), value: num(Math.round(r.value)) });
  };
  const lines = [
    a.key === 'balanced'
      ? t('dna.why.balanced', { threshold: a.threshold, name: name(a.scores[0].key), score: num(a.scores[0].score) })
      : t('dna.why.chosen', { features: a.reasons.map(feature).join(', '), score: num(a.scores[0].score) }),
  ];
  if (a.closeCall) lines.push(t('dna.closeCall', { name: name(a.runnerUp) }));
  const s = a.stability;
  lines.push(
    !s ? t('dna.stability.short') : s.same ? t('dna.stability.same') : t('dna.stability.differs', { older: name(s.older), newer: name(s.newer) }),
  );
  return lines.map((line) => `<p class="muted">${esc(line)}</p>`).join('');
}

const scoreRows = (a) =>
  (a?.scores || [])
    .map(
      (s) =>
        `<div class="score-row${s.key === a.key ? ' chosen' : ''}"><div class="dna-head"><span class="dna-name">${esc(t(`archetype.${s.key}`))}</span><strong>${s.score == null ? esc(t('common.na')) : `${num(Math.round(s.score))}/100`}</strong></div>${meter(s.score)}<small class="muted">${esc(t(`archetype.${s.key}.formula`))}</small></div>`,
    )
    .join('') || `<p class="muted">${t('common.noData')}</p>`;

function drawDna(d) {
  const sizes = [100, 200, 300, 500].map((n) => [n, t('dna.last', { n })]);
  const controls = `<div class="controls"><select id="dna-window" aria-label="${esc(t('dna.sample'))}">${options(
    [...sizes, [5000, t('dna.all')]],
    viewState.dnaWindow,
  )}</select><select id="dna-speed" aria-label="${esc(t('search.speed'))}">${options(speedChoices(), viewState.dnaSpeed)}</select></div>`;
  const a = d.archetype;
  const title = a ? t(`archetype.${a.key}`) : t('dna.noArchetype');
  let body;
  if (!d.enough)
    body = `<div class="card empty"><strong>${t('dna.tooFewTitle')}</strong>${t('dna.tooFew', { min: d.minGames, n: d.n })}</div>`;
  else {
    const prefs = ['white', 'black']
      .flatMap((c) => d.openings[c].map((o) => [`${t('color.' + c)} · ${openingName(o.name)}`, o]));
    const group = (key) =>
      `<article class="card dna-group"><h3>${t(`dna.group.${key}`)}</h3><p class="card-sub">${t(`dna.group.${key}.note`)}</p><div class="dna-bars">${d.metrics
        .filter((m) => m.group === key)
        .map(metricRow)
        .join('')}</div></article>`;
    const warnings = [t('dna.scalesNote')];
    const mixed = Object.entries(d.speeds);
    if (mixed.length > 1) warnings.push(t('dna.mixed', { list: mixed.map(([s, n]) => `${speedName(s)} — ${num(n)}`).join(', ') }));
    if (d.provisional) warnings.push(t('dna.provisional', { n: d.provisional }));
    const chip = (label, value) => `<div class="chip"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
    body = `<article class="card dna-hero"><div class="hero-top"><span class="eyebrow">${t('tab.dna')}</span><span class="profile-badge">${t('dna.badge')}</span></div>
      <p class="hero-player">${esc(state.dataset.username)}</p><h2>${esc(title)}</h2><p class="hero-text">${esc(a ? t(`archetype.${a.key}.text`) : t('dna.noArchetypeText'))}</p>
      <div class="chips">${chip(t('dna.chip.games'), num(d.n))}${chip(t('dna.chip.period'), `${date(d.from)} – ${date(d.to)}`)}${chip(t('dna.chip.speed'), viewState.dnaSpeed ? speedName(viewState.dnaSpeed) : t('speed.all'))}</div>
      <div class="hero-why">${archetypeWhy(d)}</div>${shareButtons()}</article>
    <div class="below-grid dna-groups">${group('style')}${group('performance')}</div>
    <div class="notice stat-note gap"><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>
    ${findingCards(d)}
    <p class="table-note">${t('dna.insightNote')}</p>
    <div class="below-grid"><article class="card"><h3>${t('dna.scores')}</h3><div class="score-list">${scoreRows(a)}</div><p class="table-note">${t('dna.rulesNote', { threshold: a?.threshold ?? 55 })}</p></article>
    <article class="card"><h3>${t('dna.colorLength')}</h3>${simpleTable(recordHead(), recordRows([[t('color.white'), d.colors.white], [t('color.black'), d.colors.black], ...d.lengths.map((r) => [t('length.' + r.key), r])]))}<p class="table-note">${t('dna.lengthNote')}</p></article></div>
    <div class="below-grid"><article class="card"><h3>${t('dna.preferences')}</h3>${simpleTable(recordHead(), recordRows(prefs))}</article>
    <article class="card"><h3>${t('dna.progression')}</h3>${simpleTable([t('search.speed'), t('record.games'), t('dna.from'), t('dna.to'), t('dna.change'), t('dna.trend')], d.progression.map((p) => `<tr><td>${esc(speedName(p.speed))}</td><td>${num(p.n)}</td><td>${num(p.start)}</td><td>${num(p.end)}</td><td>${signed(p.change)}</td><td>${signed(p.per100)}</td></tr>`).join(''))}<p class="table-note">${t('dna.trendNote')}</p></article></div>`;
  }
  const note = !viewState.dnaSpeed && datasetSpeeds().length > 1 ? `<p class="table-note">${t('dna.ownFilter')}</p>` : '';
  if (isSimple() && d.enough) body = simpleDnaBody(d);
  // Imported files may not belong to a Lichess account, so they get no links.
  const linkable = d.enough && state.dataset.origin !== 'file';
  const challenge = linkable
    ? linkBox(t('link.dnaTitle'), t('link.dnaNote'), `<button type="button" class="secondary" data-link="friend">${t('link.friend')}</button>`)
    : '';
  $('#tab-content').innerHTML = controls + (isSimple() ? '' : note) + body + (challenge && `<article class="card gap">${challenge}</article>`);
  bindSimple($('#tab-content'));
  if (linkable) {
    bindLinkBox($('#tab-content'), buildLink({ compare: [state.dataset.username], speed: viewState.dnaSpeed }), t('link.dnaTitle'));
    $('[data-link="friend"]').onclick = () => {
      state.tab = 'compare';
      render();
      $('#rival')?.focus();
    };
  }
  $('#dna-window').onchange = (e) => {
    viewState.dnaWindow = Number(e.target.value);
    dnaView();
  };
  $('#dna-speed').onchange = (e) => {
    viewState.dnaSpeed = e.target.value;
    dnaView();
  };
  bindTips($('#tab-content'));
  if (d.enough) {
    const cardMetric = (m) => ({
      label: t('metric.' + m.key),
      sub: t('card.sample', { n: m.n }),
      value: m.key === 'consistency' ? undefined : m.value,
      text: metricValue(m),
    });
    bindShare(
      $('#tab-content'),
      {
        kicker: `Lichess · ${t('tab.dna')}`,
        overline: state.dataset.username,
        title: a ? title : t('card.dnaTitle'),
        subtitle: t('card.dnaSubtitle', {
          name: `${date(d.from)} – ${date(d.to)}`,
          count: d.n,
          speed: viewState.dnaSpeed ? speedName(viewState.dnaSpeed) : t('speed.all.inline'),
        }),
        badge: t('dna.badge'),
        sections: (isSimple() ? ['style'] : ['style', 'performance']).map((key) => ({
          title: t(`dna.group.${key}`),
          bars: isSimple()
            ? styleTraits(d).map((m) => ({ label: t('metric.' + m.key), sub: '', value: m.value, text: t('level.style.' + styleLevel(m.value)) }))
            : d.metrics.filter((m) => m.group === key).map(cardMetric),
        })),
        large: isSimple(),
        note: isSimple() ? t('card.dnaSimpleNote') : t('card.dnaNote', { record: `${d.record.wins} / ${d.record.draws} / ${d.record.losses}` }),
      },
      `chess-dna-${state.dataset.username}.png`,
    );
  }
}

function performanceView() {
  const all = state.dataset ? report('wrapped', state.dataset, wrappedOptions('all')) : null;
  forecast();
  $('#tab-content').insertAdjacentHTML('afterbegin', '<div id="by-speed"></div>');
  const slot = $('#by-speed');
  all?.then((w) => {
    if (!slot.isConnected || !w.speeds) return;
    slot.innerHTML = `<article class="card gap-bottom"><h3>${t('forecast.bySpeed')}</h3><p class="card-sub">${t('forecast.bySpeedSub')}</p>${simpleTable(recordHead(), recordRows(w.speeds.map((s) => [speedName(s.speed), s])))}</article>`;
  }).catch((error) => (slot.textContent = errorText(error)));
}

const wrappedOptions = (period) => ({
  period,
  requested: state.dataset.requested,
  truncated: state.dataset.truncated,
  sourceSpeed: state.dataset.sourceSpeed,
});
const periodLabel = (p) => (p === 'all' ? t('wrapped.history') : p.length === 4 ? p : monthName(p));

function wrappedView() {
  withReport('wrapped', () => report('wrapped', state.dataset, wrappedOptions(viewState.period)), drawWrapped);
}

function achievement(a) {
  const name = opponentName(a.opponent);
  const [value, detail] = {
    activeDays: () => [num(a.value), t('achievement.activeDays.text')],
    dailyStreak: () => [t('common.days', { count: a.value }), t('achievement.dailyStreak.text')],
    busiestDay: () => [gameCount(a.value), date(a.date)],
    topWin: () => [num(a.value), t('achievement.topWin.text', { name })],
    upset: () => [signed(a.value), t('achievement.upset.text', { name })],
    fastestMate: () => [t('common.moves', { count: a.value }), t('achievement.fastestMate.text', { count: a.count })],
  }[a.key]();
  return `<div class="mini-row"><span class="label">${t('achievement.' + a.key)} <span class="muted">${esc(detail)}</span></span><strong>${esc(value)}</strong>${gameLink(a.id)}</div>`;
}

function drawWrapped(w) {
  const years = [...new Set(w.months.map((m) => m.slice(0, 4)))].reverse();
  const choices = [['all', t('wrapped.allHistory')], ...years.map((y) => [y, t('wrapped.year', { year: y })]), ...[...w.months].reverse().map((m) => [m, monthName(m)])];
  const c = w.coverage;
  const complete = c.complete && state.dataset.origin === 'lichess';
  const coverage =
    state.dataset.origin === 'file'
      ? t('wrapped.fromFile')
      : complete
        ? c.speedFilter
          ? t('wrapped.completeSpeed', { speed: speedName(c.speedFilter) })
          : t('wrapped.complete')
        : t('wrapped.partial', { limit: c.limit, date: c.oldest ? date(c.oldest) : '—' });
  const more = state.dataset.origin === 'lichess' && !c.complete && state.dataset.requested < 5000;
  const controls = `<div class="controls"><select id="period" aria-label="${esc(t('wrapped.period'))}">${options(choices, viewState.period)}</select></div><p class="notice${complete ? '' : ' warn'}">${esc(coverage)} ${t('wrapped.excluded')}${more ? ` <button type="button" class="text-button" id="load-more">${t('wrapped.loadMore', { n: 5000 })}</button>` : ''}</p>`;
  let body = `<div class="card empty">${t('wrapped.noGames')}</div>`;
  let card = null;
  if (w.n) {
    const top = w.openings.white[0]?.name || w.openings.black[0]?.name;
    const measured = w.time.measured ? duration(w.time.seconds) : '—';
    const best = w.bestMonth ? monthName(w.bestMonth.month) : '—';
    const longest = w.longestGame ? t('common.moves', { count: w.longestGame.moves }) : '—';
    body = `<article class="card hero"><span class="eyebrow">LICHESS WRAPPED · ${esc(periodLabel(w.period).toLocaleUpperCase(locale()))}</span><h2>${t('wrapped.played', { count: w.n })}</h2><p>${date(w.first)} – ${date(w.last)}</p>${shareButtons()}</article>
    <div class="kpi-grid gap">${tile(t('wrapped.time'), measured, w.time.measured ? t('wrapped.measured', { m: w.time.measured, n: w.n }) : t('wrapped.noTimestamps'))}${tile(t('wrapped.favorite'), w.favoriteControl?.label || '—', w.favoriteControl ? gameCount(w.favoriteControl.n) : t('wrapped.noClock'))}${tile(t('wrapped.streak'), num(w.winStreak.length), w.winStreak.length ? `${date(w.winStreak.from)} – ${date(w.winStreak.to)}` : '')}${tile(t('wrapped.bestMonth'), best, w.bestMonth ? t('wrapped.monthScore', { score: pct(w.bestMonth.score), n: w.bestMonth.n }) : t('wrapped.monthNeeds'))}${tile(t('wrapped.winWhite'), pct(w.colors.white.winRate), gameCount(w.colors.white.n))}${tile(t('wrapped.winBlack'), pct(w.colors.black.winRate), gameCount(w.colors.black.n))}${tile(t('wrapped.longest'), longest, w.longestGame ? t('wrapped.vs', { name: opponentName(w.longestGame.opponent) }) : t('wrapped.noMoves'))}${tile(t('wrapped.duration'), w.longestDuration ? duration(w.longestDuration.seconds) : '—', w.longestDuration ? t('wrapped.vs', { name: opponentName(w.longestDuration.opponent) }) : '')}</div>
    <div class="below-grid"><article class="card"><h3>${t('wrapped.achievements')}</h3><div class="mini-list">${w.achievements.map(achievement).join('')}${w.longestGame?.id ? `<div class="mini-row"><span class="label">${t('wrapped.openLongest')}</span>${gameLink(w.longestGame.id)}</div>` : ''}</div></article>
    <article class="card"><h3>${t('wrapped.openings')}</h3>${simpleTable([t('openings.colorColumn'), t('openings.name'), t('record.games')], ['white', 'black'].flatMap((color) => w.openings[color].map((o) => `<tr><td>${t('color.' + color)}</td><td class="wrap">${esc(openingName(o.name))}</td><td>${num(o.n)}</td></tr>`)).join(''))}</article></div>
    <article class="card gap"><h3>${t('wrapped.ratings')}</h3>${simpleTable([t('search.speed'), t('dna.from'), t('dna.to'), t('dna.change'), t('wrapped.peak'), t('wrapped.historyColumn')], Object.entries(w.ratings).map(([s, r]) => `<tr><td>${esc(speedName(s))}</td><td>${num(r.start)}</td><td>${num(r.end)}</td><td>${signed(r.change)}</td><td>${num(r.peak)}</td><td>${sparkline(r.history.map((p) => p.rating))}</td></tr>`).join(''))}</article>
    <article class="card gap"><h3>${t('wrapped.monthly')}</h3>${simpleTable(recordHead(), recordRows(w.monthly.map((m) => [monthName(m.month), m])))}</article>`;
    if (isSimple())
      body = `<article class="card hero"><span class="eyebrow">LICHESS WRAPPED · ${esc(periodLabel(w.period).toLocaleUpperCase(locale()))}</span><h2>${t('wrapped.played', { count: w.n })}</h2><p>${date(w.first)} – ${date(w.last)}</p>${shareButtons()}</article>
      <div class="kpi-grid gap">${tile(t('wrapped.time'), measured, w.time.measured < w.n ? t('wrapped.measured', { m: w.time.measured, n: w.n }) : '')}${tile(t('wrapped.favorite'), w.favoriteControl?.label || '—')}${tile(t('wrapped.streak'), num(w.winStreak.length))}${tile(t('wrapped.bestMonth'), best)}${tile(t('wrapped.winWhite'), pct(w.colors.white.winRate), gameCount(w.colors.white.n))}${tile(t('wrapped.winBlack'), pct(w.colors.black.winRate), gameCount(w.colors.black.n))}</div>
      <div class="below-grid"><article class="card"><h3>${t('wrapped.openings')}</h3><div class="mini-list">${['white', 'black'].flatMap((color) => w.openings[color].slice(0, 2).map((o) => `<div class="mini-row"><span class="label">${esc(openingName(o.name))} <span class="muted">${t('color.' + color)}</span></span><strong>${gameCount(o.n)}</strong></div>`)).join('')}</div></article><article class="card"><h3>${t('wrapped.achievements')}</h3><div class="mini-list">${w.achievements.slice(0, 4).map(achievement).join('')}</div></article></div>
      <div class="more-row">${goButton('wrapped:advanced', 'simple.allNumbers', 'primary')}</div>`;
    card = {
      kicker: 'Lichess Wrapped',
      title: periodLabel(w.period),
      subtitle: `${state.dataset.username}${complete ? '' : ' · ' + t('wrapped.partialSample')}`,
      hero: [num(w.n), t('card.gamesPlayed', { count: w.n })],
      stats: [
        [t('wrapped.winWhite'), pct(w.colors.white.winRate)],
        [t('wrapped.winBlack'), pct(w.colors.black.winRate)],
        [t('wrapped.streak'), num(w.winStreak.length)],
        [t('wrapped.time'), measured],
        [t('wrapped.favorite'), w.favoriteControl?.label || '—'],
        [t('wrapped.bestMonth'), best],
      ],
      banner: top ? [t('wrapped.mostPlayed'), openingName(top)] : null,
      note: t('wrapped.cardNote', { from: date(w.first), to: date(w.last) }) + (w.time.measured < w.n ? ' · ' + t('wrapped.cardMeasured', { n: w.time.measured }) : ''),
    };
  }
  $('#tab-content').innerHTML = controls + body;
  bindSimple($('#tab-content'));
  $('#period').onchange = (e) => {
    viewState.period = e.target.value;
    wrappedView();
  };
  if ($('#load-more')) $('#load-more').onclick = () => runSearch(state.dataset.username, state.dataset.sourceSpeed, 5000);
  if (card) bindShare($('#tab-content'), card, `lichess-wrapped-${state.dataset.username}-${w.period}.png`);
}

function sparkline(values) {
  if (values.length < 2) return '—';
  const lo = Math.min(...values),
    span = Math.max(...values) - lo || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 140).toFixed(1)},${(28 - ((v - lo) / span) * 26).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 140 30" aria-hidden="true"><polyline points="${points.join(' ')}" fill="none" style="stroke:var(--accent-text)" stroke-width="2"/></svg>`;
}

function compareView() {
  state.view++;
  const speeds = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
  $('#tab-content').innerHTML = `<div class="section-title"><h2>${t('compare.title')}</h2><p>${t('compare.subtitle')}</p></div><form id="compare-form" class="controls"><input id="rival" type="search" placeholder="${esc(t('compare.rival'))}" value="${esc(viewState.rival)}" maxlength="30" required aria-label="${esc(t('compare.rivalLabel'))}"><select id="compare-speed" aria-label="${esc(t('search.speed'))}">${options([['', t('speed.all')], ...speeds.map((s) => [s, speedName(s)])], viewState.compareSpeed)}</select><select id="compare-window" aria-label="${esc(t('dna.sample'))}">${options([100, 300, 500].map((n) => [n, t('compare.upTo', { n })]), viewState.compareWindow)}</select><button class="primary" type="submit">${t('compare.submit')}</button></form><div id="comparison"></div>`;
  $('#rival').oninput = (e) => (viewState.rival = e.target.value.trim());
  $('#compare-speed').onchange = (e) => (viewState.compareSpeed = e.target.value);
  $('#compare-window').onchange = (e) => (viewState.compareWindow = Number(e.target.value));
  $('#compare-form').onsubmit = (e) => {
    e.preventDefault();
    viewState.rival = $('#rival').value.trim();
    runComparison();
  };
  paintComparison();
}

// Draws the current comparison job, if the Compare tab is on screen.
function paintComparison() {
  const slot = $('#comparison'),
    job = viewState.comparison;
  if (!slot || state.tab !== 'compare') return;
  if (!job || job.owner?.username !== state.dataset?.username) {
    slot.innerHTML = `<div class="card empty"><p>${t('compare.intro')}</p><button type="button" class="secondary" id="to-scout">${t('compare.toScout')}</button></div>`;
    $('#to-scout').onclick = () => showScout();
  }
  else if (job.pending) {
    const p = job.progress;
    const step = !p
      ? ''
      : p.stage === 'games'
        ? t('status.games', { n: p.count || 0, max: p.max })
        : t('status.' + p.stage);
    slot.innerHTML = `<div class="card empty"><span class="spinner"></span> ${esc(p ? t('compare.loadingName', { name: p.name }) : t('compare.loading'))}<p class="muted">${esc(step)}</p><button type="button" class="secondary" id="compare-cancel">${t('common.cancel')}</button></div>`;
    $('#compare-cancel').onclick = () => {
      job.controller.abort();
      job.pending = false;
      paintComparison();
    };
  } else if (job.result) (isSimple() && job.result.data.sampleSize ? simpleComparison : drawComparison)(job.result);
  else if (job.error === 'same') slot.innerHTML = `<div class="card empty">${t('compare.same')}</div>`;
  else if (job.error) slot.innerHTML = `<div class="card empty"><strong>${t('compare.failed')}</strong>${esc(errorText(job.error))}</div>`;
  else slot.innerHTML = `<div class="card empty">${t('status.cancelled')}</div>`;
}

async function runComparison() {
  viewState.comparison?.controller.abort();
  matchSettings.speed = '';
  const owner = state.dataset,
    ownerProfile = state.profile,
    speed = viewState.compareSpeed,
    window_ = viewState.compareWindow,
    rival = viewState.rival,
    controller = new AbortController();
  const job = (viewState.comparison = { controller, owner, pending: true });
  const me = owner?.username || state.profile.username;
  if (rival.toLowerCase() === me.toLowerCase()) {
    Object.assign(job, { pending: false, error: 'same' });
    paintComparison();
    return;
  }
  paintComparison();
  const load = async (name) => {
    const data = await loadPlayer(name, {
      speed: speed || 'all',
      max: window_,
      signal: controller.signal,
      onProgress: (progress) => {
        job.progress = { ...progress, name };
        if (viewState.comparison === job && job.pending) paintComparison();
      },
    });
    return { dataset: data.dataset, profile: data.profile };
  };
  try {
    // Reuse the loaded games only when they were downloaded the same way.
    const covers =
      owner &&
      (owner.origin === 'file' ||
        (owner.sourceSpeed === (speed || 'all') && (owner.requested >= window_ || !owner.truncated)));
    const mine = covers ? { dataset: owner, profile: ownerProfile } : await load(me);
    const rivalData = await load(rival);
    const theirs = rivalData.dataset;
    // Only the ratings go to the forecast, so the report cache key stays small.
    const profiles = { a: mine.profile?.perfs || {}, b: rivalData.profile?.perfs || {} };
    const data = await report('compare', mine.dataset, { speed: speed || null, window: window_, profiles }, theirs);
    const table = await crosstable(me, theirs.username).catch(() => null);
    job.result = { data, table, speed, datasets: [mine.dataset, theirs] };
  } catch (error) {
    if (!controller.signal.aborted) job.error = error;
  }
  job.pending = false;
  if (viewState.comparison === job) paintComparison();
}

function drawComparison({ data, table, speed }) {
  const { a, b } = data,
    slot = $('#comparison');
  if (!data.sampleSize) {
    slot.innerHTML = `<div id="matchup"></div><div class="card empty gap">${t('compare.none')}</div>`;
    drawMatchup($('#matchup'), data.matchup, speed);
    return;
  }
  const shared = Object.keys(a.ratings).filter((s) => b.ratings[s]);
  const gap = shared.some((s) => Math.abs(a.ratings[s].end - b.ratings[s].end) >= 200);
  const variability = (c) => (c ? `${t('variability.' + c.verdict)} (${num(c.ratio)})` : '—');
  const rows = [
    ...shared.flatMap((s) => [
      [num(a.ratings[s].end), t('compare.rating', { speed: speedName(s) }), num(b.ratings[s].end)],
      [signed(a.ratings[s].change), t('compare.ratingChange', { speed: speedName(s) }), signed(b.ratings[s].change)],
    ]),
    [pct(a.record.winRate), t('record.winRate'), pct(b.record.winRate)],
    [pct(a.record.score), t('record.score'), pct(b.record.score)],
    [versus(a.record.vsExpected), t('record.vsExpected'), versus(b.record.vsExpected)],
    [variability(a.consistency), t('compare.consistency'), variability(b.consistency)],
    [num(a.gamesPerActiveDay), t('compare.perDay'), num(b.gamesPerActiveDay)],
    [num(a.activeDays), t('compare.activeDays'), num(b.activeDays)],
  ];
  const key = a.username.toLowerCase();
  const score = table?.users && Object.entries(table.users);
  const allTime = score && table.nbGames ? score.find(([n]) => n === key)?.[1] : null;
  const other = score && score.find(([n]) => n !== key)?.[1];
  const total = !table ? t('compare.allTimeUnavailable') : allTime == null ? t('compare.noMeetings') : `${num(allTime)} : ${num(other)}`;
  const h = data.headToHead;
  const table3 = (items) =>
    simpleTable([esc(a.username), t('compare.metric'), esc(b.username)], items.map((r) => `<tr><td><strong>${r[0]}</strong></td><td class="muted">${esc(r[1])}</td><td><strong>${r[2]}</strong></td></tr>`).join(''));
  const modeRows = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence']
    .filter((s) => a.speeds[s] || b.speeds[s])
    .map((s) => [a.speeds[s] ? `${pct(a.speeds[s].score)} (${num(a.speeds[s].n)})` : '—', t('compare.speedScore', { speed: speedName(s) }), b.speeds[s] ? `${pct(b.speeds[s].score)} (${num(b.speeds[s].n)})` : '—']);
  const openingList = (p, color) =>
    p.openings[color].map((o) => `<div class="mini-row"><span class="label">${esc(openingName(o.name))}</span><strong>${pct(o.share)}</strong></div>`).join('') || `<p class="muted">${t('compare.noOpenings')}</p>`;
  const small = data.sampleSize < SMALL_SAMPLE ? `<p class="notice warn">${t('compare.small', { n: data.sampleSize })}</p>` : '';
  slot.innerHTML = `<article class="card hero"><span class="eyebrow">${t('compare.each', { count: data.sampleSize })}</span><h2>${esc(a.username)} vs ${esc(b.username)}</h2><p>${esc(a.username)}: ${date(a.from)} – ${date(a.to)} · ${esc(b.username)}: ${date(b.from)} – ${date(b.to)}</p>${shareButtons()}</article><div id="matchup"></div>${small}${gap ? `<p class="notice gap">${t('compare.gap')}</p>` : ''}
  <article class="card gap">${table3(rows)}<p class="table-note">${t('compare.note')}</p></article>
  <div class="below-grid"><article class="card"><h3>${t('compare.bySpeed')}</h3>${table3(modeRows)}</article><article class="card"><h3>${t('compare.h2h')}</h3><div class="mini-list"><div class="mini-row"><span class="label">${t('compare.allTime')}</span><strong>${total}</strong></div><div class="mini-row"><span class="label">${t('compare.meetings')}</span><strong>${num(h.n)}</strong></div>${h.n ? `<div class="mini-row"><span class="label">${esc(t('compare.record', { name: a.username }))}</span><strong>${h.wins} / ${h.draws} / ${h.losses}</strong></div>` : ''}</div></article></div>
  <div class="below-grid">${[a, b].map((p) => `<article class="card"><h3>${esc(t('compare.repertoire', { name: p.username }))}</h3><p class="card-sub">${t('compare.asWhite')}</p><div class="mini-list">${openingList(p, 'white')}</div><p class="card-sub">${t('compare.asBlack')}</p><div class="mini-list">${openingList(p, 'black')}</div></article>`).join('')}</div>`;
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
      rows: rows.slice(0, 9),
      note:
        (data.sampleSize < SMALL_SAMPLE ? t('compare.small', { n: data.sampleSize }) + ' ' : '') +
        t('compare.and', { a: date(a.from), b: date(a.to), c: date(b.from), d: date(b.to) }),
    },
    `compare-${a.username}-${b.username}.png`,
  );
}
