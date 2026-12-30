// Coach: up to three priorities and a seven-day plan. The findings, the plan and
// the measures come from the engine (coach.py); this file words them. Saved plans
// stay in this browser, can be exported to a file and read back from one.
const HISTORY_KEY = 'lda-coach-history';
const TICKS_KEY = 'lda-coach'; // the ticks of versions without saved plans
const HISTORY_LIMIT = 20; // saved plans per player
const COMPARE_MIN = 10; // fewer new games than this are not worth comparing
const COACH_TARGET = { leak: 'openings', opening: 'openings', color: 'dna', endgame: 'dna', tilt: 'time', sessions: 'time', timeouts: 'time' };
const TASK_TYPES = ['review', 'practice', 'check', 'losses', 'repertoire', 'upset', 'quick', 'timeout', 'long', 'draw', 'win', 'play', 'guess', 'explorer', 'puzzles'];
let coachMemory = null; // used when the browser refuses storage

// Saved and imported data is rebuilt field by field: nothing unexpected gets in.
const number = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const words = (v, max) => list(v, max).filter((x) => typeof x === 'string' && /^[\w+#=-]{1,32}$/.test(x));
const measureOf = (v) => (v && typeof v === 'object' ? { n: number(v.n) ?? 0, score: number(v.score), share: number(v.share) } : null);

function cleanFinding(x) {
  if (!x || !Object.hasOwn(COACH_TARGET, x.kind)) return null;
  const out = { kind: x.kind, key: text(x.key), measure: measureOf(x.measure) };
  if (x.color === 'white' || x.color === 'black') out.color = x.color;
  if (Array.isArray(x.moves)) out.moves = words(x.moves, 20);
  if (typeof x.name === 'string') out.name = text(x.name, 80);
  if (['l1', 'l2', 'l3'].includes(x.after)) out.after = x.after;
  for (const key of ['n', 'score', 'drop', 'baseline', 'share', 'count', 'position', 'sample'])
    if (number(x[key]) != null) out[key] = x[key];
  return out;
}

function cleanTask(x, findings) {
  if (!x || !TASK_TYPES.includes(x.type)) return null;
  const out = { type: x.type, key: text(x.key), day: number(x.day) ?? 1, ids: words(x.ids, 3) };
  if (x.type === 'review' || x.type === 'practice') {
    if (!findings[x.ref]) return null;
    out.ref = x.ref;
  }
  if (x.color === 'white' || x.color === 'black') out.color = x.color;
  if (typeof x.name === 'string') out.name = text(x.name, 80);
  for (const key of ['n', 'rating', 'fullMoves']) if (number(x[key]) != null) out[key] = x[key];
  return out;
}

function cleanEntry(x) {
  if (!x || typeof x !== 'object' || number(x.created) == null || !text(x.id, 40)) return null;
  const priorities = list(x.priorities, 3).map(cleanFinding);
  if (priorities.includes(null)) return null;
  const tasks = list(x.tasks, 7).map((task) => cleanTask(task, priorities)).filter(Boolean);
  return {
    id: text(x.id, 40),
    created: x.created,
    speed: text(x.speed, 20),
    n: number(x.n) ?? 0,
    rating: number(x.rating),
    score: number(x.score),
    priorities,
    openings: list(x.openings, 6).map(cleanFinding).filter((o) => o?.kind === 'opening'),
    tasks,
    done: list(x.done, 20).filter((key) => tasks.some((task) => task.key === key)),
    checked: number(x.checked),
    last: measureOf(x.last) && { ...measureOf(x.last), rating: number(x.last.rating) },
  };
}

// { player: [entry, newest first] }, on an object without inherited names.
function cleanHistory(players) {
  const out = Object.create(null);
  if (!players || typeof players !== 'object') return out;
  for (const [player, entries] of Object.entries(players)) {
    if (!/^(chesscom:)?[\w-]{1,40}$/.test(player)) continue;
    const found = list(entries, HISTORY_LIMIT).map(cleanEntry).filter(Boolean);
    if (found.length) out[player] = found.sort((a, b) => b.created - a.created);
  }
  return out;
}

function coachHistory() {
  try {
    const stored = JSON.parse(localStorage.getItem(HISTORY_KEY));
    if (stored) return cleanHistory(stored.players);
  } catch {}
  return coachMemory || Object.create(null);
}
function storeHistory(players) {
  coachMemory = players;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify({ players }));
  } catch {}
}

const coachPlayer = () => (state.dataset.platform === 'chesscom' ? 'chesscom:' : '') + state.dataset.username.toLowerCase();

