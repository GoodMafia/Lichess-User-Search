const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const state = {
  profile: null,
  games: [],
  report: null,
  source: '',
  speed: 'blitz',
  wantedSpeed: 'blitz', // the last choice in the profile card; differs from speed while recalculating
  modeError: null,
  dataset: null,
  view: 0,
  tab: 'overview',
  controller: null,
  request: 0,
  prediction: 0,
  openingFilter: '',
  openingSort: 'n',
  openingColor: 'all',
  openingMin: 0,
  scenario: null,
  chartRange: 300,
  openingOpen: '',
  message: null,
};
// Status line. `text` is a function so that it can be redrawn in another language.
function feedback(text = null, error = false, cancel = false) {
  state.job = null;
  state.message = text && { text, error, cancel };
  paintFeedback();
}
function paintFeedback() {
  const { text, error, cancel } = state.message || {},
    el = $('#feedback');
  if (state.job) return paintJob(el);
  el.className = `feedback${error ? ' error' : ''}`;
  el.innerHTML = text ? esc(text()) + (cancel ? ` <button type="button" id="cancel">${t('common.cancel')}</button>` : '') : '';
  if (cancel)
    $('#cancel').onclick = () => {
      state.request++;
      state.controller?.abort();
      $('#search-button').disabled = false;
      feedback(() => t('status.cancelled'));
    };
}
const loadSteps = (now) =>
  `<ol class="load-steps">${['fetch', 'analyze', 'ready'].map((k, i) => `<li class="${i < now ? 'done' : ''}"${i === now ? ' aria-current="step"' : ''}>${esc(t('step.' + k))}</li>`).join('')}</ol>`;
