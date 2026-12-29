// Pixel Survival with a Twitch chat: every viewer is a pixel with one life. The chat
// is read by the browser itself (read-only guest, no sign-in, no server); names stay
// on this screen and are never stored or sent anywhere.
const SURVIVAL_CHAT_SECONDS = 30; // chat messages reach the screen late
const SURVIVAL_WALL = 600;
let svChat = null; // {channel, state, socket, players: Map(name → {vote, out, lived}), fell: Set, retry}

const survivalSeconds = () => (svChat ? SURVIVAL_CHAT_SECONDS : SURVIVAL_SECONDS);

// What a viewer typed, as a legal move of this moment, or null. A stream chat writes
// moves every way there is: Nf3, nf3, e2e4, Кf3, конь ф3, K:f3, д4, «!ход 12. e4»,
// «рокировка», or a move followed by an emote.
const SURVIVAL_PIECES = [
  [/^(?:король|кр)/i, 'K'], [/^(?:ферзь|королева|ф(?=[a-hа-гдех:x*]))/i, 'Q'], [/^(?:ладья|л)/i, 'R'],
  [/^(?:слон|с(?=[a-hа-гдесхф:x*]))/i, 'B'], [/^(?:конь|к)/i, 'N'],
  [/^(?:king)/i, 'K'], [/^(?:queen)/i, 'Q'], [/^(?:rook)/i, 'R'], [/^(?:bishop)/i, 'B'], [/^(?:knight)/i, 'N'],
];
// Cyrillic letters typed for the files of the board.
const survivalLatin = (s) =>
  s
    .replace(/х(?=[1-8])/gi, 'h')
    .replace(/[абвсдефгх]/gi, (c) => ({ а: 'a', б: 'b', в: 'b', с: 'c', д: 'd', е: 'e', ф: 'f', г: 'g', х: 'x' })[c.toLowerCase()]);

