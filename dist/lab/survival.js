// Pixel Survival: a few hard moments of one real game, fifteen seconds each, one life.
// Every legal move of every moment was scored in advance (survival-data.js), so the
// round needs no engine and everyone who plays it is judged by the same numbers.
const SURVIVAL_SECONDS = 15;
const SURVIVAL_LIMIT = 10; // points of winning chances a move may lose
const SURVIVAL_EASY = 0.35; // a moment where a larger share of the moves survives is skipped
// The best move takes back the piece that has just taken something.
function survivalRecapture(moment) {
  const to = moment.last.slice(2, 4);
  if (moment.top.slice(2, 4) !== to) return false;
  return moment.fen
    .split(' ')[0]
    .split('/')
    [8 - Number(to[1])].replace(/\d/g, (n) => '.'.repeat(Number(n)))[to.charCodeAt(0) - 97] !== '.';
}
const SURVIVAL_PATH = '/survival';

// A queen, one cell at a time.
const SURVIVAL_QUEEN = [
  '.......##.......', '.......##.......', '.##....##....##.', '.##...####...##.', '..##..####..##..', '..###.####.###..',
  '..############..', '...##########...', '...##########...', '....########....', '....########....', '.....######.....',
  '....########....', '..############..', '..############..', '.##############.',
];
const survivalCells = SURVIVAL_QUEEN.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? [x, y] : null)).filter(Boolean));
// A fixed scatter, so that the same cells fall every time the screen is redrawn.
const survivalNoise = (x, y) => ((x * 73 + y * 151 + x * y * 37) % 101) / 101;
const survivalOrder = [...survivalCells].sort((a, b) => survivalNoise(...a) - survivalNoise(...b));

// ``lost``: the share of the queen that has already fallen. Without it the queen
// keeps crumbling and rebuilding.
function survivalQueen(lost = null) {
  const gone = lost === null ? 0 : Math.round(survivalOrder.length * lost);
  const cells = survivalOrder
    .map(([x, y], i) => {
      const noise = survivalNoise(y, x);
      const kind = lost === null ? (i % 3 === 0 ? 'loop' : '') : i < gone ? 'gone' : '';
      return `<rect class="${kind}" x="${x}" y="${y}" width=".92" height=".92" style="--d:${(noise * 1.6).toFixed(2)}s;--dx:${((survivalNoise(x, x + y) - 0.5) * 5).toFixed(1)}px"/>`;
    })
    .join('');
  return `<svg class="sv-queen" viewBox="0 0 16 19" aria-hidden="true">${cells}</svg>`;
}

const SURVIVAL_GLYPHS = {
  P: '###. #..# ###. #... #...', I: '### .#. .#. .#. ###', X: '#..# #..# .##. #..# #..#', E: '#### #... ###. #... ####',
  L: '#... #... #... #... ####', S: '.### #... .##. ...# ###.', U: '#..# #..# #..# #..# .##.', R: '###. #..# ###. #.#. #..#',
  V: '#...# #...# #...# .#.#. ..#..', A: '.##. #..# #### #..# #..#',
};
function survivalWord(text) {
  let x = 0,
    path = '';
  for (const c of text) {
    const rows = SURVIVAL_GLYPHS[c].split(' ');
    rows.forEach((row, y) => [...row].forEach((bit, i) => bit === '#' && (path += `M${x + i} ${y}h1v1h-1z`)));
    x += rows[0].length + 1;
  }
  return `<svg class="sv-word-part" viewBox="0 0 ${x - 1} 5"><path fill="currentColor" d="${path}"/></svg>`;
}
const survivalTitle = (tag) =>
  `<${tag} class="sv-title" aria-label="Pixel Survival">${survivalWord('PIXEL')}${survivalWord('SURVIVAL')}</${tag}>`;

