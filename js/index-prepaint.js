/* Runs before the body paints: a collapsed rail has to be collapsed on the
   first frame, otherwise every reload flashes the full-width panel and then
   snaps in. The toggle in the main script only flips this class. */
try {
  if (localStorage.getItem('archiveSidebarCollapsed') === '1') {
    document.documentElement.classList.add('sb-collapsed');
  }
} catch (err) { /* private mode / storage disabled: start expanded */ }
/* The seek bar's per-frame SVG fill (see .seek-wrap) only looks smooth where
   the engine antialiases the rect edge; Firefox snaps it to whole pixels, so
   Firefox is excluded and keeps the plain gradient bar. Flagged here, before
   the body paints, so the right bar is there on the first frame. */
if (/Firefox\//.test(navigator.userAgent)) document.documentElement.classList.add('gecko');
