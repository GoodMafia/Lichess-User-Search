// Chess Lab: its shell, the players it works with, boards, replays and cards.
// Loaded only when the Lab is opened (script/labloader.js). All chess is done by
// dist/engine/lab.py; this file only draws what it answers.

// The tools, in the order of the menu.
const LAB_TOOLS = ['fix', 'who', 'multi', 'me', 'crime', 'chain', 'stream', 'fly'];
const LAB_ACCENT = { fix: '#9dff8a', who: '#ffe14d', multi: '#7fd4ff', me: '#ffb3c7', crime: '#ff8a70', chain: '#72efc0', stream: '#ffb95e', fly: '#cdf26a', survival: '#ffe14d' };
const LAB_ICONS = {
  fix: '..... ....# ...## #.##. ###.. .#... .....',
  who: '.###. #...# ....# ...#. ..#.. ..... ..#..',
  multi: '#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..',
  me: '.###. #...# #.#.# #...# .###. ...#. ....#',
  crime: '.##.. #..#. #..#. .##.. ...#. ....# .....',
  chain: '##... ##... ..#.. ..##. ..##. ...## ...##',
  stream: '..... #.... ###.. ##### ###.. #.... .....',
  fly: '##.## ##### ##### .###. ##### ##.## #...#',
  survival: '#.#.# ##### .###. .###. .###. ##### #####',
};
const LAB_MASTERS = [
  ['lichess', 'DrNykterstein', 'Carlsen'], ['lichess', 'nihalsarin2004', 'Nihal Sarin'], ['lichess', 'penguingim1', 'Andrew Tang'],
  ['lichess', 'alireza2003', 'Firouzja'], ['chesscom', 'Hikaru', 'Nakamura'], ['chesscom', 'FabianoCaruana', 'Caruana'],
];
const LAB_MAX_CAST = 10;
const LAB_GAMES = 300;

const lab = {
  open: false,
  tool: null, // null is the lobby
  cast: [], // {id, platform, name, status, count, info, source, error}
  extras: new Map(), // rivals for "Recognize yourself", not part of the cast
  keep: {}, // state of each tool, so that a language change loses nothing
  timers: new Set(),
  run: 0, // answers of an older screen are dropped
};

const labId = (platform, name) => `${platform}:${name.trim().toLowerCase()}`;
const labRoot = () => $('#lab');
const labSay = (node, text, bad = false) => {
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('error', bad);
};
function labEvery(ms, task) {
  const timer = setInterval(task, ms);
  lab.timers.add(timer);
  return timer;
}
function labStopTimers() {
  lab.timers.forEach(clearInterval);
  lab.timers.clear();
}

// ---- The cast ---------------------------------------------------------------
function labSaveCast() {
  try {
    localStorage.setItem('lda-lab-cast', JSON.stringify(lab.cast.map((p) => [p.platform, p.name])));
  } catch {
    // The list then lasts until the page is closed.
  }
}
function labStoredCast() {
  try {
    const list = JSON.parse(localStorage.getItem('lda-lab-cast'));
    return Array.isArray(list) ? list.filter((p) => Array.isArray(p) && PLATFORMS[p[0]] && LINK_USER.test(p[1])) : [];
  } catch {
    return [];
  }
}
function labAdd(platform, name, { load = true } = {}) {
  name = String(name).trim();
  if (!LINK_USER.test(name) || !PLATFORMS[platform]) return false;
  const id = labId(platform, name);
  if (lab.cast.some((p) => p.id === id)) return true;
  if (lab.cast.length >= LAB_MAX_CAST) {
    labSay($('#lab-cast-status'), t('lab.cast.full'), true);
    return false;
  }
  const player = { id, platform, name, status: 'idle', count: 0 };
  lab.cast.push(player);
  labSaveCast();
  if (load) labLoad(player);
  return true;
}
function labRemove(id) {
  lab.cast = lab.cast.filter((p) => p.id !== id);
  lab.keep = {};
  labSaveCast();
  labRender();
  syncAddress(true);
}

// Downloads one player's games (or finds them stored) and indexes their positions.
function labLoad(player, max = player.max || LAB_GAMES, speed = 'all') {
  if (player.loading) return player.loading;
  player.max = max;
  player.status = 'loading';
  player.error = null;
  player.moved = Date.now();
  labPaintCast();
  // The site sends games in portions and one player at a time, with silent stretches between.
  const pulse = setInterval(labPaintCast, 1000);
  player.loading = (async () => {
    try {
      const data = await loadPlayer(player.name, {
        platform: player.platform,
        speed,
        max,
        onProgress: (p) => {
          if (p.count > (player.count || 0)) player.moved = Date.now();
          if (p.count) player.count = p.count;
          labPaintCast();
          player.watch?.();
        },
      });
      if (!data.count) throw fail('labFew');
      const ref = data.dataset.ref;
      player.name = data.dataset.username;
      player.source = { id: player.id, username: player.name, key: ref.local || ref.key, rev: ref.rev };
      player.info = (await labAsk('index', [player])).players[0];
      player.count = player.info.games;
      player.status = 'ready';
    } catch (error) {
      player.status = 'error';
      player.error = error;
    } finally {
      clearInterval(pulse);
      player.loading = null;
      labPaintCast();
    }
    return player.status === 'ready';
  })();
  return player.loading;
}

