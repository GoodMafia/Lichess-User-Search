// Short insights, post-loss results, sessions, clocks and opening shares (v1.1).
// All numbers come from the engine (dist/engine/insights.py); this file only words them.
// A difference in results is always in points per 100 games; the header or the sentence says so.
const points = (v) => (v == null ? '—' : signed(Math.round(v * 1000) / 10));
const explain = (label, ...texts) =>
  `<details class="explain"><summary>${t(label)}</summary>${texts.map((x) => `<p>${x}</p>`).join('')}</details>`;
const openingLabel = (x) => `${openingName(x.name)} ${t('with.' + x.color)}`;
const ratingGapText = x => t('ux.ratingGap', { score: pct(x.score), n: num(x.n), gap: points(x.gap) });
const VERDICT_TONE = { weak: 'negative', maybeWeak: 'negative', strong: 'positive', maybeStrong: 'positive' };
const LOW_SAMPLE = 10;

function highlight(title, value, text, ...details) {
  return `<article class="card highlight"><h3>${t(title)}</h3><strong>${esc(value)}</strong><p>${esc(text)}</p>${details.length ? explain('common.how', ...details) : ''}</article>`;
}

function openingHighlight(openings, side) {
  const title = side === 'strong' ? 'high.strongest' : 'high.weakest';
  const rank = (x) => (x.verdict === side ? 0 : 1);
  const found = openings
    .filter((x) => x.verdict === side || x.verdict === 'maybe' + side[0].toUpperCase() + side.slice(1))
    .sort((a, b) => rank(a) - rank(b) || Math.abs(b.gap) - Math.abs(a.gap))[0];
  if (!found) {
    const enough = openings.some((x) => x.n >= LOW_SAMPLE);
    return highlight(title, t(enough ? 'high.noneValue' : 'high.fewValue'), t(enough ? 'high.noneOpening' : 'high.fewOpening'), t('openings.method'));
  }
  return highlight(
    title,
    openingLabel(found),
    found.baseline === 'rating' ? ratingGapText(found) + (found.verdict === side ? '' : ' ' + t('tag.maybe')) : t(found.verdict === side ? `high.${side}.text` : 'high.preliminary.text', {
      gap: points(found.gap),
      n: num(found.n),
      score: pct(found.score),
    }),
    t('openings.method'),
  );
}

function speedHighlight(rows) {
  const tested = rows.filter((x) => x.low != null);
  if (tested.length < 2) return highlight('high.speed', t('high.fewValue'), t('high.speed.few'));
  const worst = [...tested].sort((a, b) => a.vsExpected - b.vsExpected)[0];
  // The lowest of several good results is not a weak spot.
  if (!(worst.vsExpected < 0)) return highlight('high.speed', t('high.speed.evenValue'), t('high.speed.even'), esc(tested.map((x) => `${speedName(x.speed)}: ${points(x.vsExpected)} (${num(x.n)})`).join('; ')), t('high.speed.method'));
  const list = tested.map((x) => `${speedName(x.speed)}: ${points(x.vsExpected)} (${num(x.n)})`).join('; ');
  return highlight(
    'high.speed',
    speedName(worst.speed),
    t(worst.high < 0 ? 'high.speed.below' : 'high.speed.chance', { gap: points(worst.vsExpected), n: num(worst.n) }),
    esc(list),
    t('high.speed.method'),
  );
}

// The first block of Overview. A saved example has no such data, so it explains the app instead.
function highlightsHTML(r) {
  if (!state.dataset || !r.speedSummary)
    return `<article class="card intro gap-bottom"><h3>${t('intro.title')}</h3><p>${t('intro.text')}</p></article>`;
  const openings = r.openings || [];
  const style = r.style?.key || 'decision';
  return `<div class="highlights">${openingHighlight(openings, 'strong')}${openingHighlight(openings, 'weak')}${highlight(
    'high.losses',
    t('tilt.value.' + r.tilt.verdict),
    t('tilt.text.' + r.tilt.verdict),
    t('tilt.method', { n: r.tilt.minGames }),
  )}${highlight('high.style', t('style.' + style), t(`style.${style}.text`), t('overview.styleSub'))}${speedHighlight(r.speedSummary)}</div>`;
}

