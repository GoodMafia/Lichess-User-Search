// Chess Lab: the seven tools that one person plays alone (the chain is chain.js, the stream stream.js).

// Runs ``task`` in ``node``, showing that it works and what went wrong. An answer
// that arrives after the screen has changed is dropped.
async function labRun(node, task, draw, busy = t('lab.busy')) {
  const run = lab.run;
  node.innerHTML = labBusy(busy);
  try {
    // Only the words change while waiting, so the spinner keeps turning.
    const result = await task((text) => {
      const line = run === lab.run && node.isConnected && node.querySelector('.lab-busy');
      if (line) line.lastChild.textContent = text;
    });
    if (run === lab.run && node.isConnected) draw(result);
  } catch (error) {
    console.warn('lab', error);
    if (run === lab.run && node.isConnected) node.innerHTML = labError(error);
  }
}
const labNeed = (node, count) => {
  if (lab.cast.length >= count) return false;
  node.innerHTML = `<p class="lab-wait">${t(count === 1 ? 'lab.need.one' : 'lab.need.two')}</p>`;
  return true;
};
const labSelect = (id, label, options) => `<label class="lab-field"><span>${label}</span><select id="${id}">${options}</select></label>`;
const labSide = (color) => t(color === 'white' ? 'lab.white' : 'lab.black');

// ---- a: Who played it? --------------------------------------------------------
const LAB_CHALLENGES = [
  ['elite', [['lichess', 'DrNykterstein'], ['lichess', 'alireza2003'], ['chesscom', 'Hikaru']]],
  ['blitz', [['lichess', 'penguingim1'], ['lichess', 'nihalsarin2004'], ['lichess', 'DrNykterstein']]],
  ['americans', [['chesscom', 'Hikaru'], ['chesscom', 'FabianoCaruana']]],
];
const LAB_SECONDS = 20;
const WHO_ROUNDS = [5, 10, 20, 30, 50];
const WHO_GAMES = [300, 1000];
const WHO_SET = 'lda-who-set';
// Length of a game and how far back it reaches: from a challenge link, else the last choice.
function whoSettings() {
  let kept = {};
  try {
    kept = JSON.parse(localStorage.getItem(WHO_SET)) || {};
  } catch {
    // Nothing stored: the defaults apply.
  }
  const pick = (list, ...values) => values.map(Number).find((v) => list.includes(v));
  return { rounds: pick(WHO_ROUNDS, lab.params?.get('n'), kept.rounds, 10), games: pick(WHO_GAMES, lab.params?.get('g'), kept.games, 300) };
}
const labMasterName = (name) => LAB_MASTERS.find((m) => m[1] === name)?.[2] || name;

// A ready set of masters: starts at once. The players who were here can be brought back.
function labChallenge(id) {
  const set = LAB_CHALLENGES.find((c) => c[0] === id)[1],
    known = (p) => LAB_CHALLENGES.some((c) => c[1].some((m) => m[0] === p.platform && m[1].toLowerCase() === p.name.toLowerCase()));
  if (lab.cast.some((p) => !known(p))) lab.before = lab.cast.map((p) => [p.platform, p.name]);
  const { timed = true, rounds, games } = lab.keep.who || {};
  labSetCast(set);
  lab.keep.who = { timed, ...(rounds ? { rounds, games } : whoSettings()), auto: true };
  lab.castOpen = false;
  labShow('who');
}
function labSetCast(list) {
  lab.cast = [];
  lab.keep = {};
  list.forEach(([platform, name]) => labAdd(platform, name, { load: false }));
}

