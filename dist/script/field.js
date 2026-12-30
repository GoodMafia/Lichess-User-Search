// The field: every game is one square. The same squares are laid out by month, opening,
// hour and so on, and in Chess DNA they build the player's piece. Nothing is sampled or
// averaged here: the number of squares is the number of games.

const RESULT_KEYS = ['win', 'draw', 'loss'];
const DAY_MS = 86_400_000;

// ---- Data ------------------------------------------------------------------

const fieldCache = new WeakMap();
// Rows of the engine (analytics.field_rows) as objects, oldest first.
function fieldGames(source) {
  if (!source?.rows) return null;
  if (!fieldCache.has(source))
    fieldCache.set(
      source,
      source.rows.map(([id, start, result, color, opening, opponent, opponentRating, rating, moves, ending, precise], i) => ({
        id, key: id || `n${i}`, start, result, color, opening: source.openings[opening] || '', line: source.lines?.[opening], opponent, opponentRating, rating, moves, ending, precise,
      })),
    );
  return fieldCache.get(source);
}
// The saved example keeps the date, the rating and the result of each game.
const ratingGames = (history) => chartPoints(history).map((p) => ({ id: p.id, key: p.id, start: p.date, result: RESULT_KEYS.indexOf(p.result), rating: p.rating, precise: 1, brief: true }));

// ---- Layouts: which column a game belongs to --------------------------------

const FIELD_VIEWS = ['month', 'result', 'opponent', 'opening', 'moves', 'hour', 'weekday', 'ending', 'color'];
const TAB_FIELD = { overview: 'month', performance: 'opponent', openings: 'opening', time: 'hour', coach: 'ending', wrapped: 'weekday' };

