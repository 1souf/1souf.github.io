/* =====================================================================
   CONFIG — this is the only part you should need to edit to go live.
   =====================================================================
   1. Open your Google Sheet. Click Share (top right) → General access
      → change to "Anyone with the link" → Viewer. (The gviz endpoint
      below needs at least link-view access; it does not need the sheet
      made public in search.)
   2. Copy the long ID out of the sheet's URL:
      https://docs.google.com/spreadsheets/d/  <THIS PART>  /edit
   3. Paste it below as spreadsheetId.
   4. In the sheet itself, add a tab called "Artists" and list every
      artist tab there: one per row in column A, matching the tab names
      at the bottom of the sheet exactly. That tab is the artist list -
      adding an artist later is just another row plus their own tab, with
      no edit to this file.
   ===================================================================== */
const CONFIG = {
  spreadsheetId: "1XOsx3BjLw7Lkb6GfvGaE0TUaRh2fYjklSr87f4_AhE0",

  // The tab in the same spreadsheet that lists the artist tabs. One artist
  // per row in column A: that text is both the sheet tab name (sheet names
  // are matched case-insensitively) and the name shown on the site. Anything
  // in the other columns is ignored. A header row ("Artist") is fine.
  artistIndexTab: "Artists"
};

/* Column layout: see the comment above buildAlbumsFromRows() further
   down - columns are matched by their row 1 header label, not by a
   fixed A-I position. */

// The artist tabs the site currently knows about, resolved from the
// spreadsheet's index tab at load time (see resolveArtists()). Empty until
// then, so nothing depends on a hand-written list in this file any more.
let ARTISTS = [];

let isDemoMode = false;
// currentAlbumSongs/currentAlbumCover/currentArtistName/currentSongIndex/currentRowEl
// describe whatever is actually loaded in the audio element right now.
// displayedAlbumSongs describes whichever album's tracklist is currently
// on screen. These are kept separate on purpose: browsing to a different
// album's page must never change what's actually playing or how
// prev/next/repeat/shuffle navigate it.
let currentAlbumSongs = null;
let currentAlbumCover = "";
let currentArtistName = "";
let currentSongIndex = -1;
let currentRowEl = null;
// Rows play on double-click, but a comp tag navigates (and re-renders the
// album) on a single click - if the second click of a fast double-click lands
// on the freshly rendered page, the row under the pointer would look like it
// was double-clicked and start playing. The timestamp suppresses that one.
let rowPlaySuppressUntil = 0;
// Built by a song row's "Add to Queue" menu item (see queueSongNext()).
// A real FIFO queue now (not a single slot) — each entry holds everything
// playSongAt() needs (its own songs array, cover, artist, album), since a
// queued track can live on a different album/artist than whatever's
// currently playing. Consumed from the front the moment playback next
// actually advances forward on its own — stepTrack(1) or a track
// finishing — see both below.
let songQueue = [];
// While songQueue is being worked through, this remembers the album/index
// that was actually playing right before the *first* queued track took
// over, so that once the whole queue has drained, playback can resume
// that original album from where it left off instead of getting stuck
// treating the last queued track's album as the new "current" album.
// Set once when queue playback begins, cleared once it's restored.
let resumeContext = null;
// Name + section of the album the loaded track is playing from (the artist is
// currentArtistName). Stored as names rather than the album object so the
// player bar's "go to album" click still finds it after a background refresh
// rebuilds DATA with brand-new album objects.
let currentAlbumName = "";
let currentAlbumSection = "";
let displayedAlbumSongs = null;
// Which artist/album is currently shown in the case file. The album page
// itself is rebuilt from scratch every time one is opened, so this is what
// the address bar, the player bar's "go to album" click and the background
// refresh all read instead of a DOM element that may no longer exist.
let selectedArtistName = null;
let selectedAlbumName = null;
// A comp and an edit (any two albums under different dividers) can share a name, so the
// section is part of "which album is open" as well - name alone can't tell them apart.
let selectedAlbumSection = null;
// The artist page, when one is open. Separate from selectedArtistName (which
// means "the artist whose album is open") so the two pages can never be
// confused: exactly one of them is set at a time.
let selectedArtistPage = null;
const DEFAULT_TITLE = document.title; // page title before any track has played, restored when the player closes

const el = (id) => document.getElementById(id);
const audioEl = el('audioEl');
// The tracks come from api.pillows.su, which answers with
// Access-Control-Allow-Origin: *, so ask for them in CORS mode. A no-CORS
// media response plays fine on its own, but the Web Audio graph behind the
// reverb slider is handed silence for one, so this has to be set before the
// element ever gets a src.
audioEl.crossOrigin = 'anonymous';

function esc(s){
  if (s === null || s === undefined) return "";
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

// Small monochrome icon set for the row-level link buttons (Discord
// message / YouTube / download) plus the player bar's transport and
// utility controls. Generic shapes on purpose (a chat bubble, a play
// circle, a download tray, etc.) rather than any brand's actual logo.

// The pause bars, as one path: two 3.2-wide stadiums 8 units tall, centred on
// the 24 grid. It lives out here because it's drawn twice - as holes knocked
// out of the player bar's disc (ICONS.pause) and as solid black bars on a card
// badge (CARD_GLYPH.pause) - and the two have to read as the same glyph.
const PAUSE_BARS = 'M7.9 9.6A1.6 1.6 0 0 1 11.1 9.6L11.1 14.4A1.6 1.6 0 0 1 7.9 14.4Z M12.9 9.6A1.6 1.6 0 0 1 16.1 9.6L16.1 14.4A1.6 1.6 0 0 1 12.9 14.4Z';

const ICONS = {
  discord: `<svg viewBox="0 0 32 32" fill="currentColor"><path d="M20.992 20.163c-1.511-0.099-2.699-1.349-2.699-2.877 0-0.051 0.001-0.102 0.004-0.153l-0 0.007c-0.003-0.048-0.005-0.104-0.005-0.161 0-1.525 1.19-2.771 2.692-2.862l0.008-0c1.509 0.082 2.701 1.325 2.701 2.847 0 0.062-0.002 0.123-0.006 0.184l0-0.008c0.003 0.050 0.005 0.109 0.005 0.168 0 1.523-1.191 2.768-2.693 2.854l-0.008 0zM11.026 20.163c-1.511-0.099-2.699-1.349-2.699-2.877 0-0.051 0.001-0.102 0.004-0.153l-0 0.007c-0.003-0.048-0.005-0.104-0.005-0.161 0-1.525 1.19-2.771 2.692-2.862l0.008-0c1.509 0.082 2.701 1.325 2.701 2.847 0 0.062-0.002 0.123-0.006 0.184l0-0.008c0.003 0.048 0.005 0.104 0.005 0.161 0 1.525-1.19 2.771-2.692 2.862l-0.008 0zM26.393 6.465c-1.763-0.832-3.811-1.49-5.955-1.871l-0.149-0.022c-0.005-0.001-0.011-0.002-0.017-0.002-0.035 0-0.065 0.019-0.081 0.047l-0 0c-0.234 0.411-0.488 0.924-0.717 1.45l-0.043 0.111c-1.030-0.165-2.218-0.259-3.428-0.259s-2.398 0.094-3.557 0.275l0.129-0.017c-0.27-0.63-0.528-1.142-0.813-1.638l0.041 0.077c-0.017-0.029-0.048-0.047-0.083-0.047-0.005 0-0.011 0-0.016 0.001l0.001-0c-2.293 0.403-4.342 1.060-6.256 1.957l0.151-0.064c-0.017 0.007-0.031 0.019-0.040 0.034l-0 0c-2.854 4.041-4.562 9.069-4.562 14.496 0 0.907 0.048 1.802 0.141 2.684l-0.009-0.11c0.003 0.029 0.018 0.053 0.039 0.070l0 0c2.14 1.601 4.628 2.891 7.313 3.738l0.176 0.048c0.008 0.003 0.018 0.004 0.028 0.004 0.032 0 0.060-0.015 0.077-0.038l0-0c0.535-0.72 1.044-1.536 1.485-2.392l0.047-0.1c0.006-0.012 0.010-0.027 0.010-0.043 0-0.041-0.026-0.075-0.062-0.089l-0.001-0c-0.912-0.352-1.683-0.727-2.417-1.157l0.077 0.042c-0.029-0.017-0.048-0.048-0.048-0.083 0-0.031 0.015-0.059 0.038-0.076l0-0c0.157-0.118 0.315-0.24 0.465-0.364 0.016-0.013 0.037-0.021 0.059-0.021 0.014 0 0.027 0.003 0.038 0.008l-0.001-0c2.208 1.061 4.8 1.681 7.536 1.681s5.329-0.62 7.643-1.727l-0.107 0.046c0.012-0.006 0.025-0.009 0.040-0.009 0.022 0 0.043 0.008 0.059 0.021l-0-0c0.15 0.124 0.307 0.248 0.466 0.365 0.023 0.018 0.038 0.046 0.038 0.077 0 0.035-0.019 0.065-0.046 0.082l-0 0c-0.661 0.395-1.432 0.769-2.235 1.078l-0.105 0.036c-0.036 0.014-0.062 0.049-0.062 0.089 0 0.016 0.004 0.031 0.011 0.044l-0-0.001c0.501 0.96 1.009 1.775 1.571 2.548l-0.040-0.057c0.017 0.024 0.046 0.040 0.077 0.040 0.010 0 0.020-0.002 0.029-0.004l-0.001 0c2.865-0.892 5.358-2.182 7.566-3.832l-0.065 0.047c0.022-0.016 0.036-0.041 0.039-0.069l0-0c0.087-0.784 0.136-1.694 0.136-2.615 0-5.415-1.712-10.43-4.623-14.534l0.052 0.078c-0.008-0.016-0.022-0.029-0.038-0.036l-0-0z"></path></svg>`,
  youtube: `<svg viewBox="0 -3 20 20"><g fill="none" fill-rule="evenodd"><g transform="translate(-300,-7442)" fill="currentColor"><g transform="translate(56,160)"><path d="M251.988432,7291.58588 L251.988432,7285.97425 C253.980638,7286.91168 255.523602,7287.8172 257.348463,7288.79353 C255.843351,7289.62824 253.980638,7290.56468 251.988432,7291.58588 M263.090998,7283.18289 C262.747343,7282.73013 262.161634,7282.37809 261.538073,7282.26141 C259.705243,7281.91336 248.270974,7281.91237 246.439141,7282.26141 C245.939097,7282.35515 245.493839,7282.58153 245.111335,7282.93357 C243.49964,7284.42947 244.004664,7292.45151 244.393145,7293.75096 C244.556505,7294.31342 244.767679,7294.71931 245.033639,7294.98558 C245.376298,7295.33761 245.845463,7295.57995 246.384355,7295.68865 C247.893451,7296.0008 255.668037,7296.17532 261.506198,7295.73552 C262.044094,7295.64178 262.520231,7295.39147 262.895762,7295.02447 C264.385932,7293.53455 264.28433,7285.06174 263.090998,7283.18289"></path></g></g></g></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
  // The album header's Download pill uses the plainer "arrow onto a shelf"
  // glyph rather than the tray above, which stays on the song rows' menu.
  downloadArrow: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"></path><polyline points="7 11 12 16 17 11"></polyline><path d="M5 20h14"></path></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`,
  link: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`,
  description: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>`,
  // Lucide's disc-3, supplied by the user: a record with its grooves. Its own
  // 20px width/height are dropped for the menu's 15px sizing, same as the
  // rest of this set.
  disc: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M6 12c0-1.7.7-3.2 1.8-4.2"></path><circle cx="12" cy="12" r="2"></circle><path d="M18 12c0 1.7-.7 3.2-1.8 4.2"></path></svg>`,
  // Material "history" glyph, from the user's changelog.svg. Its own
  // #8bc34a fill is dropped for currentColor so it picks up the menu's
  // icon colour (and its hover tint) like every other icon here.
  //
  // It's then scaled 1.1x about its own centre: on the 24-unit grid the
  // artwork's circle is only 18 units across, while the icon it replaced
  // (and the rest of this set) carries about 20 units of ink, so at the
  // menu's 15px size it read noticeably smaller. Scaled to ~20 units and
  // nudged to stay centred, it still fits inside the viewBox, so nothing
  // clips - the arrow tip lands at x≈0.45 and the circle at y≈2..21.8.
  changelog: `<svg viewBox="0 0 24 24" fill="none"><g transform="translate(-0.65 -1.3) scale(1.1)"><path fill="currentColor" d="M13 3a9 9 0 0 0-9 9H1l4 4l4-4H6c0-3.87 3.13-7 7-7s7 3.13 7 7s-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.95 8.95 0 0 0 13 21a9 9 0 0 0 0-18m-1 5v5l4.25 2.52l.77-1.28l-3.52-2.09V8z"/></g></svg>`,
  shuffle: `<svg viewBox="-2.5 0 25 25"><path fill="currentColor" fill-rule="evenodd" d="M98.343,6929.77732 L96.929,6931.33865 L100.171,6934.69955 L99,6934.69955 C95.686,6934.69955 93,6932.05533 93,6928.79287 C93,6924.44359 89.418,6920.91731 85,6920.91731 L84,6920.91731 L84,6922.8862 L85,6922.8862 C88.314,6922.8862 91,6925.53042 91,6928.79287 C91,6933.14215 94.582,6936.66844 99,6936.66844 L100.171,6936.66844 L96.929,6939.69167 L98.343,6941 C102.955,6936.40854 101.764,6937.5948 104,6935.367 C102.185,6933.56743 103.327,6934.69659 98.343,6929.77732 M93.285,6923.11754 C93.684,6923.69738 94.015,6924.40815 94.282,6925.06675 C96.188,6922.6775 98.852,6922.8862 100.171,6922.8862 L96.929,6925.90943 L98.343,6927.21776 C103.325,6922.26304 102.181,6923.40205 104,6921.58476 C101.773,6919.3796 103.009,6920.59933 98.343,6916 L96.929,6917.55838 L100.171,6920.91731 C98.759,6920.91731 95.687,6920.70171 93.285,6923.11754 M84,6934.69955 L84,6936.66844 C85.139,6936.66844 87.949,6936.91652 90.719,6934.12463 C90.321,6933.54578 89.983,6933.00925 89.716,6932.35164 C87.649,6934.94172 85.019,6934.69955 84,6934.69955" transform="translate(-84,-6916)"></path></svg>`,
  repeat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>`,
  prev: `<svg viewBox="0 0 24 24" fill="none"><path d="M8.09015 14.6474C6.30328 13.4935 6.30328 10.5065 8.09015 9.35258L18.8792 2.38548C20.6158 1.26402 22.75 2.72368 22.75 5.0329V18.9671C22.75 21.2763 20.6158 22.736 18.8792 21.6145L8.09015 14.6474Z" fill="currentColor"></path><path d="M2 5C2 4.58579 2.33579 4.25 2.75 4.25C3.16421 4.25 3.5 4.58579 3.5 5V19C3.5 19.4142 3.16421 19.75 2.75 19.75C2.33579 19.75 2 19.4142 2 19V5Z" fill="currentColor"></path></svg>`,
  next: `<svg viewBox="0 0 24 24" fill="none"><path d="M16.6598 14.6474C18.4467 13.4935 18.4467 10.5065 16.6598 9.35258L5.87083 2.38548C4.13419 1.26402 2 2.72368 2 5.0329V18.9671C2 21.2763 4.13419 22.736 5.87083 21.6145L16.6598 14.6474Z" fill="currentColor"></path><path d="M22.75 5C22.75 4.58579 22.4142 4.25 22 4.25C21.5858 4.25 21.25 4.58579 21.25 5V19C21.25 19.4142 21.5858 19.75 22 19.75C22.4142 19.75 22.75 19.4142 22.75 19V5Z" fill="currentColor"></path></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="M2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12ZM15.5963 10.3318C16.8872 11.0694 16.8872 12.9307 15.5963 13.6683L11.154 16.2068C9.9715 16.8825 8.5002 16.0287 8.5002 14.6667L8.5002 9.33339C8.5002 7.97146 9.9715 7.11762 11.154 7.79333L15.5963 10.3318Z" fill="currentColor"></path></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="M2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12Z ${PAUSE_BARS}" fill="currentColor"></path></svg>`,
  volumeOn: `<svg viewBox="0 0 24 24" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="M12.1657 2.14424C12.8728 2.50021 13 3.27314 13 3.7446V20.2561C13 20.7286 12.8717 21.4998 12.1656 21.8554C11.416 22.2331 10.7175 21.8081 10.3623 21.4891L4.95001 16.6248H3.00001C1.89544 16.6248 1.00001 15.7293 1.00001 14.6248L1 9.43717C1 8.3326 1.89543 7.43717 3 7.43717H4.94661L10.3623 2.51158C10.7163 2.19354 11.4151 1.76635 12.1657 2.14424ZM11 4.63507L6.00618 9.17696C5.82209 9.34439 5.58219 9.43717 5.33334 9.43717H3L3.00001 14.6248H5.33334C5.58015 14.6248 5.81823 14.716 6.00179 14.881L11 19.3731V4.63507Z" fill="currentColor"></path><path d="M16.0368 4.73124C16.1852 4.19927 16.7368 3.88837 17.2688 4.03681C20.6116 4.9696 23 8.22106 23 12C23 15.779 20.6116 19.0304 17.2688 19.9632C16.7368 20.1117 16.1852 19.8007 16.0368 19.2688C15.8884 18.7368 16.1993 18.1852 16.7312 18.0368C19.1391 17.3649 21 14.9567 21 12C21 9.04332 19.1391 6.63512 16.7312 5.96321C16.1993 5.81477 15.8884 5.2632 16.0368 4.73124Z" fill="currentColor"></path><path d="M16.2865 8.04192C15.7573 7.88372 15.2001 8.18443 15.0419 8.71357C14.8837 9.24271 15.1844 9.79992 15.7136 9.95812C16.3702 10.1544 17 10.9209 17 12C17 13.0791 16.3702 13.8456 15.7136 14.0419C15.1844 14.2001 14.8837 14.7573 15.0419 15.2865C15.2001 15.8156 15.7573 16.1163 16.2865 15.9581C17.9301 15.4667 19 13.8076 19 12C19 10.1924 17.9301 8.53333 16.2865 8.04192Z" fill="currentColor"></path></svg>`,
  volumeOff: `<svg viewBox="0 0 24 24" fill="none"><path fill-rule="evenodd" clip-rule="evenodd" d="M13 3.7446C13 3.27314 12.8728 2.50021 12.1657 2.14424C11.4151 1.76635 10.7163 2.19354 10.3623 2.51158L4.94661 7.43717H3C1.89543 7.43717 1 8.3326 1 9.43717L1.00001 14.6248C1.00001 15.7293 1.89544 16.6248 3.00001 16.6248H4.95001L10.3623 21.4891C10.7175 21.8081 11.416 22.2331 12.1656 21.8554C12.8717 21.4998 13 20.7286 13 20.2561V3.7446ZM6.00618 9.17696L11 4.63507V19.3731L6.00179 14.881C5.81823 14.716 5.58015 14.6248 5.33334 14.6248H3.00001L3 9.43717H5.33334C5.58219 9.43717 5.82209 9.34439 6.00618 9.17696Z" fill="currentColor"></path><path d="M15.2929 8.29289C15.6834 7.90237 16.3166 7.90237 16.7071 8.29289L19 10.5858L21.2929 8.29289C21.6834 7.90237 22.3166 7.90237 22.7071 8.29289C23.0976 8.68342 23.0976 9.31658 22.7071 9.70711L20.4142 12L22.7071 14.2929C23.0976 14.6834 23.0976 15.3166 22.7071 15.7071C22.3166 16.0976 21.6834 16.0976 21.2929 15.7071L19 13.4142L16.7071 15.7071C16.3166 16.0976 15.6834 16.0976 15.2929 15.7071C14.9024 15.3166 14.9024 14.6834 15.2929 14.2929L17.5858 12L15.2929 9.70711C14.9024 9.31658 14.9024 8.68342 15.2929 8.29289Z" fill="currentColor"></path></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
  queueNext: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="14" y2="6"></line><line x1="3" y1="12" x2="14" y2="12"></line><line x1="3" y1="18" x2="10" y2="18"></line><line x1="18" y1="13" x2="18" y2="21"></line><line x1="14" y1="17" x2="22" y2="17"></line></svg>`
};

function showToast(msg){
  const t = el('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._h);
  showToast._h = setTimeout(()=>t.classList.remove('show'), 3200);
}

function sheetCsvUrl(sheetId, tabName){
  return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
}

// Counter (rather than just Date.now()) guarantees a unique callback
// name even when several tabs are requested in the same millisecond,
// which happens now that loadAllArtists() fires every tab at once.
let sheetFetchCallbackCounter = 0;
function fetchSheetData(sheetId, tabName){
  return new Promise((resolve, reject) => {
    const callbackName = 'sheetArchiveCallback_' + Date.now() + '_' + (sheetFetchCallbackCounter++);

    const url =
      `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq` +
      `?tqx=out:json;responseHandler:${callbackName}` +
      `&headers=1` +
      `&sheet=${encodeURIComponent(tabName)}`;

    const script = document.createElement('script');
    script.src = url;

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Google Sheets request timed out."));
    }, 10000);

    function cleanup(){
      clearTimeout(timeout);
      delete window[callbackName];
      if (script.parentNode) script.remove();
    }

    window[callbackName] = (data) => {
      try {
        if (!data?.table) {
          throw new Error("Google returned no table.");
        }

        const cols = data.table.cols || [];
        const rows = data.table.rows || [];

        // Convert Google's cells while PRESERVING empty cells.
        const result = [];

        // Fake header row so buildAlbumsFromRows() can stay unchanged.
        result.push(cols.map(c => c?.label || ""));

        for (const row of rows) {
          const cells = row.c || [];

          const converted = [];

          for (let i = 0; i < cols.length; i++) {
            const cell = cells[i];

            if (!cell) {
              converted.push("");
            } else if (cell.v !== null && cell.v !== undefined && cell.v !== "") {
              converted.push(String(cell.v));
            } else if (cell.f) {
              // Some cell types (e.g. a pasted link that Sheets turned into
              // a Smart Chip) have no plain "value" for gviz to return, but
              // do carry a formatted display string in "f" - fall back to
              // that so chip-style links still come through.
              converted.push(String(cell.f));
            } else {
              converted.push("");
            }
          }

          result.push(converted);
        }

        cleanup();
        resolve(result);

      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    script.onerror = () => {
      cleanup();
      reject(new Error("Could not load Google Sheet."));
    };

    document.body.appendChild(script);
  });
}


/* Columns are now looked up by their header-row label instead of a fixed
   A-I position, since a real sheet's columns can end up reordered or
   have unlabeled columns added later. Row 1 of the tab must contain a
   label for every column the site needs to read, including a
   "Cover & YT Link(s)" column, which holds the header rows' cover art
   link AND each song row's YouTube link - any column with no label in
   row 1 is invisible to Google's data endpoint and will never come
   through, no matter what's typed into it below. Expected labels:
   Era, Name, Notes, Credits, Release Date, Original Era, #, Feature(s),
   Discord Link(s), Link(s), Cover & YT Link(s).
   A header row is detected as: the Era column empty AND the Name
   column non-empty.

   "Release Date" does double duty like Notes/Credits: on a song row
   it's that song's release date (shown in its own table column,
   between Credits and Time); on an album header row it's the album's
   release date (shown in the file-meta line next to Artist/Tracks/
   Runtime). Either one is optional - leave the cell blank and
   nothing renders for it.

   "Original Era" (song rows only) cross-lists a song into another
   album: type that album's exact name in and the song will also show
   up there (in addition to staying where it is), with no track number
   in that second listing. By default the target album is looked up on
   the SAME artist tab the song itself is on - that is still the
   standard rule for an entry with no braces. To send it to an album on
   another artist's tab, name that tab in curly braces after the album
   (optionally wrapped in an outer pair of braces, the same shape the
   Name/Feature(s) overrides use). One target per LINE, so a song can
   be filed into several albums at once - and since two tabs can hold
   an album of the same name, that is how you hit both:

     {WE DON'T DIAL 911{Playboi Carti}}
     {WE DON'T DIAL 911{Trippie Redd}}

   ("WE DON'T DIAL 911{Playboi Carti}" on its own works the same.) The
   artist must match an artist name listed on the "Artists" tab exactly
   (case-insensitive). See parseOriginalEra() and
   crossListAndFinalize() near the bottom of the data-loading section,
   which runs once every artist tab has loaded (it has to run after
   everything is loaded, since it may need to reach across tabs).
   Track length is no longer read from the sheet at all - see
   probeDuration(), it's detected from the audio file itself.

   A cross-listed song can be renamed just for the copy by appending
   the title it should have there in curly braces to its Name cell: a
   comp song called "Rain On Me {Rain On Me (Edits)}" stays "Rain On
   Me" in the comp and shows up as "Rain On Me (Edits)" in whichever
   album its Original Era points at. That plain form describes every
   copy that leaves the song's own tab; the copy landing on that own
   tab keeps the plain title (only a row that never leaves its tab
   gives the braces to that copy instead). To pin a title to ONE
   artist's tab, put that tab's exact CONFIG name in a second pair of
   braces inside the first - all in the one cell:

     Alien Autopsy (feat. Trippie Redd & NoCap){Alien Autopsy (feat. NoCap){Playboi Carti}}{Alien Autopsy (feat. NoCap){Trippie Redd}}

   Each override names the tab its copy lands on, so a song can read
   differently on as many tabs as you like, and any tab the braces do
   not name falls back to the plain title. A row with no Original Era
   keeps its braces as part of the real title, since there is no copy
   for them to describe. See parseCellValue().

   "Feature(s)" only means something on a SONG row (the featured
   artists shown under the track name). On an ALBUM HEADER row that
   column names the album's second artist, when there is one - see
   below.

   An artist's profile picture lives on a row of its own instead, the
   INFO ROW: type "Info" into the Era column (and, the way a divider is
   written, into the Name column too) and paste an image link into that
   row's Feature(s) cell. One row per artist tab, holding the artist's
   own details rather than any album's. That row is the ONLY source of
   the picture - the byline avatar, the artist page portrait and the
   home cards all read it through artistProfilePic(). Leave it out and
   every avatar for that artist falls back to a plain initial, whatever
   their album headers may still contain.

   The info row is read before dividers are, so it is never treated as
   one: it does not open a section and cannot leave the albums under it
   labelled "Info".

   The album header's Feature(s) cell names that SECOND artist, and a
   link can still be written next to the name - "Trippie Redd
   https://…/t.png" (either order works). The link always starts with
   http(s), so the two values need no separator: everything that isn't
   the link is the name (see parseArtistCell()). A link there no longer
   means anything for the picture - it is stripped out of the name and
   otherwise ignored. The album's ARTIST line then reads
   "Playboi Carti • Trippie Redd", and every track with features reads
   "Playboi Carti, Trippie Redd, <features>" instead of just
   "Playboi Carti, <features>".

   On a song row that same cell takes the very same brace trick as the
   Name cell: "Trippie Redd, NoCap{NoCap}" keeps the full list on the
   row where the song lives and gives every copy that leaves the tab
   just "NoCap", while "Trippie Redd, NoCap{Playboi Carti, NoCap{Trippie
   Redd}}{Trippie Redd, NoCap{Playboi Carti}}" hands each tab its own
   list. Because a braced list is written for the artist line of the
   album the copy lands in, a copy carrying one also fronts itself with
   THAT tab's artist instead of the artist it came from - so on
   "Trippie Redd, Playboi Carti" it reads "Trippie Redd, Playboi
   Carti, NoCap" rather than "Playboi Carti, NoCap", exactly like a
   song filed there natively. Rows without braces keep the old
   behaviour, the plain form only describes copies that leave the
   song's own tab, and the braces are literal text when the row does
   not cross-list anywhere. See parseCellValue() and
   songArtistName(). */

// If the whole string is one {...} group ("{Album{Artist}}"), returns what is
// inside it; anything else comes back unchanged. Lets the Original Era cell be
// written either way: "Album{Artist}" (the original form) or
// "{Album{Artist}}" (the same shape the Name/Feature(s) overrides use).
function unwrapBraces(raw){
  const text = String(raw || "").trim();
  if (text[0] !== "{") return text;
  let depth = 0;
  for (let i = 0; i < text.length; i++){
    if (text[i] === "{") depth++;
    else if (text[i] === "}"){
      depth--;
      if (depth === 0) return i === text.length - 1 ? text.slice(1, -1).trim() : text;
    }
  }
  return text;
}

// Parses a song's raw "Original Era" cell into the list of albums it should
// also appear in - one target per LINE, so the same song can be filed into
// several albums at once:
//
//   {WE DON'T DIAL 911{Playboi Carti}}
//   {WE DON'T DIAL 911{Trippie Redd}}
//
// (Two different artists' tabs can hold an album of the same name, which is
// exactly what the artist in braces disambiguates. The outer braces are
// optional - "WE DON'T DIAL 911{Playboi Carti}" on its own line still works.)
// Plain text ("Whole Lotta Red [V3]") targets an album on the song's OWN
// artist tab, the standard rule. The artist name must match an artist listed
// on the "Artists" tab exactly (case-insensitive, whitespace-trimmed). Blank
// lines and lines with no album name are ignored, so a stray newline in the
// cell is harmless.
function parseOriginalEra(raw, ownArtistName){
  return String(raw || "")
    .split(/\r?\n/)
    .map(line => unwrapBraces(line))
    .filter(Boolean)
    .map(line => {
      const m = line.match(/^(.*?)\{\s*([^}]+?)\s*\}\s*$/);
      return m
        ? { eraName: m[1].trim(), eraArtist: m[2].trim() }
        : { eraName: line, eraArtist: ownArtistName };
    })
    .filter(target => target.eraName);
}

// Splits a song's Name or Feature(s) cell into the value the row itself shows
// plus the per-copy overrides appended to it in curly braces. An override is
// either
//
//   {Title Over There}          - the older form: describes every copy that
//                                 leaves this tab
//   {Title Over There{Artist}}  - names the artist tab that copy lands in, so
//                                 the same song can read differently on any
//                                 number of tabs
//
// and they can be appended back to back (all in the one cell):
//
//   Alien Autopsy (feat. Trippie Redd & NoCap)
//     {Alien Autopsy (feat. NoCap){Playboi Carti}}
//     {Alien Autopsy (feat. NoCap){Trippie Redd}}
//
// Everything outside the braces (the "base") is what the row itself shows, and
// a copy falls back to it when no override names its tab. Braces that never
// close stay part of the value. A title with nothing outside the braces is left
// alone - there is no real title to fall back on - while a feature list may
// have an empty base ("{NoCap}" = no features here, "NoCap" in the copy).
function parseCellValue(raw, requireBase){
  const text = String(raw || "").trim();
  const overrides = [];
  let base = text;
  // Peel groups off the END of the cell only, so a stray pair of braces in the
  // middle of a real title is never mistaken for an override.
  while (base.endsWith("}")){
    let depth = 0, start = -1;
    for (let i = base.length - 1; i >= 0; i--){
      if (base[i] === "}") depth++;
      else if (base[i] === "{"){ depth--; if (depth === 0){ start = i; break; } }
    }
    if (start < 0) break; // unbalanced - leave the rest alone
    const inner = base.slice(start + 1, -1);
    const nested = inner.match(/^(.*?)\{\s*([^{}]+?)\s*\}\s*$/);
    if (nested) overrides.push({ value: nested[1].trim(), artist: nested[2].trim() });
    else overrides.push({ value: inner.trim(), artist: null });
    base = base.slice(0, start).trimEnd();
  }
  overrides.reverse(); // back into the order they were written
  if (requireBase && !base) return { value: text, overrides: [] };
  return { value: base, overrides };
}

// The artist a song is actually by. A cross-listed copy (one that joined an
// album through "Original Era") keeps the artist it came from: the album it
// now sits in only says where the track is filed, so that copy must neither
// take that tab's name in place of the song's own ("Trippie Redd, Trippie
// Redd, NoCap") nor have it prefixed on ("Trippie Redd, Playboi Carti,
// Trippie Redd, NoCap"). Cross-listing within one artist is a no-op here,
// since fromArtist and the tab name are then the same string anyway.
//
// The one exception is a copy whose Feature(s) cell carried a braced list
// meant for its target tab (see parseCellValue()): that list was written to sit
// after the tab's own artist, so the copy uses the tab artist after all and
// ends up reading like a native row there ("Trippie Redd, Playboi Carti,
// NoCap") instead of "Playboi Carti, NoCap".
function songArtistName(song, tabArtistName){
  if (song && song.crossListed && song.useTabArtist) return tabArtistName;
  return (song && song.crossListed && song.fromArtist) ? song.fromArtist : tabArtistName;
}

/* ---------------- the ⭐ / ✨ in front of a song's name ----------------

   A stand-out edit is marked by putting an emoji at the start of its Name
   cell ("⭐ Perky Gon Grab On Meh"). It belongs on the sheet and in the row
   that prints that cell, but not in two other places: the alphabetical sort,
   where a pictograph comes before every letter and so drags the track to the
   top of its album, and the plain-text titles - player bar, tab title, lock
   screen - where it's only noise.

   Only leading emoji are stripped. A star at the end of a name is part of the
   name, and it never affected the sort anyway. */

const LEADING_EMOJI = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\u20E3]+\s*)+/u;

function stripLeadingEmoji(name){
  return String(name == null ? "" : name).replace(LEADING_EMOJI, "");
}

// The name as it should be spoken aloud, and never empty: a row that is
// nothing but an emoji still has to print something.
function plainSongName(name){
  const raw = String(name == null ? "" : name).trim();
  return stripLeadingEmoji(raw).trim() || raw;
}

/* ---------------- marked songs (the Home Highlights shelf) ----------------

   A leading emoji in a song's Name cell is what marks it: a ⭐ files the song
   under Best Of, a ✨ under Special. There is no second list to keep on the
   sheet - marking a song is still just typing an emoji into its Name cell,
   and the Highlights shelf picks it up on the next load. The emoji is also
   the only sign of it in an album's tracklist.

   The marked tabs and Worst Of are gone: a 🗑 is now just an emoji in a name
   like any other, and this returns null for it. */
function songMarker(name){
  const lead = String(name == null ? "" : name).match(LEADING_EMOJI);
  if (!lead) return null;
  const run = lead[0];
  if (run.includes('\u2B50')) return 'best';
  if (run.includes('\u2728')) return 'special';
  return null;
}

// The second artist named in an album header's Feature(s) cell (see
// parseArtistCell()), looked up by names rather than by object - the same
// reason currentAlbumName/currentAlbumSection are stored as names: a
// background refresh rebuilds DATA with new album objects. Used for the
// player bar when the caller didn't hand over the album itself (prev/next).
function albumCoArtistFor(artistName, albumName, albumSection){
  const albums = DATA[artistName] || [];
  const hit = albums.find(a => !a.isDivider && a.name === albumName && (a.section || "") === (albumSection || ""))
    || albums.find(a => !a.isDivider && a.name === albumName);
  return String((hit && hit.coArtist) || "").trim();
}

/* ---------------- credits that link to an artist tab ----------------

   The player bar's artist line was clickable as one lump, and the feature
   list after it stayed plain text: there was no safe way to tell which
   comma-separated piece was a real artist tab.

   Splitting on commas is the wrong tool, and not just because of a name like
   "Tyler, The Creator" - that one artist would become two. Nothing below
   splits anything. Instead the credit string is scanned for the names of
   artists that actually have a tab (the keys of DATA), longest name first,
   and only whole names match, so "Ye" doesn't light up inside "Yeat". Every
   piece that isn't a tab name stays plain text, which is the right answer
   for a feature who was never given a tab of their own.

   Because the match is against real tab names, "Tyler, The Creator" works
   with no special case: it's found as one name because that's what the tab
   is called. The same property makes a collab album come out right - the
   bar's "Lil Uzi Vert, Playboi Carti" (tab artist + the album header's
   co-artist) becomes two links, one per tab, instead of one link that can
   only ever open the tab artist. */

function escapeRegExp(s){
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Artist names that have at least one album behind them, longest first so a
// longer name wins the alternation when two of them start at the same spot
// ("Tyler, The Creator" before a hypothetical "Tyler"). Rebuilt only when the
// set of tabs changes, i.e. once per sheet load.
let featureArtistCache = { key: null, names: [] };
function featureArtistNames(){
  const key = Object.keys(DATA).join("\n");
  if (featureArtistCache.key === key) return featureArtistCache.names;
  const names = Object.keys(DATA)
    .filter(n => (DATA[n] || []).some(a => !a.isDivider))
    .sort((a, b) => b.length - a.length);
  featureArtistCache = { key, names };
  return names;
}

function isCreditWordChar(ch){
  return !!ch && /[\p{L}\p{N}]/u.test(ch);
}

// [{ text, artist }] - artist is the tab's own spelling when this run is a
// known artist, undefined when it's ordinary text.
function splitFeatureCredits(text){
  const source = String(text || "");
  if (!source) return [];
  const names = featureArtistNames();
  if (!names.length) return [{ text: source }];

  const re = new RegExp(names.map(escapeRegExp).join("|"), "giu");
  const parts = [];
  let cursor = 0;
  let m;
  while ((m = re.exec(source)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    // Whole names only: a hit that runs straight into a letter or digit on
    // either side is a coincidence inside a longer word, so step past its
    // first character and keep scanning.
    if (isCreditWordChar(source[start - 1]) || isCreditWordChar(source[end])) {
      re.lastIndex = start + 1;
      continue;
    }
    if (start > cursor) parts.push({ text: source.slice(cursor, start) });
    // The regex matched case-insensitively; the sheet's own spelling is what
    // DATA is keyed by, so hand back the canonical name.
    const needle = m[0].toLowerCase();
    parts.push({
      text: source.slice(start, end),
      artist: names.find(n => n.toLowerCase() === needle) || m[0]
    });
    cursor = end;
  }
  if (cursor < source.length) parts.push({ text: source.slice(cursor) });
  return parts;
}

// Escaped HTML for a credit string, with every run that matched an artist tab
// wrapped in a span carrying data-artist. Used for both halves of the player
// bar's sub line and for a song row's artist line, so a name is a link
// wherever it appears; the class is the only thing that differs between them.
function creditLinksHtml(text, className){
  const cls = className || 'player-sub-credit';
  return splitFeatureCredits(text).map(part => part.artist
    ? `<span class="${cls}" data-artist="${esc(part.artist)}" title="Open ${esc(part.artist)}">${esc(part.text)}</span>`
    : esc(part.text)
  ).join("");
}

// The album header's Feature(s) cell can name more than one artist, comma
// separated - the ¥$ tab's headers read "Kanye West, Ty Dolla $ign". Commas
// also live inside some names, so a run of pieces is glued back together
// whenever the joined text is itself an artist tab: "Tyler, The Creator"
// survives, "Kanye West, Ty Dolla $ign" doesn't merge because no tab is
// called that. Needs DATA complete, so this runs at render time, never while
// the tabs are still being parsed.
function coArtistNames(raw){
  const text = String(raw || "").trim();
  if (!text) return [];
  const tokens = text.split(",").map(s => s.trim()).filter(Boolean);
  if (tokens.length < 2) return tokens;
  const names = featureArtistNames();
  const isTab = s => names.some(n => n.toLowerCase() === s.toLowerCase());
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    // Longest run first, so a three-piece name isn't eaten by its two-piece
    // prefix.
    let end = i;
    for (let j = tokens.length - 1; j > i; j--) {
      if (isTab(tokens.slice(i, j + 1).join(", "))) { end = j; break; }
    }
    out.push(tokens.slice(i, end + 1).join(", "));
    i = end;
  }
  return out;
}

// Chooses what one copy gets for a cell: an override naming the artist tab the
// copy lands on wins, then - only when this copy is "the" cross-listed one (see
// crossListAndFinalize) - the plain "{Value}" form from before. null means
// "keep the row's own value".
function pickOverride(overrides, tabArtistName, allowPlain){
  if (!overrides || !overrides.length) return null;
  const tab = String(tabArtistName || "").trim().toLowerCase();
  const forTab = overrides.find(o => o.artist && o.artist.trim().toLowerCase() === tab);
  if (forTab) return forTab.value;
  const plain = overrides.find(o => !o.artist);
  return (plain && allowPlain) ? plain.value : null;
}

// Accepts a hex color with or without a leading "#", in 3- or 6-digit
// form, and returns a canonical "#rrggbb" string. Anything that doesn't
// look like a hex color (blank cell, stray note, URL, etc.) comes back
// as "" so the album just falls back to the site's default theme.
function normalizeHexColor(raw){
  const s = String(raw || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) {
    return "#" + s.split("").map(c => c + c).join("").toLowerCase();
  }
  if (/^[0-9a-f]{6}$/i.test(s)) {
    return "#" + s.toLowerCase();
  }
  return "";
}

// The label an artist's info row carries in its first two columns. "Info" and
// "Artist Info" are both accepted, in any case and with or without a trailing
// colon: it is a word someone types into the sheet by hand, so it should not
// have to be spelled exactly one way.
function isInfoRowLabel(raw){
  return /^(artist\s+)?info\s*:?$/i.test(String(raw || "").trim());
}

// Reads an info row into ARTIST_INFO. Two fields so far:
//
//   Notes (column C)     the artist's description - the same column an album
//                        header uses for its blurb, so it reads as prose and
//                        can hold paragraphs.
//   Feature(s) (column G) the profile picture, pulled out with extractUrl()
//                        instead of being taken as the whole value, so "pfp
//                        https://…" or a bare link both work.
//
// First non-empty value wins for each, so two info rows cannot fight over the
// same field.
function readArtistInfoRow(row, idx, artistName){
  const info = ARTIST_INFO[artistName] || (ARTIST_INFO[artistName] = {});
  const pfp = extractUrl(row[idx.features]);
  if (pfp && !info.pfp) info.pfp = pfp;
  const description = String(idx.notes >= 0 ? (row[idx.notes] || "") : "").trim();
  if (description && !info.description) info.description = description;
}

function buildAlbumsFromRows(rows, artistName){
  const albums = [];
  let current = null;
  let currentSection = ""; // divider label an album falls under, e.g. "Comps"

  // The info row is the only place an artist's own details come from, so
  // whatever the previous load put here goes before this one is read.
  delete ARTIST_INFO[artistName];

  const headerLabels = (rows[0] || []).map(h => String(h || "").trim().toLowerCase());
  const col = (label) => headerLabels.indexOf(label.toLowerCase());

  const idx = {
    name:        col("Name"),
    notes:       col("Notes"),
    credits:     col("Credits"),
    releaseDate: col("Release & File Date"),
    originalEra: col("Original Era"),
    trackNum:    col("#"),
    features:    col("Feature(s)"),
    discord:     col("Discord Link(s)"),
    link:        col("Link(s)"),
    cover:       col("Cover & YT Link(s)")
  };

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];

    const a = String(row[0] || "").trim();
    const b = String(row[idx.name] || "").trim();

    // INFO ROW — "Info" in the Era column, written like a divider (usually in
    // the Name column as well). It is data, not a separator: it carries the
    // artist's own details, today the profile picture in the Feature(s) cell.
    // Read before the divider branch below so it can never be mistaken for one
    // and leave the albums underneath it labelled "Info".
    if (isInfoRowLabel(a) && (b === "" || b.toLowerCase() === a.toLowerCase())) {
      readArtistInfoRow(row, idx, artistName);
      continue;
    }

    // SECTION DIVIDER — a purely visual separator row in the sheet where
    // the same label (e.g. "Comps", "Edits") is typed into every column.
    // Detected as: Era column and Name column hold the exact same text.
    if (a !== "" && a === b) {
      albums.push({ isDivider: true, label: a });
      currentSection = a;
      continue;
    }

    // ALBUM HEADER
    // A = empty
    // Name column = album name
    if (a === "" && b !== "") {
      // The header's Feature(s) cell names the album's second artist, when
      // there is one - that is what makes the album a collab. A profile-picture
      // link in the same cell is stripped out of the name but no longer used as
      // the artist's picture: that now comes from the tab's info row alone (see
      // readArtistInfoRow), so a link left behind in a header simply does
      // nothing.
      const headerArtist = parseArtistCell(row[idx.features]);
      current = {
        name: b,
        section: currentSection,
        description: String(row[idx.notes] || ""),
        updates: String(row[idx.credits] || ""),
        releaseDate: String(row[idx.releaseDate] || "").trim(),
        cover: String(row[idx.cover] || ""),
        discordLink: String(row[idx.discord] || "").trim(),
        downloadLink: String(row[idx.link] || "").trim(),
        coArtist: headerArtist.name,
        // Manual theme color: a hex code pasted into the "Original Era"
        // column (5th column, index 4) of the album header row. That
        // column is unused on header rows anyway (it only means
        // something on song rows), so it's a free slot.
        themeColor: normalizeHexColor(row[4]),
        songs: []
      };

      albums.push(current);
      continue;
    }

    // SONG
    if (a !== "" && b !== "" && current) {
      const rawNum = String(row[idx.trackNum] || "").trim();
      const parsedNum = parseInt(rawNum, 10);
      const originalEraRaw = String(row[idx.originalEra] || "").trim();
      const parsedEras = originalEraRaw ? parseOriginalEra(originalEraRaw, artistName) : [];
      // The brace overrides only mean anything on a row that cross-lists (there
      // is no copy otherwise), so a plain row keeps its braces as literal text.
      const crossLists = parsedEras.length > 0;
      const parsedName = crossLists ? parseCellValue(b, true) : { value: b, overrides: [] };
      const parsedFeatures = crossLists
        ? parseCellValue(String(row[idx.features] || ""), false)
        : { value: String(row[idx.features] || "").trim(), overrides: [] };
      current.songs.push({
        name: parsedName.value,
        nameOverrides: parsedName.overrides,
        notes: String(row[idx.notes] || ""),
        credits: String(row[idx.credits] || ""),
        releaseDate: String(row[idx.releaseDate] || "").trim(),
        length: "",
        trackNum: (rawNum !== "" && !isNaN(parsedNum)) ? parsedNum : null,
        originalEra: originalEraRaw,
        originalEraTargets: parsedEras,
        ownerArtist: artistName,
        features: parsedFeatures.value,
        featuresOverrides: parsedFeatures.overrides,
        discordLink: String(row[idx.discord] || "").trim(),
        playLink: String(row[idx.link] || "").trim(),
        ytLink: String(row[idx.cover] || "").trim()
      });
    }
  }

  // NOTE: cross-listing (via "Original Era") and per-album song-order
  // finalization used to happen right here, but both now happen once
  // in crossListAndFinalize(), after every artist tab has loaded - see
  // that function for why.

  return albums;
}


/* ---------------- artist list (spreadsheet index tab) ----------------
   The artist tabs the site loads are whatever CONFIG.artistIndexTab names:
   one artist per row, so adding an artist is a row on the sheet plus their
   own tab - nothing to edit in this file. */

// The list resolveArtists() worked out last, kept in localStorage so the
// instant paint from cached rows on the next visit already knows every
// artist (the sheet-row cache alone is keyed by name, with no tab map).
function getCachedArtistList(){
  try {
    const list = JSON.parse(localStorage.getItem('archiveArtistList') || '[]');
    return Array.isArray(list)
      ? list.filter(a => a && String(a.name || '').trim() && String(a.sheetTab || '').trim())
      : [];
  } catch { return []; }
}
function cacheArtistList(list){
  try { localStorage.setItem('archiveArtistList', JSON.stringify(list)); } catch {}
}
// Drops one artist's cached sheet rows (used when a tab disappears from the
// index), so a removed artist can't come back from the cache on next boot.
function forgetSheetRows(artistName){
  try {
    const cache = getSheetRowsCache();
    if (!(artistName in cache)) return;
    delete cache[artistName];
    localStorage.setItem('archiveSheetCache', JSON.stringify(cache));
  } catch {}
}

// Reads the index tab's rows. The first column is the artist name, which is
// also the sheet tab name; any other columns are ignored. Returns null when
// the fetched table can't be that tab: gviz answers an unknown sheet name by
// quietly serving the FIRST tab instead, so the album-tab shape is the tell.
function parseArtistIndexRows(rows){
  const labels = (rows[0] || []).map(v => String(v || '').trim());
  const albumTabHeaders = /^(original era|feature\(s\)|discord link\(s\)|cover & yt link\(s\))$/i;
  if (labels.length > 6 || labels.some(l => albumTabHeaders.test(l))) return null;

  const isHeaderWord = v => /^(artist|artists|artist name|name|tab|sheet ?tab|sheet|worksheet)$/i.test(String(v || '').trim());

  const data = rows.slice(1);
  // headers=1 hands the sheet's first row over as column labels. The index
  // tab may not have a header row at all, in which case those labels are
  // really its first artist - so only drop them when they look like a header.
  if (labels.length && !isHeaderWord(labels[0])) data.unshift(labels);

  const out = [];
  for (const row of data) {
    const name = String((row || [])[0] || '').trim();
    if (!name || isHeaderWord(name)) continue;
    out.push(name);
  }
  return out;
}

async function readArtistIndex(){
  const tabName = String(CONFIG.artistIndexTab || '').trim();
  if (!tabName) return null;
  try {
    return parseArtistIndexRows(await fetchSheetData(CONFIG.spreadsheetId, tabName));
  } catch (err) {
    console.info(`Artist index tab "${tabName}" is unavailable.`, err);
    return null;
  }
}

// Builds the live artist list from the spreadsheet's index tab and leaves it
// in ARTISTS. indexOk is false when the tab can't be used (missing,
// unreadable, or empty), which is when nothing is pruned and the current list
// is kept (so a dropped request can't drop every artist's data).
async function resolveArtists(){
  const indexed = await readArtistIndex();
  // Missing/unreadable, or readable but empty (mid-edit on the sheet, a
  // transient failure): keep the list already on screen instead of blanking
  // the site.
  if (indexed === null || !indexed.length) return { artists: ARTISTS, indexOk: false };

  const merged = [];
  const seen = new Set();
  for (const name of indexed) {
    // The name doubles as the tab name, so this is a duplicate-row check.
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ name, sheetTab: name });
  }

  ARTISTS = merged;
  cacheArtistList(merged);
  return { artists: merged, indexOk: true };
}

// Drops DATA entries (and their cached rows) for artists no longer on the
// live list. Only called when the index tab was read successfully, so a
// network hiccup can never wipe an artist's data.
function pruneArtistData(artists){
  const keep = new Set(artists.map(a => a.name));
  let removed = false;
  for (const name of Object.keys(DATA)) {
    if (keep.has(name)) continue;
    delete DATA[name];
    forgetSheetRows(name);
    removed = true;
  }
  return removed;
}

async function loadArtist(artist){
  try {
    const rows = await fetchSheetData(
      CONFIG.spreadsheetId,
      artist.sheetTab
    );

    cacheSheetRows(artist.name, rows);
    return buildAlbumsFromRows(rows, artist.name);


  } catch (err) {
    console.error(`Failed to load "${artist.name}":`, err);
    isDemoMode = true;
    // SAMPLE_DATA is only there in a build that ships demo content; without
    // the typeof guard a single bad/unlisted tab name used to take the whole
    // Promise.all (and with it boot) down with a TypeError.
    return (typeof SAMPLE_DATA !== 'undefined' && SAMPLE_DATA[artist.name]) || [];
  }
}

// Pulls the first http(s) URL out of an arbitrary cell string, trimming
// any trailing punctuation that isn't really part of the link (a
// closing paren, a comma, a period tacked on at the end of a
// sentence). Used to read the profile-picture link out of an info row's
// "Feature(s)" cell - see readArtistInfoRow() - and to strip a link out
// of an album header's collab cell. Returns "" when the cell has no
// link in it.
function extractUrl(raw){
  const m = String(raw || "").match(/https?:\/\/\S+/i);
  if (!m) return "";
  return m[0].replace(/[)\]}>,.;!]+$/, "");
}

// The "Feature(s)" cell of an ALBUM HEADER row names the album's second artist,
// when there is one. A profile-picture link can still be sitting in that cell
// from when pictures were read from headers; links always start with http(s), so
// the two values need no separator convention and the link is simply taken out,
// leaving the name - either order works ("Trippie Redd https://…" or
// "https://… Trippie Redd"). Separators people naturally put around the link
// (commas, dashes, bullets, brackets) are trimmed off the name. The link itself
// is no longer used for anything - the artist's picture comes from their info
// row (readArtistInfoRow). Returns { name:"", link:"" } when the cell has
// neither.
function parseArtistCell(raw){
  const text = String(raw || "").trim();
  const link = extractUrl(text);
  if (!text) return { name: "", link: "" };
  let name = link ? text.replace(link, " ") : text;
  name = name
    .replace(/\s+/g, " ")
    .replace(/^[\s,|•·;:()–—-]+/, "")
    .replace(/[\s,|•·;:()–—-]+$/, "")
    .trim();
  return { name, link };
}

function toStreamUrl(shareUrl){
  if (!shareUrl) return null;
  const m = shareUrl.match(/pillows\.su\/f\/([a-zA-Z0-9]+)/i);
  if (m) return `https://api.pillows.su/api/get/${m[1]}`;
  return shareUrl;
}

// Converts a Pillowcase share link (pillows.su/f/<id>) into its direct
// download endpoint (api.pillows.su/api/download/<id>) so the browser
// starts downloading the file immediately instead of opening the
// Pillowcase page. Links that don't match the share-link pattern (e.g.
// a Mega/MediaFire album link) are passed through unchanged.
function toDownloadUrl(shareUrl){
  if (!shareUrl) return null;
  const m = shareUrl.match(/pillows\.su\/f\/([a-zA-Z0-9]+)/i);
  if (m) return `https://api.pillows.su/api/download/${m[1]}`;
  return shareUrl;
}

/* Auto-detects a track's length straight off its audio file, for rows
   where the sheet has no length for that track (the old Track Length
   column is gone now). Uses a throwaway
   <audio> element with preload="metadata" (only fetches the file's
   header, not the whole file) and caches the result in localStorage so
   a given track is only ever probed once, even across reloads. A
   manually-typed length in the sheet always wins over this - it's only
   used to fill in the blanks. */
function getDurationCache(){
  try { return JSON.parse(localStorage.getItem('archiveDurations') || '{}'); }
  catch { return {}; }
}
function cacheDuration(playLink, seconds){
  try {
    const cache = getDurationCache();
    cache[playLink] = seconds;
    localStorage.setItem('archiveDurations', JSON.stringify(cache));
  } catch {}
}

/* Caches each artist's raw sheet rows (the array-of-arrays fetchSheetData()
   resolves with, before buildAlbumsFromRows() turns them into albums) so
   the NEXT page load can paint instantly from last time's data instead of
   sitting on a skeleton while every tab is re-fetched - see boot() and
   silentlyRefreshCache() near the bottom of this script. Keyed by CONFIG
   artist name (not sheetTab) so it lines up directly with DATA's keys.
   Wrapped in try/catch same as the duration cache above: if localStorage
   is unavailable (private browsing) or the sheet is too big for it, the
   site just skips the instant-repaint and falls back to loading live -
   nothing breaks either way. */
function getSheetRowsCache(){
  try { return JSON.parse(localStorage.getItem('archiveSheetCache') || '{}'); }
  catch { return {}; }
}
function cacheSheetRows(artistName, rows){
  try {
    const cache = getSheetRowsCache();
    cache[artistName] = rows;
    localStorage.setItem('archiveSheetCache', JSON.stringify(cache));
  } catch {}
}

function probeDuration(song, onDone){
  if (!song.playLink) return;
  const cached = getDurationCache()[song.playLink];
  if (cached !== undefined) { onDone(cached); return; }

  const probe = document.createElement('audio');
  probe.preload = 'metadata';
  const cleanup = () => { probe.removeAttribute('src'); probe.load(); };
  probe.addEventListener('loadedmetadata', () => {
    const secs = probe.duration;
    if (isFinite(secs) && secs > 0) {
      cacheDuration(song.playLink, secs);
      onDone(secs);
    }
    cleanup();
  }, { once: true });
  probe.addEventListener('error', cleanup, { once: true });
  probe.src = toStreamUrl(song.playLink);
}

function toSeconds(t){
  if (!t) return 0;
  const parts = String(t).split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  return parts.reduce((acc,val)=>acc*60+val, 0);
}
function formatSeconds(total){
  total = Math.max(0, Math.round(total));
  const h = Math.floor(total/3600), m = Math.floor((total%3600)/60), s = total%60;
  const mm = h > 0 ? String(m).padStart(2,'0') : m;
  const ss = String(s).padStart(2,'0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
// The album's RUNTIME field is spelled out instead of clock-style:
// "49 min 50 sec", and "1 hr 46 min" once it crosses the hour (past an
// hour the seconds are noise, so they're left off). Track lengths and the
// player bar keep the compact form from formatSeconds() - a seek bar
// reading "1 min 46 sec" would be worse, not better.
function formatRuntime(total){
  total = Math.max(0, Math.round(total));
  const h = Math.floor(total/3600), m = Math.floor((total%3600)/60), s = total%60;
  if (h > 0) return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
  if (m > 0) return s > 0 ? `${m} min ${s} sec` : `${m} min`;
  return `${s} sec`;
}

// Treats a song's file/release date as "new" if it parses to a real date
// within the last `maxDays` days — powers the NEW badge in the tracklist.
// Dates we can't parse (blank, "TBD", etc.) just don't get a badge.
function isRecentDate(dateStr, maxDays = 7){
  if (!dateStr) return false;
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return false;
  const diffDays = (Date.now() - parsed.getTime()) / 86400000;
  return diffDays >= 0 && diffDays <= maxDays;
}

/* ---------------- rendering ---------------- */

let DATA = {}; // { artistName: [albums] }

// Artist-level details that belong to the artist rather than to any one album
// on their tab, read from that tab's INFO ROW - a row with "Info" in the Era
// and Name columns, written the same way a section divider is. Rebuilt from
// scratch by buildAlbumsFromRows() on every load (live or cached), so the sheet
// stays the only source of truth. Shape: { artistName: { pfp: "https://…" } }
let ARTIST_INFO = {};

// Total count of edits pulled across every connected artist tab. Each
// song row counts once even if it's also cross-listed into another
// album via "Original Era" (those copies are flagged crossListed so
// they don't get double-counted).
function countAllEdits(){
  let total = 0;
  for (const artist of ARTISTS) {
    const albums = DATA[artist.name] || [];
    albums.forEach(album => {
      if (album.isDivider) return;
      total += album.songs.filter(s => !s.crossListed).length;
    });
  }
  return total;
}

// How many artists are actually on the site - the same filter the Artists tab
// lists by, so a tab with nothing behind it doesn't inflate the number.
function countAllArtists(){
  return ARTISTS.filter(a => (DATA[a.name] || []).some(album => !album.isDivider)).length;
}

function updateArtistCounter(){
  const numEl = el('artistCounterNum');
  if (!numEl) return;
  if (numEl.classList.contains('skel')) {
    numEl.classList.remove('skel');
    numEl.style.width = '';
    numEl.style.height = '';
  }
  numEl.textContent = countAllArtists().toLocaleString();
}

function updateEditCounter(){
  const numEl = el('editCounterNum');
  if (!numEl) return;
  if (numEl.classList.contains('skel')) {
    numEl.classList.remove('skel');
    numEl.style.width = '';
    numEl.style.height = '';
  }
  const target = countAllEdits();
  const startVal = parseInt(numEl.dataset.val || "0", 10) || 0;
  const duration = 650;
  const startTime = performance.now();
  function step(now){
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const val = Math.round(startVal + (target - startVal) * eased);
    numEl.textContent = val.toLocaleString();
    if (progress < 1) requestAnimationFrame(step);
    else { numEl.textContent = target.toLocaleString(); numEl.dataset.val = String(target); }
  }
  requestAnimationFrame(step);
}

// The quiet totals at the top-left of the Artists page: edits, then artists
// - the same two figures as the Info modal's counters, read from the same
// helpers so the two can never disagree. The markup is rebuilt with the
// grid in renderArtists(), which calls this right after; a background sheet
// refresh redraws that page and so refills them too.
function updateTopStats(){
  const editsEl = el('topStatEdits');
  const artistsEl = el('topStatArtists');
  if (editsEl) editsEl.textContent = countAllEdits().toLocaleString();
  if (artistsEl) artistsEl.textContent = countAllArtists().toLocaleString();
}

/* ---------------- deep linking (#artists, #Artist, #Artist/Section/Album) ----------------
   The URL hash mirrors whatever page is open — the artists tab, an artist
   page or an album — so copying the address bar always gets you (or whoever
   you send it to) straight there instead of landing on Home.

   Home deliberately has no link: it's what you land on when the hash names
   nothing, so "#" and a bare URL already mean Home. Everything else does:

     "#artists"                      the Artists tab
     "#Playboi-Carti"                the artist's page
     "#Playboi-Carti/Comps/Music"    one album, under a section
     "#Playboi-Carti/Music"          one album, under no section

   "#artists" is a reserved word, matched before the artist lookup: a sheet
   artist literally named "Artists" would have to be reached by an album
   link, which still resolves. The tab has to win that tie, or the tab's
   link would silently start opening somebody's page one day.

   After the tab, the artist comes first, because artist pages exist now.
   That ordering makes the links hierarchical: an album link is the artist
   link with the album (and, when it has one, the section) appended, so
   trimming the tail of a link walks you back up to the artist page.

   The middle part names the sheet divider the album sits under ("Comps",
   "Edits", ...) and is what tells apart a comp and an edit that share a
   title. It's left out for an album that isn't under one.

   Links written before this order changed were "#Section/Artist/Album",
   and before that they could name a song as a fourth part. Those keep
   working: findHashAlbum() tries the current reading first and then the
   older ones, and the address bar upgrades itself to the new shape once
   the page loads. (Song links themselves are long gone — a stray song part
   is simply ignored.)

   Each name is run through encodeURIComponent (so a literal
   "/", "-", "+", "#", etc. inside a name can never be mistaken for
   part of the URL syntax) — any real slash is re-escaped to "%2F" and
   any real hyphen to "%2D" so neither can collide with the
   substitutions below, and only THEN are the now-unambiguous escaped
   spaces ("%20") swapped for "-",
   purely so the URL reads as "Playboi-Carti" instead of
   "Playboi%20Carti" or "Playboi+Carti". Since a raw "-" only ever
   appears where we put one, and a real "/" or "-" in a name is always
   percent-escaped first, splitting on "/" stays unambiguous. */

function encodeHashPart(s){
  // Same trick as the hyphen below, now for the "/" separator: encodeURIComponent
  // leaves "/" untouched, but a "/" inside a NAME (an album titled "AC/DC" etc.)
  // must not read as part of the URL syntax — so escape any literal slash to
  // %2F BEFORE the space→"-" substitution runs. A raw "/" in the final hash
  // therefore only ever appears where we put one as a separator.
  return encodeURIComponent(s).replace(/-/g, '%2D').replace(/\//g, '%2F').replace(/%20/g, '-');
}
function decodeHashPart(s){
  return decodeURIComponent(s.replace(/-/g, '%20'));
}

// The hash segments that name a tab rather than a page. Kept lowercase and
// compared case-insensitively so "#Artists" works too. The dash in
// "all-releases" is decoded to a space on the way in, hence the transform
// when matching.
const ARTISTS_TAB_HASH = 'artists';
const RELEASES_TAB_HASH = 'all-releases';

function parseHashParams(){
  const raw = location.hash.replace(/^#/, '');
  if (!raw) return null;
  const parts = raw.split('/');
  try {
    // One part names one of the tabs or an artist page: "#artists",
    // "#all-releases", "#Playboi-Carti".
    if (parts.length === 1) {
      const artist = decodeHashPart(parts[0]);
      if (!artist) return null;
      const asked = artist.trim().toLowerCase();
      if (asked === ARTISTS_TAB_HASH) return { kind: 'tab', tab: 'artists' };
      if (asked === RELEASES_TAB_HASH.replace(/-/g, ' ')) return { kind: 'tab', tab: 'releases' };
      return { kind: 'artist', artist };
    }
    // Two or more parts name an album: artist, an optional section, album.
    // Anything past the album is ignored — that's the tail of an old
    // "#Artist/Album/Song" link.
    const first = decodeHashPart(parts[0]);
    const second = decodeHashPart(parts[1]);
    const third = parts.length >= 3 ? decodeHashPart(parts[2]) : null;
    if (!first || !second) return null;
    return {
      kind: 'album',
      artist: first,
      section: third ? second : null,
      album: third || second,
      // Readings from before the artist moved to the front, tried only when
      // the one above names an album that isn't there: "#Section/Artist/Album"
      // and the song-tailed "#Artist/Album/Song", which is shaped exactly like
      // it. The address bar upgrades itself once one of them resolves.
      legacy: third ? [
        { artist: second, album: third, section: first },
        { artist: first, album: second, section: null }
      ] : []
    };
  } catch (e) {
    // A hand-edited hash with a broken %-escape makes decodeURIComponent
    // throw — treat that as "no deep link" instead of breaking the page.
    return null;
  }
}

// Case-insensitive, trimmed artist lookup. The hash, and the link markup
// inside the page, both carry names as text, so neither should have to match
// the sheet's spelling byte-for-byte to resolve.
function findArtistByName(artistNameRaw){
  if (!artistNameRaw) return null;
  const key = String(artistNameRaw).trim().toLowerCase();
  if (!key) return null;
  return ARTISTS.find(a => a.name.trim().toLowerCase() === key) || null;
}

// Case-insensitive, trimmed lookup — the hash is user/URL-facing text,
// so it shouldn't have to match sheet names byte-for-byte to resolve.
//
// sectionRaw is optional. A comp and an edit can share a title, so when the
// link names a section ("Comps", "Edits", ...) that picks between albums
// with the same name. No section given — or none of the same-named albums
// sit under it any more (section renamed, album moved on the sheet) —
// falls back to the first album with that name, so a link never dead-ends.
function findAlbumByNames(artistNameRaw, albumNameRaw, sectionRaw){
  if (!artistNameRaw || !albumNameRaw) return null;
  const albumKey = albumNameRaw.trim().toLowerCase();
  const artist = findArtistByName(artistNameRaw);
  if (!artist) return null;
  const sameName = (DATA[artist.name] || []).filter(a => !a.isDivider && a.name.trim().toLowerCase() === albumKey);
  if (!sameName.length) return null;
  const sectionKey = (sectionRaw || "").trim().toLowerCase();
  const album = (sectionKey && sameName.find(a => (a.section || "").trim().toLowerCase() === sectionKey))
    || sameName[0];
  return { artistName: artist.name, album };
}

// Turns a parsed hash into an album. The current "#Artist/Section/Album"
// reading wins; if it names nothing that exists, the older readings are
// tried in turn — which is how a link written before artist pages existed
// still lands on the right album.
function findHashAlbum(hashParams){
  if (!hashParams || hashParams.kind !== 'album') return null;
  const tries = [
    { artist: hashParams.artist, album: hashParams.album, section: hashParams.section },
    ...(hashParams.legacy || [])
  ];
  for (const t of tries) {
    const hit = findAlbumByNames(t.artist, t.album, t.section);
    if (hit) return hit;
  }
  return null;
}

// Writes the current artist/album into the URL without adding a new
// browser-history entry per click (replaceState never fires
// 'hashchange' either, so this can't loop with the listener below) and
// without the page jumping/scrolling the way a plain `location.hash =`
// assignment can.
function updateUrlHash(artistName, albumName, sectionName){
  const parts = [encodeHashPart(artistName)];
  if (sectionName) parts.push(encodeHashPart(sectionName));
  parts.push(encodeHashPart(albumName));
  const newHash = '#' + parts.join('/');
  if (location.hash !== newHash) history.replaceState(null, '', newHash);
}

// The artist page's own link: just the artist, so trimming an album link's
// tail always lands here (see the deep-linking comment above).
function updateArtistHash(artistName){
  const newHash = '#' + encodeHashPart(artistName);
  if (location.hash !== newHash) history.replaceState(null, '', newHash);
}

// The Artists tab's own link. Home doesn't get one - it's the page the site
// falls back to when the hash says nothing - but the tab is worth being able
// to send to somebody, and this is what makes a reload come back to it.
function updateArtistsHash(){
  const newHash = '#' + ARTISTS_TAB_HASH;
  if (location.hash !== newHash) history.replaceState(null, '', newHash);
}

// The All Releases tab's own link, same idea as the Artists tab's.
function updateReleasesHash(){
  const newHash = '#' + RELEASES_TAB_HASH;
  if (location.hash !== newHash) history.replaceState(null, '', newHash);
}

// One clipboard path for every "Copy Link" item: same toasts, same fallback
// when the Clipboard API isn't available.
function copyLinkToClipboard(url){
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    showToast("Couldn't copy the link — clipboard access isn't available.");
    return;
  }
  navigator.clipboard.writeText(url).then(
    () => showToast("Link copied."),
    () => showToast("Couldn't copy the link.")
  );
}

// The same hash an album page writes when it's opened (see updateUrlHash),
// built standalone so copying never navigates away from where you are.
function buildAlbumLink(artistName, album){
  const parts = [encodeHashPart(artistName)];
  if (album.section) parts.push(encodeHashPart(album.section));
  parts.push(encodeHashPart(album.name));
  return `${location.origin}${location.pathname}#${parts.join('/')}`;
}

function copyAlbumLink(artistName, album){
  copyLinkToClipboard(buildAlbumLink(artistName, album));
}

// Reacts to the hash changing out from under the app — pasting a new
// #Artist or #Artist/Section/Album into the address bar while the page is
// already open, or using the browser's back/forward buttons after following
// a couple of links. Our own updateUrlHash() calls go through
// history.replaceState(), which never fires 'hashchange', so this can't
// end up fighting itself.
window.addEventListener('hashchange', () => {
  const hashParams = parseHashParams();
  // No hash (or one that can't be read) means no page is selected - which is
  // where the back button lands, since our own navigation replaces the entry
  // instead of stacking a new one. Home is the page that belongs there.
  if (!hashParams) { showHome(); return; }
  if (hashParams.kind === 'tab') { showTab(hashParams.tab); return; }
  if (hashParams.kind === 'artist') {
    const artist = findArtistByName(hashParams.artist);
    if (artist && artistAlbumCount(artist.name)) showArtist(artist.name);
    return;
  }
  const match = findHashAlbum(hashParams);
  if (match) selectAlbum(match.artistName, match.album);
});

// Which tab is open. An album page isn't a tab, so opening one clears the
// highlight instead of moving it.
let activeTabName = null;

// Whether landing on one of the drawer's tabs should pull the drawer open.
// False until boot() has painted: arriving on the site must not undo a drawer
// the visitor shut last time. True from then on, where the only thing left
// that can reach setActiveTab() is the visitor themselves.
let moreAutoOpen = false;

function setActiveTab(tab){
  activeTabName = tab || null;
  // A drawer can't hold the active row while it is shut, so navigating to one
  // of its tabs opens it - a link straight to #all-releases lands with the row
  // visible and marked. Kept out of the saved state: this is a side effect of
  // navigating, not a change of preference.
  const moreGroup = el('moreGroup');
  const inMoreDrawer = !!tab && !!moreGroup && !!moreGroup.querySelector(`[data-tab="${tab}"]`);
  if (inMoreDrawer && moreAutoOpen) setMoreExpanded(true, false);
  syncMoreToggleActive();
  document.querySelectorAll('#sidebarNav .nav-item').forEach(item => {
    const on = !!tab && item.dataset.tab === tab;
    item.classList.toggle('active', on);
    if (on) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  // The content swap that follows happens in the same task, so a microtask
  // lands after it: the bar can then tell whether the page it is sitting over
  // still has a banner behind it (see syncTopBarTint).
  queueMicrotask(syncTopBarTint);
}

/* ---------------- back / forward through visited pages ----------------
   The router writes every page into the URL with history.replaceState(), so
   the browser's own history has a single entry for the whole visit and its
   back button leaves the site. This is the app's own trail instead: every page
   a show* / selectAlbum call lands on is recorded as one entry, and the two
   arrows in the sidebar header walk that list. An entry keeps what the router
   needs to replay the page - the same names a hash carries - and a visit that
   resolves to the page already on screen (Home while on Home, the same album
   again) is not recorded twice. Going back and then opening something new
   drops the forward entries, the way a browser does. */
const NAV_HISTORY_LIMIT = 100;
const navHistory = [];
let navHistoryIndex = -1;
let navReplaying = false;

function navEntryKey(entry){
  if (entry.type === 'home') return 'home';
  if (entry.type === 'artists') return 'artists';
  if (entry.type === 'releases') return 'releases';
  if (entry.type === 'artist') return `artist:${(entry.artist || '').toLowerCase()}`;
  return `album:${(entry.artist || '').toLowerCase()}|${(entry.section || '').toLowerCase()}|${(entry.album || '').toLowerCase()}`;
}

function syncNavHistoryButtons(){
  const back = el('navBackBtn');
  const fwd = el('navFwdBtn');
  if (back) back.disabled = navHistoryIndex <= 0;
  if (fwd) fwd.disabled = navHistoryIndex >= navHistory.length - 1;
}

// Called at the end of every show* / selectAlbum. A replay (back/forward)
// already moved the pointer and must not push a second copy of the page.
function recordVisit(entry){
  if (navReplaying) { syncNavHistoryButtons(); return; }
  const key = navEntryKey(entry);
  const current = navHistory[navHistoryIndex];
  if (current && current.key === key) { syncNavHistoryButtons(); return; }
  if (navHistoryIndex < navHistory.length - 1) navHistory.splice(navHistoryIndex + 1);
  navHistory.push({ ...entry, key });
  if (navHistory.length > NAV_HISTORY_LIMIT) navHistory.shift();
  navHistoryIndex = navHistory.length - 1;
  syncNavHistoryButtons();
}

function goNavHistory(delta){
  const target = navHistoryIndex + delta;
  if (target < 0 || target >= navHistory.length) return;
  const entry = navHistory[target];
  navHistoryIndex = target;
  navReplaying = true;
  try {
    if (entry.type === 'home') showHome();
    else if (entry.type === 'artists') showArtists();
    else if (entry.type === 'releases') showReleases();
    else if (entry.type === 'artist') {
      const artist = findArtistByName(entry.artist);
      if (artist && artistAlbumCount(artist.name)) showArtist(artist.name);
      else showHome();
    } else if (entry.type === 'album') {
      const hit = findAlbumByNames(entry.artist, entry.album, entry.section);
      if (hit) selectAlbum(hit.artistName, hit.album);
      else showHome();
    }
  } finally {
    navReplaying = false;
  }
  syncNavHistoryButtons();
}

el('navBackBtn').addEventListener('click', () => goNavHistory(-1));
el('navFwdBtn').addEventListener('click', () => goNavHistory(1));

// The Home tab: three shelves - artists, comps, edits - rebuilt (and
// re-shuffled) on every visit. No album is selected, the address bar drops
// its album link (so a reload comes back to Home instead of re-opening that
// album), and Home reads as the active tab.
function showHome(){
  selectedArtistPage = null;
  selectedArtistName = null;
  selectedAlbumName = null;
  selectedAlbumSection = null;
  displayedAlbumSongs = null;
  setActiveTab('home');
  renderHome();
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  sizeHomeRows();
  if (isDrawerLayout()) closeSidebar();
  recordVisit({ type: 'home' });
}

// One artist's page: who they are at the top, then their catalogue split by
// the sheet's own dividers - plain albums first, then one block per divider
// ("Comps", "Edits", ...) so an edit never has to be told from a comp by the
// caption alone. The artist page isn't a tab either, so the nav highlight
// clears the same way it does for an album.
//
// The background sheet refresh doesn't come through here: it calls
// renderArtistPage() itself so the page keeps the user's scroll position.
function showArtist(artistName){
  selectedArtistPage = artistName;
  selectedArtistName = null;
  selectedAlbumName = null;
  selectedAlbumSection = null;
  displayedAlbumSongs = null;
  setActiveTab(null);
  renderArtistPage(artistName);
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  updateArtistHash(artistName);
  if (isDrawerLayout()) closeSidebar();
  recordVisit({ type: 'artist', artist: artistName });
}

// The Artists tab: every artist with something on the sheet, in a grid that
// wraps instead of scrolling sideways, busiest first. No headline - the tab
// name in the sidebar already says what it is. Unlike Home it keeps a hash,
// so the tab can be linked to and a reload comes back to it.
function showArtists(){
  selectedArtistPage = null;
  selectedArtistName = null;
  selectedAlbumName = null;
  selectedAlbumSection = null;
  displayedAlbumSongs = null;
  setActiveTab('artists');
  renderArtists();
  updateArtistsHash();
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  if (isDrawerLayout()) closeSidebar();
  recordVisit({ type: 'artists' });
}

// The All Releases tab: every album, comp and edit on the sheet, grouped by
// artist A to Z. Keeps a hash like the Artists tab so it can be linked to and
// a reload comes back to it.
function showReleases(){
  selectedArtistPage = null;
  selectedArtistName = null;
  selectedAlbumName = null;
  selectedAlbumSection = null;
  displayedAlbumSongs = null;
  setActiveTab('releases');
  renderReleases();
  updateReleasesHash();
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  if (isDrawerLayout()) closeSidebar();
  recordVisit({ type: 'releases' });
}

/* ---------- marked songs (the Home Highlights shelf) ---------- */

// Everything marked for one tab, in the order it should be read: by song name,
// with the artist breaking ties. Cross-listed copies collapse onto the song
// they came from - a track filed on three albums is one song, and the row
// should show the album it actually lives on, which is where the star was
// typed. The native row wins over any copy of itself; a copy that is the only
// marked occurrence (its own name was overridden to carry the emoji) is kept.
function collectionEntries(marker){
  const byOrigin = new Map();
  ARTISTS.forEach(a => {
    (DATA[a.name] || []).forEach(album => {
      if (album.isDivider) return;
      album.songs.forEach((song, idx) => {
        if (songMarker(song.name) !== marker) return;
        const originArtist = (song.crossListed && song.fromArtist) || a.name;
        const originAlbum = (song.crossListed && song.fromAlbum) || album.name;
        const key = `${originArtist}||${originAlbum}||${stripLeadingEmoji(song.name)}`.toLowerCase();
        const prev = byOrigin.get(key);
        if (!prev || (prev.song.crossListed && !song.crossListed)) {
          byOrigin.set(key, { song, idx, album, artistName: a.name });
        }
      });
    });
  });
  return Array.from(byOrigin.values()).sort((x, y) =>
    stripLeadingEmoji(x.song.name).localeCompare(stripLeadingEmoji(y.song.name), undefined, { sensitivity: 'base' })
    || x.artistName.localeCompare(y.artistName));
}

// Whether playback is currently a "Play Random" run — see playRandomSong().
// Session-only, like the shuffle and repeat switches: a reload starts a fresh
// mode rather than restoring one from a previous visit.
//
// Deliberately invisible: the sidebar row has no lit state, no dot and no
// pressed attribute, so pressing it reads as "start this track" rather than
// "switch a mode on". The only thing that shows a run is running is the music.
let randomPlayback = false;

// The run's own trail: every track it has played, oldest first, and which of
// them is playing now. Prev and next walk this instead of the album the track
// happens to belong to - in a run that ignores albums, "the previous track" can
// only mean the one that was playing before this one. playSongAt() drops the
// mode but leaves the trail alone, so a queue detour can hand the run back with
// its way back intact; a run that starts from cold throws the trail away on its
// first draw (see playRandomSong).
let randomHistory = [];
let randomPos = -1;

// Every data-tab in the sidebar, in one place.
function showTab(tabId){
  if (!tabId || tabId === 'home') { showHome(); return; }
  if (tabId === 'artists') { showArtists(); return; }
  if (tabId === 'releases') { showReleases(); return; }
}
/* ---------- home ---------- */

// Fisher-Yates over a copy, so the sheet's own ordering is never touched.
function shuffled(list){
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const swap = out[i]; out[i] = out[j]; out[j] = swap;
  }
  return out;
}

// The shelves lead with whoever holds the most edits, but they still have to
// look different on every visit, so this is neither a sort nor a plain
// shuffle: the row is filled one slot at a time from a *window* over the edit
// ranking. The first card is drawn from the best tenth or so of the pool; the
// window then widens as the row fills, so the front of the shelf is always
// the heavy hitters while the tail can still reach a deep cut. Measured over
// 500 draws on the live sheet: the average rank climbs from 1 at the front of
// the Artists shelf to 14 at the end, and from 4 to 29 across Edits.
const HOME_LEAD_WINDOW = 0.12;
const HOME_TAIL_WINDOW = 0.50;
function homeOrdered(list, editsOf, limit){
  // Sorting a shuffled copy keeps the tie-break random: plenty of albums on
  // this sheet hold the same number of edits, and a stable sort would
  // otherwise always put the same one of them first.
  const pool = shuffled(list).sort((a, b) => editsOf(b) - editsOf(a));
  const out = [];
  while (out.length < limit && pool.length) {
    const progress = out.length / Math.max(1, limit - 1);
    const share = HOME_LEAD_WINDOW + (HOME_TAIL_WINDOW - HOME_LEAD_WINDOW) * progress;
    const size = Math.max(1, Math.min(pool.length, Math.round(pool.length * share)));
    out.push(pool.splice(Math.floor(Math.random() * size), 1)[0]);
  }
  return out;
}

// "Edits" for an album means its own tracks - the same count the album page
// prints, with the cross-listed copies left out (they're duplicates of a
// song that already lives on another album, exactly as artistEditCount()
// treats them).
function albumEditCount(album){
  return album.songs.filter(s => !s.crossListed).length;
}

// Every non-divider album filed under one of the sheet's dividers, paired
// with the artist tab it came from - the comps and edits shelves mix artists,
// so a card needs both to open the right album.
function albumsInSection(sectionName){
  const want = sectionName.trim().toLowerCase();
  const out = [];
  for (const artistName of Object.keys(DATA)) {
    for (const album of DATA[artistName] || []) {
      if (album.isDivider) continue;
      if ((album.section || "").trim().toLowerCase() !== want) continue;
      out.push({ artistName, album });
    }
  }
  return out;
}

// The three lists the markup on screen was built from, so a click can be
// resolved by row + index instead of round-tripping names through data
// attributes.
let homeRows = null;
// One entry per scrollable row on screen right now - the Home shelves, or an
// album page's "More from" row - so a resize (which changes how far a row can
// travel) can refresh which arrows are live. Rebuilt by every render that puts
// rows on screen; an entry whose row has since been replaced is skipped rather
// than removed (see the isConnected guard in wireRowNav).
let rowNavSyncs = [];

const CHEVRON_LEFT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m15 18-6-6 6-6"></path></svg>`;
const CHEVRON_RIGHT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"></path></svg>`;

// The badge parked on a card's cover. One disc for both states, so only the
// glyph inside it changes - the play triangle, or two bars once that card is
// the thing playing. Drawn as a solid disc plus a black glyph rather than the
// player bar's knocked-out version: there the arrow is a hole, so it showed
// whatever cover was behind it. The glyphs themselves are the bar's own - the
// triangle is the same path, and the pause bars are PAUSE_BARS, the very path
// the bar knocks out of its disc, so the two states match it exactly. data-tip
// keeps the "what does this do" line so syncCardPlayBadges() can put it back
// after a spell as a pause button.
const CARD_DISC = '<path d="M2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12Z" fill="currentColor"></path>';
const CARD_GLYPH = {
  play: '<path d="M15.5963 10.3318C16.8872 11.0694 16.8872 12.9307 15.5963 13.6683L11.154 16.2068C9.9715 16.8825 8.5002 16.0287 8.5002 14.6667L8.5002 9.33339C8.5002 7.97146 9.9715 7.11762 11.154 7.79333L15.5963 10.3318Z" fill="#111111"></path>',
  pause: `<path d="${PAUSE_BARS}" fill="#111111"></path>`
};

function cardBadgeSvg(state){
  return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${CARD_DISC}${CARD_GLYPH[state] || CARD_GLYPH.play}</svg>`;
}

function playBadge(title){
  const tip = title ? ` data-tip="${esc(title)}" title="${esc(title)}"` : "";
  return `<span class="home-card-play" data-state="play"${tip} aria-hidden="true">${cardBadgeSvg('play')}</span>`;
}

// The artist name in a card's caption, as a link to their page.
//
// It reuses the page-wide [data-artist] handler that the player bar's credit
// line and the album pages' ARTIST: line already go through, so the click
// lands in the same place without a second navigation path to keep in step.
// It carries no role/tabindex, unlike those two, because it sits inside the
// card's own <button> - a focusable element inside a button is neither valid
// markup nor a useful extra tab stop (the card has to stay one control).
// Pointer and touch get the shortcut; the keyboard reaches the same page from
// the ARTIST: link on any album.
function artistLinkHtml(name){
  const label = String(name || "").trim();
  if (!label) return "";
  return `<span class="home-card-artist" data-artist="${esc(label)}" title="Open ${esc(label)}">${esc(label)}</span>`;
}

function homeAlbumCardHtml(rowKey, idx, artistName, album){
  const coverUrl = (album.cover || "").trim();
  // Same cover test and inline fallback as the album page's "more from"
  // row: a dead or missing link swaps itself for the NO COVER plate rather
  // than leaving a broken-image icon.
  const coverHtml = /^https?:\/\//i.test(coverUrl)
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;home-card-fallback&quot;>NO COVER</div>'">`
    : `<div class="home-card-fallback">NO COVER</div>`;
  const n = album.songs.length;
  return `
    <button class="home-card" type="button" data-row="${rowKey}" data-idx="${idx}" title="${esc(album.name)}">
      <div class="home-card-art">${coverHtml}${playBadge("Play this album")}</div>
      <div class="home-card-name">${esc(album.name)}</div>
      <div class="home-card-meta">${artistLinkHtml(artistName)} • ${n} Song${n === 1 ? "" : "s"}</div>
    </button>`;
}

// How long ago a file date was, in the words the shelf wants. The window is a
// week, so there is no need for weeks or months here.
function addedAgo(dateStr){
  const then = new Date(dateStr).getTime();
  if (isNaN(then)) return "";
  const days = Math.floor((Date.now() - then) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} Days ago`;
}

// The New shelf's card. Same shell as an album card, but it stands for one
// track: the cover is the album's, the caption is the song, and the meta line
// says who it is by and when it landed. `tag` replaces that second half with a
// fixed word - the marked shelf prints the collection there, because a file
// date says nothing about why the track is on that row.
function homeSongCardHtml(rowKey, idx, track, tag){
  const coverUrl = (track.album.cover || "").trim();
  const coverHtml = /^https?:\/\//i.test(coverUrl)
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;home-card-fallback&quot;>NO COVER</div>'">`
    : `<div class="home-card-fallback">NO COVER</div>`;
  const name = plainSongName(track.song.name);
  const by = songArtistName(track.song, track.artistName);
  return `
    <button class="home-card" type="button" data-row="${rowKey}" data-idx="${idx}" title="${esc(name)}">
      <div class="home-card-art">${coverHtml}${playBadge("Play this song")}</div>
      <div class="home-card-name">${esc(name)}</div>
      <div class="home-card-meta">${artistLinkHtml(by)} • ${esc(tag || addedAgo(track.song.releaseDate))}</div>
    </button>`;
}

function artistAlbumCount(artistName){
  return (DATA[artistName] || []).filter(a => !a.isDivider).length;
}

function artistEditCount(artistName){
  // Same rule the sidebar's EDITS counter uses: every track on the artist's
  // non-divider albums, minus the cross-listed copies (those are duplicates
  // of a song that already lives on another album). Counting albums here was
  // wrong - an artist with one 200-track comp has 200 edits, not 1.
  let total = 0;
  for (const album of DATA[artistName] || []) {
    if (album.isDivider) continue;
    total += album.songs.filter(s => !s.crossListed).length;
  }
  return total;
}

// One artist card, shared by the Home shelf and the Artists tab. rowKey is
// only set on the Home shelves, where the click handler resolves a card by
// row + index; the tab has its own handler and just needs the index.
function artistCardHtml(artistName, metaText, rowKey, idx){
  // The circle starts as the colour + initial fallback and gets the real
  // picture painted over it by applyArtistAvatar() once the cards are in the
  // document.
  return `
    <button class="home-card" type="button"${rowKey ? ` data-row="${rowKey}"` : ""} data-idx="${idx}" title="${esc(artistName)}">
      <div class="home-card-art home-artist-art"><div class="home-card-avatar"></div>${playBadge("Play a random song")}</div>
      <div class="home-card-name">${esc(artistName)}</div>
      <div class="home-card-meta">${esc(metaText)}</div>
    </button>`;
}

function artistReleasesText(artistName){
  const n = artistAlbumCount(artistName);
  return `${n} Release${n === 1 ? "" : "s"}`;
}

function homeRowHtml(rowKey, title, cardsHtml, emptyText){
  return `
    <section class="home-row home-row-${rowKey}">
      <div class="home-row-head">
        <h2 class="home-row-title">${esc(title)}</h2>
        ${cardsHtml ? `
        <div class="home-row-nav">
          <button type="button" class="row-nav-btn" data-dir="-1" aria-label="Scroll ${esc(title)} left">${CHEVRON_LEFT}</button>
          <button type="button" class="row-nav-btn" data-dir="1" aria-label="Scroll ${esc(title)} right">${CHEVRON_RIGHT}</button>
        </div>` : ""}
      </div>
      ${cardsHtml
        ? `<div class="home-row-scroller">${cardsHtml}</div>`
        : `<div class="home-row-empty">${esc(emptyText)}</div>`}
    </section>`;
}

// The two marked collections as one shelf. There is no ranking inside either
// list to preserve - each has its own alphabetical page - so every visit
// shuffles both and then walks the slots flipping a weighted coin: Best Of
// starts with the better odds and they even out towards the end, so a star
// tends to lead the row without the sparkles ever being shut out. A coin per
// slot rather than a biased sort keeps the two lists interleaved instead of
// letting one pile up at the front.
const BEST_SPECIAL_LEAD = 0.66;   // odds the first card is a Best Of track
const BEST_SPECIAL_TAIL = 0.34;   // ...and the last
function bestSpecialTracks(limit){
  const queues = {
    best: shuffled(collectionEntries('best')),
    special: shuffled(collectionEntries('special'))
  };
  const out = [];
  while (out.length < limit && (queues.best.length || queues.special.length)) {
    const progress = out.length / Math.max(1, limit - 1);
    const pBest = BEST_SPECIAL_LEAD + (BEST_SPECIAL_TAIL - BEST_SPECIAL_LEAD) * progress;
    const first = Math.random() < pBest ? 'best' : 'special';
    const second = first === 'best' ? 'special' : 'best';
    const which = queues[first].length ? first : (queues[second].length ? second : null);
    if (!which) break;
    const entry = queues[which].splice(Math.floor(Math.random() * queues[which].length), 1)[0];
    entry.kind = which;
    out.push(entry);
  }
  return out;
}

// A shelf is a sampler, not the whole catalogue: ten cards is enough to see
// what's in the row and scroll a little, and short enough that each visit to
// Home shows a different slice of a big sheet.
const HOME_ROW_LIMIT = 14;

function renderHome(){
  // An artist tab with no albums left on it would be a dead card, so those
  // are dropped before the weighting.
  const artists = homeOrdered(
    ARTISTS.filter(a => (DATA[a.name] || []).some(al => !al.isDivider)),
    a => artistEditCount(a.name),
    HOME_ROW_LIMIT
  );
  // Comps are not ranked at all: a plain shuffle, so which comps lead changes
  // every visit instead of the ones with the most tracks always sitting first.
  const comps = shuffled(albumsInSection("Comps")).slice(0, HOME_ROW_LIMIT);
  const edits = homeOrdered(albumsInSection("Edits"), it => albumEditCount(it.album), HOME_ROW_LIMIT);
  // The New shelf is a straight chronological cut, not a draw: "new" is a
  // fact about the sheet, and shuffling it would make the row lie about what
  // landed when. An empty month drops the whole shelf rather than leaving a
  // title with nothing under it.
  const fresh = recentlyAddedTracks();
  const marked = bestSpecialTracks(HOME_ROW_LIMIT);
  homeRows = { artists, comps, edits, new: fresh, marked };

  el('content').innerHTML = `<div class="home" id="homeView">
    ${homeRowHtml("artists", "Artists",
      artists.map((a, i) => artistCardHtml(a.name, artistReleasesText(a.name), "artists", i)).join(""),
      "No artists on the sheet yet.")}
    ${homeRowHtml("comps", "Comps",
      comps.map((it, i) => homeAlbumCardHtml("comps", i, it.artistName, it.album)).join(""),
      "No comps on the sheet yet.")}
    ${homeRowHtml("edits", "Edits",
      edits.map((it, i) => homeAlbumCardHtml("edits", i, it.artistName, it.album)).join(""),
      "No edits on the sheet yet.")}
    ${fresh.length ? homeRowHtml("new", "New",
      fresh.slice(0, HOME_ROW_LIMIT).map((t, i) => homeSongCardHtml("new", i, t)).join(""),
      "Nothing new this month.") : ""}
    ${marked.length ? homeRowHtml("marked", "Highlights",
      marked.map((t, i) => homeSongCardHtml("marked", i, t, t.kind === "best" ? "Best Of" : "Special")).join(""),
      "No marked songs yet.") : ""}
  </div>`;

  const homeEl = el('homeView');

  // Each card keeps a reference to what it stands for, so the badge can tell
  // whether it's the card that's playing without re-resolving the row.
  homeEl.querySelectorAll('.home-card').forEach(card => {
    const item = homeRows[card.dataset.row] && homeRows[card.dataset.row][parseInt(card.dataset.idx, 10)];
    if (!item) return;
    if (card.dataset.row === 'artists') card._playArtist = item.name;
    // A track card (New, or the marked shelf) stands for a single song out of
    // an album, so it holds both halves: the songs array is what the player
    // bar says is loaded, and the row index is what keeps the badge off its
    // siblings on the shelf.
    else if (card.dataset.row === 'new' || card.dataset.row === 'marked') card._playSong = { album: item.album, idx: item.idx };
    else card._playAlbum = item.album;
  });

  homeEl.querySelectorAll('.home-card-avatar').forEach(avatarEl => {
    const card = avatarEl.closest('.home-card');
    const item = homeRows.artists[parseInt(card.dataset.idx, 10)];
    if (item) applyArtistAvatar(avatarEl, item.name);
  });

  // One delegated handler for all the shelves. Artist cards go through
  // goToArtist(), which is the single place that knows artist pages aren't
  // built yet - so these report the same thing the player bar's credit link
  // does, and start working the day that page exists.
  //
  // Album cards re-resolve against DATA rather than opening the object they
  // were built from: a background sheet refresh can delete or move an album
  // while Home is on screen, and this way the click either opens the album as
  // it is now or says it's gone, instead of rendering a stale snapshot.
  homeEl.addEventListener('click', (e) => {
    // An artist name in a caption is its own link. The page-wide [data-artist]
    // handler lives on document, so it runs after this one - without this the
    // card underneath would open its album on the same click.
    if (e.target.closest('[data-artist]')) return;
    const card = e.target.closest('.home-card');
    if (!card) return;
    const list = homeRows[card.dataset.row];
    const item = list && list[parseInt(card.dataset.idx, 10)];
    if (!item) return;
    // The play badge is its own control here: it starts a track and stays on
    // Home, or toggles playback when this is already the card that's loaded.
    // Only the badge takes this path - the rest of the card still navigates.
    if (e.target.closest('.home-card-play')) {
      if (!toggleCardPlayback(card)) playFromHomeCard(card.dataset.row, item);
      return;
    }
    if (card.dataset.row === 'artists') { goToArtist(item.name); return; }
    // A track card (New, and the marked shelf) is not a play button: it opens
    // the album its song lives on, the same as an album card. Only the badge
    // starts the track on its own, which is the path above.
    const match = findAlbumByNames(item.artistName, item.album.name, item.album.section);
    if (!match) { showToast("That album isn't on the sheet anymore."); return; }
    selectAlbum(match.artistName, match.album);
  });

  // The < > pair beside each title. Same helper the album page's "More from"
  // row uses, so both rows scroll identically.
  rowNavSyncs = [];
  wireRowNav(homeEl);

  syncCardPlayBadges();
}

// The Artists tab's grid. Same cards as the Home shelf, but they wrap onto as
// many rows as they need, and the order is fixed rather than shuffled: the
// artist with the most edits first, then the most releases, then by name, so
// the page reads as a ranking instead of a shuffle.
function renderArtists(){
  const list = ARTISTS
    .filter(a => artistAlbumCount(a.name) > 0)
    .map(a => ({ name: a.name, releases: artistAlbumCount(a.name), edits: artistEditCount(a.name) }))
    .sort((x, y) => (y.edits - x.edits) || (y.releases - x.releases) || x.name.localeCompare(y.name));

  el('content').innerHTML = `<div class="artists-page" id="artistsView">
    <!-- Sheet totals for this tab only: labels first, then the figures.
         They live in the page (not the sticky search wrap) so they sit at
         the page's left gutter and scroll away with the grid; CSS pins them
         to the search pill's row (see .artists-stats). -->
    <div class="artists-stats" id="topStats" aria-label="Sheet totals">
      <span class="artists-stat"><span class="artists-stat-label">Edits</span> <span class="artists-stat-value" id="topStatEdits">—</span></span>
      <span class="artists-stat-sep" aria-hidden="true"></span>
      <span class="artists-stat"><span class="artists-stat-label">Artists</span> <span class="artists-stat-value" id="topStatArtists">—</span></span>
    </div>
    <div class="artists-grid">
      ${list.map((a, i) => artistCardHtml(
        a.name,
        `${a.releases} Release${a.releases === 1 ? "" : "s"} • ${a.edits} Edit${a.edits === 1 ? "" : "s"}`,
        null,
        i
      )).join("")}
    </div>
  </div>`;

  // The totals are built with the grid, so they are filled with it.
  updateTopStats();

  const pageEl = el('artistsView');

  pageEl.querySelectorAll('.home-card').forEach(card => {
    const item = list[parseInt(card.dataset.idx, 10)];
    if (item) card._playArtist = item.name;
  });

  pageEl.querySelectorAll('.home-card-avatar').forEach(avatarEl => {
    const card = avatarEl.closest('.home-card');
    const item = list[parseInt(card.dataset.idx, 10)];
    if (item) applyArtistAvatar(avatarEl, item.name);
  });

  pageEl.addEventListener('click', (e) => {
    const card = e.target.closest('.home-card');
    if (!card) return;
    const item = list[parseInt(card.dataset.idx, 10)];
    if (!item) return;
    // Same split as the Home shelf: the badge plays, the card opens the page.
    if (e.target.closest('.home-card-play')) {
      if (!toggleCardPlayback(card)) playRandomArtistTrack(item.name);
      return;
    }
    goToArtist(item.name);
  });

  syncCardPlayBadges();
}

/* ---------- All Releases: every album, comp and edit, one flat grid ---------- */

// The page's cards, in render order, for the same reason artistPageCards
// exists: a click is resolved by index, and the entry carries the artist the
// album is filed under so opening it goes through the right tab.
let releasePageCards = [];

// Every album, comp and edit on the sheet as one list: artist A to Z, then
// album name A to Z inside each artist. No headings between artists - the
// artist rides on the card caption like it does on Home, and the list is
// simply ordered so the whole catalogue reads as one run. Leading emoji are
// ignored when comparing, the same way the sheet's own album sort treats them.
function releasesAlphabetical(){
  const byName = (x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' });
  const out = [];
  ARTISTS.forEach(a => {
    (DATA[a.name] || [])
      .filter(al => !al.isDivider)
      .forEach(album => out.push({ artistName: a.name, album }));
  });
  // One comparator does both keys: artist first, then album name, with the
  // section as the last tie-break so a comp and an album sharing a title
  // keep a fixed order.
  return out.sort((x, y) => byName(x.artistName, y.artistName)
    || byName(stripLeadingEmoji(x.album.name), stripLeadingEmoji(y.album.name))
    || byName(x.album.section || "", y.album.section || ""));
}

// One album card for this page. Same shell and caption as a Home album card -
// artist link, then the count - because with no headings the artist has to be
// on the card itself.
function releaseCardHtml(idx, entry){
  const album = entry.album;
  const coverUrl = (album.cover || "").trim();
  const coverHtml = /^https?:\/\//i.test(coverUrl)
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;home-card-fallback&quot;>NO COVER</div>'">`
    : `<div class="home-card-fallback">NO COVER</div>`;
  // The caption names the artist and then what kind of release it is - the
  // sheet's divider name ("Comps", "Edits", ...) where there is one, and the
  // song count only for a plain album under no divider.
  const section = (album.section || "").trim();
  const n = album.songs.length;
  const kindText = section || `${n} Song${n === 1 ? "" : "s"}`;
  return `
    <button class="home-card" type="button" data-idx="${idx}" title="${esc(album.name)}">
      <div class="home-card-art">${coverHtml}${playBadge("Play this album")}</div>
      <div class="home-card-name">${esc(album.name)}</div>
      <div class="home-card-meta">${artistLinkHtml(entry.artistName)} • ${esc(kindText)}</div>
    </button>`;
}

function renderReleases(){
  releasePageCards = releasesAlphabetical();

  const cardsHtml = releasePageCards.map((entry, i) => releaseCardHtml(i, entry)).join("");

  el('content').innerHTML = `<div class="releases-page" id="releasesView">
    ${cardsHtml ? `<div class="releases-grid">${cardsHtml}</div>` : `<div class="releases-empty">Nothing on the sheet yet.</div>`}
  </div>`;

  const pageEl = el('releasesView');

  // What each card stands for, so its badge knows whether it's the one loaded.
  pageEl.querySelectorAll('.home-card').forEach(card => {
    const entry = releasePageCards[parseInt(card.dataset.idx, 10)];
    if (entry) card._playAlbum = entry.album;
  });

  pageEl.addEventListener('click', (e) => {
    // The artist name in a caption is a link to that artist's page; the
    // page-wide [data-artist] handler owns it, and this closer one has to
    // stand aside so the card underneath doesn't open its album as well.
    if (e.target.closest('[data-artist]')) return;
    const card = e.target.closest('.home-card');
    if (!card) return;
    const entry = releasePageCards[parseInt(card.dataset.idx, 10)];
    if (!entry) return;
    // Re-resolve against DATA, the same way every other card does, so a
    // background refresh can't leave a click opening a stale snapshot.
    const match = findAlbumByNames(entry.artistName, entry.album.name, entry.album.section);
    if (!match) { showToast("That album isn't on the sheet anymore."); return; }
    if (e.target.closest('.home-card-play')) {
      if (!toggleCardPlayback(card)) playAlbumFirstTrack(match.artistName, match.album);
      return;
    }
    selectAlbum(match.artistName, match.album);
  });

  syncCardPlayBadges();
}

// The cards the artist page is currently showing, in render order, so a click
// can be resolved by index the way the Home shelves' clicks are. Each entry
// carries the artist the album is filed under as well as the album itself:
// the "Featured On" block lists other people's albums, and opening one has to
// go through its owner's tab.
let artistPageCards = [];

// An album card for the artist page. Same shell as the Home shelf's, minus the
// artist name under the title - every card in the artist's own blocks belongs
// to the same artist, so the line carries the track count instead. The
// "Featured On" block is the exception, and passes an owner: those albums are
// somebody else's, so the caption names them, as a link to their page the way
// the Home cards do.
function artistPageCardHtml(idx, album, ownerArtist){
  const coverUrl = (album.cover || "").trim();
  const coverHtml = /^https?:\/\//i.test(coverUrl)
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;home-card-fallback&quot;>NO COVER</div>'">`
    : `<div class="home-card-fallback">NO COVER</div>`;
  const n = album.songs.length;
  const ownerHtml = ownerArtist ? artistLinkHtml(ownerArtist) + " • " : "";
  return `
    <button class="home-card" type="button" data-idx="${idx}" title="${esc(album.name)}">
      <div class="home-card-art">${coverHtml}${playBadge("Play this album")}</div>
      <div class="home-card-name">${esc(album.name)}</div>
      <div class="home-card-meta">${ownerHtml}${n} Song${n === 1 ? "" : "s"}</div>
    </button>`;
}

/* ---------------- artist page: one-row clamp + "Show All" ----------------
   A block holding more albums than fit across shows only its first row; the
   button in the section head reveals the rest. A wrapping grid has no "one
   row" switch, so the cut is made by hiding the cards after the first row -
   which means the row has to be counted from the laid-out grid rather than
   assumed from a fixed column number. */
function artistGridColumns(grid){
  const cards = Array.from(grid.children);
  if (!cards.length) return 0;
  const firstTop = Math.round(cards[0].getBoundingClientRect().top);
  let cols = 0;
  for (const card of cards) {
    if (Math.round(card.getBoundingClientRect().top) !== firstTop) break;
    cols++;
  }
  return cols;
}

function syncArtistSection(section){
  const grid = section.querySelector('.artist-album-grid');
  const btn = section.querySelector('.artist-showall');
  if (!grid) return;
  const cards = Array.from(grid.children);

  // Unhide everything first: the column count has to be read off the full
  // block. Nothing paints in between, so this never flashes the expanded row.
  for (const card of cards) card.hidden = false;
  const cols = artistGridColumns(grid);
  const overflows = cols > 0 && cards.length > cols;

  if (btn) btn.hidden = !overflows;
  if (!overflows) return;

  const collapsed = section.dataset.collapsed === '1';
  if (btn) {
    btn.textContent = collapsed ? 'Show All' : 'Show Less';
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    btn.setAttribute('aria-label', collapsed
      ? `Show all ${cards.length} albums`
      : 'Show fewer albums');
  }
  if (!collapsed) return;
  cards.forEach((card, i) => { if (i >= cols) card.hidden = true; });
}

function syncArtistSections(){
  const page = el('artistView');
  if (!page) return;
  page.querySelectorAll('.artist-section').forEach(syncArtistSection);
}

/* "Featured On": every album on somebody else's tab that this artist turns up
   on. Two different things put them there, and an album needs only one:

   1. One of their own songs was filed here. A song reaches another tab through
      its "Original Era" cell, and the copy that lands there remembers where it
      came from (fromArtist / fromAlbum), so a copy whose fromArtist is this
      artist is one of theirs sitting on that album.

   2. They are credited in a row's Feature(s) cell. That is what "featured"
      actually means, and on its own it covers the artists who own no album
      anywhere else - Future is on eight rows across other tabs and would
      otherwise get no block at all. The names are matched with
      splitFeatureCredits(), the same matcher that makes those names clickable
      in a tracklist, so "Tyler, The Creator" stays one name and a name only
      counts when it is a whole word.

   Copies naming the album's own tab are that tab's internal business (a comp
   re-filed as an edit) and count for nothing, and so does everything on this
   artist's own tab - the blocks above already list those.

   Nothing is merged, so a tab that keeps the same album name in two blocks -
   Ken Carson's "A Great Chaos" is a comps folder and an edits folder, Carti's
   "MUSIC - SORRY 4 DA WAIT" the same - gives two cards, because they are two
   albums on the sheet and both really do carry this artist.

   The row is shuffled on every render: it is a set of other people's albums
   rather than a ranking, and a fixed order would have put whoever sits first
   in the artist list at the front every single visit. */
function featuredOnAlbums(artistName){
  const me = String(artistName || "").trim().toLowerCase();
  if (!me) return [];
  const out = [];
  for (const artist of ARTISTS) {
    const owner = artist.name;
    if (owner.trim().toLowerCase() === me) continue;
    (DATA[owner] || []).forEach(album => {
      if (album.isDivider) return;
      const hit = (album.songs || []).some(song => {
        // Their own song, filed here from another tab.
        if (song.crossListed && String(song.fromArtist || "").trim().toLowerCase() === me) return true;
        // Or a credit, on a native row *or* on a copy of somebody else's song:
        // Carti's edits folder carries "JUMPIN (with Lil Uzi Vert)" as a copy
        // of his own comps row, and the copy still names Uzi in Feature(s).
        // Checking only native rows missed that whole folder.
        return splitFeatureCredits(song.features)
          .some(part => part.artist && part.artist.toLowerCase() === me);
      });
      if (hit) out.push({ artistName: owner, album });
    });
  }
  return shuffled(out);
}

function renderArtistPage(artistName){
  const albums = (DATA[artistName] || []).filter(a => !a.isDivider);

  // Split the catalogue the way the sheet itself does: everything with no
  // divider above it first, then one block per divider, in the order those
  // dividers appear on the artist's tab. Naming the blocks after the dividers
  // (rather than hard-coding "Comps" and "Edits") means a renamed or extra
  // divider on the sheet just becomes another block here.
  const groups = [{ title: "Albums", albums: [] }];
  const bySection = new Map();
  for (const album of albums) {
    const section = (album.section || "").trim();
    if (!section) { groups[0].albums.push(album); continue; }
    const key = section.toLowerCase();
    let group = bySection.get(key);
    if (!group) {
      group = { title: section, albums: [] };
      bySection.set(key, group);
      groups.push(group);
    }
    group.albums.push(album);
  }

  artistPageCards = [];
  let sectionIndex = 0;
  // One block, whatever it holds: the same head, the same one-row clamp, the
  // same "Show All". The id has to be unique per block, so it comes from a
  // counter rather than the group's position in the list.
  const sectionHtml = (title, cards, n) => {
    const gridId = `artistGrid${sectionIndex++}`;
    return `
      <section class="artist-section" data-collapsed="1">
        <div class="artist-section-head">
          <h2 class="artist-section-title">${esc(title)}</h2>
          <span class="artist-section-count">${n} album${n === 1 ? "" : "s"}</span>
          <button class="artist-showall" type="button" aria-expanded="false" aria-controls="${gridId}" hidden>Show All</button>
        </div>
        <div class="artist-album-grid" id="${gridId}">${cards}</div>
      </section>`;
  };

  const sectionsHtml = groups.filter(g => g.albums.length).map(group => sectionHtml(
    group.title,
    group.albums.map(album => {
      artistPageCards.push({ artistName, album });
      return artistPageCardHtml(artistPageCards.length - 1, album);
    }).join(""),
    group.albums.length
  )).join("");

  // Under Comps and Edits - the blocks above - the other artists' albums this
  // one turns up on. Left out entirely when there are none, the way an empty
  // divider never gets a block either.
  const featured = featuredOnAlbums(artistName);
  const featuredHtml = featured.length ? sectionHtml("Featured On", featured.map(({ artistName: owner, album }) => {
    artistPageCards.push({ artistName: owner, album });
    return artistPageCardHtml(artistPageCards.length - 1, album, owner);
  }).join(""), featured.length) : "";

  const description = artistDescription(artistName);
  // Clamped to a few lines rather than printed whole: an artist bio runs to
  // several paragraphs, and the albums below it are the point of the page.
  // "Read More" opens the same box an album's description uses. It lives
  // inside the paragraph so it flows onto the last line - see layoutArtistBio.
  // Sits outside .artist-head-col so the name block is untouched by it.
  const bioHtml = description ? `
      <div class="artist-bio">
        <div class="artist-bio-label">About</div>
        <p class="artist-bio-text" id="artistBioText"><span id="artistBioBody"></span><button type="button" class="album-desc-more" id="artistBioMore">Read More</button></p>
      </div>` : "";

  el('content').innerHTML = `<div class="artist-page" id="artistView">
    <div class="artist-head">
      <div class="artist-banner" aria-hidden="true"></div>
      <div class="artist-portrait"><div class="home-card-avatar artist-portrait-avatar"></div></div>
      <div class="artist-head-col">
        <div class="artist-eyebrow">Artist</div>
        <div class="artist-name">${esc(artistName)}</div>
        <div class="artist-meta">
          <span>RELEASES: <b>${albums.length}</b></span>
          <span>EDITS: <b>${artistEditCount(artistName)}</b></span>
        </div>
      </div>${bioHtml}
    </div>
    ${sectionsHtml}
    ${featuredHtml}
  </div>`;

  const pageEl = el('artistView');
  const portraitEl = pageEl.querySelector('.artist-portrait-avatar');
  if (portraitEl) applyArtistAvatar(portraitEl, artistName);
  applyArtistBanner(pageEl.querySelector('.artist-head'), artistName);

  const bioMore = el('artistBioMore');
  if (bioMore) {
    bioMore.addEventListener('click', () => openDescModal(`About ${artistName}`, description));
    layoutArtistBio(description);
    // The bio can change the header's height (it stacks under the name on a
    // phone), and the wash is sized from that height - re-measure once it has
    // been cut to its teaser.
    syncTopBarTint();
  }

  // What each card stands for, so its badge knows whether it's the one loaded.
  pageEl.querySelectorAll('.home-card').forEach(card => {
    const entry = artistPageCards[parseInt(card.dataset.idx, 10)];
    if (entry) card._playAlbum = entry.album;
  });

  // Clamp before the browser paints, so a long block never flashes open first.
  syncArtistSections();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(syncArtistSections);
  }

  pageEl.addEventListener('click', (e) => {
    // "Show All" / "Show Less" first: it sits inside the same section as the
    // cards but isn't one, and mustn't fall through to the album lookup.
    const toggle = e.target.closest('.artist-showall');
    if (toggle) {
      const section = toggle.closest('.artist-section');
      if (!section) return;
      section.dataset.collapsed = section.dataset.collapsed === '1' ? '0' : '1';
      syncArtistSection(section);
      return;
    }
    // A "Featured On" caption names the artist the album belongs to and links
    // to their page. That link is the document-level [data-artist] handler's,
    // and this one is closer to the target, so it runs first and has to stand
    // aside - otherwise the click would open the album as well.
    if (e.target.closest('[data-artist]')) return;
    // Cards re-resolve against DATA rather than opening the object they were
    // built from, so a background sheet refresh that renamed or moved an album
    // can't open a stale snapshot. The owner is part of the lookup: the
    // featured albums are filed on somebody else's tab.
    const card = e.target.closest('.home-card');
    if (!card) return;
    const entry = artistPageCards[parseInt(card.dataset.idx, 10)];
    if (!entry) return;
    const match = findAlbumByNames(entry.artistName, entry.album.name, entry.album.section);
    if (!match) { showToast("That album isn't on the sheet anymore."); return; }
    // The badge is a control here too: play this album without opening it, or
    // toggle when it's already the one loaded.
    if (e.target.closest('.home-card-play')) {
      if (!toggleCardPlayback(card)) playAlbumFirstTrack(match.artistName, match.album);
      return;
    }
    selectAlbum(match.artistName, match.album);
  });

  syncCardPlayBadges();
}

// The row arrows' glide. Same easeOutCubic shape as the rest of the page's
// scrolling, and long enough to read as one movement rather than a jump.
const ROW_SCROLL_DURATION = 340;

function animateRowScroll(scroller, target){
  const startPos = scroller.scrollLeft;
  const startTime = performance.now();
  if (scroller._navFrame) cancelAnimationFrame(scroller._navFrame);
  function step(now){
    const progress = Math.min((now - startTime) / ROW_SCROLL_DURATION, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    scroller.scrollLeft = startPos + (target - startPos) * eased;
    if (progress < 1) {
      scroller._navFrame = requestAnimationFrame(step);
    } else {
      scroller._navFrame = null;
    }
  }
  scroller._navFrame = requestAnimationFrame(step);
}

// Wires every < > pair inside `scopeEl`. A row is anything carrying a
// .home-row-nav and a scroller - the Home shelves and the album page's "More
// from" row both do - so one click throws the row a full screen of cards
// sideways, and the two arrows swap which one is live as it moves, including
// when the row is dragged by hand rather than by a button.
function wireRowNav(scopeEl){
  scopeEl.querySelectorAll('.home-row, .more-albums').forEach(rowEl => {
    const scroller = rowEl.querySelector('.home-row-scroller, .more-albums-row');
    const nav = rowEl.querySelector('.home-row-nav');
    if (!scroller || !nav) return;
    const prevBtn = nav.querySelector('[data-dir="-1"]');
    const nextBtn = nav.querySelector('[data-dir="1"]');

    const sync = () => {
      // A resize can land after the page this row lived on has been replaced
      // (an artist page has no scrollable rows), leaving the closure holding a
      // detached node - there is nothing to sync, and its measurements are 0.
      if (!scroller.isConnected) return;
      const max = scroller.scrollWidth - scroller.clientWidth;
      // A row whose cards all fit has nothing to arrow through, so the pair
      // stays out of the way entirely.
      nav.hidden = max <= 1;
      prevBtn.disabled = scroller.scrollLeft <= 2;
      nextBtn.disabled = scroller.scrollLeft >= max - 2;
    };

    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('.row-nav-btn');
      if (!btn || btn.disabled) return;
      const max = scroller.scrollWidth - scroller.clientWidth;
      const step = Number(btn.dataset.dir) * scroller.clientWidth;
      animateRowScroll(scroller, Math.max(0, Math.min(max, scroller.scrollLeft + step)));
    });

    scroller.addEventListener('scroll', sync, { passive: true });
    rowNavSyncs.push(sync);
    sync();
  });
}

function syncRowNavs(){
  rowNavSyncs.forEach(fn => fn());
}

// The covers are sized from the page's height, but capped: letting the height
// drive them unchecked is what made them enormous on a big monitor. The
// leftover height after the cap used to be handed to the gaps between the
// shelves, back when the last cover could hang half below the fold and the
// gaps were the only flexible thing on the page. The page is a fixed stack
// now, so the last cover has to finish inside the window instead: the gap is
// fixed and the covers are what stretch, which is why there is no gap ceiling
// left.
//
// Everything is measured from the .home box, so the page's scroll offset
// cancels out.
const HOME_CARD_MIN = 116;
const HOME_CARD_MAX = 180;
// A safety net for narrow columns (mostly the drawer layout): never so wide
// that a second card can't peek in beside the first.
const HOME_CARDS_ACROSS = { wide: 4.2, drawer: 2.5 };
const HOME_GAP_BASE = 56;

function sizeHomeRows(){
  const homeEl = el('homeView');
  const mainEl = document.querySelector('.main');
  if (!homeEl || !mainEl) return;
  // The last *shelf*, read as the last .home-row rather than as the page's
  // last child, so anything added below the shelves can't retarget the solve
  // by accident.
  const rows = Array.from(homeEl.querySelectorAll('.home-row'));
  const lastRow = rows[rows.length - 1];
  const lastArt = lastRow ? lastRow.querySelector('.home-card-art') : null;
  // Nothing to solve against when the last shelf is empty (no comps or no
  // edits on the sheet) - the CSS defaults stay.
  if (!lastArt) { syncRowNavs(); return; }

  // Start from the base spacing every time, so the result depends only on the
  // window and never on what the previous solve happened to leave behind.
  homeEl.style.setProperty('--home-row-gap', HOME_GAP_BASE + 'px');

  const homeTop = homeEl.getBoundingClientRect().top;
  // The bar's height comes off the cut whether or not the bar is on screen.
  //
  // Reading it off the live bar instead was a bug with two faces. Pressing
  // play on a Home card flips .has-player, cut lost the bar's 84px, and every
  // cover on the page re-solved ~20px smaller - the "the site just zoomed
  // out" jump - until the bar was closed and the sizes snapped back. And on a
  // window sitting near the fill floor the smaller cut pushed the ideal under
  // HOME_CARD_MIN, which abandons the fill and snaps the covers *up* to the
  // width-based size instead: same gesture, opposite result, depending on the
  // window. Reserving unconditionally makes the solve a function of the
  // window alone.
  //
  // --player-h is the number to reserve because it is what .home's own
  // padding-bottom already sets aside for the bar. The two have to agree, or
  // the last shelf ends up either under the bar or short of it.
  const rootStyle = getComputedStyle(document.documentElement);
  const reserve = (parseFloat(rootStyle.getPropertyValue('--player-h')) || 0)
                + (parseFloat(rootStyle.getPropertyValue('--shell-gap')) || 0);
  // The first shelf is the first thing on the page now that the tiles are
  // gone, so artTop is simply where the content starts and there is nothing to
  // reserve above it: cut is where the page stops, once the bar has taken its
  // share.
  const cut = mainEl.getBoundingClientRect().bottom - reserve - homeTop;

  // Every shelf above the last one grows by exactly as much as the covers do
  // (an empty one has no cover to grow), so the last cover's own growth is the
  // one share left over:
  //
  //   artTop + n·Δ + (S + Δ) = cut   ⇒   S + Δ = S + (cut - artTop - S) / (n+1)
  //
  // Note that artTop itself carries n·S, so the right-hand side cancels down
  // to (cut - artTop + n·S) / (n+1) and comes out the same whatever size the
  // previous solve left behind.
  const growingRows = Array.from(homeEl.querySelectorAll('.home-row'))
    .slice(0, -1)
    .filter(rowEl => rowEl.querySelector('.home-card-art')).length;

  // offsetHeight, not the rect: a hovered card is scaled 1.03 and that would
  // skew the solve by a couple of pixels.
  const sizeNow = lastArt.offsetHeight;
  const artTopNow = lastArt.getBoundingClientRect().top - homeTop;
  const ideal = sizeNow + (cut - artTopNow - sizeNow) / (growingRows + 1);

  const scroller = lastArt.closest('.home-row-scroller');
  const cardGap = parseFloat(getComputedStyle(scroller).columnGap) || 0;
  const across = isDrawerLayout() ? HOME_CARDS_ACROSS.drawer : HOME_CARDS_ACROSS.wide;
  const byWidth = (scroller.clientWidth + cardGap) / across - cardGap;

  // Filling the window exactly was the whole job when Home was three shelves.
  // With the New shelf and the marked shelf under the originals, most windows
  // run out of height before the covers run out of room - and a solve that
  // keeps shrinking to chase a fit it can never reach would just print tiny
  // cards on a page that scrolls anyway. So when the ideal size falls under the
  // floor, the fill is abandoned and the covers take their plain width-based
  // size.
  const fits = ideal >= HOME_CARD_MIN;
  const size = Math.round(fits
    ? Math.max(HOME_CARD_MIN, Math.min(HOME_CARD_MAX, byWidth, ideal))
    : Math.max(HOME_CARD_MIN, Math.min(HOME_CARD_MAX, byWidth)));
  homeEl.style.setProperty('--home-card', size + 'px');

  // When the cap bites the page simply ends a little above the fold - the
  // covers are as big as they're allowed to get, and the space that would have
  // gone into the gaps is left under the last shelf, which is where a page's
  // leftover height belongs anyway.

  // A narrower window means a shorter row, so a shelf that was already at its
  // end can suddenly have more to show (or stop being scrollable at all).
  syncRowNavs();
}

// Web fonts land after first paint, so the row titles can change height by a
// pixel or two once they do - re-solve after they've settled.
if (document.fonts && document.fonts.ready) document.fonts.ready.then(sizeHomeRows);
let homeResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(homeResizeTimer);
  homeResizeTimer = setTimeout(() => {
    sizeHomeRows();
    // A wider or narrower window changes how far every row can travel, on the
    // album page as well as on Home - sizeHomeRows() only syncs what it
    // measured, and it bails out early on a page with no shelves.
    syncRowNavs();
    // A different width means a different column count, so an artist block's
    // cut-off has to be re-counted.
    syncArtistSections();
    // The artist wash is sized from the band's rect in viewport pixels, so a
    // new window width means a new width and bottom for it.
    syncTopBarTint();
  }, 100);
});

function renderAll(){
  renderDemoBanner();
  updateEditCounter();
  updateArtistCounter();
  updateChangelogBadge();

  // A deep link (or a plain reload, since showArtist() and selectAlbum() both
  // keep the hash in sync with whatever's open) takes priority over Home.
  const hashParams = parseHashParams();
  if (hashParams) {
    if (hashParams.kind === 'tab') {
      showTab(hashParams.tab);
      return;
    }
    if (hashParams.kind === 'artist') {
      const artist = findArtistByName(hashParams.artist);
      if (artist && artistAlbumCount(artist.name)) {
        showArtist(artist.name);
        return;
      }
    } else {
      const match = findHashAlbum(hashParams);
      if (match) {
        selectAlbum(match.artistName, match.album);
        return;
      }
    }
  }

  // No link, or a link that names nothing that's still on the sheet: the site
  // opens on Home. The configured default album (and its first-album fallback)
  // used to live here - that landing behaviour is gone with the sidebar rework.
  showHome();
}

// Used by the background auto-refresh (see silentlyRefreshCache()) once
// it's confirmed the live sheet actually changed. Unlike renderAll() this
// keeps whatever the user is currently looking at and just refreshes it in
// place with the new data. On Home there's nothing to re-render, so it only
// updates the counts; an album or artist that no longer exists in the fresh
// data (renamed or removed on the sheet) falls back to Home.
function refreshInPlace(){
  renderDemoBanner();
  updateEditCounter();
  updateArtistCounter();
  updateChangelogBadge();

  // An artist page redraws itself the same way an album page does - minus the
  // scroll reset, since the user is reading it.
  if (selectedArtistPage) {
    const still = findArtistByName(selectedArtistPage);
    if (!still || !artistAlbumCount(still.name)) { showHome(); return; }
    if (still.name !== selectedArtistPage) {
      selectedArtistPage = still.name;
      updateArtistHash(still.name);
      // The sheet renamed this artist under us - keep the history entry in
      // step so Back/Forward still resolves the page.
      const cur = navHistory[navHistoryIndex];
      if (cur && cur.type === 'artist') { cur.artist = still.name; cur.key = navEntryKey(cur); }
    }
    renderArtistPage(still.name);
    return;
  }

  // The artists tab has no selection to resolve, but its grid is built from
  // the sheet, so it has to be redrawn too - otherwise a background refresh
  // leaves it showing artists that were renamed or emptied.
  if (activeTabName === 'artists') { renderArtists(); return; }
  // Same for All Releases: it's built from the sheet too.
  if (activeTabName === 'releases') { renderReleases(); return; }

  if (!selectedArtistName || !selectedAlbumName) return;

  // Same name AND section, so a comp/edit pair that share a title don't swap
  // places; falls back to the name alone in case the album got moved to a
  // different section on the sheet.
  const albums = (DATA[selectedArtistName] || []).filter(a => !a.isDivider);
  const keepAlbum = albums.find(a => a.name === selectedAlbumName && (a.section || "") === selectedAlbumSection)
    || albums.find(a => a.name === selectedAlbumName)
    || null;

  if (!keepAlbum) { showHome(); return; }

  selectedAlbumSection = keepAlbum.section || "";
  renderCaseFile(selectedArtistName, keepAlbum);
}

function renderDemoBanner(){
  const slot = el('demoBannerSlot');
  if (!isDemoMode) { slot.innerHTML = ""; return; }
  slot.innerHTML = `<div class="demo-banner"><span><b>Demo data</b> — this is sample content, not your live sheet. Set <code>spreadsheetId</code> in the CONFIG block (top of index.html) to go live.</span></div>`;
}

// An artist's avatar picture is the link on their tab's INFO ROW - see
// readArtistInfoRow() above buildAlbumsFromRows(). That row is deliberately the
// only source: an album header's Feature(s) cell is there to name a collab
// partner, and reading a picture out of it as well made an artist's face depend
// on which album happened to sit first on their tab. Returns "" when the tab has
// no info row, or an info row with no link in it - which just means every avatar
// for that artist falls back to the plain initial below.
function artistProfilePic(artistName){
  const info = ARTIST_INFO[artistName];
  return (info && info.pfp) || "";
}

// The same info row's Notes cell: the artist's own description, shown under
// their name on the artist page. "" for an artist whose tab has no info row -
// the block simply isn't drawn then.
function artistDescription(artistName){
  const info = ARTIST_INFO[artistName];
  return (info && info.description) || "";
}

/* ---------------- artist bio teaser ----------------
   Three lines of bio, ending in "… READ MORE" on that same third line, with no
   spare row underneath. CSS can't express that: -webkit-line-clamp clips
   everything after the text, so a button inside the paragraph disappears and
   one after it lands on a line of its own. So the text is cut here instead -
   at a word boundary, re-measured until the cut plus the button fits. The full
   string is cached on the element so a resize can re-cut without the sheet. */
const ARTIST_BIO_LINES = 4;

// One line break per paragraph. The modal keeps the blank lines (it is
// white-space:pre-line), but a teaser three lines tall can't spend one of them
// on empty space and still say anything.
function artistBioPreviewText(description){
  return String(description || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// Back up to the previous space so the cut lands between words - unless that
// space is a long way back, in which case a mid-word cut reads better than a
// third of the line going missing.
function artistBioCut(str){
  const trimmed = str.replace(/\s+$/, "");
  const at = trimmed.lastIndexOf(" ");
  return (at > 0 && at > trimmed.length - 26) ? trimmed.slice(0, at) : trimmed;
}

function layoutArtistBio(rawText){
  const p = el('artistBioText');
  const body = el('artistBioBody');
  const more = el('artistBioMore');
  if (!p || !body || !more) return;
  if (typeof rawText === 'string') p._bioFull = artistBioPreviewText(rawText);
  const full = p._bioFull || "";
  if (!full) { more.hidden = true; return; }

  // Written before anything is measured: if the page turns out to be hidden, or
  // something stops the retry below, the reader still gets the whole bio rather
  // than an empty paragraph with a button floating after it.
  body.textContent = full;

  // A hidden ancestor makes every measurement zero, which would look like "the
  // whole bio fits" and hide a button that is needed. Give it a second or so.
  if (!p.getClientRects().length) {
    more.hidden = true;
    p._bioTries = (p._bioTries || 0) + 1;
    if (p._bioTries < 90) requestAnimationFrame(() => layoutArtistBio());
    return;
  }

  const lineHeight = parseFloat(getComputedStyle(p).lineHeight) || 21;
  const maxHeight = Math.ceil(lineHeight * ARTIST_BIO_LINES) + 1;
  const fits = () => p.scrollHeight <= maxHeight;

  // Measured with the button already in place: if the whole bio fits next to
  // it, there is nothing to reveal and the block stays a plain paragraph.
  more.hidden = false;
  if (fits()) { more.hidden = true; return; }

  let lo = 0, hi = full.length, best = "";
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = artistBioCut(full.slice(0, mid));
    body.textContent = candidate + "…";
    if (fits()) { best = candidate; lo = mid + 1; } else { hi = mid - 1; }
  }
  body.textContent = best + "…";
}

// The measure is a ch width and the line height is in rem, so a resize - or a
// late font swap - changes how much fits. Redoing it is a dozen reflows on one
// paragraph, cheap enough to just repeat.
let artistBioRelayout = 0;
function scheduleArtistBioLayout(){
  if (!el('artistBioText')) return;
  clearTimeout(artistBioRelayout);
  artistBioRelayout = setTimeout(() => { layoutArtistBio(); scheduleTopBarTintSync(); }, 120);
}
window.addEventListener('resize', scheduleArtistBioLayout);
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(scheduleArtistBioLayout, () => {});
}

// Muted, on-theme fallback shades for artists with no picture link set
// yet — picked by a stable hash of the artist's name so a given artist
// always lands on the same shade rather than it changing on reload.
const AVATAR_PALETTE = ["#4a4a4a","#5c4a3d","#3d4a4a","#4a4038","#3a3a4a","#454540","#4a3d42","#3d4540"];
function hashStr(str){
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}
function avatarColor(name){
  return AVATAR_PALETTE[hashStr(name) % AVATAR_PALETTE.length];
}
function avatarInitial(name){
  const trimmed = String(name || "").trim();
  return trimmed ? trimmed[0].toUpperCase() : "?";
}

// Draws the album page's byline avatar: the artist's picture, or the same
// stable colour+initial fallback when there isn't one. See
// artistProfilePic() above for why a failed/missing picture just leaves the
// fallback showing rather than breaking anything.
function applyArtistAvatar(avatarEl, artistName){
  avatarEl.style.backgroundColor = avatarColor(artistName);
  avatarEl.textContent = avatarInitial(artistName);
  const pfp = artistProfilePic(artistName);
  if (pfp) {
    const preload = new Image();
    preload.onload = () => {
      avatarEl.style.backgroundImage = `url("${pfp}")`;
      avatarEl.textContent = "";
    };
    preload.src = pfp;
  }
}

/* ---------------- artist page banner ----------------
   The wash behind an artist's portrait is dyed with the average colour of
   their profile picture. Reading those pixels needs CORS, and the hosts these
   pictures live on mostly don't send Access-Control-Allow-Origin - imgur and
   Pinterest taint the canvas outright - so the averages are computed once and
   kept here, keyed by artist name. Each row is the plain RGB mean of the
   picture as it sits on the sheet; the tint actually painted is derived from
   it at render time (see bannerTint), so the look can be retuned here without
   recomputing anything.

   An artist missing from this table still gets a banner: their picture is
   sampled live when the host allows it, and falls back to a stable muted hue
   from their name when it doesn't - so a new row on the sheet never renders
   bare. Swapping a picture on the sheet leaves the old average in place until
   this table is regenerated. */
const ARTIST_PFP_AVERAGE = {
  "¥$": [98, 92, 91],
  "A$AP Rocky": [61, 94, 133],
  "Destroy Lonely": [17, 17, 13],
  "Don Toliver": [52, 15, 11],
  "Drake": [25, 28, 8],
  "Frank Ocean": [149, 120, 141],
  "HXG": [47, 51, 58],
  "JID": [33, 34, 33],
  "Future": [97, 93, 92],
  "Kanye West": [150, 111, 118],
  "Ken Carson": [182, 175, 152],
  "Lil Uzi Vert": [73, 42, 84],
  "Metro Boomin": [99, 49, 42],
  "Offset": [49, 51, 45],
  "Playboi Carti": [45, 27, 23],
  "The Weeknd": [39, 46, 57],
  "Travis Scott": [152, 101, 84],
  "Trippie Redd": [30, 19, 26],
  "Tyler, The Creator": [197, 193, 190],
  "Young Nudy": [145, 140, 139],
  "Young Thug": [58, 56, 57],
};

// The banner is a dark wash, not the picture's own colour. Keeping hue and
// throwing away most of the lightness and saturation is what lets a near-white
// portrait (Tyler) and a near-black one (Destroy Lonely) sit in the same page
// without either flooding it or disappearing. Saturation only gets capped, not
// raised: a grey picture should give a grey banner, and lifting a 2% colour
// bias up to a minimum would invent a hue the picture doesn't have.
const BANNER_TINT_MAX_SATURATION = 0.50;
const BANNER_TINT_LIGHTNESS = [0.17, 0.36];

function rgbToHsl(r, g, b){
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToRgb(h, s, l){
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let rgb;
  if (hp < 1) rgb = [c, x, 0];
  else if (hp < 2) rgb = [x, c, 0];
  else if (hp < 3) rgb = [0, c, x];
  else if (hp < 4) rgb = [0, x, c];
  else if (hp < 5) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const m = l - c / 2;
  return rgb.map(v => Math.round((v + m) * 255));
}

// "r g b", the form the CSS gradient wants (rgb(var(--artist-tint) / .55)).
function bannerTint(rgb){
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const lightness = Math.min(BANNER_TINT_LIGHTNESS[1], Math.max(BANNER_TINT_LIGHTNESS[0], l));
  return hslToRgb(h, Math.min(s, BANNER_TINT_MAX_SATURATION), lightness).join(" ");
}

// For an artist with no entry and no readable picture: a hue taken from the
// name, kept deliberately weak so it can't clash with anything.
function fallbackBannerTint(name){
  return hslToRgb(hashStr(name) % 360, 0.18, 0.26).join(" ");
}

// The banner tint is deliberately dark - it is a 45% wash sitting behind the
// header, so anything lighter would flood it. A 1px rule in that colour is
// invisible against it, so the bio's edge and label take the same hue lifted
// into a readable range: same colour family, still quiet, but actually seen.
function accentTint(tint){
  const parts = String(tint).trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some(n => !isFinite(n))) return "150 150 160";
  const [h, s, l] = rgbToHsl(parts[0], parts[1], parts[2]);
  return hslToRgb(h, Math.min(0.52, Math.max(0.26, s)), Math.min(0.72, l + 0.33)).join(" ");
}

// The top bar's text and edges sit on the dark wash, where the accent is still
// too dim to read comfortably (~3:1). Same hue, lifted almost to the top of the
// range: unmistakably the artist's colour, but with proper contrast.
function inkTint(accent){
  const parts = String(accent).trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some(n => !isFinite(n))) return "225 225 235";
  const [h, s] = rgbToHsl(parts[0], parts[1], parts[2]);
  return hslToRgb(h, Math.min(0.5, Math.max(0.24, s)), 0.82).join(" ");
}

// Averages a picture the browser is allowed to read. Resolves null when the
// host doesn't send CORS headers (the image loads, but drawing it taints the
// canvas) or when it fails outright.
const pfpColorCache = new Map();
function samplePfpColor(url){
  if (pfpColorCache.has(url)) return Promise.resolve(pfpColorCache.get(url));
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const done = rgb => {
      if (settled) return;
      settled = true;
      pfpColorCache.set(url, rgb);
      resolve(rgb);
    };
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
        done(n ? [r / n, g / n, b / n] : null);
      } catch (e) {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

function applyArtistBanner(headEl, artistName){
  const banner = headEl && headEl.querySelector('.artist-banner');
  if (!banner) return;
  const setTint = tint => {
    banner.style.setProperty('--artist-tint', tint);
    // The bio's edge rule reads the same colour. It is set on the header as
    // well as the root because the root copy is handed back when the top bar
    // stops sitting over the band - the note must not change colour on scroll.
    const accent = accentTint(tint);
    if (headEl) {
      headEl.style.setProperty('--artist-tint', tint);
      headEl.style.setProperty('--artist-accent', accent);
    }
    // The top bar reads the same variables off the root - the banner's own
    // copies only reach its own subtree - so publish both there before
    // anything looks. The accent is what the search box edge is painted in
    // while the bar is tinted.
    document.documentElement.style.setProperty('--artist-tint', tint);
    document.documentElement.style.setProperty('--artist-accent', accent);
    document.documentElement.style.setProperty('--artist-ink', inkTint(accent));
    banner.classList.add('is-on');
    syncTopBarTint();
  };
  const known = ARTIST_PFP_AVERAGE[artistName];
  if (known) { setTint(bannerTint(known)); return; }
  const pfp = artistProfilePic(artistName);
  if (!pfp) { setTint(fallbackBannerTint(artistName)); return; }
  samplePfpColor(pfp).then(rgb => {
    // The page may have been re-rendered while the sample was in flight.
    if (!banner.isConnected) return;
    setTint(rgb ? bannerTint(rgb) : fallbackBannerTint(artistName));
  });
}

/* The artist wash (see .artist-wash): a fixed layer behind the shell, sized
   from the in-flow .artist-banner box. Its top is always the window's top
   edge; its height is where the band's bottom edge currently sits in the
   viewport, so the colour scrolls away with the page. Past the band's bottom
   there is nothing to paint and the layer switches off. */
function syncArtistWash(){
  const wash = el('artistWash');
  if (!wash) return;
  const band = document.querySelector('.artist-head .artist-banner');
  if (!band || !band.classList.contains('is-on')) {
    // Freeze the colour the wash is showing before the root tint is cleared,
    // otherwise the fade-out would fall back to the default grey.
    if (wash.classList.contains('is-on')) {
      const cur = getComputedStyle(wash).getPropertyValue('--artist-tint').trim();
      if (cur) wash.style.setProperty('--artist-tint', cur);
    }
    wash.classList.remove('is-on');
    return;
  }
  // Back to inheriting the root tint, which follows whichever artist is open.
  wash.style.removeProperty('--artist-tint');
  const r = band.getBoundingClientRect();
  const h = Math.max(0, Math.round(r.bottom));
  if (h <= 0) { wash.classList.remove('is-on'); return; }
  wash.style.width = Math.round(r.right) + 'px';
  wash.style.height = h + 'px';
  wash.classList.add('is-on');
}

/* The sticky top bar on an artist page: it takes the artist's own colour while
   their banner is still behind it, then hands back to the usual blur once the
   band has scrolled past. Everything is read from the DOM - the band's own
   position, and whether the tint has arrived yet - so the scroll handler, the
   late-sampled colour and navigation all land on the same answer. */
function syncTopBarTint(){
  const wrap = document.querySelector('.search-bar-wrap');
  if (!wrap) return;
  // Before the root tint is cleared, so the wash can hold on to its colour
  // for the fade-out.
  syncArtistWash();
  const band = document.querySelector('.artist-head .artist-banner');
  if (!band || !band.classList.contains('is-on')) {
    wrap.classList.remove('artist-tinted');
    document.documentElement.style.removeProperty('--artist-tint');
    document.documentElement.style.removeProperty('--artist-accent');
    document.documentElement.style.removeProperty('--artist-ink');
    return;
  }
  // The band's bottom edge is the last of it, fade and all: while any of that
  // is still behind the bar, the bar is part of it.
  const past = band.getBoundingClientRect().bottom <= wrap.getBoundingClientRect().bottom + 1;
  wrap.classList.toggle('artist-tinted', !past);
}

// Same once-per-frame throttle as the queue bounds - scroll fires in bursts,
// and this can only change twice per page.
let topBarTintFrame = null;
function scheduleTopBarTintSync(){
  if (topBarTintFrame !== null) return;
  topBarTintFrame = requestAnimationFrame(() => { topBarTintFrame = null; syncTopBarTint(); });
}
document.querySelector('.main').addEventListener('scroll', scheduleTopBarTintSync, { passive: true });

/* ---------------- release-day balloons (easter egg) ----------------

   A comp that is "out today" opens with a bunch of balloons climbing the
   page. "Today" means the same calendar day as the release date on the
   sheet, with the year thrown away - the date the sheet carries is the one
   the comp came out, and its anniversary is the day worth celebrating, so a
   comp dated Nov 29 2026 still gets its balloons on Nov 29 2029. */

// Month names are matched on their first three letters, so "September",
// "Sept" and "Sep." all land on the same month.
const CAL_MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

// Reads the date shapes the sheet is written in and returns {y,m,d}, or null
// when the cell holds something that isn't a date ("TBD", a note, a blank).
// Done by hand rather than with new Date(): the string forms below are all
// parsed as UTC midnight, and reading the month/day back in local time
// shifts them by a day for anyone west of Greenwich.
//
// The patterns are not anchored, so a cell that carries a note around the
// date - "Nov 29, 2026 (first leak)" - still reads. Nothing else on the sheet
// is a date, so there is no second format for these to collide with.
function parseCalendarDate(raw){
  const s = String(raw || "").trim();
  if (!s) return null;
  const ok = (y, m, d) => (y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= 31) ? { y, m, d } : null;
  let hit;

  // 2026-11-29 - the only order that can't be misread, so it goes first.
  // (?!\d) rather than \b at the end so a pasted ISO timestamp - "…-29T10:00Z"
  // - still reads as its day.
  hit = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (hit) return ok(+hit[1], +hit[2], +hit[3]);

  // "Nov 29, 2026" / "November 29 2026" / "Nov. 29th, 2026"
  hit = s.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/);
  if (hit) {
    const m = CAL_MONTHS.indexOf(hit[1].slice(0, 3).toLowerCase()) + 1;
    if (m) return ok(+hit[3], m, +hit[2]);
  }

  // "29 Nov 2026"
  hit = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/);
  if (hit) {
    const m = CAL_MONTHS.indexOf(hit[2].slice(0, 3).toLowerCase()) + 1;
    if (m) return ok(+hit[3], m, +hit[1]);
  }

  // 29/11/2026 - day first, which is how the rest of the sheet writes dates.
  // A first number that can't be a month means it was typed the other way
  // round, so the two swap.
  hit = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (hit) {
    let a = +hit[1], b = +hit[2];
    if (b > 12 && a <= 12) { const t = a; a = b; b = t; }
    return ok(+hit[3], b, a);
  }

  return null;
}

function releasedOnThisDay(dateStr){
  const date = parseCalendarDate(dateStr);
  if (!date) return false;
  const now = new Date();
  return date.m === now.getMonth() + 1 && date.d === now.getDate();
}

// Only comps qualify, and only ones that carry a real date - an album with a
// blank Release & File Date simply never fires.
function isCompOutToday(album){
  if (!album || album.isDivider) return false;
  if ((album.section || "").trim().toLowerCase() !== "comps") return false;
  return releasedOnThisDay(album.releaseDate);
}

const BALLOON_COLORS = [
  "#ff4d6d", "#ff8a3d", "#ffd23f", "#7bd389", "#3ddc97",
  "#4cc9f0", "#4d7cff", "#9b5de5", "#f15bb5", "#e63946",
  "#ffb703", "#00bbf9"
];

let balloonFieldTimer = 0;

function launchBalloons(){
  // A screenful of things flying up the page is exactly what this preference
  // is asking not to see, so there is no toned-down version - none at all.
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // One bunch at a time: opening another dated comp while the last lot is
  // still climbing replaces them rather than stacking a second field.
  document.querySelectorAll(".balloon-field").forEach(f => f.remove());
  clearTimeout(balloonFieldTimer);

  const vw = window.innerWidth;

  // One balloon per LANE, and a lane is always wider than everything its
  // balloon can swing through - so two of them can never touch, at any point
  // in either flight, whatever their timings. Sparse on purpose: the corridors
  // between them are what make it read as balloons drifting up the page
  // instead of a row of them.
  const count = vw < 420 ? 3 : vw < 700 ? 4
              : Math.max(4, Math.min(6, Math.round(vw / 240)));

  // 3vw of clear space at each edge; the rest splits into equal lanes.
  const laneLeft = vw * 0.03;
  const laneW = (vw * 0.94) / count;
  // The corridor between two neighbours, taken out of the lane first - the
  // balloons live in whatever is left, so a wider gap never squeezes them
  // together, it just makes them smaller. Grows with the viewport.
  const gap = Math.min(90, Math.max(16, vw * 0.055));
  const budget = Math.max(20, (laneW - gap) / 2);
  // And a ceiling on the body itself, so a very wide screen spends the extra
  // room on air rather than on balloons the size of the whole lane.
  const widthCap = 150;

  // Shuffled so the same colours don't land in the same lanes every open.
  const colors = BALLOON_COLORS.slice();
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [colors[i], colors[j]] = [colors[j], colors[i]];
  }

  const field = document.createElement("div");
  field.className = "balloon-field";
  field.setAttribute("aria-hidden", "true");

  let last = 0;
  for (let i = 0; i < count; i++) {
    const tilt = 2 + Math.random() * 3;
    const drift = 5 + Math.random() * 6;
    const sin = Math.sin(tilt * Math.PI / 180);

    // How far the silhouette can reach from its own centre line: half the
    // body, the sideways drift, and the extra the rotation throws out at the
    // top corner (a 1.2w-tall body pivoting about its foot).
    const reach = w => w / 2 + drift + w * 1.2 * sin;

    // Largest body that still fits the budget with that reach.
    const maxW = Math.min(widthCap,
      Math.max(34, (budget - drift) / (0.5 + 1.2 * sin)));
    // 75-100% of it, so neighbouring gaps are not all the same width.
    const w = maxW * (0.75 + Math.random() * 0.25);

    // Only whatever room is left inside the lane - a big balloon sits dead
    // centre, a small one gets nudged, and neither can cross into the next.
    const slack = Math.max(0, budget - reach(w));
    const x = laneLeft + laneW * (i + 0.5) + (Math.random() * 2 - 1) * slack;

    // The whole bunch has to leave the ground together - a long delay spread
    // leaves the tail of the bunch waiting a beat after the first ones are
    // already halfway up, which reads as a second, late wave rather than one
    // release. Height variation comes from the spread in DURATION instead:
    // same start, different speeds, so they still spread out as they climb.
    const d = 4.6 + Math.random() * 2.2;
    const delay = Math.random() * 2.4;
    last = Math.max(last, delay + d);

    const balloon = document.createElement("span");
    balloon.className = "balloon";
    balloon.style.cssText = [
      `--x:${x.toFixed(1)}px`,
      `--w:${w.toFixed(1)}px`,
      `--c:${colors[i % colors.length]}`,
      `--d:${d.toFixed(2)}s`,
      `--delay:${delay.toFixed(2)}s`,
      `--sd:${(2.4 + Math.random() * 1.8).toFixed(2)}s`,
      `--drift:${drift.toFixed(1)}px`,
      `--tilt:${tilt.toFixed(1)}deg`
    ].join(";");
    balloon.innerHTML = '<span class="balloon-body"></span>';
    field.appendChild(balloon);
  }

  document.body.appendChild(field);
  // The field holds nothing interactive, but leaving finished animations in
  // the DOM is pointless - drop it once the last balloon is clear.
  balloonFieldTimer = setTimeout(() => field.remove(), Math.ceil((last + 0.8) * 1000));
}

function selectAlbum(artistName, album){
  selectedArtistPage = null;
  selectedArtistName = artistName;
  selectedAlbumName = album.name;
  selectedAlbumSection = album.section || "";
  // An album page isn't one of the sidebar's tabs, so nothing in the nav
  // stays highlighted while it's open.
  setActiveTab(null);
  renderCaseFile(artistName, album);
  // Fires on every open of the album - a deep link, a Home card, a comp tag,
  // the "More from" row - but not on refreshInPlace()'s background re-render
  // of the page that is already on screen, since that never comes through
  // here. That is the difference between "opened it" and "it got reloaded".
  if (isCompOutToday(album)) launchBalloons();
  // The page itself never scrolls - .main is the scrolling pane - so swapping
  // the album's HTML leaves it at whatever offset the last album was scrolled
  // to. Reset it here (not inside renderCaseFile) so opening an album always
  // starts at the top, while refreshInPlace()'s background re-render of the
  // *same* album still keeps the user's scroll position.
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  updateUrlHash(artistName, album.name, album.section);
  if (isDrawerLayout()) closeSidebar();
  recordVisit({ type: 'album', artist: artistName, album: album.name, section: album.section || '' });
}

/* Lines the description's "Read More" up with the end of the runtime value.

   The description row and the meta line below it start at the same left
   edge, so setting the description row's width to reach the runtime's right
   edge makes the two meet — the end of "Read More" sits directly above the
   end of the RUNTIME value instead of stopping at some arbitrary point.

   That width can't be hard-coded, because it depends on what the meta line
   happens to hold (a release date, a longer artist name), on where the
   runtime value falls in it, and on how wide the value itself is — which
   changes while the page is open, since track lengths are probed off the
   audio files one at a time ("0 sec" grows into "1 hr 2 min"). So it's
   measured, then re-measured whenever the runtime resizes or the meta line
   re-wraps. */
let descAlignObserver = null;
let descAlignObservedRuntime = null;
let descAlignResizeBound = false;

function alignDescRowToRuntime(){
  const row = el('albumDescRow');
  const meta = el('fileMeta');
  const runtime = el('runtimeVal');

  // Plenty of albums have no description, and then there's no row to line up.
  if (!row || !meta || !runtime) {
    if (descAlignObserver) descAlignObserver.disconnect();
    descAlignObservedRuntime = null;
    return;
  }

  if (!descAlignObserver) {
    descAlignObserver = new ResizeObserver(() => alignDescRowToRuntime());
  }
  if (!descAlignResizeBound) {
    descAlignResizeBound = true;
    window.addEventListener('resize', alignDescRowToRuntime);
  }
  // Only re-observe when renderCaseFile() has swapped in a fresh album page
  // (the elements are new). Observing again on every call would loop
  // forever, since ResizeObserver always fires an initial callback.
  //
  // The observed element is the runtime's <span> wrapper, not the <b> itself:
  // ResizeObserver skips non-replaced inline boxes, so a resize on the inline
  // <b> would never be reported. The wrapper is a flex item (and therefore a
  // real block box) that grows and shrinks with the value inside it.
  const runtimeItem = runtime.parentElement || runtime;
  if (descAlignObservedRuntime !== runtime) {
    descAlignObserver.disconnect();
    descAlignObserver.observe(runtimeItem);
    descAlignObserver.observe(meta);
    descAlignObservedRuntime = runtime;
  }

  // Below the sidebar breakpoint the description row is full width and the
  // meta line usually wraps, so there is no right edge to line up with -
  // and the pixel width this would pin is wider than the screen, which is
  // what used to make every album page scroll sideways. Let the stylesheet
  // own it there. (Placed after the observer/listener setup above so a
  // rotate back to a wide window still re-aligns.)
  if (window.innerWidth <= 820) {
    row.style.width = '';
    row.style.maxWidth = '';
    return;
  }

  // On narrow windows the meta line wraps and the runtime drops onto a later
  // line, so there's no single edge left to line up with — leave the row at
  // its normal capped width rather than squeezing the text away.
  // Compare the runtime's flex-item wrapper, not the inline <b> inside it:
  // the <b> sits a fraction of a line lower than the other items' boxes
  // (half-leading inside the 16px line), which is enough to read as "wrapped"
  // and silently drop the alignment.
  const firstMetaItem = meta.firstElementChild;
  const onSameLine = firstMetaItem &&
    Math.abs(firstMetaItem.getBoundingClientRect().top - runtimeItem.getBoundingClientRect().top) < 1;

  if (!onSameLine) {
    row.style.width = '';
    row.style.maxWidth = '';
    return;
  }

  // Measure from the untouched layout, then pin the right edge to the
  // runtime's. (maxWidth has to be lifted first — the 50ch fallback in the
  // stylesheet would otherwise clamp the measured width.)
  row.style.maxWidth = 'none';
  row.style.width = '';
  const width = runtime.getBoundingClientRect().right - row.getBoundingClientRect().left;
  row.style.width = `${Math.max(0, width)}px`;
}

function renderCaseFile(artistName, album){
  const totalSeconds = album.songs.reduce((acc, s) => acc + toSeconds(s.length), 0);
  const coverUrl = (album.cover || "").trim();
  const hasCover = /^https?:\/\//i.test(coverUrl);

  // loading/decoding on the covers: every album page pulls its own cover
  // plus one cover per card in the "More from" row below, and those cards
  // scroll sideways off-screen - without this the browser fetched all of
  // them up front (fifteen-odd full-size images for a couple of them
  // actually being looked at). The header cover is above the fold, so its
  // lazy hint costs nothing: a lazy image that's already in the viewport
  // is fetched immediately anyway.
  const coverHtml = hasCover
    ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<div class=&quot;cover-fallback&quot;>NO COVER<br>ON FILE</div>'">`
    : `<div class="cover-fallback">NO COVER<br>ON FILE</div>`;

  // "More from this artist" row, at the bottom of the case file — every
  // other non-divider album on this artist's tab (comps included), in
  // the exact order the sheet has them in, since that's the ordering the
  // sheet owner already chose.
  const moreAlbums = (DATA[artistName] || []).filter(a => !a.isDivider && a !== album);
  const moreAlbumsHtml = moreAlbums.length ? `
    <div class="more-albums">
      <div class="more-albums-head">
        <div class="more-albums-title">More from ${esc(artistName)}</div>
        <div class="home-row-nav">
          <button type="button" class="row-nav-btn" data-dir="-1" aria-label="Scroll More from ${esc(artistName)} left">${CHEVRON_LEFT}</button>
          <button type="button" class="row-nav-btn" data-dir="1" aria-label="Scroll More from ${esc(artistName)} right">${CHEVRON_RIGHT}</button>
        </div>
      </div>
      <div class="more-albums-row">
        ${moreAlbums.map((a, i) => {
          const mCoverUrl = (a.cover || "").trim();
          const mHasCover = /^https?:\/\//i.test(mCoverUrl);
          // outerHTML, not the parent's innerHTML: the cover now also holds
          // the play badge, and a dead link must not take the badge with it.
          const mCoverHtml = mHasCover
            ? `<img src="${esc(mCoverUrl)}" alt="" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;more-album-cover-fallback&quot;>NO COVER</div>'">`
            : `<div class="more-album-cover-fallback">NO COVER</div>`;
          // "34 songs • Comps" / "8 songs • Edits": the divider the album
          // sits under on the sheet tells you a comp/edit apart from a regular
          // album, so it rides along with the song count.
          const mSection = (a.section || "").trim();
          const mCount = `${a.songs.length} Song${a.songs.length === 1 ? "" : "s"}`;
          const mCountText = mSection ? `${mCount} • ${mSection}` : mCount;
          return `
            <button type="button" class="more-album-card" data-idx="${i}" title="${esc(a.name)}">
              <div class="more-album-cover">${mCoverHtml}${playBadge("Play this album")}</div>
              <div class="more-album-name">${esc(a.name)}</div>
              <div class="more-album-count">${esc(mCountText)}</div>
            </button>`;
        }).join("")}
      </div>
    </div>` : "";

  const isComp = (album.section || "").trim().toLowerCase() === "comps";
  const releaseDateHtml = album.releaseDate ? `<span>RELEASE DATE: <b>${esc(album.releaseDate)}</b></span>` : "";
  // The album header's Feature(s) cell can name more than one artist (see
  // coArtistNames()); each rides along on the ARTIST line after its own dot.
  // One that just repeats the tab artist is dropped, so a header cell reading
  // "¥$" on the ¥$ tab adds nothing.
  //
  // Every name here is a link to that artist's page (see goToArtist) - the
  // avatar too, since it's the same target and makes a bigger one. A co-artist
  // with no tab of their own stays plain text rather than linking to a page
  // that would only apologise.
  const coArtists = coArtistNames(album.coArtist)
    .filter(n => n.toLowerCase() !== artistName.trim().toLowerCase());
  const coArtistHtml = coArtists
    .map(n => {
      const known = findArtistByName(n);
      return `<span class="fm-sep">•</span>` + (known
        ? `<b class="fm-artist-link" data-artist="${esc(known.name)}" role="link" tabindex="0" title="Open ${esc(known.name)}">${esc(n)}</b>`
        : `<b>${esc(n)}</b>`);
    })
    .join("");
  // The avatar and the name are one link, so the whole "◯ Playboi Carti" run
  // is a single target (and a single tab stop) rather than two.
  const artistMetaHtml = `<span class="file-meta-artist">ARTIST: <span class="fm-artist-link" data-artist="${esc(artistName)}" role="link" tabindex="0" title="Open ${esc(artistName)}"><span class="fm-avatar cf-artist-avatar"></span><b>${esc(artistName)}</b></span>${coArtistHtml}</span>`;
  const hasDesc = !!(album.description && album.description.trim());
  const hasUpdate = !!(album.updates && album.updates.trim());
  const fileMetaHtml = isComp
    ? `${artistMetaHtml}
       ${releaseDateHtml}
       <span>SONGS: <b>${album.songs.length}</b></span>
       <span>RUNTIME: <b id="runtimeVal">${formatRuntime(totalSeconds)}</b></span>`
    : `${artistMetaHtml}
       <span>SONGS: <b>${album.songs.length}</b></span>
       <span>RUNTIME: <b id="runtimeVal">${formatRuntime(totalSeconds)}</b></span>
       ${releaseDateHtml}`;

  const descHtml = hasDesc ? `
    <div class="album-desc-row" id="albumDescRow">
      <span class="album-desc">${esc(album.description)}</span>
      <button type="button" class="album-desc-more" id="albumDescMore">Read More</button>
    </div>` : "";

  // The album's ⋯ opens the same dropdown the song rows use (.link-menu),
  // with the album-level actions in it instead of the update text the old
  // inline popover showed. An album with neither a description nor an
  // update note has nothing to put here, so it gets no ⋯ at all.
  const albumMenuItems = [
    hasDesc ? `<button type="button" class="link-menu-item album-menu-desc">${ICONS.description}<span>Read Description</span></button>` : "",
    hasUpdate ? `<button type="button" class="link-menu-item album-menu-updates">${ICONS.changelog}<span>View Changelog</span></button>` : "",
    `<button type="button" class="link-menu-item album-menu-copy">${ICONS.link}<span>Copy Album Link</span></button>`,
  ].filter(Boolean).join("");

  const infoMenuHtml = (hasDesc || hasUpdate) ? `
    <div class="link-menu-wrap always-visible">
      <button class="btn album-menu-btn" type="button" title="Album options" aria-label="Album options">⋯</button>
      <div class="link-menu">${albumMenuItems}</div>
    </div>` : "";

  const actionsHtml = `
    <div class="actions">
      ${album.discordLink ? `<a class="btn album-discord-btn" href="${esc(album.discordLink)}" target="_blank" rel="noopener" title="Discord Thread" aria-label="Discord Thread">${ICONS.star}</a>` : ""}
      ${album.downloadLink ? `<a class="btn album-download-btn" href="${esc(toDownloadUrl(album.downloadLink))}" target="_blank" rel="noopener">${ICONS.downloadArrow}Download</a>` : ""}
      ${infoMenuHtml}
    </div>`;

  const rowsHtml = album.songs.map((song, idx) => {
    // Under the song name: the artist + features line, fronted by a plain-text
    // "YouTube Video • …" link when the track has a video (the player bar only
    // keeps the download icon now). Tracks with no features don't have an
    // artist line at all, so there the link stands on its own.
    //
    // When the album header named other artists (see coArtistNames()), they
    // sit between the row's own artist and the feature list, minus any the
    // feature list already names.
    const rowArtist = songArtistName(song, artistName);
    const extraArtists = song.features
      ? coArtists.filter(n => n.toLowerCase() !== rowArtist.trim().toLowerCase()
          && !song.features.toLowerCase().includes(n.toLowerCase()))
      : [];
    const creditNames = [rowArtist, ...extraArtists].join(", ");
    // Both halves go through the same matcher the player bar uses, so a name
    // with a tab of its own is clickable here too and one without stays plain
    // text. The two halves are matched separately, exactly as the bar does it.
    const artistLine = song.features
      ? `${creditLinksHtml(creditNames, 't-credit')}, ${creditLinksHtml(song.features, 't-credit')}`
      : "";
    const ytMark = song.ytLink
      ? `<a class="t-yt" href="${esc(song.ytLink)}" target="_blank" rel="noopener" title="Watch on YouTube"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 22H15C20 22 22 20 22 15V9C22 4 20 2 15 2H9C4 2 2 4 2 9V15C2 20 4 22 9 22Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path fill="currentColor" d="M0 4.75C0 3.784.784 3 1.75 3h20.5c.966 0 1.75.784 1.75 1.75v14.5A1.75 1.75 0 0 1 22.25 21H1.75A1.75 1.75 0 0 1 0 19.25Zm1.75-.25a.25.25 0 0 0-.25.25v14.5c0 .138.112.25.25.25h20.5a.25.25 0 0 0 .25-.25V4.75a.25.25 0 0 0-.25-.25Z"/><path fill="currentColor" d="M9 15.584V8.416a.5.5 0 0 1 .77-.42l5.576 3.583a.5.5 0 0 1 0 .842L9.77 16.005a.5.5 0 0 1-.77-.42Z"/></svg>YouTube Video</a>`
      : "";
    let featuresHtml = "";
    if (ytMark && artistLine) featuresHtml = `<div class="t-features">${ytMark} • ${artistLine}</div>`;
    else if (ytMark) featuresHtml = `<div class="t-features">${ytMark}</div>`;
    else if (artistLine) featuresHtml = `<div class="t-features">${artistLine}</div>`;
    const newTagHtml = isRecentDate(song.releaseDate) ? `<span class="t-new-tag" title="File date within the last week">New</span>` : "";
    const crossedArtists = song.crossListed && song.fromArtist && song.fromArtist !== artistName;
    // The chip's only job is to take a comp song back to the comp it was
    // pulled from (the Original Era cell also files it under edits). A copy
    // that came from an EDITS album - e.g. an edit cross-listed onto another
    // artist's edits - is not a comp listing, so it gets no chip at all.
    const fromComp = song.crossListed && (song.fromSection || "").trim().toLowerCase() === "comps";
    let compTagHtml = "";
    if (fromComp && song.fromAlbum){
      const byHtml = crossedArtists ? ` <span class="ct-by">— ${esc(song.fromArtist)}</span>` : "";
      compTagHtml = `<button type="button" class="t-comp-tag" data-from-album="${esc(song.fromAlbum)}" data-from-artist="${esc(song.fromArtist || artistName)}" data-from-section="${esc(song.fromSection || "")}" aria-label="Open the comp &quot;${esc(song.fromAlbum)}&quot;${crossedArtists ? ` by ${esc(song.fromArtist)}` : ""}"><span class="ct-name">${esc(song.fromAlbum)}</span>${byHtml}</button>`;
    }
    // No "Copy Link" here any more: song links are gone (see the deep-linking
    // comment), and the album's own link is in the header's ⋯ menu.
    const linkMenuItems = [
      song.ytLink ? `<a class="link-menu-item" href="${esc(song.ytLink)}" target="_blank" rel="noopener">${ICONS.youtube}<span>Watch on YouTube</span></a>` : "",
      song.discordLink ? `<a class="link-menu-item" href="${esc(song.discordLink)}" target="_blank" rel="noopener">${ICONS.discord}<span>View Discord Message</span></a>` : "",
      song.playLink ? `<a class="link-menu-item" href="${esc(toDownloadUrl(song.playLink))}" target="_blank" rel="noopener">${ICONS.download}<span>Download</span></a>` : "",
      song.playLink ? `<button type="button" class="link-menu-item queue-next-item" data-idx="${idx}">${ICONS.queueNext}<span>Add to Queue</span></button>` : "",
    ].filter(Boolean).join("");
    const linksMenuHtml = linkMenuItems ? `
      <div class="link-menu-wrap">
        <button class="link-menu-btn" type="button" title="Links" aria-label="Song links">⋯</button>
        <div class="link-menu">${linkMenuItems}</div>
      </div>` : "";
    const playable = !!song.playLink;
    const hasManualLength = !!(song.length && song.length.trim());
    const timeHtml = hasManualLength
      ? esc(song.length)
      : (playable ? `<span class="t-loading">…</span>` : "");
    return `
      <tr data-idx="${idx}" class="${playable ? "" : "no-file"}" title="${playable ? "" : "No source file linked yet"}">
        <td class="num-cell"><button type="button" class="row-play" aria-label="Play"><span class="n">${song.trackNum}</span><span class="p">▶</span></button></td>
        <td class="title-cell"><div class="t-name">${esc(song.name)}${newTagHtml}</div>${featuresHtml}${compTagHtml}</td>
        <td class="notes-cell">${esc(song.notes)}</td>
        <td class="credit-cell">${esc(song.credits)}</td>
        <td class="release-cell">${esc(song.releaseDate)}</td>
        <td class="time-cell">${timeHtml}</td>
        <td class="discord-cell">${linksMenuHtml}</td>
      </tr>`;
  }).join("");

  el('content').innerHTML = `
    <div class="case-file">
      <div class="stamp-row">
        <div class="cover-mount">
          ${coverHtml}
        </div>
        <div class="header-col">
          <div class="stamp-title">${esc(album.name)}</div>
          ${descHtml}
          <div class="file-meta" id="fileMeta">
            ${fileMetaHtml}
          </div>
          ${actionsHtml}
        </div>
      </div>
      <table class="manifest">
        <thead><tr><th>#</th><th>Title</th><th>Notes</th><th>Credits</th><th>File Date</th><th style="text-align:center;" title="Time"><svg class="th-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7V12L14.5 13.5M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z"></path></svg></th><th style="text-align:right;"></th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      ${moreAlbumsHtml}
    </div>`;

  displayedAlbumSongs = album.songs;

  // Puts the description's "Read More" on the same right edge as the
  // runtime below it — no-op for albums with no description.
  alignDescRowToRuntime();

  const artistAvatarEl = el('content').querySelector('.cf-artist-avatar');
  if (artistAvatarEl) applyArtistAvatar(artistAvatarEl, artistName);

  // The header cover opens the enlarged viewer (the player's thumbnail is a
  // different element and stays untouched). Only a real <img> opens it - the
  // "NO COVER ON FILE" fallback has nothing bigger to show.
  //
  // pointerdown rather than click on purpose: the overlay is then already on
  // screen when the button comes back up, so that release is hit-tested
  // against the overlay. That drops the thumbnail's :hover lift and its
  // pointer cursor immediately instead of leaving both stuck until the next
  // mouse move (the click event still fires, but on <body>, so it does not
  // reach the overlay's own click-to-close handler).
  const headerCover = el('content').querySelector('.stamp-row .cover-mount');
  if (headerCover) {
    const openFromCover = () => {
      const coverImg = headerCover.querySelector('img');
      if (coverImg) openCoverViewer(coverImg.src, album.name);
    };
    headerCover.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0) openFromCover();
    });
    // Touch and pen have no cursor to un-stick, so they keep the ordinary
    // click - a press that turns into a scroll must not open the viewer.
    headerCover.addEventListener('click', (e) => {
      if (e.pointerType === 'mouse') return;
      openFromCover();
    });
  }

  // The "More from" row: the cover opens that album, and the badge on it is a
  // second control - it starts the album where it stands (the page doesn't
  // change under you), or toggles when that album is already the one playing,
  // exactly like a Home card's badge. _playAlbum is what cardIsCurrent() reads
  // to decide which badge wears the pause glyph.
  el('content').querySelectorAll('.more-album-card').forEach((cardEl, i) => {
    const moreAlbum = moreAlbums[i];
    cardEl._playAlbum = moreAlbum;
    cardEl.addEventListener('click', (e) => {
      if (e.target.closest('.home-card-play')) {
        if (!toggleCardPlayback(cardEl)) playAlbumFirstTrack(artistName, moreAlbum);
        return;
      }
      selectAlbum(artistName, moreAlbum);
    });
  });
  // Arrows for that row, wired the same way the Home shelves are.
  rowNavSyncs = [];
  wireRowNav(el('content'));
  syncCardPlayBadges();

  const tbody = el('content').querySelector('tbody');
  // Clicking a comp tag jumps to the album the song was originally
  // cross-listed FROM — the origin album, not the one currently on
  // screen. Never starts playback: stopPropagation keeps the row's own
  // double-click handler (which plays the track) from also firing. The
  // origin album is looked up by the data attributes baked into the tag;
  // if that album no longer exists (renamed/removed on the sheet since the
  // cross-list was written), a toast explains why nothing happened.
  tbody.querySelectorAll('.t-comp-tag').forEach(tagEl => {
    tagEl.addEventListener('click', (e) => {
      e.stopPropagation();
      // This click re-renders the album, so a double-click that started here
      // must not also start a track on whatever row ends up under the pointer.
      rowPlaySuppressUntil = performance.now() + 500;
      const fromAlbum = tagEl.dataset.fromAlbum;
      const fromArtist = tagEl.dataset.fromArtist;
      const fromSection = tagEl.dataset.fromSection;
      const match = findAlbumByNames(fromArtist, fromAlbum, fromSection);
      if (!match) {
        showToast("That album isn't on the sheet anymore.");
        return;
      }
      selectAlbum(match.artistName, match.album);
    });
  });
  tbody.querySelectorAll('.queue-next-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      queueSongNext(artistName, album, idx);
    });
  });
  const descMoreBtn = el('albumDescMore');
  if (descMoreBtn) {
    descMoreBtn.addEventListener('click', () => openDescModal(`Description — ${album.name}`, album.description));
  }
  // The album header's ⋯ menu: same dropdown shell as the song rows, but its
  // items open the description / the album's update changelog, or copy the
  // album's own link. Each item only exists when the album has that field.
  const albumMenu = el('content').querySelector('.link-menu-wrap.always-visible');
  if (albumMenu) {
    const descItem = albumMenu.querySelector('.album-menu-desc');
    if (descItem) descItem.addEventListener('click', () => openDescModal(`Description — ${album.name}`, album.description));
    const updatesItem = albumMenu.querySelector('.album-menu-updates');
    if (updatesItem) updatesItem.addEventListener('click', () => openDescModal(`Changelog — ${album.name}`, album.updates, 'updates'));
    const copyItem = albumMenu.querySelector('.album-menu-copy');
    if (copyItem) copyItem.addEventListener('click', () => copyAlbumLink(artistName, album));
  }
  const runtimeEl = el('runtimeVal');
  let liveTotalSeconds = totalSeconds;
  album.songs.forEach((song, idx) => {
    const hasManualLength = !!(song.length && song.length.trim());
    if (hasManualLength || !song.playLink) return;
    probeDuration(song, (secs) => {
      song.length = formatSeconds(secs);
      liveTotalSeconds += secs;
      const row = tbody.querySelectorAll('tr')[idx];
      const cell = row && row.querySelector('.time-cell');
      if (cell) cell.textContent = song.length;
      if (runtimeEl) runtimeEl.textContent = formatRuntime(liveTotalSeconds);
    });
  });
  // Starting a track: the ▶ button in the # column does it on a single click,
  // and a double-click anywhere else on the row does the same. A plain single
  // click is deliberately inert so the row's text stays ordinary selectable
  // text rather than a giant button.
  const startRow = (tr, pauseIfPlaying) => {
    const idx = parseInt(tr.dataset.idx, 10);
    const song = album.songs[idx];
    const isCurrent = !!song && !!song.playLink &&
      currentAlbumSongs === album.songs && currentSongIndex === idx;
    // The # control doubles as a pause button: while its own track is running,
    // a single click there stops it (the equaliser only turns into that pause
    // button on row hover, so this never fights the double-click restart).
    if (pauseIfPlaying && isCurrent && !audioEl.paused) {
      audioEl.pause();
      return;
    }
    // Already loaded track: let playSongAt() keep/resume it, but if it's the
    // one currently running, start it over from the top instead of ignoring
    // the request (double-clicking the playing song = restart).
    const wasPlaying = isCurrent && !audioEl.paused;
    playSongAt(idx, tr, album.songs, artistName, coverUrl, album);
    if (wasPlaying) audioEl.currentTime = 0;
  };

  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('.row-play');
    if (btn) {
      const tr = btn.closest('tr');
      if (tr) startRow(tr, true);
      return;
    }
    // Touch has no double-click, so there a single tap on the row is the
    // play gesture. Desktop keeps the single click inert on purpose, so the
    // row's text stays ordinary selectable text.
    if (!matchMedia('(hover:none)').matches) return;
    if (e.target.closest('.link-menu-wrap, .t-comp-tag, .t-credit, a')) return;
    const row = e.target.closest('tr[data-idx]');
    if (row) startRow(row, true);
  });

  tbody.querySelectorAll('tr').forEach(tr => {
    // A double-click would select the word under the pointer before the row
    // sees its dblclick, leaving a highlighted word behind every time a track
    // is started that way. Blocking the default action of the second press
    // stops that; the first press still starts a normal drag-selection.
    tr.addEventListener('mousedown', (e) => {
      if (e.detail > 1) e.preventDefault();
    });
    tr.addEventListener('dblclick', (e) => {
      // Clicks that just navigated via a comp tag re-render the page; don't
      // treat the tail of such a double-click as a play request.
      if (performance.now() < rowPlaySuppressUntil) return;
      // The # play button starts playback on its own single click, the links
      // dropdown is its own control, and a comp tag or an artist credit is a
      // link elsewhere - none of those should also start a track.
      if (e.target.closest('.link-menu-wrap, .row-play, .t-comp-tag, .t-credit, a')) return;
      // A row double-click always starts over - it never toggles pause.
      startRow(tr, false);
    });
  });

  const playAllBtn = el('playAllBtn');
  if (playAllBtn) {
    playAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = album.songs.findIndex(s => s.playLink);
      if (idx >= 0) playSongAt(idx, tbody.querySelectorAll('tr')[idx], album.songs, artistName, coverUrl, album);
    });
  }

  // If we've navigated back to the album that's actually playing, re-attach
  // the "now playing" row highlight to its freshly-rendered row (the old
  // element was destroyed when this table was rebuilt). This is the only path
  // that restores the tint for a track started from a Home card, since there
  // was no row to mark at the time.
  if (currentAlbumSongs === album.songs && currentSongIndex >= 0) {
    const playingRow = tbody.querySelectorAll('tr')[currentSongIndex];
    if (playingRow) {
      currentRowEl = playingRow;
      playingRow.classList.add('playing');
      setRowPlayingVisual(currentRowEl, !audioEl.paused);
    }
  }
}

/* ---------------- player ---------------- */

/* Marquee scrolling for the title/sub line when text is wider than its box.
   Both lines are held in sync: each waits for the other to finish its leg
   of the trip before either one pauses and reverses. A soft fade is shown
   only on the edge(s) that are actually clipping text at that moment, and the
   fade on the edge the text is leaving is gone by the time the text lands -
   never after it (see marqueeSetLegFade). */
const MARQUEE_HOLD_MS = 3000;
const MARQUEE_SPEED_PX_S = 45;
/* How long a fade takes to appear when it is set outside a scroll. Mirrors the
   .32s on .marquee-mask; a leg overrides it per edge (see marqueeSetLegFade). */
const MQ_FADE_MS = 320;
/* The curve the retiring edge collapses on. NOT the same ease-in-out the
   appearing edge uses, and not an ease-in either - see the note on
   marqueeSetLegFade for why the release has to be spent evenly. This is
   fitted so the last character's opacity rises in a straight line from the
   moment the release starts to the moment the text lands. */
const MQ_RETIRE_EASE = 'cubic-bezier(.1, .25, .65, .85)';
/* Which edge is clipping while the line rests. Only ever used as tokens: the
   actual gradient lives in CSS, where --mq-fade-l/-r are the animatable part.
   There is deliberately no "both" resting state - mid-leg the two edges are
   on different clocks, which marqueeSetLegFade owns. */
const FADE_NONE = 'none';
const FADE_RIGHT = 'right';
const FADE_LEFT = 'left';
let marqueeGeneration = 0;

/* fadePx is the width of the dissolve at a clipping edge; it is scaled per
   line because the title runs at a larger size than the sub/footer text. */
function makeMarquee(maskId, innerId, fadePx){
  return { mask: el(maskId), inner: el(innerId), fade: fadePx, distance: 0, timer: null };
}
const titleMarquee = makeMarquee('playerTitleMask', 'playerTitle', 26);
const subMarquee = makeMarquee('playerSubMask', 'playerSub', 20);

/* Resting states, and every fade that is not part of a scroll: both edges use
   the .32s duration and curve declared on .marquee-mask, in either direction.
   They used to differ (a quicker, front-loaded ease-out for the collapse) so
   the fade would "get out of the way" after the text parked, but that made the
   two halves of the same movement look like different animations: the
   appearing edge glided, the disappearing one dumped most of its change into
   the first few frames and then crawled. */
function marqueeSetFade(m, mode){
  // A leg leaves per-edge duration/delay/curve inline on the mask
  // (marqueeSetLegFade); those must not carry into a resting state, or a later
  // collapse would start late, run long, and on the wrong curve.
  if (m.mask.style.transitionDuration) m.mask.style.transitionDuration = '';
  if (m.mask.style.transitionDelay) m.mask.style.transitionDelay = '';
  if (m.mask.style.transitionTimingFunction) m.mask.style.transitionTimingFunction = '';
  const l = mode === FADE_LEFT ? m.fade + 'px' : '0px';
  const r = mode === FADE_RIGHT ? m.fade + 'px' : '0px';
  // A leg retires an edge by writing 0px straight away and delaying the
  // transition, so that edge's inline value is *already* the new target. When a
  // track change lands mid-leg, writing 0px again is then a no-op and the
  // pending transition keeps its old delay: the fade would sit at full width
  // for the rest of a five-second leg before collapsing. Dropping that
  // transition first makes the value land where this state says it should.
  // Only when the write would be a no-op, though - a real change of value
  // restarts the transition on its own, and cancelling there would turn an
  // ordinary collapse (a window resize, say) into a snap.
  const settle = (prop, value) => {
    if (m.mask.style.getPropertyValue(prop) === value) {
      m.mask.getAnimations().forEach(a => { if (a.transitionProperty === prop) a.cancel(); });
      return;
    }
    m.mask.style.setProperty(prop, value);
  };
  settle('--mq-fade-l', l);
  settle('--mq-fade-r', r);
}

/* Length of one leg, at the fixed scroll speed. */
function marqueeLegMs(m){
  return Math.max(300, (m.distance / MARQUEE_SPEED_PX_S) * 1000);
}

/* The two edges are not doing the same job at the same moment, so they cannot
   share one timing during a leg:
   - the edge the text is running *into* starts clipping on the first frame, so
     it has to arrive at full width straight away;
   - the edge it is running *away from* only stops clipping when the text
     lands. Its collapse used to be kicked off from the transitionend handler,
     i.e. .32s of dissolve that began *after* the text had already parked - a
     smudge that lingered over the final characters and then slid off them.
     That is the ugly half of the movement.
   So the retiring edge is scheduled backwards from the end instead: it shrinks
   over the last MQ_FADE_MS of travel, landing on 0 on the same frame the text
   stops. Same duration and curve as the edge that grows in - the two halves of
   the movement are mirror images, which is what made the growing one read as
   smooth in the first place.

   Why not size the window to the travel the tail needs to reach the band
   (fade / speed)? Tried it: that keeps the band shrinking exactly in step with
   the gap, so the tail sits on the band's inner edge the whole way in and its
   brightness never changes. The release became invisible - the fade just
   quietly stopped being needed.

   Why not let the collapse accelerate towards the end, "slow then fast"? Also
   tried, and it looks worse than it sounds: while the band is still wider than
   the gap the tail sits *inside* it, so holding the band back makes the last
   characters get steadily dimmer for half a second and then snap to full in
   one frame. The fade has to be spent, not deferred.

   So the window is a flat .32s and the curve is fitted to spend it evenly: the
   last character's opacity climbs in a straight line from ~63% (where it sits
   when the release starts) to 100%, arriving on the frame the text stops.
   Ease-in-out - the default for the appearing edge - dumps that whole climb
   into the first 120ms and leaves a quarter of a second of nothing, which is
   what made it read as "no animation at all". */
function marqueeSetLegFade(m, direction, legMs){
  const forward = direction === 'forward';
  const retireMs = Math.min(legMs, MQ_FADE_MS);
  const delayMs = legMs - retireMs;
  // Per-property lists, in the order .marquee-mask declares them: -l first.
  m.mask.style.transitionDuration = forward
    ? `${MQ_FADE_MS}ms, ${retireMs}ms`
    : `${retireMs}ms, ${MQ_FADE_MS}ms`;
  m.mask.style.transitionDelay = forward
    ? `0ms, ${delayMs}ms`
    : `${delayMs}ms, 0ms`;
  const arrive = forward ? '--mq-fade-l' : '--mq-fade-r';
  const retire = forward ? '--mq-fade-r' : '--mq-fade-l';
  // The appearing edge keeps the mask's own ease; only the retiring one gets
  // the fitted curve. Lists are matched to transition-property by index.
  m.mask.style.transitionTimingFunction = forward
    ? `cubic-bezier(.4,0,.2,1), ${MQ_RETIRE_EASE}`
    : `${MQ_RETIRE_EASE}, cubic-bezier(.4,0,.2,1)`;
  m.mask.style.setProperty(arrive, m.fade + 'px');
  m.mask.style.setProperty(retire, '0px');
}

function marqueeSetX(m, x, animated){
  m.inner.style.transition = animated ? `transform ${marqueeLegMs(m)}ms linear` : 'none';
  if (!animated) void m.inner.offsetWidth; // force reflow so the next transition isn't skipped
  m.inner.style.transform = `translateX(${x}px)`;
}

function stopMarquees(){
  marqueeGeneration++;
  [titleMarquee, subMarquee].forEach(m => {
    if (m.timer) { clearTimeout(m.timer); m.timer = null; }
    marqueeSetX(m, 0, false);
    marqueeSetFade(m, FADE_NONE);
  });
}

function marqueeRunLeg(gen, direction){
  if (gen !== marqueeGeneration) return;
  const movers = [titleMarquee, subMarquee].filter(m => m.distance > 0);
  if (movers.length === 0) return;

  let remaining = movers.length;
  const onLegDone = () => {
    if (gen !== marqueeGeneration) return;
    remaining--;
    if (remaining > 0) return;
    const t = setTimeout(() => marqueeRunLeg(gen, direction === 'forward' ? 'back' : 'forward'), MARQUEE_HOLD_MS);
    movers.forEach(m => { m.timer = t; });
  };

  movers.forEach(m => {
    const legMs = marqueeLegMs(m);
    // In transit both edges clip, but the one behind the text is already on its
    // way out - see marqueeSetLegFade.
    marqueeSetLegFade(m, direction, legMs);
    const targetX = direction === 'forward' ? -m.distance : 0;
    marqueeSetX(m, targetX, true);
    const onEnd = (e) => {
      if (e.propertyName !== 'transform') return;
      m.inner.removeEventListener('transitionend', onEnd);
      if (gen === marqueeGeneration) {
        // resting again: only the edge still hiding text should fade
        marqueeSetFade(m, direction === 'forward' ? FADE_LEFT : FADE_RIGHT);
      }
      onLegDone();
    };
    m.inner.addEventListener('transitionend', onEnd);
  });
}

function startMarquees(){
  const gen = ++marqueeGeneration;
  [titleMarquee, subMarquee].forEach(m => {
    if (m.timer) clearTimeout(m.timer);
    marqueeSetX(m, 0, false);
    marqueeSetFade(m, FADE_NONE);
  });

  // Wait a couple of frames so the new text has actually been laid out
  // before measuring, then start the initial hold at the resting position.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (gen !== marqueeGeneration) return;
    [titleMarquee, subMarquee].forEach(m => {
      // Measured on the inner line rather than the mask: the mask's own
      // scrollWidth would also count the slide ghosts parked inside it.
      // The inner is the text box itself, so its scrollWidth is the width
      // the line needs, clipped or not.
      const overflow = m.inner.scrollWidth - m.mask.clientWidth;
      m.distance = overflow > 1 ? overflow : 0;
      marqueeSetFade(m, m.distance > 0 ? FADE_RIGHT : FADE_NONE);
    });
    if (titleMarquee.distance === 0 && subMarquee.distance === 0) return;
    const t = setTimeout(() => marqueeRunLeg(gen, 'forward'), MARQUEE_HOLD_MS);
    titleMarquee.timer = t; subMarquee.timer = t;
  }));
}

window.addEventListener('resize', () => {
  // A resize mid-slide would leave the ghosts hanging at their old travel
  // distance, so drop the slide and let the marquee re-measure the new box.
  cancelPlayerSlide();
  if (el('player').style.display !== 'none') startMarquees();
});

/* ---------------- track-change slide ----------------

   When the bar changes track, the title and artist lines leave as one block
   and the new pair follows in behind them: forward (a song ending, a skip
   ahead) exits left and enters from the right; stepping back reverses it.
   The outgoing lines are cloned into ghosts inside the masks so the real
   spans are free to take the new text straight away; the masks clip both,
   which makes each line a proper viewport instead of relying on a fade.

   The ghosts carry the marquee's current offset so a title that was mid-
   scroll doesn't jump back to its start on the way out, and the box keeps
   the wider of the two pairs for the length of the slide so neither the
   outgoing tail is cut short nor the incoming text starts inside the box. */

const PLAYER_SLIDE_MS = 380;
const PLAYER_SLIDE_SETTLE_MS = 240;
const PLAYER_SLIDE_EASE = 'cubic-bezier(.3,.7,.3,1)';
let playerSlide = null;
let playerSlideEpoch = 0;
/* Direction handed to the next playSongAt() by callers that know better than
   the tracklist comparison (queue, shuffle, random, wrapping past an end). */
let pendingSlideDir = 0;

function playerLineOffset(node){
  const t = getComputedStyle(node).transform;
  if (!t || t === 'none') return 0;
  try { return new DOMMatrixReadOnly(t).m41 || 0; }
  catch (err) {
    const m = t.match(/matrix\(([^)]+)\)/);
    return m ? parseFloat(m[1].split(',')[4]) || 0 : 0;
  }
}

function snapMarqueeFadeNone(m){
  // Cancel any fade transition still in flight first: a leg leaves a delayed
  // transition on the retiring edge (see marqueeSetLegFade), and changing the
  // inline target/duration does not cancel a transition that is already
  // running - the edge would stay faded for the rest of the old leg, right
  // over the incoming line.
  m.mask.getAnimations().forEach(a => {
    if (a.transitionProperty === '--mq-fade-l' || a.transitionProperty === '--mq-fade-r') a.cancel();
  });
  m.mask.style.transitionDuration = '0s';
  m.mask.style.transitionDelay = '0s';
  m.mask.style.transitionTimingFunction = 'linear';
  m.mask.style.setProperty('--mq-fade-l', '0px');
  m.mask.style.setProperty('--mq-fade-r', '0px');
}

function cancelPlayerSlide(){
  playerSlideEpoch++;
  if (!playerSlide) return;
  const s = playerSlide;
  playerSlide = null;
  s.anims.forEach(a => { try { a.cancel(); } catch (err) {} });
  s.ghosts.forEach(g => g.remove());
  if (s.textEl) { s.textEl.style.transition = ''; s.textEl.style.width = ''; }
}

function startPlayerTextSlide(dir, oldTitleHtml, oldSubHtml, oldW){
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const textEl = el('playerTitleMask').parentElement;
  const lines = [titleMarquee, subMarquee];
  const oldHtml = [oldTitleHtml, oldSubHtml];

  // Stop the marquee where it stands; the old lines are captured below.
  marqueeGeneration++;
  lines.forEach(m => { if (m.timer) { clearTimeout(m.timer); m.timer = null; } });
  snapMarqueeFadeNone(titleMarquee);
  snapMarqueeFadeNone(subMarquee);

  const newW = textEl.getBoundingClientRect().width;
  const x0 = lines.map(m => playerLineOffset(m.inner));

  const ghosts = [];
  let travel = Math.max(oldW, newW, 1);
  lines.forEach((m, i) => {
    const ghost = document.createElement('div');
    ghost.className = m.inner.className + ' player-line-ghost';
    ghost.innerHTML = oldHtml[i];
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.transform = `translateX(${x0[i]}px)`;
    m.mask.appendChild(ghost);
    ghosts.push(ghost);
  });
  // Widths are readable now that the ghosts are laid out. A ghost's right
  // edge is x0 + its own width; the travel has to carry that past zero, and
  // the incoming line starts a full travel away so it is hidden at the start.
  ghosts.forEach((g, i) => {
    travel = Math.max(travel, x0[i] + g.getBoundingClientRect().width);
  });
  travel = Math.ceil(travel) + 2;

  // Hold the wider box for the slide. When the new pair is wider the box
  // opens along with the slide instead of jumping open up front.
  if (Math.abs(oldW - newW) > 0.5) {
    textEl.style.width = oldW + 'px';
    if (newW > oldW) {
      textEl.style.transition = `width ${PLAYER_SLIDE_MS}ms ${PLAYER_SLIDE_EASE}`;
      void textEl.offsetWidth;
      textEl.style.width = newW + 'px';
    }
  }

  const epoch = ++playerSlideEpoch;
  const opts = { duration: PLAYER_SLIDE_MS, easing: PLAYER_SLIDE_EASE, fill: 'both' };
  const anims = [];
  lines.forEach((m, i) => {
    marqueeSetX(m, 0, false);
    anims.push(ghosts[i].animate([
      { transform: `translateX(${x0[i]}px)` },
      { transform: `translateX(${x0[i] - dir * travel}px)` }
    ], opts));
    anims.push(m.inner.animate([
      { transform: `translateX(${dir * travel}px)` },
      { transform: 'translateX(0px)' }
    ], opts));
  });

  const slide = { anims, ghosts, textEl, oldW, newW, epoch };
  playerSlide = slide;
  let remaining = anims.length;
  anims.forEach(a => a.addEventListener('finish', () => {
    if (playerSlide !== slide) return;
    if (--remaining > 0) return;
    finishPlayerSlide(slide);
  }));
  return true;
}

function finishPlayerSlide(slide){
  if (playerSlide !== slide) return;
  playerSlide = null;
  slide.anims.forEach(a => { try { a.cancel(); } catch (err) {} });
  slide.ghosts.forEach(g => g.remove());
  const { textEl, oldW, newW, epoch } = slide;
  if (Math.abs(oldW - newW) > 0.5) {
    if (newW > oldW) {
      // Already at the new width; the inline override has done its job.
      textEl.style.transition = '';
      textEl.style.width = '';
    } else {
      textEl.style.transition = `width ${PLAYER_SLIDE_SETTLE_MS}ms cubic-bezier(.4,0,.2,1)`;
      void textEl.offsetWidth;
      textEl.style.width = newW + 'px';
      const settle = () => {
        if (playerSlideEpoch !== epoch) return;
        textEl.style.transition = '';
        textEl.style.width = '';
      };
      textEl.addEventListener('transitionend', function onEnd(e){
        if (e.propertyName !== 'width') return;
        textEl.removeEventListener('transitionend', onEnd);
        settle();
      });
      setTimeout(settle, PLAYER_SLIDE_SETTLE_MS + 90);
    }
  }
  startMarquees();
}

/* ---------------- cover flip ----------------

   When a track brings a different cover with it, the artwork turns over like
   a card in step with the text slide: the first half rotates it edge-on, the
   new image is swapped in while it is invisible, and the second half turns
   it face-on again. Forward turns the same way the lines travel; stepping
   back mirrors it. A single <img> is enough for that - at the midpoint the
   element is edge-on, so resetting the rotation to the mirror angle and
   swapping src in one go reads as one continuous half-turn.

   The incoming image is preloaded before the turn starts so the face-on half
   never reveals an undecoded picture. */

const PLAYER_COVER_FLIP_MS = PLAYER_SLIDE_MS;
const PLAYER_COVER_HALF_MS = PLAYER_COVER_FLIP_MS / 2;
let playerCoverFlip = null;

function cancelPlayerCoverFlip(){
  if (!playerCoverFlip) return;
  const f = playerCoverFlip;
  playerCoverFlip = null;
  f.anims.forEach(a => { try { a.cancel(); } catch (err) {} });
  // If the turn was cancelled before the swap, land on the cover it was
  // heading for so the next flip starts from what the track actually owns.
  if (f.next !== null && !f.swapped) {
    const img = el('playerCover');
    if (f.next) img.src = f.next; else img.removeAttribute('src');
  }
}

function setPlayerCover(url, dir, animate){
  const img = el('playerCover');
  const next = url || '';
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Drop any turn still in flight first; it lands on the cover it was
  // heading for, which is the one this change starts from.
  cancelPlayerCoverFlip();
  const cur = img.getAttribute('src') || '';
  const same = next === cur;
  if (!animate || reduce || (same && !next)) {
    if (next) { if (img.getAttribute('src') !== next) img.src = next; }
    else img.removeAttribute('src');
    return;
  }

  const flip = { anims: [], next, swapped: false };
  playerCoverFlip = flip;

  const turn = dir < 0 ? 90 : -90;
  const start = () => {
    if (playerCoverFlip !== flip) return;
    const first = img.animate([
      { transform: 'rotateY(0deg)' },
      { transform: `rotateY(${turn}deg)` }
    ], { duration: PLAYER_COVER_HALF_MS, easing: 'cubic-bezier(.45,.05,.75,.55)', fill: 'both' });
    flip.anims.push(first);
    first.finished.then(() => {
      if (playerCoverFlip !== flip) return;
      // Edge-on: the swap is invisible. The second half starts from the
      // mirror angle, which looks identical at 90deg, and turns to face-on.
      flip.swapped = true;
      if (next) img.src = next; else img.removeAttribute('src');
      const second = img.animate([
        { transform: `rotateY(${-turn}deg)` },
        { transform: 'rotateY(0deg)' }
      ], { duration: PLAYER_COVER_HALF_MS, easing: 'cubic-bezier(.25,.45,.35,1)', fill: 'both' });
      flip.anims.push(second);
      first.cancel();
      second.finished.then(() => {
        if (playerCoverFlip !== flip) return;
        playerCoverFlip = null;
        second.cancel();
      }).catch(() => {});
    }).catch(() => {});
  };

  // Only a genuinely different image needs waiting for; a track from the same
  // album turns the cover it already has, and no-cover turns at once.
  if (next && !same) {
    const pre = new Image();
    let done = false;
    const go = () => { if (done) return; done = true; start(); };
    pre.onload = go;
    pre.onerror = go;
    pre.src = next;
  } else {
    start();
  }
}

// The sidebar's disclaimer used to be a scrolling line (the same marquee the
// player's title uses) because it had to fit in one 46px row. It wraps inside
// the info panel now, so that whole second marquee - counter, timer and the
// resize hook that re-measured it - is gone.

function resetRowVisual(rowEl){
  if (!rowEl) return;
  rowEl.classList.remove('playing');
  rowEl.classList.remove('playing-now');
  // A row on one of the collection tabs has a cover where the # was, so there
  // is no number to put back (and no data-idx to look one up with).
  const cell = rowEl.querySelector('.num-cell');
  if (!cell) return;
  const num = currentAlbumSongs[parseInt(rowEl.dataset.idx,10)].trackNum;
  cell.innerHTML = `<button type="button" class="row-play" aria-label="Play"><span class="n">${num}</span><span class="p">▶</span></button>`;
}

function setRowPlayingVisual(rowEl, playing){
  const cell = rowEl.querySelector('.num-cell');
  if (!cell) {
    // Collection row: there's no # cell to swap, so the cover carries the
    // state instead - scrim plus equaliser while the track is actually
    // running, plain artwork the moment it's paused.
    rowEl.classList.toggle('playing-now', !!playing);
    return;
  }
  if (playing) {
    // Equaliser normally; the pause glyph takes over on row hover via CSS.
    cell.innerHTML = `<button type="button" class="row-play" aria-label="Pause"><span class="eq"><span></span><span></span><span></span></span><svg class="row-pause" viewBox="0 0 10.1 11.25" aria-hidden="true"><rect x="0" y="0" width="3.4" height="11.25" rx="0.9"/><rect x="6.7" y="0" width="3.4" height="11.25" rx="0.9"/></svg></button>`;
  } else {
    cell.innerHTML = `<button type="button" class="row-play" aria-label="Play"><span class="p" style="display:inline-block;">▶</span></button>`;
  }
}

function playSongAt(idx, rowEl, songs, artistName, albumCoverUrl, album, fromQueue, autoplay = true){
  // Consumed up front so a hint can never leak onto a later, unrelated start.
  const slideHint = pendingSlideDir;
  pendingSlideDir = 0;
  // songs/artistName/albumCoverUrl/album are only passed explicitly when the user
  // is starting playback from an album's page (a real click) or when the
  // queue is being consumed (see fromQueue below). Calls that are just
  // continuing whatever's already playing (prev/next/shuffle/repeat) omit
  // them, so they fall back to whatever album is actually loaded right
  // now — never to whatever the user happens to be browsing.
  // Starting one specific track is a decision, and it ends a random run.
  // playRandomSong() re-arms the mode after this call returns.
  randomPlayback = false;

  const explicitSongs = songs !== undefined;
  if (songs === undefined) songs = currentAlbumSongs;
  if (artistName === undefined) artistName = currentArtistName;
  if (albumCoverUrl === undefined) albumCoverUrl = currentAlbumCover;

  const song = songs[idx];
  if (!song || !song.playLink) { showToast("No source file linked for this song yet."); return; }
  if (isDemoMode && song.playLink === "#") { showToast("This is demo data — connect your sheet to enable real playback."); return; }

  // The bar's title/artist lines slide from one track to the next; remember
  // what they were showing, and where in the tracklist we were coming from,
  // before anything below overwrites either.
  const prevSongs = currentAlbumSongs;
  const prevIdx = currentSongIndex;
  cancelPlayerSlide();
  const barWasVisible = el('player').style.display !== 'none';
  const playerTextEl = el('playerTitleMask').parentElement;
  const oldBarW = barWasVisible ? playerTextEl.getBoundingClientRect().width : 0;
  const oldTitleHtml = el('playerTitle').innerHTML;
  const oldSubHtml = el('playerSub').innerHTML;

  // If the track that's starting is one sitting in the queue, it's
  // happening now — pull it out so it doesn't play again later. Covers
  // the user manually clicking that exact row directly, not just the
  // queue being consumed further down via stepTrack()/the 'ended' handler
  // (which already remove it from songQueue themselves before calling
  // this).
  const queuedPos = songQueue.findIndex(q => q.songs === songs && q.idx === idx);
  if (queuedPos !== -1) {
    songQueue.splice(queuedPos, 1);
    renderQueuePanel();
  }

  // A real, explicit navigation away from whatever the queue was about to
  // resume (the user clicked a specific row/shared link rather than this
  // call being the queue consuming itself) makes that saved "resume to
  // the old album" plan stale, so drop it — the newly-picked track is the
  // new context from here on.
  if (explicitSongs && !fromQueue) resumeContext = null;

  if (currentRowEl && currentRowEl !== rowEl) resetRowVisual(currentRowEl);

  const src = toStreamUrl(song.playLink);
  if (currentSongIndex !== idx || currentAlbumSongs !== songs || !audioEl.src.includes(src)) {
    audioEl.src = src;
  }
  // autoplay:false is only used when the bar is being put back the way the
  // visitor left it - the track is loaded and seeked, not started.
  if (autoplay) audioEl.play().catch(() => showToast("Couldn't start playback — the source link may be broken."));

  currentAlbumSongs = songs;
  currentAlbumCover = albumCoverUrl;
  currentArtistName = artistName;
  if (album) { currentAlbumName = album.name; currentAlbumSection = album.section || ""; }
  currentSongIndex = idx;
  currentRowEl = rowEl;
  if (rowEl) rowEl.classList.add('playing');

  el('player').style.display = 'flex';
  // The bar and the tab title speak the name, so the rating emoji stays out
  // of them; the row it came from still shows it.
  el('playerTitle').textContent = plainSongName(song.name);
  // The artist line names whoever the track is really by. A cross-listed
  // copy keeps its own artist here too (see songArtistName); the album
  // title, cover and share link still describe the tab it's filed under.
  const shownArtist = songArtistName(song, currentArtistName);
  // Any artist named in the album header's Feature(s) cell (see
  // coArtistNames()) is credited here too, and in the tab title. Skipped only
  // when the feature list already names them, so nothing repeats.
  const shownCoArtists = coArtistNames(
    albumCoArtistFor(currentArtistName, currentAlbumName, currentAlbumSection)
    || String((album && album.coArtist) || "").trim()
  ).filter(n => n.toLowerCase() !== shownArtist.trim().toLowerCase()
    && !String(song.features || "").toLowerCase().includes(n.toLowerCase()));
  const shownCredit = [shownArtist, ...shownCoArtists].join(", ");
  // Both halves of the line go through the same matcher, so on a collab album
  // "Lil Uzi Vert, Playboi Carti" is two links rather than one. Set before
  // startMarquees() below so the marquee measures the finished line.
  el('playerSubArtist').innerHTML = creditLinksHtml(shownCredit);
  el('playerSubFeatures').innerHTML = song.features ? ", " + creditLinksHtml(song.features) : "";
  // Slide the lines only when the bar was already up showing something else,
  // and only for a real start (the restored, paused track just appears).
  const linesChanged = oldTitleHtml !== el('playerTitle').innerHTML
    || oldSubHtml !== el('playerSub').innerHTML;
  const slideDir = slideHint === 1 || slideHint === -1
    ? slideHint
    : (prevSongs === songs && prevIdx >= 0 && idx < prevIdx ? -1 : 1);
  let slid = false;
  if (barWasVisible && autoplay && linesChanged) {
    slid = startPlayerTextSlide(slideDir, oldTitleHtml, oldSubHtml, oldBarW);
  }
  // Tab title: the site's own title first, then what is playing.
  // "❤︎ — Song Title • Artist Name"
  document.title = `${DEFAULT_TITLE} — ${plainSongName(song.name)} • ${shownCredit}${song.features ? ", " + song.features : ""}`;
  // Same title/artist/cover the player bar just took, handed to the OS -
  // this is what a phone's lock screen and a desktop's "now playing" panel
  // actually display.
  updateMediaSessionMetadata(song, shownCredit, currentAlbumName, currentAlbumCover);
  syncMediaSessionState();
  syncMediaSessionPosition(true);
  // A slide kicks the marquee off itself once the lines have landed.
  if (!slid) startMarquees();
  // The artwork turns over on every real track change - including within one
  // album, where the same cover simply turns back to face the room again.
  const trackChanged = prevSongs !== songs || prevIdx !== idx;
  setPlayerCover(currentAlbumCover || '', slideDir, barWasVisible && autoplay && trackChanged);
  // The player bar only carries the download icon now — the YouTube link is
  // surfaced in the song row itself ("YouTube Video • Artist, Features").
  const downloadBtn = el('playerDownload');
  if (song.playLink) { downloadBtn.href = toDownloadUrl(song.playLink); downloadBtn.style.display = 'inline-flex'; }
  else downloadBtn.style.display = 'none';
  // Skipping with the box open would leave it describing the previous track.
  if (songInfoModal.classList.contains('open')) renderSongInfo();
  // The card that owns this album (or artist) now wears the pause glyph. Done
  // here as well as on the play/pause events, because swapping one track for
  // another while it's playing fires neither.
  syncCardPlayBadges();
  // A fresh start remembers this track from second zero, so closing right after
  // picking something can't restore the previous song's position.
  if (autoplay) savePlaybackState(0);
}

/* ---------------- what was playing last time ----------------

   The bar comes back the way it was left: same track, same timestamp, paused.
   It has to be paused - a page load carries no user gesture, so starting sound
   on its own would be blocked by the browser anyway, and would be rude besides.
   Only the player is restored; the route is left alone, so a link to an album
   still lands on that album.

   Written on a 5s throttle while playing, and immediately on pause, on a seek,
   and on pagehide - that last one is what catches "closed the tab mid-song",
   including the mobile case where the page is killed rather than unloaded. */

const LAST_PLAYBACK_KEY = 'archiveLastPlayback';
const LAST_PLAYBACK_SAVE_MS = 5000;
let lastPlaybackSavedAt = 0;
let pendingRestoreTime = 0;

function savePlaybackState(timeOverride){
  if (!currentAlbumSongs || currentSongIndex < 0) return;
  const song = currentAlbumSongs[currentSongIndex];
  if (!song || !song.playLink) return;
  // A finished track is remembered from the top: restoring the last frame of
  // it would leave the bar one press away from firing 'ended' again.
  const time = Number.isFinite(timeOverride)
    ? timeOverride
    : (audioEl.ended ? 0 : audioEl.currentTime);
  try {
    localStorage.setItem(LAST_PLAYBACK_KEY, JSON.stringify({
      artist: currentArtistName || '',
      album: currentAlbumName || '',
      section: currentAlbumSection || '',
      idx: currentSongIndex,
      // The raw name, so it can be matched back to a row later - the sheet is
      // free to reorder an album between visits.
      name: song.name || '',
      // The file and the file date pin down which row of a name it was: an
      // album can hold two rows with the same name, and the name alone would
      // hand the bar back to the wrong one.
      link: song.playLink || '',
      date: song.releaseDate || '',
      time: Number.isFinite(time) && time > 0 ? time : 0
    }));
    lastPlaybackSavedAt = Date.now();
  } catch (err) { /* storage unavailable - nothing to remember with */ }
}

function readLastPlayback(){
  try {
    const raw = localStorage.getItem(LAST_PLAYBACK_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return saved && typeof saved === 'object' ? saved : null;
  } catch (err) { return null; }
}

function clearLastPlayback(){
  try { localStorage.removeItem(LAST_PLAYBACK_KEY); } catch (err) { /* ignore */ }
}

/* Repaints the bar for a position set while paused - a paused element doesn't
   reliably emit timeupdate for a seek. */
function paintSeekUI(){
  const dur = audioEl.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  paintSeekProgress();
  el('durTime').textContent = formatSeconds(dur);
  syncMediaSessionPosition(true);
}

function applyPendingRestoreTime(){
  if (!pendingRestoreTime) return;
  const wanted = pendingRestoreTime;
  pendingRestoreTime = 0;
  const dur = audioEl.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  // Stopping inside the last second and a half would just fire 'ended' the
  // moment anything was pressed, so treat that as "start it over".
  audioEl.currentTime = wanted >= dur - 1.5 ? 0 : Math.min(wanted, dur);
  paintSeekUI();
}

/* Which row was playing - not just which song. An album can hold two rows
   with the same name (a re-edit filed under a title the album already uses),
   and a tab can hold two blocks with the same album name, so neither the name
   nor the block on its own says which of them the bar was sitting on. The
   file is the one thing each row has to itself, so that is matched first;
   name + file date, then the bare name, are only fallbacks for a save written
   before the link was stored, or for a row whose file has since been
   re-uploaded. */
function findSavedTrack(saved){
  const artist = findArtistByName(saved.artist);
  if (!artist) return null;
  const albumKey = String(saved.album || '').trim().toLowerCase();
  if (!albumKey) return null;
  const blocks = (DATA[artist.name] || [])
    .filter(a => !a.isDivider && a.name.trim().toLowerCase() === albumKey);
  if (!blocks.length) return null;

  const link = String(saved.link || '').trim();
  if (link) {
    for (const album of blocks) {
      const idx = (album.songs || []).findIndex(s => String(s.playLink || '').trim() === link);
      if (idx !== -1) return { artistName: artist.name, album, idx };
    }
  }

  const name = String(saved.name || '');
  const date = String(saved.date || '').trim();
  if (name && date) {
    for (const album of blocks) {
      const idx = (album.songs || []).findIndex(s =>
        String(s.name || '') === name && String(s.releaseDate || '').trim() === date);
      if (idx !== -1) return { artistName: artist.name, album, idx };
    }
  }

  // Same name, no usable file or date: the block the section names, and inside
  // it the name, then the saved index.
  const sectionKey = String(saved.section || '').trim().toLowerCase();
  const album = (sectionKey && blocks.find(a => (a.section || '').trim().toLowerCase() === sectionKey))
    || blocks[0];
  const songs = album.songs || [];
  let idx = name ? songs.findIndex(s => String(s.name || '') === name) : -1;
  if (idx === -1) idx = Number(saved.idx);
  return { artistName: artist.name, album, idx };
}

function restorePlaybackState(){
  // Something is already loaded (a very slow boot, or the visitor got there
  // first) - theirs wins.
  if (currentSongIndex >= 0) return false;
  const saved = readLastPlayback();
  if (!saved) return false;
  const found = findSavedTrack(saved);
  if (!found) { clearLastPlayback(); return false; }
  const songs = found.album.songs || [];
  const idx = found.idx;
  const song = songs[idx];
  if (!song || !song.playLink) { clearLastPlayback(); return false; }
  if (isDemoMode && song.playLink === '#') return false;

  pendingRestoreTime = Math.max(0, Number(saved.time) || 0);
  // Trailing false is autoplay: load it, don't start it.
  playSongAt(idx, null, songs, found.artistName, (found.album.cover || '').trim(), found.album, false, false);
  // A reload on the album's own page already has the row on screen to mark;
  // playSongAt() was handed no row, so it can't do it itself.
  const row = currentPlayingRowEl(currentSongIndex);
  if (row) { currentRowEl = row; row.classList.add('playing'); }
  // Metadata may already be there (a cached file), in which case the seek can
  // happen now rather than in the loadedmetadata handler.
  if (audioEl.readyState >= 1) applyPendingRestoreTime();
  else savePlaybackState(pendingRestoreTime);
  return true;
}

audioEl.addEventListener('timeupdate', () => {
  if (Date.now() - lastPlaybackSavedAt < LAST_PLAYBACK_SAVE_MS) return;
  savePlaybackState();
});
audioEl.addEventListener('pause', () => savePlaybackState());
audioEl.addEventListener('seeked', () => savePlaybackState());
window.addEventListener('pagehide', () => savePlaybackState());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') savePlaybackState();
});

/* ---------------- playing straight from a card ----------------

   The badge on a card starts a track without opening anything, so the row
   element these hand to playSongAt is null - there is no table on screen to
   highlight. Everything else about the call stays explicit, so the player bar,
   the queue and the media-session metadata all describe the right album, and
   if that album is opened while the track is playing, renderCaseFile
   re-attaches the row highlight by matching the songs array it was given.

   The card whose album (or artist) is the one currently loaded is the
   exception: there the badge is a pause button instead, and clicking it
   toggles - pause while it plays, resume while it's paused - rather than
   starting something else. */

// Is this card the thing that's loaded right now? Album cards are matched by
// the songs array itself, the same identity the album page uses; artist cards
// by the artist the playing album is filed under.
function cardIsCurrent(card){
  if (currentSongIndex < 0 || !currentAlbumSongs) return false;
  if (card._playSong) {
    return card._playSong.album.songs === currentAlbumSongs && card._playSong.idx === currentSongIndex;
  }
  if (card._playAlbum) return card._playAlbum.songs === currentAlbumSongs;
  if (card._playArtist) return card._playArtist === currentArtistName;
  return false;
}

// Hands the badge's clicks back to playback when it already owns the track.
// Returns false when it didn't handle it, so the caller can start something.
function toggleCardPlayback(card){
  if (!cardIsCurrent(card)) return false;
  if (audioEl.paused) audioEl.play().catch(() => {});
  else audioEl.pause();
  return true;
}

// Keeps every badge in step with playback: the loaded card wears a pause
// glyph while it plays, everything else a play glyph. Cheap enough to run on
// each play/pause and at the end of every render - it only walks the cards on
// screen and bails out of the ones already showing the right state.
function syncCardPlayBadges(){
  const playing = !!currentAlbumSongs && currentSongIndex >= 0 && !audioEl.paused;
  // The album page's "More from" cards carry the same badge, so they walk here
  // too - the one that's playing turns into a pause button like any other.
  document.querySelectorAll('.home-card, .more-album-card').forEach(card => {
    const badge = card.querySelector('.home-card-play');
    if (!badge) return;
    const state = cardIsCurrent(card) && playing ? 'pause' : 'play';
    if (badge.dataset.state === state) return;
    badge.dataset.state = state;
    badge.innerHTML = cardBadgeSvg(state);
    if (state === 'pause') badge.title = 'Pause';
    else if (badge.dataset.tip) badge.title = badge.dataset.tip;
    else badge.removeAttribute('title');
  });
}

function playAlbumFirstTrack(artistName, album){
  // The first track that actually has a file, not literally row 1 - the same
  // rule the album page's Play All button uses.
  const idx = album.songs.findIndex(s => s.playLink);
  if (idx < 0) { showToast("No source file linked for this album yet."); return; }
  playSongAt(idx, null, album.songs, artistName, (album.cover || "").trim(), album);
}

// One track, straight off a card that stands for that track. No row element
// is handed over: the card lives on Home rather than on the album page, so
// there is no track row anywhere to paint as the one playing.
function playHomeTrack(track){
  playSongAt(track.idx, null, track.album.songs, track.artistName,
    (track.album.cover || "").trim(), track.album);
}

function playFromHomeCard(rowKey, item){
  if (rowKey === 'artists') { playRandomArtistTrack(item.name); return; }
  if (rowKey === 'new' || rowKey === 'marked') { playHomeTrack(item); return; }
  // Re-resolved against DATA, exactly like the card's own click, so a
  // background refresh that moved or deleted the album can't be played from a
  // stale snapshot.
  const match = findAlbumByNames(item.artistName, item.album.name, item.album.section);
  if (!match) { showToast("That album isn't on the sheet anymore."); return; }
  playAlbumFirstTrack(match.artistName, match.album);
}

// "Play this artist": one track drawn from anywhere in their catalogue - every
// non-divider album, cross-listed copies included, since those are songs their
// page lists too.
function playRandomArtistTrack(artistName){
  const pool = [];
  for (const album of DATA[artistName] || []) {
    if (album.isDivider) continue;
    album.songs.forEach((song, idx) => { if (song.playLink) pool.push({ album, idx }); });
  }
  if (!pool.length) { showToast(`No source file linked for ${artistName} yet.`); return; }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  playSongAt(pick.idx, null, pick.album.songs, artistName,
    (pick.album.cover || "").trim(), pick.album);
}

// Where every artist link in the page goes: the player bar's credit line, the
// artist cards on Home and the Artists tab, and the ARTIST: line of an album
// page. Names arrive as text, so they're matched case-insensitively against
// the tabs; a name that isn't a tab any more (or has nothing left on the
// sheet) says so rather than dead-ending on an empty page.
function goToArtist(artist){
  const match = findArtistByName(artist);
  if (!match || !artistAlbumCount(match.name)) {
    showToast("That artist isn't on the sheet anymore.");
    return;
  }
  // Already looking at it - re-rendering would only throw the page back to the
  // top (and reload the portrait) for nothing.
  if (selectedArtistPage === match.name && el('artistView')) return;
  showArtist(match.name);
}

// One delegated handler for every artist link in the page - the player bar's
// credit line and the ARTIST: line on an album page alike. Only the runs the
// render marked with data-artist are hit, so a click on the ", " between two
// names, or on a feature with no tab of their own, does nothing.
document.addEventListener('click', (e) => {
  const hit = e.target.closest('[data-artist]');
  if (hit) goToArtist(hit.dataset.artist);
});

// The same links answer Enter when they're reached by keyboard. Only the album
// page's links are tab stops (the player bar's credit line is inside the
// marquee and isn't), so this is the keyboard half of the pair above. Enter
// only, not Space: these are marked up as links, and Space is already
// play/pause for the whole page.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const hit = e.target.closest && e.target.closest('[data-artist]');
  if (!hit) return;
  e.preventDefault();
  goToArtist(hit.dataset.artist);
});

// Clicking the song name or the cover in the player bar jumps to the album the
// track is playing from — same navigation as the search results' "go to album"
// button, and it never touches playback. If that album is already the one on
// screen, re-rendering it would only fling the page back to the top, so the
// playing row is scrolled into view instead.
function goToPlayingAlbum(){
  if (currentSongIndex < 0 || !currentAlbumName) return;
  const match = findAlbumByNames(currentArtistName, currentAlbumName, currentAlbumSection);
  if (!match) { showToast("That album isn't on the sheet anymore."); return; }
  const alreadyThere = selectedArtistName === match.artistName
    && selectedAlbumName === match.album.name
    && selectedAlbumSection === (match.album.section || "");
  if (alreadyThere && currentRowEl && currentRowEl.isConnected) {
    currentRowEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } else {
    selectAlbum(match.artistName, match.album);
  }
}
el('playerTitle').addEventListener('click', goToPlayingAlbum);
el('playerCover').addEventListener('click', goToPlayingAlbum);

el('playPauseBtn').addEventListener('click', () => {
  if (!audioEl.src) return;
  if (audioEl.paused) audioEl.play(); else audioEl.pause();
});

// Spacebar play/pause — ignored while typing in the search bar or any
// other text field, and while a modifier key is held (so browser/OS
// shortcuts like Ctrl+Space still work normally).
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' && e.key !== ' ') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
  if (!audioEl.src) return;
  e.preventDefault();
  if (audioEl.paused) audioEl.play(); else audioEl.pause();
});
// Up/Down scroll the page, Escape closes the changelog panel. .main is
// the only pane that actually scrolls (the page itself never does —
// see the comment in selectAlbum()), except while the changelog panel
// is open, in which case Up/Down scroll that instead, since it's the
// thing on top. Ignored while typing in a field so it doesn't fight
// with normal text-cursor movement.
//
// This animates scrollTop by hand over a short, fixed duration instead
// of using `behavior:'smooth'` — the browser's built-in smooth scroll
// re-negotiates its own (much longer) easing curve on every call, so
// holding the key, which fires a new keydown every ~30-50ms, kept
// stacking overlapping animations that took a second or two to settle.
// Tracking one shared target here means repeated presses just extend
// the same short glide instead of restarting it.
const ARROW_SCROLL_AMOUNT = 70;
const ARROW_SCROLL_DURATION = 180; // ms — quick, but still a visible glide rather than an instant jump
let arrowScrollEl = null;
let arrowScrollTarget = null;
let arrowScrollFrame = null;

function animateArrowScroll(){
  const scrollEl = arrowScrollEl;
  const target = arrowScrollTarget;
  const startPos = scrollEl.scrollTop;
  const startTime = performance.now();
  if (arrowScrollFrame) cancelAnimationFrame(arrowScrollFrame);
  function step(now){
    const progress = Math.min((now - startTime) / ARROW_SCROLL_DURATION, 1);
    const eased = 1 - Math.pow(1 - progress, 3); // easeOutCubic: quick start, gentle stop
    scrollEl.scrollTop = startPos + (target - startPos) * eased;
    if (progress < 1) {
      arrowScrollFrame = requestAnimationFrame(step);
    } else {
      arrowScrollFrame = null;
      arrowScrollTarget = null;
    }
  }
  arrowScrollFrame = requestAnimationFrame(step);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeChangelogPanel(); return; }

  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

  const changelogModal = el('changelogModal');
  // Whichever pane is showing owns the scroll - the hidden one has no height.
  const scrollEl = (changelogModal && changelogModal.classList.contains('open'))
    ? (changelogModal.querySelector('.changelog-list:not([hidden])') || el('changelogList'))
    : document.querySelector('.main');
  if (!scrollEl) return;
  e.preventDefault();

  // Switching panes (e.g. the changelog opens mid-scroll) drops any
  // animation still chasing a target on the old one.
  if (scrollEl !== arrowScrollEl) {
    if (arrowScrollFrame) cancelAnimationFrame(arrowScrollFrame);
    arrowScrollFrame = null;
    arrowScrollTarget = null;
    arrowScrollEl = scrollEl;
  }

  // Build off the in-flight target (not the currently-rendered
  // scrollTop, which lags behind it mid-animation) so a quick second
  // tap extends the same glide instead of yanking it back to wherever
  // the animation happened to be.
  const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
  const base = arrowScrollTarget !== null ? arrowScrollTarget : scrollEl.scrollTop;
  const delta = e.key === 'ArrowUp' ? -ARROW_SCROLL_AMOUNT : ARROW_SCROLL_AMOUNT;
  arrowScrollTarget = Math.max(0, Math.min(maxScroll, base + delta));
  animateArrowScroll();
});

audioEl.addEventListener('play', () => {
  el('playPauseBtn').innerHTML = ICONS.pause;
  if (currentRowEl) setRowPlayingVisual(currentRowEl, true);
  syncCardPlayBadges();
  syncMediaSessionState();
  syncMediaSessionPosition(true);
  // Drives the seek fill every frame while the track plays (see
  // tickSeekFrame); without it the bar would only move on timeupdate.
  startSeekLoop();
});
audioEl.addEventListener('pause', () => {
  el('playPauseBtn').innerHTML = ICONS.play;
  if (currentRowEl) setRowPlayingVisual(currentRowEl, false);
  syncCardPlayBadges();
  syncMediaSessionState();
  stopSeekLoop();
});

// Playable-track lookup used by shuffle/repeat below.
function playableIndices(){
  if (!currentAlbumSongs) return [];
  const out = [];
  currentAlbumSongs.forEach((s, i) => { if (s.playLink) out.push(i); });
  return out;
}

// Looks up the on-screen row for a track in the currently-playing album,
// but only if that album is actually what's displayed right now — if the
// user has browsed to a different album's page, there's no matching row
// to highlight, so this returns null instead of grabbing some unrelated
// row from whatever tracklist happens to be on screen.
function currentPlayingRowEl(idx){
  if (displayedAlbumSongs !== currentAlbumSongs) return null;
  return el('content').querySelectorAll('tbody tr')[idx] || null;
}

// Same idea as currentPlayingRowEl() above, but for an arbitrary songs
// list rather than specifically the one that's playing — used by the
// "add to queue" feature, since the queued track can belong to a
// different album than whatever's currently loaded in the player.
function rowElForSongs(songs, idx){
  if (displayedAlbumSongs !== songs) return null;
  return el('content').querySelectorAll('tbody tr')[idx] || null;
}

/* ---------------- Play Random ----------------

   One pool: every playable track on the sheet, from every artist and every
   album. Pressing the row starts one drawn from it, and when that track ends
   the next is drawn again from the same pool — deliberately not the next track
   of the album it happened to come from, which is what separates this from
   shuffle (shuffle reorders one album; this ignores albums entirely).

   Cross-listed copies collapse onto the song they came from, exactly as
   collectionEntries() does: a track filed on three albums is one song, so it
   gets one entry in the pool and starts where it actually lives.

   Rebuilt on every draw rather than cached — the Reload row rebuilds DATA
   wholesale, and a cached array would keep pointing at album objects that are
   no longer in it. */
// A file date in milliseconds, or -Infinity when the cell isn't a date at
// all ("N/A", blank, "TBD") - so an undated row can never win a "which of
// these two is newer" comparison.
function trackDateMs(song){
  const t = new Date(song.releaseDate).getTime();
  return isNaN(t) ? -Infinity : t;
}

// `preferNewest` asks for the row with the latest file date instead of the
// first one seen. Only the New shelf passes it: the sheet can carry two rows
// under the same name - a re-edit filed under a title the album already used,
// or the same album name split across two blocks by a divider - and keeping
// the first would hide the newer file behind the older one, which is exactly
// the song the shelf exists to surface.
function allTracks(playableOnly, preferNewest){
  const byOrigin = new Map();
  ARTISTS.forEach(a => {
    (DATA[a.name] || []).forEach(album => {
      if (album.isDivider) return;
      (album.songs || []).forEach((song, idx) => {
        // A row with no file still counts as a song that exists - only the
        // random draw needs it to be startable.
        if (playableOnly && (!song.playLink || (isDemoMode && song.playLink === '#'))) return;
        const originArtist = (song.crossListed && song.fromArtist) || a.name;
        const originAlbum = (song.crossListed && song.fromAlbum) || album.name;
        const key = `${originArtist}||${originAlbum}||${stripLeadingEmoji(song.name)}`.toLowerCase();
        const prev = byOrigin.get(key);
        // The native row wins over a copy of itself, same rule the collection
        // tabs use: the copy's file is not the one that was linked first.
        if (!prev || (prev.song.crossListed && !song.crossListed)) {
          byOrigin.set(key, { song, idx, album, artistName: a.name });
        } else if (preferNewest && !song.crossListed && trackDateMs(song) > trackDateMs(prev.song)) {
          byOrigin.set(key, { song, idx, album, artistName: a.name });
        }
      });
    });
  });
  return Array.from(byOrigin.values());
}

function allPlayableTracks(){ return allTracks(true); }

// What arrived in the last week, newest first - the Home "New" shelf. Sorted on
// the parsed date rather than the string: the file dates are typed by hand and
// are not all the same shape.
function recentlyAddedTracks(maxDays = 30){
  return allTracks(false, true)
    .filter(t => isRecentDate(t.song.releaseDate, maxDays))
    .sort((x, y) => new Date(y.song.releaseDate) - new Date(x.song.releaseDate));
}

/* The draw is not uniform over the pool.

   Two artists hold 82% of the playable tracks on this sheet, so a flat pick
   spends four draws in five on the same pair and the button stops sounding
   random - it sounds like those two artists with guests. Each artist's pull is
   therefore divided by how much of the sheet they already are:

     weight = 1 / (1 + edits / RANDOM_EDIT_SOFTEN)

   At 30, an artist with 30 edits draws at half the per-track rate of one with
   none. Measured on the live sheet, that takes the big two from 82% of draws
   together to 46%, while still leaving them about five times the airtime an
   even split would give them - the point is variety, not pretending the
   catalogue is flat. Lower the constant to push harder, raise it to go softer.

   Weighted per track rather than per artist on purpose: an artist's total pull
   is then tracks/(1 + edits/K), which is exactly the "small artists get heard"
   curve wanted here, and it needs no separate normalising pass. */
const RANDOM_EDIT_SOFTEN = 30;

function randomDrawWeights(tracks){
  const perArtist = new Map();
  for (const t of tracks) {
    if (!perArtist.has(t.artistName)) {
      perArtist.set(t.artistName, 1 / (1 + artistEditCount(t.artistName) / RANDOM_EDIT_SOFTEN));
    }
  }
  return perArtist;
}

// Roulette over the weights. The final return only catches the case where
// floating-point drift leaves r just above the running total.
function pickWeightedTrack(tracks, weights){
  let total = 0;
  for (const t of tracks) total += weights.get(t.artistName);
  let r = Math.random() * total;
  for (const t of tracks) {
    r -= weights.get(t.artistName);
    if (r <= 0) return t;
  }
  return tracks[tracks.length - 1];
}

function playRandomSong(){
  const pool = allPlayableTracks();
  if (!pool.length) { showToast("No playable songs on the sheet yet."); return false; }
  // Never the track that is already running — a "random" pick that repeats
  // itself reads as a bug. Everything else is fair game, including whichever
  // track played before this one.
  const choices = pool.filter(t =>
    !(t.album.songs === currentAlbumSongs && t.idx === currentSongIndex));
  const candidates = choices.length ? choices : pool;
  const pick = pickWeightedTrack(candidates, randomDrawWeights(candidates));
  // A run that wasn't already going starts a new trail. One that was keeps it
  // and abandons whatever lay ahead of the cursor, because this draw has just
  // taken a different branch.
  if (!randomPlayback) { randomHistory = []; randomPos = -1; }
  randomHistory = randomHistory.slice(0, randomPos + 1);
  randomHistory.push(pick);
  randomPos = randomHistory.length - 1;
  // The row is only highlighted when the album it lives on happens to be the
  // page on screen; rowElForSongs() returns null otherwise, which is exactly
  // what an album page for a different album should show.
  // A draw is always "the next song", even if it happens to sit earlier in
  // the same album's tracklist.
  pendingSlideDir = 1;
  playSongAt(pick.idx, rowElForSongs(pick.album.songs, pick.idx), pick.album.songs,
    pick.artistName, (pick.album.cover || "").trim(), pick.album);
  // Armed after the call, never before: playSongAt() clears the mode on every
  // start, so that any other way of pressing play ends the run.
  randomPlayback = true;
  return true;
}

// Walks the trail one step. Returns false when there is nothing that way,
// which is the caller's cue to draw a new song (forward) or restart the
// current one (back).
function stepRandomHistory(dir){
  const target = randomPos + dir;
  if (target < 0 || target >= randomHistory.length) return false;
  const entry = randomHistory[target];
  randomPos = target;
  pendingSlideDir = dir;
  playSongAt(entry.idx, rowElForSongs(entry.album.songs, entry.idx), entry.album.songs,
    entry.artistName, (entry.album.cover || "").trim(), entry.album);
  // Re-armed after the call, same as a draw: playSongAt() ends the run.
  randomPlayback = true;
  return true;
}

// The "Add to Queue" row-menu item. A real queue now — picking a track
// appends it after whatever's already queued instead of bumping it, so
// any number of tracks (from any albums) can be lined up. Picking a
// track that's already sitting in the queue removes just that one entry
// (an easy undo without needing a separate "remove" control). Queuing
// the track that's already playing right now would do nothing useful,
// so that's called out too.
function queueSongNext(artistName, album, idx){
  const song = album.songs[idx];
  if (!song || !song.playLink) return;

  if (currentAlbumSongs === album.songs && currentSongIndex === idx) {
    showToast("That's already playing.");
    return;
  }

  const existingPos = songQueue.findIndex(q => q.songs === album.songs && q.idx === idx);
  if (existingPos !== -1) {
    songQueue.splice(existingPos, 1);
    showToast("No longer queued.");
    renderQueuePanel();
    return;
  }

  songQueue.push({ song, idx, songs: album.songs, artistName, albumCoverUrl: (album.cover || "").trim(), album });
  showToast(songQueue.length > 1 ? `Added to queue — ${songQueue.length} up next.` : "Added to queue.");
  renderQueuePanel();
}

// Called right before the first queued track takes over playback, so
// there's something to come back to once the whole queue has drained.
// A no-op if we're already mid-queue (resumeContext already set) — only
// the album/index from *before* queue playback began should ever be
// saved here.
function saveResumeContextIfNeeded(){
  if (resumeContext) return;
  resumeContext = {
    songs: currentAlbumSongs,
    idx: currentSongIndex,
    artistName: currentArtistName,
    albumCoverUrl: currentAlbumCover,
    albumName: currentAlbumName,
    albumSection: currentAlbumSection,
    // A random run survives a detour through the queue: the queued tracks are
    // one-time requests, and the run picks up again once they have drained.
    randomPlayback,
  };
}

// Restores currentAlbumSongs/currentSongIndex/etc. back to whatever
// album+track was actually playing before the queue took over, so the
// normal advance-to-next-track logic (shuffle/sequential/wrap) picks up
// from the right place instead of continuing inside the last queued
// track's album. Called once the queue has fully drained.
function restoreResumeContext(){
  const ctx = resumeContext;
  resumeContext = null;
  currentAlbumSongs = ctx.songs;
  currentSongIndex = ctx.idx;
  currentArtistName = ctx.artistName;
  currentAlbumCover = ctx.albumCoverUrl;
  currentAlbumName = ctx.albumName;
  currentAlbumSection = ctx.albumSection;
  randomPlayback = !!ctx.randomPlayback;
}

let isShuffle = false;
let isRepeat = false;
el('shuffleBtn').addEventListener('click', () => {
  isShuffle = !isShuffle;
  el('shuffleBtn').classList.toggle('active', isShuffle);
});
el('repeatBtn').addEventListener('click', () => {
  isRepeat = !isRepeat;
  el('repeatBtn').classList.toggle('active', isRepeat);
});
// Pressing it again re-rolls rather than switching the run off: the row says
// "play a random song", so that is what a second press does. Starting a track
// any other way (a row, a card, a queued entry) is what ends the run.
el('playRandomBtn').addEventListener('click', () => { playRandomSong(); });

audioEl.addEventListener('ended', () => {
  // The queue (see queueSongNext()) always wins here, even over
  // repeat-one below — queuing tracks up is a deliberate, one-time
  // request, and leaving them stuck behind an indefinite loop would make
  // it look like the button just didn't work.
  if (songQueue.length > 0) {
    saveResumeContextIfNeeded();
    const next = songQueue.shift();
    renderQueuePanel();
    pendingSlideDir = 1;
    playSongAt(next.idx, rowElForSongs(next.songs, next.idx), next.songs, next.artistName, next.albumCoverUrl, next.album, true);
    return;
  }

  // The queue has just fully drained (this was the last queued track
  // finishing) — hop back to whatever album/track was actually playing
  // before the queue took over, so the logic below advances from there
  // instead of continuing inside the last queued track's album.
  const justResumed = !!resumeContext;
  if (justResumed) restoreResumeContext();

  // Loop button now means "repeat this track" — when it's on, a track
  // that finishes just restarts itself, indefinitely, until it's toggled
  // off. This takes priority over shuffle, same as most players' "repeat
  // one" does. (Skipped when we just restored from the queue above —
  // repeat-one tracks the album's own track, not whichever queued track
  // happened to finish last.)
  if (isRepeat && !justResumed) {
    audioEl.currentTime = 0;
    audioEl.play().catch(() => showToast("Couldn't restart playback — the source link may be broken."));
    return;
  }

  // A random run draws its next track from the whole pool instead of following
  // the album the track that just finished happened to come from. It is
  // checked before the shuffle switch below, which only reorders one album - a
  // run that is already ignoring albums shouldn't fall back to them.
  if (randomPlayback) { playRandomSong(); return; }

  const playable = playableIndices();
  if (playable.length === 0) return;

  if (isShuffle) {
    const choices = playable.filter(i => i !== currentSongIndex);
    const pick = choices.length ? choices[Math.floor(Math.random() * choices.length)] : currentSongIndex;
    pendingSlideDir = 1;
    playSongAt(pick, currentPlayingRowEl(pick));
    return;
  }

  for (let i = currentSongIndex + 1; i < currentAlbumSongs.length; i++) {
    if (currentAlbumSongs[i].playLink) {
      playSongAt(i, currentPlayingRowEl(i));
      return;
    }
  }
  // Reached the end of the tracklist — loop back around to the start of
  // the album (this always happens now; the loop button is only about
  // repeating a single track, not whether the album wraps).
  pendingSlideDir = 1;
  playSongAt(playable[0], currentPlayingRowEl(playable[0]));
});
el('prevBtn').addEventListener('click', () => {
  // "Smart" previous: once you're a bit into the current track, pressing
  // previous restarts it from the top instead of jumping tracks. Only
  // within the first second does it actually go to the previous track.
  if (audioEl.src && audioEl.currentTime >= 1) {
    audioEl.currentTime = 0;
    el('seek').value = 0;
    seekLastValue = 0;
    updateRangeFill(el('seek'));
    el('curTime').textContent = formatSeconds(0);
    return;
  }
  stepTrack(-1);
});
el('nextBtn').addEventListener('click', () => stepTrack(1));
function stepTrack(dir){
  if (!currentAlbumSongs || currentSongIndex < 0) return;

  // The queue wins over the normal forward step, shuffle included — but
  // only going forward; stepping backward behaves exactly as if nothing
  // were queued (the queued tracks just keep waiting).
  if (dir === 1 && songQueue.length > 0) {
    saveResumeContextIfNeeded();
    const next = songQueue.shift();
    renderQueuePanel();
    pendingSlideDir = 1;
    playSongAt(next.idx, rowElForSongs(next.songs, next.idx), next.songs, next.artistName, next.albumCoverUrl, next.album, true);
    return;
  }

  // Skipping forward while sitting on the last (now-consumed) queued
  // track: hop back to whatever album/track was playing before the queue
  // took over, same as when that track finishes on its own, so this skip
  // advances within the original album instead of the queued one.
  if (dir === 1 && resumeContext) restoreResumeContext();

  // Inside a random run both directions walk the run's own trail first: back to
  // the track that was playing before this one, forward again to the one you
  // left. Only a "next" past the end of the trail draws a new song, and a
  // "prev" at the very start restarts the current track instead of dropping
  // into the album it came from.
  if (randomPlayback) {
    if (stepRandomHistory(dir)) return;
    if (dir === 1) { playRandomSong(); return; }
    audioEl.currentTime = 0;
    paintSeekUI();
    return;
  }

  const playable = playableIndices();
  if (playable.length === 0) return;

  // Shuffle only randomizes the "next" direction — previous stays
  // sequential so stepping backward is still predictable. Manually
  // skipping always moves to an actual different track regardless of the
  // loop button — that toggle only affects what happens when a track
  // finishes on its own.
  if (isShuffle && dir === 1) {
    const choices = playable.filter(i => i !== currentSongIndex);
    const pick = choices.length ? choices[Math.floor(Math.random() * choices.length)] : currentSongIndex;
    pendingSlideDir = 1;
    playSongAt(pick, currentPlayingRowEl(pick));
    return;
  }

  let i = currentSongIndex + dir;
  while (i >= 0 && i < currentAlbumSongs.length) {
    if (currentAlbumSongs[i].playLink) {
      playSongAt(i, currentPlayingRowEl(i));
      return;
    }
    i += dir;
  }
  // Ran off the start/end of the tracklist — wrap around to the other end.
  // The slide still follows the key that was pressed, not the jump in index.
  const wrap = dir === 1 ? playable[0] : playable[playable.length - 1];
  pendingSlideDir = dir;
  playSongAt(wrap, currentPlayingRowEl(wrap));
}

/* Writes a fill percentage to the element that paints it. For the plain
   gradient sliders that is the input itself (--fill-pct). #seek is different:
   its fill is an SVG rect on a wrapper, because a gradient stop is snapped
   to whole pixels (and Firefox snaps a scaled box too) and that made the bar
   step (see .seek-wrap). It is handed the wrapper as __fillHost and reads
   the unitless --fill. Both are written so the two kinds of slider share the
   same call sites. */
function setRangeFill(inputEl, pct){
  const host = inputEl.__fillHost || inputEl;
  host.style.setProperty('--fill-pct', pct + '%');
  host.style.setProperty('--fill', (pct / 100).toFixed(5));
}
function updateRangeFill(inputEl){
  const min = parseFloat(inputEl.min) || 0;
  const max = parseFloat(inputEl.max) || 100;
  const val = parseFloat(inputEl.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  setRangeFill(inputEl, pct);
}

const rangeFillAnimations = new WeakMap();
function animateRangeFill(inputEl, fromVal, toVal, duration = 180){
  const running = rangeFillAnimations.get(inputEl);
  if (running) cancelAnimationFrame(running);
  const min = parseFloat(inputEl.min) || 0;
  const max = parseFloat(inputEl.max) || 100;
  const startTime = performance.now();
  function step(now){
    const t = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = fromVal + (toVal - fromVal) * eased;
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    setRangeFill(inputEl, pct);
    if (t < 1) {
      rangeFillAnimations.set(inputEl, requestAnimationFrame(step));
    } else {
      rangeFillAnimations.delete(inputEl);
    }
  }
  rangeFillAnimations.set(inputEl, requestAnimationFrame(step));
}

// Distinguishes a plain click/tap on a slider's track from an actual drag,
// by watching for pointer movement past a small threshold after
// pointerdown. A drag already tracks the pointer 1:1 (no animation
// needed); a plain click/tap gets the catch-up animation above.

function attachGhostFill(inputEl){
  const host = inputEl.__fillHost || inputEl;
  function setGhost(clientX){
    const rect = inputEl.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    host.style.setProperty('--ghost-w', pct + '%');
    host.style.setProperty('--ghost', (pct / 100).toFixed(5));
  }
  // The gradient sliders show the ghost through their own .ghost-active
  // rule; the seek bar's ghost is a layer on the wrapper, so the class goes
  // on both.
  function setGhostClass(on){
    inputEl.classList.toggle('ghost-active', on);
    if (host !== inputEl) host.classList.toggle('ghost-active', on);
  }
  inputEl.addEventListener('pointermove', (e) => {
    // don't ghost while actually dragging — the real fill is already chasing the pointer
    if (inputEl.__dragState && inputEl.__dragState.active && inputEl.__dragState.moved) return;
    setGhostClass(true);
    setGhost(e.clientX);
  });
  inputEl.addEventListener('pointerleave', () => {
    setGhostClass(false);
  });
  // Touch: show ghost only after a real drag begins so a plain tap doesn't flash it
  inputEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    setGhostClass(true);
    setGhost(e.clientX);
  });
}

function makeDragTracker(inputEl, threshold = 4){
  const state = { active:false, moved:false, startX:null };
  inputEl.addEventListener('pointerdown', (e) => {
    state.active = true;
    state.moved = false;
    state.startX = e.clientX;
  });
  window.addEventListener('pointermove', (e) => {
    if (state.active && state.startX !== null && Math.abs(e.clientX - state.startX) > threshold) {
      state.moved = true;
    }
  }, { passive:true });
  function end(){ state.active = false; state.moved = false; state.startX = null; }
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  return state;
}

let seeking = false;
let seekLastValue = parseFloat(el('seek').value) || 0;
// Firefox (html.gecko, set in the head script) is left out of the smooth bar
// entirely: its engine snaps the SVG rect's edge to whole pixels, so the
// per-frame fill never looked smooth there. It gets no fill host - its fill
// stays the gradient on the input itself, like the volume slider - and the
// frame loop below never starts for it.
const GECKO = document.documentElement.classList.contains('gecko');
// Every other engine paints the fill on the wrapper around the input (see
// .seek-wrap); every updateRangeFill / animateRangeFill / ghost call for
// #seek is routed there through this.
if (!GECKO) el('seek').__fillHost = document.querySelector('.seek-wrap');
const seekDrag = makeDragTracker(el('seek'));
el('seek').addEventListener('input', () => {
  seeking = true;
  const newVal = parseFloat(el('seek').value) || 0;
  // Live time readout while dragging/clicking around, instead of only
  // updating once the user lets go.
  if (audioEl.duration) {
    el('curTime').textContent = formatSeconds((newVal / 1000) * audioEl.duration);
  }
  if (seekDrag.active && seekDrag.moved) {
    updateRangeFill(el('seek'));
  } else {
    animateRangeFill(el('seek'), seekLastValue, newVal);
  }
  seekLastValue = newVal;
});
el('seek').addEventListener('change', () => {
  if (audioEl.duration) audioEl.currentTime = (el('seek').value / 1000) * audioEl.duration;
  seeking = false;
  // The drag paused the frame loop (see tickSeekFrame); pick it back up so
  // the bar keeps gliding from wherever the seek landed.
  startSeekLoop();
});

/* Paints the bar from a position that is extrapolated between the browser's
   own clock reports. Two things made the old timeupdate-driven fill step:
   timeupdate only fires about 4x a second, and the input snaps to whole
   steps out of 1000 - so the fill moved in ~0.4% jumps four times a second,
   which is a visible stutter on a 460px bar. Even read every frame,
   currentTime is not a per-frame value: Safari only moves it in ~250ms
   steps, and in Chrome the media clock ticks unevenly once the audio runs
   through Web Audio (the reverb graph) - the bar would stand still and then
   jump. So each report re-anchors the position and wall-clock time fills the
   gap at the current playback rate, which keeps the fill at a steady speed
   whatever the clock does.
   Firefox (GECKO) skips the extrapolation: the frame loop is off there, so
   this only runs on timeupdate / seek and should paint the reported time
   as-is, like the old bar did. */
const SEEK_EXTRAP_MAX = 0.5; // seconds the bar may run ahead of the last clock report
let seekAnchorCt = 0;
let seekAnchorAt = 0;
let seekAnchorValid = false;

function paintSeekProgress(now = performance.now()){
  const dur = audioEl.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  const ct = Math.max(0, Math.min(audioEl.currentTime, dur));
  if (!seekAnchorValid || ct !== seekAnchorCt) {
    seekAnchorCt = ct;
    seekAnchorAt = now;
    seekAnchorValid = true;
  }
  let pos = ct;
  if (!audioEl.paused && !GECKO) {
    const rate = audioEl.playbackRate > 0 ? audioEl.playbackRate : 1;
    const ahead = Math.max(0, (now - seekAnchorAt) / 1000) * rate;
    // Capped so a buffering stall reads as the bar holding still rather than
    // racing ahead of the audio; the next real report re-anchors it anyway.
    pos = Math.min(ct + Math.min(ahead, SEEK_EXTRAP_MAX), dur);
  }
  const val = (pos / dur) * 1000;
  const seekEl = el('seek');
  seekEl.value = val;
  seekLastValue = parseFloat(seekEl.value) || 0;
  // A click on the track runs a short catch-up animation that owns the fill
  // for its 180ms - leave it alone until it finishes.
  if (!rangeFillAnimations.has(seekEl)) setRangeFill(seekEl, val / 10);
  // The readout follows the reported time, not the extrapolated one, so the
  // seconds never tick over ahead of the audio.
  const label = formatSeconds(ct);
  if (el('curTime').textContent !== label) el('curTime').textContent = label;
}

// Per-frame progress while a track plays. Only runs while playing: paused,
// seeking or ended, the next event (timeupdate, seeked, play) repaints.
// Never starts on Firefox (GECKO): that bar stays on timeupdate (see
// startSeekLoop), which is the plain gradient bar described in .gecko rules.
let seekFrame = 0;
function tickSeekFrame(now){
  seekFrame = 0;
  // Note: no duration check here. `play` fires before the new file's
  // metadata has arrived, so duration is still NaN on the first frame -
  // bailing on that would kill the loop for the whole track. paintSeekProgress
  // skips the write until there is a duration to divide by, and the loop
  // keeps running until the track pauses.
  if (audioEl.paused || seeking) return;
  paintSeekProgress(now);
  seekFrame = requestAnimationFrame(tickSeekFrame);
}
function startSeekLoop(){
  if (GECKO || seekFrame || audioEl.paused) return;
  seekFrame = requestAnimationFrame(tickSeekFrame);
}
function stopSeekLoop(){
  if (seekFrame) { cancelAnimationFrame(seekFrame); seekFrame = 0; }
}

audioEl.addEventListener('timeupdate', () => {
  if (seeking || !audioEl.duration) return;
  // On Firefox (GECKO) this is the only thing that moves the bar, about four
  // times a second, as it always was. Elsewhere it is a no-op repaint (the
  // frame loop is already keeping the bar current) and a safety net for when
  // the loop is not running, e.g. right after a seek while paused or before
  // the first play event.
  paintSeekProgress();
  // Keeps the lock-screen / OS progress bar in step with the page's own.
  syncMediaSessionPosition();
});
audioEl.addEventListener('loadedmetadata', () => {
  el('durTime').textContent = formatSeconds(audioEl.duration);
  // Restoring the last session lands here: the position it asks for can only
  // be applied once there is a duration to check it against.
  applyPendingRestoreTime();
  // The duration only becomes known here, so this is the first moment the
  // OS can be given a position at all.
  syncMediaSessionPosition(true);
});
const savedVolume = localStorage.getItem('archiveVolume');
const initialVolume = savedVolume !== null ? parseFloat(savedVolume) : 1;
audioEl.volume = initialVolume;
el('volume').value = initialVolume;
updateRangeFill(el('seek'));
updateRangeFill(el('volume'));
let volumeLastValue = initialVolume;
const volumeDrag = makeDragTracker(el('volume'));
el('seek').__dragState = seekDrag;
el('volume').__dragState = volumeDrag;
attachGhostFill(el('seek'));
attachGhostFill(el('volume'));
el('volume').addEventListener('input', (e) => {
  const v = parseFloat(e.target.value);
  audioEl.volume = v;
  if (audioEl.muted) { audioEl.muted = false; setMuteIcon(false); }
  localStorage.setItem('archiveVolume', v);
  if (volumeDrag.active && volumeDrag.moved) {
    updateRangeFill(el('volume'));
  } else {
    animateRangeFill(el('volume'), volumeLastValue, v);
  }
  volumeLastValue = v;
});

function setMuteIcon(muted){
  el('muteBtn').innerHTML = muted ? ICONS.volumeOff : ICONS.volumeOn;
  el('muteBtn').classList.toggle('active', muted);
}
// Mirrors mute state on the slider itself: drops it to 0 when muted, and
// springs it back to the real level when unmuted. audioEl.volume is left
// untouched by muting, so it's what the slider restores to.
function syncVolumeSliderToMute(){
  const volEl = el('volume');
  const from = parseFloat(volEl.value) || 0;
  const to = audioEl.muted ? 0 : audioEl.volume;
  volEl.value = to;
  animateRangeFill(volEl, from, to);
  volumeLastValue = to;
}
el('muteBtn').addEventListener('click', () => {
  audioEl.muted = !audioEl.muted;
  setMuteIcon(audioEl.muted);
  syncVolumeSliderToMute();
});
setMuteIcon(audioEl.muted);

let suppressNextAudioError = false;

el('closeBtn').addEventListener('click', () => {
  suppressNextAudioError = true;
  audioEl.pause();
  audioEl.removeAttribute('src');
  audioEl.load();
  el('player').style.display = 'none';
  cancelPlayerSlide();
  cancelPlayerCoverFlip();
  stopMarquees();
  if (currentRowEl) { resetRowVisual(currentRowEl); currentRowEl = null; }
  currentSongIndex = -1;
  closeSongInfoModal();
  syncCardPlayBadges();
  document.title = DEFAULT_TITLE;
  // Hand the audio session back to the OS too, or the lock screen keeps
  // showing a track that's no longer loaded anywhere.
  clearMediaSession();
  setTimeout(() => { suppressNextAudioError = false; }, 300);
});
audioEl.addEventListener('error', () => {
  if (suppressNextAudioError) { suppressNextAudioError = false; return; }
  if (audioEl.src) {
    showToast("Couldn't load this song's audio — the source link may be broken.");
    // Ground-truth offline signal: a real playback attempt just failed, so
    // flip the pill to offline right away instead of waiting for the next
    // scheduled probe. (Still subject to the same caveats as the probe —
    // could be the user's network — so the wording stays soft.)
    setPillStatus('offline');
  }
});

/* ---------------- OS media controls (Media Session API) ----------------
   Wires the player into navigator.mediaSession so the browser can hand the
   loaded track to the OS: the lock-screen / notification controls on a
   phone, the Windows volume overlay, the macOS "Now Playing" panel, and
   the play/pause keys on a desktop keyboard. Without this the OS only
   knows "a tab is making noise" and shows the site title and favicon
   instead of the track.

   All of it is best-effort and feature-detected: Safari only shipped Media
   Session in 15, and a browser that doesn't recognise an action just
   ignores setActionHandler, so anything missing degrades to the old
   behaviour rather than breaking the player. */

const MEDIA_SESSION_SEEK_STEP = 10; // seconds, for the OS's -10s / +10s buttons

// The OS artwork slot wants a URL it can fetch by itself, so this is only
// ever an absolute http(s) cover. A blank cover (or anything that isn't a
// URL, like a data: URI) falls back to the site icon rather than leaving
// the lock screen with no picture at all.
function mediaSessionArtwork(coverUrl){
  const cover = String(coverUrl || "").trim();
  if (/^https?:\/\//i.test(cover)) return [{ src: cover, sizes: "512x512" }];
  return [{ src: new URL('img/favicon.png', location.href).href, sizes: "512x512" }];
}

// song is the track object; artistLine is the same credit the player bar
// shows (tab artist, or the copy's own artist for a cross-listed track),
// with the album's co-artist already folded in by playSongAt().
function updateMediaSessionMetadata(song, artistLine, albumName, coverUrl){
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  const features = String(song.features || "").trim();
  const artist = features ? `${artistLine}, ${features}` : artistLine;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: plainSongName(song.name),
      artist,
      album: albumName || "",
      artwork: mediaSessionArtwork(coverUrl)
    });
  } catch (err) {
    // A browser that has mediaSession but rejects the metadata (or a cover
    // URL it can't parse) shouldn't take playback down with it.
    console.warn("Couldn't set media session metadata:", err);
  }
}

function syncMediaSessionState(){
  if (!('mediaSession' in navigator)) return;
  if (!audioEl.src || currentSongIndex < 0) {
    navigator.mediaSession.playbackState = 'none';
    return;
  }
  navigator.mediaSession.playbackState = audioEl.paused ? 'paused' : 'playing';
}

// The lock-screen progress bar. Only meaningful once the file has told us
// its duration, and it must never be handed a NaN/Infinity duration or a
// position past the end - setPositionState throws on those, and Chrome
// logs a warning for every bad call.
let mediaPositionSyncedAt = 0;
function syncMediaSessionPosition(force){
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  const now = performance.now();
  // timeupdate fires roughly 4x/s while the OS redraws its progress about
  // once a second, so throttling this keeps it off the main thread's back
  // without the bar visibly lagging behind.
  if (!force && now - mediaPositionSyncedAt < 900) return;
  mediaPositionSyncedAt = now;

  const duration = audioEl.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: audioEl.playbackRate > 0 ? audioEl.playbackRate : 1,
      position: Math.min(Math.max(audioEl.currentTime, 0), duration)
    });
  } catch (err) {
    // Nothing to do about it - the bar just won't move.
  }
}

function clearMediaSession(){
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = null;
  navigator.mediaSession.playbackState = 'none';
}

function setupMediaSession(){
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;

  // Each handler is wrapped because an unsupported action name throws a
  // TypeError in some browsers, and one bad action shouldn't cost us the
  // rest of the wiring.
  const set = (action, handler) => {
    try { ms.setActionHandler(action, handler); } catch (err) { /* not supported */ }
  };

  set('play', () => audioEl.play().catch(() => {}));
  set('pause', () => audioEl.pause());
  // Next/prev go through the very same stepTrack() the player bar's own
  // buttons use, so shuffle, repeat and the queue behave identically
  // whether the track changed on the page or from a headset button.
  set('previoustrack', () => stepTrack(-1));
  set('nexttrack', () => stepTrack(1));
  set('seekbackward', (details) => {
    const offset = (details && details.seekOffset) || MEDIA_SESSION_SEEK_STEP;
    audioEl.currentTime = Math.max(0, audioEl.currentTime - offset);
  });
  set('seekforward', (details) => {
    const offset = (details && details.seekOffset) || MEDIA_SESSION_SEEK_STEP;
    const ceiling = Number.isFinite(audioEl.duration) ? audioEl.duration : audioEl.currentTime + offset;
    audioEl.currentTime = Math.min(ceiling, audioEl.currentTime + offset);
  });
  // Dragging the lock-screen scrubber. seekTime is absolute seconds; this
  // only moves the element - the 'seeked' listener below is what pushes
  // the new position back out to the OS.
  set('seekto', (details) => {
    if (!details || !Number.isFinite(details.seekTime)) return;
    const ceiling = Number.isFinite(audioEl.duration) ? audioEl.duration : details.seekTime;
    audioEl.currentTime = Math.max(0, Math.min(details.seekTime, ceiling));
  });
  // "Stop" is only offered by some platforms (Android's notification
  // dismiss, a few car head units). It rewinds and pauses rather than
  // closing the player, so the track is still there if the stop was a
  // mis-tap.
  set('stop', () => {
    audioEl.pause();
    audioEl.currentTime = 0;
    syncMediaSessionPosition(true);
  });

  // Both of these change where the track is without a timeupdate, so they
  // force a position push instead of waiting for the throttle window.
  audioEl.addEventListener('seeked', () => syncMediaSessionPosition(true));
  audioEl.addEventListener('ratechange', () => syncMediaSessionPosition(true));
}

setupMediaSession();

/* ---------------- pillowcase status indicator ----------------
   Probes the same api.pillows.su endpoint that toStreamUrl() resolves
   tracks to, rather than pillows.su's homepage — the API is the part
   that actually has to respond for playback to work, and it can be down
   while the homepage is up (or vice versa). CORS means we can't read a
   response body or status code from this origin, so the signal is just
   "did the request resolve or time out / error". A green light therefore
   means "the endpoint answered our probe", not an absolute guarantee
   that every track will stream; the audio element's own error event
   above is the ground-truth check and flips the pill immediately if a
   real attempt fails. */

const PILL_PROBE_TIMEOUT_MS = 5000;
const PILL_RECHECK_MS = 60000;
let pillStatus = 'checking';   // 'checking' | 'online' | 'offline'
let pillRecheckTimer = null;
let pillProbeInFlight = false;

function setPillStatus(status){
  if (status === pillStatus) return;
  pillStatus = status;
  const pill = el('statusPill');
  const label = el('statusLabel');
  if (!pill || !label) return;
  pill.classList.remove('state-checking', 'state-online', 'state-offline');
  pill.classList.add('state-' + status);
  if (status === 'checking') {
    label.textContent = 'Checking…';
    pill.title = "Checking whether the audio host (Pillowcase) is reachable…";
  } else if (status === 'online') {
    label.textContent = 'Online';
    pill.title = "Pillowcase is reachable — audio playback should work.";
  } else {
    label.textContent = 'Offline';
    pill.title = "Can't reach Pillowcase right now — playback may not work. Try again later.";
  }
}

// Normal (CORS-mode) GET, not no-cors. no-cors hands back an OPAQUE
// response, so fetch() resolves for ANY status the server returns — a
// "503 Backend fetch failed" from the CDN would look exactly like a
// healthy 200, and the pill would go green while playback was actually
// broken. CORS mode lets us read response.status, so a 5xx now correctly
// counts as offline. Assumes api.pillows.su sends
// Access-Control-Allow-Origin for its API — which it must for the audio
// element itself to stream from your origin. If CORS ever ISN'T allowed,
// the fetch rejects with a TypeError and we'd wrongly say offline; on a
// site whose whole point is streaming from this host that's a safe
// assumption, and the audio element's own error event is still the
// ground-truth override.
function probePillowcase(){
  if (pillProbeInFlight) return;
  pillProbeInFlight = true;
  if (pillStatus !== 'checking') setPillStatus('checking');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PILL_PROBE_TIMEOUT_MS);

  fetch('https://api.pillows.su/', { method: 'GET', signal: controller.signal })
    .then((res) => {
      clearTimeout(timer);
      pillProbeInFlight = false;
      // 5xx = the origin is reachable but its backend is broken (exactly
      // the "503 Backend fetch failed" case) — treat as offline.
      // 2xx/3xx/4xx all count as "something real answered", so online.
      setPillStatus(res.status >= 500 ? 'offline' : 'online');
    })
    .catch(() => {
      clearTimeout(timer);
      pillProbeInFlight = false;
      // Includes AbortError (timeout), DNS failure, connection refused,
      // and CORS rejection — all of which mean "can't reach it from here".
      setPillStatus('offline');
    })
    .finally(() => {
      if (pillRecheckTimer) clearTimeout(pillRecheckTimer);
      pillRecheckTimer = setTimeout(probePillowcase, PILL_RECHECK_MS);
    });
}

// Kick off the initial probe. Deferred slightly so it doesn't compete with
// the sheet fetches that boot() starts around the same moment — not
// required for correctness, just keeps the first paint's network quieter.
setTimeout(probePillowcase, 400);

/* ---------------- search bar ---------------- */
const searchInput = el('searchInput');
const searchBarWrap = el('searchBarWrap');
const searchClearBtn = el('searchClearBtn');
const searchResultsEl = el('searchResults');

// Flat { song, album, artistName } index across every artist/album, so a
// song can be found and jumped to no matter which artist tab it lives on.
// Rebuilt in loadAllArtists() (see below) every time DATA is fully loaded
// or reloaded, so the index never lags behind what's actually on the sheet.
let SEARCH_INDEX = [];
let lastSearchMatches = [];

function buildSearchIndex(){
  SEARCH_INDEX = [];
  for (const artistName in DATA) {
    (DATA[artistName] || []).forEach(album => {
      if (album.isDivider) return;
      album.songs.forEach(song => SEARCH_INDEX.push({ song, album, artistName }));
    });
  }
}

function runSearch(query){
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return SEARCH_INDEX
    .filter(({ song, album, artistName }) =>
      song.name.toLowerCase().includes(q) ||
      (song.features && song.features.toLowerCase().includes(q)) ||
      album.name.toLowerCase().includes(q) ||
      artistName.toLowerCase().includes(q))
    .slice(0, 40);
}

function renderSearchResults(query){
  lastSearchMatches = runSearch(query);

  if (!query.trim()) {
    searchResultsEl.classList.remove('open');
    searchResultsEl.innerHTML = "";
    return;
  }

  if (lastSearchMatches.length === 0) {
    searchResultsEl.innerHTML = `<div class="search-result-empty">No songs match "${esc(query.trim())}".</div>`;
    searchResultsEl.classList.add('open');
    return;
  }

  searchResultsEl.innerHTML = lastSearchMatches.map(({ song, album, artistName }, i) => {
    const coverUrl = (album.cover || "").trim();
    const hasCover = /^https?:\/\//i.test(coverUrl);
    const coverHtml = hasCover
      ? `<img class="search-result-cover" src="${esc(coverUrl)}" alt="" onerror="this.style.visibility='hidden'">`
      : `<div class="search-result-cover"></div>`;
    const featuresHtml = song.features ? ` <span>(${esc(song.features)})</span>` : "";
    return `
      <div class="search-result-item${song.playLink ? "" : " no-file"}" data-idx="${i}" title="${song.playLink ? "" : "No source file linked yet"}">
        ${coverHtml}
        <div class="search-result-text">
          <div class="search-result-name">${esc(song.name)}${featuresHtml}</div>
          <div class="search-result-meta">${esc(artistName)} — ${esc(album.name)}</div>
        </div>
        <button class="search-result-goto" data-idx="${i}" type="button" title="Go to album">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
        </button>
      </div>`;
  }).join("");
  searchResultsEl.classList.add('open');

  searchResultsEl.querySelectorAll('.search-result-item').forEach((itemEl, i) => {
    itemEl.addEventListener('click', () => {
      const { song, album, artistName } = lastSearchMatches[i];
      playSearchResult(song, album, artistName);
    });
  });
  searchResultsEl.querySelectorAll('.search-result-goto').forEach((btnEl, i) => {
    btnEl.addEventListener('click', (e) => {
      e.stopPropagation(); // don't let this also trigger the row's play click
      const { album, artistName } = lastSearchMatches[i];
      goToSearchResultAlbum(album, artistName);
    });
  });
}

function closeSearchResults(){
  searchResultsEl.classList.remove('open');
}

// Plays the song in place, wherever the user currently is — does NOT
// navigate to its album. If that album happens to already be the one on
// screen, its row is highlighted like normal; otherwise there's simply no
// row to highlight since we're staying put.
function playSearchResult(song, album, artistName){
  if (!song.playLink) { showToast("No source file linked for this song yet."); return; }
  const idx = album.songs.indexOf(song);
  const rowEl = (displayedAlbumSongs === album.songs)
    ? (el('content').querySelectorAll('tbody tr')[idx] || null)
    : null;
  playSongAt(idx, rowEl, album.songs, artistName, (album.cover || "").trim(), album);
  closeSearchResults();
  searchInput.blur();
}

// The "go to album" button — navigates to the album's page only, no playback.
function goToSearchResultAlbum(album, artistName){
  selectAlbum(artistName, album);
  closeSearchResults();
  searchInput.blur();
}

searchInput.addEventListener('input', () => {
  searchBarWrap.classList.toggle('has-value', searchInput.value.length > 0);
  renderSearchResults(searchInput.value);
});
searchInput.addEventListener('focus', () => {
  if (searchInput.value.trim()) renderSearchResults(searchInput.value);
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeSearchResults(); searchInput.blur(); }
  else if (e.key === 'Enter' && lastSearchMatches.length) {
    const { song, album, artistName } = lastSearchMatches[0];
    playSearchResult(song, album, artistName);
  }
});
searchClearBtn.addEventListener('click', () => {
  searchInput.value = '';
  searchBarWrap.classList.remove('has-value');
  closeSearchResults();
  searchInput.focus();
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-bar')) closeSearchResults();
});

/* ---------------- changelog / "what's new" ----------------
   Every song with a parseable "Release & File Date" is a changelog
   entry. There's no separate "date added to the sheet" column, so file
   date stands in for it — same source the tracklist's own NEW tag
   already reads via isRecentDate(). The panel lists the newest-dated
   entries first; a small dot on the button badges however many of
   those are newer than the last time THIS visitor opened the panel
   (tracked in localStorage, not on the sheet, so it's per-browser). */
let changelogEntries = [];

// A brand-new visitor has no stored "last seen" timestamp yet — default
// it to a week ago (the same window as the tracklist's own NEW tag)
// rather than the epoch, so the badge doesn't count the sheet's entire
// back-catalog as "unseen" the very first time the page loads.
function getChangelogLastSeen(){
  try {
    const raw = localStorage.getItem('archiveChangelogSeen');
    const ts = raw !== null ? parseInt(raw, 10) : NaN;
    if (!isNaN(ts)) return ts;
  } catch (err) { /* localStorage unavailable — fall through to the default below */ }
  return Date.now() - 7 * 86400000;
}
function setChangelogLastSeen(ts){
  try { localStorage.setItem('archiveChangelogSeen', String(ts)); } catch (err) { /* ignore */ }
}

function collectChangelogEntries(){
  const entries = [];
  for (const artistName in DATA) {
    (DATA[artistName] || []).forEach(album => {
      if (album.isDivider) return;
      album.songs.forEach(song => {
        // Same rule as countAllEdits(): a cross-listed copy shares its
        // original's file date, so counting both would just duplicate
        // one real addition into two changelog rows.
        if (song.crossListed) return;
        const ts = Date.parse(song.releaseDate);
        if (isNaN(ts)) return;
        entries.push({ song, album, artistName, ts });
      });
    });
  }
  entries.sort((a, b) => b.ts - a.ts);
  return entries;
}

function updateChangelogBadge(){
  changelogEntries = collectChangelogEntries();
  const badgeEl = el('changelogBadge');
  if (!badgeEl) return;
  const lastSeen = getChangelogLastSeen();
  const unseenCount = changelogEntries.filter(e => e.ts > lastSeen).length;
  // Just a dot: shown while there's anything newer than the last time the
  // panel was opened, hidden otherwise. No count.
  badgeEl.style.display = unseenCount > 0 ? 'block' : 'none';
}

// Capped well below the full changelogEntries list — this is a quick
// "what's new" glance, not a second copy of the whole archive.
const CHANGELOG_DISPLAY_LIMIT = 40;

function renderChangelogList(){
  const listEl = el('changelogList');
  const shown = changelogEntries.slice(0, CHANGELOG_DISPLAY_LIMIT);

  if (!shown.length) {
    listEl.innerHTML = `<div class="changelog-empty">Nothing dated yet — entries show up here once rows on the sheet have a "Release &amp; File Date" filled in.</div>`;
    return;
  }

  const lastSeen = getChangelogLastSeen();
  listEl.innerHTML = shown.map(({ song, album, artistName, ts }, i) => {
    const isUnseen = ts > lastSeen;
    const newTagHtml = isRecentDate(song.releaseDate) ? `<span class="changelog-new-tag">New</span>` : "";
    const featuresHtml = song.features ? ` <span class="changelog-features">(${esc(song.features)})</span>` : "";
    return `
      <div class="changelog-item${isUnseen ? " is-unseen" : ""}${song.playLink ? "" : " no-file"}" data-idx="${i}" title="${song.playLink ? "" : "No source file linked yet"}">
        <div class="changelog-item-text">
          <div class="changelog-item-name">${esc(song.name)}${featuresHtml}${newTagHtml}</div>
          <div class="changelog-item-meta">${esc(artistName)} — ${esc(album.name)} · ${esc(song.releaseDate)}</div>
        </div>
        <button class="changelog-item-goto" data-idx="${i}" type="button" title="Go to album">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
        </button>
      </div>`;
  }).join("");

  listEl.querySelectorAll('.changelog-item').forEach((itemEl, i) => {
    itemEl.addEventListener('click', () => {
      const { song, album, artistName } = shown[i];
      playSearchResult(song, album, artistName);
      closeChangelogPanel();
    });
  });
  listEl.querySelectorAll('.changelog-item-goto').forEach((btnEl, i) => {
    btnEl.addEventListener('click', (e) => {
      e.stopPropagation(); // don't also trigger the row's own play click
      const { album, artistName } = shown[i];
      goToSearchResultAlbum(album, artistName);
      closeChangelogPanel();
    });
  });
}

function openChangelogPanel(){
  // Render first (this reads the OLD "last seen" value so tonight's
  // additions still show up highlighted), then stamp "seen" for next
  // time and clear the badge.
  renderChangelogList();
  // Re-apply the pane the visitor was last on, so reopening doesn't bounce
  // them back to Songs mid-read. Also what kicks off the commit fetch when
  // that pane is the Site one.
  setChangelogPane(changelogPane);
  const modal = el('changelogModal');
  modal.classList.add('open');
  el('changelogModalBackdrop').classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  el('changelogBtn').setAttribute('aria-expanded', 'true');
  // Same selection lock the description and info modals take.
  document.body.classList.add('desc-modal-open');
  setChangelogLastSeen(Date.now());
  updateChangelogBadge();
}
function closeChangelogPanel(){
  const modal = el('changelogModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  el('changelogModalBackdrop').classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  el('changelogBtn').setAttribute('aria-expanded', 'false');
  if (!el('descModal').classList.contains('open') && !el('infoModal').classList.contains('open')) {
    document.body.classList.remove('desc-modal-open');
  }
}
function toggleChangelogPanel(){
  if (el('changelogModal').classList.contains('open')) closeChangelogPanel();
  else openChangelogPanel();
}

el('changelogBtn').addEventListener('click', toggleChangelogPanel);
el('changelogCloseBtn').addEventListener('click', () => closeChangelogPanel());
el('changelogModalBackdrop').addEventListener('click', () => closeChangelogPanel());

/* ---------------- site changelog (GitHub commits) ----------------
   The Site pane reads the repo's own commit history from the public GitHub
   API - no token, which also means the unauthenticated budget of 60 calls an
   hour is per visitor, not per site. It re-reads the repo every time the
   pane is opened, so a push made a minute ago is there on the next open;
   the localStorage copy is only there to paint the list instantly while that
   request is in flight (and to fall back on if GitHub can't be reached). */
const GITHUB_REPO = '1souf/1souf.github.io';
const SITE_COMMITS_KEY = 'archiveSiteCommits';
const SITE_COMMITS_LIMIT = 30;
// Flipping between the two panes shouldn't cost a request each time. Short
// enough that a human never notices it, long enough that a bored visitor
// clicking back and forth can't burn the hourly budget.
const SITE_COMMITS_MIN_GAP = 10000;

let siteCommits = null;
let siteCommitsState = 'idle';   // idle | loading | ready | error
let siteCommitsFetchedAt = 0;    // when the list on screen was last confirmed
let siteCommitsRequest = null;   // in-flight fetch, so a reopen can't double it
let changelogPane = 'songs';     // remembered for the session, not persisted

// "Nov 20, 2026 · 14:32" - the same date shape the sheet's own dates use,
// with a 24-hour clock so the times line up in a column.
function formatCommitStamp(iso){
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const date = d.toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' });
  const time = d.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' });
  return `${date} · ${time}`;
}

function readCachedCommits(){
  try {
    const raw = localStorage.getItem(SITE_COMMITS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.commits) || !parsed.commits.length) return null;
    return parsed;
  } catch (err) { return null; }
}

function renderSiteCommits(){
  const listEl = el('changelogSiteList');
  if (!listEl) return;
  const repoUrl = `https://github.com/${GITHUB_REPO}`;

  // A refresh replaces every row, which would otherwise throw the pane back
  // to the top while someone is reading it.
  const keepScroll = listEl.scrollTop;

  if (!siteCommits) {
    listEl.innerHTML = siteCommitsState === 'error'
      ? `<div class="changelog-empty">Couldn't reach GitHub.<br><a href="${repoUrl}/commits" target="_blank" rel="noopener">Open the commit history there</a></div>`
      : `<div class="changelog-empty">Reading the repository…</div>`;
    return;
  }

  const arrow = `<svg class="commit-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"></path><path d="M8 7h9v9"></path></svg>`;
  listEl.innerHTML = siteCommits.map(c => {
    // Date first, short sha second - and never a dangling separator if
    // GitHub hands back a row without one of them.
    const meta = [
      esc(formatCommitStamp(c.date)),
      c.short ? `<span class="commit-sha">${esc(c.short)}</span>` : "",
    ].filter(Boolean).join(" · ");
    return `
    <a class="commit-item" href="${esc(c.url)}" target="_blank" rel="noopener" title="Open this commit on GitHub">
      <span class="commit-text">
        <span class="commit-msg">${esc(c.message || "(no message)")}</span>
        <span class="commit-meta">${meta}</span>
      </span>
      ${arrow}
    </a>`;
  }).join("") +
    `<a class="commit-all" href="${repoUrl}/commits" target="_blank" rel="noopener">All commits on GitHub</a>`;

  if (keepScroll) listEl.scrollTop = keepScroll;
}

// Re-reads the repo. Called every time the Site pane is opened; the list on
// screen stays up while the request runs, so a refresh never blanks the pane
// or flashes the "reading" placeholder over rows that are already there.
function loadSiteCommits(){
  if (siteCommitsRequest) return siteCommitsRequest;   // one request at a time

  // First open of the session: paint the cached list straight away.
  if (!siteCommits) {
    const cached = readCachedCommits();
    if (cached) {
      siteCommits = cached.commits;
      siteCommitsState = 'ready';
    }
  }
  // Same idea as the in-flight guard, for the close/reopen case.
  if (siteCommits && Date.now() - siteCommitsFetchedAt < SITE_COMMITS_MIN_GAP) {
    const listEl = el('changelogSiteList');
    if (!listEl || !listEl.childElementCount) renderSiteCommits();
    return Promise.resolve();
  }

  if (!siteCommits) siteCommitsState = 'loading';
  // Paint now only if the pane is empty - the cached rows (or the
  // placeholder) belong there before the network answers, but re-rendering an
  // identical list would just bounce its scroll back to the top.
  const listEl = el('changelogSiteList');
  if (!listEl || !listEl.childElementCount) renderSiteCommits();

  siteCommitsRequest = (async () => {
    try {
      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=${SITE_COMMITS_LIMIT}`, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',   // GitHub serves this from its own cache otherwise
      });
      if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
      const rows = await res.json();
      const commits = (Array.isArray(rows) ? rows : []).map(row => {
        const meta = row.commit || {};
        const stamp = (meta.author || meta.committer || {}).date || "";
        return {
          sha: row.sha || "",
          short: (row.sha || "").slice(0, 7),
          message: String(meta.message || "").split("\n")[0].trim(),
          date: stamp,
          url: row.html_url || `https://github.com/${GITHUB_REPO}/commit/${row.sha}`,
        };
      }).filter(c => c.message);
      if (!commits.length) throw new Error('no commits');
      siteCommits = commits;
      siteCommitsState = 'ready';
      siteCommitsFetchedAt = Date.now();
      try {
        localStorage.setItem(SITE_COMMITS_KEY, JSON.stringify({ fetchedAt: siteCommitsFetchedAt, commits }));
      } catch (err) { /* quota / private mode: the pane just refetches next time */ }
    } catch (err) {
      // Rows already on screen (fresh or cached) are better than an error
      // message, so only the empty case falls through to one.
      if (!siteCommits) siteCommitsState = 'error';
    } finally {
      siteCommitsRequest = null;
      renderSiteCommits();
    }
  })();
  return siteCommitsRequest;
}

function setChangelogPane(pane){
  changelogPane = pane === 'site' ? 'site' : 'songs';
  const showSongs = changelogPane === 'songs';
  el('changelogTabSongs').setAttribute('aria-selected', String(showSongs));
  el('changelogTabSite').setAttribute('aria-selected', String(!showSongs));
  el('changelogList').hidden = !showSongs;
  el('changelogSiteList').hidden = showSongs;
  if (!showSongs) loadSiteCommits();
}

el('changelogTabSongs').addEventListener('click', () => setChangelogPane('songs'));
el('changelogTabSite').addEventListener('click', () => setChangelogPane('site'));

/* ---------------- queue drawer ---------------- */
const queueDrawer = el('queueDrawer');
const queueBackdrop = el('queueBackdrop');
const queueListEl = el('queueList');

// The floating player bar and queue panel are fixed to the window, but the
// top bar lives inside .main and therefore ends at the scroll column's content
// edge. When .main has a classic scrollbar that edge sits a scrollbar-width
// left of the window edge, so publish that gutter as --scrollbar-w and let the
// fixed panels stop at the same x. ResizeObserver on .main fires when the
// scrollbar appears or disappears, because its content box changes width.
(function syncMainScrollbarGutter(){
  const mainEl = document.querySelector('.main');
  if (!mainEl) return;
  const publish = () => {
    const w = Math.max(0, mainEl.offsetWidth - mainEl.clientWidth);
    document.documentElement.style.setProperty('--scrollbar-w', `${w}px`);
  };
  publish();
  if (window.ResizeObserver) new ResizeObserver(publish).observe(mainEl);
  window.addEventListener('resize', publish);
})();

// The drawer is a full-height pane docked on the right like the sidebar, so
// the only thing CSS can't derive for itself is how far left it may reach:
// the docked sidebar's right edge (0 on the drawer layout, where the panel is
// off-canvas). Written onto :root so the drawer's max-width can read it.
function updateQueueBounds(){
  const sidebar = el('sidebar');
  const left = sidebar
    ? Math.max(0, Math.min(window.innerWidth, sidebar.getBoundingClientRect().right))
    : 0;
  document.documentElement.style.setProperty('--queue-left', `${left}px`);
}

// Re-measure on the next frame, at most once per frame — resize and scroll
// can both fire in bursts, and this only ever matters while the drawer is
// actually on screen.
let queueBoundsFrame = null;
function scheduleQueueBoundsUpdate(){
  if (queueBoundsFrame !== null) return;
  queueBoundsFrame = requestAnimationFrame(() => {
    queueBoundsFrame = null;
    if (queueDrawer.classList.contains('open')) updateQueueBounds();
  });
}

window.addEventListener('resize', scheduleQueueBoundsUpdate);
document.querySelector('.main').addEventListener('scroll', scheduleQueueBoundsUpdate, { passive: true });
// The player bar appearing (first play) or disappearing (close button)
// decides whether .case-file needs to reserve room for it at all - until
// something has been played the bar is display:none, and reserving its
// height left a blank screenful at the bottom of every album.
function syncPlayerVisibility(){
  // Class only. The Home solve reserves the bar's height either way (see
  // sizeHomeRows), so a bar arriving or leaving must not re-size the shelves:
  // that re-solve is exactly what made the page jump when a Home card started
  // playing. Nothing else keys off .has-player except the bottom padding,
  // which the solve does not read.
  document.body.classList.toggle('has-player', el('player').style.display !== 'none');
}
syncPlayerVisibility();
new MutationObserver(() => {
  scheduleQueueBoundsUpdate();
  syncPlayerVisibility();
}).observe(el('player'), {
  attributes: true, attributeFilter: ['style']
});

function openQueueDrawer(){
  // On phones the sidebar sits over the same area, and its right edge is
  // what --queue-left measures - opening the queue with the drawer out
  // would squeeze it to 110px. Closing first keeps the geometry simple.
  closeSidebar();
  updateQueueBounds();
  queueDrawer.classList.add('open');
  queueBackdrop.classList.add('open');
  queueDrawer.setAttribute('aria-hidden', 'false');
  renderQueuePanel();
}
function closeQueueDrawer(){
  queueDrawer.classList.remove('open');
  queueBackdrop.classList.remove('open');
  queueDrawer.setAttribute('aria-hidden', 'true');
}
function toggleQueueDrawer(){
  if (queueDrawer.classList.contains('open')) closeQueueDrawer();
  else openQueueDrawer();
}

const descModal = el('descModal');
const descModalBackdrop = el('descModalBackdrop');
// `tone` is optional: "updates" tints the body like the old inline album
// updates popover, anything else leaves it as plain description text.
function openDescModal(title, text, tone){
  el('descModalTitle').textContent = title;
  const bodyEl = el('descModalBody');
  bodyEl.textContent = text;
  bodyEl.classList.toggle('is-updates', tone === 'updates');
  descModal.classList.add('open');
  descModalBackdrop.classList.add('open');
  descModal.setAttribute('aria-hidden', 'false');
  // Keeps the backdrop and the page behind it out of text selection (see
  // body.desc-modal-open in the stylesheet) so dragging past the edge of the
  // box extends the highlight through the description instead of jumping.
  document.body.classList.add('desc-modal-open');
}
function closeDescModal(){
  descModal.classList.remove('open');
  descModalBackdrop.classList.remove('open');
  descModal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('desc-modal-open');
}
el('descModalCloseBtn').addEventListener('click', closeDescModal);
descModalBackdrop.addEventListener('click', closeDescModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && descModal.classList.contains('open')) closeDescModal();
});

/* ---------------- album cover viewer ---------------- */
const coverViewer = el('coverViewer');
const coverViewerImg = el('coverViewerImg');
const coverViewerStage = el('coverViewerStage');

// Spotify-style tilt: the cover behaves like a card held in space, so the
// corner under the pointer sinks away from the viewer and the opposite corner
// lifts towards it. There is no "where on the cover am I" without a pointer
// that can hover, so touch and pen leave it flat.
const COVER_TILT_MAX = 5; // degrees at the very edge, 0 dead centre
const coverTiltReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function resetCoverTilt(){
  coverViewerImg.classList.remove('tilting');
  coverViewerImg.style.transform = '';
}
coverViewerStage.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || coverTiltReducedMotion.matches) { resetCoverTilt(); return; }
  const rect = coverViewerStage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // -1 at the left/top edge, 0 in the middle, +1 at the right/bottom edge.
  const clamp = (n) => Math.max(-1, Math.min(1, n));
  const nx = clamp((e.clientX - rect.left) / rect.width * 2 - 1);
  const ny = clamp((e.clientY - rect.top) / rect.height * 2 - 1);
  coverViewerImg.classList.add('tilting');
  // Both angles take the same sign so the two axes don't cancel out at the
  // diagonal corners: a negative rotateX sends the bottom edge back and a
  // negative rotateY the left edge, so the corner under the pointer recedes
  // and the far corner pops forward - bottom-left in, top-right out.
  coverViewerImg.style.transform =
    `rotateX(${(-ny * COVER_TILT_MAX).toFixed(2)}deg) rotateY(${(nx * COVER_TILT_MAX).toFixed(2)}deg)`;
});
coverViewerStage.addEventListener('pointerleave', resetCoverTilt);

function openCoverViewer(src, alt){
  if (!src) return;
  coverViewerImg.src = src;
  coverViewerImg.alt = alt || '';
  resetCoverTilt();
  coverViewer.classList.add('open');
  coverViewer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('cover-viewer-open');
}
function closeCoverViewer(){
  coverViewer.classList.remove('open');
  coverViewer.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('cover-viewer-open');
  // The background colour jumps back with the class above; hold the theme's
  // colour transition off until that jump has been painted (two frames: the
  // first paints the restored colour, the second hands transitions back).
  document.body.classList.add('cover-viewer-closing');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.body.classList.remove('cover-viewer-closing');
  }));
  resetCoverTilt();
}
// The cover itself is the only thing that keeps it open: the Close link
// underneath and a click anywhere on the backdrop both shut it.
coverViewer.addEventListener('click', (e) => {
  if (e.target === coverViewerImg) return;
  closeCoverViewer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && coverViewer.classList.contains('open')) closeCoverViewer();
});

/* ---------------- drag-selection inside the description modal ----------------
   The description is the only selectable text while the modal is open, and the
   box is short, so a drag regularly leaves the text before the button is
   released. Browsers then clamp the moving end to the nearest text they can
   find, which is not what a reader expects: Firefox resolves it through the
   backdrop (wrong side of the anchor, and it periodically snapped back to the
   start of the description mid-drag, which looked like the highlight
   flickering). So the drag is driven here instead: the anchor is the caret
   under the initial press, and the moving end follows the pointer - clamped to
   the first character while the pointer is above the box and to the last
   character while it is below it. Native selection is suppressed for that
   single press only, so double/triple click and keyboard selection still work. */
(function(){
  const body = el('descModalBody');
  if (!body) return;
  let anchor = null;

  const textNode = () => {
    for (const n of body.childNodes) if (n.nodeType === 3) return n;
    return null;
  };

  // Caret position under the pointer, as a {node, offset} pair inside `body`.
  const caretAt = (x, y) => {
    let node = null, offset = 0;
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) { node = pos.offsetNode; offset = pos.offset; }
    } else if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(x, y);
      if (range) { node = range.startContainer; offset = range.startOffset; }
    }
    if (node && body.contains(node) && node !== body) return { node, offset };

    // Over the padding or past the text: clamp to the nearest end of the text.
    const tn = textNode();
    if (!tn) return null;
    const rect = body.getBoundingClientRect();
    return { node: tn, offset: y < rect.top + rect.height / 2 ? 0 : tn.length };
  };

  // Same, but points above/below the box always mean start/end of the text,
  // and sideways drags still resolve against the nearest line.
  const pointFor = (x, y) => {
    const rect = body.getBoundingClientRect();
    const tn = textNode();
    if (!tn) return null;
    if (y < rect.top) return { node: tn, offset: 0 };
    if (y > rect.bottom) return { node: tn, offset: tn.length };
    const cx = Math.min(Math.max(x, rect.left + 1), rect.right - 1);
    return caretAt(cx, y) || { node: tn, offset: 0 };
  };

  body.addEventListener('mousedown', (e) => {
    // Let the browser handle double/triple click (word/paragraph selection).
    if (e.button !== 0 || e.detail !== 1) return;
    const at = caretAt(e.clientX, e.clientY);
    if (!at) return;
    anchor = at;
    e.preventDefault();
    window.getSelection().setBaseAndExtent(at.node, at.offset, at.node, at.offset);
  });

  document.addEventListener('mousemove', (e) => {
    if (!anchor) return;
    const focus = pointFor(e.clientX, e.clientY);
    if (!focus) return;
    window.getSelection().setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    e.preventDefault();
  }, true);

  document.addEventListener('mouseup', () => { anchor = null; }, true);
})();

/* ---------------- playback menu (player bar) ---------------- */
// The sliders button opens a small panel above itself. The top slider is the
// playback speed: the audio element's pitch correction is turned OFF, so the
// track speeds up and pitches up (or slows and drops) like a record rather
// than staying at the same pitch. The lower one is a reverb send.
let playbackSpeed = 1;
const filterBtn = el('filterBtn');
const fxMenu = el('fxMenu');
const speedSlider = el('speedSlider');
const reverbSlider = el('reverbSlider');

function applyPlaybackSpeed(){
  // Loading a new src resets playbackRate to defaultPlaybackRate, so keep both
  // in step and re-apply on every load (see the loadstart listener below).
  audioEl.defaultPlaybackRate = playbackSpeed;
  audioEl.playbackRate = playbackSpeed;
  // No pitch correction = vinyl behaviour. The prefixed names cover older
  // Firefox/Chrome; assigning an unsupported property is harmless.
  audioEl.preservesPitch = false;
  audioEl.mozPreservesPitch = false;
  audioEl.webkitPreservesPitch = false;
}

function setFilterMenuOpen(open){
  fxMenu.classList.toggle('open', open);
  filterBtn.classList.toggle('menu-open', open);
  filterBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

filterBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setFilterMenuOpen(!fxMenu.classList.contains('open'));
});
// Clicks inside the panel (including on the sliders) must not reach the
// document listener below and close it again.
fxMenu.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => setFilterMenuOpen(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setFilterMenuOpen(false);
});

speedSlider.addEventListener('input', () => {
  playbackSpeed = parseFloat(speedSlider.value) || 1;
  applyPlaybackSpeed();
  el('speedVal').textContent = playbackSpeed.toFixed(2) + '×';
  updateRangeFill(speedSlider);
  // Remembered per browser, the same way the volume slider is.
  try { localStorage.setItem('archivePlaybackSpeed', playbackSpeed); } catch (err) { /* storage unavailable */ }
});
audioEl.addEventListener('loadstart', applyPlaybackSpeed);

/* ---------------- reverb (the second slider) ---------------- */
// A dry/wet pair around a convolver. The graph is only built once the slider
// leaves zero, so at 0% playback stays on the plain <audio> path. The
// element's own volume/mute are applied before the source node, so the
// player's volume and mute controls keep working either way.
let reverbAmount = 0;
let reverbCtx = null;
let reverbDry = null;
let reverbWet = null;

// Decaying noise as the impulse response: a short, bright room. The two
// channels decay at slightly different rates, which spreads the tail across
// the stereo field instead of leaving it dead centre.
function makeReverbImpulse(ctx){
  const rate = ctx.sampleRate;
  const frames = Math.floor(rate * 2.2);
  const buffer = ctx.createBuffer(2, frames, rate);
  for (let ch = 0; ch < 2; ch++){
    const data = buffer.getChannelData(ch);
    const decay = ch ? 2.6 : 2.9;
    for (let i = 0; i < frames; i++){
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / frames, decay);
    }
  }
  return buffer;
}

function ensureReverb(){
  if (reverbCtx) return reverbCtx;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    reverbCtx = new Ctx();
    const source = reverbCtx.createMediaElementSource(audioEl);
    const convolver = reverbCtx.createConvolver();
    convolver.buffer = makeReverbImpulse(reverbCtx);
    reverbDry = reverbCtx.createGain();
    reverbWet = reverbCtx.createGain();
    // Start on the current mix rather than the nodes' default 1, so creating
    // the graph never flashes a full-wet tail before the ramp takes over.
    reverbDry.gain.value = 1 - reverbAmount * 0.5;
    reverbWet.gain.value = reverbAmount;
    source.connect(reverbDry).connect(reverbCtx.destination);
    source.connect(convolver).connect(reverbWet).connect(reverbCtx.destination);
    if (reverbCtx.state === 'suspended') reverbCtx.resume().catch(() => {});
    return reverbCtx;
  } catch (err) {
    reverbCtx = null;
    return null;
  }
}

function applyReverbMix(){
  if (!reverbCtx) return;
  const now = reverbCtx.currentTime;
  reverbWet.gain.setTargetAtTime(reverbAmount, now, 0.02);
  // Half the dry signal stays even at full wet, so the slider adds space
  // instead of drowning the track.
  reverbDry.gain.setTargetAtTime(1 - reverbAmount * 0.5, now, 0.02);
}

reverbSlider.addEventListener('input', () => {
  reverbAmount = parseFloat(reverbSlider.value) || 0;
  el('reverbVal').textContent = Math.round(reverbAmount * 100) + '%';
  updateRangeFill(reverbSlider);
  if (reverbAmount > 0) ensureReverb();
  applyReverbMix();
  try { localStorage.setItem('archiveReverb', reverbAmount); } catch (err) { /* storage unavailable */ }
});

// A graph built while the context is suspended (restored setting, first play)
// only passes audio once it is resumed, and only a gesture can do that - so
// resume whenever a track starts.
audioEl.addEventListener('play', () => {
  if (reverbAmount > 0) ensureReverb();
  if (reverbCtx && reverbCtx.state === 'suspended') reverbCtx.resume().catch(() => {});
});

// Same idea as the volume slider above: both settings are restored on load.
// Saved values are snapped onto the sliders' current grids so the knobs can't
// land between stops.
const savedSpeed = parseFloat(localStorage.getItem('archivePlaybackSpeed'));
if (Number.isFinite(savedSpeed)) {
  const min = parseFloat(speedSlider.min);
  const max = parseFloat(speedSlider.max);
  const step = parseFloat(speedSlider.step) || 1;
  // Rounding to 2dp also clears the float dust a raw step multiply leaves.
  const snapped = Math.round((min + Math.round((savedSpeed - min) / step) * step) * 100) / 100;
  playbackSpeed = Math.min(max, Math.max(min, snapped));
}
speedSlider.value = playbackSpeed;
applyPlaybackSpeed();
el('speedVal').textContent = playbackSpeed.toFixed(2) + '×';
updateRangeFill(speedSlider);

const savedReverb = parseFloat(localStorage.getItem('archiveReverb'));
if (Number.isFinite(savedReverb)) {
  const step = parseFloat(reverbSlider.step) || 0.05;
  const snapped = Math.round(Math.min(1, Math.max(0, savedReverb)) / step) * step;
  reverbAmount = Math.round(snapped * 100) / 100;
}
reverbSlider.value = reverbAmount;
el('reverbVal').textContent = Math.round(reverbAmount * 100) + '%';
updateRangeFill(reverbSlider);

// The same grey "where you're hovering" preview the seek and volume bars use,
// with the matching drag tracker so it doesn't trail the pointer mid-drag.
speedSlider.__dragState = makeDragTracker(speedSlider);
reverbSlider.__dragState = makeDragTracker(reverbSlider);
attachGhostFill(speedSlider);
attachGhostFill(reverbSlider);

el('queueBtn').addEventListener('click', toggleQueueDrawer);
el('queueCloseBtn').addEventListener('click', closeQueueDrawer);
queueBackdrop.addEventListener('click', closeQueueDrawer);
el('queueClearBtn').addEventListener('click', () => {
  if (!songQueue.length) return;
  songQueue = [];
  renderQueuePanel();
  showToast("Queue cleared.");
});

// Escape also closes the queue drawer (added alongside the existing
// Escape handler for the changelog).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && queueDrawer.classList.contains('open')) {
    closeQueueDrawer();
  }
});

// Refreshes the queue badge and, if the drawer is open, its contents.
// Called from every place that mutates songQueue.
function renderQueuePanel(){
  const badge = el('queueBadge');
  const btn = el('queueBtn');
  if (badge && btn) {
    badge.textContent = songQueue.length;
    btn.classList.toggle('has-queue', songQueue.length > 0);
  }

  if (!queueListEl || !queueDrawer.classList.contains('open')) return;

  if (!songQueue.length) {
    queueListEl.innerHTML = `<div class="queue-empty"><b>Nothing queued</b>Right click or use the ⋯ menu on any song and pick "Add to Queue".</div>`;
    return;
  }

  queueListEl.innerHTML = songQueue.map((item, i) => {
    const coverUrl = (item.albumCoverUrl || "").trim();
    const hasCover = /^https?:\/\//i.test(coverUrl);
    const coverHtml = hasCover
      ? `<img class="queue-cover" src="${esc(coverUrl)}" alt="" onerror="this.style.visibility='hidden'">`
      : `<div class="queue-cover"></div>`;
    const featuresHtml = item.song.features ? ` <span>(${esc(item.song.features)})</span>` : "";
    return `
      <div class="queue-item" draggable="true" data-idx="${i}">
        <span class="queue-grip" title="Drag to reorder">
          <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>
        </span>
        ${coverHtml}
        <div class="queue-item-text">
          <div class="queue-item-name">${esc(plainSongName(item.song.name))}${featuresHtml}</div>
          <div class="queue-item-meta">${esc(item.artistName)} — ${esc(item.album.name)}</div>
        </div>
        <button class="queue-remove" type="button" data-idx="${i}" title="Remove from queue">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>
      </div>`;
  }).join("");

  queueListEl.querySelectorAll('.queue-remove').forEach(btnEl => {
    btnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = parseInt(btnEl.dataset.idx, 10);
      songQueue.splice(i, 1);
      renderQueuePanel();
    });
  });

  wireQueueDragAndDrop();
}

// Native HTML5 drag-and-drop. Each row is draggable; as the dragged row
// passes over another, a thin accent line shows where it'll land
// (drop-before / drop-after classes). On drop, the source item is
// spliced out of songQueue and reinserted at the target index.
let queueDragSrcIndex = null;

function wireQueueDragAndDrop(){
  const items = queueListEl.querySelectorAll('.queue-item');
  items.forEach(itemEl => {
    itemEl.addEventListener('dragstart', (e) => {
      queueDragSrcIndex = parseInt(itemEl.dataset.idx, 10);
      itemEl.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      // Firefox requires *some* data to be set for drag to start.
      try { e.dataTransfer.setData('text/plain', String(queueDragSrcIndex)); } catch (err) {}
    });
    itemEl.addEventListener('dragend', () => {
      itemEl.classList.remove('dragging');
      clearQueueDropMarkers();
      queueDragSrcIndex = null;
    });
    itemEl.addEventListener('dragover', (e) => {
      if (queueDragSrcIndex === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = itemEl.getBoundingClientRect();
      const after = (e.clientY - rect.top) > rect.height / 2;
      clearQueueDropMarkers();
      itemEl.classList.add(after ? 'drop-after' : 'drop-before');
    });
    itemEl.addEventListener('dragleave', () => {
      itemEl.classList.remove('drop-before', 'drop-after');
    });
    itemEl.addEventListener('drop', (e) => {
      if (queueDragSrcIndex === null) return;
      e.preventDefault();
      const targetIdx = parseInt(itemEl.dataset.idx, 10);
      const rect = itemEl.getBoundingClientRect();
      const after = (e.clientY - rect.top) > rect.height / 2;
      let newIdx = after ? targetIdx + 1 : targetIdx;
      // Splicing the source out first shifts everything after it down by one.
      if (queueDragSrcIndex < newIdx) newIdx--;
      if (newIdx === queueDragSrcIndex) { clearQueueDropMarkers(); return; }
      const [moved] = songQueue.splice(queueDragSrcIndex, 1);
      songQueue.splice(newIdx, 0, moved);
      queueDragSrcIndex = null;
      clearQueueDropMarkers();
      renderQueuePanel();
    });
  });
}
function clearQueueDropMarkers(){
  queueListEl.querySelectorAll('.drop-before, .drop-after').forEach(n =>
    n.classList.remove('drop-before', 'drop-after'));
}

/* ---------------- mobile sidebar ---------------- */
const sidebarEl = el('sidebar');
const sidebarBackdrop = el('sidebarBackdrop');
const menuBtnEl = el('menuBtn');

// True whenever the sidebar is the off-canvas drawer rather than the docked
// column. Same query the stylesheet's breakpoint uses, so a landscape phone
// (wider than 820, but a touch device) counts as drawer too.
function isDrawerLayout(){
  return matchMedia('(max-width:820px), (hover:none) and (max-width:900px)').matches;
}

function openSidebar(){
  sidebarEl.classList.add('open');
  sidebarBackdrop.classList.add('open');
  menuBtnEl.setAttribute('aria-expanded', 'true');
}
function closeSidebar(){
  sidebarEl.classList.remove('open');
  sidebarBackdrop.classList.remove('open');
  menuBtnEl.setAttribute('aria-expanded', 'false');
}
// The drawer covers the ☰ that opened it, so it has three ways back out:
// the backdrop, the header button, and Escape.
el('menuBtn').addEventListener('click', () => {
  if (sidebarEl.classList.contains('open')) closeSidebar(); else openSidebar();
});
sidebarBackdrop.addEventListener('click', closeSidebar);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sidebarEl.classList.contains('open')) closeSidebar();
});

/* ---------------- collapsing the docked sidebar ----------------
   The header button shrinks the docked panel to an icon rail and back. The
   state is the `sb-collapsed` class on <html>, which the inline script in
   <head> applies before the first paint (so a collapsed rail never flashes
   wide on reload) and which the drawer breakpoint undoes wholesale - a 64px
   drawer would be useless, so there the same button still just closes it. */
const SIDEBAR_COLLAPSED_KEY = 'archiveSidebarCollapsed';

function isSidebarCollapsed(){
  return document.documentElement.classList.contains('sb-collapsed');
}

// One button, two jobs: "Collapse sidebar" when docked, "Close menu" when the
// panel is the drawer. Kept in sync on load and whenever the breakpoint is
// crossed, not just on click.
function syncSidebarToggle(){
  const btn = el('sidebarCloseBtn');
  if (!btn) return;
  const label = isDrawerLayout() ? 'Close menu' : (isSidebarCollapsed() ? 'Expand sidebar' : 'Collapse sidebar');
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

function setSidebarCollapsed(collapsed){
  document.documentElement.classList.toggle('sb-collapsed', collapsed);
  try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (err) { /* ignore */ }
  syncSidebarToggle();
  // The content column just changed width, so everything that solves against
  // it has to be re-measured - once the slide has finished, not mid-way.
  setTimeout(() => {
    sizeHomeRows();
    syncArtistSections();
    scheduleQueueBoundsUpdate();
  }, 260);
}

el('sidebarCloseBtn').addEventListener('click', () => {
  if (isDrawerLayout()) { closeSidebar(); return; }
  setSidebarCollapsed(!isSidebarCollapsed());
});

syncSidebarToggle();
// Crossing the breakpoint swaps the button's job, so relabel it there too.
const sidebarBreakpoint = matchMedia('(max-width:820px), (hover:none) and (max-width:900px)');
if (sidebarBreakpoint.addEventListener) sidebarBreakpoint.addEventListener('change', syncSidebarToggle);

/* ---------------- sidebar info modal ----------------
   The info row opens the same box a description does: centred, over a dimmed
   page, dismissed by its X, the backdrop or Escape. It holds the three things
   that used to be spread across the panel - the standing disclaimer, the edit
   count and the Pillowcase status - so the row itself is only a trigger. */
const infoModalEl = el('infoModal');
const infoModalBackdrop = el('infoModalBackdrop');
const infoBtnEl = el('infoBtn');

function openInfoModal(){
  infoModalEl.classList.add('open');
  infoModalBackdrop.classList.add('open');
  infoModalEl.setAttribute('aria-hidden', 'false');
  infoBtnEl.setAttribute('aria-expanded', 'true');
  document.body.classList.add('desc-modal-open');
}
function closeInfoModal(){
  if (!infoModalEl.classList.contains('open')) return;
  infoModalEl.classList.remove('open');
  infoModalBackdrop.classList.remove('open');
  infoModalEl.setAttribute('aria-hidden', 'true');
  infoBtnEl.setAttribute('aria-expanded', 'false');
  // Only hand selection back if the description modal isn't also up.
  if (!descModal.classList.contains('open')) document.body.classList.remove('desc-modal-open');
}
infoBtnEl.addEventListener('click', openInfoModal);
el('infoModalCloseBtn').addEventListener('click', closeInfoModal);
infoModalBackdrop.addEventListener('click', closeInfoModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && infoModalEl.classList.contains('open')) closeInfoModal();
});

/* ---------------- song info: the playing track's description and credits ----------------
   An album page prints both columns, but only for the album you are looking
   at. A track started from Home, a card, the queue or a random run left them
   unreachable, which is what this box is for: it reads the two fields straight
   off the song object that is playing, so it works from anywhere on the site.

   No title block: the player bar under the box already names the track, the
   artist and (in its own way) the album, so repeating any of it here was three
   lines of chrome in front of the thing you opened the box to read. */
const songInfoModal = el('songInfoModal');
const songInfoBackdrop = el('songInfoBackdrop');
const songInfoBtnEl = el('songInfoBtn');

function currentSongEntry(){
  if (!currentAlbumSongs || currentSongIndex < 0) return null;
  return currentAlbumSongs[currentSongIndex] || null;
}

function renderSongInfo(){
  const song = currentSongEntry();
  const body = el('songInfoBody');
  if (!song) {
    body.innerHTML = `<p class="song-info-empty">Nothing is playing right now.</p>`;
    return;
  }
  const description = String(song.notes || "").trim();
  const credits = String(song.credits || "").trim();
  const section = (heading, text) => text
    ? `<div class="song-info-section">
         <h3 class="song-info-heading">${heading}</h3>
         <p class="song-info-text">${esc(text)}</p>
       </div>`
    : "";
  body.innerHTML = `
    ${section("Description", description)}
    ${section("Credits", credits)}
    ${description || credits ? "" : `<p class="song-info-empty">Nothing written for this song yet.</p>`}`;
}

function openSongInfoModal(){
  if (!currentSongEntry()) { showToast("Nothing is playing right now."); return; }
  // Built on open rather than kept in step: the track changes far more often
  // than the box is looked at.
  renderSongInfo();
  songInfoModal.classList.add('open');
  songInfoBackdrop.classList.add('open');
  songInfoModal.setAttribute('aria-hidden', 'false');
  songInfoBtnEl.setAttribute('aria-expanded', 'true');
  document.body.classList.add('desc-modal-open');
}
function closeSongInfoModal(){
  if (!songInfoModal.classList.contains('open')) return;
  songInfoModal.classList.remove('open');
  songInfoBackdrop.classList.remove('open');
  songInfoModal.setAttribute('aria-hidden', 'true');
  songInfoBtnEl.setAttribute('aria-expanded', 'false');
  // Only hand selection back if no other dialog is still up.
  if (!descModal.classList.contains('open') && !infoModalEl.classList.contains('open')
      && !el('changelogModal').classList.contains('open')) {
    document.body.classList.remove('desc-modal-open');
  }
}
songInfoBtnEl.addEventListener('click', openSongInfoModal);
el('songInfoCloseBtn').addEventListener('click', closeSongInfoModal);
songInfoBackdrop.addEventListener('click', closeSongInfoModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && songInfoModal.classList.contains('open')) closeSongInfoModal();
});

// One delegated handler for the tab list, so each tab added later is just
// another .nav-item with its own data-tab - no extra listener to wire up.
el('sidebarNav').addEventListener('click', (e) => {
  const item = e.target.closest('.nav-item');
  if (!item || !item.dataset.tab) return;
  showTab(item.dataset.tab);
});

// "More" opens and closes the rows nested under it. The state is remembered
// so the sidebar looks the same on the next visit; the elements are looked up
// each time because setActiveTab() calls this long before this point in the
// script has run.
function setMoreExpanded(open, remember){
  const toggle = el('moreToggle'), group = el('moreGroup');
  if (!toggle || !group) return;
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  group.hidden = !open;
  syncMoreToggleActive();
  if (!remember) return;
  try { localStorage.setItem('archiveMoreExpanded', open ? '1' : '0'); } catch {}
}

// The toggle only wears the active pill while the drawer is SHUT - once it's
// open the active row inside is on screen and does the job itself. Hoisted so
// setActiveTab(), which runs long before this point in the script, can call it.
function syncMoreToggleActive(){
  const toggle = el('moreToggle'), group = el('moreGroup');
  if (!toggle || !group) return;
  const inside = !!activeTabName && !!group.querySelector(`[data-tab="${activeTabName}"]`);
  toggle.classList.toggle('has-active', inside && group.hidden);
}

el('moreToggle').addEventListener('click', () => {
  setMoreExpanded(el('moreToggle').getAttribute('aria-expanded') !== 'true', true);
});

let moreExpandedSaved = true;
try { moreExpandedSaved = localStorage.getItem('archiveMoreExpanded') !== '0'; } catch {}
setMoreExpanded(moreExpandedSaved, false);

/* ---------------- boot ---------------- */

// Runs once every artist tab is sitting in DATA. Split out from
// buildAlbumsFromRows() because "Original Era" can now point at an
// album on a DIFFERENT artist's tab (see parseOriginalEra() above) -
// that only works once every tab has been fetched and parsed, so this
// can't happen per-tab as songs are read.
// IMPORTANT: only call this once per fresh loadAllArtists() pass (it
// already is, below) - every artist's DATA entry must come straight
// from a fresh buildAlbumsFromRows() call with no cross-listed copies
// in it yet. Calling this a second time on DATA it has already
// processed will duplicate cross-listed songs.
function crossListAndFinalize(){
  // Look up every non-divider album across every artist tab, keyed by
  // "artist name||album name" (case-insensitive) so an Original Era
  // can target an album that lives on someone else's tab.
  const byArtistAndName = new Map();
  for (const artistName in DATA) {
    (DATA[artistName] || []).forEach(album => {
      if (album.isDivider) return;
      byArtistAndName.set(`${artistName.trim().toLowerCase()}||${album.name.trim().toLowerCase()}`, album);
    });
  }

  // Cross-list: a song with an "Original Era" value also gets added to
  // every album that cell names (one per line), alongside wherever it
  // already lives, with no track number in those extra listings.
  // Copies themselves are skipped outright - a copy's target list still
  // points at every original target, so re-walking it would fan copies
  // out sideways from other copies.
  for (const artistName in DATA) {
    (DATA[artistName] || []).forEach(album => {
      if (album.isDivider) return;
      album.songs.slice().forEach(song => {
        if (song.crossListed) return;
        const targets = song.originalEraTargets || [];
        if (!targets.length) return;
        const ownTab = artistName.trim().toLowerCase();
        const isOwnTab = target => (target.eraArtist || artistName).trim().toLowerCase() === ownTab;
        // The Name/Feature(s) braces describe the copy that LEAVES this tab.
        // When the row also cross-lists onto its own tab, that copy is already
        // home, so it keeps the plain values and the braces go to the copies on
        // the other tabs. Only a row that never leaves its own tab applies them
        // there too (the comp -> edits rename).
        const leavesTab = targets.some(target => !isOwnTab(target));
        const seen = new Set();
        targets.forEach(target => {
          const key = `${(target.eraArtist || artistName).trim().toLowerCase()}||${target.eraName.toLowerCase()}`;
          if (seen.has(key)) return; // same album named twice
          seen.add(key);
          const targetAlbum = byArtistAndName.get(key);
          if (!targetAlbum) {
            const where = isOwnTab(target)
              ? "the same tab"
              : `"${target.eraArtist}"'s tab (check the artist name matches a CONFIG entry exactly)`;
            console.warn(`"Original Era" on "${song.name}" (${artistName}) says "${target.eraName}", but no album named "${target.eraName}" was found on ${where}.`);
            return;
          }
          if (targetAlbum === album) return;
          // The plain "{Title}" / "{Features}" form only speaks for the copy
          // that leaves the tab - an override that names this copy's tab always
          // wins instead.
          const usePlainForm = !isOwnTab(target) || !leavesTab;
          const copy = { ...song, trackNum: null, crossListed: true, fromAlbum: album.name, fromArtist: artistName, fromSection: album.section };
          // A row's Name/Feature(s) cells can give a copy its own title and
          // feature list, per target tab - see parseCellValue(). Only the copy is
          // changed; the song keeps its own values where it actually lives.
          const copyName = pickOverride(song.nameOverrides, target.eraArtist || artistName, usePlainForm);
          if (copyName !== null) copy.name = copyName;
          // A braced Feature(s) list is written for the tab the copy lands on, so
          // it also flips the copy to that tab's artist (see songArtistName()).
          const copyFeatures = pickOverride(song.featuresOverrides, target.eraArtist || artistName, usePlainForm);
          if (copyFeatures !== null) {
            copy.features = copyFeatures;
            copy.useTabArtist = true;
          }
          targetAlbum.songs.push(copy);
        });
      });
    });
  }

  // Finalize song order per album: sheet-numbered tracks keep their
  // given order/number, and anything with no "#" (including tracks
  // that just joined via Original Era) gets sorted alphabetically and
  // appended after them with continuing numbers.
  for (const artistName in DATA) {
    (DATA[artistName] || []).forEach(album => {
      if (album.isDivider) return;
      const numbered = album.songs.filter(s => s.trackNum !== null).sort((x,y) => x.trackNum - y.trackNum);
      // Sorted on the name with any leading ⭐ / ✨ taken off, so a marked
      // track files under its first letter instead of jumping to the top of
      // the album. Two names that differ only by emoji fall back to the raw
      // string, which keeps the order stable rather than arbitrary.
      const unnumbered = album.songs.filter(s => s.trackNum === null)
        .sort((x,y) => stripLeadingEmoji(x.name).localeCompare(stripLeadingEmoji(y.name), undefined, { sensitivity: 'base' })
          || x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }));
      let nextNum = numbered.reduce((max,s) => Math.max(max, s.trackNum), 0) + 1;
      unnumbered.forEach(s => { s.trackNum = nextNum++; });
      album.songs = [...numbered, ...unnumbered];
    });
  }
}

async function loadAllArtists(artists){
  // Fetch every artist tab at once instead of one-by-one. The old
  // for-loop awaited each tab before starting the next, so total load
  // time was roughly (number of tabs) x (one tab's fetch time) - add a
  // tab, add another full fetch's worth of wait. Promise.all fires all
  // the requests together, so the wait is bounded by the SLOWEST single
  // tab rather than the SUM of all of them, and stays flat as more
  // artist tabs get added later.
  //
  // The caller can hand over an already-resolved list (boot does); left
  // out, the index tab is re-read here - which is how "Reload
  // Spreadsheet" notices an artist that was just added to it.
  if (!artists) artists = (await resolveArtists()).artists;
  const loaded = await Promise.all(
    artists.map(async artist => [artist.name, await loadArtist(artist)])
  );
  for (const [name, albums] of loaded) {
    DATA[name] = albums;
  }
  crossListAndFinalize();
  buildSearchIndex();
}

// Used only by the cache-first boot path (see boot() below): the page
// has already painted from last time's cached rows, so this quietly
// re-fetches every tab in the background to check whether the live
// sheet actually differs from what's on screen. If nothing changed, it
// does nothing. If something did change, it rebuilds DATA from the
// fresh rows and applies it via refreshInPlace() (not renderAll() -
// see that function for why) so the user's current view updates
// automatically without getting yanked back to Home, along with a toast
// letting them know a refresh just happened.
async function silentlyRefreshCache(previousRowsByArtist){
  const rowsByArtist = { ...previousRowsByArtist };
  let anyChanged = false;
  // Re-read the artist list first: this is what picks up a tab that was just
  // added to the index tab since the page painted from cache.
  const nameKey = list => list.map(a => a.name.trim().toLowerCase()).sort().join("\n");
  const paintedKey = nameKey(ARTISTS);
  const { artists, indexOk } = await resolveArtists();
  // A tab added or removed since the paint still has to rebuild DATA (and
  // the search index), even when every row it already had is unchanged.
  if (paintedKey !== nameKey(artists)) anyChanged = true;
  await Promise.all(artists.map(async artist => {
    try {
      const rows = await fetchSheetData(CONFIG.spreadsheetId, artist.sheetTab);
      const prevRows = previousRowsByArtist[artist.name];
      if (!prevRows || JSON.stringify(prevRows) !== JSON.stringify(rows)) {
        anyChanged = true;
      }
      rowsByArtist[artist.name] = rows;
      cacheSheetRows(artist.name, rows);
    } catch (err) {
      // A single tab failing this background check just means it keeps
      // whatever rows it already had (from the original cache, or an
      // earlier successful pass of this same loop) - not treated as a
      // change, and not worth bothering the user about since the page
      // is already showing a good (if slightly stale) version.
      console.warn(`Background refresh check failed for "${artist.name}":`, err);
    }
  }));
  // An artist dropped from the index tab disappears here too (only when the
  // index was actually read - see pruneArtistData()).
  if (indexOk && pruneArtistData(artists)) anyChanged = true;
  if (!anyChanged) return;

  try {
    for (const artist of artists) {
      if (!Array.isArray(rowsByArtist[artist.name])) continue;
      DATA[artist.name] = buildAlbumsFromRows(rowsByArtist[artist.name], artist.name);
    }
    crossListAndFinalize();
    buildSearchIndex();
    showToast("Updates detected — refreshing…");
    refreshInPlace();
  } catch (err) {
    console.warn("Failed to apply refreshed sheet data:", err);
  }
}

async function reloadData(){
  const btn = el('reloadBtn');
  const label = btn.querySelector('.nav-label');
  btn.disabled = true;
  btn.classList.add('spinning');
  const originalLabel = label.textContent;
  label.textContent = 'Reloading…';
  try {
    await loadAllArtists();
    renderAll();
    showToast("Reloaded from the spreadsheet.");
  } catch (err) {
    showToast("Couldn't reload — check your connection and try again.");
  } finally {
    btn.disabled = false;
    btn.classList.remove('spinning');
    label.textContent = originalLabel;
  }
}
el('reloadBtn').addEventListener('click', reloadData);

// The links dropdown is hidden until its row is hovered/focused (see the
// .link-menu-wrap CSS), except while the dropdown itself is open - since
// the menu is position:fixed, the mouse leaves the row's hover area the
// moment it travels toward the menu, so the trigger button gets a
// .force-visible class for as long as its menu stays open, and every
// close path below clears it again.
function closeAllRowMenus(){
  document.querySelectorAll('.link-menu.open').forEach(m => m.classList.remove('open'));
  document.querySelectorAll('.link-menu-wrap.force-visible').forEach(w => w.classList.remove('force-visible'));
}

document.addEventListener('click', (e) => {
  // Both the song rows' ⋯ and the album header's ⋯ open a .link-menu sibling.
  const btn = e.target.closest('.link-menu-btn, .album-menu-btn');
  if (btn) {
    const menu = btn.nextElementSibling;
    const wasOpen = menu && menu.classList.contains('open');
    closeAllRowMenus();
    if (menu && !wasOpen) {
      // The album header's ⋯ opens rightwards from its left edge; the song
      // rows' ⋯ keeps hanging off its right edge, since that's the edge of
      // the table.
      positionLinkMenu(btn, menu, btn.classList.contains('album-menu-btn') ? 'left' : 'right');
      menu.classList.add('open');
      const wrap = btn.closest('.link-menu-wrap');
      if (wrap) wrap.classList.add('force-visible');
    }
    return;
  }
  // Picking an item closes the dropdown; the anchor's own href still
  // opens as normal (new tab), so this doesn't need to preventDefault.
  if (e.target.closest('.link-menu-item')) {
    closeAllRowMenus();
    return;
  }
  if (!e.target.closest('.link-menu')) {
    closeAllRowMenus();
  }
});

// Escape closes an open row menu, like it closes the other overlays.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAllRowMenus();
});

// A song row has no actions of its own in the browser's menu, so right-clicking
// one opens that row's own ⋯ menu (YouTube / Discord / Download / Add to Queue
// / Copy Link) at the pointer instead. Everywhere else - including inside an
// already-open menu, where the browser's menu is actually useful (copy link
// address, open in new tab) - the default menu is left alone.
//
// Album rows are keyed by data-idx, the three collection tabs by data-entry;
// both carry the same .link-menu, so both answer here.
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('tr[data-idx], tr[data-entry]');
  if (!row) {
    closeAllRowMenus();
    return;
  }
  if (e.target.closest('.link-menu')) return;
  const menu = row.querySelector('.link-menu');
  if (!menu) return;
  const btn = row.querySelector('.link-menu-btn');
  e.preventDefault();
  closeAllRowMenus();
  // Menus opened from the keyboard report (0,0): anchor those to the ⋯ button
  // rather than to the top-left corner of the window.
  if (e.clientX || e.clientY) positionLinkMenuAt(menu, e.clientX, e.clientY);
  else if (btn) positionLinkMenu(btn, menu);
  else positionLinkMenuAt(menu, 10, 10);
  menu.classList.add('open');
  const wrap = menu.closest('.link-menu-wrap');
  if (wrap) wrap.classList.add('force-visible');
});

/* Downloads. api.pillows.su serves the file itself with
   Content-Disposition: attachment, so sending the browser at it in a new tab
   just leaves a blank tab on screen until it closes itself. Loading it in the
   current tab instead starts the same download - a navigation that turns into
   a download never commits, so the page stays exactly where it is and no tab
   is created. Links to anywhere else (a Mega/MediaFire album page, say) are
   real pages and keep their normal new-tab behaviour. */
function isPillowsDownload(href){
  try {
    return new URL(href, location.href).origin === 'https://api.pillows.su';
  } catch (err) {
    return false;
  }
}

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href][target="_blank"]');
  if (!link || e.defaultPrevented) return;
  // Middle-click, cmd/ctrl-click and friends keep their usual meaning (new
  // tab / new window), as does right-click → open in new tab.
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = link.getAttribute('href');
  if (!href || !isPillowsDownload(href)) return;
  e.preventDefault();
  location.assign(href);
  showToast("Download started.");
});

// Compact dropdown for a song row's links (Watch on YouTube / Discord
// Message / Download). Unlike the description panel above, this menu
// has a fixed width - it doesn't need to fill available space - so it
// just opens below its trigger and flips above the button if there isn't
// enough room underneath.
//
// `align` picks which edge the menu hangs from: song rows' ⋯ sits at the far
// right of the table, so it hangs off the button's right edge and grows
// leftwards (the default). The album header's ⋯ passes "left": the menu
// starts at the button's left edge and grows rightwards, and only flips to
// the right-aligned position when that would push it off the window.
function positionLinkMenu(btn, menu, align){
  const margin = 8;
  const gap = 6;
  const btnRect = btn.getBoundingClientRect();

  menu.style.left = '-9999px';
  menu.style.top = '-9999px';
  menu.classList.add('open');
  const menuRect = menu.getBoundingClientRect();
  menu.classList.remove('open');

  let left;
  if (align === 'left') {
    left = btnRect.left;
    if (left + menuRect.width + margin > window.innerWidth) left = btnRect.right - menuRect.width;
  } else {
    left = btnRect.right - menuRect.width;
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));

  let top = btnRect.bottom + gap;
  if (top + menuRect.height + margin > window.innerHeight) {
    top = btnRect.top - menuRect.height - gap;
  }
  top = Math.max(margin, top);

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

// The same links dropdown, but opened at a point (a right-click) instead of
// hanging off its trigger button: it opens down-right of the pointer and
// flips/shifts when that would take it off screen.
function positionLinkMenuAt(menu, x, y){
  const margin = 8;
  const gap = 2;

  menu.style.left = '-9999px';
  menu.style.top = '-9999px';
  menu.classList.add('open');
  const menuRect = menu.getBoundingClientRect();
  menu.classList.remove('open');

  let left = x;
  if (left + menuRect.width + margin > window.innerWidth) left = x - menuRect.width;
  left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));

  let top = y + gap;
  if (top + menuRect.height + margin > window.innerHeight) top = y - menuRect.height - gap;
  top = Math.max(margin, Math.min(top, window.innerHeight - menuRect.height - margin));

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

// If every current artist tab has a cached copy of its rows from a
// previous successful load, paint straight from that - no waiting on
// Google. A cache miss (first-ever visit, a newly-added artist tab with
// nothing cached yet, or a malformed/corrupted cache) just falls back to
// the live fetch further down, so there's no scenario where the page
// fails to load.

(async function boot(){
  const cached = getSheetRowsCache();
  // The artist list from last visit, which is what the cached rows are keyed
  // by - so the cached albums can be rebuilt without waiting on the index
  // tab. Empty on a first visit (or after the cache was cleared), in which
  // case the live fetch below resolves the list from the sheet.
  const artists = getCachedArtistList();
  const haveFullCache = artists.length > 0 &&
    artists.every(artist => Array.isArray(cached[artist.name]));

  let paintedFromCache = false;
  if (haveFullCache) {
    try {
      ARTISTS = artists;
      for (const artist of artists) {
        DATA[artist.name] = buildAlbumsFromRows(cached[artist.name], artist.name);
      }
      crossListAndFinalize();
      buildSearchIndex();
      renderAll();
      paintedFromCache = true;
    } catch (err) {
      console.warn("Cached sheet data failed to render, falling back to a live fetch:", err);
    }
  }

  if (paintedFromCache) {
    // Page is already showing last time's data - quietly confirm in the
    // background whether the live sheet has actually moved on since,
    // without disturbing whatever the user does in the meantime.
    silentlyRefreshCache(cached);
  } else {
    await loadAllArtists();
    renderAll();
  }
  // The page has painted, so the player can be put back the way it was left.
  // Deliberately after renderAll(): on a reload of an album page the row it
  // belongs to has to exist before it can be marked.
  restorePlaybackState();
  // The page has painted with whatever the hash asked for and the saved drawer
  // state has survived it, so from here the sidebar belongs to the visitor.
  moreAutoOpen = true;
})();