// The strip above the lobby.
const survivalStrip = () =>
  `<section class="sv-strip" aria-label="Pixel Survival">${survivalQueen()}<div class="sv-strip-text">${survivalTitle('h3')}<p>${t('sv.what', { s: SURVIVAL_SECONDS })}</p></div><div class="sv-strip-go"><button type="button" class="sv-play" id="sv-strip-play">${t('sv.play')}</button><button type="button" class="sv-strip-chat" id="sv-strip-chat">${t('sv.chat.open')}</button></div></section>`;
function survivalBindStrip() {
  $('#sv-strip-play').onclick = () => {
    survivalNew();
    labShow('survival');
  };
  $('#sv-strip-chat').onclick = () => {
    survivalNew({ intro: true });
    labShow('survival');
  };
}

// ---- The round --------------------------------------------------------------------
let survival = null; // {game, at, marks, phase: 'intro'|'play'|'shown'|'end', pick, move, deadline}

function survivalGameIndex() {
  const asked = Number(lab.params?.get('g'));
  if (asked >= 1 && asked <= SURVIVAL_GAMES.length) {
    lab.params.delete('g');
    return asked - 1;
  }
  // The first game is any of them, then they go in turn, so none repeats early.
  let last = null;
  try {
    last = localStorage.getItem('lda-survival-last');
  } catch {
    // Any game will do.
  }
  return last == null ? Math.floor(Math.random() * SURVIVAL_GAMES.length) : (Number(last) + 1) % SURVIVAL_GAMES.length;
}
function survivalNew({ intro = false, game = survivalGameIndex() } = {}) {
  survival = { game, at: 0, marks: [], phase: intro ? 'intro' : 'play', pick: null, move: null, deadline: 0 };
  if (!intro) survivalStartClock();
}
function survivalStartClock() {
  survival.phase = 'play';
  survival.pick = survival.move = survival.held = null;
  survival.seconds = survivalSeconds();
  survival.deadline = Date.now() + survival.seconds * 1000;
  survivalChatRound();
  try {
    localStorage.setItem('lda-survival-last', String(survival.game));
  } catch {
    // Only the order of games is lost.
  }
}
const survivalMoment = () => SURVIVAL_GAMES[survival.game].moments[survival.at];
const survivalFails = (moment, uci) => !uci || moment.best - moment.ev[uci] > SURVIVAL_LIMIT;
const survivalDead = () => survival.marks.includes(false);
// The number of moments lived through before the first mistake.
const survivalReach = (marks) => (marks.includes(false) ? marks.indexOf(false) : marks.length);

// Short notation for a legal move: the list of legal moves settles any ambiguity.
function survivalSan(moment, uci) {
  const at = Object.fromEntries(labSquares(moment.fen).map((s) => [`${String.fromCharCode(97 + s.col)}${8 - s.row}`, s.piece]));
  const from = uci.slice(0, 2),
    to = uci.slice(2, 4),
    piece = at[from].toLowerCase(),
    takes = Boolean(at[to]) || (piece === 'p' && from[0] !== to[0]);
  if (piece === 'k' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) return to[0] === 'g' ? 'O-O' : 'O-O-O';
  if (piece === 'p') return `${takes ? `${from[0]}x` : ''}${to}${uci[4] ? `=${uci[4].toUpperCase()}` : ''}`;
  const rivals = Object.keys(moment.ev).filter((m) => m.slice(2, 4) === to && m.slice(0, 2) !== from && at[m.slice(0, 2)] === at[from]);
  let which = '';
  if (rivals.length) which = !rivals.some((m) => m[0] === from[0]) ? from[0] : !rivals.some((m) => m[1] === from[1]) ? from[1] : from;
  return `${piece.toUpperCase()}${which}${takes ? 'x' : ''}${to}`;
}
// The position after a move known to be legal, for showing it on the board.
function survivalAfter(fen, uci) {
  const grid = Array.from({ length: 8 }, () => Array(8).fill(''));
  for (const { piece, col, row } of labSquares(fen)) grid[row][col] = piece;
  const a = labAt(uci.slice(0, 2)),
    b = labAt(uci.slice(2, 4));
  let piece = grid[a.row][a.col];
  if (piece.toLowerCase() === 'p' && a.col !== b.col && !grid[b.row][b.col]) grid[a.row][b.col] = '';
  if (piece.toLowerCase() === 'k' && Math.abs(a.col - b.col) === 2) {
    const rook = b.col > a.col ? 7 : 0;
    grid[a.row][(a.col + b.col) / 2] = grid[a.row][rook];
    grid[a.row][rook] = '';
  }
  if (uci[4]) piece = piece === 'P' ? uci[4].toUpperCase() : uci[4];
  grid[b.row][b.col] = piece;
  grid[a.row][a.col] = '';
  return grid.map((row) => row.reduce((s, c) => (c ? s + c : /\d$/.test(s) ? s.slice(0, -1) + (Number(s.slice(-1)) + 1) : s + '1'), '')).join('/');
}

