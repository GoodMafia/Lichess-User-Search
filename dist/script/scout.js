// Opponent Scout: preparation against one player. It loads through the same
// loader and caches as every other view and only counts what was played.
const scoutState = { name: '', speed: '', window: 300, job: null };
const SCOUT_MIN = 10; // fewer games than this make no observation

const gameUrl = (id, color) => `https://lichess.org/${encodeURIComponent(id)}${color === 'black' ? '/black' : ''}`;
const exampleLinks = (ids, color) =>
  (ids || []).length
    ? `<span class="scout-links">${ids.map((id, i) => `<a href="${gameUrl(id, color)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('scout.example', { n: i + 1 }))}">${i + 1}↗</a>`).join('')}</span>`
    : '';

// Puts Opponent Scout on screen, with or without an analysis of your own.
function showScout(focus = true) {
  openTab('scout');
  if (focus) $('#scout-name')?.focus();
}

function scoutView() {
  state.view++;
  const speeds = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
  $('#tab-content').innerHTML = `<div class="section-title"><h2>${t('scout.title')}</h2>${isSimple() ? '' : `<p>${t('scout.subtitle')}</p>`}</div>
    <form id="scout-form" class="controls"><input id="scout-name" type="text" maxlength="30" required autocomplete="off" placeholder="${esc(t('scout.name'))}" aria-label="${esc(t('scout.name'))}" value="${esc(scoutState.name)}"><select id="scout-speed" aria-label="${esc(t('search.speed'))}">${options([['', t('speed.all')], ...speeds.map((s) => [s, speedName(s)])], scoutState.speed)}</select><select id="scout-window" aria-label="${esc(t('search.count'))}">${options([100, 300, 500, 1000].map((n) => [n, t('compare.upTo', { n })]), scoutState.window)}</select><button class="primary" type="submit">${t('scout.submit')}</button></form><div id="scout-result"></div>`;
  $('#scout-name').oninput = (e) => (scoutState.name = e.target.value.trim());
  $('#scout-speed').onchange = (e) => (scoutState.speed = e.target.value);
  $('#scout-window').onchange = (e) => (scoutState.window = Number(e.target.value));
  $('#scout-form').onsubmit = (e) => {
    e.preventDefault();
    scoutState.name = $('#scout-name').value.trim();
    runScout();
  };
  paintScout();
}

async function runScout() {
  scoutState.job?.controller.abort();
  const { name, speed, window: size } = scoutState;
  const job = (scoutState.job = { controller: new AbortController(), pending: true, name, speed });
  paintScout();
  track('analysis_started', { type: 'scout' });
  try {
    const data = await loadPlayer(name, {
      speed: speed || 'all',
      max: size,
      signal: job.controller.signal,
      onProgress: (progress) => {
        job.progress = progress;
        if (scoutState.job === job && job.pending) paintScout();
      },
    });
    const result = await report('scout', data.dataset, { speed: speed || null, window: size });
    job.result = { data: result, dataset: data.dataset, profile: data.profile };
  } catch (error) {
    if (!job.controller.signal.aborted) job.error = error;
  }
  job.pending = false;
  if (scoutState.job !== job) return;
  if (job.result) track('analysis_completed', { type: 'scout' });
  else if (job.error) track('analysis_failed', { type: 'scout', reason: statsReason(job.error) });
  paintScout();
  syncAddress(true);
}

function paintScout() {
  const slot = $('#scout-result'),
    job = scoutState.job;
  if (!slot || state.tab !== 'scout') return;
  if (!job) {
    slot.innerHTML = `<div class="card empty"><strong>${t('scout.empty.title')}</strong>${t('scout.empty.text')}</div>`;
  } else if (job.pending) {
    const p = job.progress;
    const step = !p ? '' : p.stage === 'games' ? t('status.games', { n: p.count || 0, max: p.max }) : p.stage === 'retrying' ? t('load.retrying', { seconds: p.seconds }) : t('status.' + p.stage);
    slot.innerHTML = `<div class="card empty" role="status"><span class="spinner"></span> ${esc(t('compare.loadingName', { name: job.name }))}<p class="muted">${esc(step)}</p><button type="button" class="secondary" id="scout-cancel">${t('common.cancel')}</button></div>`;
    $('#scout-cancel').onclick = () => {
      job.controller.abort();
      scoutState.job = null;
      paintScout();
    };
  } else if (job.error) {
    slot.innerHTML = `<div class="card empty" role="alert"><strong>${t('scout.failed')}</strong>${esc(errorText(job.error))}</div>`;
  } else if (job.result) drawScout(slot, job);
}

