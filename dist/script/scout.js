// Opponent Scout: preparation against one player. It loads through the same
// loader and caches as every other view and only counts what was played.
const scoutState = { name: '', platform: '', speed: '', window: 300, job: null };
const scoutPlatform = () => scoutState.platform || state.platform;
const SCOUT_MIN = 10; // fewer games than this make no observation

// "Examples: 1, 2, 3": each number opens a game. ``ply`` opens it at that move.
const numberedLinks = (urls) =>
  urls.length
    ? `<span class="scout-links"><span>${t('scout.examples')}</span>${urls.map((url, i) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t('scout.example', { n: i + 1 }))}">${i + 1}</a>`).join('')}</span>`
    : '';
const exampleLinks = (ids, color) => numberedLinks((ids || []).map((id) => gameUrl(id, color)));

// Names to start with: the latest opponents of the open report, else two well-known players.
function quickNames() {
  const live = isLive(state.dataset) && !isExample(),
    seen = new Set();
  const rivals = !live ? [] : [...(stageGames() || [])].reverse().map((g) => g.opponent).filter((name) => name && LINK_USER.test(name) && !seen.has(name) && seen.add(name)).slice(0, 4);
  const names = rivals.length ? rivals.map((name) => [state.dataset.platform, name, name]) : [['lichess', 'DrNykterstein', 'DrNykterstein (Lichess)'], ['chesscom', 'Hikaru', 'Hikaru (Chess.com)']];
  return `<p class="quick-names"><span>${t(rivals.length ? 'quick.rivals' : 'quick.examples')}</span>${names.map(([platform, name, label]) => `<button type="button" class="text-button" data-quick="${esc(name)}" data-site="${platform}">${esc(label)}</button>`).join('')}</p>`;
}
function bindQuickNames(field, site, form, choose) {
  document.querySelectorAll('[data-quick]').forEach((button) => {
    button.onclick = () => {
      choose(button.dataset.site); // may draw the form again
      const input = $(field);
      input.value = button.dataset.quick;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      $(form).requestSubmit();
    };
  });
}

// Puts Opponent Scout on screen, with or without an analysis of your own.
function showScout(focus = true) {
  openTab('scout');
  if (focus) $('#scout-name')?.focus();
}

function scoutView() {
  state.view++;
  const speeds = PLATFORM_SPEEDS[scoutPlatform()];
  if (!speeds.includes(scoutState.speed)) scoutState.speed = '';
  $('#tab-content').innerHTML = `<form id="scout-form" class="controls"><input id="scout-name" type="text" maxlength="30" required autocomplete="off" placeholder="${esc(t('scout.name'))}" aria-label="${esc(t('scout.name'))}" value="${esc(scoutState.name)}"><select id="scout-platform" aria-label="${esc(t('platform.rival'))}">${options(Object.entries(PLATFORMS), scoutPlatform())}</select><select id="scout-speed" aria-label="${esc(t('search.speed'))}">${options([['', t('speed.all')], ...speeds.map((s) => [s, speedName(s)])], scoutState.speed)}</select><select id="scout-window" aria-label="${esc(t('search.count'))}">${options([100, 300, 500, 1000].map((n) => [n, t('compare.upTo', { n })]), scoutState.window)}</select><button class="primary" type="submit">${t('scout.submit')}</button></form>${quickNames()}<div id="scout-result"></div>`;
  bindQuickNames('#scout-name', '#scout-platform', '#scout-form', (platform) => {
    if (platform === scoutPlatform()) return;
    scoutState.platform = platform;
    scoutView();
  });
  $('#scout-name').oninput = (e) => (scoutState.name = e.target.value.trim());
  $('#scout-speed').onchange = (e) => (scoutState.speed = e.target.value);
  $('#scout-platform').onchange = (e) => {
    scoutState.platform = e.target.value;
    scoutView(); // the time controls differ
  };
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
  const platform = scoutPlatform();
  const job = (scoutState.job = { controller: new AbortController(), pending: true, name, speed, platform });
  paintScout();
  track('analysis_started', { type: 'scout' });
  try {
    const data = await loadPlayer(name, {
      platform,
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
    const step = !p ? '' : p.stage === 'games' ? t('status.games', { n: p.count || 0, max: p.max }) : p.stage === 'retrying' ? t('load.retrying', { seconds: p.seconds }) : t('status.' + p.stage, { site: siteName(job.platform) });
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

// "1.e4 c5 2.Nf3" from a list of moves.
const lineText = (moves) => moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}.${m}`)).join(' ');

