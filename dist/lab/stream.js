// Chess Lab, g: a quiz show for a stream. Two ways to vote: a room on a room server
// (server/rooms.py), or the Twitch chat, read anonymously straight from the browser.

const STREAM_SECONDS = 30;
const stream = { mode: 'twitch', server: '', room: null, me: null, socket: null, chat: null };

const streamServer = (value) => {
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url.origin + url.pathname.replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
};
// A room server is somebody else's: an invite link can name any address. Nothing it sends
// reaches the page until it has the type and the shape the room view expects.
function roomClean(data) {
  const int = (v) => (Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
  const pick = (v) => (Number.isInteger(v) ? v : null);
  const text = (v) => (typeof v === 'string' ? v.slice(0, 60) : '');
  const like = (v, shape) => (typeof v === 'string' && shape.test(v) ? v : '');
  const list = (v, most) => (Array.isArray(v) ? v.slice(0, most) : []);
  const d = data && typeof data === 'object' ? data : {};
  const q = d.question && typeof d.question === 'object' ? d.question : null;
  const out = {
    phase: like(d.phase, /^(lobby|question|revealed|over)$/) || 'lobby',
    round: int(d.round),
    count: int(d.count),
    votes: int(d.votes),
    answer: pick(d.answer),
    tally: Array.isArray(d.tally) ? list(d.tally, 4).map(int) : null,
    players: list(d.players, 100).map((p) => ({ name: text(p?.name), score: int(p?.score), gain: int(p?.gain), account: like(p?.account, /^[A-Za-z0-9_-]{2,30}$/) })),
    you: d.you && typeof d.you === 'object' ? { name: text(d.you.name), choice: pick(d.you.choice) } : null,
    question: q && {
      fen: like(q.fen, /^[pnbrqkPNBRQK1-8/]{15,90}$/),
      last: like(q.last, /^[a-h][1-8][a-h][1-8][qrbn]?$/) || null,
      side: q.side === 'black' ? 'black' : 'white',
      san: text(q.san),
      move: int(q.move),
      options: list(q.options, 4).map(text),
      seconds: int(q.seconds) || STREAM_SECONDS,
      left: int(q.left),
    },
  };
  // What joining and creating a room answer with.
  for (const [key, shape] of [['code', /^[A-Z0-9]{6}$/], ['token', /^[\w-]{1,64}$/], ['host', /^[\w-]{1,64}$/]]) if (like(d[key], shape)) out[key] = d[key];
  return out;
}
async function roomCall(path, body) {
  let response;
  try {
    // Plain text keeps a cross-origin request simple: no preflight.
    response = await fetch(`${stream.server}/api/rooms${path}`, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: body ? { 'Content-Type': 'text/plain' } : {}, credentials: 'omit', signal: AbortSignal.timeout(10_000) });
    const data = await response.json();
    if (response.ok) return roomClean(data);
    throw fail(/^\w{1,30}$/.test(data.code) ? data.code : 'server');
  } catch (error) {
    if (error.code) throw error;
    throw fail('labOffline');
  }
}
labRoom.leave = () => {
  stream.socket?.close();
  stream.socket = null;
  stream.chat = null;
};

// A quiz question in the form a room shows it.
function streamQuestion(q) {
  return { fen: q.fen.split(' ')[0], last: q.last, side: q.ply % 2 ? 'black' : 'white', san: q.san, move: Math.floor(q.ply / 2) + 1, options: q.options.map(labName), answer: q.options.indexOf(q.answer), seconds: stream.seconds || STREAM_SECONDS };
}
const streamAsk = (q) => t('lab.who.q', { side: labSide(q.side), san: `${q.move}${q.side === 'white' ? '.' : '…'} ${esc(q.san)}` });
const streamTable = (players) =>
  `<table class="lab-table"><caption>${t('lab.stream.table')}</caption><tbody>${players
    .slice(0, 15)
    .map((p, i) => `<tr><td>${i + 1}</td><th scope="row">${esc(p.name)}</th><td>${num(p.score)}</td><td class="good">${p.gain ? '+' + p.gain : ''}</td></tr>`)
    .join('')}</tbody></table>`;
// The first three, standing on their steps.
const streamPodium = (players) =>
  `<ol class="lab-podium">${players.slice(0, 3).map((p, i) => `<li class="p${i + 1}"><b>${esc(p.name)}</b><span>${num(p.score)}</span><i>${i + 1}</i></li>`).join('')}</ol>`;