LAB_VIEWS.who = (node) => {
  const game = (lab.keep.who ??= { timed: true });
  if (!game.rounds) Object.assign(game, whoSettings());
  node.innerHTML = `<div id="who"></div>`;
  const box = $('#who');
  let timer = null;
  const deal = (seed) => {
    lab.keep.seed = seed;
    syncAddress(true);
    const load = async (say) => {
      // Players read with a shorter history than asked for are read again.
      for (const player of lab.cast) {
        if (player.loading) await player.loading;
        if ((player.max || LAB_GAMES) < game.games && (player.status !== 'ready' || player.count >= LAB_GAMES - 10)) {
          player.max = game.games;
          player.status = 'idle';
        }
      }
      return labCall('who', lab.cast, { seed, rounds: game.rounds }, say);
    };
    labRun(box, load, (data) => {
      Object.assign(game, { data, at: 0, marks: [], points: 0, right: 0, streak: 0, best: 0, picked: null, left: null, recorded: false });
      paint();
      if (data.questions.length && data.questions.length < game.rounds) labToast(t('lab.who.fewer', { n: data.questions.length }));
    }, t('lab.wait'));
  };
  const stopClock = () => {
    clearInterval(timer);
    lab.timers.delete(timer);
    timer = null;
  };
  const answer = (id) => {
    const q = game.data.questions[game.at];
    if (game.picked != null) return;
    stopClock();
    game.picked = id;
    const right = id === q.answer;
    game.marks[game.at] = right;
    game.right += right;
    game.streak = right ? game.streak + 1 : 0;
    game.best = Math.max(game.best, game.streak);
    // 100 for the answer, up to 100 for speed, 25 more for each in the series.
    game.gain = right ? 100 + (game.timed ? Math.round((100 * Math.max(0, game.left)) / LAB_SECONDS) : 0) + 25 * (game.streak - 1) : 0;
    game.points += game.gain;
    paint();
    if (right) labBurst(box.querySelector('.lab-verdict'), game.streak >= 3 ? 60 : 26);
    $('#who-next').focus({ preventScroll: true });
  };
  const paint = () => {
    stopClock();
    lab.keys = null;
    const { data } = game;
    if (!data.questions.length) {
      box.innerHTML = `<p class="lab-wait">${t('lab.who.none')}</p>`;
      return;
    }
    if (game.at >= data.questions.length) return finish();
    labPlaying(true);
    const q = data.questions[game.at],
      side = q.ply % 2 ? 'black' : 'white',
      flip = side === 'black',
      done = game.picked != null;
    box.innerHTML = `${labHud([[t('lab.who.hud.points'), num(game.points), 'big'], [t('lab.who.hud.streak'), game.streak, game.streak >= 3 ? 'hot' : ''], [t('lab.who.hud.right'), `${game.right}/${game.marks.length}`], ...(game.timed ? [[t('lab.who.hud.time'), `<span id="who-clock">${done ? Math.ceil(game.left ?? 0) : ''}</span>`]] : [])])}
      ${labDots(data.questions.length, game.at, game.marks)}${game.timed ? '<div class="lab-fuse" aria-hidden="true"><i id="who-fuse"></i></div>' : ''}
      <div class="lab-duo"><div class="lab-stand"><div id="who-board"></div></div><div class="lab-panel">
      <h3>${t('lab.who.q', { side: labSide(side), san: `${Math.floor(q.ply / 2) + 1}${side === 'white' ? '.' : '…'} ${esc(q.san)}` })}</h3>
      <div class="lab-choices">${q.options
        .map((id, i) => `<button type="button" data-pick="${esc(id)}" ${done ? 'disabled' : ''} class="${done && id === q.answer ? 'is-right' : done && id === game.picked ? 'is-wrong' : ''}"><i>${i + 1}</i>${esc(labName(id))}</button>`)
        .join('')}</div><div id="who-after"></div></div></div>`;
    const board = $('#who-board');
    board.innerHTML = boardSVG(q.fen, { flip, last: q.last, label: t('lab.board') });
    if (done) {
      // The answer shown on the board: where the piece went.
      board.innerHTML = boardSVG(q.fen, { flip, last: q.uci, spots: [[q.uci.slice(2, 4), 'good']] });
      $('#who-after').innerHTML = `<p class="lab-verdict ${game.picked === q.answer ? 'good' : 'bad'}" role="status">${
        game.picked === q.answer ? `${t('lab.who.right', { name: esc(labName(q.answer)) })} <b class="lab-gain">+${game.gain}</b>` : t(game.picked === '' ? 'lab.who.late' : 'lab.who.wrong', { name: esc(labName(q.answer)) })
      }</p><button type="button" class="lab-go lab-big" id="who-next">${t('lab.next')}</button>
        <h4>${t('lab.who.there')}</h4><ul class="lab-reveal">${q.reveal
          .map((r) => `<li><b>${esc(labName(r.id))}</b><span>${r.moves.map((m) => `${esc(m.san)} <small>×${m.n}</small>`).join(' · ')}</span><span>${labPlayers(r.game)} ${labGameLink(r.game)}</span></li>`)
          .join('')}</ul>`;
      $('#who-next').onclick = () => {
        game.at++;
        game.picked = null;
        game.left = null;
        paint();
      };
      return;
    }
    box.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => answer(b.dataset.pick)));
    lab.keys = (event) => {
      const pick = q.options[Number(event.key) - 1];
      if (pick) answer(pick);
    };
    if (!game.timed) return;
    // The deadline survives a redraw, so a change of language gives no extra time.
    const until = Date.now() + (game.left ?? LAB_SECONDS) * 1000;
    const tick = () => {
      game.left = Math.max(0, (until - Date.now()) / 1000);
      const fuse = $('#who-fuse');
      if (!fuse) return stopClock();
      fuse.style.transform = `scaleX(${game.left / LAB_SECONDS})`;
      fuse.classList.toggle('low', game.left < 6);
      $('#who-clock').textContent = Math.ceil(game.left);
      if (!game.left) answer('');
    };
    timer = labEvery(100, tick);
    tick();
  };
  const finish = () => {
    labPlaying(false);
    const { data } = game,
      total = data.questions.length,
      last = data.questions.at(-1);
    if (!game.recorded) {
      game.recorded = true;
      labRecord({ tool: 'who', score: game.right, of: total, points: game.points, flags: [game.right === total && total >= 5 && 'eye', game.best >= 5 && 'streak'].filter(Boolean) });
    }
    box.innerHTML = `<div class="lab-finale"><p class="lab-kicker">${t('lab.who.done', { a: game.right, b: total })}</p><p class="lab-huge">${num(game.points)}</p><p>${t(game.right === total ? 'lab.who.rank3' : game.right * 2 >= total ? 'lab.who.rank2' : 'lab.who.rank1')}</p>${labDots(total, -1, game.marks)}<p>${t('lab.who.streak', { n: game.best })} · ${t('lab.who.shared', { n: data.shared })}</p><div class="lab-row"><button type="button" class="lab-go lab-big" id="who-again">${t('lab.again')}</button><button type="button" class="lab-big" id="who-menu">${t('lab.who.other')}</button></div><p class="lab-note">${t('lab.who.challenge')}</p><div id="who-share"></div></div>`;
    labBurst(box.querySelector('.lab-huge'), game.right * 10);
    $('#who-again').onclick = () => deal(labSeed());
    $('#who-menu').onclick = () => {
      lab.keep.who = { timed: game.timed, rounds: game.rounds, games: game.games };
      labRender();
    };
    labShareBlock($('#who-share'), {
      tool: 'who', title: t('lab.who.name'), big: `${num(game.points)} · ${t('lab.score', { a: game.right, b: total })}`,
      fen: last.fen, flip: last.ply % 2 === 1, last: last.last,
      rows: [[t('lab.cast'), lab.cast.map((p) => p.name).join(', ')], [t('lab.who.streak', { n: game.best }), ''], [t('lab.who.shared', { n: data.shared }), '']],
    }, labLinkTo('who', { seed: lab.keep.seed, n: game.rounds, g: game.games }));
  };
  if (game.data) return paint();
  const best = labBest('who');
  box.innerHTML = `<div class="lab-start"><div class="lab-start-main"><h3>${t('lab.who.yours')}</h3><p>${lab.cast.length >= 2 ? labCastSummary() : t('lab.need.two')}</p>
      <div class="lab-row">${labSelect('who-rounds', t('lab.who.rounds'), WHO_ROUNDS.map((n) => `<option value="${n}"${n === game.rounds ? ' selected' : ''}>${n}</option>`).join(''))}${labSelect('who-games', t('lab.who.games'), WHO_GAMES.map((n) => `<option value="${n}"${n === game.games ? ' selected' : ''}>${num(n)}</option>`).join(''))}</div>
      <label class="lab-check"><input type="checkbox" id="who-timed"${game.timed ? ' checked' : ''}><span>${t('lab.who.timed', { n: LAB_SECONDS })}</span></label>
      <button type="button" class="lab-go lab-big" id="who-start"${lab.cast.length >= 2 ? '' : ' disabled'}>${t('lab.who.start', { n: game.rounds })}</button></div>
    <div class="lab-challenges"><h3>${t('lab.who.challenges')}</h3>${LAB_CHALLENGES.map(([id, list]) => `<button type="button" data-challenge="${id}"><b>${t(`lab.who.ch.${id}`)}</b><small>${list.map((p) => esc(labMasterName(p[1]))).join(' · ')}</small></button>`).join('')}<p class="lab-note">${t('lab.who.chnote')}</p></div></div>`;
  $('#who-timed').onchange = () => (game.timed = $('#who-timed').checked);
  const keep = () => {
    game.rounds = Number($('#who-rounds').value);
    game.games = Number($('#who-games').value);
    $('#who-start').textContent = t('lab.who.start', { n: game.rounds });
    try {
      localStorage.setItem(WHO_SET, JSON.stringify({ rounds: game.rounds, games: game.games }));
    } catch {
      // The choice then lasts until the page is closed.
    }
  };
  $('#who-rounds').onchange = $('#who-games').onchange = keep;
  $('#who-start').onclick = () => deal(Number(lab.params?.get('seed')) || labSeed());
  box.querySelectorAll('[data-challenge]').forEach(
    (b) =>
      (b.onclick = () => labChallenge(b.dataset.challenge)),
  );
  // On a phone an open player form would push the ready challenges off the screen.
  if (!lab.cast.length && lab.castOpen == null && matchMedia('(max-width: 600px)').matches) {
    const cast = labRoot().querySelector('details.lab-cast');
    if (cast) cast.open = false;
  }
  if (game.auto) {
    game.auto = false;
    deal(labSeed());
  }
  if (best) box.querySelector('.lab-start-main').insertAdjacentHTML('afterbegin', `<p class="lab-best">${t('lab.best', { v: labRecordText(best) })}</p>`);
};

// ---- b: Chess Multiverse ------------------------------------------------------
const labShare = (x) => (x.n ? (x.w + x.d / 2) / x.n : 0.5);
const labWdl = (x) => `<div class="lab-wdl" role="img" aria-label="${esc(t('lab.wdl', { w: x.w, d: x.d, l: x.l }))}">${['w', 'd', 'l'].map((k) => (x[k] ? `<i class="${k}" style="flex:${x[k]}">${x[k]}</i>` : '')).join('')}</div>`;

// The tree of futures: a column for each half-move, thicker where more games went.
function labTreeSVG(root) {
  const nodes = [],
    links = [];
  let row = 0;
  const place = (node, depth, parent, path) => {
    const me = { node, depth, parent, path };
    nodes.push(me);
    const kids = node.children.map((child, i) => place(child, depth + 1, me, `${path}.${i}`));
    me.y = kids.length ? (kids[0].y + kids.at(-1).y) / 2 : row++;
    if (parent) links.push(me);
    return me;
  };
  place(root, 0, null, '0');
  const deep = Math.max(...nodes.map((n) => n.depth)),
    W = 128 * deep + 112,
    H = Math.max(1, row) * 54 + 8,
    x = (n) => 8 + n.depth * 128,
    y = (n) => 31 + n.y * 54;
  return `<svg class="lab-tree" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${links
    .map((n) => `<path style="stroke-width:${2 + (18 * n.node.n) / root.n}" d="M${x(n.parent) + 92} ${y(n.parent)}C${x(n.parent) + 112} ${y(n.parent)} ${x(n) - 20} ${y(n)} ${x(n)} ${y(n)}"/>`)
    .join('')}${nodes
    .map((n) => `<g role="button" tabindex="0" data-node="${n.path}" aria-label="${esc(`${n.node.san || t('lab.first')}, ${t('lab.games', { count: n.node.n })}`)}"><rect x="${x(n)}" y="${y(n) - 23}" width="96" height="46"/><rect class="score" x="${x(n)}" y="${y(n) + 17}" width="${96 * labShare(n.node)}" height="6"/><text x="${x(n) + 48}" y="${y(n) - 2}">${esc(n.node.san || '◆')}</text><text class="n" x="${x(n) + 48}" y="${y(n) + 13}">×${n.node.n}</text></g>`)
    .join('')}</svg>`;
}

// The end of a line for a caption: from the start of a move, never from its middle.
function labTail(line) {
  const parts = line.split(' ');
  let from = Math.max(0, parts.length - 3);
  while (from > 0 && !/^\d+\./.test(parts[from])) from--;
  return (from ? '… ' : '') + parts.slice(from).join(' ');
}

