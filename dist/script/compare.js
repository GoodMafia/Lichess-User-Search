// Compare Report: one page about two players. Observed results, style and
// openings come from the same number of latest games; the forecast is a model
// and sits in its own section. Simple and Advanced share the report, Advanced
// adds every number.
const STYLE_KEYS = ['aggression', 'tactical', 'diversity', 'longGames', 'endgameReach'];
const COMPARE_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

// The control used for the headline ratings: the chosen one, else the one both played most.
function headlineSpeed(a, b, speed) {
  const weight = (s) => Math.min(a.speeds[s]?.n || 0, b.speeds[s]?.n || 0);
  const shared = COMPARE_SPEEDS.filter((s) => a.ratings[s] && b.ratings[s]).sort((x, y) => weight(y) - weight(x));
  return shared.includes(speed) ? speed : shared[0] || '';
}

const styleValue = (d, key) => (d?.enough ? (d.metrics.find((m) => m.key === key)?.value ?? null) : null);

// The largest gap between the two repertoires, with both samples large enough.
function openingGap(a, b) {
  let best = null;
  for (const color of ['white', 'black']) {
    const size = (p) => (p.openings[color][0] ? p.openings[color][0].n / p.openings[color][0].share : 0);
    if (size(a) < 20 || size(b) < 20) continue;
    for (const [p, other] of [[a, b], [b, a]])
      for (const o of p.openings[color].slice(0, 2)) {
        const theirs = other.openings[color].find((x) => x.name === o.name);
        // Outside the other top five the share is below their fifth opening.
        const ceiling = theirs ? theirs.share : other.openings[color].length < 5 ? 0 : other.openings[color][4].share;
        const gap = o.share - ceiling;
        if (gap >= 0.15 && (!best || gap > best.gap)) best = { gap, color, name: o.name, p, other, share: o.share, theirs: theirs?.share ?? null };
      }
  }
  return best;
}

// Up to three differences the loaded games support. Nothing is added to reach three.
// Each has a sentence (detailed view, PNG) and two numbers with their share of the bar.
function compareFindings(data, dna) {
  const { a, b } = data,
    enough = data.sampleSize >= SMALL_SAMPLE,
    out = [];
  const add = (label, text, title, left, right) => out.push({ label, text, title, left, right });
  const gaps = (dna && enough ? STYLE_KEYS : [])
    .map((key) => ({ key, x: styleValue(dna[0], key), y: styleValue(dna[1], key) }))
    .filter((g) => g.x != null && g.y != null && Math.abs(g.x - g.y) >= 15)
    .sort((p, q) => Math.abs(q.x - q.y) - Math.abs(p.x - p.y));
  const style = (g) => {
    const [hi, lo, high, low] = g.x > g.y ? [a, b, g.x, g.y] : [b, a, g.y, g.x];
    add(
      t('report.find.style'),
      t('report.find.styleText', { metric: t('metric.' + g.key), name: hi.username, high: num(Math.round(high)), other: lo.username, low: num(Math.round(low)) }),
      t('metric.' + g.key),
      [num(Math.round(g.x)), g.x / 100],
      [num(Math.round(g.y)), g.y / 100],
    );
  };
  if (gaps[0]) style(gaps[0]);
  const o = enough && openingGap(a, b);
  if (o) {
    const own = [pct(o.share), o.share],
      theirs = o.theirs == null ? [t('diff.rare'), 0] : [pct(o.theirs), o.theirs];
    add(
      t('report.find.opening'),
      t(o.theirs == null ? 'report.find.openingOnly' : 'report.find.openingText', { name: o.p.username, opening: openingName(o.name), color: t('report.as.' + o.color), share: pct(o.share), other: o.other.username, theirs: pct(o.theirs ?? 0) }),
      t('diff.' + o.color, { name: openingName(o.name) }),
      o.p === a ? own : theirs,
      o.p === a ? theirs : own,
    );
  }
  // The rating gap is already the headline of the report, so it is not repeated here.
  if (enough && a.record.low != null && b.record.low != null && (a.record.low > b.record.high || b.record.low > a.record.high)) {
    const [hi, lo] = a.record.winRate > b.record.winRate ? [a, b] : [b, a];
    add(
      t('report.find.results'),
      t('report.find.resultsText', { name: hi.username, high: pct(hi.record.winRate), other: lo.username, low: pct(lo.record.winRate) }),
      t('diff.wins'),
      [pct(a.record.winRate), a.record.winRate],
      [pct(b.record.winRate), b.record.winRate],
    );
  }
  const [x, y] = [a.gamesPerActiveDay, b.gamesPerActiveDay];
  if (x && y && Math.max(x, y) / Math.min(x, y) >= 1.5) {
    const [hi, lo] = x > y ? [a, b] : [b, a],
      one = (v) => num(Math.round(v * 10) / 10);
    add(
      t('report.find.activity'),
      t('report.find.activityText', { name: hi.username, high: one(hi.gamesPerActiveDay), other: lo.username, low: one(lo.gamesPerActiveDay) }),
      t('diff.perDay'),
      [one(x), x / Math.max(x, y)],
      [one(y), y / Math.max(x, y)],
    );
  }
  for (const g of gaps.slice(1)) if (out.length < 3) style(g);
  return out.slice(0, 3);
}