function saveEntry(player, entry) {
  const players = coachHistory();
  players[player] = [entry, ...(players[player] || []).filter((other) => other.id !== entry.id)]
    .sort((a, b) => b.created - a.created)
    .slice(0, HISTORY_LIMIT);
  storeHistory(players);
}
function removeEntry(player, id) {
  const players = coachHistory();
  players[player] = (players[player] || []).filter((entry) => entry.id !== id);
  if (!players[player].length) delete players[player];
  storeHistory(players);
}

function oldTicks(player) {
  try {
    return list(JSON.parse(localStorage.getItem(TICKS_KEY))?.[player], 60);
  } catch {
    return [];
  }
}

// The current report's plan, in the shape a saved one has.
function newEntry(r, player) {
  const now = Date.now();
  return cleanEntry({
    id: String(now), created: now, speed: r.speed, n: r.n, rating: r.rating, score: r.score,
    priorities: r.priorities, openings: r.openings, tasks: r.plan, done: oldTicks(player),
  });
}

// Reads an exported file into what is saved already; returns how many plans it brought.
function importProgress(content) {
  if (content.length > 1_000_000) return 0;
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    return 0;
  }
  if (data?.kind !== 'coach-progress') return 0;
  const incoming = cleanHistory(data.players),
    players = coachHistory();
  let count = 0;
  for (const player of Object.keys(incoming)) {
    const mine = new Map((players[player] || []).map((entry) => [entry.id, entry]));
    for (const entry of incoming[player]) {
      const old = mine.get(entry.id);
      // A plan known on both sides keeps every tick and the latest comparison.
      if (old) {
        const newer = (entry.checked || 0) > (old.checked || 0) ? entry : old;
        mine.set(entry.id, { ...newer, done: [...new Set([...old.done, ...entry.done])] });
      } else mine.set(entry.id, entry);
      count++;
    }
    players[player] = [...mine.values()].sort((a, b) => b.created - a.created).slice(0, HISTORY_LIMIT);
  }
  storeHistory(players);
  return count;
}

// How sure a finding is, on the scale of simple.js: a plain count is sure by itself.
const COACH_SURE = { clear: 'sure', fact: 'sure', possible: 'maybe' };
// The one thing to work on: the same finding in Overview, Chess DNA, Openings and Training.
const mainWeak = () => report('coach', state.dataset, treeSample()).then((r) => r.priorities?.[0] || null, () => null);
const isOpeningKind = (x) => x?.kind === 'leak' || x?.kind === 'opening';

const coachPoints = (v) => num(Math.round(Math.abs(v) * 100));

// The words of one finding: a title, the numbers behind it and what to do.
// The engine can fall back to the rating forecast if there are too few
// other games of the same colour. Never describe that gap as a colour comparison.
function ratingReference(x, r = state.report) {
  return x.kind === 'opening' && r?.openings?.find(row => row.name === x.name &&
    row.color === x.color && row.n === x.n && row.gap === x.drop && row.baseline === 'rating');
}
function coachWords(x) {
  const params = {
    line: x.moves ? moveText(x.moves) : '',
    name: x.name ? (x.moves ? branchName(x) : openingName(x.name)) : '',
    color: x.color ? t('color.' + x.color) : '',
    hand: x.color ? t('with.' + x.color) : '',
    games: gameCount(x.n),
    n: num(x.n),
    score: pct(x.score),
    drop: x.drop == null ? '' : coachPoints(x.drop),
    baseline: pct(x.baseline),
    share: pct(x.share),
    count: num(x.count),
    position: x.position,
    after: x.after ? t('coach.after.' + x.after) : '',
    sample: num(x.sample),
  };
  const reference = ratingReference(x);
  const word = (part) => part === 'data' && reference ? ratingGapText(reference) : t(`coach.${x.kind}.${part}`, params);
  return { title: x.kind === 'leak' || x.kind === 'opening' ? branchTitle(x) : word('title'), data: word('data'), improve: word('improve'), review: word('review'), practice: word('practice') };
}

function priorityCard(x, i) {
  const words = coachWords(x),
    target = COACH_TARGET[x.kind];
  const games = x.ids.length ? `<p class="coach-games">${t('coach.games')} ${branchLinks(x.ids, x.color || 'white', x.moves?.length || 0)}</p>` : '';
  return `<li class="card priority"><p class="priority-rank">${t('coach.priority', { n: i + 1 })} ${tag(COACH_SURE[x.level])}</p>
    <h3>${esc(words.title)}</h3>
    <dl><dt>${t('coach.found')}</dt><dd>${esc(words.data)}</dd><dt>${t('coach.improve')}</dt><dd>${esc(words.improve)}</dd><dt>${t('coach.actions')}</dt><dd><ul><li>${esc(words.review)}</li><li>${esc(words.practice)}</li></ul></dd></dl>
    ${games}${goButton(`${target}:advanced`, 'coach.open.' + target)}</li>`;
}