// The three things to know before the game, each only with enough games behind it.
// One description serves the page and the downloaded report.
function scoutBlueprint(d) {
  const top = (color) => {
    const side = d.openings[color];
    if (side.n < SCOUT_MIN || !side.rows.length) return null;
    return { text: t('scout.bp.opening', { name: openingName(side.rows[0].name), share: pct(side.rows[0].share) }), ids: side.rows[0].ids, color };
  };
  const moves = {
    white: [['white', (x, n) => t('scout.bp.first', { move: '1.' + x.name, share: pct(x.share), n: num(n) }), 'white']],
    black: [['vsE4', '1.e4'], ['vsD4', '1.d4']].map(([key, first]) => [
      key, (x, n) => t('scout.bp.reply', { first, move: '1…' + x.name, share: pct(x.share), n: num(n) }), 'black']),
  };
  const cards = ['white', 'black'].map((color) => {
    const rows = moves[color]
      .filter(([key]) => d.firstMoves[key].n >= SCOUT_MIN)
      .map(([key, say, side]) => ({ text: say(d.firstMoves[key].rows[0], d.firstMoves[key].n), ids: d.firstMoves[key].rows[0].ids, color: side }));
    if (top(color)) rows.push(top(color));
    if (!rows.length) rows.push({ text: t('scout.bp.few', { n: d.colors[color].n }), ids: [] });
    return { key: color, title: t('scout.bp.' + color), rows };
  });
  const color = d.prepare,
    line = color && d.lines[color];
  cards.push({
    key: 'prepare',
    title: t('scout.bp.prepare'),
    line: line ? { ...line, color } : null,
    rows: line
      ? [
          { text: t('scout.bp.line.' + color, { n: num(line.n), of: num(line.of), share: pct(line.share), score: pct(line.score) }), ids: line.ids, color },
          { text: t('scout.bp.meet.' + color), ids: [] },
        ]
      : [{ text: t('scout.bp.noLine'), ids: [] }],
  });
  return cards;
}

// The position after the line, seen from the side the reader will sit on.
const lineBoard = (line) =>
  line.fen ? boardHTML(line.fen, line.sq, line.color === 'white', t('tree.position', { line: lineText(line.moves) })) : '';

function blueprintHTML(d) {
  return `<div class="blueprint scout-notes">${scoutBlueprint(d)
    .map(
      (card) => `<article class="card bp-card bp-${card.key}"><h3>${card.title}</h3>${
        card.line
          ? `<p class="bp-line">${esc(lineText(card.line.moves))}</p>${card.line.name ? `<p class="bp-name">${esc(openingName(card.line.name))}</p>` : ''}${lineBoard(card.line)}`
          : ''
      }${card.rows.map((row) => `<p>${esc(row.text)} ${exampleLinks(row.ids, row.color)}</p>`).join('')}</article>`,
    )
    .join('')}</div>`;
}

// A short text report: the same three conclusions and the repertoire, with full links.
function scoutReport(d, dataset, found) {
  const links = (ids, color) => (ids || []).map((id) => `  - ${gameUrl(id, color)}`);
  const out = [`# ${t('scout.reportTitle', { name: dataset.username })}`, '',
    `${siteName(dataset.platform)} · ${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}`, ''];
  for (const card of scoutBlueprint(d)) {
    out.push(`## ${card.title}`);
    if (card.line) out.push(`${lineText(card.line.moves)}${card.line.name ? ` (${openingName(card.line.name)})` : ''}`);
    for (const row of card.rows) out.push(`- ${row.text}`, ...links(row.ids, row.color));
    out.push('');
  }
  for (const color of ['white', 'black']) {
    if (!d.openings[color].rows.length) continue;
    out.push(`## ${t('scout.openings.' + color)}`);
    for (const o of d.openings[color].rows)
      out.push(`- ${openingName(o.name)} — ${pct(o.share)}. ${t('scout.openingFacts', { n: num(o.n), score: pct(o.score) })}`);
    out.push('');
  }
  if (found?.source) {
    const facts = mistakeFacts(found);
    out.push(`## ${t('scout.mistakes.title')}`, facts.head, facts.pieces, ...facts.causes.map((c) => `- ${c.text} ${c.tip}`), '', facts.method, '');
  }
  out.push(t('scout.caution'), '', `ChessPixels — ${CARD_SITE}`, '');
  return out.join('\n');
}

function shiftTable(d) {
  const blocks = ['white', 'black']
    .filter((color) => d.shift[color])
    .map((color) => {
      const side = d.shift[color];
      return `<h4>${t('color.' + color)}</h4>${simpleTable(
        [t('openings.name'), `${t('scout.earlier')} (${num(side.earlier)})`, `${t('scout.later')} (${num(side.later)})`],
        side.rows.map((r) => `<tr><td>${esc(openingName(r.name))}</td><td>${pct(r.earlier)}</td><td>${pct(r.later)}</td></tr>`).join(''),
      )}`;
    })
    .join('');
  return blocks ? `<article class="card gap"><h3>${t('scout.shift')}</h3>${blocks}<p class="table-note">${t('scout.shiftNote')}</p></article>` : '';
}

