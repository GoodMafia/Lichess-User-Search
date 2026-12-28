// Chess Lab's lobby: eight doors, the players, and what has been achieved.
// The small drawings are decoration; every number beside them is from this browser's history.

// Pixel drawings for the cards: rows of '#' on a 16-wide grid.
const LAB_ART = {
  ask: '..####.. .##..##. .....##. ....##.. ...##... ........ ...##...',
  glass: '..####.... .#....#... #......#.. #......#.. .#....#... ..####.... ......##.. .......##. ........##',
  head: '..###.. .#####. .#####. ..###.. .#####. ####### #######',
  bubble: '.########. ########## ##.##.##.# ########## .########. ..##...... .#........',
  wing: '##...##. ####.### ######## .######. ..#####. .###.##. ###...#. ##......',
};
const labPix = (bitmap, x, y, size, cls = '') =>
  `<path class="${cls}" transform="translate(${x} ${y}) scale(${size})" d="${labRuns(bitmap).map(([px, py, w]) => `M${px} ${py}h${w}v1h-${w}z`).join('')}"/>`;
const labCheck = (x, y, cell, cols, rows) => {
  let d = '';
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if ((r + c) % 2) d += `M${x + c * cell} ${y + r * cell}h${cell}v${cell}h-${cell}z`;
  return `<rect class="sq" x="${x}" y="${y}" width="${cell * cols}" height="${cell * rows}"/><path class="sq2" d="${d}"/>`;
};
const labPieceAt = (piece, x, y, size, cls = 'ink') => labPix(LAB_PIECES[piece], x, y, size, cls);

const LAB_SCENES = {
  who: () => labCheck(24, 8, 16, 4, 4) + labPieceAt('n', 42, 26, 2.8) + `<g class="a-bob">${labPix(LAB_ART.ask, 96, 14, 5, 'hi')}</g>`,
  multi: () => `<g class="a-left">${labCheck(14, 16, 14, 4, 4)}${labPieceAt('q', 30, 30, 2.4)}</g><g class="a-right">${labCheck(90, 16, 14, 4, 4)}${labPieceAt('q', 92, 24, 2.4)}</g>`,
  me: () => [0, 1, 2, 3, 4].map((i) => `<g class="a-pop" style="animation-delay:${i * 0.35}s">${labPix(LAB_ART.head, 12 + i * 28, 30, 3.2, i === 2 ? 'hi' : 'ink')}</g>`).join(''),
  never: () => labCheck(48, 8, 16, 4, 4) + `<g class="a-fade">${labPieceAt('k', 50, 12, 2.6)}${labPieceAt('p', 82, 42, 2.6)}</g><g class="a-fade late">${labPieceAt('r', 14, 30, 2.6, 'hi')}${labPieceAt('b', 118, 30, 2.6, 'hi')}</g>`,
  crime: () => labCheck(32, 8, 16, 6, 4) + `<g transform="rotate(90 76 44)">${labPieceAt('k', 62, 30, 2.8)}</g><g class="a-scan">${labPix(LAB_ART.glass, 30, 14, 4, 'hi')}</g>`,
  chain: () => `<path class="wire a-draw" d="M16 56L52 24L88 52L124 20L146 34"/>` + [[16, 56], [52, 24], [88, 52], [124, 20], [146, 34]].map(([x, y], i) => `<rect class="${i === 4 ? 'hi' : 'ink'}" x="${x - 6}" y="${y - 6}" width="12" height="12"/>`).join(''),
  stream: () => `<g class="a-bob">${labPix(LAB_ART.bubble, 16, 16, 5, 'ink')}</g><g class="a-bob late">${labPix(LAB_ART.bubble, 96, 30, 4.4, 'hi')}</g>`,
  fly: () => `<g class="a-flap">${labPix(LAB_ART.wing, 40, 12, 5, 'hi')}<g transform="translate(160 0) scale(-1 1)">${labPix(LAB_ART.wing, 40, 12, 5, 'hi')}</g></g><rect class="ink" x="77" y="14" width="6" height="52"/>`,
};
const labScene = (id) => `<svg class="lab-scene-art" viewBox="0 0 160 80" aria-hidden="true">${LAB_SCENES[id]()}</svg>`;
const LAB_NEEDS = { who: 2, multi: 1, me: 1, never: 1, crime: 1, chain: 0, stream: 0, fly: 1 };

function labPaintRecords() {
  const box = $('#lab-records');
  if (!box) return;
  const list = labHistory(),
    earned = new Set(labEarned(list));
  box.innerHTML = `<div class="lab-badges"><h2>${t('lab.badges', { a: earned.size, b: LAB_BADGES.length })}</h2><ul>${LAB_BADGES.map(
    (id) => `<li class="${earned.has(id) ? 'on' : ''}"><b>${t(`lab.badge.${id}`)}</b><small>${t(`lab.badge.${id}.how`)}</small></li>`,
  ).join('')}</ul>${earned.size ? `<button type="button" class="lab-go" id="badge-card">${t('lab.badge.card')}</button><div id="badge-share"></div>` : ''}</div>
    <div class="lab-log"><h2>${t('lab.history')}</h2>${
      list.length
        ? `<ul>${list.slice(-10).reverse().map((r) => `<li style="--tool:${LAB_ACCENT[r.tool]}"><b>${t(`lab.${r.tool}.name`)}</b><span>${esc(labRecordText(r))}</span><small>${date(r.t)}</small></li>`).join('')}</ul><button type="button" id="history-clear">${t('lab.history.clear')}</button>`
        : `<p class="lab-wait">${t('lab.history.empty')}</p>`
    }</div>`;
  if ($('#badge-card'))
    $('#badge-card').onclick = () =>
      labShareBlock($('#badge-share'), {
        tool: 'who', title: t('lab.title'), big: t('lab.badges', { a: earned.size, b: LAB_BADGES.length }),
        rows: [...earned].slice(0, 8).map((id) => [t(`lab.badge.${id}`), '✓']),
      }, labLinkTo('hub', {}, []));
  if ($('#history-clear'))
    $('#history-clear').onclick = () => {
      try {
        localStorage.removeItem(LAB_HISTORY);
      } catch {
        // Nothing was stored.
      }
      labPaintRecords();
    };
}

function labHub(node) {
  const have = lab.cast.length;
  node.innerHTML = `${survivalStrip()}<section class="lab-hero"><div><h1>${t('lab.hub.title')}</h1><p>${t('lab.hub.lead')}</p></div><div class="lab-cast is-hub"><h2>${t('lab.cast')}</h2>${labCastBody()}</div></section>
    <section class="lab-doors" aria-label="${esc(t('lab.files'))}">${LAB_TOOLS.map((id) => {
      const best = labBest(id),
        need = LAB_NEEDS[id];
      return `<button type="button" class="lab-door" data-door="${id}" style="--tool:${LAB_ACCENT[id]}">${labScene(id)}<span class="lab-door-text"><b>${t(`lab.${id}.name`)}</b><span>${t(`lab.${id}.lead`)}</span><small>${best ? t('lab.best', { v: labRecordText(best) }) : need > have ? t(need === 1 ? 'lab.door.one' : 'lab.door.two') : t('lab.door.ready')}</small></span><i>${t('lab.door.play')}</i></button>`;
    }).join('')}</section><section class="lab-records" id="lab-records"></section>`;
  labBindCast();
  survivalBindStrip();
  node.querySelectorAll('[data-door]').forEach((b) => (b.onclick = () => labShow(b.dataset.door)));
  labPaintRecords();
}