LAB_VIEWS.multi = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.multi ??= { filter: 'branches', chosen: null, data: {}, seen: new Set() });
  node.innerHTML = `<div class="lab-seg" role="group" aria-label="${esc(t('lab.multi.filter'))}">${['branches', 'crossover', 'both', 'mistakes']
    .map((f) => `<button type="button" data-filter="${f}" aria-pressed="${f === keep.filter}">${t('lab.multi.' + f)}</button>`)
    .join('')}</div><div id="multi"></div>`;
  const box = $('#multi');
  node.querySelectorAll('[data-filter]').forEach(
    (b) =>
      (b.onclick = () => {
        keep.filter = b.dataset.filter;
        keep.chosen = null;
        labRender();
      }),
  );
  const list = (data) => {
    if (!data.positions.length) {
      box.innerHTML = `<p class="lab-wait">${t('lab.multi.none')}</p>`;
      return;
    }
    keep.chosen ??= 0;
    box.innerHTML = `<p class="lab-note">${t('lab.multi.found', { n: data.found })}</p><div class="lab-tiles">${data.positions
      .slice(0, 12)
      .map((p, i) => `<button type="button" data-pos="${i}" aria-pressed="${i === keep.chosen}">${boardSVG(p.fen, { flip: p.side === 'black', hidden: true })}<b>${esc(labTail(p.line))}</b><small>${t('lab.multi.reached', { count: p.n })}</small></button>`)
      .join('')}</div><div id="multi-one"></div>`;
    box.querySelectorAll('[data-pos]').forEach(
      (b) =>
        (b.onclick = () => {
          keep.chosen = Number(b.dataset.pos);
          box.querySelectorAll('[data-pos]').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
          one(data.positions[keep.chosen]);
          $('#multi-one').scrollIntoView({ block: 'start', behavior: labStill() ? 'auto' : 'smooth' });
        }),
    );
    if (data.positions[keep.chosen]) one(data.positions[keep.chosen]);
  };
  const one = (p) => {
    const target = $('#multi-one'),
      flip = p.side === 'black',
      run = lab.run,
      chosen = keep.chosen;
    target.innerHTML = `<section class="lab-universe"><p class="lab-line">${esc(p.line)}</p>
      ${p.mistake ? `<p class="lab-verdict bad">${t('lab.multi.error', { name: esc(labName(p.mistake.p)), san: esc(p.mistake.san), n: p.mistake.n, p: pct(p.mistake.score) })}. ${p.mistake.blunders ? t('lab.multi.blunders', { n: p.mistake.blunders }) + '. ' : ''}${t('lab.multi.observed')}</p>` : ''}
      <h4>${t('lab.multi.tree')}</h4><p class="lab-note">${t('lab.multi.treenote', { side: labSide(p.side).toLowerCase() })}</p>
      <div class="lab-explore"><div class="lab-scroll" id="multi-tree" tabindex="0">${labBusy(t('lab.busy'))}</div><aside class="lab-inspect" id="multi-node"></aside></div>
      <div id="multi-twins"></div><div id="multi-share"></div></section>`;
    labCall('branch', lab.cast, { fen: p.fen, depth: 5 })
      .then((tree) => {
        if (run !== lab.run || chosen !== keep.chosen || !target.isConnected) return;
        const at = (path) => path.split('.').slice(1).reduce((n, i) => n.children[i], tree.root);
        const trail = (path) => path.split('.').slice(1).reduce((acc, i) => [...acc, acc.at(-1).children[i]], [tree.root]);
        const holder = $('#multi-tree');
        holder.innerHTML = labTreeSVG(tree.root);
        const select = (path) => {
          const n = at(path),
            moves = trail(path).slice(1);
          holder.querySelectorAll('[data-node]').forEach((g) => g.classList.toggle('on', path === g.dataset.node || path.startsWith(g.dataset.node + '.')));
          keep.seen.add(p.fen + path);
          if (keep.seen.size === 6) labRecord({ tool: 'multi', note: ['lab.multi.walked'], flags: ['traveller'] });
          const ply = tree.ply;
          $('#multi-node').innerHTML = `<div data-b></div><p class="lab-line">${moves.map((m, i) => `${(ply + i) % 2 === 0 ? `${(ply + i) / 2 + 1}. ` : i === 0 ? `${Math.floor((ply + i) / 2) + 1}… ` : ''}${esc(m.san)}`).join(' ') || t('lab.multi.shared')}</p>
            <p><b>${t('lab.games', { count: n.n })}</b> · ${t('lab.multi.scoreFor', { p: pct(labShare(n)), side: labSide(p.side).toLowerCase() })}</p>${labWdl(n)}${n.hidden ? `<p class="lab-note">${t('lab.multi.hidden', { n: n.hidden })}</p>` : ''}
            <ul class="lab-reveal">${n.games.slice(0, 3).map((g) => `<li><span>${labPlayers(g)} ${labGameLink(g)}</span></li>`).join('')}</ul>`;
          const boardBox = $('#multi-node [data-b]');
          boardBox.innerHTML = boardSVG(n.fen, { flip, last: n.uci });
          if (n.uci) labSlide(boardBox, n.uci, flip);
        };
        holder.querySelectorAll('[data-node]').forEach((g) => {
          g.onclick = () => select(g.dataset.node);
          g.onkeydown = (event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), select(g.dataset.node));
        });
        select('0');
        // Start in the middle of the tree, where the root is.
        const rootBox = holder.querySelector('[data-node="0"] rect');
        holder.scrollTop = Math.max(0, Number(rootBox.getAttribute('y')) - holder.clientHeight / 2);
      })
      .catch((error) => {
        const holder = $('#multi-tree');
        if (run === lab.run && holder) holder.innerHTML = labError(error);
      });
    twins($('#multi-twins'), p);
    labShareBlock($('#multi-share'), {
      tool: 'multi', title: t('lab.multi.name'), big: t('lab.multi.reached', { count: p.n }), fen: p.fen, flip,
      rows: p.moves.slice(0, 3).map((m) => [m.san, `×${m.n} · ${pct(m.score)}`]),
    }, labLinkTo('multi'));
  };
  // Two games through one position, stepped together from it.
  const twins = (target, p) => {
    const flip = p.side === 'black';
    const first = p.games[0],
      second = p.games.find((g) => g.next !== first.next) || p.games[1];
    const option = (selected) => p.games.map((g, i) => `<option value="${i}"${g === selected ? ' selected' : ''}>${esc(g.next)} · ${esc(g.white)} – ${esc(g.black)} ${labResult(g.result)}</option>`).join('');
    target.innerHTML = `<h4>${t('lab.multi.twins')}</h4><div class="lab-twins">${['a', 'b'].map((k, i) => `<div><label class="lab-field"><span>${t('lab.multi.' + k)}</span><select id="multi-${k}">${option(i ? second : first)}</select></label><div id="multi-board-${k}"></div><p class="lab-meta" id="multi-meta-${k}"></p></div>`).join('')}</div>
      <div class="lab-sync"><button type="button" data-sync="-1" aria-label="${esc(t('lab.prev'))}">◀</button><input type="range" id="multi-range" min="0" max="0" value="0" aria-label="${esc(t('lab.multi.from', { n: 0 }))}"><button type="button" data-sync="1" aria-label="${esc(t('lab.fwd'))}">▶▏</button></div>
      <p class="lab-ply" id="multi-state" aria-live="polite"></p>`;
    let games = [],
      loaded = [],
      offset = 0;
    const range = $('#multi-range');
    const fenAt = (i) => loaded[i].positions[Math.min(games[i].ply + offset, loaded[i].positions.length - 1)].fen;
    const paint = (slide) => {
      loaded.forEach((data, i) => {
        const k = 'ab'[i],
          at = Math.min(games[i].ply + offset, data.positions.length - 1),
          now = data.positions[at];
        $(`#multi-board-${k}`).innerHTML = boardSVG(now.fen, { flip, last: now.uci });
        if (slide) labSlide($(`#multi-board-${k}`), now.uci, flip);
        $(`#multi-meta-${k}`).innerHTML = `${at ? `${Math.floor((at - 1) / 2) + 1}${at % 2 ? '.' : '…'} <b>${esc(now.san)}</b> · ` : ''}${labPlayers(games[i])} ${labGameLink(games[i])}`;
      });
      $('#multi-state').textContent = `${t('lab.multi.from', { n: offset })} · ${t(loaded.length === 2 && fenAt(0) === fenAt(1) ? 'lab.multi.shared' : 'lab.multi.split')}`;
      range.value = offset;
    };
    const load = async () => {
      games = ['a', 'b'].map((k) => p.games[Number($(`#multi-${k}`).value)]);
      const run = lab.run;
      try {
        loaded = await Promise.all(games.map((g) => labCall('replay', lab.cast, { ref: g })));
      } catch (error) {
        if (run === lab.run && range.isConnected) $('#multi-state').textContent = errorText(error);
        return;
      }
      if (run !== lab.run || !range.isConnected) return;
      range.max = Math.max(...loaded.map((d, i) => d.positions.length - 1 - games[i].ply));
      offset = 0;
      paint();
    };
    const step = (to) => {
      const slide = to === offset + 1;
      offset = Math.max(0, Math.min(Number(range.max), to));
      paint(slide);
    };
    range.oninput = () => step(Number(range.value));
    target.querySelectorAll('[data-sync]').forEach((b) => (b.onclick = () => step(offset + Number(b.dataset.sync))));
    $('#multi-a').onchange = $('#multi-b').onchange = load;
    load();
  };
  if (keep.data[keep.filter]) return list(keep.data[keep.filter]);
  labRun(box, () => labCall('multiverse', lab.cast, { filter: keep.filter }), (data) => {
    keep.data[keep.filter] = data;
    list(data);
  });
};

