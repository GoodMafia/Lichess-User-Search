const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
// The time controls each site has.
const PLATFORM_SPEEDS = {
  lichess: ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'],
  chesscom: ['bullet', 'blitz', 'rapid', 'correspondence'],
};
const SEARCH_SPEEDS = {
  lichess: ['blitz', 'rapid', 'bullet', 'ultraBullet', 'classical'],
  chesscom: ['blitz', 'rapid', 'bullet', 'correspondence'],
};
const state = {
  platform: (() => {
    try {
      return localStorage.getItem('lda-platform') === 'chesscom' ? 'chesscom' : 'lichess';
    } catch {
      return 'lichess';
    }
  })(),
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
  const { text, error, cancel, action } = state.message || {},
    el = $('#feedback');
  if (state.job) return paintJob(el);
  el.className = `feedback${error ? ' error' : ''}`;
  el.innerHTML = text ? esc(text()) + (cancel ? ` <button type="button" id="cancel">${t('common.cancel')}</button>` : '') : '';
  if (action) {
    el.insertAdjacentHTML('beforeend', ` <button type="button" id="feedback-action">${esc(action.label())}</button>`);
    $('#feedback-action').onclick = action.run;
  }
  if (cancel)
    $('#cancel').onclick = () => {
      state.request++;
      state.controller?.abort();
      $('#search-button').disabled = false;
      feedback(() => t('status.cancelled'));
    };
}
// The loading panel: what is happening, how many games are really stored, and
// whether the statistics on screen are final.
function paintJob(el) {
  const job = state.job,
    stopped = job.stage === 'paused' || job.stage === 'stopped';
  if (job.stage === 'complete') {
    el.className = 'feedback';
    el.innerHTML = `<span class="ready">✓ ${esc(t('step.ready'))}.</span> ` + esc(t(job.count < job.max ? 'load.completeFewer' : 'load.complete', { n: job.count }) + (state.waiting ? ' ' + t('load.waiting') : ''));
    return;
  }
  const notes = [];
  const site = siteName(job.platform);
  // A site that asked for a pause is no connection problem, and one countdown is enough.
  const paused = job.stage === 'retrying' && job.error?.code === 'rateLimit';
  if (job.error && !paused) notes.push(errorText(job.error));
  if (job.shown) notes.push(t(stopped ? 'load.partial' : 'load.preliminary', { n: job.shown }));
  else if (!stopped && job.max > 500) notes.push(t(job.platform === 'chesscom' ? 'load.noteChesscom' : 'load.note', { site }));
  if (job.quiet && !stopped) notes.push(t(['analytics', 'calculating'].includes(job.stage) ? 'load.quietCalc' : 'load.quiet', { site }));
  el.className = 'feedback';
  const action = stopped ? () => runSearch(job.name, job.speed, job.max, true, job.platform) : cancelLoad;
  paintPlayerLoad(el, job, 'main', action, { notes, stopped, limited: paused });
}
async function cancelLoad() {
  const job = state.job,
    request = ++state.request;
  state.controller?.abort();
  $('#search-button').disabled = false;
  const held = holding();
  Object.assign(job, { stage: 'stopped', error: null });
  await showPartial(job, request, held);
  paintFeedback();
}
// Draws the latest stored games of an unfinished load, if they are newer than the screen.
// What was held back for the rest of the games is shown when there will be no more of them.
async function showPartial(job, request, held = false) {
  const data = job.data;
  if (!data?.count || data.count === job.shown) {
    if (held && request === state.request) drawSoon(true);
    return;
  }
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
  if (Object.values(PLATFORMS).includes(source)) return source;
  if (source.startsWith('Example · ')) return t('source.example', { date: dayDate(Date.parse(source.slice(10) + ' UTC')) });
  return source;
}
function profileHTML(bar = '') {
  const p = state.profile || {},
    ratingSpeed = state.tab === 'dna' ? dnaSpeed() : state.speed,
    perf = p.perfs?.[ratingSpeed] || {};
  const platform = p.platform || 'lichess';
  const ratings = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence']
    .filter((s) => platform === 'lichess' || PLATFORM_SPEEDS[platform].includes(s))
    .map((s) => [speedName(s), p.perfs?.[s]?.rating]);
  const casual = p.count?.all != null && p.count?.rated != null ? p.count.all - p.count.rated : null;
  const counts = [
    [t('results.wins'), p.count?.win],
    [t('results.draws'), p.count?.draw],
    [t('results.losses'), p.count?.loss],
    [t('profile.casual'), casual],
    [t('profile.puzzles'), p.perfs?.puzzle?.games],
  ].filter(([, v]) => v != null);
  // Which games the section speaks about, and out of how many.
  const own = state.tab === 'dna' ? dnaSpeed() : MODE_TABS.includes(state.tab) ? state.speed : '',
    counted = own ? state.games.filter((g) => g.speed === own).length : state.games.length;
  const sample = state.tab === 'dna' ? Math.min(counted, viewState.dnaWindow) : counted;
  const analyzed = !state.games.length
    ? t('profile.nothing')
    : !isExample() && sample !== state.games.length
      ? t('profile.sample', { speed: own ? speedName(own) : t('speed.all'), n: num(sample), total: num(state.games.length) })
      : gameCount(isExample() ? state.report.total : counted);
  const loaded = loadingNow() && !isExample() ? ` <span class="tag tag-maybe">${t('tag.early')}</span>` : '';
  const since = p.createdAt ? `<span class="since"> · ${t('profile.since', { date: date(p.createdAt), site: siteName(platform) })}</span>` : '';
  // Where these games came from is always said: a site, a file or the example.
  const source = state.source ? `<span class="badge">${esc(sourceLabel(state.source))}</span>` : '';
  // Chess.com has no count of all games, so that box is left out there.
  const stat = (label, value, extra = '') => (value == null && platform !== 'lichess' ? '' : `<div class="profile-stat${extra}"><span>${label}</span><strong>${num(value)}</strong></div>`);
  return `<div class="profile-card ${isSimple() ? 'compact' : ''}"><div class="profile-main"><div class="profile-name">${p.title ? `<span class="title-badge">${esc(p.title)}</span>` : ''}<h2>${esc(p.username || p.id || t('profile.player'))}</h2>${p.username ? `<a href="${profileUrl(p.username, platform)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('profile.link', { site: siteName(platform) }))}"><svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 16 16 4M5 4h11v11"/></svg></a>` : ''}</div><p class="profile-sub">${source} ${analyzed}${loaded}${since}</p></div>${bar}
    <div class="profile-stats">${ratingSpeed && perf.rating != null ? stat(t('profile.rating', { speed: speedName(ratingSpeed) }), perf.rating) : ''}${stat(t('profile.games'), p.count?.all, ' more')}${stat(t('profile.rated'), p.count?.rated, ' more')}</div>
    <details class="profile-details"><summary>${t('profile.all')}</summary><div>${ratings.map(([label, value]) => `<span>${label}: <strong>${num(value)}</strong></span>`).join('')}${counts.map(([label, value]) => `<span>${label}: <strong>${num(value)}</strong></span>`).join('')}</div></details></div>`;
}
// The time control, where the section depends on it (the others have a filter of their own).
function viewBar() {
  if (!['overview', 'performance', 'openings', 'time', 'coach'].includes(state.tab)) return '';
  const speeds = datasetSpeeds();
  const speed =
    speeds.length > 1
      ? `<select id="mode" class="chart-range" aria-label="${esc(t('profile.mode'))}">${speeds.map((s) => `<option value="${s}"${s === state.wantedSpeed ? ' selected' : ''}>${speedName(s)}</option>`).join('')}</select><span id="mode-status" role="status">${modeStatus(state.wantedSpeed !== state.speed)}</span>`
      : `<span class="badge">${esc(speedName(state.speed))}</span>`;
  return `<div class="view-bar"><span class="control-label">${t('ux.control')}</span>${speed}</div>`;
}
// Nine sections are the nine squares of a small board; the dark square stands on the open
// one. Two rows are about the player, the third about everybody else.
const TAB_GROUPS = { mine: ['overview', 'coach', 'openings', 'time', 'performance', 'dna'], others: ['scout', 'compare', 'wrapped'] };
const tabs = Object.values(TAB_GROUPS).flat();
const tabHTML = (id) => `<button class="tab" role="tab" id="tab-${id}" aria-selected="false" data-tab="${id}">${sectionIcon(id)}<span>${t('tab.' + id)}</span></button>`;
const nav = { side: $('#side'), list: $('#tabs'), toggle: $('#nav-toggle'), language: '' };
function moveInk() {
  const ink = nav.list.querySelector('.tab-ink'),
    on = nav.list.querySelector('[aria-selected=true]');
  // A board that is not laid out (behind Chess Lab) measures as zero: keep the square where it was.
  if (!ink || (on && !on.offsetWidth)) return;
  ink.hidden = !on;
  if (on) ink.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
}
addEventListener('resize', moveInk);
// On a phone the board opens from the bar at the bottom.
function openMenu(open) {
  nav.side.classList.toggle('open', open);
  nav.toggle.setAttribute('aria-expanded', String(open));
  moveInk();
  $('#nav-up').hidden = !open || scrollY < innerHeight * .6;
  if (open) {
    const selected = nav.list.querySelector('[tabindex="0"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }
}
function paintNav(visible) {
  nav.side.hidden = $('#nav-hint').hidden = !visible;
  document.body.classList.toggle('has-nav', visible);
  if (nav.language !== language) {
    nav.language = language;
    nav.list.innerHTML = '<span class="tab-ink" aria-hidden="true"></span>' + Object.entries(TAB_GROUPS).map(([group, ids]) => `<p class="tab-group" role="presentation">${t('nav.' + group)}</p><div class="tab-board" role="presentation">${ids.map(tabHTML).join('')}</div>`).join('');
  }
  for (const b of nav.list.querySelectorAll('.tab')) {
    const on = !atHome() && b.dataset.tab === state.tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = b.dataset.tab === state.tab ? 0 : -1;
  }
  $('#nav-current').textContent = t(atHome() ? 'nav.menu' : 'tab.' + state.tab);
  navHint();
  moveInk();
}
// Under the board: what the section that is pointed at answers.
function navHint(id) {
  $('#nav-hint').textContent = id ? t('section.' + id) : '';
}
nav.list.addEventListener('pointerover', (e) => navHint(e.target.closest('[data-tab]')?.dataset.tab));
nav.list.addEventListener('pointerleave', () => navHint());
nav.list.addEventListener('focusin', (e) => navHint(e.target.dataset?.tab));
nav.list.addEventListener('focusout', () => navHint());
// The header is as tall as its labels need; sticky parts below it follow its height.
new ResizeObserver(() => {
  const bar = $('.topbar');
  const stays = bar.offsetHeight + Math.min(0, parseFloat(getComputedStyle(bar).top) || 0);
  document.documentElement.style.setProperty('--top-h', stays + 'px');
}).observe($('.topbar'));
// Footer links open a section the same way the menu does.
document.querySelectorAll('[data-jump]').forEach((b) => (b.onclick = () => {
  $('#tab-' + b.dataset.jump)?.click();
  scrollTo(0, 0);
}));
$('#nav-up').onclick = () => {
  openMenu(false);
  scrollTo(0, 0);
  nav.toggle.focus({ preventScroll: true });
};
nav.toggle.onclick = () => openMenu(!nav.side.classList.contains('open'));
nav.side.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !nav.side.classList.contains('open')) return;
  openMenu(false);
  nav.toggle.focus();
});
document.addEventListener('pointerdown', (e) => {
  if (!nav.side.contains(e.target)) openMenu(false);
  if (!$('.options').contains(e.target) && !e.target.closest('.dd-pop')) $('.options').open = false;
});
nav.list.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  const phone = nav.side.classList.contains('open');
  openMenu(false);
  openTab(b.dataset.tab);
  if (phone) nav.toggle.focus({ preventScroll: true });
});
nav.list.addEventListener('keydown', (e) => {
  // One row on wide screens, a board of three columns in the phone menu
  const row = matchMedia('(min-width:1101px)').matches ? 1 : 3;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[e.key];
  if (!step && !['Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const at = tabs.indexOf(state.tab);
  openTab(tabs[e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + step + tabs.length) % tabs.length]);
  $('#tab-' + state.tab).focus({ preventScroll: true });
});
const datasetSpeeds = () => {
  const counts = {};
  for (const g of state.games) if (g.speed) counts[g.speed] = (counts[g.speed] || 0) + 1;
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
};
// On phones a wide table is shown as one block per row, so each cell needs its column name.
function labelTables(root) {
  for (const table of root.querySelectorAll('table:not(.versus)')) {
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (heads.length < 4) continue;
    table.classList.add('stackable');
    for (const row of table.querySelectorAll('tbody tr'))
      [...row.children].forEach((cell, i) => cell.colSpan === 1 && cell.setAttribute('data-label', heads[i] || ''));
  }
}
for (const section of [$('#content'), $('#lead')]) {
  new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes].some(node =>
      node.nodeType === 1 && (node.matches('table,thead,tbody,tr') || node.querySelector('table'))))) labelTables(section);
  }).observe(section, { childList: true, subtree: true });
}
const ownTools = ['compare', 'scout']; // sections that work without an analysis of your own
const isExample = () => Boolean(state.source?.startsWith('Example'));
// The start page: the saved example is loaded, but shown only when it is asked for.
const atHome = () => isExample() && !state.example && !ownTools.includes(state.tab);
// A new section starts at its beginning. ``from`` is the scroll position before the
// redraw: while the page is being replaced the browser may already have moved it.
function scrollToSection(from) {
  const start = $('#mode-slot').offsetHeight ? $('#mode-slot') : $('#stage').hidden ? document.querySelector('.app') : $('#stage');
  if (!start) return scrollTo(0, 0);
  const bar = matchMedia('(min-width:1101px)').matches ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0 : 0;
  const top = start.getBoundingClientRect().top + scrollY - 24 - bar;
  if (from > top || scrollY > top) scrollTo(0, Math.max(0, top));
}
function openTab(id) {
  leaveLab();
  const from = scrollY;
  state.nextTab = null;
  paintGoal();
  if (!state.profile && !ownTools.includes(id) && !pendingLink) {
    state.tab = id;
    state.example = true;
    setData(SAMPLE_DATA, ++state.request);
    scrollTo(0, 0);
    return;
  }
  state.tab = id;
  if (isExample() && !ownTools.includes(id)) state.example = true;
  openSearch(false);
  render();
  scrollToSection(from);
}
function render() {
  state.view++;
  $('#report-index').hidden = true;
  $('#report-index').replaceChildren();
  updateUpButton();
  const tool = ownTools.includes(state.tab) && (!state.profile || isExample());
  const home = atHome(),
    example = !tool && !home && isExample();
  $('.welcome').hidden = $('.goals').hidden = $('.hero-board').hidden = !home;
  $('.search-panel').classList.toggle('is-home', home);
  // Comparing and scouting have forms of their own: one search field on the screen is enough.
  $('.search-panel').hidden = tool || (ownTools.includes(state.tab) && !home && !loadingNow());
  if (home) openSearch(false);
  recentReport(home);
  document.body.classList.toggle('has-results', !home && !tool && Boolean(state.profile));
  document.body.classList.toggle('at-home', home);
  document.body.classList.toggle('at-example', example);
  paintNav(tool || Boolean(state.profile) || Boolean(pendingLink));
  paintMode(tool || (!home && Boolean(state.profile)));
  $('#import-toggle').hidden = $('.search-panel').hidden;
  $('#stage').hidden = home || !(tool || state.profile);
  // Every section opens the same way: its square, its name and the question it answers.
  $('#section-head').innerHTML = `${sectionIcon(state.tab)}<div><h2>${t('section.title.' + state.tab)}</h2><p>${t('section.' + state.tab)}</p></div>`;
  $('#lead').innerHTML = '';
  clearTimeout(drawTimer);
  if (tool || $('#stage').hidden) {
    $('#stage-head').innerHTML = '';
    paintStage({ games: [] });
  }
  if (!state.profile && pendingLink) {
    $('#stage').hidden = true;
    return paintInvite();
  }
  if (tool) {
    $('#content').innerHTML = `<div class="app tool"><section id="tab-content" role="tabpanel" aria-labelledby="tab-${state.tab}"></section></div>`;
    $('#stage-head').innerHTML = `<button type="button" class="text-button back" id="go-home">${esc(t('home.back'))}</button>`;
    $('#go-home').onclick = () => goHome();
    bindSimple($('#content'));
    (state.tab === 'scout' ? scoutView : compareView)();
    return syncAddress();
  }
  if (!state.profile) {
    $('#content').innerHTML = `<div class="loading-card">${t('empty.start')}</div>`;
    return;
  }
  if (home) {
    $('#content').innerHTML = '';
    return syncAddress();
  }
  const head = example
    ? `<div class="example-head"><button type="button" class="text-button back" id="go-home">${esc(t('home.back'))}</button><h2>${t('home.example')}</h2><p>${esc(t('home.example.text', { name: state.profile.username, date: dayDate(Date.parse(state.source.slice(10) + ' UTC')) }))}</p></div>`
    : '';
  $('#stage-head').innerHTML = head + profileHTML(viewBar());
  $('#content').innerHTML = `<div class="app tab-${state.tab}${example ? ' app-example' : ''}${isSimple() ? '' : ' full'}"><section id="tab-content" role="tabpanel" aria-labelledby="tab-${state.tab}"></section></div>`;
  paintStage();
  if (example) $('#go-home').onclick = () => goHome();
  bindSimple($('#content'));
  if ($('#mode')) $('#mode').onchange = (e) => switchMode(e.target.value);
  syncAddress();
  if (state.tab !== 'scout' && (!state.report || !state.games.length)) {
    $('#tab-content').innerHTML =
      `<div class="card empty"><strong>${t('empty.title')}</strong>${t('empty.text')}</div>`;
    return;
  }
  state.view++;
  const views = { overview, dna: dnaView, performance: performanceView, openings, time: streaks, coach: coachView, compare: compareView, wrapped: wrappedView, scout: scoutView };
  if (isSimple()) Object.assign(views, { overview: simpleOverview, performance: simplePerformance, openings: simpleOpenings, time: simpleTime });
  if (example && ['time', 'coach', 'wrapped'].includes(state.tab)) paintStage({ games: [] });
  if (example) Object.assign(views, { dna: exampleDna, time: needGames, coach: needGames, wrapped: needGames });
  // A type or an advice made from a third of the games would change a few seconds later.
  if (!example && holding() && (isSimple() ? ['dna', 'coach', 'wrapped', 'openings', 'time'] : ['dna', 'coach', 'wrapped']).includes(state.tab)) {
    $('#tab-content').innerHTML = holdCard();
    if (state.tab === 'dna') paintStage({ games: [] });
  } else views[state.tab]();
  bindSimple($('#tab-content'));
  if (state.tab === 'overview') addPlayerLink();
  if (!example && state.tab === 'overview') addNewsCard();
  if (!example && (state.tab === 'overview' || state.tab === 'coach')) addFixCard();
}
// What was here last time, kept in this browser only: the newest game seen and the ratings then.
const SEEN_KEY = 'lda-seen';
const SEEN_PLAYERS = 20;
let news = null; // worked out once for a loaded player, so changing tabs keeps it
function sinceLastVisit() {
  const d = state.dataset;
  if (!d || d.origin === 'file' || loadingNow() || !state.games.length) return null;
  const key = `${d.platform}:${d.username.toLowerCase()}:${d.sourceSpeed}`;
  if (news?.key === key) return news;
  let seen = {};
  try {
    seen = JSON.parse(stored(SEEN_KEY)) || {};
  } catch {}
  const before = seen[key];
  const games = state.games.filter((g) => g.start).sort((a, b) => a.start - b.start);
  if (!games.length) return null;
  const ratings = {};
  for (const g of games) if (g.speed && g.rating) ratings[g.speed] = g.rating;
  const fresh = before ? games.filter((g) => g.start > before.at) : [];
  news = { key, fresh, all: fresh.length === games.length, ratings, before };
  delete seen[key]; // the newest visit goes to the end, the oldest ones are forgotten
  seen[key] = { at: games.at(-1).start, ratings };
  store(SEEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(seen).slice(-SEEN_PLAYERS))));
  return news;
}
function addNewsCard() {
  const x = sinceLastVisit();
  if (!x?.fresh.length) return;
  const [wins, draws, losses] = [0, 1, 2].map((r) => x.fresh.filter((g) => g.result === r).length);
  const moved = [...new Set(x.fresh.map((g) => g.speed))]
    .filter((s) => x.ratings[s] && x.before.ratings?.[s])
    .map((s) => `${speedName(s)} ${num(x.before.ratings[s])} → ${num(x.ratings[s])} (${signed(x.ratings[s] - x.before.ratings[s])})`);
  $('#tab-content').insertAdjacentHTML('beforebegin', `<aside class="news-card"><strong>${t('news.title')}</strong><p>${t(x.all ? 'news.atLeast' : 'news.games', { n: num(x.fresh.length) })} · ${t('news.score', { wins, draws, losses })}</p>${moved.length ? `<p>${esc(moved.join(' · '))}</p>` : ''}</aside>`);
}
// The player's own mistakes, to be solved again: Chess Lab does the asking.
function addFixCard() {
  const d = state.dataset;
  if (!d || d.origin === 'file') return;
  $('#tab-content').insertAdjacentHTML('beforebegin', `<aside class="fix-card"><div><strong>${t('fix.title')}</strong><p>${t('fix.note')}</p></div><span class="fix-actions"><button type="button" class="primary" id="fix-start">${t('fix.go')}</button><button type="button" class="secondary" id="fix-share">${t('fix.share')}</button></span><p class="fix-status" role="status"></p></aside>`);
  $('#fix-share').onclick = async () => {
    const link = `${isLocal() ? PUBLIC_URL : location.origin + location.pathname}?lab=fix&players=${d.platform}:${encodeURIComponent(d.username)}`;
    const status = $('.fix-status');
    try {
      await navigator.clipboard.writeText(link);
      status.textContent = t('fix.copied');
    } catch {
      status.textContent = link;
    }
  };
  $('#fix-start').onclick = () => showLab(new URLSearchParams({ lab: 'fix', me: `${d.platform}:${d.username}` }));
}
// The saved example has its style numbers, but not the games behind them.
function exampleDna() {
  const x = EXAMPLE_DNA;
  paintStage({ games: exampleGames(), metrics: x.metrics, title: t('archetype.' + x.archetype), text: t(`archetype.${x.archetype}.text`), note: t('field.pieceNote', { n: x.n }) });
  $('#tab-content').innerHTML = `<article class="card dna-hero"><p class="hero-sub">${gameCount(x.n)} · ${date(x.from)} – ${date(x.to)}</p>${strandList(x.metrics)}<p class="table-note">${t('simple.styleNotStrength')}</p></article>`;
}
// A section that cannot be shown for the example leads to the username field.
function needGames() {
  $('#tab-content').innerHTML = `<div class="card empty"><strong>${t('home.need')}</strong><button type="button" class="primary" id="enter-name">${t('home.enter')}</button></div>`;
  $('#enter-name').onclick = () => { openSearch(true); chooseGoal(state.tab); };
}
// Back to the first screen without reloading the page.
async function goHome() {
  leaveLab();
  state.controller?.abort();
  scoutState.job?.controller.abort();
  viewState.comparison?.controller.abort();
  scoutState.job = viewState.comparison = viewState.linkPending = pendingLink = null;
  Object.assign(state, { dataset: null, profile: null, report: null, tab: 'overview', nextTab: null, example: false });
  feedback();
  paintGoal();
  $('#username').value = '';
  $('#import-form').hidden = true;
  $('#import-toggle').setAttribute('aria-expanded', 'false');
  $('.options').open = false;
  $('#search-button').disabled = false;
  await setData(SAMPLE_DATA, ++state.request);
  scrollTo(0, 0);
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
function outcomes(r) {
  const vals = [r.wins || 0, r.draws || 0, r.losses || 0],
    total = vals.reduce((a, b) => a + b, 0) || 1;
  return `<div class="outcomes"><div class="outcome-bar" aria-hidden="true">${vals.map((v, i) => `<i class="${RESULT_KEYS[i]}" style="flex:${v / total}"></i>`).join('')}</div>${['results.wins', 'results.draws', 'results.losses'].map((key, i) => `<div class="legend-row"><span class="key key-${RESULT_KEYS[i]}">${t(key)}</span><strong>${num(vals[i])} <span class="muted">${pct(vals[i] / total)}</span></strong></div>`).join('')}</div>`;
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
  const r = state.report,
    token = state.view;
  // The advice first here too, in one strip; the numbers follow.
  if (state.dataset)
    if (holding()) $('#lead').innerHTML = holdCard();
    else
      mainWeak().then((weak) => {
        if (token !== state.view) return;
        $('#lead').innerHTML = `<article class="card sheet pink next wide-answer"><h3 class="block-title">${t('simple.improve')}</h3>${weakCard(r, weak)}</article>`;
        bindSimple($('#lead'));
      });
  const style = r.style?.key || 'decision';
  $('#tab-content').innerHTML =
    `<div class="kpi-grid">${kpi(t('overview.games'), num(r.total), t('overview.analyzed'), '♙')}${kpi(t('overview.winRate'), pct(r.winRate), t('overview.winsOf', { wins: r.wins, count: r.total }), '↗')}${kpi(t('overview.rating'), num(r.rating), t('overview.change', { delta: signed(r.ratingChange) }), '◇')}${kpi(t('overview.peak'), num(r.peak), t('overview.peakSub'), '✧')}</div><div class="chart-grid">${chartCard(r)}<div class="stack"><article class="card"><div class="card-head"><div><h3>${t('overview.results')}</h3><p class="card-sub">${t('overview.resultsSub')}</p></div><span class="pill">${gameCount(r.total)}</span></div>${outcomes(r)}</article><article class="card"><div class="card-head"><div><h3>${t('overview.colors')}</h3><p class="card-sub">${t('overview.colorsSub')}</p></div></div><div class="mini-list">${rows((r.colors || []).map((x) => ({ ...x, label: t('color.' + x.color) })))}</div></article></div></div>${highlightsHTML(r)}<div class="below-grid trio"><article class="card"><h3>${t('overview.style')}</h3><p class="card-sub">${t('overview.styleSub')}</p><div class="insight"><strong>${t('style.' + style)}</strong>${t(`style.${style}.text`)}</div><div class="mini-list">${(r.style?.metrics || []).map((x) => `<div class="mini-row"><span class="label">${t('style.metric.' + x.key)}</span><span class="bar"><i style="width:${Math.max(0, Math.min(100, (x.value || 0) * 100))}%"></i></span><strong>${pct(x.value)}</strong></div>`).join('')}</div></article><article class="card"><h3>${t('overview.opponents')}</h3><p class="card-sub">${t('overview.opponentsSub')}</p><div class="mini-list">${rows(labelled(r.opponents, 'opponents'))}</div></article><article class="card"><h3>${t('overview.recent')}</h3><p class="card-sub">${t('overview.recentSub')}</p><div class="mini-list">${
      (r.recent || [])
        .slice(0, 5)
        .map(
          (x) =>
            `<div class="mini-row"><span class="label">${esc(x.opponent)} <span class="muted">${num(x.opponentRating)}</span></span><span>${t('result.' + x.result)}</span>${x.id ? `<a href="${gameUrl(x.id)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('common.openGame'))}">↗</a>` : ''}</div>`,
        )
        .join('') || t('overview.noGames')
    }</div></article></div>`;
  bindChart(r);
}
// 24 columns instead of a 24-line list: the shape of the day is visible at once. The
// engine counts hours in UTC, so they are counted here, by the reader's own clock.
function hourBars(games) {
  const by = new Map(FIELD_GROUPS.hour(games || []).map((x) => [x.key, { n: x.games.length, winRate: x.games.filter((g) => !g.result).length / x.games.length }]));
  const hours = [];
  const col = (h) => {
    const x = by.get(h),
      name = `${String(h).padStart(2, '0')}:00`,
      text = x?.n ? `${name}: ${pct(x.winRate)}, ${gameCount(x.n)}` : `${name}: ${t('common.noData')}`;
    hours.push(`<li>${esc(text)}</li>`);
    return `<li class="${x?.n >= LOW_SAMPLE ? '' : 'low'}" title="${esc(text)}"><span class="sr-only">${esc(text)}</span><i style="height:${x?.n ? Math.max(2, x.winRate * 100) : 0}%"></i></li>`;
  };
  return `<div class="hours"><span class="hours-y" aria-hidden="true"><span>100%</span><span>50%</span><span>0</span></span><ol>${Array.from({ length: 24 }, (_, h) => col(h)).join('')}</ol><div class="hours-x" aria-hidden="true">${[0, 6, 12, 18].map((h) => `<span>${String(h).padStart(2, '0')}:00</span>`).join('')}</div></div><details class="explain hour-list"><summary>${t('ux.hours')}</summary><ol>${hours.join('')}</ol></details>`;
}
function streaks() {
  const r = state.report;
  const table = labelled(r.streaks, 'streak')
    .map((x) => `<tr${x.n < LOW_SAMPLE ? ' class="muted"' : ''}><td>${x.label}</td><td>${num(x.n)}</td><td><strong>${pct(x.winRate)}</strong></td><td>${pct(x.expected)}</td><td class="muted">${pct(x.low)} – ${pct(x.high)}</td></tr>`)
    .join('');
  const card = (title, sub, body) => `<article class="card"><h3>${t(title)}</h3><p class="card-sub">${t(sub)}</p>${body}</article>`;
  $('#tab-content').innerHTML =
    `${r.tilt ? tiltCard(r) : `<p class="notice">${t('time.loadFirst')}</p>`}<div class="data-grid">${sessionCard(r)}${clockCard(r)}${card('time.after', 'time.afterSub', `<div class="table-wrap"><table class="compact"><thead><tr>${['previous', 'games', 'wins', 'expected', 'interval'].map((k) => `<th>${t('time.' + k)}</th>`).join('')}</tr></thead><tbody>${table || `<tr><td colspan="5">${t('common.noData')}</td></tr>`}</tbody></table></div>${explain('common.how', t('time.wilson'))}`)}${card('time.breaks', 'time.breaksSub', `<div class="mini-list">${rows(labelled(r.breaks, 'break'))}</div>${explain('time.howToRead', t('time.howToReadText'))}`)}<article class="card"><h3>${t('time.hour')}</h3><p class="card-sub">${t('time.hourSub', { n: LOW_SAMPLE, zone: zoneName() })}</p>${hourBars(stageGames())}</article>${card('time.saved', 'time.savedSub', `<div class="mini-list">${statRow('time.savedCount', num(r.comebacks?.n))}${statRow('time.savedRate', pct(r.comebacks?.rate))}${statRow('time.interval', r.comebacks?.low == null ? '—' : `${pct(r.comebacks.low)} – ${pct(r.comebacks.high)}`)}</div>${explain('common.how', t('time.savedNote'))}`)}</div>`;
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
    `<div class="section-title"><h2>${t('forecast.title')}</h2><p>${t('ux.ratingRange')}</p></div><div class="scenario-grid"><article class="card"><div class="card-head"><h3>${t('forecast.scenario')}</h3><button type="button" id="reset-scenario" class="text-button">${t('forecast.reset')}</button></div><p class="card-sub">${t(basic ? 'forecast.basicNote' : m.trained ? 'forecast.trainedNote' : 'forecast.baselineNote')}</p><div class="sliders">${ranges.map(([id, label, min, max, step]) => `<label><span class="slider-label">${label}<output id="out-${id}">${id === 'form' ? pct(d[id]) : num(d[id])}</output></span><input type="range" data-scenario="${id}" min="${min}" max="${max}" step="${step}" value="${Number.isFinite(+d[id]) ? +d[id] : min}"${off(id)}></label>`).join('')}<label><span class="slider-label">${t('forecast.color')}</span><select class="scenario-select" data-scenario="color"><option value="white" ${d.color === 'white' ? 'selected' : ''}>${t('color.white')}</option><option value="black" ${d.color === 'black' ? 'selected' : ''}>${t('color.black')}</option></select></label></div></article><article class="card"><h3>${t('forecast.outcome')}</h3><p class="card-sub">${t('forecast.outcomeSub')}</p><div id="prediction" class="prediction" aria-live="polite"><div>${t('common.calculating')}</div></div><div class="insight"><strong>${t(basic ? 'forecast.ratingsColorUsed' : m.trained ? 'forecast.extended' : 'forecast.baseline')}</strong>${m.trained ? t('forecast.trained', { train: num(m.trainN), test: num(m.testN) }) : t('forecast.needs')}</div><details class="explain model-check"><summary>${t('forecast.check')}</summary><p class="card-sub">${t('forecast.checkSub')}</p><div class="table-wrap"><table><thead><tr><th>${t('forecast.model')}</th><th>${t('forecast.logLoss')}</th><th>${t('forecast.brier')}</th></tr></thead><tbody><tr><td>${t('forecast.ratingsColor')}</td><td>${metric(m.baseline?.logLoss)}</td><td>${metric(m.baseline?.brier)}</td></tr><tr><td>${t('forecast.withForm')}</td><td>${metric(m.extended?.logLoss)}</td><td>${metric(m.extended?.brier)}</td></tr>${[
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
  for (const [id, label, min, max] of ranges.slice(0, 2)) {
    const range = $(`input[data-scenario="${id}"]`);
    const row = range.closest('label');
    const group = document.createElement('div');
    group.className = 'rating-input';
    row.before(group);
    group.append(row);
    range.setAttribute('aria-label', label);
    const input = document.createElement('input');
    Object.assign(input, { type: 'number', inputMode: 'numeric', min, max, step: 1, value: range.value });
    input.setAttribute('aria-label', label);
    input.title = t('ux.ratingInput');
    group.append(input);
    $('#out-' + id).classList.add('sr-only');
    range.addEventListener('input', () => { input.value = range.value; });
    const commit = () => {
      if (input.value && input.validity.valid && input.value !== range.value) {
        range.value = input.value;
        range.dispatchEvent(new Event('input', { bubbles: true }));
      } else input.value = range.value;
    };
    input.oninput = () => {
      if (input.value && input.validity.valid) commit();
    };
    input.onblur = commit;
    input.onkeydown = e => {
      if (e.key === 'Enter') {
        if (input.reportValidity()) commit();
      } else if (e.key === 'Escape') input.value = range.value;
    };
  }
  $('#reset-scenario').onclick = () => {
    state.scenario = null;
    performanceView();
    $('#reset-scenario').focus({ preventScroll: true });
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
    `<div id="tree-slot" class="gap-bottom"></div>${sharesCard(r)}<article class="card"><div class="card-head"><div><h3>${t('openings.card')}</h3><p class="card-sub">${t('openings.cardSub')}</p></div><span class="pill" id="opening-count" aria-live="polite"></span></div><div class="controls opening-tools"><input id="opening-filter" type="search" placeholder="${esc(t('ux.shortSearch'))}" value="${esc(state.openingFilter)}" aria-label="${esc(t('openings.searchLabel'))}">${select('opening-color', 'openings.color', ['all', 'white', 'black'].map((c) => [c, t('color.' + c)]))}${select('opening-min', 'openings.min', [[0, t('openings.any')], ...[5, 10, 20].map((n) => [n, t('openings.plus', { n })])])}${select('opening-sort', 'openings.sort', ['n', 'score', 'low', 'gap', 'name'].map((k) => [k, t('openings.sort.' + k)]))}<button type="button" class="text-button" id="reset-openings" hidden>${t('ux.reset')}</button></div><p class="opening-guide">${t('ux.score')}</p><div id="opening-table"></div>${r.openingsUnknown ? `<p class="table-note">${t('openings.unknown', { n: r.openingsUnknown })}</p>` : ''}${explain('common.how', t('openings.method'), t('openings.note'))}</article>`;
  $('#opening-sort').value = state.openingSort;
  $('#opening-color').value = state.openingColor;
  $('#opening-min').value = String(state.openingMin);
  $('#reset-openings').onclick = () => {
    $('#opening-filter').value = state.openingFilter = '';
    $('#opening-min').value = String(state.openingMin = 0);
    $('#opening-color').value = state.openingColor = 'all';
    $('#opening-sort').value = state.openingSort = 'n';
    state.openingOpen = '';
    state.openingAll = false;
    openingTable();
    $('#opening-filter').focus();
  };
  const bind = (id, event, apply) =>
    ($(id)[event] = (e) => {
      state.openingOpen = '';
      apply(e.target.value);
      openingTable();
    });
  bind('#opening-color', 'onchange', (v) => (state.openingColor = v));
  bind('#opening-min', 'onchange', (v) => (state.openingMin = Number(v)));
  bind('#opening-filter', 'oninput', (v) => (state.openingFilter = v));
  bind('#opening-sort', 'onchange', (v) => (state.openingSort = v));
  openingTable();
  mountTree();
}
const OPENING_ROWS = 12;
function openingTable() {
  $('#reset-openings').hidden = !state.openingFilter && !state.openingMin && state.openingColor === 'all' && state.openingSort === 'n';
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
      : state.openingSort === 'low' ? (a.score ?? Infinity) - (b.score ?? Infinity) || b.n - a.n
      : (b[state.openingSort] ?? -Infinity) - (a[state.openingSort] ?? -Infinity),
  );
  const head = ['openings.name', 'openings.colorColumn', 'time.games', 'openings.wdl', 'record.score', 'time.expected', 'openings.gap', 'openings.opponent', 'openings.verdict'];
  $('#opening-count').textContent = t('common.openings', { count: a.length });
  const shown = state.openingAll ? a : a.slice(0, OPENING_ROWS);
  const row = (x, i) => `<tr${x.n < LOW_SAMPLE ? ' class="low-n"' : ''}><td class="wrap"><strong>${esc(openingName(x.name) || t('openings.unnamed'))}</strong> <span class="muted">${esc(x.eco || '')}</span></td><td>${t('color.' + x.color)}</td><td>${num(x.n)}<small class="muted">${pct(x.share)}</small></td><td class="wdl-text">${x.wins} / ${x.draws} / ${x.losses}</td><td>${pct(x.score)}</td><td>${pct(x.expectedScore ?? (isExample() ? x.expected : null))}</td><td class="${VERDICT_TONE[x.verdict] || ''}">${points(x.gap)}${x.baseline === 'rating' ? `<small class="muted">${t('ux.ratingBase')}</small>` : ''}</td><td>${num(x.avgOpponent == null ? null : Math.round(x.avgOpponent))}</td><td class="wrap ${VERDICT_TONE[x.verdict] || 'muted'}">${x.verdict ? t('verdict.' + x.verdict) : '—'}</td><td><button class="text-button opening-detail" aria-label="${esc(t('ux.gameLinks',{ name:openingName(x.name), color:t('color.'+x.color) }))}" data-index="${i}" type="button" aria-expanded="false">${t('openings.gamesButton')}</button></td></tr>`;
  $('#opening-table').innerHTML =
    `<div class="table-wrap"><table class="compact"><thead><tr>${head.map((k) => `<th>${t(k)}</th>`).join('')}<th></th></tr></thead><tbody>${shown.map(row).join('') || `<tr><td colspan="10">${t('openings.nothing')}</td></tr>`}</tbody></table></div>${a.length > OPENING_ROWS ? `<div class="more-row"><button type="button" class="secondary" id="opening-more" aria-expanded="${!!state.openingAll}">${state.openingAll ? t('openings.fewer') : t('openings.all', { n: num(a.length) })}</button></div>` : ''}<div id="opening-detail"></div>`;
  if ($('#opening-more'))
    $('#opening-more').onclick = () => {
      state.openingAll = !state.openingAll;
      openingTable();
      $('#opening-more').focus({ preventScroll: true });
    };
  const toggle = (button, x) => {
    const wasOpen = button.getAttribute('aria-expanded') === 'true';
    document.querySelectorAll('.opening-expanded').forEach((el) => el.remove());
    document.querySelectorAll('.opening-detail').forEach((el) => el.setAttribute('aria-expanded', 'false'));
    state.openingOpen = wasOpen ? '' : `${x.name}|${x.color}`;
    if (wasOpen) return;
    button.setAttribute('aria-expanded', 'true');
    const links = (x.ids || [])
      .slice(0, 30)
      .map((id) => `<a href="${gameUrl(id)}" target="_blank" rel="noopener noreferrer">${esc(id)} ↗</a>`)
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
  // While a load goes on, the time control follows the games until the reader picks one.
  const picked = () => keep && state.speedPicked && counts[state.wantedSpeed];
  let speed =
    picked()
      ? state.wantedSpeed
      : Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0] || 'blitz';
  let analysis =
    data.report ?? (dataset && data.games?.length ? await report('analyze', dataset, { speed }) : null);
  // Another time control may have been chosen while this batch was analyzed.
  while (dataset && request === state.request && picked() && state.wantedSpeed !== speed) {
    speed = state.wantedSpeed;
    analysis = await report('analyze', dataset, { speed });
  }
  if (request !== state.request) return;
  state.prediction++;
  if (dataset?.username !== state.dataset?.username || dataset?.platform !== state.dataset?.platform) {
    viewState.period = 'all';
    viewState.dnaSpeed = null;
    viewState.comparison?.controller.abort();
    viewState.comparison = null;
    state.openingOpen = '';
  }
  Object.assign(state, {
    profile: data.profile,
    games: data.games || [],
    dataset: data.games?.length ? dataset : null,
    report: analysis,
    source: data.source || siteName(dataset?.platform),
    speed,
    wantedSpeed: speed,
    modeError: null,
    ...(keep ? {} : { speedPicked: false, openingFilter: '', openingMin: 0, openingColor: 'all', openingSort: 'n', openingAll: false, openingOpen: '', scenario: null }),
  });
  // Prepare the open section first, so a new batch does not flash a spinner.
  if (keep && dataset && !holding()) await Promise.all(warmReports()).catch(() => {});
  if (request !== state.request) return;
  drawSoon(keep);
}
// Never redraw under someone's fingers: while a name is being typed, a slider is held or
// a note is open, the page waits. It is drawn as soon as they are done: a batch may be the
// last one, so a draw that has to wait is put off, never dropped.
let drawTimer = 0,
  typedAt = 0;
document.addEventListener('input', () => (typedAt = Date.now()), true);
const inUse = () => {
  const active = document.activeElement;
  if (document.querySelector('.shell .tip:not([hidden])')) return true;
  if (!$('#stage').contains(active) && !$('#content').contains(active)) return false;
  if (active.type === 'range') return active.matches(':active');
  return active.tagName === 'INPUT' && !active.readOnly && Date.now() - typedAt < 1500;
};
function drawSoon(keep) {
  clearTimeout(drawTimer);
  if (keep && inUse()) {
    state.waiting = true;
    drawTimer = setTimeout(() => drawSoon(true), 300);
    return;
  }
  const waited = state.waiting,
    content = $('#content');
  state.waiting = false;
  content.style.minHeight = keep ? `${content.offsetHeight}px` : ''; // keeps the scroll position
  redraw();
  if (keep) setTimeout(() => (content.style.minHeight = ''), 300);
  if (waited) paintFeedback();
}
// What the open section is going to need; asked for before it is drawn.
const warmReports = () => {
  const dna = () => report('dna', state.dataset, dnaOptions()),
    coach = () => report('coach', state.dataset, treeSample());
  return { overview: [dna, coach], dna: [dna, coach], coach: [coach], openings: [coach] }[isSimple() || state.tab === 'dna' ? state.tab : '']?.map((ask) => ask()) || [];
};
// Conclusions wait for the games that were asked for (300 are enough for them). Numbers are
// shown at once and marked as preliminary.
const CONCLUDE_FROM = 300;
const loadingNow = () => {
  const job = state.job;
  return Boolean(job) && !job.final && !['complete', 'paused', 'stopped'].includes(job.stage);
};
const holding = (n = state.games.length) =>
  loadingNow() && n < Math.min(CONCLUDE_FROM, state.job.max) && (!state.dataset || state.dataset.username.toLowerCase() === state.job.name.toLowerCase());
const holdCard = () =>
  `<div class="card empty hold" role="status"><span class="spinner"></span><strong>${t('hold.title')}</strong><p>${esc(t('hold.text', { n: num(state.games.length), max: num(Math.min(CONCLUDE_FROM, state.job.max)) }))}</p></div>`;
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
    ours = $('#content').contains(active) || $('#stage').contains(active),
    typed = ours && active.tagName === 'INPUT' && active.type !== 'range',
    id = ours && (typed || active.getAttribute('role') === 'combobox') ? active.id : '',
    text = typed ? active.value : '';
  render();
  // The field comes back with the same words in it and the cursor at their end.
  if (id)
    setTimeout(() => {
      const field = document.getElementById(id);
      if (!field || document.activeElement !== document.body) return;
      field.focus({ preventScroll: true });
      if (typed && field.value !== text) field.value = text;
    });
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
  state.speedPicked = true;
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
// ---- Where the games come from. The switch says where the next search looks; a
// loaded player keeps the site it came from (dataset.platform).
function paintPlatform() {
  const site = siteName(state.platform);
  document.querySelectorAll('button[data-platform]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.platform === state.platform)));
  $('#username').placeholder = t('search.placeholder', { site });
  $('#username').closest('label').querySelector('.sr-only').textContent = t('search.username', { site });
  const speed = $('#speed'),
    chosen = speed.value,
    choices = ['all', ...SEARCH_SPEEDS[state.platform]];
  // Each site has its own time controls.
  speed.innerHTML = choices.map((s) => `<option value="${s}">${esc(t(s === 'all' ? 'speed.all.option' : 'speed.' + s))}</option>`).join('');
  speed.value = choices.includes(chosen) ? chosen : 'all';
  paintOptions();
}
function setPlatform(platform, save = true) {
  if (!PLATFORMS[platform] || platform === state.platform) return;
  state.platform = platform;
  if (save)
    try {
      localStorage.setItem('lda-platform', platform);
    } catch {
      // Private windows: the choice lasts until the page is closed.
    }
  paintPlatform();
}
// Redraw statistics when the sample has grown noticeably, not after every batch.
const worthDrawing = (count, shown) => count > shown && (!shown || count >= Math.max(shown + 250, shown * 1.5));

// A load that has gone quiet says so, instead of looking frozen.
const QUIET_MS = 20_000;
function watchLoad(job) {
  const timer = setInterval(() => {
    if (state.job !== job || !['connecting', 'queued', 'profile', 'games', 'analytics', 'calculating'].includes(job.stage)) {
      if (state.job !== job || ['complete', 'paused', 'stopped'].includes(job.stage)) clearInterval(timer);
      return;
    }
    const quiet = Date.now() - job.beat > QUIET_MS;
    if (quiet === Boolean(job.quiet)) return;
    job.quiet = quiet;
    paintFeedback();
  }, 1000);
}

async function runSearch(name, speed, max, resume = false, platform = state.platform) {
  state.controller?.abort();
  const controller = (state.controller = new AbortController()),
    request = ++state.request;
  const last = resume ? state.job : null;
  setPlatform(platform, false); // a link or a button may name another site
  const job = (state.job = {
    name,
    platform,
    speed,
    max,
    stage: 'connecting',
    count: last?.count || 0,
    shown: last?.shown || 0,
    data: last?.data || null,
  });
  state.message = null;
  job.beat = Date.now();
  watchLoad(job);
  track('analysis_started', { type: 'player' });
  // The form always shows what is being loaded, also when a link or a button started it.
  $('#username').value = name;
  for (const [id, value] of [['#speed', speed], ['#max', String(max)]])
    if ([...$(id).options].some((o) => o.value === value)) $(id).value = value;
  paintOptions();
  $('#search-button').disabled = true;
  paintFeedback();
  const current = () => request === state.request && !controller.signal.aborted;
  const remember = (data) => {
    job.data = data;
    job.count = data.count;
  };
  try {
    const data = await loadPlayer(name, {
      platform,
      speed,
      max,
      signal: controller.signal,
      onProgress: (progress) => {
        if (!current()) return;
        job.stage = progress.stage === 'games' && !progress.count ? 'connecting' : progress.stage;
        job.seconds = progress.seconds;
        job.error = progress.stage === 'retrying' ? progress.error : null;
        if (progress.count) job.count = Math.max(job.count, progress.count);
        job.beat = Date.now();
        paintFeedback();
      },
      onBatch: async (batch) => {
        if (!current()) return;
        remember(batch);
        if (!worthDrawing(batch.count, job.shown)) return paintFeedback();
        job.stage = 'analytics';
        paintFeedback();
        await showPartial(job, request);
        if (!current()) return;
        job.stage = 'games'; // the numbers are drawn, the next games are on their way
        job.beat = Date.now();
        paintFeedback();
      },
    });
    if (request !== state.request) return;
    if (data.count !== undefined) remember(data);
    job.stage = 'calculating';
    job.beat = Date.now();
    paintFeedback();
    job.final = true;
    await setData(data, request, job.shown > 0);
    if (request !== state.request) return;
    job.count = state.games.length;
    job.stage = 'complete';
    if (!state.games.length) {
      track('analysis_failed', { type: 'player', reason: 'no_games' });
      feedback(() => t('status.noRated'));
      openSearch(true);
      if (speed !== 'all') {
        state.message.action = { label: () => t('ux.noGames'), run: () => runSearch(name, 'all', max, false, platform) };
        paintFeedback();
      }
    } else {
      track('analysis_completed', { type: 'player' });
      paintFeedback();
    }
  } catch (err) {
    if (request !== state.request) return;
    if (err.name !== 'AbortError') track('analysis_failed', { type: 'player', reason: statsReason(err) });
    if (err.partial?.count) remember(err.partial);
    if (job.data?.count) {
      const held = holding();
      Object.assign(job, { stage: 'paused', error: err });
      await showPartial(job, request, held);
      paintFeedback();
    } else if (err.profile) {
      await setData({ profile: err.profile, games: [], source: siteName(platform) }, request);
      feedback(() => t('status.importInstead', { error: errorText(err) }), true);
      $('#import-form').hidden = false;
      $('#import-toggle').setAttribute('aria-expanded', 'true');
    } else if (err.name === 'AbortError') feedback(() => t('status.cancelled'));
    else {
      const retry = RETRYABLE.has(err.code) && err.code !== 'rateLimit';
      feedback(() => retry && navigator.onLine === false ? t('ux.offline') : errorText(err), true);
      openSearch(true);
      if (retry) {
        state.message.action = {
          label: () => t('load.retry'),
          run: () => $('#search-form').requestSubmit(),
        };
        paintFeedback();
      }
      // The commonest reason: the name belongs to the other site.
      if (err.code === 'notFound') {
        const other = platform === 'lichess' ? 'chesscom' : 'lichess';
        state.message.action = {
          label: () => t('search.otherSite', { site: siteName(other) }),
          run: () => runSearch(name, SEARCH_SPEEDS[other].includes(speed) ? speed : 'all', max, false, other),
        };
        paintFeedback();
      }
    }
  } finally {
    if (request === state.request) $('#search-button').disabled = false;
  }
}
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const profile = profileInput($('#username').value);
  if (profile) {
    $('#username').value = profile.name;
    if (profile.site) setPlatform(profile.site);
  }
  const name = $('#username').value.trim();
  if (!LINK_USER.test(name)) {
    feedback(() => t(name.length < 2 ? 'status.shortName' : 'ux.invalid'), true);
    $('#username').setAttribute('aria-invalid', 'true');
    $('#username').focus();
    return;
  }
  $('.options').open = false;
  if (state.nextTab) state.tab = state.nextTab;
  state.nextTab = null;
  paintGoal();
  viewState.linkPending = null;
  pendingLink = null;
  openSearch(false);
  runSearch(name, $('#speed').value, Number($('#max').value));
});
// On a phone the form is folded while a report is open: the report comes first.
function openSearch(open) {
  $('.search-panel').classList.toggle('open', open);
  $('#search-toggle').setAttribute('aria-expanded', String(open));
}
$('#search-toggle').onclick = () => {
  const open = !$('.search-panel').classList.contains('open');
  openSearch(open);
  if (open) $('#username').select();
};
$('#open-scout').onclick = () => showScout();
// A question on the first screen: comparing and scouting open at once; the others need
// a username, so they start the analysis when it is typed and say so when it is not.
function paintGoal() {
  document.querySelectorAll('[data-goal]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.goal === state.nextTab)));
  $('#goal-hint').hidden = !state.nextTab;
  $('#goal-hint span').textContent = state.nextTab ? t('ux.selected', { name: t('tab.' + state.nextTab) }) : '';
}
function chooseGoal(goal) {
  if (goal === 'compare') return openTab('compare'), $('#compare-me')?.focus();
  state.nextTab = state.nextTab === goal ? null : goal;
  paintGoal();
  if (state.nextTab && $('#username').value.trim().length > 1) return $('#search-form').requestSubmit();
  $('#username').focus({ preventScroll: true });
  $('#search-form').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
document.querySelectorAll('[data-goal]').forEach((button) => (button.onclick = () => chooseGoal(button.dataset.goal)));
$('#goal-clear').onclick = () => {
  state.nextTab = null;
  paintGoal();
  $('#username').focus();
};
$('#example-shortcut').onclick = $('#try-example').onclick = () => openTab('overview');
$('#filters-done').onclick = () => {
  $('.options').open = false;
  $('#username').focus();
};
$('.options').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || !$('.options').open || $('.options [aria-expanded=true]')) return;
  $('.options').open = false;
  $('.options summary').focus();
});
$('#username').oninput = () => {
  if ($('#username').hasAttribute('aria-invalid')) {
    $('#username').removeAttribute('aria-invalid');
    feedback();
  }
};
document.querySelector('.brand').addEventListener('click', (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  goHome();
});
$('#import-toggle').onclick = () => {
  $('#import-form').hidden = !$('#import-form').hidden;
  $('#import-toggle').setAttribute('aria-expanded', String(!$('#import-form').hidden));
  if ($('#import-form').hidden) return;
  if (!$('#import-name').value) $('#import-name').value = $('#username').value.trim();
  // On a phone the button is far from the form.
  $('#import-form').scrollIntoView({ block: 'center' });
  $('#import-name').focus({ preventScroll: true });
};
$('#file').onchange = () => {
  paintFileName();
};
$('#import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = $('#file').files[0],
    name = ($('#import-name').value || $('#username').value).trim();
  if (!name) {
    feedback(() => t('status.needName'), true);
    $('#import-name').focus();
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
  track('analysis_started', { type: 'file' });
  try {
    const data = await importFile(file, name);
    if (request === state.request && state.nextTab) {
      state.tab = state.nextTab;
      state.nextTab = null;
      paintGoal();
    }
    await setData(data, request);
    if (request === state.request) {
      track('analysis_completed', { type: 'file' });
      feedback(() => (data.skipped ? t('status.importedSkipped', { n: data.skipped }) : t('status.imported')));
      $('#import-form').hidden = true;
      $('#import-toggle').setAttribute('aria-expanded', 'false');
    }
  } catch (err) {
    if (request !== state.request) return;
    track('analysis_failed', { type: 'file', reason: statsReason(err) });
    feedback(() => errorText(err), true);
  }
});
function paintOptions() {
  const chosen = (id) => $(id).selectedOptions[0]?.textContent || '';
  $('#options-summary').textContent = `${chosen('#speed')} · ${chosen('#max')}`;
}
for (const id of ['#speed', '#max']) $(id).addEventListener('change', paintOptions);
function paintFileName() {
  $('#file-name').textContent = $('#file').files[0]?.name || t('import.choose');
  $('#import-submit').disabled = !$('#file').files.length;
}
// Summary or Detailed: in the header while a report is open. Where the header is narrow
// the two buttons are in a menu.
const modeBox = $('#mode-box'),
  modeMenu = $('#mode-menu');
