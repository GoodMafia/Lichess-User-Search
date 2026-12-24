// Data layer shared by every view. All statistics are computed in Python, either
// by the FastAPI server or, when there is no server, by Pyodide in a worker.
const root = new URL('./', location.href);

// An error the interface can translate (see i18n.js, "error.*").
const fail = (code, params) => Object.assign(new Error(code), { code, params });

// Aborts after `ms` without a kick(), or when the caller's signal aborts.
function watchdog(signal, ms) {
  const controller = new AbortController();
  let timer;
  const forward = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', forward, { once: true });
  if (signal?.aborted) forward();
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(fail('timeout')), ms);
  };
  kick();
  return {
    signal: controller.signal,
    kick,
    done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    },
  };
}

// Is there a FastAPI server behind this page? Only a real answer is remembered:
// after a timeout (a busy or slowly starting server) the next call asks again.
let detected;
function backend() {
  // GitHub Pages never has one; asking there only put a 404 into the console.
  if (!location.protocol.startsWith('http') || location.hostname.endsWith('.github.io')) return Promise.resolve(false);
  detected ??= fetch(new URL('api/health', root), { signal: AbortSignal.timeout(8000) })
    .then(async (r) => {
      if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) return false;
      // Python is imported once: a server started before an update keeps the old code
      // while already serving the new page. Its answers must not be drawn.
      if ((await r.json()).engine !== ENGINE_ID) throw fail('outdatedServer');
      return true;
    })
    .catch((error) => {
      detected = undefined;
      if (error.code === 'outdatedServer') throw error;
      return false;
    });
  return detected;
}
let worker,
  sequence = 0;
const tasks = new Map();
const PLAYER_TTL = 10 * 60_000;
const players = new Map();
const reports = new Map();
let datasets = 0;

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value);
}

function stopWorker(code) {
  worker?.terminate();
  worker = null;
  players.clear();
  reports.clear();
  restored.clear();
  for (const task of tasks.values()) {
    clearTimeout(task.timer);
    task.reject(fail(code));
  }
  tasks.clear();
}

function dispatch(method, args) {
  if (!worker) {
    worker = new Worker(URL.createObjectURL(new Blob([PYTHON_WORKER_SOURCE], { type: 'text/javascript' })));
    worker.onmessage = ({ data: { id, value, error, code, params } }) => {
      const task = tasks.get(id);
      if (!task) return;
      tasks.delete(id);
      clearTimeout(task.timer);
      error ? task.reject(Object.assign(new Error(error), { code, params })) : task.resolve(value);
    };
    worker.onerror = () => stopWorker('pythonStart');
  }
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    // 'ready' only warms the runtime up; it may take as long as the download does.
    const timer = method === 'ready' ? null : setTimeout(() => stopWorker('pythonTimeout'), 240_000);
    tasks.set(id, { resolve, reject, timer });
    worker.postMessage({ id, method, args });
  });
}

async function api(route, params = {}) {
  let response, body;
  try {
    response = await fetch(new URL('api/' + route, root), {
      ...params,
      signal: params.signal || AbortSignal.timeout(180_000),
    });
    body = await response.json();
  } catch (error) {
    if (error.name === 'AbortError' || error.code) throw error;
    if (error.name === 'TimeoutError') throw fail('timeout');
    throw fail(response ? 'server' : 'serverDown');
  }
  if (response.ok) return body;
  const error = new Error(typeof body.error === 'string' ? body.error : 'server');
  error.code = body.code || (body.error ? undefined : 'server');
  error.params = body.params;
  error.profile = body.profile;
  error.saved = body.saved;
  error.status = response.status;
  throw error;
}

const predict = async (model, options) => {
  if (await backend()) return api('predict', post({ model, options }));
  return dispatch('predict', [model, options]);
};
const post = (body, signal) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  signal,
});

// Where games come from. A file has no platform of its own.
const PLATFORMS = { lichess: 'Lichess', chesscom: 'Chess.com' };
const isLive = (dataset) => Boolean(PLATFORMS[dataset?.origin]);
const siteName = (platform) => PLATFORMS[platform] || PLATFORMS.lichess;
const profileUrl = (username, platform) =>
  platform === 'chesscom'
    ? `https://www.chess.com/member/${encodeURIComponent(username)}`
    : `https://lichess.org/@/${encodeURIComponent(username)}`;