async function labAsk(tool, players, options = {}) {
  const sources = players.map((p) => p.source);
  if (await backend()) return api('lab', post({ tool, sources, options }));
  return dispatch('lab', [tool, sources, options]);
}
// Runs a tool over players of the cast, loading whoever is missing first.
// ``say`` hears which player is being read and how many games have arrived.
async function labCall(tool, players, options, say) {
  let waited = false;
  for (const [i, player] of players.entries()) {
    if (player.status === 'ready') continue;
    waited = true;
    player.watch = () => say?.(t('lab.wait.player', { name: player.name, a: i + 1, b: players.length, n: player.count || 0 }));
    const loading = labLoad(player);
    player.watch();
    const ok = await loading;
    player.watch = null;
    if (!ok) throw player.error;
  }
  if (waited) say?.(t('lab.busy'));
  try {
    return await labAsk(tool, players, options);
  } catch (error) {
    if (error.code !== 'expired') throw error;
    // The worker dropped the games (memory limit or restart): read them again, once.
    players.forEach((p) => (p.status = 'idle'));
    window.labForgetCache?.();
    for (const player of players) if (!(await labLoad(player))) throw player.error;
    return labAsk(tool, players, options);
  }
}
window.labForgetCache = () => players.clear();

function labPaintCast() {
  const list = $('#lab-cast-list');
  if (!list) return;
  // Loading reports progress many times a second. Only the status line changes
  // then: rebuilding the chips would restart their animations and jolt the page.
  const shape = JSON.stringify([language, lab.cast.map((p) => [p.id, p.name, p.status, p.count >= LAB_GAMES - 10, p.max])]);
  const loading = (p) => `${siteName(p.platform)} · ${t('lab.cast.loading')} ${p.count || ''}${Date.now() - p.moved > 2500 ? ' · ' + t('lab.cast.waiting', { site: siteName(p.platform) }) : ''}`;
  if (list.dataset.shape === shape) {
    lab.cast.forEach((p, i) => p.status === 'loading' && (list.children[i].querySelector('small').textContent = loading(p)));
    return;
  }
  list.dataset.shape = shape;
  list.innerHTML = lab.cast.length
    ? lab.cast
        .map((p) => {
          const state =
            p.status === 'loading' ? `${t('lab.cast.loading')} ${p.count || ''}` : p.status === 'error' ? esc(errorText(p.error)) : p.status === 'ready' ? t('lab.cast.n', { n: p.count }) : '';
          return `<li class="lab-chip is-${p.status}"><b>${esc(p.name)}</b><small>${siteName(p.platform)}${state ? ' · ' + state : ''}</small>${
            p.status === 'ready' && p.count >= LAB_GAMES - 10 && (p.max || LAB_GAMES) < 1000 ? `<button type="button" data-more="${esc(p.id)}" title="${esc(t('lab.more', { n: 1000 }))}" aria-label="${esc(t('lab.more', { n: 1000 }))}">+1000</button>` : ''
          }${
            p.status === 'error' ? `<button type="button" data-retry="${esc(p.id)}">${t('lab.cast.retry')}</button>` : ''
          }<button type="button" class="lab-x" data-remove="${esc(p.id)}" aria-label="${esc(t('lab.cast.remove', { name: p.name }))}">×</button></li>`;
        })
        .join('')
    : `<li class="lab-empty">${t('lab.cast.empty')}</li>`;
  const summary = $('#lab-cast-summary');
  if (summary) summary.innerHTML = labCastSummary();
  list.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => labRemove(b.dataset.remove)));
  list.querySelectorAll('[data-more]').forEach(
    (b) =>
      (b.onclick = async () => {
        const player = lab.cast.find((p) => p.id === b.dataset.more);
        player.status = 'idle';
        await labLoad(player, 1000);
        lab.keep = {};
        labRender();
      }),
  );
  list.querySelectorAll('[data-retry]').forEach((b) => (b.onclick = () => labLoad(lab.cast.find((p) => p.id === b.dataset.retry))));
}
function labCastBar() {
  const needsPlayer = !lab.cast.length && !['stream', 'who'].includes(lab.tool);
  const open = needsPlayer || (lab.castOpen ?? lab.cast.length < 2);
  return `<details class="lab-cast"${open ? ' open' : ''}><summary><span id="lab-cast-summary">${labCastSummary()}</span><b>${t(lab.cast.length ? 'lab.cast.edit' : 'lab.door.add')}</b></summary>${labCastBody()}</details>`;
}
function labCastBody() {
  return `<div class="lab-cast-body"><ul id="lab-cast-list"></ul>
    <form id="lab-add" class="lab-row"><select id="lab-add-site" aria-label="${esc(t('lab.cast.site'))}"><option value="lichess">Lichess</option><option value="chesscom">Chess.com</option></select>
    <input id="lab-add-name" type="text" maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(t('lab.cast.name'))}" aria-label="${esc(t('lab.cast.name'))}">
    <button type="submit" class="lab-go">${t('lab.cast.add')}</button></form>
    <div class="lab-masters"><span>${t('lab.cast.masters')}</span>${LAB_MASTERS.map(([site, name, who], i) => `<button type="button" data-master="${i}" title="${esc(siteName(site) + ' · ' + name)}">${esc(who)}</button>`).join('')}</div>
    <p class="lab-note">${t('lab.cast.note')}${lab.before?.length ? ` <button type="button" class="lab-link" id="lab-cast-before">${t('lab.cast.before', { list: esc(lab.before.map((p) => p[1]).join(', ')) })}</button>` : ''}</p><p id="lab-cast-status" role="status"></p></div>`;
}
function labBindCast() {
  const details = labRoot().querySelector('details.lab-cast');
  if (details) details.ontoggle = () => (lab.castOpen = details.open);
  const site = $('#lab-add-site');
  site.value = state.platform;
  $('#lab-add').onsubmit = (event) => {
    event.preventDefault();
    const input = $('#lab-add-name');
    if (!LINK_USER.test(input.value.trim())) return labSay($('#lab-cast-status'), t('error.username', { site: siteName(site.value) }), true);
    if (labAdd(site.value, input.value)) {
      input.value = '';
      lab.keep = {};
      labRender();
      syncAddress(true);
    }
  };
  document.querySelectorAll('[data-master]').forEach(
    (b) =>
      (b.onclick = () => {
        const [platform, name] = LAB_MASTERS[b.dataset.master];
        if (labAdd(platform, name)) {
          lab.keep = {};
          labRender();
          syncAddress(true);
        }
      }),
  );
  if ($('#lab-cast-before'))
    $('#lab-cast-before').onclick = () => {
      const list = lab.before;
      lab.before = null;
      labSetCast(list);
      labRender();
      syncAddress(true);
    };
  labPaintCast();
}