// One measure, two bars: gold for the first player, blue for the second.
const twin = (title, left, right) => {
  const line = (side, [text, share]) =>
    `<div class="twin-line twin-${side}"><span aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, share * 100))}%"></i></span><strong>${esc(text)}</strong></div>`;
  return `<div class="twin"><h4>${esc(title)}</h4>${line('a', left)}${line('b', right)}</div>`;
};

function compareSummary(data, speed) {
  const { a, b } = data;
  if (data.sampleSize < SMALL_SAMPLE) return t('report.summary.small', { n: data.sampleSize });
  const s = headlineSpeed(a, b, speed);
  if (!s) return t('report.summary.noShared');
  const gap = Math.abs(a.ratings[s].end - b.ratings[s].end);
  const hi = a.ratings[s].end >= b.ratings[s].end ? a : b;
  return t(gap < 50 ? 'report.summary.close' : 'report.summary.ahead', { speed: speedName(s), name: hi.username, gap: num(gap) });
}

const who = (side, name) => `<span class="who who-${side}"><i aria-hidden="true"></i><span>${esc(breakable(name))}</span></span>`;
// One measure, both players: left value, its name, right value.
const faceRows = (rows) =>
  `<div class="table-wrap"><table class="versus"><thead><tr><th scope="col">${who('a', rows.names[0])}</th><th scope="col"><span class="sr-only">${t('compare.metric')}</span></th><th scope="col">${who('b', rows.names[1])}</th></tr></thead><tbody>${rows.items.map(([x, label, y]) => `<tr><td>${esc(x)}</td><th scope="row">${esc(label)}</th><td>${esc(y)}</td></tr>`).join('')}</tbody></table></div>`;

// Five style metrics as pairs of bars on the same 0–100 scale.
function styleChart(names, dna) {
  const cell = (v) => [v == null ? '—' : num(Math.round(v)), (v ?? 0) / 100];
  const arch = (d) => (d.enough && d.archetype ? t('archetype.' + d.archetype.key) : t('common.na'));
  return `<div class="archetypes">${[0, 1].map((i) => `<div class="side-${i ? 'b' : 'a'}">${who(i ? 'b' : 'a', names[i])}<strong>${esc(arch(dna[i]))}</strong></div>`).join('')}</div><div class="twins">${STYLE_KEYS.map((key) => twin(t('metric.' + key), cell(styleValue(dna[0], key)), cell(styleValue(dna[1], key)))).join('')}</div><p class="table-note">${t('simple.styleNotStrength')}</p>`;
}

