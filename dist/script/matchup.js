// Matchup Predictor card. All numbers come from the comparison report
// (dist/engine/matchup.py); changing a setting only picks another entry.
const MATCH_SPEEDS = ['bullet', 'blitz', 'rapid', 'classical'];
const matchSettings = { speed: '', color: 'random', format: '1' };

// Whole percents that still add up to 100.
function wholePercents(values) {
  const raw = values.map((v) => v * 100),
    out = raw.map(Math.floor);
  const order = raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]);
  let left = Math.round(raw.reduce((s, v) => s + v, 0)) - out.reduce((s, v) => s + v, 0);
  for (let k = 0; k < order.length && left > 0; k++, left--) out[order[k][1]]++;
  return out.map((v, i) => (values[i] > 0 && values[i] < 0.01 ? '<1%' : values[i] > 0.99 && values[i] < 1 ? '>99%' : `${v}%`));
}

// The comparison filter if it has a forecast, else the control with the most loaded games.
function defaultMatchSpeed(m, compareSpeed) {
  if (MATCH_SPEEDS.includes(compareSpeed)) return compareSpeed;
  const weight = (s) => {
    const [a, b] = m.speeds[s].players;
    return (m.speeds[s].results ? 1e9 : 0) + Math.min(a.loaded, b.loaded);
  };
  return MATCH_SPEEDS.reduce((best, s) => (weight(s) > weight(best) ? s : best), 'blitz');
}

// One decimal, unless that would round an uncertain score to 0 or to every point.
function matchPoints(v, games) {
  const one = Math.round(v * 10) / 10;
  if ((one > 0 || v <= 0) && (one < games || v >= games)) return num(one);
  const two = Math.min(games - 0.01, Math.max(0.01, Math.round(v * 100) / 100));
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(two);
}
const per100Signed = (v) => signed(Math.round(v * 1000) / 10);

function matchPlayer(p, side, speed) {
  const notes = [
    p.rating == null ? t('matchup.noRatingShort') : t(p.source === 'profile' ? 'matchup.fromProfile' : 'matchup.fromGames'),
    p.provisional ? t('matchup.provisional') : '',
    p.inactive ? t('matchup.inactive') : '',
  ].filter(Boolean);
  // Lichess has no profile pictures, so the initials stand in.
  return `<div class="mu-player ${side}"><span class="mu-avatar" aria-hidden="true">${esc(p.username.slice(0, 2).toUpperCase())}</span><div><strong class="mu-name">${esc(p.username)}</strong><span class="mu-rating">${p.rating == null ? '—' : num(p.rating)}</span><small>${esc(speedName(speed))} · ${esc(notes.join(' · '))}</small></div></div>`;
}