function survivalAnswer(uci) {
  if (survival?.phase !== 'play') return;
  const moment = survivalMoment(),
    wasAlive = !survivalDead();
  survival.move = uci;
  survival.marks.push(!survivalFails(moment, uci));
  survival.phase = 'shown';
  survival.fell = wasAlive && survivalDead();
  survivalChatReveal(moment);
  labRender();
  $('#sv-next')?.focus({ preventScroll: true });
}
function survivalNext() {
  if (survival.at + 1 >= SURVIVAL_GAMES[survival.game].moments.length) {
    survival.phase = 'end';
    track('lab_survival_finished', { reached: survivalReach(survival.marks) });
  } else {
    survival.at++;
    survivalStartClock();
  }
  labRender();
  scrollTo(0, 0);
}

const survivalDots = (total) =>
  `<ol class="sv-dots" aria-label="${esc(t('sv.moment', { a: survival.at + 1, b: total }))}">${Array.from({ length: total }, (_, i) => {
    const mark = survival.marks[i];
    const ghost = mark !== undefined && survival.marks.slice(0, i).includes(false);
    return `<li class="${mark === true ? 'good' : mark === false ? 'bad' : ''}${ghost ? ' ghost' : ''}${i === survival.at && survival.phase !== 'end' ? ' now' : ''}"></li>`;
  }).join('')}</ol>`;

function survivalIntro(node) {
  node.innerHTML = `<section class="sv-intro">${survivalQueen()}${survivalTitle('h1')}<p class="sv-slogan">${t('sv.slogan')}</p><p class="sv-rules">${t('sv.rules', { s: survivalSeconds() })}</p><button type="button" class="sv-play" id="sv-start">${t('sv.play')}</button><div id="sv-chat-join"></div><p class="sv-fine">${t('sv.fine')}</p></section>`;
  survivalChatForm(node.querySelector('#sv-chat-join'));
  $('#sv-start').onclick = () => {
    survivalStartClock();
    labRender();
    scrollTo(0, 0);
  };
}

