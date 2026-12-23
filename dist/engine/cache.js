// Downloaded games kept between visits (IndexedDB), only when there is no server.
// Stored per player: the public game records and the time ranges they cover, so
// that the next visit asks Lichess only for what is missing. Nothing else is kept.
const gameCache = (() => {
  const NAME = 'lda-games',
    VERSION = 1,
    MAX_PLAYERS = 4,
    MAX_GAMES = 15_000,
    MAX_AGE = 30 * 86_400_000;
  let opening;
  const known = new Set(), // players whose stored ranges match what the worker holds
    broken = new Set(); // a write failed or the record vanished: do not store half a history

  const done = (request) =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const finished = (tx) =>
    new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('games', { keyPath: ['user', 'id'] });
        request.result.createObjectStore('players', { keyPath: 'user' });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = request.onblocked = () => reject(request.error);
    });
    return opening;
  }

  const range = (user) => IDBKeyRange.bound([user, ''], [user, '\uffff']);
  async function drop(db, user) {
    const tx = db.transaction(['games', 'players'], 'readwrite');
    tx.objectStore('games').delete(range(user));
    tx.objectStore('players').delete(user);
    await finished(tx);
  }

  // Removes old and surplus players, least recently used first. ``keep`` stays.
  async function trim(db, keep) {
    const all = await done(db.transaction('players').objectStore('players').getAll());
    all.sort((a, b) => (a.user === keep ? -1 : b.user === keep ? 1 : b.used - a.used));
    let players = 0,
      games = 0;
    for (const row of all) {
      players++;
      games += row.games;
      const surplus = row.user !== keep && (players > MAX_PLAYERS || games > MAX_GAMES);
      if (surplus || Date.now() - row.created > MAX_AGE) {
        await drop(db, row.user);
        // The worker may still hold its ranges: storing a later batch would leave a gap.
        if (known.delete(row.user)) broken.add(row.user);
      }
    }
  }

  // {games: [raw], segments: {scope: [...]}} or null. Storage problems are not errors.
  async function load(user) {
    try {
      const db = await open();
      await trim(db, user);
      const tx = db.transaction(['games', 'players']);
      const player = done(tx.objectStore('players').get(user));
      const rows = done(tx.objectStore('games').getAll(range(user)));
      const [record, games] = await Promise.all([player, rows]);
      if (!record) return null;
      known.add(user);
      return { games: games.map((row) => row.raw), segments: record.segments };
    } catch (error) {
      console.warn('game cache unavailable', error);
      return null;
    }
  }

  // Games and the ranges they cover are written in one transaction.
  async function save(user, scope, text, segments) {
    if (broken.has(user)) return;
    try {
      const db = await open();
      const tx = db.transaction(['games', 'players'], 'readwrite');
      const complete = finished(tx);
      const players = tx.objectStore('players'),
        games = tx.objectStore('games');
      const record = await done(players.get(user));
      if (!record && known.has(user)) {
        // Cleared or evicted elsewhere: these ranges would claim games that are gone.
        broken.add(user);
        return;
      }
      for (const line of text.split('\n')) {
        let raw;
        try {
          raw = JSON.parse(line);
        } catch {
          continue;
        }
        if (raw?.rated === true && typeof raw.id === 'string') games.put({ user, id: raw.id, raw });
      }
      const count = await done(games.count(range(user)));
      players.put({
        user,
        created: record?.created || Date.now(),
        used: Date.now(),
        games: count,
        segments: { ...record?.segments, [scope]: segments },
      });
      await complete;
      known.add(user);
      await trim(db, user);
    } catch (error) {
      console.warn('game cache not written', error);
      broken.add(user);
      known.delete(user);
      await open().then((db) => drop(db, user)).catch(() => {});
    }
  }

  async function clear() {
    const db = await open();
    const tx = db.transaction(['games', 'players'], 'readwrite');
    tx.objectStore('games').clear();
    tx.objectStore('players').clear();
    await finished(tx);
    known.clear();
    broken.clear();
  }

  return { load, save, clear, available: () => typeof indexedDB !== 'undefined' };
})();
