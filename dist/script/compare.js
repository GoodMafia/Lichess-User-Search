// Chess Rivalry: one page about two players. Observed results, style and openings
// come from the same number of latest games in the same time control; their own
// meetings are every game Lichess lists between them; the forecast is a model and
// sits in its own section. Simple and Advanced share one report.
const STYLE_KEYS = ['aggression', 'tactical', 'diversity', 'longGames', 'endgameReach'];
const COMPARE_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

// The control used for the headline ratings: the one compared, else the one both played
// most, else one where both have a rating on Lichess.
function headlineSpeed({ a, b, speed, matchup }) {
  if (speed) return speed;
  const weight = (s) => Math.min(a.speeds[s]?.n || 0, b.speeds[s]?.n || 0);
  const played = COMPARE_SPEEDS.filter((s) => a.ratings[s] && b.ratings[s]).sort((x, y) => weight(y) - weight(x))[0],
    rated = defaultMatchSpeed(matchup, '');
  return played || (matchup.speeds[rated].results ? rated : '');
}
// The current Lichess rating, else the one after the last loaded game. Never a default.
const headlineRating = (data, side, speed) =>
  data.matchup.speeds[speed]?.players[side === 'a' ? 0 : 1].rating ?? data[side].ratings[speed]?.end ?? null;

// A score between the two is named only when a coin would rarely give it.
function meetingLead(data) {
  const decisive = data.wins + data.losses;
  return decisive >= 10 && Math.abs(data.wins - data.losses) >= 2.576 * Math.sqrt(decisive);
}

// The time control the two play in the most different measure, over all loaded games.
function speedHabit({ a, b }) {
  const total = (p) => Object.values(p.speeds).reduce((sum, r) => sum + r.n, 0);
  const [na, nb] = [total(a), total(b)];
  if (Math.min(na, nb) < 30) return null;
  const best = COMPARE_SPEEDS.map((speed) => ({ speed, x: (a.speeds[speed]?.n || 0) / na, y: (b.speeds[speed]?.n || 0) / nb }))
    .sort((p, q) => Math.abs(q.x - q.y) - Math.abs(p.x - p.y))[0];
  return Math.abs(best.x - best.y) >= 0.3 ? best : null;
}

const styleValue = (d, key) => (d?.enough ? (d.metrics.find((m) => m.key === key)?.value ?? null) : null);

// Up to three differences that chance does not explain. Nothing is added to reach three.
// Each has a title and two numbers with their share of the bar.
// ``meet`` are the games between the two; ``habits`` is false when a load was limited to one control.
function compareFindings(data, dna, meet = null, habits = false) {
  const { a, b } = data,
    out = [];
  if (data.sampleSize < SMALL_SAMPLE) return out;
  const add = (kind, title, left, right) => out.push({ kind, title, left, right });
  const whole = (v) => [num(Math.round(v)), v / 100],
    share = (v) => [pct(v), v];
  const gaps = (dna ? data.styleHolds : [])
    .map((key) => ({ key, x: styleValue(dna[0], key), y: styleValue(dna[1], key) }))
    .filter((g) => g.x != null && g.y != null && Math.abs(g.x - g.y) >= 15)
    .sort((p, q) => Math.abs(q.x - q.y) - Math.abs(p.x - p.y));
  const style = (g) => add('style', t('metric.' + g.key), whole(g.x), whole(g.y));
  const played = (g) => add('opening', t('gap.' + g.when, { name: g.when === 'white' || g.when === 'black' ? openingName(g.name) : g.name }), share(g.a), share(g.b));
  const [first, second] = data.clash.gaps;
  if (gaps[0]) style(gaps[0]);
  if (first) played(first);
  if (!data.mixed && a.record.low != null && b.record.low != null && (a.record.low > b.record.high || b.record.low > a.record.high))
    add('results', t('diff.wins'), share(a.record.winRate), share(b.record.winRate));
  if (meet?.n && meetingLead(meet)) add('meetings', t('diff.meetings'), [num(meet.wins), meet.wins / meet.n], [num(meet.losses), meet.losses / meet.n]);
  if (second) played(second);
  const habit = habits && speedHabit(data);
  if (habit) add('speeds', t('diff.speed', { speed: speedName(habit.speed) }), share(habit.x), share(habit.y));
  gaps.slice(1).forEach(style);
  const [x, y] = [a.gamesPerActiveDay, b.gamesPerActiveDay];
  if (Math.min(a.activeDays, b.activeDays) >= 10 && Math.max(x, y) / Math.min(x, y) >= 1.5)
    add('activity', t('diff.perDay'), ...[x, y].map((v) => [num(Math.round(v * 10) / 10), v / Math.max(x, y)]));
  return out.slice(0, 3);
}

