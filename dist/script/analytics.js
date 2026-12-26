// Visit statistics with Umami Cloud: no cookies, no identifiers of our own.
// Only the published site reports anything, and only the fixed words written here:
// never a username, a game, a file name or the query of an address.
//
// To switch it on, put the Website ID from the Umami dashboard between the quotes
// and run `python tools/build.py`. While it is empty, nothing is requested.
const UMAMI_WEBSITE_ID = '1e1c0e1e-d687-459e-81e8-b58287eb82ab';
const UMAMI_SCRIPT = 'https://cloud.umami.is/script.js';
const UMAMI_HOSTS = ['goodmafia.github.io', 'chesspixels.com', 'lab.chesspixels.com'];

// Local copies, forks and automated browsers are not counted.
const statsOn = Boolean(UMAMI_WEBSITE_ID) && location.protocol === 'https:' && UMAMI_HOSTS.includes(location.hostname) && !navigator.webdriver;
// Events that happen before the tracker has arrived wait here.
let statsQueue = statsOn ? [] : null;

// Only the origin of another site: never a path or a query.
function statsReferrer() {
  try {
    const from = new URL(document.referrer);
    return from.host === location.host ? '' : `${from.origin}/`;
  } catch {
    return '';
  }
}
// The payload is built here, so the tracker never reads the address or the title itself.
function statsSend(event) {
  try {
    window.umami
      .track((props) => ({
        website: props.website,
        hostname: props.hostname,
        language: props.language,
        screen: props.screen,
        url: location.pathname,
        title: 'ChessPixels',
        referrer: statsReferrer(),
        ...event,
      }))
      ?.catch?.(() => {});
  } catch {
    // Statistics never get in the way of the page.
  }
}
// ``track()`` with no name is the page view.
function track(name, data) {
  if (!statsOn) return;
  const event = name ? { name, ...(data && { data }) } : {};
  if (statsQueue) {
    if (statsQueue.length < 20) statsQueue.push(event);
  } else if (window.umami) statsSend(event);
}
// An error is reported by its code only, never by its message.
const statsReason = (error) => (/^[A-Za-z_]{1,40}$/.test(error?.code) ? error.code : 'other');

function startStats() {
  const script = document.createElement('script');
  script.src = UMAMI_SCRIPT;
  script.async = true;
  Object.assign(script.dataset, { websiteId: UMAMI_WEBSITE_ID, autoTrack: 'false', excludeSearch: 'true', excludeHash: 'true', doNotTrack: 'true' });
  script.onload = () => {
    const waiting = statsQueue || [];
    statsQueue = null;
    if (window.umami) waiting.forEach(statsSend);
  };
  // Blocked or unreachable: forget what was waiting and stay silent.
  script.onerror = () => (statsQueue = null);
  document.head.append(script);
}
if (statsOn) {
  track(); // one page view for each load of the page
  if (document.readyState === 'complete') startStats();
  else addEventListener('load', startStats, { once: true });
}