// The address of a game. Chess.com ids are "ccl…" (live) or "ccd…" (daily), longer
// than the 8 characters of a Lichess id.
function gameUrl(id, color) {
  const chess = id.length > 8 && /^cc([ld])([0-9a-f]+)$/.exec(id);
  if (!chess) return `https://lichess.org/${encodeURIComponent(id)}${color === 'black' ? '/black' : ''}`;
  const key = chess[2].length === 32 ? chess[2].replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') : chess[2];
  return `https://www.chess.com/game/${chess[1] === 'l' ? 'live' : 'daily'}/${key}`;
}

// Without a server the browser talks to Lichess and Chess.com itself: one request
// at a time to each.
function queue() {
  let tail = Promise.resolve();
  return (task, signal) => {
    const run = tail.then(() => {
      signal?.throwIfAborted();
      return task();
    });
    tail = run.catch(() => {});
    if (!signal) return run;
    const aborted = new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
    return Promise.race([run, aborted]);
  };
}
const lichessTurn = queue(),
  chesscomTurn = queue();

let retryAt = 0,
  limited = 0; // 429 answers in a row
async function request(url, signal, type, notFound) {
  const wait = () => fail('rateLimit', { seconds: Math.ceil((retryAt - Date.now()) / 1000) });
  if (Date.now() < retryAt) throw wait();
  const response = await fetch(url, { headers: { Accept: type }, signal, credentials: 'omit' });
  if (response.status === 429) {
    // Lichess asks for a full minute. Retry-After is usually hidden from other origins.
    const asked = Number(response.headers.get('Retry-After')) || 0;
    retryAt = Date.now() + Math.max(asked, 60 * 2 ** Math.min(limited++, 2)) * 1000;
    throw wait();
  }
  limited = 0;
  if (response.status === 404) throw fail(notFound);
  if (!response.ok) throw fail('unavailable');
  return response;
}

// Reads one batch into ``into.text``, so that a broken stream still leaves its text.
async function readArchive(response, into, progress, kick) {
  if (!response.body) {
    into.text = await response.text();
    return;
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let bytes = 0,
    count = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    kick?.();
    bytes += value.length;
    if (bytes > 32 * 1024 * 1024) {
      await reader.cancel();
      throw fail('exportTooLarge');
    }
    const chunk = decoder.decode(value, { stream: true });
    into.text += chunk;
    count += (chunk.match(/\n/g) || []).length;
    progress?.(count);
  }
  into.text += decoder.decode();
}

const playerKey = (name, speed, max, platform = 'lichess') =>
  `${platform === 'lichess' ? '' : platform + ':'}${name.trim().toLowerCase()}|${speed}|${max}`;
const cachedPlayer = (name, speed, max, platform) => {
  const hit = players.get(playerKey(name, speed, max, platform));
  return hit && Date.now() - hit.at < PLAYER_TTL ? hit.data : null;
};

async function loadPlayer(name, { speed = 'all', max = 500, signal, onProgress, onBatch, platform = 'lichess' } = {}) {
  const username = name.trim();
  if (!/^[a-z0-9_-]{2,30}$/i.test(username))
    throw fail('username');
  max = Math.min(5000, Math.max(1, Number(max) || 500));
  const cached = cachedPlayer(username, speed, max, platform);
  if (cached) return cached;
  const data = await fetchPlayer(username, speed, max, signal, onProgress, onBatch, platform);
  if (data.done) remember(players, playerKey(username, speed, max, platform), { at: Date.now(), data }, 8);
  return data;
}

function asDataset(data, username, speed, max, ref, platform = 'lichess') {
  return {
    ref,
    username: data.profile.username || username,
    sourceSpeed: speed,
    requested: max,
    truncated: Boolean(data.truncated),
    origin: platform,
    platform,
  };
}

// A load is a series of steps of one batch each. Every batch is stored as it
// arrives (by the server, or by the Python worker), so a failed step is retried
// and a cancelled load continues later without downloading the same games again.
const RETRYABLE = new Set(['timeout', 'network', 'unavailable', 'rateLimit', 'busy', 'corrupted', 'serverDown']);
const RETRY_SECONDS = globalThis.LDA_RETRY_SECONDS || [3, 10, 30];
const MAX_RETRY_WAIT = 180; // longer rate limits are left to the "Continue" button

