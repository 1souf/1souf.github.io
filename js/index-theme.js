/* =====================================================================
   MANUAL ALBUM THEME
   When a track plays, we read the album's manual theme color — a hex
   code pasted into the "Original Era" column of the album's header row
   on the sheet — and derive a small palette from it, applied as CSS
   variable overrides on <html>. Everything fades via a CSS transition.

   Albums with no color (or an invalid one) fall back to the site's
   default theme.
   ===================================================================== */

/* The fade duration itself is --theme-transition in the stylesheet, so the
   drawer (which owns its own transition) can share the exact same value. */
const THEME_VARS = [
  '--bg', '--bg-elevated', '--sidebar', '--border', '--border-light',
  '--stamp', '--stamp-dim', '--text', '--text-dim', '--bg-rgb', '--sidebar-rgb',
  '--bg-elevated-rgb', '--active-line', '--shell', '--shell-rgb', '--panel', '--panel-rgb'
];

function __hexToRgb(hex){
  const m = hex.replace('#', '');
  return {
    r: parseInt(m.slice(0, 2), 16),
    g: parseInt(m.slice(2, 4), 16),
    b: parseInt(m.slice(4, 6), 16)
  };
}

function __rgbToHsl(r, g, b){
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function __hslToHex(h, s, l){
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60)       { r = c; g = x; b = 0; }
  else if (h < 120) { r = x; g = c; b = 0; }
  else if (h < 180) { r = 0; g = c; b = x; }
  else if (h < 240) { r = 0; g = x; b = c; }
  else if (h < 300) { r = x; g = 0; b = c; }
  else              { r = c; g = 0; b = x; }
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return '#' + toHex(r) + toHex(g) + toHex(b);
}

function __hexToRgbTriplet(hex){
  const { r, g, b } = __hexToRgb(hex);
  return `${r},${g},${b}`;
}

function __deriveThemeFromHex(hex){
  const { r, g, b } = __hexToRgb(hex);
  const [H, S, L] = __rgbToHsl(r, g, b);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // Accent is your literal hex — no remap.
  const accent = hex;

  // Keep the site firmly in its original dark register, but let each
  // album's own lightness level nudge how dark it lands. Range is
  // narrow on purpose (0.05–0.13-ish) so it stays a "dark site" and
  // never turns bright, while still differing visibly between a
  // deep-maroon album and a bright-red one.
  const bgL         = clamp01(0.055 + L * 0.10);
  const bgElevatedL = clamp01(0.085 + L * 0.10);
  const sidebarL    = clamp01(0.040 + L * 0.09);
  // Floating shell: the canvas the panels sit on runs a hair darker than
  // --sidebar, and the panels themselves a hair above --bg-elevated, so the
  // frame keeps the same layering (canvas < bg < panel < elevated) on every
  // album colour.
  const shellL      = clamp01(0.030 + L * 0.085);
  const panelL      = clamp01(0.080 + L * 0.105);

  // Tint strength: how much of the album's hue bleeds into the dark
  // surfaces. Kept low-ish so the UI reads as "dark with a red cast"
  // rather than "red UI", and scaled by the source's own saturation so
  // a vivid red tints more than a muted one.
  const tint = clamp01(S);
  const bgS         = tint * 0.30;
  const bgElevatedS = tint * 0.28;
  const sidebarS    = tint * 0.32;

  const bg         = __hslToHex(H, bgS,         bgL);
  const bgElevated = __hslToHex(H, bgElevatedS, bgElevatedL);
  const sidebar    = __hslToHex(H, sidebarS,    sidebarL);
  const shell      = __hslToHex(H, sidebarS,    shellL);
  const panel      = __hslToHex(H, bgElevatedS, panelL);

  const border     = __hslToHex(H, tint * 0.25, clamp01(bgElevatedL + 0.06));
  const borderLite = __hslToHex(H, tint * 0.30, clamp01(bgElevatedL + 0.13));

  const text       = __hslToHex(H, 0.05, 0.95);
  const textDim    = __hslToHex(H, 0.07, 0.60);

  return {
    '--bg': bg,
    '--bg-elevated': bgElevated,
    '--bg-elevated-rgb': __hexToRgbTriplet(bgElevated),
    '--sidebar': sidebar,
    '--border': border,
    '--border-light': borderLite,
    '--stamp': accent,
    '--stamp-dim': __hslToHex(H, clamp01(S * 0.7), clamp01(L * 0.7)),
    // The little bar next to the active artist/album row. Same hue as
    // the accent when the accent actually has a hue, with lightness
    // floored so it stays visible on dark picks. A greyscale pick
    // (#000, #fff, mid-greys) has no hue to preserve, so it just
    // becomes a neutral light bar instead of having a fake hue
    // invented for it.
    '--active-line': S < 0.05
      ? __hslToHex(0, 0, Math.max(L, 0.82))
      : __hslToHex(H, clamp01(Math.max(S, 0.55)), clamp01(Math.max(L, 0.62))),
    '--text': text,
    '--text-dim': textDim,
    '--bg-rgb': __hexToRgbTriplet(bg),
    '--sidebar-rgb': __hexToRgbTriplet(sidebar),
    '--shell': shell,
    '--shell-rgb': __hexToRgbTriplet(shell),
    '--panel': panel,
    '--panel-rgb': __hexToRgbTriplet(panel)
  };
}