const streamTime = () =>
  `<label class="lab-field"><span>${t('lab.stream.time')}</span><select id="stream-seconds">${[15, 30, 60].map((n) => `<option value="${n}"${n === (stream.seconds || STREAM_SECONDS) ? ' selected' : ''}>${t('lab.stream.left', { n })}</option>`).join('')}</select></label>`;
// The board and the options, shared by host, viewer and chat show.
function streamScene(q, { answer, tally, choice, onPick }) {
  const total = tally?.reduce((a, b) => a + b, 0) || 0;
  return `<div class="lab-duo"><div class="lab-stand">${boardSVG(q.fen, { flip: q.side === 'black', last: q.last })}</div><div class="lab-panel"><h3>${streamAsk(q)}</h3><div class="lab-choices">${q.options
    .map((name, i) => `<button type="button" data-vote="${i}" ${onPick && answer == null ? '' : 'disabled'} aria-pressed="${choice === i}" style="--share:${tally && total ? tally[i] / total : 0}" class="${tally ? 'voted ' : ''}${answer === i ? 'is-right' : answer != null && choice === i ? 'is-wrong' : ''}"><i>${i + 1}</i>${esc(name)}${tally ? `<small>${tally[i]} · ${pct(total ? tally[i] / total : 0)}</small>` : ''}</button>`)
    .join('')}</div><div id="stream-under"></div></div></div>`;
}

