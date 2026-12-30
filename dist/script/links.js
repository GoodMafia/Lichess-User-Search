// Shareable links. A link carries only public usernames, a time control and a tab.
// A link that names everything it needs opens at once; only the challenge (one name)
// waits, because the visitor has to add their own username. The address bar always
// holds such a link for what is on screen, so reloading and Back keep the player.
const PUBLIC_URL = 'https://chesspixels.com/';
const LINK_USER = /^[a-z0-9_-]{2,30}$/i;
const LINK_GAMES = [100, 300, 500, 1000, 5000];
const LINK_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
// Sections whose numbers follow the time control picked above them.
const MODE_TABS = ['overview', 'performance', 'openings', 'time', 'coach'];
// The time control a section is showing, when it is not the one a fresh load would.
function linkView(tab) {
  if (tab === 'dna') return viewState.dnaSpeed === state.speed ? '' : viewState.dnaSpeed || '';
  const speeds = datasetSpeeds();
  return MODE_TABS.includes(tab) && speeds.length > 1 && state.speed !== speeds[0] ? state.speed : '';
}
// Links without "platform" are Lichess ones, as every link made before Chess.com was.
const linkSite = (value) => (value === 'chesscom' ? 'chesscom' : 'lichess');

const isSurvivalPath = () => /\/survival(\.html)?$/.test(location.pathname);
function parseLink(search) {
  const params = new URLSearchParams(search);
  // Pixel Survival also has an address of its own.
  if (isSurvivalPath()) params.set('lab', 'survival');
  if (params.has('lab') || location.hostname.startsWith('lab.')) return { type: 'lab', params };
  const speed = LINK_SPEEDS.includes(params.get('speed')) ? params.get('speed') : '',
    platform = linkSite(params.get('platform')),
    vs = params.has('vs') ? linkSite(params.get('vs')) : platform;
  if (params.has('scout')) {
    const b = params.get('scout').trim();
    return LINK_USER.test(b) ? { type: 'scout', b, speed, platform } : { type: 'invalid' };
  }
  if (params.has('compare')) {
    const names = params.get('compare').split(',').map((n) => n.trim());
    // The same name on two sites is two players.
    const ok = names.length <= 2 && names.every((n) => LINK_USER.test(n)) && (names[0].toLowerCase() !== names[1]?.toLowerCase() || platform !== vs);
    if (!ok) return { type: 'invalid' };
    // One name is a challenge: the visitor adds their own.
    const games = [100, 300, 500].includes(Number(params.get('games'))) ? Number(params.get('games')) : 500;
    return names.length === 2
      ? { type: 'compare', a: names[0], b: names[1], speed, games, platform, vs }
      : { type: 'challenge', b: names[0], speed, platform, vs: platform };
  }
  if (params.has('user')) {
    const user = params.get('user').trim();
    if (!LINK_USER.test(user)) return { type: 'invalid' };
    const games = LINK_GAMES.includes(Number(params.get('games'))) ? Number(params.get('games')) : 300;
    const view = [...LINK_SPEEDS, 'all'].includes(params.get('view')) ? params.get('view') : '';
    return { type: 'player', user, speed, games, platform, view, tab: tabs.includes(params.get('tab')) ? params.get('tab') : '' };
  }
  if (ownTools.includes(params.get('tab'))) return { type: 'tool', tab: params.get('tab') };
  return null;
}

// A local file or a server on this computer cannot be opened by a friend, so links
// made there lead to the published site, whose version may differ (see linkBox).
const isLocal = () => !/^https?:$/.test(location.protocol) || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);

function linkQuery({ user, compare, scout, speed, tab, games, platform, vs, view }) {
  const params = [];
  if (scout) params.push(`scout=${encodeURIComponent(scout)}`);
  else if (compare) params.push(`compare=${compare.map(encodeURIComponent).join(',')}`);
  else params.push(`user=${encodeURIComponent(user)}`);
  const first = platform || 'lichess';
  if (first !== 'lichess') params.push(`platform=${first}`);
  if (compare && vs && vs !== first) params.push(`vs=${vs}`);
  if (speed && speed !== 'all') params.push(`speed=${encodeURIComponent(speed)}`);
  if (games && games !== (compare ? 500 : 300)) params.push(`games=${games}`);
  if (tab && user) params.push(`tab=${encodeURIComponent(tab)}`);
  if (view && user) params.push(`view=${encodeURIComponent(view)}`);
  return `?${params.join('&')}`;
}
const buildLink = (what) => (isLocal() ? PUBLIC_URL : location.origin + location.pathname) + linkQuery(what);

