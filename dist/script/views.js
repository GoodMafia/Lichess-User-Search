// Chess DNA, Performance, Wrapped and Compare views. Bundled with script.js.
const viewState = {
  dnaWindow: 500,
  dnaSpeed: null, // null: the time control of the header, 'all': every one, else the one chosen here
  period: 'all',
  rival: '',
  rivalPlatform: '', // empty: the same site as the first player
  comparePlatform: '',
  firstName: null,
  compareWindow: 500,
  compareSpeed: '',
  comparison: null, // the latest comparison job: pending, result, error or cancelled
};
const SMALL_SAMPLE = 30;
// The time control of Chess DNA, '' for all. It follows the header, so that every section
// speaks about the same games, unless there are too few of them for a style.
function dnaSpeed() {
  if (viewState.dnaSpeed != null) return viewState.dnaSpeed === 'all' ? '' : viewState.dnaSpeed;
  return state.games.filter((g) => g.speed === state.speed).length >= SMALL_SAMPLE ? state.speed : '';
}
const dnaOptions = () => ({ window: viewState.dnaWindow, speed: dnaSpeed() || null });
const lowerFirst = (text) => text.charAt(0).toLocaleLowerCase(locale()) + text.slice(1);
// The player's type in words. "All-rounder" is an answer too: it says which type is nearest
// and which trait still stands out.
function typeWords(d, own = isSimple()) {
  const a = d?.enough && d.archetype;
  if (!a) return null;
  if (a.key !== 'balanced') return { key: a.key, title: t(`archetype.${a.key}`), text: t(own ? `simple.archetype.${a.key}` : `archetype.${a.key}.text`) };
  const near = a.scores?.[0],
    top = topTraits(d.metrics).find((m) => styleLevel(m.value) !== 'mid');
  return {
    key: a.key,
    title: t('archetype.balanced'),
    text: [
      near ? t('type.near', { name: t(`archetype.${near.key}`), score: num(Math.round(near.score * 10) / 10), threshold: a.threshold }) : t('archetype.balanced.text'),
      top && t('type.most', { trait: lowerFirst(t(`identity.trait.${top.key}.${styleLevel(top.value)}`)) }),
    ].filter(Boolean).join(' '),
  };
}

