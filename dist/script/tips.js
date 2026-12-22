// Popovers behind the ⓘ buttons: mouse, keyboard and touch. No requests, no library.
// Markup: <button class="info" aria-controls="ID"> followed by <div class="tip" id="ID" hidden>.
let openTip = null; // {button, tip, pinned}
let tipTimer;

function closeTip(refocus) {
  clearTimeout(tipTimer);
  if (!openTip) return;
  const { button, tip } = openTip;
  tip.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  openTip = null;
  if (refocus) button.focus();
}

// Below the button, or above it when there is more room there; never off screen.
// Narrow screens use a bottom sheet (style.css).
function placeTip() {
  if (!openTip) return;
  const { button, tip } = openTip;
  if (window.matchMedia('(max-width: 600px)').matches) {
    tip.style.cssText = '';
    return;
  }
  const at = button.getBoundingClientRect();
  const below = window.innerHeight - at.bottom - 16;
  const above = at.top - 16;
  const down = below >= Math.min(360, above);
  tip.style.maxHeight = `${Math.max(160, down ? below : above)}px`;
  tip.style.left = `${Math.max(8, Math.min(at.left - 24, window.innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${down ? at.bottom + 8 : Math.max(8, at.top - 8 - tip.offsetHeight)}px`;
}

function showTip(button, pinned) {
  clearTimeout(tipTimer);
  const tip = document.getElementById(button.getAttribute('aria-controls'));
  if (openTip?.tip !== tip) closeTip();
  openTip = { button, tip, pinned: pinned || openTip?.pinned || false };
  tip.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  placeTip();
}

function bindTips(container) {
  closeTip();
  container.querySelectorAll('button.info').forEach((button) => {
    const tip = document.getElementById(button.getAttribute('aria-controls'));
    const leave = (event) => {
      if (event.pointerType !== 'mouse' || openTip?.pinned) return;
      clearTimeout(tipTimer);
      tipTimer = setTimeout(closeTip, 250);
    };
    button.onclick = () => (openTip?.tip === tip && openTip.pinned ? closeTip() : showTip(button, true));
    button.onpointerenter = (event) => event.pointerType === 'mouse' && !openTip?.pinned && showTip(button, false);
    button.onpointerleave = leave;
    tip.querySelector('.tip-close')?.addEventListener('click', () => closeTip(true));
    tip.onpointerenter = () => clearTimeout(tipTimer);
    tip.onpointerleave = leave;
    tip.addEventListener('toggle', placeTip, true); // "Methodology" changes the height
  });
}

document.addEventListener('keydown', (event) => event.key === 'Escape' && closeTip(true));
document.addEventListener('pointerdown', (event) => {
  if (openTip && !openTip.tip.contains(event.target) && !openTip.button.contains(event.target)) closeTip();
});
document.addEventListener('focusin', (event) => {
  if (openTip && !openTip.tip.contains(event.target) && event.target !== openTip.button) closeTip();
});
window.addEventListener('resize', placeTip);
window.addEventListener('scroll', (event) => openTip && !openTip.tip.contains(event.target) && placeTip(), true);
