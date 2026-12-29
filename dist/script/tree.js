// Opening tree, leak detector and board for the Openings section. The engine
// (tree.py) supplies every position, so no chess rules are repeated here.
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const PIECES = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const treeState = { color: 'white', min: 3, path: [], ahead: [], owner: '' };

const treeSample = () => ({ speed: datasetSpeeds().length ? state.speed : null });
const loadTree = () => report('tree', state.dataset, treeSample());

// "3.Bb5" or "3…a6": one move with its number. ``ply`` counts from 0.
const numbered = (move, ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}${move}`;

// The node each move of the path leads to; a path the tree no longer has is cut.
function treeWalk(tree) {
  const nodes = [];
  let children = tree.colors[treeState.color].c;
  for (const move of treeState.path) {
    const node = children.find((x) => x.m === move && x.n >= treeState.min);
    if (!node) break;
    nodes.push(node);
    children = node.c;
  }
  treeState.path = treeState.path.slice(0, nodes.length);
  return { nodes, next: children.filter((x) => x.n >= treeState.min) };
}

// Placement only (the first field of a FEN), seen from the player's side.
function boardHTML(fen, squares, flip, label) {
  const cells = fen.split('/').flatMap((rank) => [...rank].flatMap((c) => (c > '0' && c <= '9' ? Array(Number(c)).fill('') : [c])));
  const marked = squares ? [squares.slice(0, 2), squares.slice(2, 4)] : [];
  const order = [...Array(64).keys()];
  if (flip) order.reverse();
  return `<div class="board" role="img" aria-label="${esc(label)}">${order
    .map((i, at) => {
      const file = 'abcdefgh'[i % 8],
        rank = 8 - Math.floor(i / 8),
        piece = cells[i],
        side = piece && piece === piece.toUpperCase() ? 'w' : 'b';
      return `<span class="sq ${(i % 8) + Math.floor(i / 8) & 1 ? 'dark' : 'light'}${marked.includes(file + rank) ? ' moved' : ''}" data-square="${file + rank}"${piece ? ` data-piece="${piece}"` : ''}>${piece ? `<b class="pc pc-${side}" aria-hidden="true">${PIECES[piece.toLowerCase()]}\uFE0E</b>` : ''}${at % 8 === 0 ? `<i class="rank" aria-hidden="true">${rank}</i>` : ''}${at >= 56 ? `<i class="file" aria-hidden="true">${file}</i>` : ''}</span>`;
    })
    .join('')}</div>`;
}

// Links that open a game at the position on the board.
const branchLinks = (ids, color, ply) => numberedLinks((ids || []).map((id) => `${gameUrl(id, color)}#${ply}`));

const wdlBar = (x) =>
  `<span class="mu-bar wdl" aria-hidden="true">${[['a', x.w], ['d', x.d], ['b', x.l]].map(([cls, v]) => (v ? `<i class="${cls}" style="flex:${v} 1 0"></i>` : '')).join('')}</span>`;

const leakTag = (level) => `<span class="tag leak-tag ${level === 'clear' ? 'negative' : 'tag-maybe'}" title="${esc(t(level === 'clear' ? 'tag.sure.note' : 'tag.maybe.note'))}">${t(level === 'clear' ? 'tag.sure' : 'tag.maybe')}</span>`;

// An opening branch by the name players use, the colour and the moves. The first three
// half-moves come before the gambit is taken or refused, so that part of the name is left out.
const branchName = (x) => (x.name ? openingName((x.moves || []).length <= 3 ? x.name.replace(/ (Accepted|Declined)$/, '') : x.name) : '');
const branchTitle = (x) =>
  x.moves?.length ? t(x.name ? 'branch.title' : 'branch.unnamed', { name: branchName(x), color: t('with.' + x.color), line: moveText(x.moves) }) : `${openingName(x.name)} ${t('with.' + x.color)}`;
