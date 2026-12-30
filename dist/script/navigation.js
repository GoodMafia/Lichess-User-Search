// Navigation within a report. The page can gain sections after its first draw
// (the opening tree, styles and comparisons are asynchronous).
function updateUpButton() {
  $('#up').hidden = scrollY < innerHeight * .85 || $('#stage').hidden;
}
addEventListener('scroll', updateUpButton, { passive: true });
addEventListener('resize', updateUpButton);
$('#up').onclick = () => {
  scrollTo(0, 0);
  $('#section-head').focus({ preventScroll: true });
};

function focusBlock(el) {
  if (!el) return;
  if (el.tabIndex < 0) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'start' });
}

// Buttons in Simple should land at the promised feature in Detailed.
let detailRequest = null;
function jumpToDetail(tab, selector) {
  const targets = {
    openings: '#opening-filter', performance: '.section-title h2',
    coach: '.coach-plan h3', wrapped: '.below-grid h3',
    compare: '#cmp-h2h-title', dna: '.dna-group h3',
    time: '#tab-content h3', scout: '#scout-result .stat-row',
  };
  if (!targets[tab]) return;
  detailRequest = { tab, selector: selector || targets[tab], panel: $('#tab-content') };
  queueIndex();
}

function updateIndex() {
  const index = $('#report-index');
  const tab = state.tab;
  if (!$('#tab-content') || $('#stage').hidden) return;
  const detail = detailRequest;
  if (detail && (detail.panel !== $('#tab-content') || tab !== detail.tab || isSimple())) detailRequest = null;
  // A short chooser is easier to scan on phones than a second row of tabs.
  const selectors = {
    overview: '.rating-card h3, .below-grid h3, .link-box h3, #where-title',
    coach: '.coach-plan h3, .coach-history h3, .priority h3',
    openings: '#explorer-title, #opening-filter, #tree-slot .gap h3',
    time: '.card h3',
    performance: '.rating-card h3, .section-title h2',
    dna: '.dna-group h3, .identity h3, .insight-card h3, #dna-method h3, .below-grid h3, #evolution-slot h3',
    scout: '.block-title, .below-grid h3, .card.gap h3',
    wrapped: '.gallery-head, .below-grid h3, .card.gap h3',
    compare: '.report-section > h3',
  };
  const links = [];
  if (!isSimple() && selectors[tab]) {
    const candidates = [...$('#tab-content').querySelectorAll(selectors[tab])];
    if (tab === 'performance' && $('#by-speed h3')) candidates.unshift($('#by-speed h3'));
    for (const node of candidates) {
      const label = node.id === 'opening-filter' ? t('ux.openings') :
        node.matches('.gallery-head') ? t('ux.recap') : node.textContent.trim();
      if (!label || links.some((entry) => entry.label === label)) continue;
      links.push({ label, node });
    }
  }
  index.hidden = links.length < 2;
  if (!index.hidden) {
    const key = JSON.stringify(links.map(({ label }) => label));
    let details = index.querySelector('details');
    if (!details || index.dataset.key !== key) {
      index.dataset.key = key;
      index.innerHTML = `<details><summary>${esc(t('ux.jump'))}</summary><div>${links.map(({ label }) => `<button type="button">${esc(label)}</button>`).join('')}</div></details>`;
      details = index.querySelector('details');
    }
    index.querySelectorAll('button').forEach((button, i) => {
      button.onclick = () => {
        details.open = false;
        focusBlock(links[i].node.closest('#opening-filter')?.closest('.card') || links[i].node);
      };
    });
  }
  if (detailRequest) {
    const target = detail.panel.querySelector(detail.selector);
    if (target && !detail.panel.querySelector('#tree-slot .spinner')) {
      detailRequest = null;
      focusBlock(target.closest('#opening-filter')?.closest('.card') || target);
    }
  }
}
let indexFrame;
function queueIndex() {
  if (!indexFrame) indexFrame = requestAnimationFrame(() => {
    indexFrame = null;
    updateIndex();
  });
}
const reportChanges = new MutationObserver(queueIndex);
for (const container of [$('#content'), $('#lead')]) reportChanges.observe(container, { childList: true, subtree: true });
queueIndex();
$('#report-index').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    $('#report-index details').open = false;
    $('#report-index summary').focus();
  }
});

