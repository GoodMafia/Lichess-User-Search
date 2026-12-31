// Chess Lab lives in dist/lab/ and is downloaded only when somebody opens it.
const LAB_FILES = ['strings.js', 'core.js', 'hub.js', 'tools.js', 'fix.js', 'chain.js', 'stream.js', 'survival.js', 'survival-data.js', 'survival-chat.js'];
let labLoading = null;
function loadLab() {
  labLoading ??= (async () => {
    const add = (tag, attributes) =>
      new Promise((resolve, reject) => {
        const node = Object.assign(document.createElement(tag), attributes, { onload: resolve });
        node.onerror = () => {
          node.remove();
          reject(fail('labFiles'));
        };
        document.head.append(node);
      });
    // All requested at once; async=false still runs the scripts in this order,
    // and each file uses what the one before it declared.
    await Promise.all([
      add('link', { rel: 'stylesheet', href: `lab/lab.css?v=${LAB_ID}` }),
      add('link', { rel: 'stylesheet', href: `lab/survival.css?v=${LAB_ID}` }),
      ...LAB_FILES.map((file) => add('script', { src: `lab/${file}?v=${LAB_ID}`, async: false })),
    ]);
  })();
  return labLoading;
}
const labIsOpen = () => document.body.classList.contains('in-lab');
// On the public domain the Lab has its own address.
const labHost = () => location.hostname.startsWith('lab.');
// The two sites keep their own settings, so a link between them carries the language and
// the theme. The other page takes them out of its address at once (web/template.html).
const SITES = { main: 'https://chesspixels.com/', lab: 'https://lab.chesspixels.com/' };
function siteUrl(site, query = '') {
  const params = new URLSearchParams(query);
  params.set('lang', language);
  params.set('theme', themeChoice());
  return `${SITES[site]}?${params.toString().replace(/%2C/g, ',').replace(/%3A/g, ':')}`;
}
// Only the address of a report is accepted as the way back from the Lab.
const reportQuery = (value) => (/^\?(user|compare|scout|tab)=[\w,%-]{1,90}(&(platform|vs|speed|games|tab|view)=\w{1,20})*$/.test(value || '') ? value : '');
async function showLab(params) {
  if (location.hostname === 'chesspixels.com') {
    const query = new URLSearchParams(params);
    if (query.get('lab') === 'hub') query.delete('lab');
    // The player of the open report joins the games, and the Lab leads back to this report.
    if (isLive(state.dataset)) query.set('me', `${state.dataset.platform}:${state.dataset.username}`);
    const back = arriving ? '' : reportQuery(currentQuery());
    if (back) {
      rememberLabView(back);
      query.set('back', back);
    }
    location[arriving ? 'replace' : 'assign'](siteUrl('lab', query));
    return;
  }
  const button = $('#lab-open');
  button.setAttribute('aria-busy', 'true');
  try {
    await loadLab();
    openLab(params);
    button.setAttribute('aria-pressed', 'true');
    openMenu(false);
  } catch (error) {
    console.warn('lab', error);
    labLoading = null;
    feedback(() => t('error.labFiles'), true);
  } finally {
    button.removeAttribute('aria-busy');
    // On chesspixels.com the page is leaving, so it stays hidden until then.
    document.documentElement.classList.remove('lab-boot');
  }
}
const leaveLab = () => labIsOpen() && closeLab();
document.querySelector('#lab-open').onclick = () => (labIsOpen() ? closeLab() : showLab(new URLSearchParams()));
document.querySelector('#survival-link').onclick = (event) => {
  event.preventDefault();
  showLab(new URLSearchParams({ lab: 'survival' }));
};
