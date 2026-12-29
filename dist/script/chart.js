// Rating history. One time control at a time (the report is already filtered).
// The horizontal axis counts games: every loaded game is one equal step and one real
// rating, joined by one unbroken line. Nothing is averaged, smoothed or added. Dates
// are not placed on this axis, because it does not measure time; they are in the tooltip.
const CHART_RANGES = [100, 300];

function chartPoints(history) {
  return (history || [])
    .filter((x) => Number.isFinite(x.rating) && Number.isFinite(x.date) && x.date > 0)
    .sort((a, b) => a.date - b.date);
}

function chartModel(history) {
  const games = chartPoints(history);
  if (!games.length) return null;
  const points = games.map((g, i) => ({
    ...g,
    i,
    x: games.length === 1 ? 50 : (i / (games.length - 1)) * 100,
    diff: g.rating - (g.before ?? games[i - 1]?.rating ?? g.rating),
  }));
  const ratings = games.map((g) => g.rating),
    low = Math.min(...ratings),
    high = Math.max(...ratings),
    range = Math.max(40, (high - low) * 1.16),
    step = [10, 20, 25, 50, 100, 200, 250, 500].find((s) => range / s <= 5) || 500,
    lo = Math.floor(((low + high) / 2 - range / 2) / step) * step,
    hi = Math.ceil(((low + high) / 2 + range / 2) / step) * step;
  return { games, points, low, high, lo, hi, step, x: (p) => p.x, y: (v) => ((hi - v) / (hi - lo)) * 100 };
}

// The chosen period, or everything when fewer games are loaded. The choice itself
// is kept: another time control may have enough games for it.
const chartRangeFor = (total) => (state.chartRange && total > state.chartRange ? state.chartRange : 0);
const chartSlice = (history) => {
  const all = chartPoints(history),
    range = chartRangeFor(all.length);
  return range ? all.slice(-range) : all;
};

// Round game numbers under the axis; the first and the last game are always named.
function chartTicks(n, most) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500].find((s) => n / s <= most) || 5000;
  const ticks = [1];
  for (let k = step; k < n - step * 0.45; k += step) if (k > step * 0.45 + 1) ticks.push(k);
  if (n > 1) ticks.push(n);
  return ticks;
}

const chartNarrow = () => window.matchMedia('(max-width:640px)').matches;

function chartHTML(history) {
  const m = chartModel(history);
  if (!m) return `<p class="empty">${t('chart.empty')}</p>`;
  if (m.points.length === 1) return `<p class="empty"><strong>${num(m.points[0].rating)}</strong>${t('chart.one')}</p>`;
  const { y } = m;
  let grid = '',
    labels = '';
  for (let v = m.lo; v <= m.hi; v += m.step) {
    grid += `<line class="gridline" x1="0" x2="100" y1="${y(v)}" y2="${y(v)}"/>`;
    labels += `<span class="chart-y" style="top:${y(v)}%">${num(v)}</span>`;
  }
  const line = `<path class="chart-line" d="M${m.points.map((p) => `${p.x.toFixed(2)},${y(p.rating).toFixed(2)}`).join(' L')}"/>`;
  labels += chartTicks(m.points.length, chartNarrow() ? 3 : 6)
    .map((k) => `<span class="chart-x${k === 1 ? ' start' : k === m.points.length ? ' end' : ''}" style="left:${m.points[k - 1].x}%">${num(k)}</span>`)
    .join('');
  const change = m.points.at(-1).rating - (m.games[0].before ?? m.games[0].rating);
  const fact = (label, value, cls = '') => `<div><span>${esc(label)}</span><strong class="${cls}">${value}</strong></div>`;
  // Wins above the line, losses below it: one mark per game, on the same axis as the rating.
  let strip = '';
  if (m.points.every((p) => p.result)) {
    const width = Math.min(1.2, (100 / m.points.length) * 0.72);
    const marks = m.points.map((p) => {
      const [y0, h] = p.result === 'win' ? [0, 10] : p.result === 'loss' ? [12, 10] : [9.5, 3];
      return `<rect class="${p.result}" x="${Math.max(0, Math.min(100 - width, p.x - width / 2)).toFixed(3)}" y="${y0}" width="${width.toFixed(3)}" height="${h}"/>`;
    }).join('');
    strip = `<div class="chart-strip"><svg viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true">${marks}</svg><span id="strip-at" hidden></span></div>`;
  }
  return `<div class="chart-facts">${fact(t('chart.change'), signed(change), change > 0 ? 'positive' : change < 0 ? 'negative' : '')}${fact(t('chart.high'), num(m.high))}${fact(t('chart.low'), num(m.low))}</div>
    <div class="chart-wrap" tabindex="0" role="slider" aria-label="${esc(t('chart.keys'))}" aria-valuemin="1" aria-valuemax="${m.points.length}" aria-valuenow="${m.points.length}"><div class="chart-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${esc(t('chart.label'))}">${grid}${line}<line class="chart-guide" id="chart-guide" y1="0" y2="100" hidden/></svg>${labels}<span class="chart-marker" id="chart-marker"></span><div class="chart-tip" id="chart-tooltip" hidden></div></div></div>
    ${strip}<p class="chart-axis">${esc(t('chart.axis', { from: date(m.games[0].date), to: date(m.games.at(-1).date) }))}${strip ? ` <span class="strip-key">${esc(t('chart.strip'))}</span>` : ''}</p>`;
}