// ---- c: Recognize yourself ----------------------------------------------------
const LAB_RIVAL_GAMES = 100;
// Players of a similar rating, from among the target's own recent opponents. Their
// other games are what the player has never seen.
async function labRivals(target, speed, say) {
  const have = () => lab.cast.length - 1 + lab.extras.size;
  const names = (target.info.opponents || []).filter((name) => LINK_USER.test(name) && !lab.cast.some((p) => p.id === labId(target.platform, name)));
  for (const name of names.slice(0, 14)) {
    if (have() >= 6 || lab.extras.size >= 6) break;
    const id = labId(target.platform, name);
    if (lab.extras.has(id)) continue;
    say(t('lab.me.rivals', { a: lab.extras.size + 1, b: 6 }));
    const rival = { id, platform: target.platform, name, status: 'idle', count: 0 };
    if ((await labLoad(rival, LAB_RIVAL_GAMES, speed)) && rival.count >= 10) lab.extras.set(id, rival);
    else if (rival.error?.code === 'rateLimit') throw rival.error;
  }
}
LAB_VIEWS.me = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.me ??= { target: lab.cast[0].id });
  node.innerHTML = `<div class="lab-row">${labSelect('me-who', t('lab.me.who'), labOptions(keep.target))}<button type="button" class="lab-go" id="me-start">${t('lab.me.start')}</button></div><div id="me"></div>`;
  const box = $('#me');
  $('#me-who').onchange = () => {
    lab.keep.me = { target: $('#me-who').value };
    labRender();
  };
  const paint = () => {
    const { data } = keep;
    if (keep.at >= data.rounds.length) return finish();
    labPlaying(true);
    const round = data.rounds[keep.at],
      done = keep.picked != null,
      flip = round.color === 'black',
      longest = Math.max(...round.cards.map((c) => c.positions.length - 1));
    box.innerHTML = `${labHud([[t('lab.me.hud.round'), `${keep.at + 1}/${data.rounds.length}`], [t('lab.who.hud.right'), `${keep.right}/${keep.marks.length}`, 'big']])}${labDots(data.rounds.length, keep.at, keep.marks)}
      <label class="lab-slider"><span id="me-ply"></span><input type="range" id="me-range" min="0" max="${longest}" value="${keep.ply}"></label>
      <div class="lab-five">${round.cards
        .map((c, i) => `<article class="${done && i === round.answer ? 'is-right' : done && i === keep.picked ? 'is-wrong' : ''}"><h4>${t('lab.me.card', { n: i + 1 })}</h4><div data-card="${i}"></div>
          <p class="lab-meta">${done ? `${labPlayers(c.game)}<br>${labGameLink(c.game)}` : `${labResult(c.game.result)} · ${esc(c.game.opening ? openingName(c.game.opening).split(':')[0] : '—')}`}</p>
          <div class="lab-row"><button type="button" data-view="${i}">${t('lab.me.view')}</button><button type="button" class="lab-go" data-mine="${i}" ${done ? 'disabled' : ''}>${t('lab.me.mine')}</button></div></article>`)
        .join('')}</div><div id="me-after"></div><p class="lab-note">${t('lab.me.line', { speed: speedName(data.speed) })}</p>`;
    const boards = () => {
      $('#me-ply').textContent = t('lab.me.ply', { n: keep.ply });
      round.cards.forEach((c, i) => {
        const now = c.positions[Math.min(keep.ply, c.positions.length - 1)];
        box.querySelector(`[data-card="${i}"]`).innerHTML = boardSVG(now.fen, { flip, last: now.uci });
      });
    };
    $('#me-range').oninput = (event) => {
      keep.ply = Number(event.target.value);
      boards();
    };
    boards();
    box.querySelectorAll('[data-view]').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.view),
          c = round.cards[i];
        // Names stay hidden until the answer is given.
        labViewer(done ? labPlayers(c.game) : t('lab.me.card', { n: i + 1 }), c.positions, { flip, at: keep.ply, link: done ? labGameLink(c.game) : '' });
      };
    });
    box.querySelectorAll('[data-mine]').forEach(
      (b) =>
        (b.onclick = () => {
          keep.picked = Number(b.dataset.mine);
          keep.right += keep.picked === round.answer;
          keep.marks[keep.at] = keep.picked === round.answer;
          paint();
          if (keep.marks[keep.at]) labBurst($('#me-after'));
          $('#me-next').focus({ preventScroll: true });
        }),
    );
    if (done) {
      $('#me-after').innerHTML = `<p class="lab-verdict ${keep.picked === round.answer ? 'good' : 'bad'}" role="status">${keep.picked === round.answer ? t('lab.me.right') : t('lab.me.wrong', { n: round.answer + 1 })}</p><button type="button" class="lab-go" id="me-next">${t('lab.next')}</button>`;
      $('#me-next').onclick = () => {
        keep.at++;
        keep.picked = null;
        keep.ply = 16;
        paint();
      };
    }
  };
  const finish = () => {
    labPlaying(false);
    const { data } = keep,
      last = data.rounds.at(-1),
      mine = last.cards[last.answer],
      position = mine.positions[Math.min(24, mine.positions.length - 1)];
    if (!keep.recorded) {
      keep.recorded = true;
      labRecord({ tool: 'me', score: keep.right, of: data.rounds.length, flags: keep.right >= 3 ? ['mirror'] : [] });
    }
    box.innerHTML = `<div class="lab-finale"><p class="lab-kicker">${t('lab.me.chance')}</p><p class="lab-huge">${keep.right}/${data.rounds.length}</p><h3>${t('lab.me.done', { a: keep.right, b: data.rounds.length })}</h3>
      <ol class="lab-summary">${data.rounds.map((r, i) => `<li class="${keep.marks[i] ? 'good' : 'bad'}"><b>${t('lab.me.round', { a: i + 1, b: data.rounds.length })}</b><span>${labPlayers(r.cards[r.answer].game)}</span>${labGameLink(r.cards[r.answer].game)}</li>`).join('')}</ol>
      <button type="button" class="lab-go lab-big" id="me-again">${t('lab.again')}</button><div id="me-share"></div></div>`;
    $('#me-again').onclick = () => $('#me-start').click();
    labShareBlock($('#me-share'), {
      tool: 'me', title: t('lab.me.name'), big: t('lab.score', { a: keep.right, b: data.rounds.length }), fen: position.fen, flip: last.color === 'black', last: position.uci,
      rows: [[t('lab.player'), labName(keep.target)]], lines: [t('lab.me.chance')],
    }, labLinkTo('me'));
  };
  $('#me-start').onclick = () =>
    labRun(box, async (say) => {
      const target = labPlayer(keep.target);
      if (!(await labLoad(target))) throw target.error;
      const speed = Object.entries(target.info.speeds).sort((a, b) => b[1] - a[1])[0]?.[0] || 'blitz';
      await labRivals(target, speed, say);
      say(t('lab.busy'));
      const others = lab.cast.filter((p) => p !== target);
      for (const p of others) if (p.status !== 'ready') await labLoad(p);
      const players = [target, ...[...others, ...lab.extras.values()].filter((p) => p.status === 'ready')].slice(0, 11);
      return labCall('recognize', players, { target: target.id, rounds: 5, seed: labSeed(), speed });
    }, (data) => {
      Object.assign(keep, { data, at: 0, right: 0, marks: [], picked: null, ply: 16, recorded: false });
      paint();
    }, t('lab.wait'));
  if (keep.data) paint();
};