// Short statements of fact, each only with enough games behind it.
function scoutNotes(d, short) {
  const notes = [];
  const add = (text, ids, color) => notes.push({ text, ids, color });
  const share = (x) => pct(x.share);
  const white = d.firstMoves.white;
  if (white.n >= SCOUT_MIN) {
    const top = white.rows[0];
    add(t('scout.note.white', { move: '1.' + top.name, share: share(top), n: num(white.n) }), top.ids, 'white');
  }
  for (const [key, first] of [['vsE4', '1.e4'], ['vsD4', '1.d4']]) {
    const replies = d.firstMoves[key];
    if (replies.n < SCOUT_MIN) continue;
    const top = replies.rows[0];
    add(t('scout.note.reply', { first, move: top.name, share: share(top), n: num(replies.n) }), top.ids, 'black');
  }
  for (const color of ['black', 'white']) {
    const side = d.openings[color];
    if (short || side.n < SCOUT_MIN) continue;
    const top = side.rows[0];
    add(t(`scout.note.opening.${color}`, { name: openingName(top.name), share: share(top), n: num(side.n) }), top.ids, color);
  }
  if (d.n >= SCOUT_MIN && d.speeds.length > 1)
    add(t('scout.note.speed', { speed: speedName(d.speeds[0].speed), count: num(d.speeds[0].n), n: num(d.n) }));
  return notes.slice(0, 5);
}