const smallTable = (head, rows) =>
  `<div class="table-wrap"><table class="compact"><thead><tr>${head.map((k) => `<th>${t(k)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
const statRow = (label, value) => `<div class="mini-row"><span class="label">${t(label)}</span><strong>${value}</strong></div>`;

function tiltCard(r) {
  const tilt = r.tilt;
  if (!tilt) return '';
  const rows = tilt.rows
    .map(
      (x) =>
        `<tr><td>${t('tilt.after.' + x.key)}</td><td>${num(x.n)}</td><td${x.n < LOW_SAMPLE ? ' class="muted"' : ''}>${pct(x.score)}</td><td>${points(x.gap)}</td><td>${t('tilt.row.' + x.verdict)}</td></tr>`,
    )
    .join('');
  return `<article class="card gap-bottom"><h3>${t('tilt.title')}</h3><p class="insight-line"><strong>${t('tilt.value.' + tilt.verdict)}</strong> ${t('tilt.text.' + tilt.verdict)}</p>${smallTable(['tilt.situation', 'time.games', 'record.score', 'tilt.gap', 'openings.verdict'], rows)}<p class="table-note">${t('tilt.baseline', { n: tilt.baselineN, score: pct(tilt.baselineScore) })}</p>${explain('common.how', t('tilt.method', { n: tilt.minGames }), t('time.howToReadText'))}</article>`;
}

function sessionCard(r) {
  const s = r.sessionStats;
  if (!s) return '';
  const rows = s.positions
    .map(
      (x) =>
        `<tr${x.n < LOW_SAMPLE ? ' class="muted"' : ''}><td>${t('session.' + x.key)}</td><td>${num(x.n)}</td><td>${pct(x.score)}</td><td>${points(x.vsExpected)}</td><td>${x.ratingPerGame == null ? '—' : signed(Math.round(x.ratingPerGame * 10) / 10)}</td></tr>`,
    )
    .join('');
  const body = !s.n
    ? `<p class="muted">${t('session.noTimes')}</p>`
    : `<div class="mini-list">${statRow('session.count', num(s.n))}${statRow('session.median', num(s.medianGames))}${statRow('session.longest', num(s.longestGames))}${statRow('session.change', s.avgRatingChange == null ? '—' : signed(Math.round(s.avgRatingChange * 10) / 10))}${statRow('session.positive', pct(s.positiveShare))}${statRow('session.winStreak', num(s.winStreak))}${statRow('session.lossStreak', num(s.lossStreak))}</div>${smallTable(['session.position', 'time.games', 'record.score', 'record.vsExpected', 'session.rating'], rows)}`;
  return `<article class="card"><h3>${t('session.title')}</h3><p class="card-sub">${t('time.sessionSub')}</p>${body}${explain('common.how', t('session.method'))}</article>`;
}

function clockCard(r) {
  const c = r.clock;
  if (!c) return '';
  const head = `<article class="card"><h3>${t('time.management')}</h3>`;
  if (!c.n) return `${head}<p class="muted">${t('clock.unavailable')}</p></article>`;
  const seconds = (v) => (v == null ? '—' : t('common.seconds', { n: num(Math.round(v * 10) / 10) }));
  const median = r.timeManagement?.medianSecondsLeft;
  const stages = c.stages
    .map((x) => `<tr><td>${t('clock.stage.' + x.key)}</td><td>${num(x.moves)}</td><td>${seconds(x.secondsPerMove)}</td><td>${pct(x.share)}</td></tr>`)
    .join('');
  const controls = c.controls
    .map((x) => `<tr${x.n < LOW_SAMPLE ? ' class="muted"' : ''}><td>${esc(x.key)}</td><td>${num(x.n)}</td><td>${pct(x.score)}</td><td>${points(x.vsExpected)}</td><td>${pct(x.timeoutShare)}</td></tr>`)
    .join('');
  return `${head}<div class="mini-list">${statRow('time.clockGames', `${num(c.n)} / ${num(c.games)}`)}${statRow('clock.avgLeft', seconds(c.avgSecondsLeft))}${statRow('time.medianLeft', seconds(median))}${statRow('clock.shareLeft', pct(c.avgShareLeft))}${statRow('clock.timeoutLosses', pct(c.timeoutLossShare))}${statRow('time.trouble', pct(r.timeManagement?.pressureRate))}</div>
    <h4>${t('clock.stages')}</h4>${smallTable(['clock.stage', 'clock.moves', 'clock.perMove', 'clock.timeShare'], stages)}
    ${controls ? `<h4>${t('clock.controls')}</h4>${smallTable(['clock.control', 'time.games', 'record.score', 'record.vsExpected', 'clock.onTime'], controls)}` : ''}
    ${explain('common.how', t('time.managementSub'), t('clock.method'))}</article>`;
}

function sharesCard(r) {
  if (!r.openingShares) return '';
  const column = (color) => {
    const data = r.openingShares[color];
    const rows = data.rows
      .map(
        (x) =>
          `<div class="mini-row"><span class="label">${esc(x.name ? openingName(x.name) : t('openings.other'))}</span><span class="bar"><i style="width:${x.share * 100}%"></i></span><strong>${pct(x.share)}</strong><span class="muted">${num(x.n)}</span></div>`,
      )
      .join('');
    return `<div><h4>${t('color.' + color)} · ${gameCount(data.n)}</h4><div class="mini-list shares">${rows || `<p class="muted">${t('common.noData')}</p>`}</div></div>`;
  };
  return `<article class="card gap-bottom"><h3>${t('openings.shares')}</h3><div class="share-grid">${column('white')}${column('black')}</div></article>`;
}