// ---- d: The game that never happened -------------------------------------------
LAB_VIEWS.never = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.never ??= { a: lab.cast[0].id, b: lab.cast[1]?.id || lab.cast[0].id, aPart: 'all', bPart: 'all', mode: 'sample', seed: labSeed() });
  if (keep.a === keep.b && keep.aPart === keep.bPart) Object.assign(keep, { aPart: 'early', bPart: 'late' });
  const parts = (selected) => ['all', 'early', 'late'].map((v) => `<option value="${v}"${v === selected ? ' selected' : ''}>${t('lab.never.' + v)}</option>`).join('');
  node.innerHTML = `<div class="lab-versus">${['a', 'b'].map((k) => `<fieldset><legend>${t(k === 'a' ? 'lab.never.white' : 'lab.never.black')}</legend>${labSelect('never-' + k, t('lab.player'), labOptions(keep[k]))}</fieldset>`).join('')}</div>
    <div class="lab-row"><button type="button" class="lab-go lab-big" id="never-go">${t('lab.never.go')}</button><button type="button" id="never-tree">${t('lab.never.tree')}</button></div>
    <details class="lab-extra"${keep.extra || keep.a === keep.b ? ' open' : ''}><summary>${t('lab.never.extra')}</summary><div class="lab-row">${['a', 'b'].map((k) => labSelect(`never-${k}-part`, `${t(k === 'a' ? 'lab.never.white' : 'lab.never.black')}: ${lowerFirst(t('lab.never.period'))}`, parts(keep[k + 'Part']))).join('')}${labSelect('never-mode', t('lab.never.mode'), ['sample', 'top', 'long', 'ml'].map((m) => `<option value="${m}"${m === keep.mode ? ' selected' : ''}>${t('lab.never.' + m)}</option>`).join(''))}</div>
    <div class="lab-row"><button type="button" id="never-more">${t('lab.never.more', { n: 1000 })}</button><span id="never-load" role="status"></span></div></details>
    <div id="never"></div><div id="never-explore"></div>`;
  const box = $('#never');
  for (const [id, key] of [['#never-a', 'a'], ['#never-b', 'b'], ['#never-a-part', 'aPart'], ['#never-b-part', 'bPart'], ['#never-mode', 'mode']])
    $(id).onchange = () => {
      keep[key] = $(id).value;
      // One player on both sides needs two periods, and those are among the settings.
      if (keep.a === keep.b) node.querySelector('.lab-extra').open = true;
    };
  node.querySelector('.lab-extra').ontoggle = (event) => (keep.extra = event.target.open);
  const chosen = () => [...new Set([labPlayer(keep.a), labPlayer(keep.b)])];
  $('#never-more').onclick = async (event) => {
    const button = event.target,
      say = $('#never-load');
    button.disabled = true;
    for (const player of chosen()) {
      labSay(say, t('lab.never.loading', { name: player.name }));
      player.status = 'idle';
      await labLoad(player, 1000);
    }
    if (!say.isConnected) return;
    button.disabled = false;
    labSay(say, t('lab.never.loaded', { list: chosen().map((p) => `${p.name}: ${p.count}`).join(', ') }));
    keep.data = keep.line = null;
    $('#never').innerHTML = $('#never-explore').innerHTML = '';
  };
  // The tree of real moves: go wherever either player once went.
  const explore = () => {
    const holder = $('#never-explore');
    if (keep.a === keep.b && keep.aPart === keep.bPart) return (holder.innerHTML = `<p class="lab-wait">${t('lab.never.same')}</p>`);
    labRun(holder, () => labCall('tree', chosen(), { a: keep.a, b: keep.b, aPart: keep.aPart, bPart: keep.bPart, line: keep.line || [] }), (data) => {
      const at = data.path.at(-1),
        line = data.path.slice(1).map((m) => m.uci);
      holder.innerHTML = `<section class="lab-universe"><h4>${t('lab.never.tree')}</h4>
        <nav class="lab-crumbs" aria-label="${esc(t('lab.never.tree'))}"><button type="button" data-back="0">${t('lab.first')}</button>${data.path
          .slice(1)
          .map((m, i) => `<button type="button" data-back="${i + 1}">${i % 2 ? '' : `${i / 2 + 1}. `}${esc(m.san)}</button>`)
          .join('')}</nav>
        <div class="lab-duo"><div class="lab-stand"><div data-b></div></div><div class="lab-panel"><p class="lab-kicker">${t('lab.never.whose', { name: esc(labName(data.by)), side: labSide(data.color) })}</p>${
          data.moves.length
            ? `<ul class="lab-candidates">${data.moves
                .map((m) => `<li><button type="button" data-move="${m.uci}"><b>${esc(m.san)}</b><span class="lab-bar"><i style="width:${(100 * m.n) / m.of}%"></i></span><small>${t('lab.games', { count: m.n })}</small><small>${t('lab.never.deeper', { n: m.depth })}</small></button>${labGameLink(m.game)}</li>`)
                .join('')}</ul>`
            : `<p class="lab-end">${data.over ? t('lab.never.end.over') : t('lab.never.end.data', { name: esc(labName(data.by)) })}</p>`
        }</div></div></section>`;
      const board = holder.querySelector('[data-b]'),
        flip = false;
      board.innerHTML = boardSVG(at.fen, { flip, last: at.uci });
      if (at.uci) labSlide(board, at.uci, flip);
      const go = (next) => {
        keep.line = next;
        explore();
      };
      holder.querySelectorAll('[data-move]').forEach((b) => (b.onclick = () => go([...line, b.dataset.move])));
      holder.querySelectorAll('[data-back]').forEach((b) => (b.onclick = () => go(line.slice(0, Number(b.dataset.back)))));
    });
  };
  $('#never-tree').onclick = () => {
    keep.line = [];
    explore();
  };
  const paint = () => {
    const { data } = keep,
      name = (c) => labName(data.sides[c].p),
      next = data.moves.length % 2 ? 'black' : 'white',
      ending = data.reason === 'data' ? t('lab.never.end.data', { name: name(next) }) : t('lab.never.end.' + data.reason);
    if (!data.moves.length) {
      box.innerHTML = `<p class="lab-wait">${t('lab.never.empty', { name: esc(name('white')) })}</p>`;
      return;
    }
    const positions = [{ fen: data.start, uci: null, san: null }, ...data.moves];
    const pgn = `[Event "The Game That Never Happened (hypothetical)"]\n[White "${name('white')} (model)"]\n[Black "${name('black')} (model)"]\n[Result "${data.result || '*'}"]\n\n${data.moves.map((m, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + m.san).join(' ')} ${data.result || '*'}`;
    const modelMoves = data.moves.length - data.real;
    const models = Object.entries(data.models || {});
    box.innerHTML = `<p class="lab-stamp">${t(modelMoves ? 'lab.never.note.ml' : 'lab.never.note')}</p>${
      models.length
        ? `<section class="lab-model"><h4>${t('lab.never.model')}</h4><p class="lab-note">${t('lab.never.model.how')}</p><div class="lab-model-cards">${models
            .map(([c, m]) => `<article><b>${esc(name(c))}</b><p>${m.tested ? t('lab.never.model.score', { a: pct(m.top1), b: pct(m.top3), c: pct(m.chance), n: m.tested }) : t('lab.never.model.untested')}</p><small>${t('lab.never.model.trained', { n: m.trained })}</small></article>`)
            .join('')}</div></section>`
        : ''
    }<div class="lab-duo"><div class="lab-stand"><p class="lab-name">${esc(name('black'))}</p><div id="never-board"></div><p class="lab-name">${esc(name('white'))}</p></div>
      <div class="lab-panel"><p class="lab-kicker">${t('lab.never.real', { n: data.real })}${modelMoves ? ' · ' + t('lab.never.modelmoves', { n: modelMoves }) : ''}</p><ol class="lab-moves">${data.moves
        .map((m, i) => `<li class="${m.model ? 'model' : m.of < 3 ? 'thin' : ''}">${i % 2 ? '' : `<i>${i / 2 + 1}.</i>`}<button type="button" data-ply="${i + 1}" style="--w:${Math.round(m.model ? 0 : (100 * m.n) / m.of)}%">${esc(m.san)}<small>${m.model ? 'ML' : `${m.n}/${m.of}`}</small></button></li>`)
        .join('')}</ol><p class="lab-meta" id="never-info"></p><p class="lab-end">${esc(ending)}</p>${data.thinFrom != null ? `<p class="lab-note">${t('lab.never.thin')}</p>` : ''}
      <div class="lab-row"><button type="button" id="never-reroll">${t('lab.never.reroll')}</button><button type="button" id="never-pgn">${t('lab.never.pgn')}</button><span role="status" id="never-status"></span></div>
      <h4>${t('lab.never.sources')}</h4><ul class="lab-reveal">${data.sources.map((g) => `<li><span>${labPlayers(g)} ${labGameLink(g)}</span></li>`).join('')}</ul></div></div><div id="never-share"></div>`;
    const info = (ply) => {
      const m = data.moves[ply - 1];
      $('#never-info').innerHTML = m?.model
        ? `${t('lab.never.modelInfo', { name: esc(labName(m.by)), san: esc(m.san), p: pct(m.p) })} · ${m.alternatives.map((x) => `${esc(x.san)} ${pct(x.p)}`).join(', ')}`
        : m
        ? `${t('lab.never.moveInfo', { name: esc(labName(m.by)), san: esc(m.san), n: m.n, of: m.of })}${m.alternatives.length > 1 ? ` · ${m.alternatives.map((x) => `${esc(x.san)} ×${x.n}`).join(', ')}` : ''}`
        : '';
      box.querySelectorAll('[data-ply]').forEach((b) => b.classList.toggle('on', Number(b.dataset.ply) === ply));
    };
    const replay = labReplay($('#never-board'), positions, { at: positions.length - 1, onStep: info });
    box.querySelectorAll('[data-ply]').forEach((b) => (b.onclick = () => replay.show(Number(b.dataset.ply))));
    $('#never-reroll').onclick = () => {
      keep.seed = labSeed();
      if (keep.mode !== 'sample' && keep.mode !== 'ml') keep.mode = $('#never-mode').value = 'sample';
      play();
    };
    $('#never-pgn').onclick = () => navigator.clipboard.writeText(pgn).then(() => labSay($('#never-status'), t('lab.copied')), () => labSay($('#never-status'), t('share.blocked'), true));
    const final = positions.at(-1);
    labShareBlock($('#never-share'), {
      tool: 'never', title: t('lab.never.name'), big: `${name('white')} — ${name('black')}`, fen: final.fen, last: final.uci,
      rows: [[t('lab.never.real', { n: data.real }), data.result || '*'], ...(modelMoves ? [[t('lab.never.modelmoves', { n: modelMoves }), 'ML']] : [])], lines: [t('lab.never.note'), ending],
    }, labLinkTo('never'));
  };
  const play = () => {
    if (keep.a === keep.b && keep.aPart === keep.bPart) return (box.innerHTML = `<p class="lab-wait">${t('lab.never.same')}</p>`);
    const chosen = [labPlayer(keep.a), labPlayer(keep.b)],
      players = chosen[0] === chosen[1] ? [chosen[0]] : chosen;
    labRun(box, () => labCall('never', players, { a: keep.a, b: keep.b, aPart: keep.aPart, bPart: keep.bPart, mode: keep.mode, seed: keep.seed }), (data) => {
      keep.data = data;
      labRecord({ tool: 'never', note: ['lab.never.real', { n: data.real }], flags: data.real >= 20 ? ['author'] : [] });
      paint();
    });
  };
  $('#never-go').onclick = () => {
    keep.seed = labSeed();
    play();
  };
  if (keep.data) paint();
};