// The simple view shows three differences. Proven ones come first; the rest are
// plain counts or gaps that chance could explain, and each says which it is.
function simpleDifferences(data, found) {
  const { a, b } = data,
    out = found.map((f) => ({ ...f, sure: 'clear' }));
  const add = (kind, sure, title, left, right) => {
    if (out.length < 3 && !out.some((f) => f.kind === kind)) out.push({ kind, sure, title, left, right });
  };
  if (data.sampleSize < SMALL_SAMPLE) return out;
  if (!data.mixed) add('results', 'chance', t('diff.wins'), [pct(a.record.winRate)], [pct(b.record.winRate)]);
  const perDay = (p) => [num(Math.round(p.gamesPerActiveDay * 10) / 10)];
  add('activity', 'fact', t('diff.perDay'), perDay(a), perDay(b));
  const move = data.clash.moves.firstMove,
    first = move.rows[0];
  if (first && Math.min(move.nA, move.nB) >= 10) add('opening', 'fact', t('diff.firstMove', { move: '1.' + first.name }), [pct(first.a)], [pct(first.b)]);
  add('days', 'fact', t('compare.activeDays'), [num(a.activeDays)], [num(b.activeDays)]);
  return out.slice(0, 3);
}

const diffTile = (f) =>
  `<div class="twin diff-tile"><h4>${esc(f.title)}</h4><p class="diff-values"><strong class="v-a">${esc(f.left[0])}</strong><strong class="v-b">${esc(f.right[0])}</strong></p><small class="tag ${f.sure === 'clear' ? 'tag-sure' : 'tag-few'}"${f.sure === 'fact' ? ' hidden' : ''}>${t(f.sure === 'clear' ? 'tag.sure' : 'tag.few')}</small></div>`;

// The one picture of the simple view: the style profiles back to back.
function mirrorChart(names, dna) {
  const bar = (side, v) => `<span class="mirror-bar ${side}" aria-hidden="true"><i style="width:${v ?? 0}%"></i></span>`;
  const value = (side, v) => `<strong class="v-${side}">${v == null ? '—' : num(Math.round(v))}</strong>`;
  const rows = STYLE_KEYS.map((key) => {
    const x = styleValue(dna[0], key),
      y = styleValue(dna[1], key);
    return `<li class="mirror-row"><span class="mirror-name">${esc(t('metric.' + key))}</span>${value('a', x)}${bar('a', x)}${bar('b', y)}${value('b', y)}</li>`;
  }).join('');
  return `${legend(names)}<ul class="mirror">${rows}</ul><p class="table-note">${t('simple.styleNotStrength')}</p>`;
}

// One measure, two bars: gold for the first player, blue for the second.
const twin = (title, left, right) => {
  const line = (side, [text, share]) =>
    `<div class="twin-line twin-${side}"><span aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, share * 100))}%"></i></span><strong>${esc(text)}</strong></div>`;
  return `<div class="twin"><h4>${esc(title)}</h4>${line('a', left)}${line('b', right)}</div>`;
};

function compareSummary(data) {
  if (data.sampleSize < SMALL_SAMPLE) return t('report.summary.small', { n: data.sampleSize });
  if (data.cross) return t('report.summary.cross');
  const s = headlineSpeed(data),
    [x, y] = ['a', 'b'].map((side) => headlineRating(data, side, s));
  if (x == null || y == null) return t('report.summary.noShared');
  const gap = Math.abs(x - y);
  return t(gap < 50 ? 'report.summary.close' : 'report.summary.ahead', { speed: speedName(s), name: (x >= y ? data.a : data.b).username, gap: num(gap) });
}