function survivalChatRead(text, moves) {
  const only = (test) => {
    const found = moves.filter(test);
    return found.length === 1 ? found[0][0] : null;
  };
  const castle = text.replace(/[\s-]/g, '').toLowerCase().replace(/^[0оo]{2,3}$/, (z) => 'o'.repeat(z.length));
  const long = /^(ooo|длинная(рокировка)?|рокировкадлинная|longcastle)$/.test(castle);
  const short = /^(oo|короткая(рокировка)?|рокировкакороткая|shortcastle)$/.test(castle);
  if (long || short) return only(([, san]) => san.replace(/[+#]/g, '') === (long ? 'O-O-O' : 'O-O'));
  if (/^(рокировка|castle)$/.test(castle)) return only(([, san]) => san.startsWith('O-O'));
  const typed = text
    .replace(/(берет|бьет|бьёт|takes)/gi, 'x')
    .replace(/[:*×]/g, 'x')
    .replace(/[–—]/g, '-')
    .replace(/\s+(на|to)\s+/gi, ' ')
    .replace(/\s+/g, '');
  if (!typed || typed.length > 8) return null;
  const readings = [];
  for (const [name, letter] of SURVIVAL_PIECES) if (name.test(typed)) readings.push(survivalLatin(typed.replace(name, letter)));
  // Without a piece letter: «С4» and «ф3» may also be the squares c4 and f3.
  readings.push(survivalLatin(typed));
  for (const s of readings) {
    const squares = /^([a-h][1-8])[-x]?([a-h][1-8])=?q?$/.exec(s.toLowerCase());
    const bare = (x) => x.replace(/[x=+#]/g, '');
    const move =
      (squares && only(([uci]) => uci === squares[1] + squares[2] || uci === `${squares[1]}${squares[2]}q`)) ||
      only(([, san]) => san.replace(/[+#]/g, '') === s) ||
      only(([, san]) => bare(san) === bare(s)) ||
      only(([, san]) => bare(san).toLowerCase() === bare(s).toLowerCase());
    if (move) return move;
  }
  return null;
}

function survivalChatMove(text, moment) {
  const typed = String(text)
    .replace(/[\u{E0000}\u034F]/gu, '')
    .trim()
    .replace(/^!?(move|ход)\s+/i, '')
    .replace(/^\d{1,3}\s*\.+\s*/, '')
    .replace(/[+#!?.,)\s]+$/, '');
  if (!typed || typed.length > 40) return null;
  const moves = Object.keys(moment.ev).map((uci) => [uci, survivalSan(moment, uci)]);
  const whole = survivalChatRead(typed, moves);
  if (whole) return whole;
  // «e4 PogChamp»: the move comes first. A message that argues against a move is no vote.
  const words = typed.split(/[\s,!]+/);
  if (words.length < 2 || words.length > 4 || /(^|\s)(не|нет|not|no|don'?t)(\s|$)/i.test(typed) || typed.includes('?')) return null;
  return survivalChatRead(words[0].replace(/[+#?.]+$/, ''), moves);
}

function survivalChatSaid(name, text) {
  if (!svChat || survival?.phase !== 'play') return;
  const move = survivalChatMove(text, survivalMoment());
  if (!move) return;
  let player = svChat.players.get(name);
  // Viewers join on the first moment; the last move typed before the clock stops counts.
  if (!player) {
    if (survival.at) return;
    svChat.players.set(name, (player = { vote: null, out: false, lived: 0 }));
  }
  if (player.out) return;
  player.vote = move;
  survivalChatPaint();
}

function survivalChatConnect(channel) {
  survivalChatStop();
  svChat = { channel, state: 'joining', socket: null, players: new Map(), fell: new Set(), retry: 0 };
  survivalChatOpen(svChat);
}
function survivalChatOpen(chat) {
  const socket = (chat.socket = new WebSocket('wss://irc-ws.chat.twitch.tv:443'));
  const state = (value) => {
    if (svChat !== chat) return;
    chat.state = value;
    survivalChatStatus();
  };
  // A channel that does not exist never answers.
  const patience = setTimeout(() => chat.state === 'joining' && state('silent'), 8000);
  socket.onopen = () => {
    socket.send(`NICK justinfan${10000 + Math.floor(Math.random() * 80000)}`);
    socket.send(`JOIN #${chat.channel}`);
  };
  socket.onmessage = ({ data }) => {
    for (const line of String(data).split('\r\n')) {
      if (line.startsWith('PING')) socket.send('PONG :tmi.twitch.tv');
      else if (/^:\S+ 366 /.test(line)) state('on');
      else if (/^:\S+ RECONNECT/.test(line)) socket.close();
      const said = /^(?:@\S+ )?:([a-z0-9_]{1,25})!\S+ PRIVMSG #\S+ :(.*)$/i.exec(line);
      if (said) survivalChatSaid(said[1], said[2]);
    }
  };
  socket.onclose = () => {
    clearTimeout(patience);
    if (svChat !== chat || chat.socket !== socket) return;
    state('lost');
    chat.retry = setTimeout(() => svChat === chat && survivalChatOpen(chat), 3000);
  };
}
function survivalChatStop() {
  if (!svChat) return;
  const chat = svChat;
  svChat = null;
  clearTimeout(chat.retry);
  chat.socket?.close();
}

// A new round empties the wall; a new moment empties the ballot.
function survivalChatRound() {
  if (!svChat) return;
  if (!survival.at) svChat.players.clear();
  svChat.fell = new Set();
  for (const player of svChat.players.values()) player.vote = null;
}
function survivalChatReveal(moment) {
  if (!svChat) return;
  for (const [name, player] of svChat.players) {
    if (player.out) continue;
    if (survivalFails(moment, player.vote)) {
      player.out = true;
      svChat.fell.add(name);
    } else player.lived++;
  }
}

const survivalChatAlive = () => [...svChat.players.values()].filter((p) => !p.out).length;
function survivalChatWall() {
  const shown = survival.phase !== 'play';
  const cells = [...svChat.players]
    .slice(0, SURVIVAL_WALL)
    .map(([name, p], i) => `<i class="${p.out ? (shown && svChat.fell.has(name) ? 'fell' : 'out') : shown || p.vote ? 'in' : ''}" style="--i:${i % 24}"></i>`)
    .join('');
  return `<div class="sv-wall" aria-hidden="true">${cells}</div>`;
}
// The panel beside the board. While the clock runs it never says who chose what.
function survivalChatPanel() {
  const total = svChat.players.size,
    voted = [...svChat.players.values()].filter((p) => p.vote).length;
  const count =
    survival.phase === 'play'
      ? t('sv.chat.voted', { n: voted })
      : t('sv.chat.alive', { a: survivalChatAlive(), b: total });
  const hint = survival.phase === 'play' && !survival.at ? `<p class="sv-note">${t('sv.chat.how')}</p>` : '';
  return `<p class="sv-chat-count" role="status">${count}</p>${hint}${survivalChatWall()}`;
}
function survivalChatPaint() {
  const panel = document.querySelector('#sv-chat');
  if (panel) panel.innerHTML = survivalChatPanel();
}

const survivalChatState = () => (svChat ? t(`sv.chat.${svChat.state}`, { name: esc(svChat.channel) }) : '');
function survivalChatStatus() {
  const line = document.querySelector('#sv-chat-status');
  if (line) line.innerHTML = survivalChatState();
}

// The way in, under the start button.
function survivalChatForm(node) {
  node.innerHTML = `<form class="sv-chat-form" id="sv-chat-form"><label for="sv-channel">${t('sv.chat.label')}</label><div><input id="sv-channel" type="text" maxlength="60" value="${esc(svChat?.channel || '')}" autocomplete="off" spellcheck="false"><button type="submit">${t('sv.chat.connect')}</button>${svChat ? `<button type="button" id="sv-chat-off">${t('sv.chat.off')}</button>` : ''}</div></form><p id="sv-chat-status" role="status">${survivalChatState()}</p>`;
  node.querySelector('form').onsubmit = (event) => {
    event.preventDefault();
    const channel = node.querySelector('input').value.trim().replace(/^#|^.*twitch\.tv\//, '').replace(/\/+$/, '').toLowerCase();
    if (!/^[a-z0-9_]{2,25}$/.test(channel)) {
      node.querySelector('#sv-chat-status').textContent = t('sv.chat.bad');
      return;
    }
    survivalChatConnect(channel);
    labRender();
  };
  const off = node.querySelector('#sv-chat-off');
  if (off)
    off.onclick = () => {
      survivalChatStop();
      labRender();
    };
}

// The last word on the chat: did anyone outlive the streamer?
function survivalChatResult(reach, total) {
  if (!svChat?.players.size) return '';
  const best = Math.max(...[...svChat.players.values()].map((p) => p.lived));
  const last = [...svChat.players].filter(([, p]) => p.lived === best).map(([name]) => name);
  const verdict = best > reach ? 'sv.chat.won' : best < reach ? 'sv.chat.beaten' : best === total ? 'sv.chat.both' : 'sv.chat.tie';
  const names = best ? `<p class="sv-chat-names">${t('sv.chat.longest', { n: best })} ${last.slice(0, 12).map(esc).join(', ')}${last.length > 12 ? ` +${last.length - 12}` : ''}</p>` : '';
  return `<p class="sv-chat-verdict">${t(verdict)}</p><p>${t('sv.chat.lived', { a: survivalChatAlive(), b: svChat.players.size })}</p>${names}${survivalChatWall()}`;
}