// Accept a pasted profile as well as the username. Only the name and site
// are copied; a link is never fetched or followed.
function profileInput(raw) {
  const text = raw.trim();
  const match = text.match(/^(?:https?:\/\/)?(?:www\.)?(lichess\.org\/@|chess\.com\/member)\/([a-z0-9_-]{2,30})\/?(?:[?#].*)?$/i);
  if (match) return { site: /^lichess/i.test(match[1]) ? 'lichess' : 'chesscom', name: match[2] };
  if (/^@[a-z0-9_-]{2,30}$/i.test(text)) return { name: text.slice(1) };
}
document.addEventListener('paste', (event) => {
  const field = event.target;
  const sites = { username: null, 'lab-add-name': '#lab-add-site', rival: '#compare-rival-platform', 'compare-me': '#compare-me-platform', 'scout-name': '#scout-platform' };
  if (!Object.hasOwn(sites, field.id)) return;
  const profile = profileInput(event.clipboardData?.getData('text') || '');
  if (!profile) return;
  event.preventDefault();
  field.value = profile.name;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  if (profile.site && field.id === 'username') setPlatform(profile.site);
  else if (profile.site) {
    const select = $(sites[field.id]);
    select.value = profile.site;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    $('#' + field.id)?.focus();
  }
});
function validPlayer(input) {
  if (LINK_USER.test(input.value.trim())) return true;
  input.setCustomValidity(t('ux.invalid'));
  input.reportValidity();
  input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
  return false;
}
function labelPlayers(tool) {
  const form = $('#' + tool + '-form');
  const labels = {
    'compare-me': 'ux.first', 'compare-me-platform': 'ux.site',
    rival: 'ux.other', 'scout-name': 'ux.other',
    'compare-rival-platform': 'ux.site', 'scout-platform': 'ux.site',
    'compare-speed': 'search.speed', 'scout-speed': 'search.speed',
    'compare-window': 'ux.games', 'scout-window': 'ux.games',
  };
  for (const field of form.querySelectorAll('input,select')) {
    const wrap = document.createElement('div');
    wrap.className = 'tool-control';
    const label = document.createElement('label');
    label.textContent = t(labels[field.id]);
    label.htmlFor = field.id;
    field.before(wrap);
    wrap.append(label, field);
    if (field.matches('input')) {
      field.autocapitalize = 'none';
      field.spellcheck = false;
      field.enterKeyHint = 'search';
      wrap.classList.add('player-input');
    }
  }
  form.classList.add('player-tools');
}

// Keep just the latest player's public report in this tab. Never persist file
// imports, challenges or other players from the scout and comparison forms.

function forgetReport() {
  try { sessionStorage.removeItem('cp-recent-report'); sessionStorage.removeItem('cp-lab-view'); } catch {}
  $('#recent-report').hidden = true;
}
function recentReport(home) {
  const box = $('#recent-report');
  box.hidden = true;
  try {
    if (!home) {
      if (isLive(state.dataset) && state.games.length && !ownTools.includes(state.tab) &&
          (!loadingNow() || state.job?.final)) sessionStorage.setItem('cp-recent-report', currentQuery());
      return;
    }
    const target = parseLink(sessionStorage.getItem('cp-recent-report') || '');
    if (target?.type !== 'player') return;
    $('#resume-report').textContent = t('ux.resume', { player: target.user, tab: t('tab.' + (target.tab || 'overview')) });
    $('#resume-report').onclick = () => {
      state.nextTab = null;
      paintGoal();
      box.hidden = true;
      openLink(target);
    };
    $('#forget-report').onclick = () => { forgetReport(); $('#username').focus(); };
    box.hidden = false;
  } catch { /* browsing without storage still works */ }
}

// The public Lab has a separate origin. Preserve only local controls here,
// keyed to the exact report URL. The public link itself stays unchanged.
function rememberLabView(back) {
  if (!back || !isLive(state.dataset) || ownTools.includes(state.tab)) return;
  const { openingFilter, openingSort, openingColor, openingMin, chartRange } = state;
  const { dnaWindow, period } = viewState;
  try {
    sessionStorage.setItem('cp-lab-view', JSON.stringify({
      back, openingFilter: openingFilter.slice(0, 256), openingSort, openingColor,
      openingMin, chartRange, dnaWindow, period,
    }));
  } catch {}
}
function restoreLabView(back) {
  try {
    const v = JSON.parse(sessionStorage.getItem('cp-lab-view'));
    if (!v || v.back !== back || !isLive(state.dataset)) return;
    sessionStorage.removeItem('cp-lab-view');
    if (typeof v.openingFilter === 'string') state.openingFilter = v.openingFilter.slice(0, 256);
    if (['all', 'white', 'black'].includes(v.openingColor)) state.openingColor = v.openingColor;
    if (['n', 'score', 'low', 'name', 'gap'].includes(v.openingSort)) state.openingSort = v.openingSort;
    if ([0, 5, 10, 20].includes(v.openingMin)) state.openingMin = v.openingMin;
    if ([0, ...CHART_RANGES].includes(v.chartRange)) state.chartRange = v.chartRange;
    if ([100, 200, 300, 500, 5000].includes(v.dnaWindow)) viewState.dnaWindow = v.dnaWindow;
    if (typeof v.period === 'string' && /^(all|last100|last500|[0-9]{4}(-[0-9]{2})?)$/.test(v.period)) viewState.period = v.period;
    render();
  } catch {}
}