// Lichess has puzzles for these openings (lichess.org/training/openings); others get the list.
const PUZZLE_OPENINGS = new Set("Sicilian Defense|French Defense|Queen's Pawn Game|Italian Game|Caro-Kann Defense|Scandinavian Defense|Queen's Gambit Declined|English Opening|Ruy Lopez|Scotch Game|Indian Defense|Philidor Defense|King's Gambit Accepted|Zukertort Opening|Four Knights Game|Modern Defense|Pirc Defense|Vienna Game|Bishop's Opening|Slav Defense|King's Pawn Game|Queen's Gambit Accepted|Benoni Defense|Nimzowitsch Defense|Nimzo-Larsen Attack|King's Indian Defense|Alekhine Defense|Horwitz Defense|King's Gambit Declined|Englund Gambit|Owen Defense|Bird Opening|Dutch Defense|Petrov's Defense|Nimzo-Indian Defense|Van't Kruijs Opening|Semi-Slav Defense|Center Game|Hungarian Opening|Elephant Gambit|Ponziani Opening|Three Knights Opening|Blackmar-Diemer Gambit|Polish Opening|Rapport-Jobava System|Rat Defense|English Defense|Trompowsky Attack|Grunfeld Defense|King's Indian Attack|King's Gambit|Grob Opening|Danish Gambit Accepted|Danish Gambit|Van Geet Opening|King's Knight Opening|Old Indian Defense|Englund Gambit Declined|Tarrasch Defense|Blackmar-Diemer Gambit Accepted|Reti Opening|Catalan Opening|Mieses Opening|Queen's Indian Defense|London System|Latvian Gambit|St. George Defense|Torre Attack|Czech Defense|Mikenas Defense|Saragossa Opening|Duras Gambit|East Indian Defense|Richter-Veresov Attack|Latvian Gambit Accepted|Benko Gambit|Blackmar-Diemer Gambit Declined|Yusupov-Rubinstein System|Bogo-Indian Defense|Danish Gambit Declined|Borg Defense|Neo-Grunfeld Defense|Benko Gambit Accepted|Anderssen's Opening|Pterodactyl Defense|Kadas Opening|King's Pawn Opening|Polish Defense|Lion Defense|Slav Indian|Queen's Gambit|Barnes Opening|Mexican Defense|Queen's Indian Accelerated|Ware Opening|Canard Opening|Blumenfeld Countergambit|Rubinstein Opening|Ware Defense|Goldsmith Defense|Clemenz Opening|Pseudo Queen's Indian Defense|Barnes Defense|Paleface Attack|Carr Defense|Kangaroo Defense|Portuguese Opening|Wade Defense|Gunderam Defense|Benko Gambit Declined|Amar Opening|Amazon Attack|Lasker Simul Special|Semi-Slav Defense Accepted|Center Game Accepted|Sodium Attack|Robatsch Defense|Hippopotamus Defense|Fried Fox Defense".split('|'));
// Lichess writes Réti or Grünfeld with accents and addresses them without.
const openingFamily = (name) => String(name || '').split(':')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const openingSlug = (family) => family.replace(/['.,]/g, '').replace(/ /g, '_');
const puzzleLink = (x) => {
  const family = openingFamily(x.name);
  return `<a class="secondary go" href="https://lichess.org/training/${PUZZLE_OPENINGS.has(family) ? openingSlug(family) : 'openings'}" target="_blank" rel="noopener noreferrer">${t('advice.puzzles')} ↗</a>`;
};

// One flagged branch in words: what, how much, on how many games.
function leakItem(x, i) {
  const points = (v) => num(Math.round(Math.abs(v) * 100));
  const ids = x.lossIds.length ? x.lossIds : x.ids;
  return `<li class="leak"><p class="leak-line"><strong>${esc(branchTitle(x))}</strong> ${leakTag(x.level)}</p>
    <p class="muted">${gameCount(x.n)}</p>
    <p>${esc(t('leak.fact', { score: pct(x.s), drop: points(x.drop) }))} <span class="muted">${esc(x.high < 0 ? t('leak.range', { low: points(x.high), high: points(x.low), expected: pct(x.exp) }) : t('leak.rangeZero', { high: points(x.low), expected: pct(x.exp) }))}</span></p>
    <p class="leak-actions"><button type="button" class="secondary" data-leak="${i}">${t('leak.show')}</button><span>${x.lossIds.length ? t('leak.losses') : ''} ${branchLinks(ids, x.color, x.moves.length)}</span></p></li>`;
}

function leakList(tree) {
  if (tree.leaks.length) return `<ul class="leaks">${tree.leaks.map((x, i) => leakItem(x, i)).join('')}</ul>`;
  const rated = Math.max(tree.colors.white.rated, tree.colors.black.rated);
  return `<p class="muted">${esc(t(rated < tree.minLeak * 2 ? 'leak.few' : 'leak.none', { n: tree.minLeak }))}</p>`;
}

const leakMethod = (tree) => explain('common.how', t('leak.method', { n: tree.minLeak }), t('leak.note'));

function showLeak(tree, i) {
  const leak = tree.leaks[i];
  Object.assign(treeState, { color: leak.color, path: [...leak.moves], ahead: [], min: 3 });
}

// The node reached by a line of moves.
function treeNode(tree, color, moves) {
  let children = tree.colors[color].c,
    node = null;
  for (const move of moves) {
    node = children.find((x) => x.m === move);
    if (!node) return null;
    children = node.c;
  }
  return node;
}

// The first moves of an opening as this player reaches it: the shallowest position
// that carries its name, followed down its biggest branch.
function openingLine(tree, name, color) {
  // The same rule as features.family_of in the engine.
  const family = (value) => {
    const [head, rest = ''] = (value || '').split(':');
    const first = head.split(',')[0].trim();
    if (!["Queen's Pawn Game", "King's Pawn Game", 'Indian Defense'].includes(first)) return first;
    const line = rest.split(',')[0].trim().replace(/^Accelerated /, '');
    return / (System|Attack)$/.test(line) ? line : first;
  };
  let queue = tree.colors[color].c.map((node) => ({ node, path: [node.m] }));
  while (queue.length) {
    const found = queue.filter((q) => family(q.node.name) === name).sort((a, b) => b.node.n - a.node.n)[0];
    if (found) {
      let { node, path } = found;
      while (path.length < 6) {
        // A position without a name of its own still belongs to the line.
        const next = node.c.find((x) => family(x.name) === name) || (path.length < 4 && node.c.find((x) => !x.name));
        if (!next) break;
        node = next;
        path = [...path, next.m];
      }
      return { node, path };
    }
    queue = queue.flatMap((q) => q.node.c.map((node) => ({ node, path: [...q.path, node.m] })));
  }
  return null;
}

function drawLine(card, line, color) {
  const box = card.querySelector('.mini-board');
  if (!box) return;
  if (!line?.node) return box.remove();
  const moves = moveText(line.path);
  box.innerHTML = `${line.node.fen ? boardHTML(line.node.fen, line.node.sq, color === 'black', t('tree.position', { line: moves })) : ''}<p>${esc(moves)}</p>`;
}

// Advanced view: the tree, the board and every flagged branch.
function drawExplorer(box, tree) {
  const side = tree.colors[treeState.color];
  const { nodes, next } = treeWalk(tree);
  const node = nodes.at(-1),
    ply = nodes.length,
    total = node ? node.n : side.n,
    fen = tree.board ? (node ? node.fen : START_FEN) : null,
    line = nodes.length ? moveText(treeState.path) : t('tree.start');
  const colors = ['white', 'black']
    .map((c) => `<button type="button" data-tree-color="${c}" aria-pressed="${c === treeState.color}">${t('color.' + c)}</button>`)
    .join('');
  const mins = [3, 5, 10, 20].map((n) => [n, t('openings.plus', { n })]);
  const crumbs = [`<button type="button" data-crumb="0"${ply ? '' : ' aria-current="step"'}>${t('tree.start')}</button>`, ...treeState.path.map((m, i) => `<button type="button" data-crumb="${i + 1}"${i + 1 === ply ? ' aria-current="step"' : ''}>${esc(numbered(m, i))}</button>`)].join('');
  // Whose move is next decides how the continuations are called.
  const mine = (ply % 2 === 0) === (treeState.color === 'white');
  const rows = next
    .map((x) => `<li><button type="button" class="branch" data-move="${esc(x.m)}"><strong>${esc(numbered(x.m, ply))}</strong><span class="branch-n">${gameCount(x.n)} <small>${pct(x.n / total)}</small></span>${wdlBar(x)}<span class="branch-score">${pct(x.s)}<small>${x.exp == null ? '' : esc(t('tree.expected', { v: pct(x.exp) }))}</small></span><span class="branch-name">${x.flag ? leakTag(x.flag) : ''}${x.name ? esc(openingName(x.name)) : ''}</span></button></li>`)
    .join('');
  const facts = node
    ? `<p class="tree-facts">${esc(t('tree.facts', { games: gameCount(node.n), w: num(node.w), d: num(node.d), l: num(node.l), score: pct(node.s) }))}${node.opp ? ' ' + esc(t('tree.opponents', { r: num(node.opp) })) : ''}</p><p class="tree-games">${t('leak.games')} ${branchLinks(node.ids, treeState.color, ply)}</p>`
    : `<p class="tree-facts">${esc(t('tree.sample', { games: gameCount(side.n), color: t('color.' + treeState.color) }))}</p>`;
  const stop = ply >= tree.depth ? 'tree.depth' : side.n ? 'tree.end' : 'tree.noMoves';
  box.innerHTML = `<article class="card explorer"><h3 id="explorer-title">${t('tree.title')}</h3><p class="card-sub">${esc(t('tree.sub', { speed: tree.speed ? speedName(tree.speed) : t('speed.all.inline') }))}</p>
      <div class="controls"><div class="seg" role="group" aria-label="${esc(t('openings.color'))}">${colors}</div><select id="tree-min" aria-label="${esc(t('openings.min'))}">${options(mins, treeState.min)}</select></div>
      <div class="explorer-grid">
        <div class="board-side">${fen ? boardHTML(fen, node?.sq, treeState.color === 'black', t('tree.position', { line })) : `<p class="notice">${t('tree.noBoard')}</p>`}
          <div class="board-nav" role="group" aria-label="${esc(t('tree.nav'))}"><button type="button" data-step="start" aria-label="${esc(t('tree.first'))}"${ply ? '' : ' disabled'}>⏮\uFE0E</button><button type="button" data-step="back" aria-label="${esc(t('tree.back'))}"${ply ? '' : ' disabled'}>◀\uFE0E</button><button type="button" data-step="next" aria-label="${esc(t('tree.next'))}"${next.length ? '' : ' disabled'}>▶\uFE0E</button></div>
          ${facts}</div>
        <div class="branch-side"><nav class="crumbs" aria-label="${esc(t('tree.line'))}">${crumbs}</nav>
          <h4>${t(mine ? 'tree.moves' : 'tree.replies')}</h4>${rows ? `<ul class="branches">${rows}</ul>` : `<p class="muted">${t(stop)}</p>`}
          ${side.noMoves ? `<p class="table-note">${esc(t('tree.without', { n: num(side.noMoves) }))}</p>` : ''}</div>
      </div></article>
    <article class="card gap"><h3>${t('leak.title')}</h3><p class="card-sub">${t('leak.subAll')}</p>${leakList(tree)}${leakMethod(tree)}</article>`;

  // Redraws in place and keeps the keyboard where it was.
  const redraw = (focus) => {
    drawExplorer(box, tree);
    (box.querySelector(focus) || box.querySelector('.crumbs [aria-current]'))?.focus({ preventScroll: true });
  };
  const forward = (move) => {
    if (treeState.ahead.at(-1) === move) treeState.ahead.pop();
    else treeState.ahead = [];
    treeState.path.push(move);
  };
  const back = (length) => {
    while (treeState.path.length > length) treeState.ahead.push(treeState.path.pop());
  };
  const step = (kind) => {
    if (kind === 'start') back(0);
    else if (kind === 'back') back(Math.max(0, treeState.path.length - 1));
    else if (next.length) forward(next.some((x) => x.m === treeState.ahead.at(-1)) ? treeState.ahead.at(-1) : next[0].m);
  };
  box.querySelectorAll('[data-step]').forEach(
    (b) => (b.onclick = () => (step(b.dataset.step), redraw(`[data-step="${b.dataset.step}"]:not(:disabled)`))),
  );
  box.querySelectorAll('[data-move]').forEach((b) => (b.onclick = () => (forward(b.dataset.move), redraw('.branch'))));
  box.querySelectorAll('[data-crumb]').forEach(
    (b) => (b.onclick = () => (back(Number(b.dataset.crumb)), redraw(`[data-crumb="${b.dataset.crumb}"]`))),
  );
  box.querySelectorAll('[data-tree-color]').forEach(
    (b) =>
      (b.onclick = () => {
        Object.assign(treeState, { color: b.dataset.treeColor, path: [], ahead: [] });
        redraw(`[data-tree-color="${treeState.color}"]`);
      }),
  );
  box.querySelectorAll('[data-leak]').forEach(
    (b) =>
      (b.onclick = () => {
        showLeak(tree, Number(b.dataset.leak));
        redraw('[data-step="back"]');
        $('#explorer-title').scrollIntoView({ block: 'start' });
      }),
  );
  box.querySelector('#tree-min').onchange = (e) => {
    treeState.min = Number(e.target.value);
    redraw('#tree-min');
  };
  box.querySelector('.board-side').onkeydown = (e) => {
    const kind = { ArrowLeft: 'back', ArrowRight: 'next', Home: 'start' }[e.key];
    if (!kind) return;
    e.preventDefault();
    step(kind);
    redraw('[data-step="back"]:not(:disabled), [data-step="next"]');
  };
}

// Puts the tree into the Openings section once its report is ready.
function mountTree() {
  const box = $('#tree-slot');
  if (!box || !state.dataset) return;
  const token = state.view,
    owner = state.dataset.username;
  if (treeState.owner !== owner) Object.assign(treeState, { owner, color: 'white', min: 3, path: [], ahead: [] });
  box.innerHTML = `<div class="card empty" role="status"><span class="spinner"></span> ${t('common.calculating')}</div>`;
  loadTree()
    .then((tree) => {
      if (token !== state.view || !box.isConnected) return;
      drawExplorer(box, tree);
    })
    .catch((error) => {
      if (box.isConnected) box.innerHTML = `<div class="card empty">${esc(errorText(error))}</div>`;
    });
}