// Where the opponent goes wrong. Counted by its own report, so the rest of the page does not wait.
const mistakeLinks = (rows) => numberedLinks(rows.map((x) => gameUrl(x.id, x.color) + (x.id.length > 8 ? '' : '#' + x.ply)));

// The sentences behind the card, shared by the page and the downloaded report.
function mistakeFacts(d) {
  const measured = d.phases.filter((p) => p.moves >= 50);
  const worst = measured.reduce((a, b) => (!a || b.rate > a.rate ? b : a), null);
  return {
    head: worst ? t('scout.mistakes.head.' + worst.key, { rate: num(worst.rate) }) : '',
    pieces: d.pieces.length ? t('scout.mistakes.pieces', { list: d.pieces.slice(0, 3).map((p) => `${t('scout.mistakes.piece.' + p.key)} — ${num(p.n)}`).join(', ') }) : '',
    causes: d.causes.slice(0, 2).map((c) => ({
      text: t('scout.mistakes.cause.' + c.key, { in: num(c.in.rate), out: num(c.out.rate), moves: num(c.in.moves) }),
      tip: t('scout.mistakes.tip.' + c.key),
      ids: c.ids,
    })),
    method: t('scout.mistakes.method.' + d.source, { games: num(d.source === 'engine' ? d.analysed : d.games), errors: num(d.errors), moves: num(d.moves) }),
  };
}

function mistakesHTML(d) {
  if (!d.board) return `<p class="muted">${t('common.noData')}</p>`;
  if (!d.source) return `<p class="muted">${esc(t('scout.mistakes.few', { n: num(d.errors), min: d.minErrors, games: num(d.games) }))}</p>`;
  const facts = mistakeFacts(d);
  const top = Math.max(...d.phases.map((p) => p.rate || 0)) || 1;
  const bar = (label, width, value, ids) =>
    `<div class="mini-row"><span class="label">${esc(label)}</span><span class="bar"><i style="width:${width}%"></i></span><strong>${esc(value)}</strong>${mistakeLinks(ids)}</div>`;
  const phases = d.phases.map((p) => bar(t('scout.mistakes.phase.' + p.key), ((p.rate || 0) / top) * 100, p.moves >= 50 ? num(p.rate) : '—', p.ids)).join('');
  const types = d.types.map((x) => bar(t('scout.mistakes.type.' + x.key), x.share * 100, pct(x.share), x.ids)).join('');
  const causes = facts.causes.length
    ? facts.causes.map((c) => `<p>${esc(c.text)} ${mistakeLinks(c.ids)}<br><strong>${esc(c.tip)}</strong></p>`).join('')
    : `<p>${esc(t('scout.mistakes.noCause'))}</p>`;
  return `${facts.head ? `<p class="answer-head">${esc(facts.head)}</p>` : ''}
    <h4>${t('scout.mistakes.per100')}</h4><div class="mini-list">${phases}</div>
    <h4>${t('scout.mistakes.what')}</h4><p class="muted">${esc(t('scout.mistakes.share', { n: num(d.errors) }))}</p><div class="mini-list">${types}</div>${facts.pieces ? `<p>${esc(facts.pieces)}</p>` : ''}
    <h4>${t('scout.mistakes.why')}</h4>${causes}
    <p class="table-note">${esc(facts.method)}</p>`;
}