// ---- The address of what is on screen
function currentQuery() {
  if (labIsOpen()) return labQuery();
  const d = state.dataset,
    job = viewState.comparison,
    scouted = scoutState.job?.result;
  if (isLive(d)) {
    if (state.tab === 'compare' && job && job.error !== 'same' && job.owner?.username === d.username)
      return linkQuery({ compare: [d.username, job.result?.datasets[1].username || job.rival], speed: job.speed, games: job.games, platform: d.platform, vs: job.vs });
    return linkQuery({ user: d.username, speed: d.sourceSpeed, games: d.requested, tab: state.tab === 'overview' ? '' : state.tab, platform: d.platform, view: linkView(state.tab) });
  }
  if (d || !ownTools.includes(state.tab)) return '';
  return state.tab === 'scout' && scouted ? linkQuery({ scout: scouted.dataset.username, speed: scoutState.job.speed, platform: scoutState.job.platform }) : `?tab=${state.tab}`;
}
let arriving = true, // the first address only tidies up the one the visitor came with
  restoring = false; // Back and Forward must not add new entries
function syncAddress(replace = false) {
  if (pendingLink || viewState.linkPending) return;
  let query = currentQuery();
  // lab.chesspixels.com is the lobby itself and needs no parameters.
  if (location.hostname.startsWith('lab.') && /[?&]lab=hub/.test(query)) query = '';
  let path = location.pathname;
  if (location.hostname.startsWith('lab.') && query === '?lab=survival') {
    path = '/survival';
    query = '';
  } else if (isSurvivalPath()) path = path.replace(/survival(\.html)?$/, '');
  if ((query.toLowerCase() !== decodeURIComponent(location.search).toLowerCase() || path !== location.pathname) && !restoring)
    try {
      history[replace || arriving ? 'replaceState' : 'pushState'](null, '', path + query);
    } catch {
      // Some browsers do not let a page opened from a file change its address.
    }
  arriving = false;
}
window.addEventListener('popstate', () => {
  const link = parseLink(location.search),
    d = state.dataset,
    same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
  const show = (tab) => {
    state.tab = tab;
    restoring = true;
    render();
    restoring = false;
  };
  if (link?.type === 'lab') {
    restoring = true;
    showLab(link.params).finally(() => (restoring = false));
    return;
  }
  if (labIsOpen()) {
    restoring = true;
    leaveLab();
    restoring = false;
    return;
  }
  if (!link || link.type === 'invalid') goHome();
  else if (link.type === 'tool' && !d) show(link.tab);
  else if (link.type === 'player' && d?.origin === link.platform && same(link.user, d.username) && (link.speed || 'all') === d.sourceSpeed && link.games === d.requested) {
    show(link.tab || 'overview');
    restoreView(link);
  }
  else if (
    link.type === 'compare' && same(link.a, d?.username) && d.platform === link.platform &&
    same(link.b, viewState.comparison?.result?.datasets[1].username) && viewState.comparison.vs === link.vs
  ) show('compare');
  else location.reload();
});

let pendingLink = null;

// Picks the time control a link was made with, if these games have it.
async function restoreView(link) {
  const tab = link.tab || 'overview';
  if (tab === 'dna') {
    const wanted = link.view || null;
    if (viewState.dnaSpeed === wanted || (wanted && wanted !== 'all' && !datasetSpeeds().includes(wanted))) return;
    viewState.dnaSpeed = wanted;
    return render();
  }
  const speeds = datasetSpeeds(),
    view = link.view || speeds[0];
  if (!MODE_TABS.includes(tab) || !speeds.includes(view) || view === state.speed) return;
  switchMode(view);
  await modeTask;
}

function paintInvite() {
  if (!pendingLink || state.profile) return;
  $('#mode-box').hidden = true; // nothing to show in more or less detail yet
  const link = pendingLink;
  paintNav(true);
  $('.welcome').hidden = $('.goals').hidden = $('.hero-board').hidden = true;
  document.body.classList.remove('has-results', 'at-home');
  $('#stage').hidden = true;
  $('.search-panel').classList.remove('is-home');
  // One question at a time: the invitation has its own field.
  $('.search-panel').hidden = !link.auto && !state.message;
  if (link.auto) {
    $('#content').innerHTML = `<div class="loading-card" role="status"><span class="spinner"></span> ${esc(link.b ? t('report.opening', { a: link.a, b: link.b }) : t('compare.loadingName', { name: link.user }))}</div>`;
    return;
  }
  const challenge = link.type === 'challenge';
  const site = siteName(link.platform);
  const title = challenge ? t('link.challenge', { name: link.b }) : t('link.compare', { a: link.a, b: link.b });
  const typed = $('#invite-name')?.value || '';
  $('#content').innerHTML = `<form id="invite" class="card invite"><h2>${esc(title)}</h2><p class="muted">${esc(t('link.compareNote'))}</p>${
    challenge ? `<input id="invite-name" type="text" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="${esc(t('search.placeholder', { site }))}" aria-label="${esc(t('search.username', { site }))}" value="${esc(typed)}">` : ''
  }<button type="submit" class="primary">${esc(t('link.runCompare'))}</button><p class="invite-error" role="alert"></p><button type="button" class="text-button" id="go-home">${esc(t('home.back'))}</button></form>`;
  $('#go-home').onclick = () => goHome();
  $('#invite').onsubmit = (e) => {
    e.preventDefault();
    openLink(link);
  };
}