// ---- Boards: pixel pieces on squares ------------------------------------------
const LAB_PIECES = {
  p: '.......... .......... .......... ....##.... ...####... ....##.... ....##.... ...####... ..######.. ..######..',
  n: '...#.#.... ...####... ..######.. .###.####. #########. ###..####. ....#####. ...#####.. ..######.. .########.',
  b: '....##.... ...###.... ...###.#.. ..###.##.. ..##.###.. ..######.. ...####... ....##.... ..######.. .########.',
  r: '.......... .##.##.##. .##.##.##. .########. ..######.. ..######.. ..######.. ..######.. .########. .########.',
  q: '#...##...# ##..##..## .#..##..#. .##.##.##. .########. ..######.. ...####... ...####... ..######.. .########.',
  k: '....##.... ..######.. ....##.... ....##.... .###..###. ########## .########. ..######.. ..######.. .########.',
};
// Each row as runs, so that a piece is a short path.
const labRuns = (bitmap) => bitmap.split(' ').flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => [m.index, y, m[0].length]));
const LAB_PATHS = Object.fromEntries(Object.entries(LAB_PIECES).map(([k, v]) => [k, labRuns(v).map(([x, y, w]) => `M${x} ${y}h${w}v1h-${w}z`).join('')]));

function labSquares(placement) {
  const out = [];
  String(placement).split(' ')[0].split('/').forEach((rank, row) => {
    let col = 0;
    for (const c of rank) {
      if (c >= '1' && c <= '8') col += Number(c);
      else if (/[pnbrqk]/i.test(c)) out.push({ piece: c, col: col++, row });
    }
  });
  return out;
}
const labAt = (name) => ({ col: name.charCodeAt(0) - 97, row: 8 - Number(name[1]) });
function boardSVG(placement, { flip = false, last = null, label = '', hidden = false, spots = [] } = {}) {
  const xy = ({ col, row }) => [(flip ? 7 - col : col) * 12, (flip ? 7 - row : row) * 12];
  let squares = '';
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) if ((row + col) % 2) squares += `M${col * 12} ${row * 12}h12v12h-12z`;
  const marks = last
    ? [last.slice(0, 2), last.slice(2, 4)].map((s) => `<rect class="mark" x="${xy(labAt(s))[0]}" y="${xy(labAt(s))[1]}" width="12" height="12"/>`).join('')
    : '';
  const pieces = labSquares(placement)
    .map(({ piece, col, row }) => {
      const [x, y] = xy({ col, row });
      return `<g transform="translate(${x + 1} ${y + 0.9})"><path class="${piece < 'a' ? 'w' : 'b'}" data-sq="${String.fromCharCode(97 + col)}${8 - row}" d="${LAB_PATHS[piece.toLowerCase()]}"/></g>`;
    })
    .join('');
  const rings = spots
    .map(([square, kind]) => `<rect class="spot ${kind || ''}" x="${xy(labAt(square))[0] + 0.75}" y="${xy(labAt(square))[1] + 0.75}" width="10.5" height="10.5"/>`)
    .join('');
  // Files and ranks in a margin, so that a move like Nc6 can be found on the board.
  const coords = hidden
    ? ''
    : `<g class="coords" aria-hidden="true">${[...Array(8).keys()].map((i) => `<text x="${i * 12 + 6}" y="101">${'abcdefgh'[flip ? 7 - i : i]}</text><text x="-3" y="${i * 12 + 8}">${flip ? i + 1 : 8 - i}</text>`).join('')}</g>`;
  return `<svg class="lab-board" viewBox="${hidden ? '0 0 96 96' : '-6 0 102 102'}" ${hidden ? 'aria-hidden="true"' : `role="img" aria-label="${esc(label || t('lab.board'))}"`}><rect class="light" width="96" height="96"/><path class="dark" d="${squares}"/>${marks}${pieces}${rings}${coords}</svg>`;
}
const labStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// The piece that moved slides from where it stood.
function labSlide(container, uci, flip) {
  if (!uci || labStill()) return;
  const piece = container.querySelector(`[data-sq="${uci.slice(2, 4)}"]`);
  if (!piece) return;
  const from = labAt(uci.slice(0, 2)),
    to = labAt(uci.slice(2, 4)),
    sign = flip ? -1 : 1;
  piece.animate([{ transform: `translate(${(from.col - to.col) * 12 * sign}px, ${(from.row - to.row) * 12 * sign}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' });
}

// A board with controls. ``positions``: [{fen, uci, san}].
function labReplay(container, positions, { flip = false, at = 0, onStep, controls = true } = {}) {
  let ply = Math.max(0, Math.min(at, positions.length - 1)),
    timer = null;
  const button = (step, label, glyph) => `<button type="button" data-step="${step}" aria-label="${esc(t(label))}" title="${esc(t(label))}">${glyph}</button>`;
  container.innerHTML = `<div class="lab-replay" tabindex="0"><div class="lab-screen"></div>${
    controls ? `<div class="lab-controls">${button('first', 'lab.first', '⏮')}${button('prev', 'lab.prev', '◀')}${button('play', 'lab.play', '▶')}${button('next', 'lab.fwd', '▶▏')}${button('last', 'lab.last', '⏭')}</div>` : ''
  }<p class="lab-ply" aria-live="polite"></p></div>`;
  const screen = container.querySelector('.lab-screen'),
    caption = container.querySelector('.lab-ply');
  const stop = () => {
    clearInterval(timer);
    lab.timers.delete(timer);
    timer = null;
  };
  const show = (next, slide) => {
    const from = ply;
    ply = Math.max(0, Math.min(next, positions.length - 1));
    const now = positions[ply];
    screen.innerHTML = boardSVG(now.fen, { flip, last: now.uci, label: now.san ? `${Math.ceil(ply / 2)}. ${now.san}` : t('lab.board') });
    if (slide && ply === from + 1) labSlide(screen, now.uci, flip);
    caption.textContent = ply ? `${Math.floor((ply - 1) / 2) + 1}${ply % 2 ? '.' : '…'} ${now.san}` : t('lab.start');
    onStep?.(ply);
  };
  container.querySelectorAll('[data-step]').forEach(
    (b) =>
      (b.onclick = () => {
        const step = b.dataset.step;
        if (step === 'play') {
          if (timer) return stop();
          if (ply >= positions.length - 1) show(0);
          timer = labEvery(700, () => {
            if (!container.isConnected || ply >= positions.length - 1) return stop();
            show(ply + 1, true);
          });
          return;
        }
        stop();
        show({ first: 0, prev: ply - 1, next: ply + 1, last: positions.length - 1 }[step], step === 'next');
      }),
  );
  container.querySelector('.lab-replay').onkeydown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    stop();
    show(ply + step, step > 0);
  };
  show(ply);
  return { show: (n) => (stop(), show(n, true)), get ply() { return ply; } };
}

const labGameLink = (game, text) => `<a href="${gameUrl(game.g, game.color)}" target="_blank" rel="noopener noreferrer">${text || t('lab.open')} ↗</a>`;
const labResult = (value) => (value === 1 ? '1–0' : value === 0 ? '0–1' : '½–½');
const labPlayers = (game) => `${esc(game.white)} — ${esc(game.black)} <b>${labResult(game.result)}</b>`;
const labName = (id) => (lab.cast.find((p) => p.id === id) || lab.extras.get(id) || { name: id.split(':')[1] }).name;
const labOptions = (selected) => lab.cast.map((p) => `<option value="${esc(p.id)}"${p.id === selected ? ' selected' : ''}>${esc(p.name)} · ${siteName(p.platform)}</option>`).join('');
const labPlayer = (id) => lab.cast.find((p) => p.id === id) || lab.cast[0];
const labSeed = () => 1 + Math.floor(Math.random() * 999_999);
const labBusy = (text) => `<p class="lab-busy"><span class="lab-spin" aria-hidden="true"></span>${esc(text)}</p>`;
const labError = (error) => `<p class="lab-error" role="alert">${esc(errorText(error))}</p>`;

// ---- Cards and links ----------------------------------------------------------
// spec: {tool, title, big, lines: [], rows: [[label, value]], fen, flip, last, link, title}
function labCardCanvas(spec) {
  ink = CARD_THEMES[isLight() ? 'light' : 'dark'];
  const H = cardStory ? STORY_H : CARD_H,
    canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = H;
  const ctx = canvas.getContext('2d'),
    accent = LAB_ACCENT[spec.tool];
  cardBox(ctx, 0, 0, CARD_W, H, ink.bg);
  if (cardStory) storyBoard(ctx);
  ctx.save();
  ctx.translate(0, cardStory ? (STORY_H - CARD_H) / 2 : 0);
  cardBox(ctx, 72, 72, 936, 12, accent);
  cardText(ctx, 'Chess Lab', 72, 150, { size: 40, weight: 800 });
  cardText(ctx, t(`lab.${spec.tool}.name`), 1008, 150, { size: 34, weight: 700, color: ink.muted, align: 'right', max: 640 });
  cardWords(ctx, spec.big, 72, 262, { size: 76, display: true, max: 936 });
  let y = 360;
  if (spec.chain) {
    const step = Math.min(132, 820 / spec.chain.length);
    spec.chain.forEach((name, i) => {
      const x = i % 2 ? 396 : 184,
        top = 340 + i * step;
      if (i < spec.chain.length - 1) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(x + 250, top + 34);
        ctx.lineTo((i % 2 ? 184 : 396) + 250, top + step + 34);
        ctx.stroke();
      }
    });
    spec.chain.forEach((name, i) => {
      const x = i % 2 ? 396 : 184,
        top = 340 + i * step,
        end = i === 0 || i === spec.chain.length - 1;
      cardBox(ctx, x, top, 500, 68, end ? accent : ink.track);
      cardText(ctx, name, x + 250, top + 46, { size: 34, weight: 800, align: 'center', max: 460, color: end ? '#1b1430' : ink.text });
    });
    y = 340 + spec.chain.length * step + 20;
  }
  if (spec.fen) {
    const size = 600,
      x = (CARD_W - size) / 2,
      sq = size / 8;
    cardBox(ctx, x, y, size, size, '#cfc9ee');
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) if ((row + col) % 2) cardBox(ctx, x + col * sq, y + row * sq, sq, sq, '#7668b5');
    const place = (col, row) => [x + (spec.flip ? 7 - col : col) * sq, y + (spec.flip ? 7 - row : row) * sq];
    if (spec.last) for (const name of [spec.last.slice(0, 2), spec.last.slice(2, 4)]) {
      const at = labAt(name);
      cardBox(ctx, ...place(at.col, at.row), sq, sq, '#ffe14dcc');
    }
    const dot = sq / 12;
    for (const { piece, col, row } of labSquares(spec.fen)) {
      const [px, py] = place(col, row),
        white = piece < 'a',
        runs = labRuns(LAB_PIECES[piece.toLowerCase()]);
      ctx.fillStyle = white ? '#11175c' : '#ffffff';
      for (const [cx, cy, w] of runs) ctx.fillRect(px + (cx + 0.55) * dot, py + (cy + 0.45) * dot, (w + 0.9) * dot, 1.9 * dot);
      ctx.fillStyle = white ? '#ffffff' : '#11175c';
      for (const [cx, cy, w] of runs) ctx.fillRect(px + (cx + 1) * dot, py + (cy + 0.9) * dot, w * dot, dot + 0.5);
    }
    y += size + 58;
  }
  for (const [label, value] of (spec.rows || []).slice(0, spec.chain ? 0 : spec.fen ? 3 : 8)) {
    cardText(ctx, label, 72, y + 6, { size: 32, color: ink.muted, max: 620 });
    cardText(ctx, value, 1008, y + 6, { size: 36, weight: 800, align: 'right', max: 300 });
    ctx.fillStyle = ink.track;
    ctx.fillRect(72, y + 24, 936, 2);
    y += 64;
  }
  for (const line of (spec.lines || []).slice(0, spec.chain ? 1 : 2)) {
    cardText(ctx, line, 72, y + 16, { size: 30, color: ink.soft, max: 936 });
    y += 46;
  }
  cardText(ctx, CARD_SITE, 72, CARD_H - 56, { size: 28, weight: 700, color: ink.muted });
  cardText(ctx, '?lab=' + spec.tool, 1008, CARD_H - 56, { size: 28, color: accent === '#ffe14d' ? ink.goldText : ink.muted, align: 'right' });
  ctx.restore();
  return canvas;
}
function labShareBlock(container, spec, link) {
  container.innerHTML = `<div class="lab-share">${formatSwitch()}<div class="lab-row"><button type="button" class="lab-go" data-do="png">${t('lab.png')}</button><button type="button" data-do="native" hidden>${t('lab.share')}</button>${link ? `<button type="button" data-do="link">${t('lab.link')}</button>` : ''}<span role="status"></span></div><div class="lab-preview"></div></div>`;
  const preview = container.querySelector('.lab-preview'),
    status = container.querySelector('[role=status]');
  let canvas;
  const draw = async () => {
    await cardFonts(spec);
    canvas = labCardCanvas(spec);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${spec.big}`);
    preview.replaceChildren(canvas);
  };
  const blob = () => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(Error('png'))), 'image/png'));
  const name = `chess-lab-${spec.tool}${cardStory ? '-story' : ''}.png`;
  const actions = {
    png: async () => {
      await draw();
      const url = URL.createObjectURL(await blob()),
        a = document.createElement('a');
      a.href = url;
      a.download = `chess-lab-${spec.tool}${cardStory ? '-story' : ''}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    native: async () => navigator.share({ files: [new File([await blob()], name, { type: 'image/png' })], text: link || '' }),
    link: async () => {
      await navigator.clipboard.writeText(link);
      labSay(status, t('lab.copied'));
    },
  };
  container.querySelectorAll('[data-do]').forEach(
    (b) => (b.onclick = () => actions[b.dataset.do]().catch((error) => error.name !== 'AbortError' && labSay(status, t('share.blocked'), true))),
  );
  bindFormat(container, draw);
  if (navigator.canShare?.({ files: [new File([], 'a.png', { type: 'image/png' })] })) container.querySelector('[data-do=native]').hidden = false;
  draw();
}
const labLinkTo = (tool, extra = {}, list = lab.cast) => {
  const params = new URLSearchParams({ lab: tool });
  if (list.length) params.set('players', list.map((p) => `${p.platform}:${p.name}`).join(','));
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return `${isLocal() ? PUBLIC_URL : location.origin + location.pathname}?${params.toString().replace(/%3A/g, ':').replace(/%2C/g, ',')}`;
};
const labQuery = () => {
  if (lab.tool === 'survival') return '?lab=survival';
  if (!lab.tool) return labLinkTo('hub').replace(/^[^?]*/, '');
  const extra = {};
  if (lab.tool === 'who' && lab.keep.seed) Object.assign(extra, { seed: lab.keep.seed, n: lab.keep.who?.rounds, g: lab.keep.who?.games });
  if (lab.tool === 'stream') for (const key of ['room', 'server']) if (lab.params?.get(key)) extra[key] = lab.params.get(key);
  const link = new URL(labLinkTo(lab.tool, extra));
  return link.search.replace(/%3A/g, ':').replace(/%2C/g, ',');
};

// ---- What has been played: results and badges, kept in this browser -------------
const LAB_HISTORY = 'lda-lab-history';
function labHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(LAB_HISTORY));
    return Array.isArray(list) ? list.filter((r) => r && LAB_TOOLS.includes(r.tool) && Number.isFinite(r.t)) : [];
  } catch {
    return [];
  }
}
// ``record``: {tool, score?, of?, points?, flags?: [badge ids], note?}
function labRecord(record) {
  const before = new Set(labEarned());
  lab.memory = [...labHistory(), { t: Date.now(), ...record }].slice(-200);
  try {
    localStorage.setItem(LAB_HISTORY, JSON.stringify(lab.memory));
  } catch {
    // The history then lasts until the page is closed.
  }
  const fresh = labEarned().filter((id) => !before.has(id));
  if (fresh.length) labToast(t('lab.badge.new', { name: fresh.map((id) => t(`lab.badge.${id}`)).join(', ') }));
  labPaintRecords();
}
const LAB_BADGES = ['first', 'eye', 'streak', 'mirror', 'detective', 'agent', 'master', 'showman', 'butterfly', 'traveller', 'all'];
// Each badge is a fact about the history: nothing is stored apart from it.
function labEarned(list = labHistory()) {
  const flags = new Set(list.flatMap((r) => r.flags || []));
  if (list.length) flags.add('first');
  if (new Set(list.map((r) => r.tool)).size === LAB_TOOLS.length) flags.add('all');
  return LAB_BADGES.filter((id) => flags.has(id));
}
const labBest = (tool) => labHistory().filter((r) => r.tool === tool && r.of).sort((a, b) => (b.points ?? b.score) - (a.points ?? a.score))[0];
const labRecordText = (r) => (r.points != null ? t('lab.points', { n: num(r.points) }) : r.of ? t('lab.score', { a: r.score, b: r.of }) : Array.isArray(r.note) ? t(...r.note) : r.note || t('lab.done'));
function labToast(text) {
  const node = document.createElement('p');
  node.className = 'lab-toast';
  node.setAttribute('role', 'status');
  node.textContent = text;
  labRoot().append(node);
  setTimeout(() => node.remove(), 4200);
}
// Square confetti from the middle of ``node``.
function labBurst(node, amount = 36) {
  if (labStill() || !node) return;
  const box = node.getBoundingClientRect(),
    colors = Object.values(LAB_ACCENT);
  for (let i = 0; i < amount; i++) {
    const bit = document.createElement('i');
    bit.className = 'lab-bit';
    bit.style.cssText = `left:${box.left + box.width / 2}px;top:${box.top + Math.min(box.height / 2, 200)}px;background:${colors[i % colors.length]}`;
    document.body.append(bit);
    const x = (Math.random() - 0.5) * 520,
      y = -80 - Math.random() * 220;
    bit.animate(
      [{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${x * 0.7}px,${y}px) rotate(180deg)`, opacity: 1, offset: 0.45 }, { transform: `translate(${x}px,${y + 360}px) rotate(420deg)`, opacity: 0 }],
      { duration: 900 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.4,1)' },
    ).onfinish = () => bit.remove();
  }
}
// The numbers of a game in play: [[label, value, class]].
const labHud = (items) => `<dl class="lab-hud">${items.map(([label, value, kind]) => `<div class="${kind || ''}"><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
const labDots = (total, at, marks) =>
  `<ol class="lab-dots${total > 15 ? ' long' : ''}" aria-label="${esc(t('lab.progress', { a: Math.min(at + 1, total), b: total }))}">${Array.from({ length: total }, (_, i) => `<li class="${marks[i] === true ? 'good' : marks[i] === false ? 'bad' : ''}${i === at ? ' now' : ''}"></li>`).join('')}</ol>`;