// ---- e: Crime scene -------------------------------------------------------------
const labPiece = (type) => t('lab.piece.' + type);
// What happened, told from the moves themselves.
function labStory(c, san) {
  const s = c.story;
  if (!s) return '';
  const lines = [t('lab.crime.story.move', { piece: labPiece(s.moved), san: esc(san(c.crime)) })];
  lines.push(t('lab.crime.story.after', { list: s.replies.map(esc).join(', ') }));
  if (s.victim) lines.push(t('lab.crime.story.victim', { piece: labPiece(s.victim.piece), square: s.victim.square, move: esc(s.victim.move) }));
  if (s.hanging.length) lines.push(t('lab.crime.story.hanging', { list: s.hanging.map((h) => `${labPiece(h.piece)} ${h.square}`).join(', ') }));
  if (s.lost > 0) lines.push(t('lab.crime.story.lost', { n: s.lost }));
  return `<ol class="lab-storyline">${lines.map((l) => `<li>${l}</li>`).join('')}</ol>`;
}
const labCasePoints = (c, a) => Math.max(0, ((a.cause === c.death) + (c.crime != null && a.suspect === c.answer)) * (c.crime != null ? 100 : 200) - 40 * (a.hints || 0));

LAB_VIEWS.crime = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.crime ??= { suspect: lab.cast[0].id });
  node.innerHTML = `<div class="lab-row">${labSelect('crime-who', t('lab.crime.suspect'), labOptions(keep.suspect))}<button type="button" class="lab-go lab-big" id="crime-open">${t('lab.crime.open')}</button></div><div id="crime"></div>`;
  const box = $('#crime');
  $('#crime-who').onchange = () => {
    lab.keep.crime = { suspect: $('#crime-who').value };
    labRender();
  };
  const paint = () => {
    const cases = keep.data.cases;
    if (!cases.length) {
      box.innerHTML = `<p class="lab-wait">${t('lab.crime.none')}</p>`;
      return;
    }
    const c = cases[keep.at],
      answer = (keep.answers[keep.at] ??= {}),
      flip = c.color === 'black',
      last = c.positions[c.scene],
      san = (i) => `${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'} ${c.positions[i + 1].san}`;
    const causes = [...new Set([c.death, 'mate', 'queen', 'rook', 'piece', 'time', 'position'])].slice(0, 4).sort();
    const closed = keep.answers.filter((a) => a?.done),
      total = closed.reduce((sum, a) => sum + a.points, 0),
      solved = closed.filter((a) => a.full).length;
    // Hints: the material graph, one false lead struck out, the square where it hurt.
    const hints = answer.hints || 0,
      falseCause = causes.find((k) => k !== c.death),
      falseSuspect = c.suspects.findIndex((_, n) => n !== c.answer),
      maxHints = c.story?.victim ? 3 : 2;
    const low = Math.min(...c.material),
      high = Math.max(...c.material, 1);
    const graph = (mark) => `<figure class="lab-material"><figcaption>${t('lab.crime.material')}</figcaption><div>${c.material.map((v, i) => `<i class="${mark && i === (c.crime ?? -9) + 1 ? 'crime' : ''}" style="height:${8 + (92 * (v - low)) / (high - low || 1)}%" title="${t('lab.move', { n: Math.ceil(i / 2) })}: ${v > 0 ? '+' : ''}${v}"></i>`).join('')}</div></figure>`;
    labPlaying(true);
    box.innerHTML = `${labHud([[t('lab.crime.hud.rank'), t(total >= 700 ? 'lab.crime.rank3' : total >= 300 ? 'lab.crime.rank2' : 'lab.crime.rank1')], [t('lab.who.hud.points'), total, 'big'], [t('lab.crime.hud.solved'), `${solved}/${cases.length}`]])}
      <div class="lab-folders" role="group">${cases.map((x, i) => `<button type="button" data-case="${i}" aria-pressed="${i === keep.at}" class="${keep.answers[i]?.done ? (keep.answers[i].full ? 'solved' : 'closed') : ''}">${t('lab.crime.case', { n: i + 1 })}</button>`).join('')}</div>
      <div class="lab-duo lab-scene"><div class="lab-stand"><div id="crime-board"></div></div><div class="lab-panel"><p class="lab-kicker">${date(c.game.date)} · ${speedName(c.game.speed)}</p>
      <h3>${t('lab.crime.scene', { side: labSide(c.color), san: esc(san(c.scene - 1)) })}</h3>
      <fieldset class="lab-ask"><legend>${t('lab.crime.q1')}</legend>${causes.map((k) => `<button type="button" data-cause="${k}" aria-pressed="${answer.cause === k}" ${answer.done || (hints > 1 && k === falseCause) ? 'disabled' : ''} class="${answer.done && k === c.death ? 'is-right' : answer.done && answer.cause === k ? 'is-wrong' : hints > 1 && k === falseCause ? 'struck' : ''}">${t('lab.crime.death.' + k)}</button>`).join('')}</fieldset>
      ${c.crime != null ? `<fieldset class="lab-ask"><legend>${t('lab.crime.q2')}</legend>${c.suspects.map((i, n) => `<button type="button" data-suspect="${n}" aria-pressed="${answer.suspect === n}" ${answer.done || (hints > 1 && n === falseSuspect) ? 'disabled' : ''} class="${answer.done && n === c.answer ? 'is-right' : answer.done && answer.suspect === n ? 'is-wrong' : hints > 1 && n === falseSuspect ? 'struck' : ''}">${esc(san(i))}</button>`).join('')}</fieldset>` : ''}
      ${answer.done ? '' : `<div class="lab-hints">${hints < maxHints ? `<button type="button" id="crime-hint">${t('lab.crime.hint', { n: 40 })}</button>` : ''}${hints > 0 ? `<p>${t('lab.crime.hint1')}</p>${graph(false)}` : ''}${hints > 1 ? `<p>${t('lab.crime.hint2')}</p>` : ''}${hints > 2 ? `<p>${t('lab.crime.hint3', { square: c.story.victim.square })}</p>` : ''}</div>`}
      <div id="crime-verdict"></div></div></div>`;
    const board = $('#crime-board');
    const spots = hints > 2 && !answer.done ? [[c.story.victim.square, 'bad']] : [];
    const rest = () => (board.innerHTML = boardSVG(last.fen, { flip, last: last.uci, spots }));
    if (answer.done) {
      const why = c.kind === 'time' ? t('lab.crime.why.time') : t('lab.crime.why.' + c.kind, { san: esc(san(c.crime)) }) + (c.best ? ' ' + t('lab.crime.best', { san: esc(c.best) }) : '');
      const verdict = answer.full ? 'lab.crime.solved' : answer.points ? 'lab.crime.half' : 'lab.crime.cold';
      $('#crime-verdict').innerHTML = `<p class="lab-verdict ${answer.full ? 'good' : 'bad'}" role="status">${t(verdict)} <b class="lab-gain">+${answer.points}</b></p><p>${why}</p>${labStory(c, san)}
        ${graph(true)}<div class="lab-row">${c.crime != null ? `<button type="button" class="lab-go" id="crime-show">${t('lab.crime.show')}</button>` : ''}<button type="button" id="crime-full">${t('lab.crime.full')}</button>${keep.answers[keep.at + 1]?.done || keep.at + 1 >= cases.length ? '' : `<button type="button" id="crime-next">${t('lab.crime.next')}</button>`}</div>
        <p class="lab-meta">${labPlayers(c.game)} ${labGameLink(c.game)}</p><div id="crime-share"></div>`;
      let replay = labReplay(board, c.positions, { flip, at: c.crime != null ? c.crime + 1 : c.scene });
      const whole = () => (replay = labReplay(board, c.positions, { flip, at: 0 }));
      $('#crime-full').onclick = whole;
      // The crime again: from just before it, move by move through what followed.
      if ($('#crime-show'))
        $('#crime-show').onclick = () => {
          let ply = c.crime;
          const end = Math.min(c.positions.length - 1, c.crime + 1 + (c.story?.replies.length || 0));
          replay = labReplay(board, c.positions, { flip, at: ply });
          const timer = labEvery(1000, () => {
            if (!board.isConnected || ply >= end) {
              clearInterval(timer);
              return lab.timers.delete(timer);
            }
            replay.show(++ply);
          });
          board.scrollIntoView({ block: 'nearest', behavior: labStill() ? 'auto' : 'smooth' });
        };
      if ($('#crime-next'))
        $('#crime-next').onclick = () => {
          keep.at++;
          paint();
        };
      const scene = c.positions[c.crime != null ? c.crime : c.scene];
      labShareBlock($('#crime-share'), {
        tool: 'crime', title: t('lab.crime.name'), big: t(verdict), fen: scene.fen, flip, last: scene.uci,
        rows: [[t('lab.player'), labName(keep.suspect)], [t('lab.crime.q1'), t('lab.crime.death.' + c.death)], [t('lab.who.hud.points'), String(total)]],
      }, labLinkTo('crime'));
    } else {
      rest();
      box.querySelectorAll('[data-suspect]').forEach((b) => {
        // Pointing at a suspect shows the board just after that move.
        const show = () => {
          const at = c.positions[c.suspects[b.dataset.suspect] + 1];
          board.innerHTML = boardSVG(at.fen, { flip, last: at.uci });
        };
        b.onpointerenter = b.onfocus = show;
        b.onpointerleave = b.onblur = rest;
      });
      if ($('#crime-hint'))
        $('#crime-hint').onclick = () => {
          answer.hints = hints + 1;
          // A struck lead cannot stay chosen.
          if (answer.hints > 1 && answer.cause === falseCause) delete answer.cause;
          if (answer.hints > 1 && answer.suspect === falseSuspect) delete answer.suspect;
          paint();
        };
    }
    box.querySelectorAll('[data-case]').forEach(
      (b) =>
        (b.onclick = () => {
          keep.at = Number(b.dataset.case);
          paint();
        }),
    );
    const choose = (key, value) => {
      answer[key] = value;
      if (answer.cause != null && (c.crime == null || answer.suspect != null)) {
        answer.done = true;
        answer.full = answer.cause === c.death && (c.crime == null || answer.suspect === c.answer);
        answer.points = labCasePoints(c, answer);
        const all = cases.every((_, i) => keep.answers[i]?.done);
        if (all && !keep.recorded) {
          keep.recorded = true;
          const wins = keep.answers.filter((a) => a.full).length;
          labRecord({ tool: 'crime', score: wins, of: cases.length, points: keep.answers.reduce((sum, a) => sum + a.points, 0), flags: wins === cases.length && cases.length >= 3 ? ['detective'] : [] });
        }
        paint();
        if (answer.full) labBurst($('#crime-verdict'));
        return;
      }
      paint();
      box.querySelector(`[data-${key === 'cause' ? 'cause' : 'suspect'}="${value}"]`)?.focus({ preventScroll: true });
    };
    box.querySelectorAll('[data-cause]').forEach((b) => (b.onclick = () => choose('cause', b.dataset.cause)));
    box.querySelectorAll('[data-suspect]').forEach((b) => (b.onclick = () => choose('suspect', Number(b.dataset.suspect))));
  };
  $('#crime-open').onclick = () =>
    labRun(box, () => labCall('crimes', [labPlayer(keep.suspect)], { suspect: keep.suspect, seed: labSeed(), count: 5 }), (data) => {
      Object.assign(keep, { data, at: 0, answers: [], recorded: false });
      paint();
    });
  if (keep.data) paint();
};

