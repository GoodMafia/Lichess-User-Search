// GitHub Pages lets browsers keep the page for ten minutes, so a link opened right
// after an update could still show the old interface. tools/build.py writes the id of
// every build into the page and into version.json, which is always asked for afresh.
// A stale page replaces itself once; if that does not help, it offers a button.
async function checkVersion() {
  if (!location.protocol.startsWith('http') || (await backend().catch(() => true))) return; // the server sends no-cache itself
  const response = await fetch(new URL(`version.json?${Date.now()}`, root), { cache: 'no-store' });
  const { build } = response.ok ? await response.json() : {};
  if (!build || build === BUILD_ID) return;
  const refresh = async () => {
    await fetch(location.href.split('#')[0], { cache: 'reload' });
    location.reload();
  };
  let tried = true;
  try {
    tried = sessionStorage.getItem('lda-build') === build;
    sessionStorage.setItem('lda-build', build);
  } catch {}
  if (!tried && performance.now() < 5000 && !state.dataset) return refresh();
  const bar = document.createElement('div');
  bar.className = 'version-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `${esc(t('version.new'))} <button type="button" class="secondary">${esc(t('version.reload'))}</button>`;
  bar.querySelector('button').onclick = refresh;
  document.body.append(bar);
}
checkVersion().catch(() => {}); // no version file, or no connection: nothing to compare with