// The loading panel: what is happening, how many games are really stored, and
// whether the statistics on screen are final.
function paintJob(el) {
  const job = state.job,
    stopped = job.stage === 'paused' || job.stage === 'stopped';
  if (job.stage === 'complete') {
    el.className = 'feedback';
    el.innerHTML = `<span class="ready">✓ ${esc(t('step.ready'))}.</span> ` + esc(t(job.count < job.max ? 'load.completeFewer' : 'load.complete', { n: job.count }));
    return;
  }
  const known = job.estimate >= job.max && job.count > 0,
    percent = Math.min(100, Math.floor((job.count / job.max) * 100));
  const notes = [];
  if (job.error) notes.push(errorText(job.error));
  if (job.shown) notes.push(t(stopped ? 'load.partial' : 'load.preliminary', { n: job.shown }));
  else if (!stopped && job.max > 500) notes.push(t('load.note'));
  el.className = 'feedback';
  // The panel is redrawn on every update; keep keyboard focus on its button.
  const focused = el.contains(document.activeElement) && document.activeElement.id;
  el.innerHTML = `<div class="load-panel${stopped ? ' is-stopped' : ''}">${loadSteps(job.stage === 'analytics' || job.stage === 'calculating' ? 1 : 0)}<div class="load-head"><strong>${esc(t('load.' + job.stage, { seconds: job.seconds }))}</strong>${
    stopped
      ? `<button type="button" id="resume">${t(job.count ? 'load.continue' : 'load.retry')}</button>`
      : `<button type="button" id="cancel">${t('common.cancel')}</button>`
  }</div><div class="load-bar${known ? '' : ' open'}${stopped ? ' still' : ''}" role="progressbar" aria-label="${esc(t('load.bar'))}"${known ? ` aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"` : ''}><i${known ? ` style="width:${percent}%"` : ''}></i></div><div class="load-count">${esc(t(known ? 'load.count' : 'load.countOpen', { n: job.count, max: job.max }))}${known ? ` · ${percent}%` : ''}</div>${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>`;
  if ($('#cancel')) $('#cancel').onclick = cancelLoad;
  if ($('#resume')) $('#resume').onclick = () => runSearch(job.name, job.speed, job.max, true);
  if (focused) $('#' + focused)?.focus({ preventScroll: true });
}
async function cancelLoad() {
  const job = state.job,
    request = ++state.request;
  state.controller?.abort();
  $('#search-button').disabled = false;
  Object.assign(job, { stage: 'stopped', error: null });
  await showPartial(job, request);
  paintFeedback();
}
// Draws the latest stored games of an unfinished load, if they are newer than the screen.
async function showPartial(job, request) {
  const data = job.data;
  if (!data?.count || data.count === job.shown) return;
  try {
    await setData(data, request, job.shown > 0);
    job.shown = data.count;
  } catch (error) {
    console.warn('partial results', error);
  }
}
function sourceLabel(source) {
  const imports = { 'PGN import': 'source.pgn', 'NDJSON import': 'source.ndjson', 'JSON import': 'source.json' };
  if (imports[source]) return t(imports[source]);
  if (source.startsWith('Example · ')) return t('source.example', { date: date(Date.parse(source.slice(10) + ' UTC')) });
  return source;
}
const knight = `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M11 36h27l-3-5-3-13-8-10-3 6-7 3-3 8 6 1 5-5 3 8-8 2z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="23" cy="16.5" r="1.4" fill="currentColor"/><path d="M9 40h31" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`;
function profileHTML() {
  const p = state.profile || {},
    perf = p.perfs?.[state.speed] || {};
  const ratings = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'].map((s) => [speedName(s), p.perfs?.[s]?.rating]);
  const casual = p.count?.all != null && p.count?.rated != null ? p.count.all - p.count.rated : null;
  const counts = [
    [t('results.wins'), p.count?.win],
    [t('results.draws'), p.count?.draw],
    [t('results.losses'), p.count?.loss],
    [t('profile.casual'), casual],
    [t('profile.puzzles'), p.perfs?.puzzle?.games],
  ].filter(([, v]) => v != null);
  const speeds = datasetSpeeds();
  const mode =
    speeds.length > 1
      ? `<select id="mode" class="chart-range" aria-label="${esc(t('profile.mode'))}">${speeds.map((s) => `<option value="${s}"${s === state.wantedSpeed ? ' selected' : ''}>${speedName(s)}</option>`).join('')}</select>`
      : esc(speedName(state.speed));
  const busy = state.wantedSpeed !== state.speed;
  const analyzed = state.games.length
    ? t('profile.analyzed', { count: state.report?.total ?? state.games.length })
    : t('profile.nothing');
  const loaded = state.games.length ? ` · ${t('profile.loaded', { n: state.games.length })}` : '';
  return `<div class="profile-card ${isSimple() ? 'compact' : ''}"><div class="avatar">${knight}</div><div class="profile-main"><div class="profile-name">${p.title ? `<span class="title-badge">${esc(p.title)}</span>` : ''}<h2>${esc(p.username || p.id || t('profile.player'))}</h2>${p.username ? `<a href="https://lichess.org/@/${encodeURIComponent(p.username)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('profile.link'))}">↗</a>` : ''}<span class="badge">${esc(sourceLabel(state.source || 'Lichess'))}</span></div><div class="profile-sub">${mode}<span id="mode-status" role="status">${modeStatus(busy)}</span> · ${analyzed}${loaded}${p.createdAt ? ` · ${t('profile.since', { date: date(p.createdAt) })}` : ''}</div></div><div class="profile-stats"><div class="profile-stat"><span>${t('profile.rating', { speed: speedName(state.speed) })}</span><strong>${num(perf.rating)}</strong></div><div class="profile-stat"><span>${t('profile.games')}</span><strong>${num(p.count?.all)}</strong></div><div class="profile-stat"><span>${t('profile.rated')}</span><strong>${num(p.count?.rated)}</strong></div></div><details class="profile-details"><summary>${t('profile.all')}</summary><div>${ratings.map(([label, value]) => `<span>${label}: <strong>${num(value)}</strong></span>`).join('')}${counts.map(([label, value]) => `<span>${label}: <strong>${num(value)}</strong></span>`).join('')}</div></details></div>`;
}
const tabs = ['overview', 'dna', 'performance', 'openings', 'time', 'compare', 'wrapped', 'scout'];
const datasetSpeeds = () => {
  const counts = {};
  for (const g of state.games) if (g.speed) counts[g.speed] = (counts[g.speed] || 0) + 1;
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
};
// Keep the selected tab visible when the bar scrolls sideways (narrow screens).
function showSelectedTab() {
  const bar = document.querySelector('.tabs'),
    selected = bar?.querySelector('[aria-selected="true"]');
  if (selected) bar.scrollLeft = selected.offsetLeft - (bar.clientWidth - selected.offsetWidth) / 2;
}
window.addEventListener('resize', showSelectedTab);
function render() {
  // The welcome text is for a first visit; once your games are on screen it only takes room.
  $('.welcome').hidden = !!state.dataset;
  if (!state.profile) {
    if (pendingLink) return paintInvite();
    if (scoutState.open) {
      $('#content').innerHTML = `<section id="tab-content"></section>`;
      return scoutView();
    }
    $('#content').innerHTML =
      `<div class="loading-card">${t('empty.start')}</div>`;
    return;
  }
  $('#content').innerHTML =
    profileHTML() +
    modeSwitch() +
    `<nav class="tabs" role="tablist" aria-label="${esc(t('tabs.label'))}">${tabs.map((id) => `<button class="tab" role="tab" aria-selected="${state.tab === id}" data-tab="${id}">${t('tab.' + id)}</button>`).join('')}</nav><section id="tab-content" role="tabpanel"></section>`;
  document.querySelectorAll('[data-tab]').forEach(
    (b) =>
      (b.onclick = () => {
        state.tab = b.dataset.tab;
        render();
      }),
  );
  bindSimple($('#content'));
  showSelectedTab();
  document.querySelector('.tabs').onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    let i = tabs.indexOf(state.tab);
    i =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? tabs.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    state.tab = tabs[i];
    render();
    document.querySelector(`[data-tab="${state.tab}"]`).focus();
  };
  if ($('#mode')) $('#mode').onchange = (e) => switchMode(e.target.value);
  if (state.tab !== 'scout' && (!state.report || !state.games.length)) {
    $('#tab-content').innerHTML =
      `<div class="card empty"><strong>${t('empty.title')}</strong>${t('empty.text')}</div>`;
    return;
  }
  state.view++;
  const views = { overview, dna: dnaView, performance: performanceView, openings, time: streaks, compare: compareView, wrapped: wrappedView, scout: scoutView };
  if (isSimple()) Object.assign(views, { overview: simpleOverview, performance: simplePerformance, openings: simpleOpenings, time: simpleTime });
  views[state.tab]();
  bindSimple($('#tab-content'));
  if (state.tab === 'overview') addPlayerLink();
}
function kpi(label, value, sub, icon) {
  const icons = {
    '♙': '<circle cx="12" cy="7" r="3"/><path d="M6 20c0-4 2-7 6-7s6 3 6 7z"/>',
    '↗': '<path d="M5 17l5-5 3 3 6-7M14 8h5v5"/>',
    '◇': '<path d="M12 3l7 9-7 9-7-9z"/>',
    '✧': '<path d="M12 3l2.3 5.7 6.2.5-4.7 4 1.5 6.1-5.3-3.2-5.3 3.2 1.5-6.1-4.7-4 6.2-.5z"/>',
  };
  icon = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[icon]}</svg>`;
  return `<div class="card kpi"><div class="kpi-top">${label}<span class="kpi-icon" aria-hidden="true">${icon}</span></div><strong>${value}</strong><small>${sub}</small></div>`;
}
function chart(history) {
  const data = (history || []).filter((x) => Number.isFinite(x.rating) && x.date);
  if (!data.length) return `<div class="empty">${t('chart.empty')}</div>`;
  const W = 650,
    H = 220,
    L = 42,
    R = 12,
    T = 12,
    B = 30,
    vals = data.map((x) => x.rating),
    min = Math.min(...vals),
    max = Math.max(...vals),
    pad = Math.max(10, (max - min) * 0.16),
    lo = min - pad,
    hi = max + pad;
  const x = (i) => L + (W - L - R) * (data.length === 1 ? 0.5 : i / (data.length - 1)),
    y = (v) => T + ((H - T - B) * (hi - v)) / (hi - lo);
  const path = data
    .map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.rating).toFixed(1)}`)
    .join(' ');
  let grid = '';
  for (let i = 0; i < 4; i++) {
    let v = hi - ((hi - lo) * i) / 3,
      yy = y(v);
    grid += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="0" y="${yy + 4}">${Math.round(v)}</text>`;
  }
  const ticks = [0, Math.floor((data.length - 1) / 2), data.length - 1].filter(
    (v, i, a) => a.indexOf(v) === i,
  );
  return `<div class="chart-wrap" tabindex="0" role="slider" aria-label="${esc(t('chart.keys'))}" aria-valuemin="1" aria-valuemax="${data.length}" aria-valuenow="1" aria-valuetext="${esc(date(data[0].date))}: ${num(data[0].rating)}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(t('chart.label'))}"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop style="stop-color:var(--accent)" stop-opacity=".3"/><stop offset="1" style="stop-color:var(--accent)" stop-opacity=".01"/></linearGradient></defs>${grid}<path d="${path} L${x(data.length - 1)},${H - B} L${x(0)},${H - B} Z" fill="url(#fade)"/><path d="${path}" fill="none" style="stroke:var(--accent-text)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>${ticks.map((i) => `<text x="${x(i)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}">${esc(date(data[i].date))}</text>`).join('')}<line id="chart-guide" x1="${x(0)}" x2="${x(0)}" y1="${T}" y2="${H - B}" style="stroke:var(--accent-text)" stroke-dasharray="3 4"/><circle id="chart-marker" cx="${x(0)}" cy="${y(data[0].rating)}" r="4.5" style="fill:var(--accent-text);stroke:var(--card)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><div class="chart-tooltip" id="chart-tooltip"></div></div>`;
}
function setupChart(history) {
  const data = (history || []).filter((x) => Number.isFinite(x.rating) && x.date),
    wrap = document.querySelector('.chart-wrap');
  if (!wrap || !data.length) return;
  const values = data.map((x) => x.rating),
    low = Math.min(...values),
    high = Math.max(...values),
    pad = Math.max(10, (high - low) * 0.16),
    lo = low - pad,
    hi = high + pad;
  let index = data.length - 1;
  function show(i) {
    index = Math.max(0, Math.min(data.length - 1, i));
    const d = data[index],
      x = 42 + 596 * (data.length === 1 ? 0.5 : index / (data.length - 1)),
      y = 12 + (178 * (hi - d.rating)) / (hi - lo);
    const guide = $('#chart-guide'),
      marker = $('#chart-marker'),
      tip = $('#chart-tooltip');
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    marker.setAttribute('cx', x);
    marker.setAttribute('cy', y);
    tip.textContent = `${date(d.date)} · ${num(d.rating)}`;
    tip.style.left = `clamp(75px, ${(x / 650) * 100}%, calc(100% - 75px))`;
    tip.style.top = `${Math.max(14, (y / 220) * 100)}%`;
    wrap.setAttribute('aria-valuenow', index + 1);
    wrap.setAttribute(
      'aria-valuetext',
      t('chart.point', { date: date(d.date), rating: num(d.rating), i: index + 1, n: data.length }),
    );
  }
  const followPointer = (e) => {
    const rect = wrap.getBoundingClientRect(),
      x = ((e.clientX - rect.left) / rect.width) * 650;
    show(Math.round(((x - 42) / 596) * (data.length - 1)));
  };
  wrap.addEventListener('pointermove', followPointer);
  wrap.addEventListener('pointerdown', (e) => {
    followPointer(e);
    wrap.setPointerCapture(e.pointerId);
    wrap.focus();
  });
  wrap.addEventListener('keydown', (e) => {
    let next = index;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next++;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next--;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = data.length - 1;
    else return;
    e.preventDefault();
    show(next);
  });
  show(index);
}
function donut(r) {
  const vals = [r.wins || 0, r.draws || 0, r.losses || 0],
    colors = ['var(--accent)', 'var(--neutral)', 'var(--bad)'],
    total = vals.reduce((a, b) => a + b, 0) || 1;
  let offset = 0;
  return `<div class="outcomes"><div class="donut"><svg viewBox="0 0 120 120" aria-label="${esc(t('overview.distribution'))}"><circle cx="60" cy="60" r="48" fill="none" stroke="var(--line)" stroke-width="13"/>${vals
    .map((v, i) => {
      let len = (v / total) * 301.59;
      let el = `<circle cx="60" cy="60" r="48" fill="none" stroke="${colors[i]}" stroke-width="13" stroke-dasharray="${len} ${301.59 - len}" stroke-dashoffset="${-offset}"/>`;
      offset += len;
      return el;
    })
    .join(
      '',
    )}</svg><div class="donut-center"><strong>${num(r.total)}</strong><span>${t('common.gamesWord', { count: r.total })}</span></div></div><div class="legend">${[t('results.wins'), t('results.draws'), t('results.losses')].map((s, i) => `<div class="legend-row"><span class="legend-dot" style="background:${colors[i]}"></span>${s}<strong>${num(vals[i])} <span class="muted">· ${pct(vals[i] / total)}</span></strong></div>`).join('')}</div></div>`;
}
function rows(data, label = 'label') {
  return (
    (data || [])
      .map(
        (x) =>
          `<div class="mini-row${x.n < 10 ? ' low-n' : ''}"><span class="label">${esc(x[label])}</span><span class="bar"><i style="width:${Math.max(0, Math.min(100, (x.winRate || 0) * 100))}%"></i></span><strong>${pct(x.winRate)}</strong><span class="muted">${num(x.n)}</span></div>`,
      )
      .join('') || `<p class="muted">${t('common.noData')}</p>`
  );
}
const labelled = (rows, group) => (rows || []).map((x) => ({ ...x, label: t(`${group}.${x.key}`) }));
function overview() {
  const r = state.report;
  const history = () => (state.chartRange ? r.history?.slice(-state.chartRange) : r.history);
  const style = r.style?.key || 'decision';
  $('#tab-content').innerHTML =
    `${highlightsHTML(r)}<div class="kpi-grid">${kpi(t('overview.games'), num(r.total), t('overview.analyzed'), '♙')}${kpi(t('overview.winRate'), pct(r.winRate), t('overview.winsOf', { wins: r.wins, count: r.total }), '↗')}${kpi(t('overview.rating'), num(r.rating), t('overview.change', { delta: signed(r.ratingChange) }), '◇')}${kpi(t('overview.peak'), num(r.peak), t('overview.peakSub'), '✧')}</div><div class="chart-grid"><article class="card"><div class="card-head"><div><h3>${t('overview.history')}</h3><p class="card-sub">${t('overview.historySub')}</p></div><select id="chart-range" class="chart-range" aria-label="${esc(t('overview.range'))}"><option value="100">${t('overview.last', { n: 100 })}</option><option value="300">${t('overview.last', { n: 300 })}</option><option value="0">${t('overview.allGames')}</option></select></div>${chart(history())}</article><article class="card"><div class="card-head"><div><h3>${t('overview.results')}</h3><p class="card-sub">${t('overview.resultsSub')}</p></div><span class="pill">${gameCount(r.total)}</span></div>${donut(r)}</article></div><div class="below-grid"><article class="card"><div class="card-head"><div><h3>${t('overview.colors')}</h3><p class="card-sub">${t('overview.colorsSub')}</p></div></div><div class="mini-list">${rows((r.colors || []).map((x) => ({ ...x, label: t('color.' + x.color) })))}</div></article><article class="card"><h3>${t('overview.style')}</h3><p class="card-sub">${t('overview.styleSub')}</p><div class="insight"><strong>${t('style.' + style)}</strong>${t(`style.${style}.text`)}</div><div class="mini-list">${(r.style?.metrics || []).map((x) => `<div class="mini-row"><span class="label">${t('style.metric.' + x.key)}</span><span class="bar"><i style="width:${Math.max(0, Math.min(100, (x.value || 0) * 100))}%"></i></span><strong>${pct(x.value)}</strong></div>`).join('')}</div></article></div><div class="below-grid"><article class="card"><h3>${t('overview.opponents')}</h3><p class="card-sub">${t('overview.opponentsSub')}</p><div class="mini-list">${rows(labelled(r.opponents, 'opponents'))}</div></article><article class="card"><h3>${t('overview.recent')}</h3><p class="card-sub">${t('overview.recentSub')}</p><div class="mini-list">${
      (r.recent || [])
        .slice(0, 5)
        .map(
          (x) =>
            `<div class="mini-row"><span class="label">${esc(x.opponent)} <span class="muted">${num(x.opponentRating)}</span></span><span>${t('result.' + x.result)}</span>${x.id ? `<a href="https://lichess.org/${encodeURIComponent(x.id)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('common.openGame'))}">↗</a>` : ''}</div>`,
        )
        .join('') || t('overview.noGames')
    }</div></article></div>`;
  setupChart(history());
  if (r.history?.length <= 100) $('#chart-range').hidden = true;
  $('#chart-range').value = String(state.chartRange);
  $('#chart-range').onchange = (e) => {
    state.chartRange = Number(e.target.value);
    overview();
  };
}
function streaks() {
  const r = state.report;
  const table = labelled(r.streaks, 'streak')
    .map((x) => `<tr${x.n < LOW_SAMPLE ? ' class="muted"' : ''}><td>${x.label}</td><td>${num(x.n)}</td><td><strong>${pct(x.winRate)}</strong></td><td>${pct(x.expected)}</td><td class="muted">${pct(x.low)} – ${pct(x.high)}</td></tr>`)
    .join('');
  const card = (title, sub, body) => `<article class="card"><h3>${t(title)}</h3><p class="card-sub">${t(sub)}</p>${body}</article>`;
  const hours = (r.hours || []).filter((x) => x.n).map((x) => ({ ...x, label: `${String(x.hour).padStart(2, '0')}:00` }));
  $('#tab-content').innerHTML =
    `<div class="section-title"><h2>${t('time.title')}</h2><p>${t('time.subtitle')}</p></div>${r.tilt ? tiltCard(r) : `<p class="notice">${t('time.loadFirst')}</p>`}<div class="data-grid">${sessionCard(r)}${clockCard(r)}${card('time.after', 'time.afterSub', `<div class="table-wrap"><table class="compact"><thead><tr>${['previous', 'games', 'wins', 'expected', 'interval'].map((k) => `<th>${t('time.' + k)}</th>`).join('')}</tr></thead><tbody>${table || `<tr><td colspan="5">${t('common.noData')}</td></tr>`}</tbody></table></div>${explain('common.how', t('time.wilson'))}`)}${card('time.breaks', 'time.breaksSub', `<div class="mini-list">${rows(labelled(r.breaks, 'break'))}</div>${explain('time.howToRead', t('time.howToReadText'))}`)}${card('time.hour', 'time.hourSub', `<div class="mini-list">${rows(hours)}</div>`)}${card('time.saved', 'time.savedSub', `<div class="mini-list">${statRow('time.savedCount', num(r.comebacks?.n))}${statRow('time.savedRate', pct(r.comebacks?.rate))}${statRow('time.interval', `${pct(r.comebacks?.low)} – ${pct(r.comebacks?.high)}`)}</div>${explain('common.how', t('time.savedNote'))}`)}</div>`;
}
function forecast() {
  const m = state.report.model || {},
    basic = m.trained && m.used === 'baseline',
    off = (id) => (basic && ['streak', 'session', 'rest', 'form'].includes(id) ? ' disabled' : ''),
    d = (state.scenario = { ...m.defaults, ...state.scenario });
  const ranges = [
    ['rating', t('forecast.rating'), 400, 4000, 1],
    ['opponentRating', t('forecast.opponentRating'), 400, 4000, 1],
    ['streak', t('forecast.streak'), -5, 5, 1],
    ['session', t('forecast.session'), 1, 25, 1],
    ['rest', t('forecast.rest'), 0, 1440, 0.1],
    ['form', t('forecast.form'), 0, 1, 0.05],
  ];
  if (!m.trained) ranges.splice(2);
  for (const [id, , min, max, step] of ranges) {
    let v = Number(d[id]);
    d[id] = Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v / step) * step)) : min;
  }
  $('#tab-content').innerHTML =
    `<div class="section-title"><h2>${t('forecast.title')}</h2><p>${t('forecast.subtitle')}</p></div><div class="scenario-grid"><article class="card"><div class="card-head"><h3>${t('forecast.scenario')}</h3><button type="button" id="reset-scenario" class="text-button">${t('forecast.reset')}</button></div><p class="card-sub">${t(basic ? 'forecast.basicNote' : m.trained ? 'forecast.trainedNote' : 'forecast.baselineNote')}</p><div class="sliders">${ranges.map(([id, label, min, max, step]) => `<label><span class="slider-label">${label}<output id="out-${id}">${id === 'form' ? pct(d[id]) : num(d[id])}</output></span><input type="range" data-scenario="${id}" min="${min}" max="${max}" step="${step}" value="${Number.isFinite(+d[id]) ? +d[id] : min}"${off(id)}></label>`).join('')}<label><span class="slider-label">${t('forecast.color')}</span><select class="scenario-select" data-scenario="color"><option value="white" ${d.color === 'white' ? 'selected' : ''}>${t('color.white')}</option><option value="black" ${d.color === 'black' ? 'selected' : ''}>${t('color.black')}</option></select></label></div></article><article class="card"><h3>${t('forecast.outcome')}</h3><p class="card-sub">${t('forecast.outcomeSub')}</p><div id="prediction" class="prediction"><div>${t('common.calculating')}</div></div><div class="insight"><strong>${t(basic ? 'forecast.ratingsColorUsed' : m.trained ? 'forecast.extended' : 'forecast.baseline')}</strong>${m.trained ? t('forecast.trained', { train: num(m.trainN), test: num(m.testN) }) : t('forecast.needs')}</div><details class="explain model-check"><summary>${t('forecast.check')}</summary><p class="card-sub">${t('forecast.checkSub')}</p><div class="table-wrap"><table><thead><tr><th>${t('forecast.model')}</th><th>${t('forecast.logLoss')}</th><th>${t('forecast.brier')}</th></tr></thead><tbody><tr><td>${t('forecast.ratingsColor')}</td><td>${metric(m.baseline?.logLoss)}</td><td>${metric(m.baseline?.brier)}</td></tr><tr><td>${t('forecast.withForm')}</td><td>${metric(m.extended?.logLoss)}</td><td>${metric(m.extended?.brier)}</td></tr>${[
      ['Random Forest', m.benchmark?.randomForest],
      ['CatBoost', m.benchmark?.catBoost],
    ]
      .filter((x) => x[1])
      .map(
        ([label, v]) =>
          `<tr><td>${label}</td><td>${metric(v.logLoss)}</td><td>${metric(v.brier)}</td></tr>`,
      )
      .join(
        '',
      )}</tbody></table></div>${m.benchmark ? `<p class="table-note">${t('forecast.benchmark')}</p>` : ''}</details><p class="disclaimer">${t('forecast.disclaimer')}</p></article></div>`;
  $('#reset-scenario').onclick = () => {
    state.scenario = null;
    performanceView();
  };
  if (!m.trained) {
    $('.model-check').hidden = true;
  }
  document.querySelectorAll('[data-scenario]').forEach((el) =>
    el.addEventListener('input', () => {
      state.scenario[el.dataset.scenario] =
        el.dataset.scenario === 'color' ? el.value : Number(el.value);
      let out = $(`#out-${el.dataset.scenario}`);
      if (out) out.textContent = el.dataset.scenario === 'form' ? pct(+el.value) : num(+el.value);
      updatePrediction();
    }),
  );
  updatePrediction();
}
async function updatePrediction() {
  const token = ++state.prediction;
  try {
    const p = await predict(state.report.model, { ...state.scenario });
    if (token !== state.prediction || state.tab !== 'performance' || !$('#prediction')) return;
    // Largest remainders keep the displayed distribution at 100.0 percent.
    const raw = [p.win, p.draw, p.loss].map((v) => v * 1000);
    const parts = raw.map(Math.floor);
    const unassigned = 1000 - parts.reduce((a, b) => a + b, 0);
    [0, 1, 2]
      .sort((a, b) => raw[b] - parts[b] - (raw[a] - parts[a]))
      .slice(0, unassigned)
      .forEach((i) => parts[i]++);
    $('#prediction').innerHTML = ['win', 'draw', 'loss']
      .map((key, i) => `<div><strong>${pct(parts[i] / 1000)}</strong><span>${t('result.' + key)}</span></div>`)
      .join('');
  } catch (e) {
    if (token === state.prediction && $('#prediction'))
      $('#prediction').innerHTML = `<div>${esc(e.code ? errorText(e) : t('forecast.unavailable'))}</div>`;
  }
}
function openings() {
  const r = state.report;
  const select = (id, label, items) =>
    `<select id="${id}" aria-label="${esc(t(label))}">${items.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select>`;
  $('#tab-content').innerHTML =
    `<div class="section-title"><h2>${t('openings.title')}</h2><p>${speedName(state.speed)} · ${t('openings.subtitle')}</p></div>${sharesCard(r)}<article class="card"><div class="card-head"><div><h3>${t('openings.card')}</h3><p class="card-sub">${t('openings.cardSub')}</p></div><span class="pill" id="opening-count"></span></div><div class="controls"><input id="opening-filter" type="search" placeholder="${esc(t('openings.search'))}" value="${esc(state.openingFilter)}" aria-label="${esc(t('openings.searchLabel'))}">${select('opening-color', 'openings.color', ['all', 'white', 'black'].map((c) => [c, t('color.' + c)]))}${select('opening-min', 'openings.min', [[0, t('openings.any')], ...[5, 10, 20].map((n) => [n, t('openings.plus', { n })])])}${select('opening-sort', 'openings.sort', ['n', 'score', 'gap', 'name'].map((k) => [k, t('openings.sort.' + k)]))}</div><div id="opening-table"></div>${r.openingsUnknown ? `<p class="table-note">${t('openings.unknown', { n: r.openingsUnknown })}</p>` : ''}${explain('common.how', t('openings.method'), t('openings.note'))}</article>`;
  $('#opening-sort').value = state.openingSort;
  $('#opening-color').value = state.openingColor;
  $('#opening-min').value = String(state.openingMin);
  const bind = (id, event, apply) =>
    ($(id)[event] = (e) => {
      apply(e.target.value);
      openingTable();
    });
  bind('#opening-color', 'onchange', (v) => (state.openingColor = v));
  bind('#opening-min', 'onchange', (v) => (state.openingMin = Number(v)));
  bind('#opening-filter', 'oninput', (v) => (state.openingFilter = v));
  bind('#opening-sort', 'onchange', (v) => (state.openingSort = v));
  openingTable();
}
function openingTable() {
  const q = state.openingFilter.trim().toLocaleLowerCase(locale());
  const a = (state.report.openings || []).filter(
    (x) =>
      `${x.name} ${openingName(x.name)} ${x.eco} ${(x.ecos || []).join(' ')}`.toLocaleLowerCase(locale()).includes(q) &&
      (state.openingColor === 'all' || x.color === state.openingColor) &&
      x.n >= state.openingMin,
  );
  a.sort((a, b) =>
    state.openingSort === 'name'
      ? openingName(a.name).localeCompare(openingName(b.name), locale())
      : (b[state.openingSort] ?? -Infinity) - (a[state.openingSort] ?? -Infinity),
  );
  const head = ['openings.name', 'openings.colorColumn', 'time.games', 'openings.wdl', 'record.score', 'time.expected', 'openings.gap', 'openings.opponent', 'openings.verdict'];
  $('#opening-count').textContent = t('common.openings', { count: a.length });
  const row = (x, i) => `<tr${x.n < LOW_SAMPLE ? ' class="low-n"' : ''}><td class="wrap"><strong>${esc(openingName(x.name) || t('openings.unnamed'))}</strong> <span class="muted">${esc(x.eco || '')}</span></td><td>${t('color.' + x.color)}</td><td>${num(x.n)} <span class="muted">${pct(x.share)}</span></td><td>${x.wins}/${x.draws}/${x.losses}</td><td>${pct(x.score)}</td><td>${pct(x.expectedScore)}</td><td class="${VERDICT_TONE[x.verdict] || ''}">${points(x.gap)}</td><td>${num(x.avgOpponent == null ? null : Math.round(x.avgOpponent))}</td><td class="wrap ${VERDICT_TONE[x.verdict] || 'muted'}">${x.verdict ? t('verdict.' + x.verdict) : '—'}</td><td><button class="text-button opening-detail" data-index="${i}" type="button" aria-expanded="false">${t('openings.gamesButton')}</button></td></tr>`;
  $('#opening-table').innerHTML =
    `<div class="table-wrap"><table class="compact"><thead><tr>${head.map((k) => `<th>${t(k)}</th>`).join('')}<th></th></tr></thead><tbody>${a.map(row).join('') || `<tr><td colspan="10">${t('openings.nothing')}</td></tr>`}</tbody></table></div><div id="opening-detail"></div>`;
  const toggle = (button, x) => {
    const wasOpen = button.getAttribute('aria-expanded') === 'true';
    document.querySelectorAll('.opening-expanded').forEach((el) => el.remove());
    document.querySelectorAll('.opening-detail').forEach((el) => el.setAttribute('aria-expanded', 'false'));
    state.openingOpen = wasOpen ? '' : `${x.name}|${x.color}`;
    if (wasOpen) return;
    button.setAttribute('aria-expanded', 'true');
    const links = (x.ids || [])
      .slice(0, 30)
      .map((id) => `<a href="https://lichess.org/${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">${esc(id)} ↗</a>`)
      .join(' &nbsp; ');
    button.closest('tr').insertAdjacentHTML(
      'afterend',
      `<tr class="opening-expanded"><td colspan="10"><div class="insight"><strong>${esc(t('openings.gamesTitle', { name: openingName(x.name) }))}</strong>${links || t('openings.noLinks')}${(x.ids || []).length > 30 ? ' · ' + t('openings.first30') : ''}</div></td></tr>`,
    );
  };
  document.querySelectorAll('.opening-detail').forEach((button) => {
    const x = a[+button.dataset.index];
    button.onclick = () => toggle(button, x);
    if (state.openingOpen === `${x.name}|${x.color}`) toggle(button, x);
  });
}
// ``keep`` marks another batch of the same load: filters and the open view stay.
async function setData(data, request, keep = false) {
  const dataset = data.dataset || null;
  const counts = {};
  for (const g of data.games || []) if (g.speed) counts[g.speed] = (counts[g.speed] || 0) + 1;
  let speed =
    keep && counts[state.wantedSpeed]
      ? state.wantedSpeed
      : Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0] || 'blitz';
  let analysis =
    data.report ?? (dataset && data.games?.length ? await report('analyze', dataset, { speed }) : null);
  // Another time control may have been chosen while this batch was analyzed.
  while (keep && dataset && request === state.request && counts[state.wantedSpeed] && state.wantedSpeed !== speed) {
    speed = state.wantedSpeed;
    analysis = await report('analyze', dataset, { speed });
  }
  // Prepare the open tab first, so a new batch does not flash a spinner.
  if (keep && (state.tab === 'dna' || (state.tab === 'overview' && isSimple())) && dataset)
    await report('dna', dataset, { window: viewState.dnaWindow, speed: viewState.dnaSpeed || null }).catch(() => {});
  if (request !== state.request) return;
  state.prediction++;
  if (dataset?.username !== state.dataset?.username) {
    viewState.period = 'all';
    viewState.dnaSpeed = '';
    viewState.comparison?.controller.abort();
    viewState.comparison = null;
    state.openingOpen = '';
  }
  Object.assign(state, {
    profile: data.profile,
    games: data.games || [],
    dataset: data.games?.length ? dataset : null,
    report: analysis,
    source: data.source || 'Lichess',
    speed,
    wantedSpeed: speed,
    modeError: null,
    ...(keep ? {} : { openingFilter: '', openingMin: 0, openingColor: 'all', scenario: null }),
  });
  // Never redraw under someone's fingers: a typed field or an open note waits for the next batch.
  const content = $('#content'),
    active = document.activeElement;
  const busy = content.contains(active) && /INPUT|SELECT/.test(active.tagName);
  if (keep && (busy || content.querySelector('.tip:not([hidden])')))
    return;
  content.style.minHeight = keep ? `${content.offsetHeight}px` : ''; // keeps the scroll position
  redraw();
  if (keep) setTimeout(() => (content.style.minHeight = ''), 300);
}
// render() replaces the content. An open list is not pulled from under the
// pointer: the page is drawn when it closes. A closed dropdown keeps focus after
// every choice, so it must not block the redraw; it gets its focus back instead.
let redrawTimer = null;
function redraw() {
  clearTimeout(redrawTimer);
  if (document.querySelector('.dd-pop:not([hidden])')) {
    redrawTimer = setTimeout(redraw, 200);
    return;
  }
  const active = document.activeElement,
    id = active?.getAttribute('role') === 'combobox' && $('#content').contains(active) ? active.id : '';
  render();
  if (id) setTimeout(() => document.activeElement === document.body && document.getElementById(id)?.focus({ preventScroll: true }));
}
// The time control of the profile card only re-reads games that are already
// loaded. It must not touch state.request or the loading panel: a download may be
// running, and it keeps running.
let modeTask = null;
const modeStatus = (busy) =>
  busy
    ? `<span class="spinner"></span> ${esc(t('status.recalculating'))}`
    : state.modeError
      ? `<span class="mode-error">${esc(errorText(state.modeError))}</span>`
      : '';