LAB_VIEWS.stream = (node) => {
  const code = (lab.params?.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const given = streamServer(lab.params?.get('server') || '');
  if (code && !stream.room) stream.mode = 'room';
  node.innerHTML = `<div class="lab-seg" role="group" aria-label="${esc(t('lab.stream.mode'))}">${['twitch', 'room'].map((m) => `<button type="button" data-how="${m}" aria-pressed="${m === stream.mode}">${t('lab.stream.' + m)}</button>`).join('')}</div><div id="stream"></div>`;
  node.querySelectorAll('[data-how]').forEach(
    (b) =>
      (b.onclick = () => {
        labRoom.leave();
        stream.mode = b.dataset.how;
        labRender();
      }),
  );
  const box = $('#stream');
  if (stream.mode === 'twitch') return twitchView(box);
  const run = lab.run;
  box.innerHTML = labBusy(t('lab.busy'));
  backend()
    .catch(() => false)
    .then((own) => {
      if (run !== lab.run) return;
      stream.server = stream.room?.server || given || (own ? new URL('./', location.href).href.replace(/\/$/, '') : streamServer(stream.typed || ''));
      if (stream.room) return roomView(box);
      roomDoor(box, code, own);
    });
};

function roomDoor(box, code, own) {
  const field = (id, label, value = '', max = 30) => `<label class="lab-field"><span>${label}</span><input id="${id}" type="text" maxlength="${max}" value="${esc(value)}" autocomplete="off" spellcheck="false"></label>`;
  box.innerHTML = `${own ? '' : `<p class="lab-note">${t('lab.stream.noserver')}</p><div class="lab-row">${field('stream-url', t('lab.stream.server'), stream.server, 200)}</div>`}
    ${code && stream.server ? `<p class="lab-note">${t('lab.stream.joinAt', { server: esc(stream.server) })}</p>` : ''}
    <form id="stream-join" class="lab-row">${field('stream-code', t('lab.stream.code'), code, 6)}${field('stream-nick', t('lab.stream.nick'), '', 20)}${field('stream-account', t('lab.stream.account'))}<button type="submit" class="lab-go">${t('lab.stream.join')}</button></form>
    ${code ? '' : `<div class="lab-row"><button type="button" id="stream-create">${t('lab.stream.create')}</button></div>`}<div id="stream-status" role="status"></div>`;
  const status = $('#stream-status');
  const address = () => {
    const input = $('#stream-url');
    if (input) stream.server = streamServer(stream.typed = input.value.trim());
    if (stream.server) return true;
    status.innerHTML = `<p class="lab-error">${t('lab.stream.badServer')}</p>`;
    return false;
  };
  const enter = async (task) => {
    if (!address()) return;
    status.innerHTML = labBusy(t('lab.busy'));
    try {
      stream.room = { server: stream.server, ...(await task()) };
      if (box.isConnected) roomView(box);
    } catch (error) {
      status.innerHTML = labError(error);
    }
  };
  $('#stream-join').onsubmit = (event) => {
    event.preventDefault();
    const room = $('#stream-code').value.trim().toUpperCase(),
      name = $('#stream-nick').value.trim();
    if (!/^[A-Z0-9]{6}$/.test(room) || !name) return;
    enter(async () => ({ ...(await roomCall(`/${room}/join`, { name, account: $('#stream-account').value.trim() })), code: room }));
  };
  if ($('#stream-create')) $('#stream-create').onclick = () => enter(() => roomCall('', {}));
}

function roomView(box) {
  const room = stream.room,
    host = Boolean(room.host),
    run = lab.run;
  const params = new URLSearchParams({ lab: 'stream', room: room.code });
  const own = new URL('./', location.href).href.replace(/\/$/, '');
  if (room.server !== own) params.set('server', room.server);
  const invite = `${room.server === own ? location.origin + location.pathname : isLocal() ? PUBLIC_URL : location.origin + location.pathname}?${params}`;
  box.innerHTML = `<div class="lab-room"><p class="lab-code">${t('lab.stream.code')} <b>${room.code}</b></p>${
    host ? `<p class="lab-note">${t('lab.stream.host')}</p><div class="lab-row"><label class="lab-field wide"><span>${t('lab.stream.invite')}</span><input readonly value="${esc(invite)}" id="stream-invite"></label><button type="button" id="stream-copy">${t('lab.link')}</button></div>` : ''
  }</div><div id="stream-scene"></div><div class="lab-row" id="stream-host"></div><div id="stream-side"></div>`;
  // A viewer only votes: the player list is the host's business.
  box.closest('.lab-body').classList.toggle('is-viewer', !host);
  if (host) $('#stream-copy').onclick = () => navigator.clipboard.writeText(invite).then(() => ($('#stream-copy').textContent = t('lab.copied')), () => $('#stream-invite').select());
  let shown = '',
    asked = 0,
    failures = 0,
    timer = null;
  const quiz = (stream.quiz ??= { questions: [], at: 0 });
  const paint = (data) => {
    const q = data.question;
    // Redrawn only when something visible changed, so that focus and animation stay.
    const stamp = JSON.stringify([data.phase, data.round, data.you?.choice, data.tally]);
    if (stamp !== shown) {
      shown = stamp;
      const scene = $('#stream-scene');
      if (!q) scene.innerHTML = `<p class="lab-wait">${host ? t('lab.stream.players', { n: data.count }) : t('lab.stream.waiting')}</p>`;
      else {
        scene.innerHTML = streamScene(q, { answer: data.answer, tally: data.tally, choice: data.you?.choice, onPick: !host });
        scene.querySelectorAll('[data-vote]').forEach(
          (b) =>
            (b.onclick = async () => {
              try {
                await roomCall(`/${room.code}/vote`, { token: room.token, choice: Number(b.dataset.vote) });
                poll();
              } catch (error) {
                $('#stream-under').innerHTML = labError(error);
              }
            }),
        );
      }
      if (host) paintHost(data);
      if (!host && data.phase === 'revealed' && data.you?.choice === data.answer && data.answer != null) labBurst(scene);
      // Number keys vote, like the buttons.
      lab.keys = !host && data.phase === 'question' ? (event) => scene.querySelector(`[data-vote="${Number(event.key) - 1}"]`)?.click() : null;
      if (data.phase === 'over') {
        scene.innerHTML = `<div class="lab-finale"><h3>${t('lab.stream.final')}</h3>${streamPodium(data.players)}</div>`;
        labBurst(scene, 70);
      }
    }
    asked = q?.seconds || asked;
    const under = $('#stream-under');
    if (under)
      under.innerHTML = `${data.phase === 'question' ? `<div class="lab-fuse" aria-hidden="true"><i class="${q.left < 6 ? 'low' : ''}" style="transform:scaleX(${q.left / asked})"></i></div>` : ''}<p class="lab-timer">${data.phase === 'question' ? t('lab.stream.left', { n: q.left }) + ' · ' : ''}${t('lab.stream.votes', { n: data.votes })}</p>${!host && data.phase === 'revealed' ? `<p class="lab-verdict ${data.you?.choice === data.answer ? 'good' : 'bad'}" role="status">${data.you?.choice === data.answer ? t('lab.stream.got', { n: data.players.find((p) => p.name === data.you.name)?.gain ?? 0 }) : t('lab.stream.missed')}</p>` : ''}${!host && data.phase === 'question' && data.you?.choice != null ? `<p class="lab-note">${t('lab.stream.sent')}</p>` : ''}`;
    $('#stream-side').innerHTML = `<p class="lab-kicker">${data.round ? t('lab.stream.roundn', { n: data.round }) + ' · ' : ''}${t('lab.stream.players', { n: data.count })}</p>${data.count ? streamTable(data.players) : ''}${
      host && data.players.some((p) => p.account) ? `<div class="lab-row lab-quick">${data.players.filter((p) => p.account && !lab.cast.some((c) => c.id === labId('lichess', p.account) || c.id === labId('chesscom', p.account))).slice(0, 6).map((p) => `<button type="button" data-viewer="${esc(p.account)}">${t('lab.stream.addViewer')}: ${esc(p.account)}</button>`).join('')}</div>` : ''
    }`;
    $('#stream-side').querySelectorAll('[data-viewer]').forEach(
      (b) =>
        (b.onclick = () => {
          if (labAdd(state.platform, b.dataset.viewer)) {
            quiz.questions = [];
            quiz.at = 0;
            labRender();
          }
        }),
    );
  };
  const paintHost = (data) => {
    const row = $('#stream-host');
    row.innerHTML = data.phase === 'question' ? `<button type="button" class="lab-go lab-big" data-host="reveal">${t('lab.stream.reveal')}</button>` : `${streamTime()}<button type="button" class="lab-go lab-big" data-host="round">${t('lab.stream.round')}</button>${data.phase === 'revealed' ? `<button type="button" class="lab-big" data-host="over">${t('lab.stream.finish')}</button>` : ''}<span id="stream-host-status" role="status">${lab.cast.length < 2 ? t('lab.need.two') : ''}</span>`;
    if ($('#stream-seconds')) $('#stream-seconds').onchange = () => (stream.seconds = Number($('#stream-seconds').value));
    row.querySelectorAll('[data-host]').forEach((button) => (button.onclick = async (event) => {
      event.target.disabled = true;
      try {
        if (event.target.dataset.host === 'reveal') await roomCall(`/${room.code}/reveal`, { host: room.host });
        else if (event.target.dataset.host === 'over') {
          await roomCall(`/${room.code}/reveal`, { host: room.host, over: true });
          labRecord({ tool: 'stream', note: ['lab.stream.players', { n: data.count }], flags: data.count ? ['showman'] : [] });
        } else {
          if (quiz.at >= quiz.questions.length) {
            quiz.questions = (await labCall('who', lab.cast, { seed: labSeed(), rounds: 15 })).questions;
            quiz.at = 0;
          }
          if (!quiz.questions.length) throw fail('labFew');
          await roomCall(`/${room.code}/round`, { host: room.host, question: streamQuestion(quiz.questions[quiz.at++]) });
        }
        await poll();
      } catch (error) {
        const status = $('#stream-host-status') || $('#stream-under');
        if (status) status.innerHTML = labError(error);
        event.target.disabled = false;
      }
    }));
  };
  const poll = async () => {
    if (run !== lab.run) return;
    try {
      const data = await roomCall(`/${room.code}?${new URLSearchParams(host ? { host: room.host } : { token: room.token })}`);
      failures = 0;
      if (run === lab.run) paint(data);
    } catch (error) {
      if (run !== lab.run) return;
      if (error.code === 'labRoom' || ++failures > 5) {
        clearInterval(timer);
        stream.room = null;
        stream.quiz = null;
        box.innerHTML = `<p class="lab-error" role="alert">${t(error.code === 'labRoom' ? 'lab.stream.gone' : 'lab.stream.offline')}</p>`;
      }
    }
  };
  timer = labEvery(1200, poll);
  poll();
}

// ---- Twitch chat: no server, no account. Votes are counted on this screen.
function twitchView(box) {
  const chat = (stream.chat ??= { channel: '', questions: [], at: 0, votes: new Map(), scores: new Map(), phase: 'lobby', q: null });
  box.innerHTML = `<div class="lab-row">${streamTime()}</div><form id="chat-form" class="lab-row"><label class="lab-field"><span>${t('lab.stream.channel')}</span><input id="chat-channel" type="text" maxlength="25" value="${esc(chat.channel)}" autocomplete="off" spellcheck="false"></label><button type="submit" class="lab-go">${t('lab.stream.listen')}</button></form><p id="chat-status" role="status">${stream.socket ? t('lab.stream.listening', { name: esc(chat.channel) }) : ''}</p><div id="chat-scene"></div><div class="lab-row" id="chat-host"></div><div id="chat-side"></div>`;
  $('#stream-seconds').onchange = () => (stream.seconds = Number($('#stream-seconds').value));
  const reveal = () => {
    if (chat.phase !== 'question') return;
    chat.phase = 'revealed';
    chat.gains = new Set();
    for (const [name, vote] of chat.votes) {
      const right = vote === chat.q.answer;
      chat.scores.set(name, (chat.scores.get(name) || 0) + (right ? 100 : 0));
      if (right) chat.gains.add(name);
    }
    paint();
  };
  const connect = (channel) => {
    stream.socket?.close();
    const socket = (stream.socket = new WebSocket('wss://irc-ws.chat.twitch.tv:443'));
    socket.onopen = () => {
      // "justinfan" is Twitch's read-only guest: no sign-in, nothing can be sent to chat.
      socket.send(`NICK justinfan${10000 + Math.floor(Math.random() * 80000)}`);
      socket.send(`JOIN #${channel}`);
      const status = $('#chat-status');
      if (status) status.textContent = t('lab.stream.listening', { name: channel });
    };
    socket.onmessage = ({ data }) => {
      for (const line of String(data).split('\r\n')) {
        if (line.startsWith('PING')) socket.send('PONG :tmi.twitch.tv');
        const said = /^(?:@[^ ]+ )?:([a-z0-9_]{1,25})![^ ]+ PRIVMSG #[a-z0-9_]+ :\s*!?([1-4])\s*$/i.exec(line);
        if (said && chat.phase === 'question' && Number(said[2]) <= chat.q.options.length) {
          chat.votes.set(said[1], Number(said[2]) - 1);
          count();
        }
      }
    };
    socket.onclose = () => {
      if (stream.socket !== socket) return;
      stream.socket = null;
      const status = $('#chat-status');
      if (status) status.textContent = t('lab.stream.lost');
    };
  };
  $('#chat-form').onsubmit = (event) => {
    event.preventDefault();
    const channel = $('#chat-channel').value.trim().replace(/^#/, '').toLowerCase();
    if (!/^[a-z0-9_]{2,25}$/.test(channel)) return;
    chat.channel = channel;
    connect(channel);
  };
  const count = () => {
    const line = $('#stream-under');
    if (!line) return;
    const left = chat.phase === 'question' ? Math.max(0, Math.ceil((chat.until - Date.now()) / 1000)) : null;
    line.innerHTML = `${left == null ? '' : `<div class="lab-fuse" aria-hidden="true"><i class="${left < 6 ? 'low' : ''}" style="transform:scaleX(${left / chat.q.seconds})"></i></div>`}<p class="lab-timer">${left == null ? '' : t('lab.stream.left', { n: left }) + ' · '}${t('lab.stream.votes', { n: chat.votes.size })}</p>`;
  };
  const table = () =>
    [...chat.scores].map(([name, score]) => ({ name, score, gain: chat.gains?.has(name) ? 100 : 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const paint = () => {
    const revealed = chat.phase === 'revealed';
    const tally = revealed ? chat.q.options.map((_, i) => [...chat.votes.values()].filter((v) => v === i).length) : null;
    $('#chat-scene').innerHTML = chat.q ? streamScene(chat.q, { answer: revealed ? chat.q.answer : null, tally }) : '';
    if (chat.q) count();
    $('#chat-side').innerHTML = chat.scores.size ? streamTable(table()) : '';
    $('#chat-host').innerHTML = chat.phase === 'question' ? `<button type="button" class="lab-go" data-chat="reveal">${t('lab.stream.reveal')}</button>` : `<button type="button" class="lab-go" data-chat="round">${t(chat.q ? 'lab.stream.round' : 'lab.stream.deal')}</button><span role="status" id="chat-host-status">${lab.cast.length < 2 ? t('lab.need.two') : ''}</span>`;
    $('#chat-host button').onclick = async (event) => {
      if (event.target.dataset.chat === 'reveal') return reveal();
      event.target.disabled = true;
      try {
        if (chat.at >= chat.questions.length) {
          chat.questions = (await labCall('who', lab.cast, { seed: labSeed(), rounds: 15 })).questions;
          chat.at = 0;
        }
        if (!chat.questions.length) throw fail('labFew');
        chat.q = streamQuestion(chat.questions[chat.at++]);
        chat.votes = new Map();
        chat.phase = 'question';
        chat.until = Date.now() + chat.q.seconds * 1000;
        labRecord({ tool: 'stream', note: ['lab.stream.twitch'], flags: stream.socket ? ['showman'] : [] });
        if (box.isConnected) paint();
      } catch (error) {
        const status = $('#chat-host-status');
        if (status) status.innerHTML = labError(error);
        event.target.disabled = false;
      }
    };
  };
  paint();
  // Voting closes when the time is up, with or without a click.
  labEvery(250, () => {
    if (chat.phase !== 'question' || !$('#chat-scene')) return;
    if (Date.now() >= chat.until) reveal();
    else count();
  });
}
