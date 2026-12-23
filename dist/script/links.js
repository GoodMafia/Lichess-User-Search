// Shareable links. A link carries only public usernames, a time control and a tab.
// It opens a fresh analysis: nothing is requested from Lichess until a button is pressed.
const PUBLIC_URL = 'https://goodmafia.github.io/Lichess-User-Search/dist/index.html';
const LINK_USER = /^[a-z0-9_-]{2,30}$/i;
const LINK_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

function parseLink(search) {
  const params = new URLSearchParams(search);
  const speed = LINK_SPEEDS.includes(params.get('speed')) ? params.get('speed') : '';
  if (params.has('scout')) {
    const b = params.get('scout').trim();
    return LINK_USER.test(b) ? { type: 'scout', b, speed } : { type: 'invalid' };
  }
  if (params.has('compare')) {
    const names = params.get('compare').split(',').map((n) => n.trim());
    const ok = names.length <= 2 && names.every((n) => LINK_USER.test(n)) && names[0].toLowerCase() !== names[1]?.toLowerCase();
    if (!ok) return { type: 'invalid' };
    // One name is a challenge: the visitor adds their own.
    return names.length === 2 ? { type: 'compare', a: names[0], b: names[1], speed } : { type: 'challenge', b: names[0], speed };
  }
  if (params.has('user')) {
    const user = params.get('user').trim();
    if (!LINK_USER.test(user)) return { type: 'invalid' };
    return { type: 'player', user, speed, tab: tabs.includes(params.get('tab')) ? params.get('tab') : '' };
  }
  return null;
}

function buildLink({ user, compare, scout, speed, tab }) {
  // A local file or a server on this computer cannot be opened by a friend.
  const local = !/^https?:$/.test(location.protocol) || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
  const params = [];
  if (scout) params.push(`scout=${encodeURIComponent(scout)}`);
  else if (compare) params.push(`compare=${compare.map(encodeURIComponent).join(',')}`);
  else params.push(`user=${encodeURIComponent(user)}`);
  if (speed && speed !== 'all') params.push(`speed=${encodeURIComponent(speed)}`);
  if (tab && user) params.push(`tab=${encodeURIComponent(tab)}`);
  return `${local ? PUBLIC_URL : location.origin + location.pathname}?${params.join('&')}`;
}

let pendingLink = null;

function paintInvite() {
  if (!pendingLink || state.profile) return;
  const link = pendingLink;
  const challenge = link.type === 'challenge';
  const title = link.type === 'scout' ? t('link.scout', { name: link.b }) : link.type === 'player' ? t('link.player', { name: link.user }) : challenge ? t('link.challenge', { name: link.b }) : t('link.compare', { a: link.a, b: link.b });
  const typed = $('#invite-name')?.value || '';
  $('#content').innerHTML = `<form id="invite" class="card invite"><h2>${esc(title)}</h2><p class="muted">${esc(t(link.type === 'player' ? 'link.playerNote' : link.type === 'scout' ? 'link.scoutNote' : 'link.compareNote'))}</p>${
    challenge ? `<input id="invite-name" type="text" maxlength="30" autocomplete="off" required placeholder="${esc(t('search.placeholder'))}" aria-label="${esc(t('search.username'))}" value="${esc(typed)}">` : ''
  }<button type="submit" class="primary">${esc(t(link.type === 'player' ? 'link.analyze' : link.type === 'scout' ? 'scout.submit' : 'link.runCompare'))}</button><p class="invite-error" role="alert"></p></form>`;
  $('#invite').onsubmit = (e) => {
    e.preventDefault();
    openLink(link);
  };
}

async function openLink(link) {
  if (link.type === 'scout') {
    pendingLink = null;
    Object.assign(scoutState, { name: link.b, speed: link.speed });
    showScout(false);
    return runScout();
  }
  const me = link.type === 'challenge' ? $('#invite-name').value.trim() : link.a || link.user;
  if (link.type !== 'player' && (!LINK_USER.test(me) || me.toLowerCase() === link.b.toLowerCase())) {
    $('.invite-error').textContent = t(LINK_USER.test(me) ? 'compare.same' : 'link.badName');
    return;
  }
  const speed = link.speed || 'all';
  const max = link.type === 'player' ? Number($('#max').value) : viewState.compareWindow;
  $('#username').value = me;
  $('#speed').value = [...$('#speed').options].some((o) => o.value === speed) ? speed : 'all';
  if (link.type === 'player') state.tab = link.tab || 'overview';
  else {
    // The Simple view shows both Chess DNA profiles side by side. Not saved as a preference.
    uiMode = 'simple';
    state.tab = 'compare';
  }
  await runSearch(me, speed, max);
  if (link.type === 'player' || state.dataset?.username.toLowerCase() !== me.toLowerCase()) return;
  viewState.rival = link.b;
  viewState.compareSpeed = link.speed;
  state.tab = 'compare';
  render();
  if (state.job?.stage === 'complete') runComparison();
}

async function copyLink(url, box) {
  const status = box.querySelector('.link-status');
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = t('link.copied');
  } catch {
    // No clipboard access (some file:// pages): show the address to copy by hand.
    status.innerHTML = `${esc(t('link.manual'))} <input class="link-field" readonly aria-label="${esc(t('link.copy'))}" value="${esc(url)}">`;
    status.querySelector('input').select();
  }
}

const linkBox = (title, note, extra = '') =>
  `<div class="link-box"><h3>${esc(title)}</h3><p class="card-sub">${esc(note)}</p><div class="share-actions"><button type="button" class="primary" data-link="copy">${t('link.copy')}</button>${navigator.share ? `<button type="button" class="secondary" data-link="share">${t('link.share')}</button>` : ''}${extra}</div><div class="link-status" role="status"></div></div>`;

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
function addPlayerLink() {
  if (!state.dataset || state.dataset.origin === 'file') return;
  const { username, sourceSpeed } = state.dataset;
  const target = $('#tab-content');
  target.insertAdjacentHTML('beforeend', `<article class="card gap">${linkBox(t('link.shareAnalysis'), t('link.playerShareNote'))}</article>`);
  bindLinkBox(target, buildLink({ user: username, speed: sourceSpeed }), username);
}