function switchMode(speed) {
  state.wantedSpeed = speed;
  state.modeError = null;
  if ($('#mode-status')) $('#mode-status').innerHTML = modeStatus(speed !== state.speed);
  modeTask ??= applyMode().finally(() => (modeTask = null));
}
// One recalculation at a time; choices made meanwhile collapse into the last one.
async function applyMode() {
  while (state.wantedSpeed !== state.speed) {
    const speed = state.wantedSpeed,
      dataset = state.dataset;
    const current = () => speed === state.wantedSpeed && dataset === state.dataset;
    try {
      const analysis = await report('analyze', dataset, { speed });
      if (!current()) continue;
      state.prediction++;
      Object.assign(state, { speed, report: analysis, scenario: null });
    } catch (error) {
      if (!current()) continue;
      Object.assign(state, { wantedSpeed: state.speed, modeError: error });
    }
    redraw();
  }
  if ($('#mode-status')) $('#mode-status').innerHTML = modeStatus(false);
}
// Redraw statistics when the sample has grown noticeably, not after every batch.
const worthDrawing = (count, shown) => count > shown && (!shown || count >= Math.max(shown + 250, shown * 1.5));

async function runSearch(name, speed, max, resume = false) {
  state.controller?.abort();
  const controller = (state.controller = new AbortController()),
    request = ++state.request;
  const last = resume ? state.job : null;
  const job = (state.job = {
    name,
    speed,
    max,
    stage: 'connecting',
    count: last?.count || 0,
    shown: last?.shown || 0,
    estimate: last?.estimate || 0,
    data: last?.data || null,
  });
  state.message = null;
  $('#search-button').disabled = true;
  paintFeedback();
  const current = () => request === state.request && !controller.signal.aborted;
  const remember = (data) => {
    job.data = data;
    job.count = data.count;
    const profile = data.profile;
    job.estimate = (speed === 'all' ? profile?.count?.rated : profile?.perfs?.[speed]?.games) || 0;
  };
  try {
    const data = await loadPlayer(name, {
      speed,
      max,
      signal: controller.signal,
      onProgress: (progress) => {
        if (!current()) return;
        job.stage = progress.stage === 'games' && !progress.count ? 'connecting' : progress.stage;
        job.seconds = progress.seconds;
        job.error = progress.stage === 'retrying' ? progress.error : null;
        if (progress.count) job.count = Math.max(job.count, progress.count);
        paintFeedback();
      },
      onBatch: async (batch) => {
        if (!current()) return;
        remember(batch);
        if (!worthDrawing(batch.count, job.shown)) return paintFeedback();
        job.stage = 'analytics';
        paintFeedback();
        await showPartial(job, request);
        if (current()) paintFeedback();
      },
    });
    if (request !== state.request) return;
    if (data.count !== undefined) remember(data);
    job.stage = 'calculating';
    paintFeedback();
    await setData(data, request, job.shown > 0);
    if (request !== state.request) return;
    job.count = state.games.length;
    job.stage = 'complete';
    if (!state.games.length) feedback(() => t('status.noRated'));
    else paintFeedback();
  } catch (err) {
    if (request !== state.request) return;
    if (err.partial?.count) remember(err.partial);
    if (job.data?.count) {
      Object.assign(job, { stage: 'paused', error: err });
      await showPartial(job, request);
      paintFeedback();
    } else if (err.profile) {
      await setData({ profile: err.profile, games: [], source: 'Lichess' }, request);
      feedback(() => t('status.importInstead', { error: errorText(err) }), true);
      $('#import-form').hidden = false;
      $('#import-toggle').setAttribute('aria-expanded', 'true');
    } else if (err.name === 'AbortError') feedback(() => t('status.cancelled'));
    else feedback(() => errorText(err), true);
  } finally {
    if (request === state.request) $('#search-button').disabled = false;
  }
}
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#username').value.trim();
  if (name.length < 2) {
    feedback(() => t('status.shortName'), true);
    return;
  }
  // An analysis of your own starts on the overview, not on the opponent's page.
  if (!state.profile && state.tab === 'scout') {
    state.tab = 'overview';
    scoutState.open = false;
  }
  runSearch(name, $('#speed').value, Number($('#max').value));
});
$('#open-scout').onclick = () => showScout();
$('#import-toggle').onclick = () => {
  $('#import-form').hidden = !$('#import-form').hidden;
  $('#import-toggle').setAttribute('aria-expanded', String(!$('#import-form').hidden));
};
$('#file').onchange = () => {
  paintFileName();
};
$('#import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = $('#file').files[0],
    name = $('#username').value.trim();
  if (!name) {
    feedback(() => t('status.needName'), true);
    return;
  }
  if (!file) {
    feedback(() => t('status.needFile'), true);
    return;
  }
  if (file.size > 32 * 1024 * 1024) {
    feedback(() => t('error.fileTooLarge'), true);
    return;
  }
  state.controller?.abort();
  $('#search-button').disabled = false;
  const request = ++state.request;
  feedback(() => t('status.reading'));
  try {
    const data = await importFile(file, name);
    await setData(data, request);
    if (request === state.request) {
      feedback(() => (data.skipped ? t('status.importedSkipped', { n: data.skipped }) : t('status.imported')));
      $('#import-form').hidden = true;
      $('#import-toggle').setAttribute('aria-expanded', 'false');
    }
  } catch (err) {
    if (request === state.request) feedback(() => errorText(err), true);
  }
});
function paintOptions() {
  const chosen = (id) => $(id).selectedOptions[0]?.textContent || '';
  $('#options-summary').textContent = `${chosen('#speed')} · ${chosen('#max')}`;
}
for (const id of ['#speed', '#max']) $(id).addEventListener('change', paintOptions);
function paintFileName() {
  $('#file-name').textContent = $('#file').files[0]?.name || t('import.choose');
}
function paintLanguage() {
  translatePage();
  paintFileName();
  paintOptions();
  paintInvite();
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === language)));
}
// Switching redraws what is on screen from data already in memory: no reload, no new download.
document.querySelectorAll('[data-lang]').forEach(
  (button) =>
    (button.onclick = () => {
      if (!setLanguage(button.dataset.lang)) return;
      const content = $('#content');
      content.style.minHeight = `${content.offsetHeight}px`; // keeps the scroll position
      paintLanguage();
      paintFeedback();
      if (state.profile || scoutState.open) render();
      setTimeout(() => (content.style.minHeight = ''), 500);
    }),
);
paintLanguage();
$('#clear-cache').onclick = async () => {
  if ($('#search-button').disabled) {
    $('#cache-status').textContent = t('cache.busy');
    return;
  }
  try {
    await clearSavedGames();
    $('#cache-status').textContent = t('cache.cleared');
  } catch {
    $('#cache-status').textContent = t('cache.failed');
  }
};
backend().then((server) => ($('#cache-note').hidden = server || !gameCache.available())).catch(() => {});
(async () => {
  const link = parseLink(location.search);
  if (link && link.type !== 'invalid') {
    pendingLink = link;
    $('#username').value = link.user || link.a || '';
    if ([...$('#speed').options].some((o) => o.value === link.speed)) $('#speed').value = link.speed;
    paintOptions();
    paintInvite();
    return;
  }
  if (link) feedback(() => t('link.invalid'), true);
  const request = ++state.request;
  await setData(SAMPLE_DATA, request);
})();

(() => {
  const button = document.getElementById('theme-toggle');
  const apply = (light) => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    button.setAttribute('aria-pressed', String(light));
    document.querySelector('meta[name="theme-color"]').content = light ? '#f7f7f4' : '#0d0f12';
  };
  apply(document.documentElement.dataset.theme === 'light');
  button.addEventListener('click', () => {
    const light = document.documentElement.dataset.theme !== 'light';
    apply(light);
    try { localStorage.setItem('lda-theme', light ? 'light' : 'dark'); } catch (e) {}
  });
})();