// ``brief``: the line alone, for Overview; periods and dates are chosen in Rating.
function chartCard(r, brief = false) {
  const total = chartPoints(r.history).length,
    range = chartRangeFor(total);
  const choices = [...CHART_RANGES.filter((n) => total > n).map((n) => [n, esc(t('chart.last', { n }))]), [0, `<span class="full">${esc(t('chart.all', { n: num(total) }))}</span><span class="short">${esc(t('chart.allShort', { n: num(total) }))}</span>`]];
  const control =
    choices.length > 1 && !brief
      ? `<div class="seg" role="group" aria-label="${esc(t('chart.period'))}">${choices
          .map(([v, label]) => `<button type="button" data-range="${v}" aria-pressed="${range === v}">${label}</button>`)
          .join('')}</div>`
      : '';
  // Say why a period cannot be chosen, and offer the way out when there is one.
  const short = !brief && total > 1 && CHART_RANGES.find((n) => total <= n);
  const more = isLive(state.dataset) && state.dataset.truncated && state.dataset.requested < 5000 ? (state.dataset.requested < 1000 ? 1000 : 5000) : 0;
  const note = short
    ? `<p class="chart-short">${esc(t('chart.few', { n: total }))}${more ? ` <button type="button" class="text-button" data-more="${more}">${esc(t('chart.more', { n: more }))}</button>` : ''}</p>`
    : '';
  return `<article class="card rating-card${brief ? ' brief' : ''}"><div class="card-head"><div><h3>${t('chart.title')}</h3><p class="card-sub">${esc(speedName(state.speed))}</p></div>${control}</div>${note}<div id="chart-body">${chartHTML(chartSlice(r.history))}</div></article>`;
}

function setupChart(history) {
  const m = chartModel(history),
    wrap = document.querySelector('.chart-wrap');
  if (!wrap || !m) return;
  const { points } = m,
    guide = $('#chart-guide'),
    marker = $('#chart-marker'),
    tip = $('#chart-tooltip'),
    plot = wrap.querySelector('.chart-plot'),
    at = $('#strip-at');
  let index = points.length - 1,
    pinned = false;
  const hide = () => {
    pinned = false;
    tip.hidden = true;
    guide.setAttribute('hidden', '');
    if (at) at.hidden = true;
    place(points.length - 1);
  };
  function place(i) {
    index = Math.max(0, Math.min(points.length - 1, i));
    const p = points[index],
      extra = p.diff ? ` (${signed(p.diff)})` : '';
    marker.style.left = `${p.x}%`;
    marker.style.top = `${m.y(p.rating)}%`;
    wrap.setAttribute('aria-valuenow', index + 1);
    wrap.setAttribute('aria-valuetext', t('chart.point', { date: date(p.date), rating: num(p.rating), i: index + 1, n: points.length }) + extra);
    return p;
  }
  function show(i) {
    const p = place(i);
    guide.removeAttribute('hidden');
    guide.setAttribute('x1', p.x);
    guide.setAttribute('x2', p.x);
    if (at) {
      at.hidden = false;
      at.style.left = `${p.x}%`;
    }
    tip.hidden = false;
    tip.classList.toggle('pinned', pinned);
    tip.innerHTML = `<strong>${num(p.rating)}</strong>${p.diff ? ` <b class="${p.diff > 0 ? 'positive' : 'negative'}">${signed(p.diff)}</b>` : ''}<span>${esc(date(p.date))}${p.result ? ` · ${esc(t('result.' + p.result))}` : ''}</span><span>${esc(t('chart.game', { i: index + 1, n: points.length }))}</span>${pinned && p.id ? `<a href="${gameUrl(p.id)}" target="_blank" rel="noopener noreferrer">${t('chart.open')}</a>` : ''}`;
    // Beside the point, on the side with more room, never over the selected point.
    const w = plot.clientWidth,
      h = plot.clientHeight,
      left = (p.x / 100) * w,
      right = left + 14 + tip.offsetWidth <= w;
    tip.style.left = `${right ? left + 14 : Math.max(0, left - 14 - tip.offsetWidth)}px`;
    tip.style.top = `${Math.max(0, Math.min(h - tip.offsetHeight, (m.y(p.rating) / 100) * h - tip.offsetHeight / 2))}px`;
  }
  const nearest = (e) => {
    const rect = plot.getBoundingClientRect(),
      at = ((e.clientX - rect.left) / rect.width) * 100;
    let best = 0;
    points.forEach((p, i) => Math.abs(p.x - at) < Math.abs(points[best].x - at) && (best = i));
    return best;
  };
  wrap.addEventListener('pointermove', (e) => !tip.contains(e.target) && !pinned && show(nearest(e)));
  wrap.addEventListener('pointerleave', () => !pinned && document.activeElement !== wrap && hide());
  wrap.addEventListener('click', (e) => {
    if (tip.contains(e.target)) return;
    const i = nearest(e);
    pinned = !(pinned && i === index);
    show(i);
  });
  wrap.addEventListener('blur', () => setTimeout(() => !wrap.contains(document.activeElement) && hide()));
  wrap.addEventListener('keydown', (e) => {
    if (e.target !== wrap) return;
    if (e.key === 'Escape') return hide();
    const jump = Math.max(1, Math.round(points.length / 10));
    const next = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, PageUp: index + jump, PageDown: index - jump, Home: 0, End: points.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    pinned = true;
    show(next);
  });
  place(index);
}

// Changing the period redraws the chart alone, from data already in the report.
function bindChart(r) {
  const draw = () => {
    $('#chart-body').innerHTML = chartHTML(chartSlice(r.history));
    setupChart(chartSlice(r.history));
  };
  setupChart(chartSlice(r.history));
  document.querySelectorAll('[data-range]').forEach((button) => {
    button.onclick = () => {
      state.chartRange = Number(button.dataset.range);
      document.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      draw();
    };
  });
  const more = document.querySelector('[data-more]');
  if (more) more.onclick = () => runSearch(state.dataset.username, state.dataset.sourceSpeed, Number(more.dataset.more));
}