// ---- h: Butterfly effect ------------------------------------------------------
// The butterfly: the position in the middle, a habit to each side, and behind each
// habit the replies that followed it. Thicker means more games.
function labButterfly(b) {
  const W = 960,
    H = 380;
  const wing = (x, dir, kind) => {
    const replies = x.replies,
      sum = replies.reduce((a, r) => a + r.n, 0) || 1;
    const mid = W / 2 + dir * 200,
      end = W / 2 + dir * 390;
    return `<g class="${kind}"><path class="trunk" style="stroke-width:${6 + (30 * x.n) / (b.better.n + b.worse.n)}" d="M${W / 2} ${H / 2}C${W / 2 + dir * 90} ${H / 2} ${mid - dir * 90} ${H / 2} ${mid} ${H / 2}"/>${replies
      .map((r, i) => {
        const y = ((i + 0.5) * H) / replies.length;
        return `<path style="stroke-width:${3 + (22 * r.n) / sum}" d="M${mid} ${H / 2}C${mid + dir * 90} ${H / 2} ${end - dir * 120} ${y} ${end - dir * 40} ${y}"/><g role="button" tabindex="0" data-reply="${kind}.${i}" aria-label="${esc(`${r.san}, ${t('lab.games', { count: r.n })}`)}"><rect x="${end - 56}" y="${y - 26}" width="112" height="52"/><text x="${end}" y="${y - 3}">${esc(r.san)}</text><text class="n" x="${end}" y="${y + 17}">×${r.n} · ${pct(r.score)}</text></g>`;
      })
      .join('')}<g role="button" tabindex="0" data-reply="${kind}" aria-label="${esc(x.san)}"><rect class="move" x="${mid - 62}" y="${H / 2 - 34}" width="124" height="68"/><text class="big" x="${mid}" y="${H / 2 + 2}">${esc(x.san)}</text><text class="n on" x="${mid}" y="${H / 2 + 24}">${pct(x.score)} · ×${x.n}</text></g></g>`;
  };
  return `<svg class="lab-fly" viewBox="0 0 ${W} ${H}">${wing(b.better, -1, 'better')}${wing(b.worse, 1, 'worse')}<rect class="root" x="${W / 2 - 16}" y="${H / 2 - 16}" width="32" height="32"/></svg>`;
}