function survivalBoard(node) {
  const game = SURVIVAL_GAMES[survival.game],
    moment = survivalMoment(),
    total = game.moments.length,
    shown = survival.phase === 'shown',
    good = survival.marks[survival.at],
    ghost = survivalDead() && !survival.fell && survival.marks.length > (shown ? survivalReach(survival.marks) : -1);
  const fen = shown && survival.move ? survivalAfter(moment.fen, survival.move) : moment.fen;
  const last = shown ? survival.move : moment.last;
  let verdict = '',
    spots = [];
  if (shown) {
    // The strongest move is framed on the board too, not only named in the text.
    if (moment.top !== survival.move) spots = [moment.top.slice(0, 2), moment.top.slice(2, 4)].map((square) => [square, 'good']);
    const mine = survival.move ? survivalSan(moment, survival.move) : null;
    const heading = !good ? (survival.fell ? t('sv.out') : t('sv.miss')) : ghost ? t('sv.ghost.good') : t('sv.alive');
    const lines = [
      mine ? t(good ? 'sv.yours.good' : 'sv.yours.bad', { move: mine, limit: SURVIVAL_LIMIT, lost: Math.max(0, (good ? Math.round : Math.ceil)(moment.best - moment.ev[survival.move])) }) : t('sv.late'),
    ];
    const frame = moment.top === survival.move ? '' : '<i class="sv-frame"></i>';
    if (moment.top === moment.played) lines.push(frame + t('sv.agree', { move: survivalSan(moment, moment.top) }));
    else {
      lines.push(t('sv.original', { move: survivalSan(moment, moment.played) }));
      if (frame) lines.push(frame + t('sv.engine', { move: survivalSan(moment, moment.top) }));
    }
    lines.push(t('sv.share.of', { a: moment.ok, b: Object.keys(moment.ev).length }));
    verdict = `<div class="sv-verdict ${good ? 'good' : 'bad'}">${survival.fell ? survivalQueen(1) : ''}<h2>${heading}</h2><p class="sv-main">${lines[0]}</p><button type="button" class="sv-play" id="sv-next">${t(survival.at + 1 >= total ? 'sv.result' : survival.fell ? 'sv.ghost.go' : 'sv.next')}</button>${lines.slice(1).map((l) => `<p>${l}</p>`).join('')}${survival.fell && survival.at + 1 < total ? `<p class="sv-note">${t('sv.ghost.hint')}</p>` : ''}</div>`;
  }
  node.innerHTML = `<section class="sv-game${ghost ? ' is-ghost' : ''}">
    <div class="sv-head">${survivalDots(total)}<p>${t('sv.moment', { a: survival.at + 1, b: total })}${ghost ? ` <b class="sv-tag">${t('sv.ghost')}</b>` : ''}</p></div>
    <div class="sv-board-wrap">
      <div class="sv-clock" role="timer" aria-label="${esc(t('sv.clock'))}"><i></i><span></span></div>
      <div class="sv-board">${boardSVG(fen, { last, spots })}${shown || survival.held ? '' : '<div class="sv-squares"></div>'}</div>
    </div>
    <div class="sv-side">${shown ? verdict : survival.held ? `<h2>${t('sv.chat.held')}</h2><p>${t('sv.chat.wait')}</p>` : `<h2>${t('sv.your.move')}</h2><p>${t('sv.tap')}</p>`}${svChat ? `<div class="sv-chat" id="sv-chat">${survivalChatPanel()}</div>${shown ? '' : `<button type="button" id="sv-reveal">${t('sv.chat.reveal')}</button>`}` : ''}</div></section>`;
  const clock = node.querySelector('.sv-clock');
  if (shown) {
    clock.style.visibility = 'hidden';
    labSlide(node.querySelector('.sv-board'), survival.move, false);
    $('#sv-next').onclick = survivalNext;
    return;
  }
  const layer = node.querySelector('.sv-squares');
  if (layer) survivalSquares(layer, moment);
  const reveal = node.querySelector('#sv-reveal');
  if (reveal) reveal.onclick = () => survivalAnswer(survival.held);
  const tick = () => {
    if (survival?.phase !== 'play') return;
    const left = Math.max(0, survival.deadline - Date.now());
    clock.firstElementChild.style.transform = `scaleX(${left / (survival.seconds * 1000)})`;
    clock.lastElementChild.textContent = Math.ceil(left / 1000);
    clock.classList.toggle('low', left <= 5000);
    if (!left) survivalAnswer(survival.held);
  };
  tick();
  labEvery(100, tick);
}