// A whole game in a window of its own: a large board and the moves beside it.
function labViewer(title, positions, { flip = false, at = 0, link = '' } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'lab-viewer';
  dialog.innerHTML = `<header><h3>${title}</h3><button type="button" data-close aria-label="${esc(t('lab.close'))}">×</button></header><div class="lab-viewer-body"><div data-board></div><div><ol class="lab-moves" data-moves>${positions
    .slice(1)
    .map((p, i) => `<li>${i % 2 ? '' : `<i>${i / 2 + 1}.</i>`}<button type="button" data-ply="${i + 1}">${esc(p.san)}</button></li>`)
    .join('')}</ol>${link}</div></div>`;
  labRoot().append(dialog);
  const replay = labReplay(dialog.querySelector('[data-board]'), positions, {
    flip, at,
    onStep: (ply) => dialog.querySelectorAll('[data-ply]').forEach((b) => b.classList.toggle('on', Number(b.dataset.ply) === ply)),
  });
  dialog.querySelectorAll('[data-ply]').forEach((b) => (b.onclick = () => replay.show(Number(b.dataset.ply))));
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  dialog.onclick = (event) => event.target === dialog && dialog.close();
  dialog.showModal();
  dialog.querySelector('.lab-replay').focus();
}

// ---- The shell -----------------------------------------------------------------
const labIcon = (id) =>
  `<svg viewBox="0 0 5 7" aria-hidden="true"><path fill="currentColor" d="${LAB_ICONS[id].split(' ').flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `M${x} ${y}h1v1h-1z` : ''))).join('')}"/></svg>`;