function sleep(seconds, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, seconds * 1000);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// Runs steps until the dataset is complete. ``onBatch(data)`` sees every partial
// result. A final failure carries what was loaded in ``error.partial``.
async function fetchPlayer(username, speed, max, signal, onProgress, onBatch, platform = 'lichess') {
  const step = (await backend()) ? serverStep : browserStep;
  let data = null,
    failures = 0,
    retries = 0,
    empty = 0;
  for (let steps = 0; steps < 400; steps++) {
    signal?.throwIfAborted();
    try {
      const next = await step(username, speed, max, signal, onProgress, platform);
      failures = 0;
      empty = next.added ? 0 : empty + 1;
      data = next;
      // Three answers in a row without a new game: stop rather than loop.
      if (data.done || empty >= 3) return data;
      if (data.count) await onBatch?.(data);
    } catch (error) {
      if (error.name === 'AbortError' || signal?.aborted) throw error;
      if (error.saved) {
        if (error.saved.count > (data?.count || 0)) failures = 0;
        data = error.saved;
        if (data.count) await onBatch?.(data);
      }
      const seconds = error.code === 'rateLimit' ? error.params?.seconds || 60 : RETRY_SECONDS[failures];
      if (!RETRYABLE.has(error.code) || ++failures > RETRY_SECONDS.length || ++retries > 10 || seconds > MAX_RETRY_WAIT) {
        error.partial = data;
        throw error;
      }
      for (let left = Math.ceil(seconds); left > 0; left--) {
        onProgress?.({ stage: 'retrying', seconds: left, count: data?.count || 0, max, error });
        await sleep(Math.min(1, seconds), signal);
      }
    }
  }
  return data;
}

async function serverStep(username, speed, max, signal, onProgress, platform = 'lichess') {
  const params = new URLSearchParams({ max: String(max), speed });
  if (platform !== 'lichess') params.set('platform', platform);
  const route = encodeURIComponent(username) + '?';
  // Each answered progress poll proves the server is alive. The limit is generous
  // because browsers slow down timers in background tabs.
  const guard = watchdog(signal, 170_000);
  let finished = false,
    timer;
  const poll = async () => {
    try {
      const progress = await api('progress/' + route + params, { signal: AbortSignal.timeout(10_000) });
      if (finished) return;
      guard.kick();
      if (progress.stage !== 'idle') onProgress?.({ ...progress, max });
    } catch {
      // A missed poll matters only if they keep failing; the watchdog decides.
    }
    if (!finished) timer = setTimeout(poll, 1000);
  };
  timer = setTimeout(poll, 600);
  const shape = (data) => ({
    profile: data.profile,
    games: data.games,
    count: data.count,
    done: data.done,
    added: data.added,
    fetchedAt: data.fetchedAt,
    dataset: asDataset(data, username, speed, max, { key: data.key, rev: data.rev }, platform),
  });
  try {
    return shape(await api('player/' + route + params + '&view=summary', { signal: guard.signal }));
  } catch (error) {
    if (error.saved) error.saved = shape(error.saved);
    throw error;
  } finally {
    finished = true;
    clearTimeout(timer);
    guard.done();
  }
}

const profiles = new Map();
// Players whose saved games the current worker already holds (name → promise).
const restored = new Map();

function restore(id) {
  if (!restored.has(id)) {
    const task = gameCache
      .load(id)
      .then((saved) => saved && dispatch('restore', [id, saved.games, saved.segments]))
      .catch((error) => console.warn('saved games were not restored', error));
    restored.set(id, task);
  }
  return restored.get(id);
}

async function clearSavedGames() {
  await gameCache.clear();
  if (worker) await dispatch('forget', []);
  restored.clear();
  players.clear();
  profiles.clear();
  chesscomProfiles.clear();
}

const browserStep = (username, speed, max, signal, onProgress, platform = 'lichess') =>
  platform === 'chesscom'
    ? chesscomTurn(() => fetchFromChesscom(username, speed, max, signal, onProgress), signal)
    : lichessTurn(() => fetchFromLichess(username, speed, max, signal, onProgress), signal);

// ---- Chess.com public API: profile, statistics, a list of months, one month at a time
const chesscomProfiles = new Map();
let chesscomRetryAt = 0;
async function chesscomJson(path, signal) {
  const wait = () => fail('rateLimit', { seconds: Math.ceil((chesscomRetryAt - Date.now()) / 1000) });
  if (Date.now() < chesscomRetryAt) throw wait();
  const response = await fetch('https://api.chess.com/pub/player/' + path, { signal, credentials: 'omit' });
  if (response.status === 429) {
    chesscomRetryAt = Date.now() + Math.max(Number(response.headers.get('Retry-After')) || 0, 60) * 1000;
    throw wait();
  }
  if (response.status === 404 || response.status === 410) throw fail('notFound');
  if (!response.ok) throw fail('unavailable');
  const text = await response.text();
  if (text.length > 32 * 1024 * 1024) throw fail('exportTooLarge');
  try {
    return JSON.parse(text);
  } catch {
    throw fail('corrupted');
  }
}