function drawScout(slot, job) {
  const { data: d, dataset, profile } = job.result;
  if (!d.n) {
    slot.innerHTML = `<div class="card empty">${t('scout.none')}</div>`;
    return;
  }
  const main = job.speed || d.speeds[0]?.speed;
  const rating = profile?.perfs?.[main]?.rating ?? d.ratings.find((r) => r.speed === main)?.rating;
  // The opening lists below already name the favourite openings.
  const notes = scoutNotes(d, isSimple());
  const stat = (label, value, sub) => bigStat(label, value, sub);
  const colorStat = (color) => stat(t('color.' + color), pct(d.colors[color].score), `${t('scout.points')} · ${gameCount(d.colors[color].n)}`);
  const moveRows = (block, color, prefix) =>
    block.rows.map((x) => `<div class="mini-row"><span class="label">${prefix}${esc(x.name)}</span><span class="bar"><i style="width:${x.share * 100}%"></i></span><strong>${pct(x.share)}</strong>${exampleLinks(x.ids, color)}</div>`).join('');
  const moves = [['white', 'white', 'scout.asWhite', '1.'], ['vsE4', 'black', 'scout.vsE4', '1…'], ['vsD4', 'black', 'scout.vsD4', '1…']]
    .filter(([key]) => d.firstMoves[key].n)
    .map(([key, color, label, prefix]) => `<h4>${t(label, { move: key === 'vsD4' ? '1.d4' : '1.e4' })} <span class="muted">${gameCount(d.firstMoves[key].n)}</span></h4><div class="mini-list">${moveRows(d.firstMoves[key], color, prefix)}</div>`)
    .join('');
  const openings = (color) =>
    `<article class="card"><h3>${t('scout.openings.' + color)}</h3><p class="card-sub">${gameCount(d.openings[color].n)}</p>${
      d.openings[color].rows
        .map((o) => `<details class="scout-opening"><summary><span>${esc(openingName(o.name))}</span><strong>${pct(o.share)}</strong></summary><p class="muted">${esc(t('scout.openingFacts', { n: num(o.n), score: pct(o.score) }))} ${exampleLinks(o.ids, color)}</p>${o.variations.map((v) => `<div class="mini-row"><span class="label">${esc(v.name)}</span><strong>${gameCount(v.n)}</strong>${exampleLinks(v.ids, color)}</div>`).join('')}</details>`)
        .join('') || `<p class="muted">${t('common.noData')}</p>`
    }</article>`;
  const recent = d.recent
    .map((g) => `<div class="mini-row"><span class="label">${esc(g.opponent || '—')} <span class="muted">${num(g.opponentRating)} · ${t('color.' + g.color)}</span></span><span class="result-${g.result}">${t('result.' + g.result)}</span>${g.id ? `<a href="${gameUrl(g.id, g.color)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('common.openGame'))}">↗</a>` : ''}</div>`)
    .join('');
  const trend =
    d.trend.earlier.n >= SCOUT_MIN
      ? `<p>${esc(t('scout.trend', { later: pct(d.trend.later.score), earlier: pct(d.trend.earlier.score), n: num(d.trend.later.n) }))}</p>`
      : '';
  const changes = d.ratings.map((r) => `${speedName(r.speed)} ${signed(r.change)}`).join(' · ');
  slot.innerHTML = `<article class="card hero"><h2>${esc(dataset.username)}</h2>
      <p>${main ? esc(t('profile.rating', { speed: speedName(main) })) + ': <strong>' + num(rating) + '</strong> · ' : ''}${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}</p></article>
    ${d.n < SCOUT_MIN ? `<p class="notice warn">${t('scout.small', { n: d.n })}</p>` : ''}
    <h2 class="block-title">${t('scout.before')}</h2><article class="card">${notes.length ? `<ul class="scout-notes">${notes.map((x) => `<li>${esc(x.text)} ${exampleLinks(x.ids, x.color)}</li>`).join('')}</ul>` : `<p class="muted">${t('simple.fewGames')}</p>`}<p class="table-note">${t('scout.caution')}</p></article>
    <div class="stat-row gap">${colorStat('white')}${colorStat('black')}${stat(t('scout.last', { n: d.last.n }), pct(d.last.score), `${d.last.wins} / ${d.last.draws} / ${d.last.losses}`)}</div>
    <div class="below-grid">${openings('white')}${openings('black')}</div>
    ${isSimple() ? `${linkBox('', '', goButton('scout:advanced', 'simple.allNumbers'), t('scout.share'))}` : `<div class="below-grid"><article class="card"><h3>${t('scout.moves')}</h3>${moves || `<p class="muted">${t('scout.noMoves')}</p>`}</article>
    <article class="card"><h3>${t('scout.recent')}</h3>${trend}${changes ? `<p class="muted">${esc(t('scout.ratingChange'))}: ${esc(changes)}</p>` : ''}<div class="mini-list">${recent}</div></article></div>
    <article class="card gap"><h3>${t('scout.style')}</h3><div id="scout-style"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></div></article>
    <p class="table-note">${t('simple.scoring')}</p>
    ${linkBox(t('scout.share'), t('scout.shareNote'))}`}`;
  bindLinkBox(slot, buildLink({ scout: dataset.username, speed: job.speed }), `${t('scout.title')}: ${dataset.username}`);
  bindSimple(slot);
  const style = $('#scout-style');
  if (!style) return;
  // The existing Chess DNA report, not a second implementation of style.
  report('dna', dataset, { window: scoutState.window > 500 ? 500 : scoutState.window, speed: job.speed || null })
    .then((dna) => {
      if (!style.isConnected) return;
      const archetype = dna.enough && dna.archetype;
      style.innerHTML = dna.enough
        ? `${archetype ? `<p class="answer-head">${esc(t('archetype.' + archetype.key))}</p>` : ''}${strandList(dna.metrics.filter((m) => m.group === 'style'))}<p class="table-note">${t('simple.styleNotStrength')}</p>`
        : `<p class="muted">${esc(t('dna.tooFew', { min: dna.minGames, n: dna.n }))}</p>`;
    })
    .catch((error) => (style.textContent = errorText(error)));
}
