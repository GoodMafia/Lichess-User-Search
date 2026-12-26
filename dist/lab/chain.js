// Chess Lab, f: the shortest chain of wins between two players among the games read.
// Each link is one real game. Only public game lists are read, one player at a time.

const chain = { memory: new Map(), job: null, last: null };
const CHAIN_GAMES = 100;

async function chainLichess(name, signal) {
  const query = new URLSearchParams({ max: String(CHAIN_GAMES), rated: 'true', moves: 'false', perfType: 'ultraBullet,bullet,blitz,rapid,classical,correspondence', sort: 'dateDesc' });
  const response = await request(`https://lichess.org/api/games/user/${encodeURIComponent(name)}?${query}`, signal, 'application/x-ndjson', 'notFound');
  const out = [];
  for (const line of (await response.text()).split('\n')) {
    if (!line.trim()) continue;
    const g = JSON.parse(line),
      white = g.players?.white,
      black = g.players?.black;
    if (!g.winner || !white?.user?.name || !black?.user?.name || (g.variant && g.variant !== 'standard') || !/^[A-Za-z0-9]{8}$/.test(g.id)) continue;
    const [win, lose] = g.winner === 'white' ? [white, black] : [black, white];
    out.push({ winner: win.user.name, loser: lose.user.name, wr: win.rating, lr: lose.rating, date: g.createdAt, url: `https://lichess.org/${g.id}${g.winner === 'black' ? '/black' : ''}` });
  }
  return out;
}
async function chainChesscom(name, signal) {
  const path = encodeURIComponent(name.toLowerCase());
  const { archives = [] } = await chesscomJson(path + '/games/archives', signal);
  const out = [];
  // The latest months, newest first, until there are enough games.
  for (const url of archives.slice(-3).reverse()) {
    const month = /(\d{4}\/\d\d)$/.exec(url)?.[1];
    if (!month) continue;
    const { games = [] } = await chesscomJson(`${path}/games/${month}`, signal);
    for (const g of games.reverse()) {
      if (!g.rated || g.rules !== 'chess' || !/^https:\/\/www\.chess\.com\//.test(g.url)) continue;
      const side = g.white?.result === 'win' ? 'white' : g.black?.result === 'win' ? 'black' : null;
      if (!side) continue;
      const win = g[side],
        lose = g[side === 'white' ? 'black' : 'white'];
      out.push({ winner: win.username, loser: lose.username, wr: win.rating, lr: lose.rating, date: (g.end_time || 0) * 1000, url: g.url });
      if (out.length >= CHAIN_GAMES) return out;
    }
  }
  return out;
}
async function chainGames(platform, name, signal) {
  const id = labId(platform, name);
  if (!chain.memory.has(id)) {
    const read = platform === 'chesscom' ? chainChesscom : chainLichess,
      turn = platform === 'chesscom' ? chesscomTurn : lichessTurn;
    chain.memory.set(id, await turn(() => read(name, signal), signal));
  }
  return chain.memory.get(id);
}

// Breadth first from both ends. ``forward``: beaten (directly or not) by the start;
// ``backward``: players who beat (directly or not) the goal.
async function chainSearch({ platform, from, to, budget, signal, onStep }) {
  const low = (n) => n.toLowerCase(),
    start = low(from),
    goal = low(to);
  const names = new Map([[start, from], [goal, to]]),
    rating = new Map(),
    wins = new Map(); // winner -> loser -> game
  const side = () => ({ depth: new Map(), queue: [] });
  const forward = side(),
    backward = side();
  forward.depth.set(start, 0);
  forward.queue.push(start);
  backward.depth.set(goal, 0);
  backward.queue.push(goal);
  const shortest = () => {
    const before = new Map([[start, null]]),
      queue = [start];
    while (queue.length) {
      const at = queue.shift();
      for (const [next, game] of wins.get(at) || []) {
        if (before.has(next)) continue;
        before.set(next, { at, game });
        if (next === goal) {
          const path = [];
          for (let n = goal; before.get(n); n = before.get(n).at) path.unshift(before.get(n).game);
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  };
  let read = 0;
  const done = new Set();
  // Nearest first; among equals the strongest, because strong players lead to masters.
  const take = (half) => {
    half.queue.sort((a, b) => half.depth.get(a) - half.depth.get(b) || (rating.get(b) || 0) - (rating.get(a) || 0));
    while (half.queue.length) {
      const next = half.queue.shift();
      if (!done.has(next)) return next;
    }
    return null;
  };
  while (read < budget) {
    signal.throwIfAborted();
    const useForward = read % 2 === 0;
    let half = useForward ? forward : backward,
      node = take(half);
    if (node == null) {
      half = useForward ? backward : forward;
      node = take(half);
    }
    if (node == null) break;
    done.add(node);
    onStep({ name: names.get(node), read, budget, forward, backward, names });
    let games;
    try {
      games = await chainGames(platform, names.get(node), signal);
    } catch (error) {
      // A closed account in the middle of the web is no reason to stop.
      if (error.code === 'notFound' && node !== start && node !== goal) continue;
      throw error;
    }
    read++;
    for (const game of games) {
      const w = low(game.winner),
        l = low(game.loser);
      if (w === l || !LINK_USER.test(game.winner) || !LINK_USER.test(game.loser)) continue;
      names.set(w, game.winner);
      names.set(l, game.loser);
      rating.set(w, game.wr);
      rating.set(l, game.lr);
      if (!wins.has(w)) wins.set(w, new Map());
      if (!wins.get(w).has(l)) wins.get(w).set(l, game);
      const [mine, other] = half === forward ? [w, l] : [l, w];
      if (mine === node && !half.depth.has(other)) {
        half.depth.set(other, half.depth.get(node) + 1);
        half.queue.push(other);
      }
    }
    const path = shortest();
    onStep({ name: names.get(node), read, budget, forward, backward, names, path });
    if (path) return { path, read, people: names.size };
  }
  return { path: null, read, people: names.size };
}

// The web: the two ends at the sides, each step one column further in. Every square
// is a person whose name can be opened; the found chain is drawn across the middle.
function chainGraph(step, from, to) {
  const W = 1200,
    H = 560,
    low = (n) => n.toLowerCase();
  const cells = [];
  const column = (half, mirror) => {
    const byDepth = new Map();
    for (const [name, depth] of half.depth) {
      if (depth > 3) continue;
      if (!byDepth.has(depth)) byDepth.set(depth, []);
      byDepth.get(depth).push(name);
    }
    for (const [depth, list] of byDepth) {
      const x = mirror ? W - 60 - depth * 150 : 60 + depth * 150;
      list.slice(0, 22).forEach((name, i, shown) => cells.push({ name, x: x + (depth && i % 2 ? (mirror ? -26 : 26) : 0), y: depth ? 20 + ((i + 0.5) * (H - 40)) / shown.length : H / 2, depth, mirror }));
    }
  };
  column(step.forward, false);
  column(step.backward, true);
  const node = (name, x, y, cls, size) =>
    `<g role="button" tabindex="0" data-person="${esc(name)}" aria-label="${esc(step.names.get(name) || name)}"><rect class="${cls}" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}"/><title>${esc(step.names.get(name) || name)}</title></g>`;
  let path = '';
  if (step.path) {
    const people = [low(from), ...step.path.map((g) => low(g.loser))];
    const at = people.map((name, i) => ({ name, x: 60 + (i * (W - 120)) / (people.length - 1), y: H / 2 + (i % 2 ? -110 : 110) * (i > 0 && i < people.length - 1) }));
    path = `<polyline class="found" pathLength="1" points="${at.map((p) => `${p.x},${p.y}`).join(' ')}"/>${at
      .map((p) => `${node(p.name, p.x, p.y, 'hit', 30)}<text x="${Math.max(80, Math.min(W - 80, p.x))}" y="${p.y + 44}">${esc(step.names.get(p.name))}</text>`)
      .join('')}`;
  }
  return `<svg class="lab-web${step.path ? ' solved' : ''}" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(t('lab.chain.graph'))}">${cells
    .map((c) => `<line x1="${c.mirror ? W - 60 : 60}" y1="${H / 2}" x2="${c.x}" y2="${c.y}"/>`)
    .join('')}${cells.map((c) => node(c.name, c.x, c.y, c.mirror ? 'goal' : 'start', c.depth ? 16 : 30)).join('')}${
    path || `<text class="from" x="8" y="${H / 2 + 48}">${esc(from)}</text><text class="to" x="${W - 8}" y="${H / 2 + 48}">${esc(to)}</text>`
  }</svg>`;
}

// What the search has read about one person.
function chainPerson(step, id, platform) {
  const name = step.names.get(id) || id,
    games = chain.memory.get(labId(platform, id));
  const link = (g) => `<a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${t('lab.open')} ↗</a>`;
  const list = (rows, other, rating) =>
    rows.length ? `<ul class="lab-reveal">${rows.slice(0, 5).map((g) => `<li><span><b>${esc(g[other])}</b> <small>${g[rating] || ''}</small> · ${date(g.date)} ${link(g)}</span></li>`).join('')}</ul>` : `<p class="lab-note">${t('lab.chain.nothing')}</p>`;
  let body = `<p class="lab-note">${t('lab.chain.unread')}</p>`;
  if (games) {
    const won = games.filter((g) => g.winner.toLowerCase() === id).sort((a, b) => (b.lr || 0) - (a.lr || 0)),
      lost = games.filter((g) => g.loser.toLowerCase() === id).sort((a, b) => (b.wr || 0) - (a.wr || 0));
    const rating = won[0]?.wr || lost[0]?.lr;
    body = `<p>${rating ? t('lab.chain.rating', { n: rating }) + ' · ' : ''}${t('lab.chain.record', { w: won.length, l: lost.length })}</p>
      <h4>${t('lab.chain.best')}</h4>${list(won, 'loser', 'lr')}<h4>${t('lab.chain.lostto')}</h4>${list(lost, 'winner', 'wr')}`;
  }
  return `<h3>${esc(name)}</h3>${body}<div class="lab-row"><button type="button" data-set="from">${t('lab.chain.setfrom')}</button><button type="button" data-set="to">${t('lab.chain.setto')}</button></div>`;
}

LAB_VIEWS.chain = (node) => {
  const keep = (lab.keep.chain ??= {
    platform: lab.cast[0]?.platform || state.platform,
    from: lab.params?.get('from') || lab.cast[0]?.name || '',
    to: lab.params?.get('to') || '',
    budget: 30,
  });
  const input = (id, label, value) => `<label class="lab-field"><span>${label}</span><input id="${id}" type="text" maxlength="30" value="${esc(value)}" autocomplete="off" autocapitalize="none" spellcheck="false"></label>`;
  node.innerHTML = `<form id="chain-form" class="lab-row">${labSelect('chain-site', t('lab.cast.site'), Object.entries(PLATFORMS).map(([v, l]) => `<option value="${v}"${v === keep.platform ? ' selected' : ''}>${l}</option>`).join(''))}${input('chain-from', t('lab.chain.from'), keep.from)}${input('chain-to', t('lab.chain.to'), keep.to)}${labSelect('chain-depth', t('lab.chain.depth'), [[30, 'lab.chain.quick'], [80, 'lab.chain.deep']].map(([v, k]) => `<option value="${v}"${v === keep.budget ? ' selected' : ''}>${t(k)}</option>`).join(''))}<button type="submit" class="lab-go">${t('lab.chain.go')}</button></form>
    <div class="lab-row lab-quick">${LAB_MASTERS.map(([site, name, who], i) => `<button type="button" data-goal="${i}" data-site="${site}">${t('lab.chain.to')}: ${esc(who)}</button>`).join('')}</div>
    <div id="chain-status" role="status"></div><div class="lab-explore web" id="chain-explore" hidden><div class="lab-scroll" id="chain-web" tabindex="0"></div><aside class="lab-inspect" id="chain-person"><p class="lab-note">${t('lab.chain.tap')}</p></aside></div><div id="chain-result"></div><p class="lab-note">${t('lab.chain.note')}</p>`;
  const quick = () => node.querySelectorAll('[data-goal]').forEach((b) => (b.hidden = b.dataset.site !== keep.platform));
  quick();
  $('#chain-site').onchange = () => {
    keep.platform = $('#chain-site').value;
    quick();
  };
  node.querySelectorAll('[data-goal]').forEach((b) => (b.onclick = () => ($('#chain-to').value = LAB_MASTERS[b.dataset.goal][1])));

  const draw = (step) => {
    $('#chain-explore').hidden = false;
    $('#chain-web').innerHTML = chainGraph(step, keep.from, keep.to);
  };
  const open = (target) => {
    const person = target.closest?.('[data-person]');
    if (!person || !(chain.last || keep.step)) return;
    const panel = $('#chain-person');
    panel.innerHTML = chainPerson(chain.last || keep.step, person.dataset.person, keep.platform);
    panel.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => ($(`#chain-${b.dataset.set}`).value = panel.querySelector('h3').textContent)));
  };
  $('#chain-web').onclick = (event) => open(event.target);
  $('#chain-web').onkeydown = (event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), open(event.target));

  const result = (found) => {
    const box = $('#chain-result');
    if (!found.path) {
      box.innerHTML = `<p class="lab-wait">${t('lab.chain.none')}</p>`;
      return;
    }
    const people = [found.path[0].winner, ...found.path.map((g) => g.loser)];
    box.innerHTML = `<div class="lab-finale"><h3 class="lab-huge-line">${t('lab.chain.found', { count: found.path.length })}</h3><ol class="lab-links">${found.path
      .map((g, i) => `<li style="animation-delay:${i * 120}ms"><i>${i + 1}</i><span>${t('lab.chain.beat', { a: `<b>${esc(g.winner)}</b> <small>${g.wr || ''}</small>`, b: `<b>${esc(g.loser)}</b> <small>${g.lr || ''}</small>` })}</span><small>${date(g.date)}</small><a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${t('lab.open')} ↗</a></li>`)
      .join('')}</ol><div id="chain-share"></div></div>`;
    labShareBlock($('#chain-share'), {
      tool: 'chain', title: t('lab.chain.name'), big: t('lab.chain.card', { a: people[0], b: people.at(-1) }),
      chain: people, lines: [`${t('lab.chain.found', { count: found.path.length })} · ${siteName(keep.platform)}`],
    }, labLinkTo('chain', { from: people[0], to: people.at(-1) }, []));
  };
  const status = (found) => ($('#chain-status').innerHTML = `<p class="lab-kicker">${t('lab.chain.checked', { a: found.read, b: found.budget ?? found.read, n: found.people })}</p>`);

  $('#chain-form').onsubmit = async (event) => {
    event.preventDefault();
    if (chain.job) return chain.job.abort();
    Object.assign(keep, { from: $('#chain-from').value.trim(), to: $('#chain-to').value.trim(), budget: Number($('#chain-depth').value) });
    const say = $('#chain-status');
    if (!LINK_USER.test(keep.from) || !LINK_USER.test(keep.to)) return (say.innerHTML = `<p class="lab-error">${t('error.username', { site: siteName(keep.platform) })}</p>`);
    if (keep.from.toLowerCase() === keep.to.toLowerCase()) return (say.innerHTML = `<p class="lab-error">${t('lab.chain.same')}</p>`);
    const job = (chain.job = new AbortController()),
      run = lab.run,
      button = $('#chain-form button[type=submit]');
    button.textContent = t('lab.chain.stop');
    $('#chain-result').innerHTML = '';
    chain.last = null;
    try {
      const found = await chainSearch({
        platform: keep.platform, from: keep.from, to: keep.to, budget: keep.budget, signal: job.signal,
        onStep: (step) => {
          // Leaving the screen stops the downloads.
          if (run !== lab.run) return job.abort();
          say.innerHTML = labBusy(`${t('lab.chain.checking', { name: step.name })} · ${t('lab.chain.checked', { a: step.read, b: step.budget, n: step.names.size })}`);
          chain.last = step;
          draw(step);
        },
      });
      if (run !== lab.run) return;
      keep.found = found;
      keep.step = chain.last;
      status(found);
      if (found.path) {
        const goal = found.path.at(-1).loser.toLowerCase();
        labRecord({ tool: 'chain', note: ['lab.chain.found', { count: found.path.length }], flags: ['agent', LAB_MASTERS.some((m) => m[1].toLowerCase() === goal) && 'master'].filter(Boolean) });
        labBurst($('#chain-web'), 50);
      }
      result(found);
    } catch (error) {
      if (run === lab.run) say.innerHTML = error.name === 'AbortError' ? '' : labError(error.code ? Object.assign(error, { params: { site: siteName(keep.platform), ...error.params } }) : fail('network'));
    } finally {
      if (chain.job === job) chain.job = null;
      if (button.isConnected) button.textContent = t('lab.chain.go');
    }
  };
  if (keep.found) {
    status(keep.found);
    draw(keep.step);
    result(keep.found);
  }
};