function taskText(task, priorities) {
  if (task.ref != null) return coachWords(priorities[task.ref])[task.type];
  return t('coach.task.' + task.type, {
    name: task.name ? openingName(task.name) : '',
    color: task.color ? t('color.' + task.color) : '',
    games: task.n == null ? '' : gameCount(task.n),
    rating: num(task.rating),
    n: num(task.fullMoves),
  });
}

function taskBox(task, plan, label) {
  const about = task.ref != null ? plan.priorities[task.ref] : task,
    ply = task.ref != null && about.moves ? about.moves.length : 0,
    ticked = plan.done.includes(task.key);
  return `<label><input type="checkbox" data-task="${esc(task.key)}"${ticked ? ' checked' : ''}><span>${label ? `<strong>${label}</strong> ` : ''}${esc(taskText(task, plan.priorities))}</span></label>${task.ids.length ? branchLinks(task.ids, about.color || 'white', ply) : ''}`;
}

// The three things to do about the main problem: review it, practise it, check the result.
function mainTasks(plan) {
  if (!plan.priorities.length) return plan.tasks.slice(0, 3);
  const own = plan.tasks.filter((task) => task.ref === 0).slice(0, 2);
  return [...own, ...plan.tasks.filter((task) => task.type === 'check')].slice(0, 3);
}

const doneCount = (plan, tasks) => tasks.filter((task) => plan.done.includes(task.key)).length;

// "Saved on …" with the button that starts over, or the button that saves.
function savedLine(entry) {
  return `<div class="coach-save"><p class="table-note">${esc(entry ? t('coach.savedOn', { date: date(entry.created) }) : t('coach.saveNote'))}</p>
    <button type="button" class="secondary" data-save>${t(entry ? 'coach.newPlan' : 'coach.save')}</button></div>`;
}

function planCard(plan, entry) {
  const count = doneCount(plan, plan.tasks);
  return `<article class="card gap coach-plan"><div class="card-head"><h3>${t('coach.plan')}</h3><span class="pill" id="coach-count" role="status">${t('coach.progress', { done: count, total: plan.tasks.length })}</span></div>
    <p class="card-sub">${t('coach.planSub')}</p><ol class="plan">${plan.tasks
      .map((task) => `<li class="${plan.done.includes(task.key) ? 'done' : ''}">${taskBox(task, plan, t('coach.day', { n: task.day }))}</li>`)
      .join('')}</ol>${savedLine(entry)}</article>`;
}

function stepCards(plan, entry) {
  const tasks = mainTasks(plan),
    count = doneCount(plan, tasks);
  return `<section class="coach-steps gap" aria-label="${esc(t('coach.steps'))}"><div class="card-head"><h3>${t('coach.steps')}</h3><span class="pill" id="coach-count" role="status">${t('coach.progress', { done: count, total: tasks.length })}</span></div>
    <span class="meter" id="coach-meter" aria-hidden="true"><i style="width:${(count / tasks.length) * 100}%"></i></span>
    <ol class="plan steps">${tasks.map((task, i) => `<li class="card${plan.done.includes(task.key) ? ' done' : ''}"><p class="step-n" aria-hidden="true">${i + 1}</p>${taskBox(task, plan)}</li>`).join('')}</ol>${savedLine(entry)}</section>`;
}

function mainProblem(x) {
  const words = coachWords(x),
    target = COACH_TARGET[x.kind];
  const [value, caption] = x.drop != null ? ['−' + coachPoints(x.drop), t('coach.big.drop')] : [pct(x.share), t('coach.big.share')];
  return `<article class="card coach-main"><div><p class="priority-rank">${t('coach.main')} ${tag(COACH_SURE[x.level])}</p>
      <h3>${esc(words.title)}</h3><p>${t('coach.why.' + x.kind)}</p><div class="more-row">${x.kind === 'leak' || x.kind === 'opening' ? puzzleLink(x) : ''}${goButton(`${target}:advanced`, 'coach.open.' + target)}</div></div>
    <p class="coach-big"><strong>${esc(value)}</strong><span>${esc(caption)}</span></p></article>`;
}