async function fetchFromChesscom(username, speed, max, signal, onProgress) {
  const guard = watchdog(signal, 60_000);
  const id = username.toLowerCase(),
    user = 'chesscom:' + id, // keeps the two platforms apart in every cache
    key = playerKey(username, speed, max, 'chesscom'),
    path = encodeURIComponent(id);
  let known = chesscomProfiles.get(id);
  const shape = (state) => ({
    profile: known.profile,
    games: state.games,
    count: state.count,
    done: state.done,
    added: state.added,
    fetchedAt: state.fetchedAt,
    dataset: asDataset({ profile: known.profile, ...state }, username, speed, max, { local: key, rev: state.rev }, 'chesscom'),
  });
  try {
    // The list of months changes with time, so the profile is read again after 5 minutes.
    if (!known || Date.now() - known.at > 300_000) {
      onProgress?.({ stage: 'profile', max });
      const player = await chesscomJson(path, guard.signal);
      const stats = await chesscomJson(path + '/stats', guard.signal);
      const archives = await chesscomJson(path + '/games/archives', guard.signal);
      chesscomProfiles.set(id, (known = { at: Date.now(), ...(await dispatch('chesscomProfile', [player, stats, archives])) }));
    }
    await restore(user);
    signal?.throwIfAborted();
    const before = await dispatch('plan', [key, user, speed, max, known.months]);
    if (!before.request) return shape(before);
    onProgress?.({ stage: 'games', count: before.count, max });
    guard.kick();
    const data = await chesscomJson(`${path}/games/${before.request.month}`, guard.signal);
    const state = await dispatch('month', [key, user, speed, max, before.request, data, known.months]);
    await gameCache.save(user, 'all', state.records, state.segments);
    onProgress?.({ stage: 'games', count: Math.min(max, state.count), max });
    return shape(state);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    const failure = error instanceof TypeError ? fail('network') : error;
    failure.params = { ...failure.params, site: 'Chess.com' };
    if (known) failure.profile = known.profile;
    throw failure;
  } finally {
    guard.done();
  }
}

async function fetchFromLichess(username, speed, max, signal, onProgress) {
  const base = 'https://lichess.org/api/';
  const guard = watchdog(signal, 30_000);
  const id = username.toLowerCase(),
    key = playerKey(username, speed, max);
  let profile = profiles.get(id);
  const shape = (state) => ({
    profile,
    games: state.games,
    count: state.count,
    done: state.done,
    added: state.added,
    fetchedAt: state.fetchedAt,
    dataset: asDataset({ profile, ...state }, username, speed, max, { local: key, rev: state.rev }),
  });
  try {
    if (!profile) {
      onProgress?.({ stage: 'profile', max });
      const found = await (
        await request(base + 'user/' + encodeURIComponent(username), guard.signal, 'application/json', 'notFound')
      ).json();
      if (found.disabled) throw fail('closed');
      if (!found.username) throw fail('badProfile');
      profiles.set(id, (profile = found));
    }
    await restore(id);
    signal?.throwIfAborted();
    const before = await dispatch('plan', [key, id, speed, max]);
    if (!before.request) return shape(before);
    const query = new URLSearchParams({
      perfType: speed === 'all' ? 'ultraBullet,bullet,blitz,rapid,classical,correspondence' : speed,
      rated: 'true',
      moves: 'true',
      opening: 'true',
      clocks: 'true',
      evals: 'true',
      finished: 'true',
      ongoing: 'false',
      sort: 'dateDesc',
    });
    for (const [name, value] of Object.entries(before.request)) query.set(name, String(value));
    const read = { text: '' };
    const save = async (clean) => {
      const state = await dispatch('ingest', [key, id, speed, max, before.request, read.text, clean]);
      const text = clean ? read.text : read.text.slice(0, read.text.lastIndexOf('\n') + 1);
      await gameCache.save(id, speed, text, state.segments);
      return state;
    };
    try {
      guard.kick();
      const res = await request(
        base + 'games/user/' + encodeURIComponent(profile.id || username) + '?' + query,
        guard.signal,
        'application/x-ndjson',
        'exportUnavailable',
      );
      await readArchive(res, read, (count) => onProgress?.({ stage: 'games', count: Math.min(max, before.count + count), max }), guard.kick);
    } catch (error) {
      // Keep the games that arrived before the stream broke off.
      const kept = read.text ? await save(false).catch(() => null) : null;
      if (kept?.count) error.saved = shape(kept);
      throw error;
    }
    return shape(await save(true));
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    const failure = error instanceof TypeError ? Object.assign(fail('network'), { saved: error.saved }) : error;
    if (profile) failure.profile = profile;
    throw failure;
  } finally {
    guard.done();
  }
}