function bucketed(games, keys, keyOf, label) {
  const groups = new Map(keys.map((k) => [k, []]));
  for (const g of games) groups.get(keyOf(g))?.push(g);
  return [...groups].map(([key, list]) => ({ key, label: label(key), games: list }));
}
const FIELD_GROUPS = {
  // Months while they fit, then quarters, then years. Gaps without games are left out.
  month(games) {
    const at = (g) => new Date(g.start);
    const scales = [
      [(d) => d.getFullYear() * 12 + d.getMonth(), (k) => new Date(Date.UTC(Math.floor(k / 12), k % 12, 15)).toLocaleDateString(locale(), { month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ г\.$/, '')],
      [(d) => d.getFullYear() * 4 + Math.floor(d.getMonth() / 3), (k) => t('field.quarter', { q: (k % 4) + 1, y: String(Math.floor(k / 4)).slice(2) })],
      [(d) => d.getFullYear(), String],
    ];
    for (const [keyOf, label] of scales) {
      const keys = [...new Set(games.map((g) => keyOf(at(g))))].sort((a, b) => a - b);
      if (keys.length <= 12 || keyOf === scales[2][0]) return Object.assign(bucketed(games, keys, (g) => keyOf(at(g)), label), { scale: ['month', 'quarter', 'year'][scales.findIndex((s) => s[0] === keyOf)] });
    }
  },
  result: (games) => bucketed(games, [0, 1, 2], (g) => g.result, (k) => t('field.result.' + RESULT_KEYS[k])),
  opponent: (games) =>
    bucketed(games, ['w2', 'w1', 'eq', 's1', 's2'], (g) => {
      if (g.rating == null || g.opponentRating == null) return null;
      const gap = g.opponentRating - g.rating;
      return gap < -200 ? 'w2' : gap < -50 ? 'w1' : gap <= 50 ? 'eq' : gap <= 200 ? 's1' : 's2';
    }, (k) => t('field.opponent.' + k)),
  opening(games) {
    const counts = new Map();
    for (const g of games) if (g.opening) counts.set(g.opening, (counts.get(g.opening) || 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name]) => name);
    const rest = games.some((g) => !top.includes(g.opening));
    const groups = bucketed(games, rest ? [...top, ''] : top, (g) => (top.includes(g.opening) ? g.opening : ''), (k) => (k ? openingName(k) : t('field.others')));
    // Under a name, the moves that it stands for.
    return groups.map((g) => ({ ...g, moves: g.key && g.games[0]?.line?.length ? moveText(g.games[0].line) : '' }));
  },
  moves: (games) =>
    bucketed(games, ['20', '30', '40', '60', '61'], (g) => (g.moves == null ? null : g.moves <= 20 ? '20' : g.moves <= 30 ? '30' : g.moves <= 40 ? '40' : g.moves <= 60 ? '60' : '61'), (k) => t('field.moves.' + k)),
  hour: (games) => bucketed(games, Array.from({ length: 24 }, (_, h) => h), (g) => (g.precise ? new Date(g.start).getHours() : null), (h) => String(h).padStart(2, '0')),
  weekday: (games) =>
    bucketed(games, [1, 2, 3, 4, 5, 6, 0], (g) => new Date(g.start).getDay(), (d) => new Date(Date.UTC(2024, 0, 7 + d)).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' })),
  ending: (games) =>
    // Wins and losses end in the same ways; the colour tells them apart.
    bucketed(games, ['mate', 'resign', 'time', 'draw', 'other'], (g) => g.ending, (k) => t('field.ending.' + k)).filter((g) => g.key !== 'other' || g.games.length),
  color: (games) => bucketed(games, [0, 1], (g) => g.color, (k) => t(k ? 'color.black' : 'color.white')),
};
// The title names the step that the games were really grouped by.
const monthScale = (games) => FIELD_GROUPS.month(games).scale;
const RATING_VIEWS = ['month', 'result', 'hour', 'weekday']; // what the saved example can show

// ---- The piece ---------------------------------------------------------------
// Turned like wood on a lathe: five beads from the crown to the foot, one per style
// trait, and the width of a bead is its score. The rest of the shape is the same for
// everyone, so two pieces differ only where two players do.

const PIECE_TRAITS = ['aggression', 'tactical', 'diversity', 'longGames', 'endgameReach'];
const PIECE_FOOT = 0.335; // half of the base, in heights of the piece
const beadRadius = (value) => 0.065 + (value / 100) * 0.235;

function pieceProfile(metrics) {
  const by = new Map((metrics || []).map((m) => [m.key, m.value]));
  const known = PIECE_TRAITS.filter((key) => by.get(key) != null);
  const top = 0.07, bottom = 0.9, step = (bottom - top) / Math.max(1, known.length);
  const levels = known.map((key, i) => ({ key, value: by.get(key), r: beadRadius(by.get(key)), y: top + step * (i + 0.5) }));
  const radius = (y) => {
    if (y < top) return Math.sqrt(Math.max(0, 1 - ((y - top * 0.55) / (top * 0.55)) ** 2)) * 0.045; // the finial
    if (y >= bottom) return y > 0.945 ? PIECE_FOOT : PIECE_FOOT - 0.045; // the base
    const i = Math.min(levels.length - 1, Math.floor((y - top) / step));
    if (i < 0) return 0.06;
    const bead = levels[i], off = Math.abs(y - bead.y) / (step / 2);
    const other = levels[y < bead.y ? i - 1 : i + 1];
    const neck = other ? Math.min(bead.r, other.r) * 0.52 : bead.r * (y < bead.y ? 0.35 : 0.8);
    return neck + (bead.r - neck) * Math.sqrt(Math.max(0, 1 - off * off));
  };
  return { levels, radius };
}
// Exactly ``n`` squares in the shape: the finest grid that they can fill; what is left
// over makes the base higher and the rows a little wider. More games therefore draw a sharper piece.
function pieceCells(metrics, n) {
  const { levels, radius } = pieceProfile(metrics);
  const halves = (rows) => Array.from({ length: rows }, (_, i) => Math.floor(radius((i + 0.5) / rows) * rows));
  const size = (list) => list.reduce((sum, half) => sum + half * 2 + 1, 0);
  let rows = 6;
  while (rows < 220 && size(halves(rows + 1)) <= n) rows++;
  const list = halves(rows);
  let left = Math.max(0, n - size(list));
  const foot = list.at(-1);
  for (; left >= foot * 2 + 1; left -= foot * 2 + 1) list.push(foot);
  // The rest is shared out in pairs, one on each side of a row, from the base upwards.
  const pairs = Math.floor(left / 2);
  for (let i = 0; i < pairs; i++) list[list.length - 1 - (i % list.length)]++;
  if (left % 2) list.unshift(0);
  const cells = [];
  list.forEach((half, row) => {
    for (let col = -half; col <= half && cells.length < n; col++) cells.push([col, row]);
  });
  return { cells, rows: list.length, scale: rows / list.length, half: Math.max(...list), levels };
}
// A still picture of the piece for places without a field.
function pieceSVG(metrics, n = 420, name = '') {
  const { cells, rows, half } = pieceCells(metrics, n);
  const d = cells.map(([x, y]) => `M${x + half} ${y}h.86v.86h-.86z`).join('');
  return `<svg class="piece ${name}" viewBox="0 0 ${half * 2 + 1} ${rows}" aria-hidden="true"><path d="${d}"/></svg>`;
}

// ---- Icons of the nine sections, drawn with the same squares ------------------------
const SECTION_ICONS = {
  overview: '......# ......# ..#...# ..#.#.# #.#.#.# #.#.#.# #.#.#.#',
  dna: '..###.. ..###.. ...#... ..###.. ...#... .#####. #######',
  performance: '......# ....### ....#.. ..###.. ..#.... ###.... #......',
  openings: '##..##. ##..##. ..##..# ..##..# ##..##. ##..##. ..##..#',
  time: '.#####. #..#..# #..#..# #..##.# #.....# #.....# .#####.',
  coach: '....... ......# .....## #...##. ##.##.. .###... ..#....',
  compare: '.#...#. ###.### .#...#. .#...#. ###.### ###.### .......',
  scout: '.###... #...#.. #...#.. #...#.. .####.. ....##. .....##',
  wrapped: '####### #.....# #..#..# #.###.# #..#..# #.....# #######',
};
const sectionIcon = (id) =>
  `<svg class="section-icon" viewBox="0 0 7 7" aria-hidden="true"><path d="${SECTION_ICONS[id]
    .split(' ')
    .flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `M${x} ${y}h1v1h-1z` : '')))
    .join('')}"/></svg>`;

// ---- Drawing -------------------------------------------------------------------

const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeMove = (k) => (k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2);

function gameLine(g) {
  if (g.brief) return `${t('result.' + RESULT_KEYS[g.result])} · ${date(g.start)} · ${num(g.rating)}`;
  const who = [g.opponent, g.opponentRating && `(${num(g.opponentRating)})`].filter(Boolean).join(' ');
  return [t('result.' + RESULT_KEYS[g.result]), who && t('field.against', { name: who }), g.opening && openingName(g.opening), g.moves && t('field.movesN', { n: g.moves }), date(g.start)].filter(Boolean).join(' · ');
}

// One canvas and the words under it. ``set`` moves the squares it already has.
function createField(host) {
  host.innerHTML = `<div class="field-plot"><canvas tabindex="0" role="slider" aria-valuemin="1"></canvas><div class="field-labels"></div></div><p class="field-readout" aria-live="polite"></p>`;
  const plot = host.querySelector('.field-plot'),
    canvas = host.querySelector('canvas'),
    labels = host.querySelector('.field-labels'),
    readout = host.querySelector('.field-readout'),
    ctx = canvas.getContext('2d');
  let items = [], // {game, x, y, fx, fy, a}: where a square goes and where it comes from
    cell = 8, from = 8, frame = 0, started = 0, duration = 0, current = null, chosen = -1, pinned = false, width = 0, height = 0;

  const now = (item, k) => [item.fx + (item.x - item.fx) * k, item.fy + (item.y - item.fy) * k];
  const progress = () => (duration ? Math.min(1, (performance.now() - started) / duration) : 1);
  // Later games start a little later, so the eye can follow the wave.
  const share = (k, i) => easeMove(Math.max(0, Math.min(1, k * 1.35 - 0.35 * (i / Math.max(1, items.length)))));

  function paint() {
    const k = progress(),
      style = getComputedStyle(host),
      colors = ['--win', '--draw', '--loss'].map((name) => style.getPropertyValue(name).trim()),
      ground = style.getPropertyValue('--field-bg').trim() || style.getPropertyValue('--bg').trim(),
      size = from + (cell - from) * easeMove(k);
    ctx.clearRect(0, 0, width, height);
    items.forEach((item, i) => {
      const s = share(k, i), [x, y] = now(item, s);
      ctx.globalAlpha = item.a ? 1 : s;
      ctx.fillStyle = colors[item.game.result];
      ctx.fillRect(x, y, size, size);
      // A lost game is a hollow square: the result does not rest on colour alone.
      if (item.game.result === 2 && size >= 6) {
        const edge = Math.max(1.5, size * 0.22);
        ctx.fillStyle = ground;
        ctx.fillRect(x + edge, y + edge, size - 2 * edge, size - 2 * edge);
      }
    });
    ctx.globalAlpha = 1;
    if (chosen >= 0 && items[chosen] && k === 1) {
      const { x, y } = items[chosen];
      ctx.strokeStyle = style.getPropertyValue('--text');
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 2.5, y - 2.5, cell + 5, cell + 5);
    }
    frame = k < 1 ? requestAnimationFrame(paint) : 0;
  }
  const repaint = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  const legendHtml = () => `${RESULT_KEYS.map((key) => `<span class="key legend key-${key}">${esc(t('field.result.' + key))}</span>`).join('')}<span class="field-note">${esc((current?.note !== t('field.noteBlocks') || !inBands()) && current?.note ? current.note : host.id === 'field-body' ? '' : t('field.note'))}</span>`;
  // The legend keeps its place under a hovered game, so nothing below it moves.
  const layer = (name, html) => `<span class="${name}">${html}</span>`;
  function legend() {
    readout.innerHTML = layer('field-rest', legendHtml());
  }
  function choose(i, pin = false) {
    chosen = i;
    pinned = pin && i >= 0;
    if (i < 0) legend();
    else {
      const g = items[i].game;
      readout.innerHTML = layer('field-rest is-under', legendHtml()) + layer('field-now', `<span class="key key-${RESULT_KEYS[g.result]}"></span><span class="field-game">${esc(gameLine(g))}</span>${g.id && state.dataset?.origin !== 'file' ? ` <a href="${esc(gameUrl(g.id))}" target="_blank" rel="noopener noreferrer">${esc(t('chart.open'))}</a>` : ''}`);
      canvas.setAttribute('aria-valuenow', i + 1);
      canvas.setAttribute('aria-valuetext', gameLine(g));
    }
    repaint();
  }

  // ---- Where the squares stand. A layout takes the height that its squares need, never more.
  const inset = (pitch) => pitch - (pitch > 7 ? 2 : pitch > 3 ? 1 : 0.4);
  const ordered = (list) => [...list].sort((a, b) => a.result - b.result || a.start - b.start);
  const scoreOf = (list) =>
    list.length ? pct(list.reduce((sum, g) => sum + [1, 0.5, 0][g.result], 0) / list.length) : '';
  const few = (list) => (list.length < LOW_SAMPLE ? ' few' : '');
  const spoken = (g, score) => esc(`${g.label}: ${gameCount(g.games.length)}${score && `, ${t('field.points', { score })}`}`);

  // Groups are blocks of one height: the width of a block is its number of games, and the
  // wins at the bottom reach as high as the player wins often.
  function blocks(groups, tallest) {
    const count = groups.length,
      gap = Math.min(24, width * 0.02),
      least = Math.min(letter() * 6.5, (width - gap * (count - 1)) / count),
      sizes = groups.map((g) => g.games.length);
    const widths = (pitch, rows) => sizes.map((n) => Math.max(least, Math.ceil(n / rows) * pitch));
    const fits = (pitch, rows) => widths(pitch, rows).reduce((a, b) => a + b, 0) + gap * (count - 1) <= width + 0.5;
    let pitch = width > 1200 ? 26 : 22;
    while (pitch > 1.5 && !fits(pitch, Math.max(1, Math.floor(tallest / pitch)))) pitch -= 0.25;
    let rows = Math.max(1, Math.floor(tallest / pitch));
    while (rows > 5 && fits(pitch, rows - 1)) rows--;
    const wide = widths(pitch, rows),
      left = width - wide.reduce((a, b) => a + b, 0),
      space = count > 1 ? Math.min(64, left / (count - 1)) : 0,
      per = sizes.map((n, i) => (n > rows ? Math.max(Math.ceil(n / rows), Math.floor(Math.min(wide[i], n * pitch) / pitch)) : Math.max(1, Math.floor(wide[i] / pitch)))),
      used = Math.max(1, ...sizes.map((n, i) => Math.ceil(n / per[i]))),
      place = new Map();
    cell = inset(pitch);
    setHeight(used * pitch);
    let x = 0;
    groups.forEach((group, i) => {
      group.x = x;
      ordered(group.games).forEach((g, k) => place.set(g.key, [group.x + (k % per[i]) * pitch, height - pitch - Math.floor(k / per[i]) * pitch]));
      x += wide[i] + space;
    });
    labels.innerHTML = groups
      .map((g, i) => {
        const score = scoreOf(g.games);
        return `<div class="field-label${few(g.games)}" style="left:${g.x}px;width:${Math.max(wide[i], least)}px" title="${spoken(g, score)}"><b>${esc(g.label)}</b><span>${esc(gameCount(g.games.length))}</span>${score ? `<span>${esc(t('field.points', { score }))}</span>` : ''}${g.moves ? `<small>${esc(g.moves)}</small>` : ''}</div>`;
      })
      .join('');
    return place;
  }
  // A scale with a fixed order and many steps, such as the hours: equal columns, height is the count.
  function histogram(groups, tallest) {
    const gap = width * 0.006,
      column = (width - gap * (groups.length - 1)) / groups.length,
      most = Math.max(1, ...groups.map((g) => g.games.length));
    let pitch = Math.min(18, column);
    while (pitch > 1.5 && Math.ceil(most / Math.max(1, Math.floor(column / pitch))) * pitch > tallest) pitch -= 0.25;
    const per = Math.max(1, Math.floor(column / pitch)), place = new Map(), every = Math.ceil(44 / (column + gap));
    cell = inset(pitch);
    setHeight(Math.ceil(most / per) * pitch);
    groups.forEach((group, i) => {
      group.x = i * (column + gap);
      ordered(group.games).forEach((g, k) => place.set(g.key, [group.x + (k % per) * pitch, height - pitch - Math.floor(k / per) * pitch]));
    });
    labels.innerHTML = groups
      .map((g, i) => `<div class="field-label tick${few(g.games)}" style="left:${g.x}px" title="${spoken(g, scoreOf(g.games))}"><b aria-hidden="true">${i % every ? '' : esc(g.label)}</b><span class="sr-only">${spoken(g, scoreOf(g.games))}</span></div>`)
      .join('');
    return place;
  }
  // On a phone names do not fit under blocks: each group is a band of its own.
  function bands(groups) {
    const place = new Map(), foot = 22;
    // Measure all labels together, before placing the first square. The title
    // and actions may wrap at high zoom or with long translated opening names.
    labels.innerHTML = groups.map(g => {
      const score = scoreOf(g.games);
      return `<div class="field-band${few(g.games)}"><b>${esc(g.label)}</b><span>${esc(gameCount(g.games.length))}${score ? ` · ${esc(t('field.points', { score }))}` : ''}</span>${g.moves ? `<small><i>${esc(g.moves)}</i>${drill(g)}</small>` : ''}</div>`;
    }).join('');
    const elements = [...labels.children];
    const heads = elements.map(e => e.offsetHeight + 6);
    let pitch = 15, per = 1, rows = [];
    const room = Math.max(420 - heads.reduce((s,h) => s+h+foot, 0), groups.length * 26);
    do {
      pitch -= 0.25;
      per = Math.max(1, Math.floor(width / pitch));
      rows = groups.map(g => Math.max(1, Math.ceil(g.games.length / per)));
    } while (pitch > 1.5 && rows.reduce((sum, r) => sum + r * pitch, 0) > room);
    cell = inset(pitch);
    let y = 0;
    groups.forEach((group, i) => {
      elements[i].style.top = y + 'px';
      y += heads[i];
      ordered(group.games).forEach((g, k) => place.set(g.key, [(k % per) * pitch, y + Math.floor(k / per) * pitch]));
      y += rows[i] * pitch + foot;
    });
    setHeight(y - foot);
    return place;
  }
  // Long names on a wide screen: the name stands before its squares, in full.
  const drill = (group) => {
    if (!group.key || !group.games[0]?.line?.length) return '';
    const family = openingFamily(group.games[0].opening);
    const link = (url, key) => `<a class="field-drill" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(`${t(key)}: ${group.label}`)}">${esc(t(key))} ↗</a>`;
    // The moves first: they teach the opening. Puzzles are tactics from later in such games.
    return link(`https://lichess.org/analysis/pgn/${group.games[0].line.map(encodeURIComponent).join('_')}#explorer`, 'field.moves') + (PUZZLE_OPENINGS.has(family) ? link(`https://lichess.org/training/${openingSlug(family)}`, 'field.tactics') : '');
  };
  function lines(groups) {
    const place = new Map(),
      left = Math.min(330, width * 0.36),
      room = width - left - 390, // the numbers and the link stand at the right edge
      most = Math.max(1, ...groups.map((g) => g.games.length));
    let pitch = 18;
    while (pitch > 3 && Math.ceil(most / Math.floor(room / pitch)) * pitch > 40) pitch -= 0.25;
    const per = Math.max(1, Math.floor(room / pitch));
    cell = inset(pitch);
    let y = 0;
    labels.innerHTML = groups
      .map((group) => {
        const tall = Math.max(66, Math.ceil(group.games.length / per) * pitch + 30),
          top = y + (tall - Math.ceil(group.games.length / per) * pitch) / 2,
          score = scoreOf(group.games);
        ordered(group.games).forEach((g, k) => place.set(g.key, [left + (k % per) * pitch, top + Math.floor(k / per) * pitch]));
        const html = `<div class="field-line${few(group.games)}" style="top:${y}px;height:${tall}px;--name:${left - 24}px" title="${spoken(group, score)}"><span><b>${esc(group.label)}</b>${group.moves ? `<small>${esc(group.moves)}</small>` : ''}</span><span>${num(group.games.length)}${score ? ` · ${t('field.points', { score })}` : ''}</span><span class="field-act">${drill(group)}</span></div>`;
        y += tall;
        return html;
      })
      .join('');
    setHeight(y);
    return place;
  }
  function piece(games, metrics) {
    const shape = pieceCells(metrics, games.length),
      wide = width > 640,
      tallest = wide ? Math.max(360, Math.min(600, innerHeight * 0.62)) : 440,
      // The numbers and the names of the traits stand to the right of the widest part.
      // A narrow column on a desktop screen draws them at full size, so the piece gives way.
      narrow = !wide && innerWidth > 640,
      room = (wide ? 26 : 8) + (parseFloat(getComputedStyle(labels).fontSize) || 16) * (wide ? 10.5 : narrow ? 10.2 : 8.4),
      pitch = Math.min(tallest / shape.rows, (width * (current.room ?? (wide ? 0.5 : width < 310 ? 0.48 : 0.56))) / (shape.half * 2 + 1), narrow ? (width - room) / (shape.half * 2 + 2) : Infinity),
      half = (shape.half + 1) * pitch,
      cx = Math.max(half - pitch / 2, Math.min(width * (!wide ? 0.29 : (current.center ?? 0.62)), width - half - room)),
      top = 0,
      place = new Map();
    setHeight(shape.rows * pitch);
    cell = pitch * 0.86;
    // The latest games are on top: the piece grows upwards.
    games.forEach((g, i) => {
      const [col, row] = shape.cells[games.length - 1 - i];
      place.set(g.key, [cx + (col - 0.5) * pitch, top + row * pitch]);
    });
    const tall = shape.rows * pitch * shape.scale, edge = cx + (shape.half + 1) * pitch;
    labels.innerHTML = shape.levels
      .map((l) => {
        const x = cx + l.r * tall + pitch;
        return `<div class="field-level" style="top:${top + l.y * tall}px;left:${x}px;--lead:${Math.max(6, edge - x + (wide ? 24 : 0))}px"><i></i><b>${num(Math.round(l.value))}</b><span>${esc(t('metric.' + l.key))}</span></div>`;
      })
      .join('');
    return place;
  }

  // Words need a column of about six letters' heights; where they do not fit, groups become bands.
  const letter = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const inBands = () => {
    const count = current?.groups?.length;
    return Boolean(current.long ? plot.clientWidth < 830 : count > 2 && current.wordy && (plot.clientWidth < 640 || plot.clientWidth / count < letter() * 6.6));
  };
  const inLines = () => Boolean(current?.long && !inBands() && plot.clientWidth >= 830);
  function setHeight(value) {
    height = Math.ceil(value);
    canvas.style.height = `${height}px`;
  }
  function layout(animate) {
    if (!current) return;
    host.classList.toggle('is-bands', inBands() || inLines());
    const box = plot.getBoundingClientRect(), ratio = Math.min(3, devicePixelRatio || 1);
    if (!box.width) return;
    const k = progress(), before = new Map();
    items.forEach((item, i) => before.set(item.game.key, now(item, share(k, i))));
    from = items.length ? from + (cell - from) * easeMove(k) : 0;
    width = box.width;
    const tallest = Math.max(190, Math.min(300, innerHeight * 0.3));
    const place = current.metrics ? piece(current.games, current.metrics) : inLines() ? lines(current.groups) : inBands() ? bands(current.groups) : current.wordy ? blocks(current.groups, tallest) : histogram(current.groups, tallest);
    // The line of names is as high as its longest name.
    labels.style.height = current.metrics || inBands() || inLines() ? '' : `${Math.max(0, ...[...labels.children].map((l) => l.offsetTop + l.offsetHeight))}px`;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const old = items.length;
    items = current.games
      .filter((game) => place.has(game.key))
      .map((game) => {
        const [x, y] = place.get(game.key), start = before.get(game.key);
        return { game, x, y, fx: start ? start[0] : x, fy: start ? start[1] : old ? y - 40 : -20 - Math.random() * height * 0.4, a: start ? 1 : 0 };
      });
    if (!old) from = cell;
    canvas.setAttribute('aria-valuemax', items.length);
    duration = animate && !calmMotion() ? (old ? 720 : 1100) : 0;
    started = performance.now();
    if (chosen < 0) canvas.setAttribute('aria-valuenow', items.length);
    repaint();
  }

  const nearest = (e) => {
    const box = canvas.getBoundingClientRect(), x = e.clientX - box.left - cell / 2, y = e.clientY - box.top - cell / 2;
    let best = -1, least = Math.max(cell, 9) ** 2;
    items.forEach((item, i) => {
      const d = (item.x - x) ** 2 + (item.y - y) ** 2;
      if (d < least) [best, least] = [i, d];
    });
    return best;
  };
  canvas.addEventListener('pointermove', (e) => {
    if (pinned || e.pointerType === 'touch' || progress() < 1) return;
    const i = nearest(e);
    if (i !== chosen) choose(i);
  });
  canvas.addEventListener('pointerleave', () => !pinned && chosen >= 0 && document.activeElement !== canvas && choose(-1));
  canvas.addEventListener('click', (e) => {
    const i = nearest(e);
    choose(pinned && i === chosen ? -1 : i, true);
  });
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return choose(-1);
    const at = chosen < 0 ? items.length : chosen, jump = Math.max(1, Math.round(items.length / 10));
    const next = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, PageUp: at + jump, PageDown: at - jump, Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined || !items.length) return;
    e.preventDefault();
    choose(Math.max(0, Math.min(items.length - 1, next)), true);
  });
  // A layout changes the observed height. Defer writes until after resize delivery.
  let resizeFrame;
  new ResizeObserver(() => {
    if (resizeFrame || !current || Math.abs(plot.getBoundingClientRect().width - width) <= 1) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      if (current && plot.clientWidth && Math.abs(plot.getBoundingClientRect().width - width) > 1) layout(false);
    });
  }).observe(host);
  new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });

  return {
    // {games, groups} for columns, {games, metrics} for the piece.
    set(view, animate = true) {
      current = view;
      chosen = -1;
      pinned = false;
      canvas.setAttribute('aria-label', view.label);
      host.classList.toggle('is-piece', Boolean(view.metrics));
      layout(animate);
      legend();
    },
    clear() {
      items = [];
      current = null;
      labels.innerHTML = readout.innerHTML = '';
    },
  };
}