const measureText = (m) => {
  if (!m || !m.n) return '—';
  if (m.share != null) return `${t('coach.ofLosses', { share: pct(m.share) })} <small class="muted">${num(m.n)}</small>`;
  return `${pct(m.score)} <small class="muted">${gameCount(m.n)}</small>`;
};

// Then and since, side by side, for one saved plan.
function progressCard(r, entry, progress) {
  if (!entry || !progress) return '';
  const head = `<h3>${esc(t('coach.progressTitle', { date: date(entry.created) }))}</h3>`;
  if (!progress.n) return `<article class="card gap coach-progress">${head}<p class="muted">${t('coach.noNew')}</p></article>`;
  const measures = progress.measures;
  const row = (label, before, after, few) =>
    `<tr><td>${esc(label)}${few ? ` <span class="tag tag-maybe">${t('coach.fewTag')}</span>` : ''}</td><td>${before}</td><td>${after}</td></tr>`;
  const rows = [row(t('coach.row.score'), measureText({ n: entry.n, score: entry.score }), measureText(progress), progress.n < COMPARE_MIN)];
  if (entry.rating != null && progress.rating != null)
    rows.push(row(t('coach.row.rating'), num(entry.rating), `${num(progress.rating)} <small class="muted">${signed(progress.rating - entry.rating)}</small>`));
  const watched = [...entry.priorities, ...entry.openings];
  const listed = new Set(entry.priorities.filter((x) => x.kind === 'opening').map((x) => `${x.color}:${x.name}`));
  watched.forEach((x, i) => {
    const after = measures[i];
    // An opening that is a priority already has its row.
    if (!after || (i >= entry.priorities.length && listed.has(`${x.color}:${x.name}`))) return;
    const label = x.kind === 'opening' && i >= entry.priorities.length
      ? t('coach.row.opening', { name: openingName(x.name), color: t('color.' + x.color) })
      : coachWords(x).title;
    rows.push(row(label, measureText(x.measure || x), measureText(after), after.n < COMPARE_MIN));
  });
  const now = new Set(r.priorities.map((x) => x.key)),
    then = new Set(entry.priorities.map((x) => x.key));
  const finding = (x, status) => `<li>${esc(coachWords(x).title)} <span class="tag">${t('coach.status.' + status)}</span></li>`;
  const findings = [
    ...entry.priorities.map((x) => finding(x, now.has(x.key) ? 'still' : 'gone')),
    ...r.priorities.filter((x) => !then.has(x.key)).map((x) => finding(x, 'new')),
  ].join('');
  return `<article class="card gap coach-progress">${head}<p class="card-sub">${esc(t('coach.sinceGames', { games: gameCount(progress.n) }))}</p>
    ${simpleTable([t('coach.measure'), t('coach.then'), t('coach.since')], rows.join(''))}
    ${findings ? `<h4>${t('coach.findings')}</h4><ul class="coach-findings">${findings}</ul>` : ''}<p class="table-note">${t('coach.causal', { n: COMPARE_MIN })}</p></article>`;
}

function historyCard(entries) {
  const rows = entries
    .map((entry) => `<li><span><strong>${date(entry.created)}</strong> <small class="muted">${esc(speedName(entry.speed))} · ${gameCount(entry.n)}</small></span>
      <span>${t('coach.progress', { done: entry.done.length, total: entry.tasks.length })}</span>
      <small class="muted">${esc(entry.checked ? t('coach.comparedOn', { date: date(entry.checked) }) : t('coach.notCompared'))}</small>
      <button type="button" class="secondary" data-remove="${esc(entry.id)}">${t('coach.remove')}</button></li>`)
    .join('');
  return `<article class="card gap coach-history"><h3>${t('coach.history')}</h3>${rows ? `<ul>${rows}</ul>` : `<p class="muted">${t('coach.historyEmpty')}</p>`}
    <div class="coach-files"><button type="button" class="secondary" data-export${rows ? '' : ' disabled'}>${t('coach.export')}</button><button type="button" class="secondary" data-import>${t('coach.import')}</button><input type="file" accept="application/json,.json" data-file hidden></div>
    <p class="table-note" id="coach-status" role="status"></p><p class="table-note">${t('coach.stored')}</p></article>`;
}