async function importFile(file, username) {
  if (!file?.size) throw fail('emptyFile');
  if (file.size > 32 * 1024 * 1024) throw fail('fileTooLarge');
  const text = await file.text(),
    name = username.trim(),
    key = `import|${++datasets}`;
  let data, ref;
  if (await backend()) {
    data = await api('import', post({ text, username: name, keepAll: true }));
    ref = { games: data.games, id: key };
    data = { ...data, games: data.games.map((g) => ({ id: g.id, speed: g.speed || g.perf })) };
  } else {
    data = await dispatch('import', [key, text, name]);
    ref = { local: key };
  }
  return {
    ...data,
    dataset: {
      ref,
      username: data.profile.username,
      sourceSpeed: 'all',
      requested: null,
      truncated: false,
      origin: 'file',
    },
  };
}

// The revision changes whenever more games are stored under the same key.
const refId = (ref) => `${ref.local || ref.key || ref.id}@${ref.rev || ''}`;

// One report for one loaded dataset (and optionally a second one for comparison).
function report(kind, dataset, options = {}, other = null) {
  const key = JSON.stringify([kind, refId(dataset.ref), options, other && refId(other.ref)]);
  if (!reports.has(key)) {
    const task = runReport(kind, dataset, options, other);
    remember(reports, key, task, 40);
    task.catch(() => reports.delete(key));
  }
  return reports.get(key);
}

async function runReport(kind, dataset, options, other, retried = false) {
  if (dataset.ref.local) {
    const second = other && { key: other.ref.local, username: other.username };
    return dispatch('report', [kind, dataset.ref.local, dataset.username, options, second]);
  }
  const source = (d) => (d.ref.games ? { games: d.ref.games } : { key: d.ref.key });
  try {
    return await api(
      'report',
      post({
        kind,
        username: dataset.username,
        source: source(dataset),
        options,
        ...(other && { other: source(other), otherUsername: other.username }),
      }),
    );
  } catch (error) {
    // The server cache expired: download those games once more.
    if (error.status !== 410 || retried) throw error;
    players.clear();
    for (const d of [dataset, other])
      if (d?.ref.key) await fetchPlayer(d.username, d.sourceSpeed, d.requested, undefined, undefined, undefined, d.platform);
    return runReport(kind, dataset, options, other, true);
  }
}

// Answers about two players, kept as long as a player's games, so that comparing
// the same pair again asks Lichess nothing. A failed request is not kept.
const pairs = new Map();

async function pairAnswer(path, load) {
  const key = path.toLowerCase(),
    hit = pairs.get(key);
  if (hit && Date.now() - hit.at < PLAYER_TTL) return hit.data;
  const data = await load();
  remember(pairs, key, { at: Date.now(), data }, 8);
  return data;
}

// All-time score between two accounts.
async function crosstable(first, second) {
  const path = `crosstable/${encodeURIComponent(first)}/${encodeURIComponent(second)}`;
  return pairAnswer(path, async () => {
    if (await backend()) return api(path);
    return lichessTurn(async () =>
      (await request('https://lichess.org/api/' + path, AbortSignal.timeout(20_000), 'application/json', 'notFound')).json(),
    );
  });
}

// The latest games two accounts played against each other, casual ones included.
// Keep the number in step with MAX_MEETINGS in rivalry.py.
async function meetingGames(first, second) {
  const path = `meetings/${encodeURIComponent(first)}/${encodeURIComponent(second)}`;
  return pairAnswer(path, async () => {
    if (await backend()) return (await api(path)).games;
    return lichessTurn(async () => {
      const url = `https://lichess.org/api/games/user/${encodeURIComponent(first)}?vs=${encodeURIComponent(second)}&max=200&moves=false&opening=true`;
      const text = await (await request(url, AbortSignal.timeout(45_000), 'application/x-ndjson', 'notFound')).text();
      return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
    });
  });
}

// Load Python once while the cached dashboard is visible. The page works
// before the runtime arrives and data-saving clients can postpone the download.
if (!navigator.connection?.saveData) {
  const warm = async () => {
    // An outdated server is reported by the first real request, not by the warm-up.
    if (!(await backend().catch(() => true))) dispatch('ready', []).catch(() => {});
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(warm);
  else setTimeout(warm, 1200);
}