function openingChart(a, b, color) {
  const names = [...new Set([...a.openings[color], ...b.openings[color]].map((o) => o.name))];
  const share = (p, name) => p.openings[color].find((o) => o.name === name)?.share ?? null;
  names.sort((x, y) => Math.max(share(a, y) || 0, share(b, y) || 0) - Math.max(share(a, x) || 0, share(b, x) || 0));
  if (!names.length) return `<p class="muted">${t('compare.noOpenings')}</p>`;
  const side = (cls, p, v) =>
    `<span class="wing wing-${cls}"><em>${v == null ? (p.openings[color].length ? t('report.openings.below') : '—') : pct(v)}</em><span aria-hidden="true"><i style="width:${(v || 0) * 100}%"></i></span></span>`;
  return names
    .slice(0, 6)
    .map((name) => `<div class="butterfly">${side('a', a, share(a, name))}<span class="fly-name">${esc(openingName(name))}</span>${side('b', b, share(b, name))}</div>`)
    .join('');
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

const COMPARE_SECTIONS = ['overview', 'style', 'results', 'openings', 'forecast', 'details'];

function drawReport({ data, table, speed, games, datasets }) {
  const { a, b } = data,
    slot = $('#comparison');
  if (!data.sampleSize) {
    slot.innerHTML = `<div id="matchup"></div><div class="card empty gap">${t('compare.none')}</div>`;
    drawMatchup($('#matchup'), data.matchup, speed);
    return;
  }
  const names = [a.username, b.username],
    headline = headlineSpeed(a, b, speed),
    speedLabel = speed ? speedName(speed) : t('speed.all.inline'),
    shared = COMPARE_SPEEDS.filter((s) => a.ratings[s] && b.ratings[s]),
    gap = shared.some((s) => Math.abs(a.ratings[s].end - b.ratings[s].end) >= 200),
    fromFile = state.dataset.origin === 'file';
  const player = (p, side) =>
    `<div class="duel-player side-${side}"><h3 class="duel-name">${esc(breakable(p.username))}</h3>${headline ? `<strong class="duel-rating">${num(p.ratings[headline].end)}</strong><span class="duel-note">${esc(isSimple() ? speedName(headline) : t('report.rating', { speed: speedName(headline) }))}</span>` : ''}</div>`;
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
  const key = a.username.toLowerCase();
  const score = table?.users && Object.entries(table.users);
  const allTime = score && table.nbGames ? score.find(([n]) => n === key)?.[1] : null;
  const other = score && score.find(([n]) => n !== key)?.[1];
  const total = !table ? t('compare.allTimeUnavailable') : allTime == null ? t('compare.noMeetings') : `${num(allTime)} : ${num(other)}`;
  const h = data.headToHead;
  const section = (id, title, sub, body) =>
    `<section class="report-section" id="cmp-${id}" aria-labelledby="cmp-${id}-title"><h3 id="cmp-${id}-title" tabindex="-1">${title}</h3>${sub ? `<p class="card-sub">${sub}</p>` : ''}${body}</section>`;

  const small = data.sampleSize < SMALL_SAMPLE;
  // One action to send the comparison, one to save it as a picture.
  const actions = `<div class="duel-actions">${fromFile ? '' : `<div class="link-box"><button type="button" class="primary" data-link="copy">${t('link.copy')}</button><div class="link-status" role="status"></div></div>`}${shareButtons('secondary', false)}</div>`;
  const duel = `<article class="card duel">
      <p class="duel-context">${esc(t('report.context', { count: data.sampleSize, speed: speedLabel }))}</p>
      <div class="duel-players">${player(a, 'a')}<span class="duel-vs" aria-hidden="true">VS</span>${player(b, 'b')}</div>
      ${isSimple() ? '' : `<p class="duel-summary">${esc(compareSummary(data, speed))}</p>`}
      <div class="findings${isSimple() ? ' diffs' : ''}" id="findings" aria-live="polite"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></div>
      ${actions}
    </article>`;
  // Without this line the percentages above could be misread.
  const warning = small ? t('compare.small', { n: data.sampleSize }) : gap ? t(isSimple() ? 'compare.gapShort' : 'compare.gap') : '';
  const warned = warning ? `<p class="notice${small ? ' warn' : ''} gap">${warning}</p>` : '';
  slot.innerHTML = isSimple()
    ? `${duel}${warned}<details class="card fold gap"><summary>${t('matchup.title')}</summary><div id="matchup"></div></details><div class="more-row">${goButton('compare:advanced', 'simple.compareMore')}</div>`
    : `${duel}${warned}
    <div class="report-nav" role="group" aria-label="${esc(t('report.nav'))}">${COMPARE_SECTIONS.map((id) => `<button type="button" data-jump="${id}">${t('report.' + id)}</button>`).join('')}</div>
    ${section('overview', t('report.overview'), '', faceRows({ names, items: overview }) + `<p class="meetings">${esc(t('report.meetings', { n: num(h.n) }))}${h.n ? ' ' + esc(t('simple.meetings', { name: a.username, wins: h.wins, draws: h.draws, losses: h.losses })) : ''}${allTime == null ? '' : ' ' + esc(t('report.allTime', { score: total }))}</p>`)}
    ${section('style', t('report.style'), t('report.style.sub'), `<div id="compare-dna"><p class="muted"><span class="spinner"></span> ${t('common.calculating')}</p></div>`)}
    ${section('results', t('report.results'), t('report.results.sub'), speedTable(a, b))}
    ${section('openings', t('report.openings'), t('report.openings.sub'), ['white', 'black'].map((c) => `<h4>${t('report.as.' + c)}</h4><div class="butterfly head">${who('a', a.username)}<span></span>${who('b', b.username)}</div>${openingChart(a, b, c)}`).join(''))}
    ${section('forecast', t('report.forecast'), t('report.forecast.sub'), '<div id="matchup"></div>')}
    ${section('details', t('report.details'), '', faceRows({ names, items: details }) + `<p class="meetings">${esc(t('compare.allTime'))}: <strong>${total}</strong></p><p class="table-note">${t('compare.note')}</p><p class="table-note">${t('report.method')}</p>`)}`;

  drawMatchup($('#matchup'), data.matchup, speed);
  if (!fromFile) bindLinkBox(slot.querySelector('.duel-actions'), buildLink({ compare: names, speed, games }), names.join(' vs '));
  slot.querySelectorAll('[data-jump]').forEach((button) => {
    button.onclick = () => {
      const target = document.getElementById(`cmp-${button.dataset.jump}-title`);
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.focus({ preventScroll: true });
    };
  });
  bindSimple(slot);

  // The PNG reads this object when a button is pressed, so style numbers are on it once they arrive.
  const spec = { duel: true, kicker: t('compare.kicker'), names, rating: headline ? [num(a.ratings[headline].end), num(b.ratings[headline].end)] : ['', ''], ratingLabel: headline ? t('report.rating', { speed: speedName(headline) }) : t('report.noRating'), subtitle: t('compare.cardSubtitle', { count: data.sampleSize, speed: speedLabel }), rows: overview.slice(shared.length + 1, shared.length + 3), style: [], findings: [], top: ['white', 'black'].map((c) => [a.openings[c][0], t('report.top.' + c), b.openings[c][0]].map((x) => (typeof x === 'object' || !x ? (x ? `${openingName(x.name)} · ${pct(x.share)}` : '—') : x))), note: (data.sampleSize < SMALL_SAMPLE ? t('compare.small', { n: data.sampleSize }) + ' ' : '') + t('compare.and', { a: date(a.from), b: date(a.to), c: date(b.from), d: date(b.to) }) };
  const showFindings = (dna) => {
    const found = compareFindings(data, dna);
    spec.findings = found;
    // With a small sample the warning already says why there is nothing to list.
    $('#findings').hidden = !found.length && small;
    const other = found.filter((f) => f.label !== t('report.find.style')),
      extra = other.length ? `<div class="twins others">${other.map((f) => twin(f.title, f.left, f.right)).join('')}</div>` : '';
    $('#findings').innerHTML = !found.length && !(isSimple() && dna.some((d) => d.enough))
      ? `<p class="muted">${t('diff.none')}</p>`
      : isSimple()
        ? styleChart(names, dna) + extra
        : found.filter((f, i) => found.findIndex((g) => g.label === f.label) === i).map((f) => `<div><span>${esc(f.label)}</span><p>${esc(f.text)}</p></div>`).join('');
  };
  bindShare(slot.querySelector('.duel'), spec, `compare-${a.username}-${b.username}.png`);
  const target = $('#compare-dna');
  Promise.all(datasets.map((d) => report('dna', d, { window: data.sampleSize || 1, speed: speed || null })))
    .then((dna) => {
      if (!slot.isConnected || !$('#findings')) return;
      if (target) target.innerHTML = styleChart(names, dna);
      spec.style = STYLE_KEYS.map((k) => [t('metric.' + k), styleValue(dna[0], k), styleValue(dna[1], k)]);
      showFindings(dna);
    })
    .catch((error) => ($('#findings').textContent = errorText(error)));
}
