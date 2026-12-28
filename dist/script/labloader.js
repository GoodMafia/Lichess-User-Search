// Chess Lab lives in dist/lab/ and is downloaded only when somebody opens it.
const LAB_FILES = ['strings.js', 'core.js', 'hub.js', 'tools.js', 'chain.js', 'stream.js', 'survival.js', 'survival-data.js', 'survival-chat.js'];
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
async function showLab(params) {
  if (location.hostname === 'chesspixels.com') {
    const query = new URLSearchParams(params);
    if (query.get('lab') === 'hub') query.delete('lab');
    location.assign(`https://lab.chesspixels.com/${query.size ? `?${query}` : ''}`);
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