function matchNotes(m, report, speed) {
  const { draw, color, players } = report;
  const lines = [],
    warnings = [];
  if (draw.rate != null)
    lines.push(t('matchup.drawBasis', { rate: pct(draw.rate), n: num(draw.n), gap: m.closeGap, low: pct(draw.low), high: pct(draw.high) }));
  if (color.applied)
    lines.push(t('matchup.colorApplied', { value: per100Signed(color.shift), low: per100Signed(color.low), high: per100Signed(color.high) }));
  else if (color.estimate != null)
    lines.push(t('matchup.colorUnclear', { value: per100Signed(color.estimate), low: per100Signed(color.low), high: per100Signed(color.high) }));
  else lines.push(t('matchup.colorNoData', { needed: color.needed, white: num(color.nWhite), black: num(color.nBlack) }));
  for (const p of players) {
    if (p.provisional) warnings.push(t('matchup.warnProvisional', { name: p.username }));
    if (p.inactive) warnings.push(t('matchup.warnInactive', { name: p.username, days: m.inactiveDays }));
    if (p.rating != null && p.loaded < SMALL_SAMPLE)
      warnings.push(t('matchup.warnFewGames', { name: p.username, n: num(p.loaded), speed: speedName(speed) }));
  }
  if (report.largeGap) warnings.push(t('matchup.warnGap', { gap: m.largeGap }));
  return (
    (warnings.length ? `<div class="notice warn mu-warn"><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '') +
    (isSimple()
      ? `<details class="explain"><summary>${t('matchup.based')}</summary><ul class="mu-basis">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>`
      : `<ul class="mu-basis">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`)
  );
}

function matchOutcome(report, settings) {
  const [a, b] = report.players,
    games = Number(settings.format);
  if (!report.results) {
    const missing = report.players.filter((p) => p.rating == null).map((p) => p.username);
    return `<div class="mu-empty"><strong>${t('matchup.none')}</strong><p>${esc(t('matchup.noRating', { names: missing.join(', '), speed: speedName(settings.speed) }))}</p></div>`;
  }
  const r = report.results[settings.color][settings.format];
  const score = `<p class="mu-expected">${t('matchup.expected')}: <strong>${esc(a.username)} ${matchPoints(r.expected, games)} : ${matchPoints(games - r.expected, games)} ${esc(b.username)}</strong>
    <button type="button" class="info" aria-expanded="false" aria-controls="tip-mu-points" aria-label="${esc(t('tip.about', { name: t('matchup.expected') }))}">ⓘ</button></p>
    <div class="tip" id="tip-mu-points" role="group" aria-label="${esc(t('matchup.expected'))}" hidden><div class="tip-head"><strong>${t('matchup.expected')}</strong><button type="button" class="tip-close" aria-label="${esc(t('common.close'))}">×</button></div><p>${t('matchup.expectedTip')}</p></div>`;
  const bar = (parts, label) =>
    `<div class="mu-bar" role="img" aria-label="${esc(label)}">${parts.map(([cls, v]) => `<i class="${cls}" style="flex:${v} 1 0"></i>`).join('')}</div>`;
  const column = (cls, value, label) => `<div class="mu-col ${cls}"><strong>${value}</strong><span>${esc(label)}</span></div>`;
  if (r.win === undefined) {
    const [pa, pb] = wholePercents([r.expected / games, 1 - r.expected / games]);
    return `<div class="mu-odds two">${column('a', pa, t('matchup.share', { name: a.username }))}${column('b', pb, t('matchup.share', { name: b.username }))}</div>
      ${bar([['a', r.expected], ['b', games - r.expected]], `${a.username} ${pa}, ${b.username} ${pb}`)}${score}
      <p class="notice mu-limited">${esc(t('matchup.noDraws', { n: num(report.draw.n), needed: report.draw.needed, speed: speedName(settings.speed) }))}</p>`;
  }
  const [win, draw, loss] = wholePercents([r.win, r.draw, r.loss]);
  const labels = [t('matchup.wins', { name: a.username }), t(games === 1 ? 'matchup.draw' : 'matchup.matchDraw'), t('matchup.wins', { name: b.username })];
  return `<div class="mu-odds">${column('a', win, labels[0])}${column('d', draw, labels[1])}${column('b', loss, labels[2])}</div>
    ${bar([['a', r.win], ['d', r.draw], ['b', r.loss]], `${labels[0]} ${win}, ${labels[1]} ${draw}, ${labels[2]} ${loss}`)}${score}`;
}

// One game with a random color, in a line: enough until the card is opened.
function matchShort(m, compareSpeed) {
  const report = m.speeds[defaultMatchSpeed(m, compareSpeed)],
    [a, b] = report.players.map((p) => p.username),
    r = report.results?.random['1'];
  if (!r) return t('matchup.none');
  if (r.win === undefined) {
    const [x, y] = wholePercents([r.expected, 1 - r.expected]);
    return t('matchup.shortPoints', { a, b, x, y });
  }
  const [x, d, y] = wholePercents([r.win, r.draw, r.loss]);
  return t('matchup.short', { a, b, x, d, y });
}

function drawMatchup(slot, m, compareSpeed) {
  if (!slot || !m) return;
  const speed = matchSettings.speed || defaultMatchSpeed(m, compareSpeed);
  const settings = { ...matchSettings, speed };
  const report = m.speeds[speed];
  const [a, b] = report.players;
  const field = (id, label, items, selected) =>
    `<label class="mu-field"><span>${esc(label)}</span><select id="${id}">${options(items, selected)}</select></label>`;
  slot.innerHTML = `<article class="card matchup gap"><div class="hero-top"><h3>${t('matchup.title')}</h3><span class="profile-badge">${t(isSimple() ? 'matchup.simpleBadge' : 'matchup.badge')}</span></div>
    <div class="mu-players">${matchPlayer(a, 'a', speed)}<span class="mu-vs" aria-hidden="true">vs</span>${matchPlayer(b, 'b', speed)}</div>
    <div class="mu-settings">${field('mu-speed', t('search.speed'), MATCH_SPEEDS.map((s) => [s, speedName(s)]), speed)}${field('mu-color', t('matchup.color', { name: a.username }), ['white', 'black', 'random'].map((c) => [c, t('matchup.color.' + c)]), settings.color)}${field('mu-format', t('matchup.format'), m.formats.map((n) => [n, t('common.games', { count: n })]), settings.format)}</div>
    <div class="mu-result" aria-live="polite">${matchOutcome(report, settings)}</div>
    ${report.results ? matchNotes(m, report, speed) : ''}
    ${isSimple() ? `<p class="table-note">${t('matchup.simpleNote')}</p>` : ''}
    <details class="mu-method"><summary>${t('matchup.how')}</summary><p>${t('matchup.how.elo')}</p><code>E(A) = 1 / (1 + 10^((R_B − R_A) / 400))</code><p>${t('matchup.how.draw')}</p><p>${t('matchup.how.series')}</p><p>${t('matchup.how.limits')}</p></details></article>`;
  for (const [id, key] of [['mu-speed', 'speed'], ['mu-color', 'color'], ['mu-format', 'format']])
    slot.querySelector('#' + id).onchange = (event) => {
      matchSettings[key] = event.target.value;
      drawMatchup(slot, m, compareSpeed);
    };
  bindTips(slot);
}
