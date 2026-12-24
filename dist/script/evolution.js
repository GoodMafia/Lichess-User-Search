// How the Chess DNA values differ between two periods of the same player.
// The engine (dna.py) measures both; nothing here says that a change is good.
let evolutionMode = 'recent';

const speedMix = (speeds) =>
  Object.entries(speeds)
    .sort((a, b) => b[1] - a[1])
    .map(([speed, n]) => `${speedName(speed)} — ${num(n)}`)
    .join(', ');

function evolutionPeriod(side, label) {
  return `<div class="period ${label}"><span class="key" aria-hidden="true"></span><div><strong>${t('evolution.' + label)}</strong><p>${esc(t('evolution.sample', { games: gameCount(side.n), from: date(side.from), to: date(side.to) }))}</p></div></div>`;
}

function evolutionBody(part) {
  if (part.need) return `<p class="muted">${esc(t('evolution.need', { n: part.need }))}</p>`;
  const { older, newer } = part;
  const value = (v) => (v == null ? '—' : num(Math.round(v)));
  const rows = part.traits
    .map((x) => {
      const change = x.delta == null ? t('card.noData') : x.clear ? t(x.delta > 0 ? 'evolution.more' : 'evolution.less', { n: num(Math.round(Math.abs(x.delta))) }) : t('evolution.same');
      return `<li class="evo-trait${x.clear ? ' changed' : ''}"><div class="evo-head"><strong>${t('metric.' + x.key)}</strong><span>${esc(change)}</span></div>
        <div class="evo-bar older"><span>${t('evolution.older')}</span>${meter(x.before)}<b>${value(x.before)}</b></div>
        <div class="evo-bar newer"><span>${t('evolution.newer')}</span>${meter(x.after)}<b>${value(x.after)}</b></div></li>`;
    })
    .join('');
  const type =
    older.archetype && newer.archetype
      ? `<p class="evolution-type">${esc(older.archetype === newer.archetype ? t('evolution.sameType', { type: t('archetype.' + newer.archetype) }) : t('evolution.newType', { before: t('archetype.' + older.archetype), after: t('archetype.' + newer.archetype) }))}</p>`
      : '';
  const mix = (side) => Object.keys(side.speeds).sort().join();
  const mixed = mix(older) !== mix(newer) || Object.keys(newer.speeds).length > 1 ? `<p class="notice">${esc(isSimple() ? t('evolution.mixShort') : t('evolution.mix', { older: speedMix(older.speeds), newer: speedMix(newer.speeds) }))}</p>` : '';
  return `<div class="periods">${evolutionPeriod(older, 'older')}${evolutionPeriod(newer, 'newer')}</div>${type}${mixed}<ul class="evo-list">${rows}</ul>`;
}

function drawEvolution(box, r) {
  const modes = ['recent', 'halves']
    .map((mode) => `<button type="button" data-evolution="${mode}" aria-pressed="${mode === evolutionMode}">${t('evolution.mode.' + mode)}</button>`)
    .join('');
  const capped = evolutionMode === 'halves' && r.loaded > r.n ? `<p class="table-note">${esc(t('evolution.capped', { n: num(r.n), loaded: num(r.loaded) }))}</p>` : '';
  box.innerHTML = `<article class="card gap" id="evolution"><h3>${t('evolution.title')}</h3><p class="card-sub">${t('evolution.sub')}</p><div class="seg" role="group" aria-label="${esc(t('evolution.title'))}">${modes}</div>${capped}${evolutionBody(r[evolutionMode])}${explain('common.how', t('evolution.method'))}</article>`;
  box.querySelectorAll('[data-evolution]').forEach(
    (button) =>
      (button.onclick = () => {
        evolutionMode = button.dataset.evolution;
        drawEvolution(box, r); // both comparisons are in the report already
        box.querySelector(`[data-evolution="${evolutionMode}"]`).focus({ preventScroll: true });
      }),
  );
}

// Loaded after the profile itself, so the section never waits for it.
function mountEvolution() {
  const box = $('#evolution-slot');
  if (!box) return;
  const token = state.view;
  box.innerHTML = `<div class="card empty gap" role="status"><span class="spinner"></span> ${t('common.calculating')}</div>`;
  report('evolution', state.dataset, { speed: viewState.dnaSpeed || null })
    .then((r) => token === state.view && box.isConnected && drawEvolution(box, r))
    .catch((error) => {
      if (box.isConnected) box.innerHTML = `<div class="card empty gap">${esc(errorText(error))}</div>`;
    });
}