function drawScout(slot, job) {
  const { data: d, dataset, profile } = job.result;
  if (!d.n) {
    slot.innerHTML = `<div class="card empty">${t('scout.none')}</div>`;
    return;
  }
  const main = job.speed || d.speeds[0]?.speed;
  const rating = profile?.perfs?.[main]?.rating ?? d.ratings.find((r) => r.speed === main)?.rating;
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
        .map((o) => `<details class="scout-opening"><summary><span>${esc(openingName(o.name))}</span><strong>${pct(o.share)}</strong><small class="muted">${t('scout.points')}: ${pct(o.score)}</small></summary><p class="muted">${esc(t('scout.openingFacts', { n: num(o.n), score: pct(o.score) }))} ${exampleLinks(o.ids, color)}</p>${o.variations.map((v) => `<div class="mini-row"><span class="label">${esc(v.name)}</span><strong>${gameCount(v.n)}</strong>${exampleLinks(v.ids, color)}</div>`).join('')}</details>`)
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
  const other = d.prepare === 'white' ? 'black' : 'white';
  const second = d.lines[other] && { ...d.lines[other], color: other };
  const save = `<button type="button" class="secondary" data-report>${t('scout.export')}</button>`;
  const speedNote = d.n >= SCOUT_MIN && d.speeds.length > 1
    ? ' ' + t('scout.note.speed', { speed: speedName(d.speeds[0].speed), count: num(d.speeds[0].n), n: num(d.n) })
    : '';
  slot.innerHTML = `<article class="card hero sheet pink"><div><h2>${esc(breakable(dataset.username))}</h2>
      <p>${main ? esc(t('profile.rating', { speed: speedName(main) })) + ': <strong>' + num(rating) + '</strong> · ' : ''}${gameCount(d.n)} · ${date(d.from)} – ${date(d.to)}</p><p class="scout-type" id="scout-type"></p></div><div id="scout-piece"></div></article>
    ${d.n < SCOUT_MIN ? `<p class="notice warn">${t('scout.small', { n: d.n })}</p>` : ''}
    <h2 class="block-title">${t('scout.before')}</h2>${blueprintHTML(d)}<p class="table-note">${esc(t('scout.caution') + speedNote)}</p>
    <h2 class="block-title">${t('scout.mistakes.title')}</h2><article class="card" id="scout-mistakes"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></article>
    ${isSimple() ? `${linkBox('', '', save + goButton('scout:advanced', 'simple.allNumbers'), t('scout.share'))}` : `<div class="stat-row gap">${colorStat('white')}${colorStat('black')}${stat(t('scout.last', { n: d.last.n }), pct(d.last.score), `${d.last.wins} / ${d.last.draws} / ${d.last.losses}`)}</div>
    <div class="below-grid">${openings('white')}${openings('black')}</div>
    ${second ? `<article class="card gap bp-second"><h3>${t('scout.lineOther', { color: t('color.' + other) })}</h3><p class="bp-line">${esc(lineText(second.moves))}</p>${lineBoard(second)}<p>${esc(t('scout.bp.line.' + other, { n: num(second.n), of: num(second.of), share: pct(second.share), score: pct(second.score) }))} ${exampleLinks(second.ids, other)}</p></article>` : ''}
    <div class="below-grid"><article class="card"><h3>${t('scout.moves')}</h3>${moves || `<p class="muted">${t('scout.noMoves')}</p>`}</article>
    <article class="card"><h3>${t('scout.recent')}</h3>${trend}${changes ? `<p class="muted">${esc(t('scout.ratingChange'))}: ${esc(changes)}</p>` : ''}<div class="mini-list">${recent}</div></article></div>
    ${shiftTable(d)}
    <article class="card gap"><h3>${t('scout.style')}</h3><div id="scout-style"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></div></article>
    <p class="table-note">${t('simple.scoring')}</p>
    ${linkBox(t('scout.share'), t('scout.shareNote'), save)}`}`;
  let found = null; // also goes into the downloaded report once counted
  const errorsBox = $('#scout-mistakes');
  report('mistakes', dataset, { window: scoutState.window, speed: job.speed || null })
    .then((result) => {
      found = result;
      if (errorsBox.isConnected) errorsBox.innerHTML = mistakesHTML(result);
    })
    .catch((error) => errorsBox.isConnected && (errorsBox.textContent = errorText(error)));
  slot.querySelector('[data-report]').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([scoutReport(d, dataset, found)], { type: 'text/markdown;charset=utf-8' }));
    link.download = `scout-${dataset.username}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };
  bindLinkBox(slot, buildLink({ scout: dataset.username, speed: job.speed, platform: job.platform }), `${t('scout.title')}: ${dataset.username}`);
  bindSimple(slot);
  const style = $('#scout-style'),
    face = $('#scout-piece');
  // The existing Chess DNA report, not a second implementation of style.
  report('dna', dataset, { window: scoutState.window > 500 ? 500 : scoutState.window, speed: job.speed || null })
    .then((dna) => {
      if (!face.isConnected) return;
      const type = typeWords(dna, false);
      if (dna.enough) face.innerHTML = pieceSVG(dna.metrics, dna.n);
      if (type) $('#scout-type').textContent = type.title;
      if (!style) return;
      style.innerHTML = dna.enough
        ? `${type ? `<p class="answer-head">${esc(type.title)}</p><p>${esc(type.text)}</p>` : ''}${strandList(dna.metrics.filter((m) => m.group === 'style'))}<p class="table-note">${t('simple.styleNotStrength')}</p>`
        : `<p class="muted">${esc(t('dna.tooFew', { min: dna.minGames, n: dna.n }))}</p>`;
    })
    .catch((error) => style && (style.textContent = errorText(error)));
}