const who = (side, name) => `<span class="who who-${side}"><i aria-hidden="true"></i><span>${esc(breakable(name))}</span></span>`;
const legend = (names) => `<div class="rival-legend">${who('a', names[0])}${who('b', names[1])}</div>`;
// One measure, both players: left value, its name, right value.
const faceRows = (rows) =>
  `<div class="table-wrap"><table class="versus"><thead><tr><th scope="col">${who('a', rows.names[0])}</th><th scope="col"><span class="sr-only">${t('compare.metric')}</span></th><th scope="col">${who('b', rows.names[1])}</th></tr></thead><tbody>${rows.items.map(([x, label, y]) => `<tr><td>${esc(x)}</td><th scope="row">${esc(label)}</th><td>${esc(y)}</td></tr>`).join('')}</tbody></table></div>`;

// Five style metrics as pairs of bars on the same 0–100 scale.
function styleChart(names, dna) {
  const cell = (v) => [v == null ? '—' : num(Math.round(v)), (v ?? 0) / 100];
  return `${legend(names)}<div class="twins">${STYLE_KEYS.map((key) => twin(t('metric.' + key), cell(styleValue(dna[0], key)), cell(styleValue(dna[1], key)))).join('')}</div><p class="table-note">${t('simple.styleNotStrength')}</p>`;
}

// ---- Opening clash
// Shares of both players as two wings around each choice, with a game or two behind each.
const wings = ({ rows }, name, color) => {
  const side = (cls, v, ids) => `<div class="fly-side fly-${cls}"><span class="wing wing-${cls}"><em>${pct(v)}</em><span aria-hidden="true"><i style="width:${v * 100}%"></i></span></span>${exampleLinks(ids, color)}</div>`;
  return rows.map((row) => `<div class="butterfly">${side('a', row.a, row.aIds)}<span class="fly-name">${esc(name(row.name))}</span>${side('b', row.b, row.bIds)}</div>`).join('');
};
// With a handful of games a percentage says nothing, so the table is left out.
const clashTable = (title, table, name, color) =>
  Math.min(table.nA, table.nB) < 10
    ? ''
    : `<div><h4>${title} <span class="muted">${esc(t('clash.sample', { a: num(table.nA), b: num(table.nB) }))}</span></h4>${wings(table, name, color)}</div>`;