LAB_VIEWS.fly = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.fly ??= { player: lab.cast[0].id, color: 'any', at: 0 });
  node.innerHTML = `<div class="lab-row">${labSelect('fly-who', t('lab.player'), labOptions(keep.player))}${labSelect('fly-color', t('lab.fly.color'), ['any', 'white', 'black'].map((c) => `<option value="${c}"${c === keep.color ? ' selected' : ''}>${c === 'any' ? t('lab.fly.any') : labSide(c)}</option>`).join(''))}<button type="button" class="lab-go lab-big" id="fly-run">${t('lab.fly.run')}</button></div><div id="fly"></div>`;
  const box = $('#fly');
  $('#fly-who').onchange = $('#fly-color').onchange = () => {
    lab.keep.fly = { player: $('#fly-who').value, color: $('#fly-color').value, at: 0 };
    labRender();
  };
  const paint = () => {
    const { data } = keep;
    if (!data.branches.length) {
      box.innerHTML = `<p class="lab-wait">${t('lab.fly.none')}</p>`;
      return;
    }
    const b = data.branches[keep.at],
      flip = b.side === 'black';
    const ends = (x) => {
      const rows = Object.entries(x.endings).sort((p, q) => q[1] - p[1]);
      return rows.length ? `<p class="lab-meta">${t('lab.fly.endings')}: ${rows.map(([k, n]) => `${t('lab.end.' + (['mate', 'resign', 'outoftime', 'timeout'].includes(k) ? k : 'other'))} ×${n}`).join(', ')}</p>` : '';
    };
    const wing = (k, x) => `<article class="lab-wing ${k}"><h4>${t('lab.fly.' + k)}</h4><p class="lab-san">${esc(x.san)}</p>
      <p class="lab-num"><b>${pct(x.score)}</b> ${t('lab.fly.score').toLowerCase()} · ${t('lab.games', { count: x.n })}</p>
      <div class="lab-interval" role="img" title="${esc(t('lab.fly.interval', { a: pct(x.low), b: pct(x.high) }))}" aria-label="${esc(t('lab.fly.interval', { a: pct(x.low), b: pct(x.high) }))}"><i style="left:${x.low * 100}%;width:${(x.high - x.low) * 100}%"></i><b style="left:${x.score * 100}%"></b><s style="left:${Math.max(0, Math.min(1, x.expected)) * 100}%"></s></div>
      <p class="lab-meta">${t('lab.fly.wdl', { w: x.w, d: x.d, l: x.l })}<br>${t('lab.fly.expected', { p: pct(x.expected) })}${x.opponents ? ' · ' + t('lab.fly.opp', { n: x.opponents }) : ''}</p>${ends(x)}
      <ul class="lab-reveal">${x.games.slice(0, 3).map((g) => `<li><span>${labPlayers(g)} ${labGameLink(g)}</span></li>`).join('')}</ul></article>`;
    box.innerHTML = `<p class="lab-note">${t('lab.fly.tested', { n: data.tested })}</p><div class="lab-folders" role="group">${data.branches.map((x, i) => `<button type="button" data-fork="${i}" aria-pressed="${i === keep.at}"><small>${esc(labTail(x.line)) || t('lab.first')}</small> ${esc(x.better.san)} / ${esc(x.worse.san)}</button>`).join('')}</div>
      <p class="lab-line">${esc(b.line) || t('lab.first')}</p><p class="lab-verdict ${b.level === 'noise' ? '' : 'good'}">${t({ clear: 'tag.sure', maybe: 'tag.maybe', noise: 'tag.few' }[b.level])}: ${lowerFirst(t('lab.fly.level.' + b.level))}</p>
      <p title="${esc(t('lab.fly.range', { a: num(Math.round(b.low * 100)), b: num(Math.round(b.high * 100)) }))}">${t('lab.fly.diff', { d: num(Math.round(b.diff * 100)), a: esc(b.better.san), b: esc(b.worse.san) })}</p>
      <div class="lab-explore fly"><div class="lab-scroll" tabindex="0">${labButterfly(b)}</div><aside class="lab-inspect"><div data-trunk></div><p class="lab-line" data-said></p></aside></div>
      <div class="lab-wings">${wing('better', b.better)}${wing('worse', b.worse)}</div><p class="lab-note">${t('lab.fly.note')}</p><div id="fly-share"></div>`;
    const trunk = box.querySelector('[data-trunk]');
    const select = (key) => {
      const [kind, i] = key.split('.'),
        x = b[kind],
        reply = i == null ? null : x.replies[i];
      let fen = x.after,
        uci = x.uci;
      box.querySelectorAll('[data-reply]').forEach((g) => g.classList.toggle('on', g.dataset.reply === key));
      if (reply) {
        uci = reply.uci;
        fen = labPush(x.after, reply.uci);
      }
      trunk.innerHTML = boardSVG(fen, { flip, last: uci });
      labSlide(trunk, uci, flip);
      box.querySelector('[data-said]').textContent = reply ? t('lab.fly.said.reply', { a: x.san, b: reply.san, n: reply.n, p: pct(reply.score) }) : t('lab.fly.said.move', { a: x.san, n: x.n, p: pct(x.score) });
    };
    box.querySelectorAll('[data-reply]').forEach((g) => {
      g.onclick = () => select(g.dataset.reply);
      g.onkeydown = (event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), select(g.dataset.reply));
    });
    trunk.innerHTML = boardSVG(b.fen, { flip });
    box.querySelector('[data-said]').textContent = t('lab.fly.said.start');
    box.querySelectorAll('[data-fork]').forEach(
      (btn) =>
        (btn.onclick = () => {
          keep.at = Number(btn.dataset.fork);
          paint();
          box.querySelector(`[data-fork="${keep.at}"]`).focus({ preventScroll: true });
        }),
    );
    labShareBlock($('#fly-share'), {
      tool: 'fly', title: t('lab.fly.name'), big: `${b.better.san} ↔ ${b.worse.san}`, fen: b.fen, flip,
      rows: [[`${b.better.san} · ${t('lab.games', { count: b.better.n })}`, pct(b.better.score)], [`${b.worse.san} · ${t('lab.games', { count: b.worse.n })}`, pct(b.worse.score)], [t('lab.player'), labName(keep.player)]],
      lines: [t('lab.fly.level.' + b.level)],
    }, labLinkTo('fly'));
  };
  $('#fly-run').onclick = () =>
    labRun(box, () => labCall('butterfly', [labPlayer(keep.player)], { player: keep.player, color: keep.color }), (data) => {
      Object.assign(keep, { data, at: 0 });
      if (data.branches.length) labRecord({ tool: 'fly', note: `${data.branches[0].better.san} ↔ ${data.branches[0].worse.san}`, flags: data.branches.some((x) => x.level !== 'noise') ? ['butterfly'] : [] });
      paint();
    });
  if (keep.data) paint();
};

// The squares of a placement after a move that the engine has already checked.
function labPush(placement, uci) {
  const grid = Array.from({ length: 8 }, () => Array(8).fill(''));
  for (const { piece, col, row } of labSquares(placement)) grid[row][col] = piece;
  const from = labAt(uci.slice(0, 2)),
    to = labAt(uci.slice(2, 4));
  let piece = grid[from.row][from.col];
  // En passant: a pawn moving diagonally onto an empty square.
  if (piece.toLowerCase() === 'p' && from.col !== to.col && !grid[to.row][to.col]) grid[from.row][to.col] = '';
  if (uci[4]) piece = piece === 'P' ? uci[4].toUpperCase() : uci[4];
  grid[from.row][from.col] = '';
  grid[to.row][to.col] = piece;
  // Castling moves the rook as well.
  if (piece.toLowerCase() === 'k' && Math.abs(to.col - from.col) === 2) {
    const [a, c] = to.col > from.col ? [7, 5] : [0, 3];
    grid[to.row][c] = grid[to.row][a];
    grid[to.row][a] = '';
  }
  return grid.map((row) => row.reduce((out, x) => (x ? out + x : /\d$/.test(out) ? out.slice(0, -1) + (Number(out.at(-1)) + 1) : out + '1'), '')).join('/');
}