function paintMode(visible = !modeBox.hidden) {
  modeBox.hidden = !visible;
  modeBox.querySelectorAll('[data-mode]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.mode === uiMode));
    b.title = t(`mode.${b.dataset.mode}.note`);
    b.dataset.sub = t(`mode.${b.dataset.mode}.short`);
  });
  modeBox.dataset.note = t(`mode.${uiMode}.note`);
  modeMenu.querySelector('span').innerHTML = `<span class="mode-prefix">${esc(t('mode.label'))} · </span>${esc(t('mode.' + uiMode))}`;
  modeMenu.setAttribute('aria-label', `${t('mode.label')}: ${t('mode.' + uiMode)}`);
}
function openModeMenu(open) {
  modeBox.classList.toggle('open', open);
  modeMenu.setAttribute('aria-expanded', String(open));
}
modeMenu.onclick = () => {
  openModeMenu(!modeBox.classList.contains('open'));
  if (modeBox.classList.contains('open')) modeBox.querySelector('[aria-pressed=true]').focus();
};
modeBox.querySelectorAll('[data-mode]').forEach(
  (button) =>
    (button.onclick = () => {
      const from = scrollY;
      setMode(button.dataset.mode);
      scrollToSection(from);
      if (!modeBox.classList.contains('open')) return;
      openModeMenu(false);
      modeMenu.focus();
    }),
);
modeBox.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !modeBox.classList.contains('open')) return;
  openModeMenu(false);
  modeMenu.focus();
});
modeBox.addEventListener('focusout', (e) => e.relatedTarget && !modeBox.contains(e.relatedTarget) && openModeMenu(false));
document.addEventListener('pointerdown', (e) => !modeBox.contains(e.target) && openModeMenu(false));
// Simple or Detailed is about the report, so on wide screens it sits with the report.
const wide = matchMedia('(min-width:1101px)');
const placeMode = () => (wide.matches ? $('#mode-slot').append(modeBox) : $('#nav-hint').before(modeBox));
wide.addEventListener('change', placeMode);
placeMode();
const isLight = () => document.documentElement.dataset.theme === 'light';
// The look and the starting values of a search, kept in this browser.
const lightSystem = matchMedia('(prefers-color-scheme: light)');
const stored = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
// What was chosen, which for "as in the system" is not what is on screen.
const themeChoice = () => (stored('lda-theme') === 'system' ? 'system' : isLight() ? 'light' : 'dark');
function paintTheme() {
  document.querySelector('meta[name="theme-color"]').content = isLight() ? '#ffffff' : getComputedStyle(document.documentElement).getPropertyValue('--ink').trim();
}
function setTheme(choice) {
  const before = isLight();
  document.documentElement.dataset.theme = choice === 'system' ? (lightSystem.matches ? 'light' : 'dark') : choice;
  store('lda-theme', choice);
  paintTheme();
  if (before !== isLight()) track('theme_changed', { theme: isLight() ? 'light' : 'dark' });
}
// The colour sets: the two colours shown on each button.
const PALETTES = { ink: ['#11175c', '#ffe14d'], board: ['#10301f', '#dcf26e'], cherry: ['#3a0f27', '#ffc4d4'], sea: ['#06303b', '#86ecdc'], graphite: ['#0b0b0d', '#ffe14d'] };
function setPalette(name) {
  if (name === 'ink') delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = name;
  store('lda-palette', name);
  paintTheme();
}
function paintPalettes() {
  const box = $('#set-palette'),
    chosen = document.documentElement.dataset.palette || 'ink';
  box.innerHTML = Object.entries(PALETTES)
    .map(([name, [a, b]]) => `<button type="button" class="swatch" value="${name}" aria-pressed="${name === chosen}"><i style="--a:${a};--b:${b}"></i>${esc(t('settings.palette.' + name))}</button>`)
    .join('');
  box.querySelectorAll('button').forEach(
    (button) =>
      (button.onclick = () => {
        setPalette(button.value);
        box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      }),
  );
}
lightSystem.addEventListener('change', () => stored('lda-theme') === 'system' && setTheme('system'));
const settings = $('#settings');
function paintSettings() {
  const group = (id, choices, chosen, pick) => {
    const box = $(id);
    box.innerHTML = choices.map(([value, label]) => `<button type="button" value="${value}" aria-pressed="${value === chosen}">${esc(label)}</button>`).join('');
    box.querySelectorAll('button').forEach(
      (button) =>
        (button.onclick = () => {
          pick(button.value);
          box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        }),
    );
  };
  const starting = (name) => (value) => {
    store('lda-' + name, value);
    $('#' + name).value = value;
    paintOptions();
  };
  const speeds = ['all', ...SEARCH_SPEEDS[state.platform]];
  group('#set-theme', ['dark', 'light', 'system'].map((v) => [v, t('settings.theme.' + v)]), themeChoice(), setTheme);
  paintPalettes();
  group('#set-speed', speeds.map((v) => [v, t(v === 'all' ? 'speed.all.option' : 'speed.' + v)]), speeds.includes(stored('lda-speed')) ? stored('lda-speed') : 'all', starting('speed'));
  group('#set-max', [...$('#max').options].map((o) => [o.value, o.value]), stored('lda-max') || '300', starting('max'));
}
function applyStartingValues() {
  for (const name of ['speed', 'max']) {
    const value = stored('lda-' + name);
    if ([...$('#' + name).options].some((o) => o.value === value)) $('#' + name).value = value;
  }
  paintOptions();
}
$('#settings-open').onclick = () => {
  paintSettings();
  settings.showModal();
};
$('#settings-close').onclick = () => settings.close();
// A press on the dimmed page around the window closes it.
settings.onclick = (event) => event.target === settings && settings.close();
// The first screen shows the idea on real games: the example's squares gather into its piece.
const exampleGames = () => (exampleGames.list ??= ratingGames(SAMPLE_DATA.report.history).slice(-EXAMPLE_DNA.n));
let demo = null;
function exampleOpening() {
  return (SAMPLE_DATA.report.openings || []).filter((o) => o.n >= 20 && o.score < o.expected)
    .sort((a, b) => a.score - a.expected - (b.score - b.expected))[0];
}
function paintDemo() {
  const x = EXAMPLE_DNA,
    games = exampleGames(),
    first = !demo;
  $('#demo-who').innerHTML = `<b>${esc(t('archetype.' + x.archetype))}</b> ${esc(x.username)}`;
  // One real conclusion from the saved example: the opening furthest below what the ratings promise.
  const weak = exampleOpening();
  $('#demo-finding').hidden = !weak;
  if (weak) $('#demo-finding').textContent = t('demo.finding', { name: openingName(weak.name), color: t('with.' + weak.color), games: gameCount(weak.n), score: pct(weak.score), expected: pct(weak.expected) });
  demo ??= createField($('#demo'));
  const piece = { games, metrics: x.metrics, center: 0.33, room: matchMedia('(max-width:700px)').matches ? null : 0.6, label: t('field.pieceLabel', { name: t('archetype.' + x.archetype) }), note: t('field.pieceNote', { n: x.n }) };
  if (!first || calmMotion()) return demo.set(piece, false);
  demo.set({ games, groups: FIELD_GROUPS.month(games), label: piece.label }, true);
  setTimeout(() => demo.set(piece), 1300);
}
function paintLanguage() {
  translatePage();
  paintFileName();
  paintPlatform();
  paintInvite();
  paintGoal();
  paintTheme();
  paintMode();
  $('#try-example').textContent = t('home.tryButton', { name: EXAMPLE_DNA.username });
  paintDemo();
  if (labIsOpen()) labRender();
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === language)));
}
// Switching redraws what is on screen from data already in memory: no reload, no new download.
document.querySelectorAll('[data-lang]').forEach(
  (button) =>
    (button.onclick = () => {
      if (!setLanguage(button.dataset.lang)) return;
      track('language_changed', { language });
      const content = $('#content');
      content.style.minHeight = `${content.offsetHeight}px`; // keeps the scroll position
      paintLanguage();
      paintFeedback();
      if (state.profile || ownTools.includes(state.tab)) render();
      setTimeout(() => (content.style.minHeight = ''), 500);
    }),
);
paintLanguage();
applyStartingValues();
$('#clear-cache').onclick = async () => {
  if ($('#search-button').disabled) {
    $('#cache-status').textContent = t('cache.busy');
    return;
  }
  try {
    await clearSavedGames();
    forgetReport();
    $('#cache-status').textContent = t('cache.cleared');
  } catch {
    $('#cache-status').textContent = t('cache.failed');
  }
};
document.querySelectorAll('button[data-platform]').forEach(
  (button) => (button.onclick = () => setPlatform(button.dataset.platform)),
);
backend().then((server) => ($('#cache-note').hidden = server || !gameCache.available())).catch(() => {});
(async () => {
  if (!document.documentElement.dataset.theme) document.documentElement.dataset.theme = 'dark';
  const link = parseLink(location.search);
  if (link?.type === 'lab') {
    // The example stays behind the Lab, so that leaving it shows a page. Not on
    // the Lab's own domain: leaving it goes to another address.
    if (!location.hostname.startsWith('lab.')) await setData(SAMPLE_DATA, ++state.request);
    return showLab(link.params);
  }
  if (link?.type === 'tool') {
    state.tab = link.tab;
    return render();
  }
  if (link && link.type !== 'invalid') {
    pendingLink = link;
    if ([...$('#speed').options].some((o) => o.value === link.speed)) $('#speed').value = link.speed;
    paintOptions();
    if (link.type !== 'challenge') return openLink(link); // everything needed is in the address
    paintInvite();
    return;
  }
  if (link) feedback(() => t('link.invalid'), true);
  await setData(SAMPLE_DATA, ++state.request);
})();