let __defaultTheme = null;
function __captureDefaultTheme(){
  if (__defaultTheme) return;
  const cs = getComputedStyle(document.documentElement);
  __defaultTheme = {};
  for (const v of THEME_VARS) __defaultTheme[v] = cs.getPropertyValue(v).trim();
}

let __themeCurrentHex = null;

function __ensureThemeTransition(){
  if (document.documentElement.dataset.themeTransition === 'on') return;
  const style = document.createElement('style');
  /* .sidebar, .player and .nav-item are deliberately absent: they already
     carry a full transition list in the stylesheet (colour plus
     width/left/padding), and a second `transition` declaration here -
     injected after the stylesheet, same specificity - would replace it and
     kill the sidebar rail, the nav rows' padding and the player bar's edge
     animation. */
  style.textContent = `
    html, body, .search-bar, .search-results,
    .case-file, .btn, .link-menu, .desc-modal,
    .toast,
    table.manifest tbody tr, table.manifest thead th {
      transition: background-color var(--theme-transition) ease,
                  color var(--theme-transition) ease,
                  border-color var(--theme-transition) ease;
    }
  `;
  document.head.appendChild(style);
  document.documentElement.dataset.themeTransition = 'on';
}

function __applyVars(theme){
  __ensureThemeTransition();
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme)) root.style.setProperty(k, v);
}

function __clearVars(){
  __ensureThemeTransition();
  const root = document.documentElement;
  for (const v of THEME_VARS) {
    if (__defaultTheme && __defaultTheme[v]) root.style.setProperty(v, __defaultTheme[v]);
    else root.style.removeProperty(v);
  }
}

function applyAlbumTheme(hexColor){
  __captureDefaultTheme();
  if (!hexColor) { clearAlbumTheme(); return; }
  if (hexColor === __themeCurrentHex) return;
  __themeCurrentHex = hexColor;
  __applyVars(__deriveThemeFromHex(hexColor));
}

function clearAlbumTheme(){
  __themeCurrentHex = null;
  __clearVars();
}

function __currentAlbumThemeHex(){
  if (typeof DATA === 'undefined' || !currentArtistName || !currentAlbumName) return "";
  const albums = DATA[currentArtistName] || [];
  const album =
    albums.find(a => !a.isDivider &&
      a.name === currentAlbumName &&
      (a.section || "") === (currentAlbumSection || "")) ||
    albums.find(a => !a.isDivider && a.name === currentAlbumName);
  return album ? (album.themeColor || "") : "";
}

(function __hookIntoPlayer(){
  const playerCover = document.getElementById('playerCover');
  const player = document.getElementById('player');
  if (!playerCover || !player) return;

  const onCoverChange = () => {
    if (player.style.display === 'none') { clearAlbumTheme(); return; }
    applyAlbumTheme(__currentAlbumThemeHex());
  };

  new MutationObserver(onCoverChange).observe(playerCover, {
    attributes: true, attributeFilter: ['src']
  });
  playerCover.addEventListener('load', onCoverChange);

  new MutationObserver(() => {
    if (player.style.display === 'none') clearAlbumTheme();
    else onCoverChange();
  }).observe(player, { attributes: true, attributeFilter: ['style'] });

  onCoverChange();
})();