function exportProgress() {
  const data = { app: 'lichess-data-analyzer', kind: 'coach-progress', version: 1, players: coachHistory() };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  link.download = 'coach-progress.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

let coachNotice = ''; // shown once, after an import redraws the tab

function drawCoach(data) {
  const { r, entry, progress } = data;
  const player = coachPlayer();
  const sample = r.n
    ? t('coach.sample', { games: gameCount(r.n), speed: speedName(r.speed), from: date(r.from), to: date(r.to) })
    : '';
  const head = `<p class="coverage">${esc(sample)}</p>`;
  const lead = $('#lead');
  lead.innerHTML = '';
  const empty = t(r.n < r.minGames ? 'coach.few' : 'coach.none', { n: r.minGames });
  // A saved plan stays as it was saved; until then this is today's.
  const plan = entry || { priorities: r.priorities, tasks: r.plan, done: oldTicks(player) };
  const priorities = r.priorities.length
    ? `<ol class="priorities">${r.priorities.map(priorityCard).join('')}</ol>`
    : `<p class="notice">${esc(empty)}</p>`;
  const rating = !isSimple() && r.rating != null && r.ratingChange != null ? `<p class="table-note">${t('coach.rating', { rating: num(r.rating), change: signed(r.ratingChange) })}</p>` : '';
  const others = r.others > 0 ? `<p class="table-note">${t('coach.others', { n: r.others })}</p>` : '';
  const method = `<article class="card gap">${rating}${others}<p class="table-note">${t('coach.honest')}</p>${explain('common.how', t('coach.method'))}</article>`;
  const main = r.priorities.length ? mainProblem(r.priorities[0]) : `<p class="notice">${esc(empty)}</p>`;
  const since = progress?.n
    ? `<p class="notice coach-since">${esc(t('coach.sinceShort', { date: date(entry.created), games: gameCount(progress.n), score: pct(progress.score), before: pct(entry.score) }))}</p>`
    : '';
  const target = $('#tab-content');
  target.innerHTML = isSimple()
    ? `<div class="more-row">${goButton('coach:advanced', 'coach.fullPlan')}</div>`
    : `${head}${priorities}${plan.tasks.length ? planCard(plan, entry) : ''}${progressCard(r, entry, progress)}${historyCard(coachHistory()[player] || [])}${method}`;
  if (isSimple()) lead.innerHTML = `${since}${main}${plan.tasks.length ? stepCards(plan, entry) : ''}${head}`;
  const root = isSimple() ? lead : target;
  bindSimple($('.shell'));
  // Ticking and saving redraw from what is already loaded: no spinner, same place.
  const redraw = (saved, focus) => {
    saveEntry(player, saved);
    if (saved !== entry) Object.assign(data, { entry: saved, progress: { n: 0, measures: [] } });
    drawCoach(data);
    $('.shell').querySelector(focus)?.focus({ preventScroll: true });
  };
  root.querySelectorAll('[data-task]').forEach(
    (box) =>
      (box.onchange = () => {
        // The first tick saves the plan, so the list cannot change under the reader.
        const saved = entry || newEntry(r, player),
          done = new Set(saved.done);
        if (box.checked) done.add(box.dataset.task);
        else done.delete(box.dataset.task);
        saved.done = [...done];
        redraw(saved, `[data-task="${box.dataset.task.replace(/["\\]/g, '\\$&')}"]`);
      }),
  );
  const save = root.querySelector('[data-save]');
  if (save)
    save.onclick = () => {
      const fresh = newEntry(r, player);
      if (entry) fresh.done = []; // a new plan starts unticked
      redraw(fresh, '[data-save]');
    };
  target.querySelectorAll('[data-remove]').forEach(
    (button) =>
      (button.onclick = () => {
        removeEntry(player, button.dataset.remove);
        coachView();
      }),
  );
  const file = target.querySelector('[data-file]');
  if (!file) return;
  target.querySelector('[data-export]').onclick = exportProgress;
  target.querySelector('[data-import]').onclick = () => file.click();
  file.onchange = async () => {
    const count = file.files[0] ? importProgress(await file.files[0].text()) : 0;
    coachNotice = count ? t('coach.imported', { n: count }) : t('coach.importFailed');
    coachView();
  };
  $('#coach-status').textContent = coachNotice;
  coachNotice = '';
}

async function loadCoach() {
  const dataset = state.dataset,
    player = coachPlayer();
  const r = await report('coach', dataset, treeSample());
  const entry = (coachHistory()[player] || []).find((x) => x.speed === r.speed) || null;
  if (!entry) return { r, entry, progress: null };
  const watch = [...entry.priorities, ...entry.openings];
  const { progress } = await report('coach', dataset, { speed: entry.speed, since: entry.created, watch });
  if (progress?.n) {
    entry.checked = Date.now();
    entry.last = { n: progress.n, score: progress.score, rating: progress.rating };
    saveEntry(player, entry);
  }
  return { r, entry, progress };
}

function coachView() {
  withReport('coach', loadCoach, drawCoach);
}