// ---- The stage: the player's games above every section -----------------------------

const stage = { field: null, view: '', source: null, sign: '' };

function stageGames(d) {
  if (d) return fieldGames(d.field);
  return fieldGames(state.report?.field) || (isExample() ? ratingGames(state.report?.history) : null);
}
// ``piece``: {metrics, games, title, text} in Chess DNA, otherwise the columns of the section.
function paintStage(piece = null) {
  const box = $('#field'),
    games = piece ? piece.games : stageGames();
  const shown = Boolean(games?.length) && (piece || TAB_FIELD[state.tab]);
  // Chess DNA waits for its numbers with the squares where they were.
  if (state.tab === 'dna' && !piece && stage.tab === 'dna' && stage.field && !box.hidden) return;
  box.hidden = !shown;
  fold(box, 'months', Boolean(shown) && !piece && isSimple() && state.tab === 'overview');
  if (!shown) {
    stage.field?.clear();
    return;
  }
  stage.field ??= createField($('#field-body'));
  // Other ways to group the games belong to Overview; elsewhere the section's own one is enough.
  const views = piece || (isSimple() && state.tab !== 'overview') ? [] : games[0].brief ? RATING_VIEWS : FIELD_VIEWS;
  if (stage.tab !== state.tab) Object.assign(stage, { tab: state.tab, view: '' });
  const known = piece ? [] : games[0].brief ? RATING_VIEWS : FIELD_VIEWS;
  let view = views.includes(stage.view) ? stage.view : known.includes(TAB_FIELD[state.tab]) ? TAB_FIELD[state.tab] : 'month';
  // One month is one block and says nothing: show how the games ended instead.
  if (view === 'month' && stage.view !== 'month' && known.includes('result') && FIELD_GROUPS.month(games).length < 2) view = 'result';
  $('#field-title').innerHTML = piece
    ? `<h2>${esc(piece.title)}</h2><p>${esc(piece.text)}</p>`
    : `<h3>${esc(t(view === 'month' ? 'field.title.' + monthScale(games) : 'field.title.' + view))}</h3><p class="field-how"><b>${esc(t('field.how'))}</b><span class="field-instruction">${t('field.note')}</span>${RESULT_KEYS.map((key) => `<span class="key key-${key}">${esc(t('field.result.' + key))}</span>`).join('')}</p>`;
  $('#field-views').innerHTML = views.map((v) => `<button type="button" data-field="${v}" aria-pressed="${v === view}">${esc(t('field.view.' + v))}</button>`).join('');
  document.querySelectorAll('[data-field]').forEach((b) => {
    b.onclick = () => {
      stage.view = b.dataset.field;
      paintStage();
      $(`[data-field="${stage.view}"]`).focus({ preventScroll: true });
    };
  });
  const chips = $('#field-views'),
    on = chips.querySelector('[aria-pressed=true]');
  if (on) chips.scrollLeft = on.offsetLeft - chips.clientWidth / 2;
  box.classList.toggle('is-piece', Boolean(piece));
  // The same picture is not moved again when only the text of the page changes.
  const sign = [state.tab, view, games.length, games[0].key, language, Boolean(piece)].join();
  const quiet = stage.sign === sign && stage.source === games;
  stage.sign = sign;
  stage.source = games;
  stage.field.set(
    piece
      ? { games, metrics: piece.metrics, label: t('field.pieceLabel', { name: piece.title }), note: piece.note }
      : { games, groups: FIELD_GROUPS[view](games), wordy: view !== 'hour', long: view === 'opening', label: t('field.label', { view: t('field.title.' + view) }), note: t(view === 'opening' ? 'field.noteOpening' : view === 'hour' ? 'field.noteHour' : view === 'weekday' ? 'field.noteDay' : 'field.noteBlocks', { zone: zoneName() }) },
    !quiet,
  );
}