// Sixty-four buttons over the drawing: tap a piece, then where it goes.
function survivalSquares(layer, moment) {
  const moves = Object.keys(moment.ev);
  const at = Object.fromEntries(labSquares(moment.fen).map((s) => [`${String.fromCharCode(97 + s.col)}${8 - s.row}`, s.piece]));
  const names = Array.from({ length: 64 }, (_, i) => `${String.fromCharCode(97 + (i % 8))}${8 - Math.floor(i / 8)}`);
  layer.innerHTML = names
    .map((name) => `<button type="button" data-square="${name}" aria-label="${name}${at[name] ? ` ${t(`sv.piece.${at[name].toLowerCase()}`)}` : ''}" tabindex="${moves.some((m) => m.startsWith(name)) ? 0 : -1}"></button>`)
    .join('');
  const paint = () => {
    const targets = survival.pick ? moves.filter((m) => m.startsWith(survival.pick)).map((m) => m.slice(2, 4)) : [];
    layer.querySelectorAll('button').forEach((b) => {
      const name = b.dataset.square;
      b.classList.toggle('picked', name === survival.pick);
      b.classList.toggle('target', targets.includes(name));
      b.classList.toggle('taken', targets.includes(name) && Boolean(at[name]));
      if (targets.includes(name)) b.tabIndex = 0;
    });
  };
  layer.onclick = (event) => {
    const name = event.target.dataset?.square;
    if (!name) return;
    // A pawn reaching the last rank becomes a queen.
    const move = survival.pick && moves.find((m) => m === survival.pick + name || m === `${survival.pick}${name}q`);
    if (move && !svChat) return survivalAnswer(move);
    // With a chat watching, the streamer's move stays hidden until the clock stops.
    if (move) {
      survival.held = move;
      survival.pick = null;
      return labRender();
    }
    survival.pick = name !== survival.pick && moves.some((m) => m.startsWith(name)) ? name : null;
    paint();
  };
  paint();
}

function survivalEnd(node) {
  const game = SURVIVAL_GAMES[survival.game],
    total = game.moments.length,
    reach = survivalReach(survival.marks),
    theirs = survivalReach(game.moments.map((m) => !survivalFails(m, m.played))),
    name = game.author[language] || game.author.en;
  const versus = reach > theirs ? 'sv.beat' : reach === theirs ? (reach === total ? 'sv.both' : 'sv.tie') : 'sv.lost';
  const link = `${isLocal() ? PUBLIC_URL : `${location.origin}/`}survival?g=${survival.game + 1}`;
  const squares = survival.marks.map((ok, i) => (ok ? (i > reach ? '⬜' : '🟩') : '🟥')).join('');
  const big = reach === total ? t('sv.survived') : t('sv.reached', { a: reach, b: total });
  node.innerHTML = `<section class="sv-end"><div class="sv-end-main">${survivalQueen(1 - reach / total)}<h1>${big}</h1>${survivalDots(total)}
      ${survivalChatResult(reach, total)}<p class="sv-versus">${t(versus, { name, n: theirs + 1 })}</p>
      <p>${t('sv.game', { title: game.title[language] || game.title.en })}</p>
      <div class="sv-actions"><button type="button" class="sv-play" id="sv-copy">${t('sv.copy')}</button><button type="button" id="sv-again">${t('sv.another')}</button><button type="button" id="sv-same">${t('sv.same')}</button></div>
      <p id="sv-status" role="status"></p></div></section>`;
  $('#sv-copy').onclick = () =>
    navigator.clipboard
      .writeText(`Pixel Survival: ${big}\n${squares}\n${t('sv.dare')} ${link}`)
      .then(() => labSay($('#sv-status'), t('sv.copied')), () => labSay($('#sv-status'), t('share.blocked'), true));
  $('#sv-again').onclick = () => {
    survivalNew({ game: (survival.game + 1) % SURVIVAL_GAMES.length });
    labRender();
  };
  $('#sv-same').onclick = () => {
    survivalNew({ game: survival.game });
    labRender();
  };
  if (reach === total) labBurst(node.querySelector('.sv-queen'));
}

function survivalView(node) {
  if (!survival) survivalNew({ intro: true });
  if (survival.phase === 'intro') return survivalIntro(node);
  if (survival.phase === 'end') return survivalEnd(node);
  survivalBoard(node);
}