const options = (items, selected) =>
  items.map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`).join('');
const speedChoices = () => [['', t('speed.all')], ...datasetSpeeds().map((s) => [s, speedName(s)])];
const scorePct = (r) => (r?.n ? pct(r.score) : '—');
const versus = (v) => (v == null ? '—' : `${signed(v * 100)}`);
// A number and its unit stay on one line; long values get a smaller size.
const keepUnits = (value) => String(value).replace(/(\d)\s(?=[^\d\s])/g, '$1\u00a0');
// Every tile has the same three lines in the same type, so none is taller than its row.
const tile = (label, value, sub = '') =>
  `<div class="card tile"><span>${esc(label)}</span><strong>${esc(keepUnits(value))}</strong><small>${esc(sub || '—')}</small></div>`;
// "Декабрь 2026" / "December 2026": no "г.", starting with a capital letter.
const monthTitle = (m) => {
  const name = monthName(m).replace(/\s*г\.$/, '');
  return name.charAt(0).toLocaleUpperCase(locale()) + name.slice(1);
};
const shortTime = (s) => (s < 60 ? t('common.seconds', { n: num(Math.round(s)) }) : s < 3600 ? t('common.minSec', { m: Math.floor(s / 60), s: Math.round(s) % 60 }) : duration(s));
// Lichess shows quarter-minute controls as fractions.
const clockName = (label) => String(label || '—').replace(/^0?\.25\+/, '¼+').replace(/^0?\.5\+/, '½+').replace(/^0?\.75\+/, '¾+');
const gameLink = (id) =>
  id ? ` <a href="${gameUrl(id)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('common.openGame'))}">↗</a>` : '';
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
    target.innerHTML = `<div class="card empty"><strong>${t('empty.title')}</strong>${t('empty.text')}</div>`;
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
    // The advice is the same one that Overview and Training give, so it is asked for together.
    () => Promise.all([report('dna', state.dataset, dnaOptions()), isSimple() ? mainWeak() : null]),
    ([d, weak]) => drawDna(d, weak),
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

// The traits that stand out most: farthest from the middle of the scale.
const topTraits = (metrics) =>
  metrics
    .filter((m) => m.group === 'style' && m.value != null)
    .sort((a, b) => Math.abs(b.value - 50) - Math.abs(a.value - 50))
    .slice(0, 3);
// A bar is filled by whole squares; the exact number stands next to it.
const squares = (value) => (value > 0 ? Math.max(10, Math.round(value / 10) * 10) : value);

// A style trait is a row of ten squares, filled to its score.
const rank = (metric) => meter(metric.value == null ? null : squares(metric.value));

// The short version of the same five bars, for places without explanations.
const strandList = (metrics) =>
  `<div class="strand-list">${metrics.map((m) => `<div class="strand-short"><span>${esc(t('metric.' + m.key))}</span><strong>${m.value == null ? '—' : num(Math.round(m.value))}</strong>${rank(m)}</div>`).join('')}</div>`;

// The signature of the page: five bars of ten squares, one per style metric. The value
// stands next to the name, the plain explanation under the bar, the method behind the ⓘ.
function dnaStrands(d, style = d.metrics.filter((m) => m.group === 'style')) {
  const samples = new Set(style.filter((m) => m.value != null).map((m) => metricDetail(m).sample));
  const shared = !isSimple() && samples.size === 1 ? [...samples][0] : '';
  const rows = style
    .map((m) => {
      const name = t('metric.' + m.key),
        known = m.value != null,
        detail = metricDetail(m);
      return `<div class="dna-metric strand" data-metric="${m.key}"><div class="dna-head"><span class="dna-name">${esc(name)}</span><button type="button" class="info" aria-expanded="false" aria-controls="tip-${m.key}" aria-label="${esc(t('tip.about', { name }))}">ⓘ</button><strong>${esc(metricValue(m))}</strong></div>
      <div class="tip" id="tip-${m.key}" role="group" aria-label="${esc(name)}" hidden><div class="tip-head"><strong>${esc(name)}</strong><button type="button" class="tip-close" aria-label="${esc(t('common.close'))}">×</button></div>${metricTip(m)}</div>
      ${rank(m)}<p class="strand-text">${esc(known ? t(`simple.trait.${m.key}.${styleLevel(m.value)}`) : detail.sample)}</p>${isSimple() || !known ? '' : `${shared ? '' : `<small class="dna-sample">${esc(detail.sample)}</small>`}${detail.notes ? `<small class="muted">${esc(detail.notes)}</small>` : ''}`}</div>`;
    })
    .join('');
  return `<div class="strands">${rows}</div><p class="table-note">${esc(isSimple() ? t('simple.styleNotStrength') : t('dna.board'))}${shared ? ' ' + esc(shared) + '.' : ''}</p>`;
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

// The whole calculation with the player's own numbers: what was counted, where it falls
// on the fixed scale, and which rule gave the type. Nothing here is computed again.
function dnaMethod(d) {
  const rows = d.metrics
    .filter((m) => m.group === 'style')
    .map((m) => {
      const name = `<strong>${esc(t('metric.' + m.key))}</strong>`;
      if (m.value == null) return `<li class="method-row"><div class="method-name">${name}<b>—</b></div><p class="muted">${esc(t('dna.need', { n: m.minN }))}</p></li>`;
      const parts = m.parts
        .map((p) => `<div class="method-part"><span>${esc(t('part.' + p.key))}: <b>${rawValue(p)}</b></span><span class="method-scale" aria-hidden="true"><i style="left:${p.score}%"></i></span><small>${esc(t('method.ends', { low: bound(p, p.low), high: bound(p, p.high) }))}</small><b>${num(Math.round(p.score))}</b></div>`)
        .join('');
      return `<li class="method-row"><div class="method-name">${name}<b>${num(Math.round(m.value))}</b></div>${parts}${m.parts.length > 1 ? `<p class="muted">${esc(t('method.mean', { parts: m.parts.map((p) => num(Math.round(p.score))).join(' + '), n: m.parts.length, value: num(Math.round(m.value)) }))}</p>` : ''}</li>`;
    })
    .join('');
  const a = d.archetype;
  const type = a
    ? `<div class="method-type"><h4>${t('method.type')}</h4><p>${esc(t(a.key === 'balanced' ? 'method.typeNone' : 'method.typeRule', { name: t(`archetype.${a.key}`), threshold: a.threshold }))}</p><div class="score-list">${scoreRows(a)}</div></div>`
    : '';
  return `<article class="card gap method" id="dna-method"><h3>${t('method.title')}</h3><p class="card-sub">${esc(t('method.intro', { n: num(d.n) }))}</p><div class="method-grid"><ol class="method-list">${rows}</ol>${type}</div><p class="table-note">${t('dna.scalesNote')}</p></article>`;
}

function drawDna(d, weak = null) {
  const total = dnaSpeed() ? state.games.filter((g) => g.speed === dnaSpeed()).length : state.games.length,
    sizes = [100, 200, 300, 500].filter((n) => n < total).map((n) => [n, t('dna.last', { n })]);
  const controls = `<div class="controls"><select id="dna-window" aria-label="${esc(t('dna.sample'))}">${options(
    [...sizes, [5000, t('dna.all', { n: num(total) })]],
    viewState.dnaWindow >= total ? 5000 : viewState.dnaWindow,
  )}</select><select id="dna-speed" aria-label="${esc(t('search.speed'))}">${options([['all', t('speed.all')], ...speedChoices().slice(1)], dnaSpeed() || 'all')}</select></div>`;
  const a = d.archetype;
  const words = typeWords(d);
  const about = words ? words.text : t('dna.noArchetypeText');
  const title = words ? words.title : t('dna.noArchetype');
  paintStage({ games: d.enough ? stageGames(d) || [] : [], metrics: d.metrics, title, text: about, note: t('field.pieceNote', { n: d.n }) });
  let body;
  if (!d.enough) {
    // A time control can be short of games only because the last N of all controls were loaded.
    const speed = dnaSpeed(),
      wider = speed && state.dataset.origin !== 'file' && $('#speed').value === 'all' && [...$('#speed').options].some((o) => o.value === speed);
    body = `<div class="card empty"><strong>${t('dna.tooFewTitle')}</strong>${t('dna.tooFew', { min: d.minGames, n: d.n })}${wider ? `<p>${esc(t('dna.onlyLoaded', { total: num(stageGames()?.length), speed: speedName(speed), n: num(d.n) }))}</p><button type="button" class="secondary" id="dna-load-speed">${esc(t('dna.loadSpeed', { speed: speedName(speed).toLocaleLowerCase(locale()) }))}</button>` : ''}</div>`;
  }
  else {
    const prefs = ['white', 'black']
      .flatMap((c) => d.openings[c].map((o) => [`${t('color.' + c)} · ${openingName(o.name)}`, o]));
    const group = (key) =>
      `<article class="card dna-group"><h3>${t(`dna.group.${key}`)}</h3><p class="card-sub">${t(`dna.group.${key}.note`)}</p><div class="dna-bars">${d.metrics
        .filter((m) => m.group === key)
        .map(metricRow)
        .join('')}</div></article>`;
    const warnings = [];
    const mixed = Object.entries(d.speeds);
    if (mixed.length > 1) warnings.push(t('dna.mixed', { list: mixed.map(([s, n]) => `${speedName(s)} — ${num(n)}`).join(', ') }));
    if (d.provisional) warnings.push(t('dna.provisional', { n: d.provisional }));
    const chip = (label, value) => `<div class="chip"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
    body = `<article class="card dna-hero">
      <div class="chips">${chip(t('dna.chip.games'), num(d.n))}${chip(t('dna.chip.period'), `${date(d.from)} – ${date(d.to)}`)}${chip(t('dna.chip.speed'), dnaSpeed() ? speedName(dnaSpeed()) : t('speed.all'))}</div>
      ${dnaStrands(d)}<div class="hero-why">${archetypeWhy(d)}</div></article>
    <div class="pair gap">${group('performance')}<!--identity--></div>
    ${warnings.length ? `<div class="notice stat-note gap"><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
    ${findingCards(d)}
    <p class="table-note">${t('dna.insightNote')}</p>
    ${dnaMethod(d)}
    <div class="below-grid"><article class="card"><h3>${t('dna.colorLength')}</h3>${simpleTable(recordHead(), recordRows([[t('color.white'), d.colors.white], [t('color.black'), d.colors.black], ...d.lengths.map((r) => [t('length.' + r.key), r])]))}<p class="table-note">${t('dna.lengthNote')}</p></article>
    <article class="card"><h3>${t('dna.preferences')}</h3>${simpleTable(recordHead(), recordRows(prefs))}</article>
    <article class="card"><h3>${t('dna.progression')}</h3>${simpleTable([t('search.speed'), t('record.games'), t('dna.from'), t('dna.to'), t('dna.change'), t('dna.trend')], d.progression.map((p) => `<tr><td>${esc(speedName(p.speed))}</td><td>${num(p.n)}</td><td>${num(p.start)}</td><td>${num(p.end)}</td><td>${signed(p.change)}</td><td>${signed(p.per100)}</td></tr>`).join(''))}<p class="table-note">${t('dna.trendNote')}</p></article></div>`;
  }
  if (isSimple() && d.enough) body = simpleDnaBody(d, weak);
  // Imported files may not belong to a Lichess account, so they get no links.
  const linkable = d.enough && state.dataset.origin !== 'file';
  const friend = `<button type="button" class="secondary" data-link="friend">${t('link.friend')}</button>`;
  const challenge = linkable ? linkBox(t('link.dnaTitle'), t('link.dnaNote'), friend, t('simple.dnaFriend')) : '';
  const evolution = d.enough && !isSimple() ? '<div id="evolution-slot"></div>' : '';
  // The card to post: under the profile it is drawn from.
  const identity = d.enough
    ? `<article class="card identity"><h3>${t('identity.title')}</h3><p class="card-sub">${t('identity.sub')}</p><div id="identity-slot"></div>${
        d.fact?.id && d.fact.id.length >= 8 && state.dataset.origin !== 'file' ? `<p class="table-note"><a href="${esc(gameUrl(d.fact.id))}" target="_blank" rel="noopener">${t('identity.seeGame')}</a></p>` : ''
      }</article>`
    : '';
  const marker = '<!--identity-->';
  body = body.includes(marker) ? body.replace(marker, identity) : body + identity;
  $('#lead').innerHTML = controls;
  $('#stage-head').innerHTML = profileHTML();
  $('#tab-content').innerHTML = body + evolution + challenge;
  bindSimple($('#tab-content'));
  if (evolution) mountEvolution();
  if (linkable) {
    bindLinkBox($('#tab-content'), buildLink({ compare: [state.dataset.username], speed: dnaSpeed(), platform: state.dataset.platform }), t('link.dnaTitle'));
    $('[data-link="friend"]').onclick = () => {
      state.tab = 'compare';
      render();
      $('#rival')?.focus();
    };
  }
  $('#dna-load-speed')?.addEventListener('click', () => {
    $('#speed').value = dnaSpeed();
    state.nextTab = 'dna';
    $('#search-form').requestSubmit();
  });
  $('#dna-window').onchange = (e) => {
    viewState.dnaWindow = Number(e.target.value);
    dnaView();
  };
  $('#dna-speed').onchange = (e) => {
    viewState.dnaSpeed = e.target.value;
    dnaView();
    syncAddress();
  };
  bindTips($('#tab-content'));
  if (d.enough) {
    const speed = dnaSpeed();
    const bars = () => ({
      kicker: t('tab.dna'),
      overline: state.dataset.username,
      title: a ? title : t('card.dnaTitle'),
      text: a ? t(`archetype.${a.key}.text`) : '', // a picture is read by others, so not "you"
      subtitle: t('card.dnaSubtitle', {
        name: `${date(d.from)} – ${date(d.to)}`,
        count: d.n,
        speed: speed ? speedName(speed) : t('speed.all.inline'),
      }),
      bars: d.metrics
        .filter((m) => m.group === 'style')
        .map((m) => ({ label: t('metric.' + m.key), value: m.value, text: m.value == null ? t('card.noData') : num(Math.round(m.value)) })),
      note: isSimple() ? t('card.dnaSimpleNote') : t('card.dnaNote', { record: `${d.record.wins} / ${d.record.draws} / ${d.record.losses}` }),
    });
    const identityCard = (scene) => () => {
      const data = identityData(d, state.dataset, speed);
      return { scene, data, title: `${data.player} · ${data.type}` };
    };
    cardStudio($('#identity-slot'), {
      templates: IDENTITY_TEMPLATES.map((key) => ({ key, label: t('identity.template.' + key), spec: key === 'bars' ? bars : identityCard(key) })),
      filename: `chess-dna-${state.dataset.username}.png`,
      event: 'dna_exported',
      store: 'identity',
    });
  }
}

function performanceView() {
  const all = state.dataset ? report('wrapped', state.dataset, wrappedOptions('all')) : null;
  forecast();
  $('#lead').innerHTML = '<div id="by-speed"></div>';
  $('#tab-content').insertAdjacentHTML('afterbegin', chartCard(state.report));
  bindChart(state.report);
  const slot = $('#by-speed');
  all?.then((w) => {
    if (!slot.isConnected || !w.speeds) return;
    slot.innerHTML = `<article class="card gap-bottom"><h3>${t('forecast.bySpeed')}</h3><p class="card-sub">${t('forecast.bySpeedSub')}</p>${speedSummaryNote(state.report)}${simpleTable(recordHead(), recordRows([...w.speeds].sort((a,b) => b.score - a.score).map((s) => [speedName(s.speed), s])))}</article>`;
  }).catch((error) => (slot.textContent = errorText(error)));
}

const wrappedOptions = (period) => ({
  period,
  requested: state.dataset.requested,
  truncated: state.dataset.truncated,
  sourceSpeed: state.dataset.sourceSpeed,
  zone: zoneShifts(),
});
const periodLabel = (p) =>
  p === 'all' ? t('wrapped.history') : p.startsWith('last') ? t('wrapped.lastGames', { n: num(Number(p.slice(4))) }) : p.length === 4 ? p : monthTitle(p);

function wrappedView() {
  withReport('wrapped', () => report('wrapped', state.dataset, wrappedOptions(viewState.period)), drawWrapped);
}

function achievement(a) {
  const name = opponentName(a.opponent);
  const [value, detail] = {
    activeDays: () => [num(a.value), t('achievement.activeDays.text')],
    dailyStreak: () => [t('common.days', { count: a.value }), t('achievement.dailyStreak.text')],
    busiestDay: () => [gameCount(a.value), dayDate(a.date)],
    topWin: () => [num(a.value), t('achievement.topWin.text', { name })],
    upset: () => [signed(a.value), t('achievement.upset.text', { name })],
    fastestMate: () => [t('common.moves', { count: a.value }), t('achievement.fastestMate.text', { count: a.count })],
  }[a.key]();
  return `<div class="mini-row"><span class="label">${t('achievement.' + a.key)} <span class="muted">${esc(detail)}</span></span><strong>${esc(value)}</strong>${gameLink(a.id)}</div>`;
}

function drawWrapped(w) {
  const years = [...new Set(w.months.map((m) => m.slice(0, 4)))].reverse();
  const latest = [100, 500].map((n) => ['last' + n, t('wrapped.lastGames', { n })]);
  const choices = [['all', t('wrapped.allHistory')], ...latest, ...years.map((y) => [y, t('wrapped.year', { year: y })]), ...[...w.months].reverse().map((m) => [m, monthName(m)])];
  const c = w.coverage;
  const complete = c.complete && isLive(state.dataset);
  const coverage =
    state.dataset.origin === 'file'
      ? t('wrapped.fromFile')
      : c.latest
        ? t(w.n < c.latest ? 'wrapped.lastShort' : 'wrapped.lastFull', { n: num(w.n), limit: num(c.latest) })
        : complete
        ? c.speedFilter
          ? t('wrapped.completeSpeed', { speed: speedName(c.speedFilter) })
          : t('wrapped.complete')
        : t('wrapped.partial', { limit: c.limit, date: c.oldest ? date(c.oldest) : '—' });
  const more = isLive(state.dataset) && !c.complete && state.dataset.requested < 5000;
  const controls = `<div class="controls"><select id="period" aria-label="${esc(t('wrapped.period'))}">${options(choices, viewState.period)}</select>${more ? `<button type="button" class="text-button" id="load-more">${t('wrapped.loadMore', { n: 5000 })}</button>` : ''}</div><p class="coverage">${esc(coverage.endsWith('.') ? coverage : coverage + '.')}${isSimple() ? '' : ' ' + t('wrapped.excluded')}</p>`;
  let body = `<div class="card empty">${t('wrapped.noGames')}</div>`;
  let cards = null;
  if (w.n) {
    const note = [t('card.disclaimer'), complete ? '' : t('wrapped.partialSample'), w.time.measured < w.n ? t('wrapped.cardMeasured', { n: w.time.measured }) : ''].filter(Boolean).join(' · ');
    cards = wrappedCards(w, note);
    const extra = [
      w.shortestGame && `<div class="mini-row"><span class="label">${t('story.shortest')} <span class="muted">${t('common.moves', { count: w.shortestGame.moves })}</span></span><strong>${t('result.' + w.shortestGame.result)}</strong>${gameLink(w.shortestGame.id)}</div>`,
      w.longestDuration && `<div class="mini-row"><span class="label">${t('wrapped.duration')} <span class="muted">${esc(t('wrapped.vs', { name: opponentName(w.longestDuration.opponent) }))}</span></span><strong>${shortTime(w.longestDuration.seconds)}</strong>${gameLink(w.longestDuration.id)}</div>`,
      w.longestGame?.id && `<div class="mini-row"><span class="label">${t('wrapped.openLongest')}</span>${gameLink(w.longestGame.id)}</div>`,
      w.rival && `<div class="mini-row"><span class="label">${t('story.rival')} <span class="muted">${esc(w.rival.name)}</span></span><strong>${gameCount(w.rival.n)}</strong>${gameLink(w.rival.ids[0])}</div>`,
    ]
      .filter(Boolean)
      .join('');
    if (isSimple()) $('#lead').innerHTML = controls + galleryHTML(cards);
    body = isSimple()
      ? `<div class="more-row">${goButton('wrapped:advanced', 'simple.allNumbers')}</div>`
      : `${galleryHTML(cards)}
    <div class="below-grid"><article class="card"><h3>${t('wrapped.achievements')}</h3><div class="mini-list">${w.achievements.map(achievement).join('')}${extra}</div></article>
    <article class="card"><h3>${t('wrapped.openings')}</h3>${simpleTable([t('openings.colorColumn'), t('openings.name'), t('record.games')], ['white', 'black'].flatMap((color) => w.openings[color].map((o) => `<tr><td>${t('color.' + color)}</td><td class="wrap">${esc(openingName(o.name))}</td><td>${num(o.n)}</td></tr>`)).join(''))}</article></div>
    <article class="card gap"><h3>${t('wrapped.ratings')}</h3>${simpleTable([t('search.speed'), t('dna.from'), t('dna.to'), t('dna.change'), t('wrapped.peak'), t('wrapped.historyColumn')], Object.entries(w.ratings).map(([s, r]) => `<tr><td>${esc(speedName(s))}</td><td>${num(r.start)}</td><td>${num(r.end)}</td><td>${signed(r.change)}</td><td>${num(r.peak)}</td><td>${sparkline(r.history.map((p) => p.rating))}</td></tr>`).join(''))}</article>
    <article class="card gap"><h3>${t('wrapped.monthly')}</h3>${simpleTable(recordHead(), recordRows(w.monthly.map((m) => [monthTitle(m.month), m])))}</article>`;
  }
  if (!isSimple() || !w.n) $('#lead').innerHTML = controls;
  $('#tab-content').innerHTML = body;
  bindSimple($('#tab-content'));
  $('#period').onchange = (e) => {
    viewState.period = e.target.value;
    wrappedView();
  };
  if ($('#load-more')) $('#load-more').onclick = () => runSearch(state.dataset.username, state.dataset.sourceSpeed, 5000);
  if (cards) mountGallery(cards, `lichess-wrapped-${state.dataset.username}-${w.period}`);
  addPlayerLink('wrapped');
}

function sparkline(values) {
  if (values.length < 2) return '—';
  const lo = Math.min(...values),
    span = Math.max(...values) - lo || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 140).toFixed(1)},${(28 - ((v - lo) / span) * 26).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 140 30" preserveAspectRatio="xMinYMid" aria-hidden="true"><polyline points="${points.join(' ')}" fill="none" style="stroke:var(--accent-text)" stroke-width="2"/></svg>`;
}

