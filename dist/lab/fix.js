// Chess Lab: "Fix your blunder". The positions come from dist/engine/lab.py
// (blunders); Stockfish, the same as in Detective, says whether a move is good.

const FIX_GO = 'depth 14 movetime 500';
const FIX_DROP = 10; // percent of winning chances that make a move worth asking about
const FIX_NEAR = 5; // an answer this close to the best one counts too

// One engine, one question at a time.
let fixQueue = Promise.resolve();
function fixLook(moves) {
  const next = fixQueue.then(() => sfLoad()).then((worker) => sfLook(worker, moves, FIX_GO));
  fixQueue = next.catch(() => {});
  return next;
}
// The player's chances after their move: the engine answers for the other side.
const fixAfter = async (p, uci) => 100 - (await fixLook([...p.history, uci])).chance;

// Fills in what the engine thinks; false when the move turns out to be fine
// (a sacrifice looks like lost material until somebody calculates it).
async function fixCheck(p) {
  const before = await fixLook(p.history);
  const played = await fixAfter(p, p.played);
  p.chance = before.chance;
  p.best = before.best;
  p.dropped = played;
  return p.best !== p.played && before.chance - played >= FIX_DROP;
}

LAB_VIEWS.fix = (node) => {
  if (labNeed(node, 1)) return;
  const keep = (lab.keep.fix ??= { player: lab.cast[0].id });
  const score = String(lab.params?.get('score') || '').match(/^(\d{1,2})-(\d{1,2})$/);
  node.innerHTML = `${score ? `<p class="lab-fix-beat">${t('lab.fix.beat', { a: score[1], b: score[2] })}</p>` : ''}<div class="lab-row">${labSelect('fix-who', t('lab.fix.who'), labOptions(keep.player))}</div><div id="fix"></div>`;
  const box = $('#fix');
  $('#fix-who').onchange = () => {
    lab.keep.fix = { player: $('#fix-who').value };
    labRender();
  };
  if (keep.data) return fixPaint(box, keep);
  const player = labPlayer(keep.player);
  labRun(
    box,
    (say) => labCall('blunders', [player], { player: player.id }, say),
    (data) => {
      Object.assign(keep, { data, list: [...data.puzzles], at: 0, solved: 0, tried: 0 });
      fixPaint(box, keep);
    },
    t('lab.fix.load'),
  );
};