const moveText = (moves) => moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}.${m}`)).join(' ');

// Move sequences that one player reaches with White and the other with Black.
function clashLines(clash, a, b) {
  const rows = [['aWhite', a, b, 'a', 'b'], ['bWhite', b, a, 'b', 'a']].flatMap(([key, white, black, w, k]) =>
    clash.lines[key].map((line) => {
      const side = (cls, player, part, color) =>
        `<div>${who(cls, player.username)} <span class="muted">${esc(t('clash.' + color, { n: num(part.n), of: num(part.of) }))}</span> ${exampleLinks(part.ids, color === 'asWhite' ? 'white' : 'black')}</div>`;
      return `<li class="clash-line"><strong>${esc(moveText(line.moves))}</strong>${line.opening ? `<span class="muted">${esc(openingName(line.opening))}</span>` : ''}${side(w, white, line.white, 'asWhite')}${side(k, black, line.black, 'asBlack')}</li>`;
    }),
  );
  return rows.length ? `<ul class="clash-lines">${rows.join('')}</ul>` : `<p class="muted">${esc(t('clash.noLines', { n: clash.minLine }))}</p>`;
}

function clashSection({ a, b, clash }) {
  const overlap = ['white', 'black']
    .map((c) => `<div class="chip"><span>${t('clash.overlap.' + c)}</span><strong>${clash.overlap[c] == null ? t('common.noData') : pct(clash.overlap[c])}</strong></div>`)
    .join('');
  return `<div class="chips">${overlap}</div><p class="table-note">${t('clash.overlapNote')}</p>${legend([a.username, b.username])}
    <div class="clash-tables">${['white', 'black'].map((c) => clashTable(t('clash.openings.' + c), clash.openings[c], openingName, c)).join('')}
    <div><h4>${t('clash.lines')}</h4><p class="table-note">${t('clash.linesNote')}</p>${clashLines(clash, a, b)}</div></div>
    <details class="clash-moves"><summary>${t('clash.byMove')}</summary><div class="clash-tables">${[['firstMove', '1.', 'white'], ['vsE4', '1…', 'black'], ['vsD4', '1…', 'black']].map(([key, before, color]) => clashTable(t('clash.' + key), clash.moves[key], (move) => before + move, color)).join('')}</div></details>`;
}

function speedTable(a, b) {
  const speeds = COMPARE_SPEEDS.filter((s) => a.speeds[s] || b.speeds[s]);
  const bar = (side, r) =>
    r
      ? `<span class="meterline"><span aria-hidden="true"><i class="fill-${side}" style="width:${(r.score || 0) * 100}%"></i></span><strong>${pct(r.score)}</strong><small>${gameCount(r.n)}${r.vsExpected == null ? '' : ' · ' + esc(t('report.vsExpected', { v: versus(r.vsExpected) }))}</small></span>`
      : `<span class="meterline muted">${t('report.noGames')}</span>`;
  return speeds
    .map((s) => `<div class="speed-row"><h4>${speedName(s)}</h4>${who('a', a.username)}${bar('a', a.speeds[s])}${who('b', b.username)}${bar('b', b.speeds[s])}</div>`)
    .join('');
}

// ---- Head to head
// The loaded histories hold few of the games two players had with each other, so Lichess
// is asked for exactly those. ``total`` is its own count: it shows whether some are missing.
async function loadMeetings(job) {
  const result = job.result,
    [mine, theirs] = result.datasets,
    meet = (result.meetings = { state: 'loading', data: result.data.headToHead, total: null, points: null });
  const show = () => viewState.comparison === job && result.showMeetings?.();
  if (mine.origin === 'file') return (meet.state = 'file'); // the name in a file need not be a Lichess account
  // Only Lichess answers how two players stand against each other.
  if (result.data.cross || mine.origin !== 'lichess' || theirs.origin !== 'lichess') {
    meet.state = result.data.cross ? 'cross' : 'local';
    return show();
  }
  show();
  try {
    const table = await crosstable(mine.username, theirs.username);
    meet.total = table.nbGames || 0;
    meet.points = [mine, theirs].map((d) => table.users?.[d.username.toLowerCase()] ?? null);
    if (meet.total > meet.data.n) {
      const games = await meetingGames(mine.username, theirs.username);
      meet.data = await runReport('meetings', mine, { games }, theirs);
    }
    meet.state = 'ready';
  } catch (error) {
    console.warn('meetings', error);
    meet.state = 'failed';
  }
  show();
}

// What is known about the meetings, said once for the page and the picture.
function meetingFacts({ state, data, total, points }) {
  const known = total != null;
  if (data.n) {
    const partial = known ? total > data.n : true;
    return { score: [data.wins, data.losses], draws: data.draws, n: data.n, total, partial, loading: state === 'loading' };
  }
  if (known && total > 0 && points.every((p) => p != null)) return { score: points, draws: null, n: total, total, partial: true, loading: state === 'loading' };
  return null;
}

function meetingsHTML(meet, names, full) {
  const { data, state, total } = meet,
    facts = meetingFacts(meet);
  if (state === 'loading' && !facts) return `<p class="muted" role="status"><span class="spinner"></span> ${t('h2h.loading')}</p>`;
  const retry = state === 'failed' ? ` <button type="button" class="text-button" id="h2h-retry">${t('report.retry')}</button>` : '';
  if (!facts) {
    const none = { ready: 'h2h.none', file: 'h2h.file', local: 'h2h.localNone', cross: 'h2h.cross' }[state] || 'h2h.unknown';
    return `<p class="muted">${t(none, { n: num(0) })}${retry}</p>`;
  }
  const cell = (cls, value, label) => `<div class="${cls}"><strong>${num(value)}</strong><span>${esc(breakable(label))}</span></div>`;
  const bar = ([win, draw, loss]) => `<div class="mu-bar" aria-hidden="true">${[['a', win], ['d', draw], ['b', loss]].map(([cls, v]) => (v ? `<i class="${cls}" style="flex:${v} 1 0"></i>` : '')).join('')}</div>`;
  if (facts.draws == null)
    return `<div class="h2h-score two">${cell('side-a', facts.score[0], t('h2h.points', { name: names[0] }))}${cell('side-b', facts.score[1], t('h2h.points', { name: names[1] }))}</div>${bar([facts.score[0], 0, facts.score[1]])}<p class="table-note">${esc(t('h2h.scoreOnly', { count: total }))}${retry}</p>`;
  const when = date(data.from) === date(data.to) ? date(data.to) : `${date(data.from)} – ${date(data.to)}`;
  const played = [gameCount(data.n), when, data.casual ? t('h2h.casual', { n: num(data.casual) }) : ''].filter(Boolean).join(' · ');
  const notes = [];
  if (state === 'loading') notes.push(t('h2h.loading'));
  else if (total == null) notes.push(t(state === 'file' ? 'h2h.file' : 'h2h.loadedOnly', { n: num(data.n) }));
  else if (total > data.n) notes.push(t('h2h.partial', { n: num(data.n), total: num(total), a: num(meet.points[0]), b: num(meet.points[1]) }));
  else if (full) notes.push(t('h2h.complete'));
  const winner = (g) => (g.result === 'draw' ? t('result.draw') : t('h2h.won', { name: names[g.result === 'win' ? 0 : 1] }));
  const row = (g) =>
    `<div class="mini-row h2h-row"><span class="label">${date(g.start)} <span class="muted">${esc([speedName(g.speed), g.rated ? '' : t('h2h.casualShort'), full && g.opening ? openingName(g.opening) : ''].filter(Boolean).join(' · '))}</span></span><span class="h2h-result ${g.result}">${esc(winner(g))}</span>${gameLink(g.id)}</div>`;
  const speeds =
    full && data.speeds.length > 1
      ? `<h4>${t('compare.bySpeed')}</h4>${data.speeds.map((s) => `<div class="h2h-speed"><span>${speedName(s.speed)}</span>${bar([s.wins, s.draws, s.losses])}<strong>${num(s.wins)} – ${num(s.draws)} – ${num(s.losses)}</strong></div>`).join('')}<p class="table-note">${esc(t('h2h.order', { a: names[0], b: names[1] }))}</p>`
      : '';
  return `<div class="h2h-score">${cell('side-a', data.wins, t('h2h.wins', { name: names[0] }))}${cell('', data.draws, t('h2h.draws'))}${cell('side-b', data.losses, t('h2h.wins', { name: names[1] }))}</div>${bar([data.wins, data.draws, data.losses])}<p class="table-note">${esc(played)}</p>${notes.length || retry ? `<p class="table-note">${esc(notes.join(' '))}${retry}</p>` : ''}${speeds}<h4>${t('h2h.recent')}</h4><div class="mini-list">${data.recent.slice(0, full ? 10 : 5).map(row).join('')}</div>`;
}

const COMPARE_SECTIONS = ['h2h', 'style', 'openings', 'overview', 'results', 'forecast', 'details'];

function drawReport(result) {
  const { data, speed, games, datasets } = result,
    { a, b } = data,
    slot = $('#comparison');
  if (!data.sampleSize) {
    slot.innerHTML = `<div id="matchup"></div><div class="card empty gap">${t('compare.none')}</div>`;
    drawMatchup($('#matchup'), data.matchup, speed);
    return;
  }
  const names = [a.username, b.username],
    headline = headlineSpeed(data),
    ratings = ['a', 'b'].map((side) => headlineRating(data, side, headline)),
    speedLabel = data.speed ? speedName(data.speed) : t('speed.all.inline'),
    sample = t('report.context', { count: data.sampleSize, speed: speedLabel }),
    shared = COMPARE_SPEEDS.filter((s) => a.ratings[s] && b.ratings[s]),
    gap = ratings[0] != null && ratings[1] != null && Math.abs(ratings[0] - ratings[1]) >= 200,
    small = data.sampleSize < SMALL_SAMPLE,
    fromFile = state.dataset.origin === 'file',
    cross = data.cross;
  // With two sites, or a Chess.com pair, each rating says where it is from.
  const where = (i) => (cross || datasets[i].origin === 'chesscom' ? ` · ${siteName(datasets[i].platform)}` : '');
  const player = (p, side, rating) =>
    `<div class="duel-player side-${side}"><h3 class="duel-name">${esc(breakable(p.username))}</h3><strong class="duel-rating">${num(rating)}</strong><span class="duel-note">${headline ? esc(speedName(headline) + where(side === 'a' ? 0 : 1)) : t('report.noRating')}</span><strong class="duel-type" data-type="${side}"></strong><span class="duel-trait" data-trait="${side}"></span></div>`;
  const overview = [
    ...shared.map((s) => [num(a.ratings[s].end), t('compare.rating', { speed: speedName(s) }), num(b.ratings[s].end)]),
    [num(a.record.n), t('record.games'), num(b.record.n)],
    [pct(a.record.winRate), t('simple.winRate'), pct(b.record.winRate)],
    [pct(a.record.score), t('simple.points'), pct(b.record.score)],
    [num(a.activeDays), t('compare.activeDays'), num(b.activeDays)],
  ];
  const variability = (c) => (c ? `${t('variability.' + c.verdict)} (${num(c.ratio)})` : '—');
  const details = [
    ...shared.map((s) => [signed(a.ratings[s].change), t('compare.ratingChange', { speed: speedName(s) }), signed(b.ratings[s].change)]),
    [`${a.record.wins} / ${a.record.draws} / ${a.record.losses}`, t('report.wdl'), `${b.record.wins} / ${b.record.draws} / ${b.record.losses}`],
    [versus(a.record.vsExpected), t('record.vsExpected'), versus(b.record.vsExpected)],
    [variability(a.consistency), t('compare.consistency'), variability(b.consistency)],
    [num(a.gamesPerActiveDay), t('compare.perDay'), num(b.gamesPerActiveDay)],
    [date(a.from), t('report.from'), date(b.from)],
    [date(a.to), t('report.to'), date(b.to)],
  ];
  const section = (id, title, sub, body) =>
    `<section class="report-section" id="cmp-${id}" aria-labelledby="cmp-${id}-title"><h3 id="cmp-${id}-title" tabindex="-1">${title}</h3>${sub ? `<p class="card-sub">${sub}</p>` : ''}${body}</section>`;
  const waiting = `<p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p>`;

  // One action to send the comparison; the pictures have their own place under it.
  const actions = `<div class="duel-actions">${fromFile ? '' : `<div class="link-box"><button type="button" class="primary" data-link="copy">${t('link.copy')}</button><div class="link-status" role="status"></div></div>`}</div>`;
  const duel = `<article class="card duel">
      <p class="duel-context">${esc(sample)}</p>
      <div class="duel-players">${player(a, 'a', ratings[0])}<div class="duel-pieces" aria-hidden="true"><span data-piece="a"></span><span data-piece="b"></span></div>${player(b, 'b', ratings[1])}</div>
      ${isSimple() ? '' : `<p class="duel-summary">${esc(compareSummary(data))}</p>`}
      ${isSimple() && !cross && data.matchup ? `<div class="match-shortcut"><button class="secondary" type="button" id="open-match">${t('ux.match')} →</button></div>` : ''}
      <div class="findings diffs${isSimple() ? ' tiles' : ''}" id="findings" aria-live="polite">${waiting}</div>
      ${actions}
    </article>`;
  // The picture stands next to the styles it is about.
  const cards = `<article class="card duel-cards gap"><h3>${t('identity.vsTitle')}</h3><div id="duel-studio"></div></article>`;
  // Without this line the percentages above could be misread. The simple view shows few of them.
  const percents = !isSimple() || compareFindings(data, null).some((f) => f.kind === 'results');
  const warning = small ? t('compare.small', { n: data.sampleSize }) : cross ? t('compare.cross') : data.mixed ? t('compare.mixed') : gap && percents ? t(isSimple() ? 'compare.gapShort' : 'compare.gap') : '';
  const warned = warning ? `<p class="notice${small || data.mixed ? ' warn' : ''} gap">${warning}</p>` : '';
  const styleSlot = `<div id="compare-dna">${data.mixed ? `<p class="muted">${t('compare.mixedStyle')}</p>` : waiting}</div>`;
  const meetSlot = '<div id="h2h" aria-live="polite"></div>';
  slot.innerHTML = isSimple()
    ? `${duel}${warned}<div class="pair gap"><article class="card" id="cmp-style"><h3>${t('report.style')}</h3>${styleSlot}</article>${cards}</div><div class="more-row">${goButton('compare:advanced', 'simple.compareMore')}</div>`
    : `${duel}${warned}
    <div class="report-nav" role="group" aria-label="${esc(t('report.nav'))}">${COMPARE_SECTIONS.map((id) => `<button type="button" data-jump="${id}">${t(id === 'h2h' ? 'compare.h2h' : 'report.' + id)}</button>`).join('')}</div>
    ${section('h2h', t('compare.h2h'), t('h2h.sub'), meetSlot)}
    ${section('style', t('report.style'), `${esc(sample)}. ${t('report.style.sub')}`, styleSlot)}
    ${cards}
    ${section('openings', t('clash.title'), `${esc(sample)}. ${t('report.openings.sub')}`, clashSection(data))}
    ${section('overview', t('report.overview'), '', faceRows({ names, items: overview }))}
    ${section('results', t('report.results'), t('report.results.sub'), speedTable(a, b))}
    ${section('forecast', t('report.forecast'), t('report.forecast.sub'), cross ? `<p class="muted">${t('forecast.cross')}</p>` : '<div id="matchup"></div>')}
    ${section('details', t('report.details'), '', faceRows({ names, items: details }) + `<p class="table-note">${t('compare.note')}</p><p class="table-note">${t('report.method')}</p>`)}`;

  const shortcut = slot.querySelector('#open-match');
  if (shortcut) shortcut.onclick = () => {
    setMode('advanced', 'compare');
    jumpToDetail('compare', '#cmp-forecast-title');
  };
  if (!isSimple() && !cross) drawMatchup($('#matchup'), data.matchup, data.speed);
  if (!fromFile)
    bindLinkBox(slot.querySelector('.duel-actions'), buildLink({ compare: names, speed, games, platform: datasets[0].platform, vs: datasets[1].platform }), names.join(' vs '));
  slot.querySelectorAll('[data-jump]').forEach((button) => {
    button.onclick = () => {
      const target = document.getElementById(`cmp-${button.dataset.jump}-title`);
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.focus({ preventScroll: true });
    };
  });
  bindSimple(slot);

  // The PNG reads this object when the button is pressed, so it holds exactly what is on screen.
  const spec = {
    duel: true, scale: 2, title: names.join(' vs '), kicker: t('compare.kicker'), names,
    ratings: ratings.map(num), speed: headline ? speedName(headline) : t('common.na'), types: ['', ''],
    styleTitle: t('compare.cardStyle'), style: [], records: overview.slice(shared.length + 1, shared.length + 3), findings: [], meet: null,
    note: small ? t('compare.small', { n: data.sampleSize }) : sample,
  };
  // Chess Identity VS: the same report as a card about two styles. No rating is on it,
  // and results only when both come from the same control and number of games.
  const vsCard = {
    scene: 'versus', scale: 2, title: names.join(' vs '), names, types: ['', ''],
    sites: datasets.map((d) => (d.origin === 'file' ? '' : siteName(d.platform))),
    openings: [], differencesTitle: t('identity.vs.differences'), differences: [],
    results: data.mixed || small ? [] : [
      [pct(a.record.winRate), t('identity.vs.winRate'), pct(b.record.winRate)],
      [pct(a.record.score), t('identity.vs.points'), pct(b.record.score)],
    ],
    note: spec.note,
  };
  const studio = cardStudio($('#duel-studio'), {
    templates: [
      { key: 'versus', label: t('identity.template.versus'), spec: () => vsCard },
      { key: 'duel', label: t('identity.template.duel'), spec: () => spec },
    ],
    filename: `compare-${a.username}-${b.username}.png`,
    store: 'versus',
  });

  // The differences wait for the styles; the meetings may arrive before or after them.
  let styles;
  const habits = datasets.every((d) => d.sourceSpeed === 'all');
  function renderFindings() {
    if (styles === undefined || !$('#findings')) return;
    const found = (spec.findings = compareFindings(data, styles, result.meetings?.data, habits));
    // With a small sample the warning already says why there is nothing to list.
    const shown = isSimple() ? simpleDifferences(data, found) : found;
    // The card leaves results to their own rows.
    vsCard.differences = simpleDifferences({ ...data, mixed: true }, found.filter((f) => f.kind !== 'results'))
      .map((f) => [f.left[0], f.title, f.right[0]]);
    studio.refresh();
    $('#findings').hidden = !shown.length && small;
    $('#findings').innerHTML = shown.length
      ? shown.map((f) => (isSimple() ? diffTile(f) : twin(f.title, f.left, f.right))).join('')
      : `<p class="muted">${t('diff.none')}</p>`;
  }

  // Called again when the meetings arrive; the rest of the page stays as it is.
  result.showMeetings = () => {
    if (!slot.isConnected) return;
    // The simple view lists no meetings; the differences and the picture still use them.
    const box = $('#h2h');
    if (box) box.innerHTML = meetingsHTML(result.meetings, names, !isSimple());
    renderFindings();
    if ($('#h2h-retry')) $('#h2h-retry').onclick = () => loadMeetings(viewState.comparison);
    const facts = meetingFacts(result.meetings);
    spec.meet = facts && {
      title: t('compare.h2h'),
      score: facts.score.map((v) => num(v)),
      text: [
        facts.draws != null && facts.partial && facts.total != null ? t('h2h.cardPartial', { n: num(facts.n), total: num(facts.total) }) : gameCount(facts.n) + (facts.partial && facts.total == null ? ` (${t('h2h.cardLoaded')})` : ''),
        facts.draws == null ? t('h2h.cardPoints') : t('h2h.cardDraws', { n: num(facts.draws) }),
      ].join(', '),
    };
    studio.refresh();
  };
  result.showMeetings();

  const showStyle = (dna) => {
    styles = dna;
    renderFindings();
    if (!dna) return;
    ['a', 'b'].forEach((side, i) => {
      const key = dna[i].enough && dna[i].archetype?.key;
      spec.types[i] = key ? t('archetype.' + key) : '';
      slot.querySelector(`[data-type=${side}]`).textContent = key ? t('archetype.' + key) : t('rival.noType');
      slot.querySelector(`[data-trait=${side}]`).textContent = key ? t('rival.' + key) : '';
      slot.querySelector(`[data-piece=${side}]`).innerHTML = dna[i].enough ? pieceSVG(dna[i].metrics, dna[i].n) : '';
    });
    $('#compare-dna').innerHTML = (isSimple() ? mirrorChart : styleChart)(names, dna);
    spec.style = STYLE_KEYS.map((k) => [t('metric.' + k), styleValue(dna[0], k), styleValue(dna[1], k), data.styleHolds.includes(k)]);
    vsCard.types = [...spec.types];
    vsCard.pieces = dna.map((d) => d.enough && { metrics: d.metrics, n: d.n });
    vsCard.openings = ['white', 'black'].map((color) => [
      t('identity.vs.' + color),
      ...dna.map((d) => (d.openings?.[color]?.[0] ? openingName(d.openings[color][0].name) : '—')),
    ]);
    studio.refresh();
  };
  // Styles are compared in one time control only.
  if (data.mixed) return showStyle(null);
  Promise.all(datasets.map((d) => report('dna', d, { window: data.sampleSize, speed: data.speed })))
    .then((dna) => slot.isConnected && $('#findings') && showStyle(dna))
    .catch((error) => $('#findings') && ($('#findings').textContent = errorText(error)));
}