function compareView() {
  state.view++;
  const own = Boolean(state.dataset); // without games of your own the form asks for both players
  const speeds = PLATFORM_SPEEDS[firstPlatform()].filter((s) => PLATFORM_SPEEDS[rivalPlatform()].includes(s));
  if (!speeds.includes(viewState.compareSpeed)) viewState.compareSpeed = '';
  $('#tab-content').innerHTML = `<form id="compare-form" class="controls">${own ? '' : `<input id="compare-me" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(t('compare.me'))}" value="${esc(viewState.firstName ?? $('#username').value.trim())}" maxlength="30" required aria-label="${esc(t('compare.me'))}"><select id="compare-me-platform" aria-label="${esc(t('platform.mine'))}">${options(Object.entries(PLATFORMS), firstPlatform())}</select>`}<input id="rival" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(t(own ? 'compare.friend' : 'compare.rivalLabel'))}" value="${esc(viewState.rival)}" maxlength="30" required aria-label="${esc(t('compare.rivalLabel'))}"><select id="compare-rival-platform" aria-label="${esc(t('platform.rival'))}">${options(Object.entries(PLATFORMS), rivalPlatform())}</select><select id="compare-speed" aria-label="${esc(t('search.speed'))}">${options([['', t('compare.shared')], ...speeds.map((s) => [s, speedName(s)])], viewState.compareSpeed)}</select><select id="compare-window" aria-label="${esc(t('dna.sample'))}">${options([100, 300, 500].map((n) => [n, t('compare.upTo', { n })]), viewState.compareWindow)}</select><button class="primary" type="submit">${t('compare.submit')}</button></form>${own ? quickNames() : ''}<div id="comparison"></div>`;
  if (own)
    bindQuickNames('#rival', '#compare-rival-platform', '#compare-form', (platform) => {
      viewState.rivalPlatform = platform;
      $('#compare-rival-platform').value = platform;
      refreshSpeeds();
    });
  if ($('#compare-me')) $('#compare-me').oninput = (e) => (viewState.firstName = e.target.value);
  labelPlayers('compare');
  const refreshSpeeds = () => {
    const common = PLATFORM_SPEEDS[firstPlatform()].filter((s) => PLATFORM_SPEEDS[rivalPlatform()].includes(s));
    if (!common.includes(viewState.compareSpeed)) viewState.compareSpeed = '';
    $('#compare-speed').innerHTML = options([['', t('compare.shared')], ...common.map((s) => [s, speedName(s)])], viewState.compareSpeed);
  };
  $('#rival').oninput = (e) => (viewState.rival = e.target.value.trim());
  if ($('#compare-me-platform'))
    $('#compare-me-platform').onchange = (e) => {
      viewState.comparePlatform = e.target.value;
      if (!viewState.rivalPlatform) $('#compare-rival-platform').value = e.target.value;
      refreshSpeeds();
    };
  $('#compare-rival-platform').onchange = (e) => {
    viewState.rivalPlatform = e.target.value;
    refreshSpeeds();
  };
  $('#compare-speed').onchange = (e) => (viewState.compareSpeed = e.target.value);
  $('#compare-window').onchange = (e) => (viewState.compareWindow = Number(e.target.value));
  $('#compare-form').onsubmit = (e) => {
    e.preventDefault();
    viewState.rival = $('#rival').value.trim();
    if (own) return validPlayer($('#rival')) && runComparison();
    const a = $('#compare-me').value.trim(),
      b = viewState.rival;
    const bad = [a, b].find((name) => !LINK_USER.test(name));
    const same = a.toLowerCase() === b.toLowerCase() && firstPlatform() === rivalPlatform();
    if (bad !== undefined || same) {
      $('#comparison').innerHTML = `<div class="card empty" role="alert">${t(bad === undefined ? 'compare.same' : 'link.badName')}</div>`;
      return;
    }
    openLink({ type: 'compare', a, b, speed: viewState.compareSpeed, games: viewState.compareWindow, platform: firstPlatform(), vs: rivalPlatform() });
  };
  paintComparison();
}

// Keep the knight and the focused cancel button mounted across streamed batches.
function paintPlayerLoad(slot, job, kind, cancel, details = {}) {
  const main = kind === 'main';
  const progress = main ? job : job.progress || {};
  const name = progress.name || job.name || job.rival;
  const site = progress.site || siteName(job.platform || job.vs);
  const stage = progress.stage || 'profile';
  const limit = progress.max || job.games || 1;
  const count = Math.min(limit, progress.count || 0);
  const ready = stage === 'calculating';
  const paused = details.stopped || stage === 'retrying' || stage === 'queued';
  const ratio = ready ? 1 : count / limit;
  let panel = slot.querySelector('.pixel-load');
  if (!panel || panel.request !== job || panel.dataset.player !== name || panel.dataset.site !== site) {
    slot.innerHTML = `<div class="card pixel-load${main ? ' load-panel' : ''}">
      <div class="pixel-run">
        <div class="pixel-info"><strong>${esc(name)}</strong><span>${esc(site)}</span></div>
        <div class="pixel-lane" aria-hidden="true">
          <div class="pixel-runner">
            <svg viewBox="0 0 16 16" shape-rendering="crispEdges">
              <path fill="currentColor" fill-rule="evenodd" d="M6 1h2v1h2V0h1v3h1v2h1v1h1v1h1v3h-1v1h-2v-1h-2V9H9v2h1v1h1v1H3v-2h1V9h1V7H4v1H2v1H1V6h1V4h1V3h1V2h2z M10 5v1h1V5z M2 14h10v2H2z"/>
              <path fill="var(--on-accent)" d="M4 4h1V3h2v1H6v1H5v1H4zM13 8h1v1h-1z"/>
            </svg>
            <i></i><i></i><i></i>
          </div>
        </div>
        <div class="pixel-track" aria-live="off" role="progressbar" aria-label="${esc(t('load.bar') + ' · ' + name)}"><i></i></div>
        <div class="pixel-info pixel-status${main ? ' load-head' : ''}" aria-live="off"><span></span><b aria-hidden="true"></b></div>
        <span class="sr-only" role="status" aria-atomic="true"></span>
        <button type="button" class="secondary"></button>
        ${main ? '<div class="load-notes"></div>' : ''}
      </div>
    </div>`;
    panel = slot.firstElementChild;
    panel.request = job;
    panel.dataset.player = name;
    panel.dataset.site = site;
    // A slow request may start below the keyboard or the fixed section menu.
    // Leave fast loads and people who have already scrolled alone.
    const startY = scrollY;
    setTimeout(() => {
      if (!panel.isConnected || scrollY !== startY || !panel.offsetHeight || panel.classList.contains('is-stopped')) return;
      const nav = document.getElementById('side');
      const bottom = nav && getComputedStyle(nav).position === 'fixed' && nav.offsetHeight
        ? nav.getBoundingClientRect().top : innerHeight;
      const rect = panel.getBoundingClientRect();
      const shift = Math.min(rect.top - 10, rect.bottom + 12 - bottom);
      if (shift > 0) window.scrollBy({ top: shift, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth' });
    }, 280);
  }
  const action = panel.querySelector('button');
  action.id = main ? (details.stopped ? 'resume' : 'cancel') : kind + '-cancel';
  action.onclick = cancel;
  const caption = t(details.stopped ? (count ? 'load.continue' : 'load.retry') : 'common.cancel');
  if (action.textContent !== caption) action.textContent = caption;
  if (main) {
    const notes = panel.querySelector('.load-notes');
    const extra = count && !['games', 'calculating'].includes(stage) ? [t('load.count', { n: count, max: limit })] : [];
    const text = [...extra, ...details.notes].join('\n');
    if (notes.textContent !== text) notes.textContent = text;
  }
  // Never round an unfinished request (e.g. 4999/5000) up to 100%.
  const percent = ratio === 1 ? 100 : Math.min(99, Math.round(100 * count / limit));
  const label = stage === 'games' && count ? t('load.count', { n: count, max: limit })
    : t('load.' + (details.limited ? 'limited' : stage), { site, seconds: progress.seconds });
  const bar = panel.querySelector('.pixel-track');
  if (panel.lang !== language) {
    panel.lang = language;
    bar.setAttribute('aria-label', t('load.bar') + ' · ' + name);
  }
  panel.dataset.stage = stage;
  panel.classList.toggle('is-stopped', Boolean(details.stopped));
  panel.classList.toggle('paused', paused);
  panel.classList.toggle('waiting', !paused && !ready && !count);
  panel.style.setProperty('--travel', ratio * 100 + '%');
  panel.querySelector('.pixel-status span').textContent = label;
  panel.querySelector('.pixel-status b').textContent = !ready && count ? num(percent) + '%' : '';
  if (ready || count) bar.setAttribute('aria-valuenow', percent);
  else bar.removeAttribute('aria-valuenow');
  bar.setAttribute('aria-valuetext', label);
  // Announce stage changes and milestones, not every received game.
  const milestone = language + '-' + stage + '-' + Math.floor(ratio * 4);
  if (milestone !== panel.dataset.milestone) {
    panel.dataset.milestone = milestone;
    panel.querySelector('[role=status]').textContent = name + ' · ' + label;
  }
}

// Draws the current comparison job, if the Compare tab is on screen.
function paintComparison() {
  const slot = $('#comparison'),
    job = viewState.comparison;
  if (!slot || state.tab !== 'compare') return;
  if (viewState.linkPending) {
    slot.innerHTML = `<div class="card empty" role="status"><span class="spinner"></span> ${esc(t('report.opening', viewState.linkPending))}</div>`;
  } else if (!job || job.owner?.username !== state.dataset?.username) {
    slot.innerHTML = `<div class="card empty"><p>${t(state.dataset ? 'compare.intro' : 'compare.introTwo')}</p><button type="button" class="secondary" id="to-scout">${t('compare.toScout')}</button></div>`;
    $('#to-scout').onclick = () => showScout();
  }
  else if (job.pending) {
    paintPlayerLoad(slot, job, 'compare', () => {
      job.controller.abort();
      job.pending = false;
      paintComparison();
    });
  } else if (job.result) drawReport(job.result);
  else if (job.error === 'same') slot.innerHTML = `<div class="card empty">${t('compare.same')}</div>`;
  else {
    slot.innerHTML = `<div class="card empty" role="alert">${job.error ? `<strong>${t('compare.failed')}</strong>${esc(errorText(job.error))}` : t('status.cancelled')}<button type="button" class="secondary" id="compare-retry">${t('report.retry')}</button></div>`;
    $('#compare-retry').onclick = () => runComparison();
  }
}

// The first player is the one on screen, else the one typed into the form.
const firstPlatform = () => state.dataset?.platform || viewState.comparePlatform || state.platform;
const rivalPlatform = () => viewState.rivalPlatform || firstPlatform();

async function runComparison() {
  viewState.comparison?.controller.abort();
  matchSettings.speed = '';
  const owner = state.dataset,
    ownerProfile = state.profile,
    speed = viewState.compareSpeed,
    window_ = viewState.compareWindow,
    rival = viewState.rival,
    controller = new AbortController();
  const platform = firstPlatform(),
    vs = rivalPlatform();
  const job = (viewState.comparison = { controller, owner, pending: true, rival, vs, speed, games: window_ });
  const me = owner?.username || state.profile.username;
  if (rival.toLowerCase() === me.toLowerCase() && platform === vs) {
    Object.assign(job, { pending: false, error: 'same' });
    paintComparison();
    return;
  }
  syncAddress(true); // both names are in the address from the start: a reload repeats the comparison
  const load = async (name, site) => {
    job.progress = { stage: 'profile', name, site: siteName(site), max: window_ };
    paintComparison();
    const data = await loadPlayer(name, {
      platform: site,
      speed: speed || 'all',
      max: window_,
      signal: controller.signal,
      onProgress: (progress) => {
        job.progress = { ...progress, count: Math.max(job.progress.count || 0, progress.count || 0), name, site: siteName(site) };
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
    const mine = covers ? { dataset: owner, profile: ownerProfile } : await load(me, platform);
    if (controller.signal.aborted) return;
    const rivalData = await load(rival, vs);
    const theirs = rivalData.dataset;
    if (controller.signal.aborted) return;
    job.progress.stage = 'calculating';
    paintComparison();
    // Only the ratings go to the forecast, so the report cache key stays small.
    const profiles = { a: mine.profile?.perfs || {}, b: rivalData.profile?.perfs || {} };
    const data = await report('compare', mine.dataset, { speed: speed || null, window: window_, profiles, shared: true }, theirs);
    if (controller.signal.aborted) return;
    job.result = { data, speed, games: window_, datasets: [mine.dataset, theirs], meetings: { state: 'loading', data: data.headToHead, total: null } };
  } catch (error) {
    if (!controller.signal.aborted) job.error = error;
  }
  job.pending = false;
  if (viewState.comparison !== job) return;
  if (job.result?.data.sampleSize) track('comparison_completed');
  paintComparison();
  syncAddress(true);
  if (job.result) loadMeetings(job); // the report does not wait for it
}