async function openLink(link) {
  if (link.type === 'scout') {
    pendingLink = null;
    $('#username').value = '';
    Object.assign(scoutState, { name: link.b, speed: link.speed, platform: link.platform });
    showScout(false);
    return runScout();
  }
  const labReturn = document.referrer.startsWith('https://lab.chesspixels.com/') ? location.search : '';
  const me = link.type === 'challenge' ? $('#invite-name').value.trim() : link.a || link.user;
  const sameSite = (link.platform || 'lichess') === (link.vs || link.platform || 'lichess');
  if (link.type !== 'player' && (!LINK_USER.test(me) || (me.toLowerCase() === link.b.toLowerCase() && sameSite))) {
    $('.invite-error').textContent = t(LINK_USER.test(me) ? 'compare.same' : 'link.badName');
    return;
  }
  const speed = link.speed || 'all',
    player = link.type === 'player',
    max = link.games || (player ? 300 : viewState.compareWindow);
  // Whatever was on screen before belongs to another request.
  Object.assign(state, { profile: null, dataset: null, report: null, source: '', message: null });
  if (player) {
    state.tab = link.tab || 'overview';
    pendingLink = { ...link, auto: true };
  } else {
    state.tab = 'compare';
    viewState.compareWindow = max;
    viewState.rival = link.b;
    viewState.rivalPlatform = link.vs || '';
    viewState.compareSpeed = link.speed;
    viewState.linkPending = { a: me, b: link.b };
    pendingLink = { ...link, a: me, type: 'compare', auto: true };
  }
  $('.search-panel').hidden = false;
  paintInvite();
  const loading = runSearch(me, speed, max, false, link.platform || 'lichess'),
    request = state.request;
  await loading;
  if (request !== state.request) return; // the visitor started something else
  viewState.linkPending = null;
  const loaded = state.dataset?.username.toLowerCase() === me.toLowerCase() && state.dataset.platform === (link.platform || 'lichess');
  if (player) {
    pendingLink = null;
    if (loaded) {
      await restoreView(link);
      if (labReturn && request === state.request) restoreLabView(labReturn);
      return syncAddress(true);
    }
    if (state.profile || state.job) return; // no games, or a paused download with its own button
    // Nothing was found: the first screen, with the reason under the search field.
    const { message } = state;
    state.tab = 'overview';
    await setData(SAMPLE_DATA, state.request);
    state.message = message;
    paintFeedback();
    return;
  }
  if (!loaded) {
    // The first player could not be loaded: offer the button to try again.
    pendingLink = { ...link, a: me, type: 'compare', auto: false };
    paintInvite();
    return;
  }
  pendingLink = null;
  render();
  if (state.tab === 'compare') runComparison();
}

async function copyLink(url, box) {
  const status = box.querySelector('.link-status');
  try {
    await navigator.clipboard.writeText(url);
    // On this computer the link leads to the published site: say so when it matters.
    status.textContent = t('link.copied') + (isLocal() ? ' ' + t('link.localNote') : '');
  } catch {
    // No clipboard access (some file:// pages): show the address to copy by hand.
    status.innerHTML = `${esc(t('link.manual'))} <input class="link-field" readonly aria-label="${esc(t('link.copy'))}" value="${esc(url)}">`;
    status.querySelector('input').select();
  }
}

// The share sheet repeats "Copy link" on a computer, so it is offered on touch devices only.
const touchShare = () => Boolean(navigator.share) && matchMedia('(pointer: coarse)').matches;
// One row in the simple view; a card with an explanation in the detailed one.
const linkBox = (title, note, extra = '', shortLabel = t('link.shareAnalysis')) => {
  const share = touchShare() ? `<button type="button" class="secondary" data-link="share">${t('link.share')}</button>` : '';
  const copy = (label) => `<button type="button" class="secondary" data-link="copy">${esc(label)}</button>`;
  const status = '<div class="link-status" role="status"></div>';
  return isSimple()
    ? `<div class="link-box more-row">${extra}${copy(shortLabel)}${share}${status}</div>`
    : `<article class="card gap link-box"><h3>${esc(title)}</h3><p class="card-sub">${esc(note)}</p><div class="share-actions">${copy(t('link.copy'))}${share}${extra}</div>${status}</article>`;
};

function bindLinkBox(container, url, title) {
  const box = container.querySelector('.link-box');
  if (!box) return;
  box.querySelector('[data-link="copy"]').onclick = () => copyLink(url, box);
  const share = box.querySelector('[data-link="share"]');
  if (share)
    share.onclick = () =>
      navigator.share({ title, url }).catch((error) => {
        if (error.name !== 'AbortError') copyLink(url, box);
      });
}

// "Share this analysis" under the overview. Imported files and the example get no link.
function addPlayerLink(tab) {
  if (!state.dataset || state.dataset.origin === 'file') return;
  const { username, sourceSpeed, requested, platform } = state.dataset;
  const target = $('#tab-content');
  target.insertAdjacentHTML('beforeend', linkBox(t('link.shareAnalysis'), t('link.playerShareNote')));
  bindLinkBox(target, buildLink({ user: username, speed: sourceSpeed, games: requested, tab, platform, view: linkView(tab) }), username);
}