function fixPaint(box, keep) {
  const run = lab.run;
  const here = () => run === lab.run && box.isConnected;
  if (!keep.list.length) {
    box.innerHTML = `<p class="lab-wait">${t('lab.fix.none')}</p>`;
    return;
  }
  if (keep.at >= keep.list.length) return fixDone(box, keep);
  const p = keep.list[keep.at];
  labPlaying(true); // the board gets the screen
  if (!p.ready) {
    box.innerHTML = labBusy(t('lab.fix.think'));
    p.checking ??= fixCheck(p);
    p.checking.then(
      (worth) => {
        if (worth) p.ready = true;
        else keep.list.splice(keep.list.indexOf(p), 1);
        if (here()) fixPaint(box, keep);
      },
      (error) => {
        console.warn('engine', error);
        p.checking = null;
        // Lichess has already named a best move: the position can be asked without an engine.
        if (p.best) {
          p.ready = p.offline = true;
          if (here()) fixPaint(box, keep);
        } else if (here()) {
          box.innerHTML = `<p class="lab-error" role="alert">${t('lab.fix.noengine')}</p><button type="button" class="lab-go" id="fix-reload">${t('lab.fix.retry')}</button>`;
          $('#fix-reload').onclick = () => fixPaint(box, keep);
        }
      },
    );
    return;
  }
  const flip = p.color === 'black';
  const answer = (p.answer ??= {});
  const name = labPlayer(keep.player).name;
  const san = (uci) => p.legal[uci] || p.legal[uci.slice(0, 4)] || uci;
  const moves = Object.entries(p.legal).sort((a, b) => a[1].localeCompare(b[1]));
  box.innerHTML = `${labHud([[t('lab.fix.hud.n'), `${keep.at + 1}/${keep.list.length}`], [t('lab.fix.hud.solved'), `${keep.solved}/${keep.tried}`, 'big']])}
    <div class="lab-duo"><div class="lab-stand"><div id="fix-board"></div></div><div class="lab-panel"><p class="lab-kicker">${date(p.game.date)} · ${speedName(p.game.speed)}</p>
    <h3>${t('lab.fix.turn', { side: t('lab.fix.' + p.color), name: esc(name), san: esc(san(p.played)) })}</h3>
    ${answer.done ? '' : `${labSelect('fix-move', t('lab.fix.pick'), `<option value="">${t('lab.fix.choose')}</option>${moves.map(([uci, text]) => `<option value="${uci}">${esc(text)}</option>`).join('')}`)}<div class="lab-row"><button type="button" id="fix-hint">${t('lab.fix.hint')}</button><button type="button" id="fix-reveal">${t('lab.fix.reveal')}</button></div>`}
    <div id="fix-verdict" aria-live="polite">${answer.text ? `<p class="lab-verdict ${answer.right ? 'good' : 'bad'}">${answer.text}</p>` : ''}</div>
    ${answer.done ? `<div class="lab-row"><button type="button" class="lab-go" id="fix-next">${t('lab.fix.next')}</button></div><p class="lab-meta">${labPlayers(p.game)} ${labGameLink(p.game, t('lab.fix.game'))}</p>` : ''}
    <div class="lab-row"><button type="button" id="fix-share">${t('lab.fix.challenge')}</button><span id="fix-status" role="status"></span></div></div></div>`;

  const board = $('#fix-board');
  let from = answer.hint ? p.best.slice(0, 2) : null;
  const draw = () => {
    const shown = answer.done ? p.best : p.last;
    const spots = !answer.done && from ? [[from, 'pick'], ...moves.filter(([uci]) => uci.startsWith(from)).map(([uci]) => [uci.slice(2, 4), 'to'])] : [];
    board.innerHTML = boardSVG(p.fen, { flip, last: shown, spots });
  };
  draw();

  const tell = (text, right) => Object.assign(answer, { text, right });
  const finish = (right) => {
    answer.done = true;
    keep.tried++;
    if (right) keep.solved++;
    fixPaint(box, keep);
  };
  const play = async (uci) => {
    if (answer.busy || answer.done) return;
    answer.busy = true;
    try {
      if (uci === p.best) {
        tell(t('lab.fix.right'), true);
        return finish(!answer.missed);
      }
      let chance = null;
      if (!p.offline) {
        $('#fix-verdict').innerHTML = labBusy(t('lab.fix.think'));
        chance = await fixAfter(p, uci).catch(() => null);
        if (!here()) return;
      }
      if (chance !== null && chance >= p.chance - FIX_NEAR) {
        tell(t('lab.fix.good', { san: esc(san(p.best)) }), true);
        return finish(!answer.missed);
      }
      // A miss can be tried again, but no longer counts as solved.
      answer.missed = true;
      tell(chance === null ? t('lab.fix.was', { san: '…' }) : t('lab.fix.wrong', { san: esc(san(uci)), a: Math.round(chance), b: Math.round(p.chance) }), false);
      from = null;
      fixPaint(box, keep);
    } finally {
      answer.busy = false;
    }
  };

  board.onclick = (event) => {
    const svg = board.querySelector('svg');
    if (answer.done || !svg) return;
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    let col = Math.floor(at.x / 12),
      row = Math.floor(at.y / 12);
    if (col < 0 || col > 7 || row < 0 || row > 7) return;
    if (flip) [col, row] = [7 - col, 7 - row];
    const square = `${'abcdefgh'[col]}${8 - row}`;
    // A pawn reaching the last rank becomes a queen; other pieces are in the list.
    const move = from && [from + square, from + square + 'q'].find((uci) => p.legal[uci]);
    if (move) return play(move);
    from = moves.some(([uci]) => uci.startsWith(square)) ? square : null;
    draw();
  };
  if ($('#fix-move')) $('#fix-move').onchange = (e) => e.target.value && play(e.target.value);
  if ($('#fix-hint'))
    $('#fix-hint').onclick = () => {
      answer.hint = answer.missed = true;
      from = p.best.slice(0, 2);
      draw();
    };
  if ($('#fix-reveal'))
    $('#fix-reveal').onclick = () => {
      tell(t('lab.fix.was', { san: esc(san(p.best)) }), false);
      finish(false);
    };
  if ($('#fix-next'))
    $('#fix-next').onclick = () => {
      keep.at++;
      fixPaint(box, keep);
    };
  $('#fix-share').onclick = () => fixCopy(keep, $('#fix-status'));
}

const fixLink = (keep, extra = {}) => labLinkTo('fix', extra, [labPlayer(keep.player)]);
async function fixCopy(keep, status) {
  const link = fixLink(keep, keep.tried ? { score: `${keep.solved}-${keep.tried}` } : {});
  try {
    await navigator.clipboard.writeText(link);
    labSay(status, t('lab.fix.copied'));
  } catch {
    labSay(status, link);
  }
}

function fixDone(box, keep) {
  const big = t('lab.fix.solved', { a: keep.solved, b: keep.tried });
  box.innerHTML = `<div class="lab-panel"><h3>${t('lab.fix.done')}</h3><p class="lab-verdict ${keep.solved * 2 >= keep.tried ? 'good' : 'bad'}">${big}</p><div class="lab-row"><button type="button" class="lab-go" id="fix-again">${t('lab.fix.again')}</button></div><div id="fix-card"></div></div>`;
  $('#fix-again').onclick = () => {
    Object.assign(keep, { at: 0, solved: 0, tried: 0 });
    keep.list.forEach((p) => delete p.answer);
    fixPaint(box, keep);
  };
  const p = keep.list[0];
  labShareBlock($('#fix-card'), { tool: 'fix', title: t('lab.fix.name'), big, fen: p.fen, flip: p.color === 'black', last: p.best }, fixLink(keep, { score: `${keep.solved}-${keep.tried}` }));
}
