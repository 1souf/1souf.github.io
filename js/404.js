/* =====================================================================
   Auto-redirect. The <meta http-equiv="refresh"> tag in <head> is the
   safety net for no-JS browsers/crawlers; this drives the visible
   countdown + progress bar and fires the actual redirect a beat sooner
   so the two never race each other.
   ===================================================================== */
const REDIRECT_SECONDS = 5;
const REDIRECT_TARGET = 'index.html';

let secondsLeft = REDIRECT_SECONDS;
const countdownEl = document.getElementById('countdownNum');

function tick(){
  secondsLeft--;
  if (secondsLeft <= 0) {
    window.location.replace(REDIRECT_TARGET);
    return;
  }
  countdownEl.textContent = secondsLeft;
  setTimeout(tick, 1000);
}
setTimeout(tick, 1000);

// Drain the progress bar over the same window. Set to full width first,
// then flip it to 0% one frame later so the transition actually has a
// starting point to animate from instead of snapping straight to empty.
const fillEl = document.getElementById('redirectFill');
fillEl.style.transition = `width ${REDIRECT_SECONDS}s linear`;
requestAnimationFrame(() => requestAnimationFrame(() => { fillEl.style.width = '0%'; }));