// The name of the Lab, set in squares.
const LAB_GLYPHS = {
  C: '.### #... #... #... .###', H: '#..# #..# #### #..# #..#', E: '#### #... ###. #... ####', S: '.### #... .##. ...# ###.',
  L: '#... #... #... #... ####', A: '.##. #..# #### #..# #..#', B: '###. #..# ###. #..# ###.',
};
function labWordmark(text) {
  let x = 0,
    path = '';
  for (const c of text) {
    if (c === ' ') {
      x += 3;
      continue;
    }
    LAB_GLYPHS[c].split(' ').forEach((row, y) => [...row].forEach((bit, i) => bit === '#' && (path += `M${x + i} ${y}h1v1h-1z`)));
    x += 5;
  }
  return `<svg class="lab-word" viewBox="0 0 ${x - 1} 5" role="img" aria-label="${esc(text)}"><path fill="currentColor" d="${path}"/></svg>`;
}
// The same sun and moon as in the analytics header.
const labThemeIcon = (light) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${light ? '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>' : '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>'}</svg>`;
function labBar() {
  const light = isLight();
  return `<header class="lab-top"><button type="button" class="lab-home" data-tool="" aria-current="${lab.tool ? 'false' : 'page'}">${labWordmark('CHESS LAB')}</button>
    <button type="button" class="lab-menu" id="lab-menu" aria-expanded="false" aria-controls="lab-rank"><span>${t(lab.tool ? `lab.${lab.tool}.short` : 'lab.files')}</span></button>
    <nav class="lab-rank" id="lab-rank" aria-label="${esc(t('lab.files'))}">${['survival', ...LAB_TOOLS].map(
      (id) => `<button type="button" data-tool="${id}" aria-current="${id === lab.tool ? 'page' : 'false'}" style="--tool:${LAB_ACCENT[id]}" title="${esc(t(`lab.${id}.name`))}">${labIcon(id)}<span>${t(`lab.${id}.short`)}</span></button>`,
    ).join('')}</nav>
    <div class="lab-tools"><button type="button" id="lab-theme" aria-label="${esc(t(light ? 'lab.dark' : 'lab.light'))}" title="${esc(t(light ? 'lab.dark' : 'lab.light'))}">${labThemeIcon(light)}</button>
    <div class="lab-lang" role="group" aria-label="${esc(t('header.language'))}">${['en', 'ru'].map((code) => `<button type="button" data-lab-lang="${code}" lang="${code}" aria-pressed="${language === code}">${code.toUpperCase()}</button>`).join('')}</div>
    <button type="button" id="lab-exit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 4 12l7 7M4 12h16"/></svg><span>${t('lab.back')}</span></button></div></header>`;
}
function labCastSummary() {
  const list = lab.cast.map((p) => p.name).join(', ');
  return lab.cast.length ? `${t('lab.cast')}: <b>${esc(list)}</b>` : t('lab.cast');
}
function labRender() {
  const root = labRoot();
  if (!lab.open) return;
  labStopTimers();
  lab.run++;
  lab.keys = null;
  labPlaying(false);
  root.querySelectorAll('dialog').forEach((d) => d.remove());
  const tool = lab.tool;
  root.style.setProperty('--tool', tool ? LAB_ACCENT[tool] : '#ffe14d');
  root.dataset.tool = tool || 'hub';
  const survivalOn = tool === 'survival';
  if (survivalOn) {
    root.innerHTML = `${labBar()}<div class="sv-page" id="lab-main"></div>`;
  } else if (!tool) {
    root.innerHTML = labBar() + `<div class="lab-hub" id="lab-main"></div>`;
  } else {
    const best = labBest(tool);
    root.innerHTML = `${labBar()}<div class="lab-banner"><div class="lab-banner-text"><h1>${t(`lab.${tool}.name`)}</h1><p>${t(`lab.${tool}.lead`)}</p>${best ? `<p class="lab-best">${t('lab.best', { v: labRecordText(best) })}</p>` : ''}</div><ol class="lab-how" aria-label="${esc(t('lab.how'))}">${[1, 2, 3].map((n) => `<li>${t(`lab.${tool}.step${n}`)}</li>`).join('')}</ol></div>
      <div class="lab-body">${tool === 'chain' ? '' : labCastBar()}<div class="lab-main" id="lab-main"></div></div>`;
  }
  $('#lab-exit').onclick = () => (location.hostname === 'lab.chesspixels.com' ? location.assign(siteUrl('main', labBack())) : closeLab());
  // On a phone the games are behind one button.
  $('#lab-menu').onclick = () => $('#lab-menu').setAttribute('aria-expanded', String($('#lab-rank').classList.toggle('open')));
  root.querySelectorAll('[data-lab-lang]').forEach((b) => (b.onclick = () => document.querySelector(`.lang-switch [data-lang="${b.dataset.labLang}"]`).click()));
  $('#lab-theme').onclick = () => {
    setTheme(isLight() ? 'dark' : 'light');
    const light = isLight();
    const button = $('#lab-theme');
    button.innerHTML = labThemeIcon(light);
    button.title = t(light ? 'lab.dark' : 'lab.light');
    button.setAttribute('aria-label', button.title);
  };
  root.querySelectorAll('[data-tool]').forEach((b) => b.tagName === 'BUTTON' && (b.onclick = () => (b.dataset.tool === 'survival' && lab.tool !== 'survival' && survivalNew({ intro: true }), labShow(b.dataset.tool || null))));
  if (!tool) return labHub($('#lab-main'));
  if (survivalOn) return survivalView($('#lab-main'));
  if (tool !== 'chain') labBindCast();
  LAB_VIEWS[tool]($('#lab-main'));
}
// While a game is on, the banner and the players step aside and the board gets the screen.
const labPlaying = (on) => labRoot().classList.toggle('playing', on);
function labShow(tool) {
  // Leaving the round ends it: its clock must not run unseen.
  if (tool !== 'survival') {
    survival = null;
    survivalChatStop();
  }
  if (tool !== lab.tool && !lab.cast.length) lab.castOpen = null;
  lab.tool = tool;
  if (tool) track('lab_tool_opened', { tool });
  labRender();
  syncAddress();
  scrollTo(0, 0);
  labRoot().querySelector(`[data-tool="${tool || ''}"]`)?.focus({ preventScroll: true });
}
const LAB_VIEWS = {};
// Number keys answer in the games that offer numbered choices.
addEventListener('keydown', (event) => {
  if (!lab.open || !lab.keys || event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName) || document.querySelector('dialog[open]')) return;
  lab.keys(event);
});

// The report that the Lab was opened from, for as long as this tab lives.
const LAB_BACK = 'lda-lab-back';
function labBack(value) {
  try {
    if (value !== undefined) sessionStorage.setItem(LAB_BACK, reportQuery(value));
    return reportQuery(sessionStorage.getItem(LAB_BACK));
  } catch {
    return '';
  }
}
// The player of the report comes first; nobody who was added before leaves the list.
function labJoin(platform, name) {
  if (!PLATFORMS[platform] || !LINK_USER.test(name || '')) return;
  const id = labId(platform, name);
  if (!lab.cast.some((p) => p.id === id) && (lab.cast.length >= LAB_MAX_CAST || !labAdd(platform, name, { load: false }))) return;
  lab.cast.sort((a, b) => (b.id === id) - (a.id === id));
  labSaveCast();
}

function openLab(params = new URLSearchParams()) {
  if (params.has('back')) labBack(params.get('back'));
  const wanted = params.get('lab');
  lab.tool = LAB_TOOLS.includes(wanted) || wanted === 'survival' ? wanted : null;
  survival = null;
  lab.params = params;
  const listed = (params.get('players') || '')
    .split(',')
    .map((part) => part.split(':'))
    .filter(([platform, name]) => PLATFORMS[platform] && LINK_USER.test(name || ''))
    .slice(0, LAB_MAX_CAST);
  if (listed.length) {
    lab.cast = [];
    lab.keep = {};
    listed.forEach(([platform, name]) => labAdd(platform, name, { load: false }));
  } else {
    if (!lab.cast.length) labStoredCast().forEach(([platform, name]) => labAdd(platform, name, { load: false }));
    // The player on screen joins by themselves.
    const d = state.dataset;
    if (wanted === 'fix') delete lab.keep.fix; // ask about the player who just came
    if (params.get('me')) labJoin(...params.get('me').split(':'));
    else if (isLive(d)) labJoin(d.platform, d.username);
  }
  lab.open = true;
  document.body.classList.add('in-lab');
  labRoot().hidden = false;
  labRender();
  syncAddress(true);
  track('lab_tool_opened', { tool: lab.tool || 'hub' });
  scrollTo(0, 0);
  // One after another: the sites ask for one request at a time.
  lab.cast.reduce((before, player) => before.then(() => (player.status === 'idle' ? labLoad(player) : null)), Promise.resolve());
}
function closeLab() {
  if (!lab.open) return;
  survivalChatStop();
  lab.open = false;
  lab.run++;
  labStopTimers();
  labRoom.leave?.();
  document.body.classList.remove('in-lab');
  labRoot().hidden = true;
  $('#lab-open').setAttribute('aria-pressed', 'false');
  moveInk(); // the board is visible again and can be measured
  syncAddress();
}
const labRoom = {};
