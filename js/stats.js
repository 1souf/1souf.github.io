/* =====================================================================
   Same spreadsheet as the main archive site. The artist tabs come from
   the "Artists" tab on that sheet, exactly like index.html, so the counts
   here always match the archive. See index.html for the setup steps.
   ===================================================================== */
const CONFIG = {
  spreadsheetId: "1XOsx3BjLw7Lkb6GfvGaE0TUaRh2fYjklSr87f4_AhE0",

  // The tab in the same spreadsheet that lists the artist tabs. One artist
  // per row in column A: that text is both the sheet tab name (sheet names
  // are matched case-insensitively) and the name shown on this page.
  // Anything in the other columns is ignored. A header row ("Artist") is fine.
  artistIndexTab: "Artists"
};

// The artist list resolved from the index tab at load time (see
// resolveArtists()). Each entry is { name, sheetTab }.
let ARTISTS = [];

/* =====================================================================
   Legend / artist picker. Hidden by default; the eye button in the
   top-left corner opens it and the eye-slash button (or Esc) closes it.
   Picking a row redraws every chart for just that artist - there are no
   per-artist colours any more, since only one line is ever on screen, so
   the list doubles as the filter rather than as a colour key.
   ===================================================================== */
function esc(s){
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// null = every artist combined, which is what a fresh visit starts on.
let selectedArtist = null;

function artistSongCount(name){
  if (!STATS) return null;
  return STATS.artistTotals[name] || 0;
}

function renderLegend(){
  const list = document.getElementById('legendList');
  const items = [`<button type="button" class="legend-item ${selectedArtist === null ? 'active' : ''}" data-artist="" aria-pressed="${selectedArtist === null}">
      <span class="legend-name">All artists</span>
      <span class="legend-count" title="Songs with a file date">${STATS ? STATS.totalDated.toLocaleString() : ''}</span>
    </button>`,
    '<div class="legend-sep"></div>'];

  ARTISTS.forEach(artist => {
    const active = selectedArtist === artist.name;
    const count = artistSongCount(artist.name);
    items.push(`<button type="button" class="legend-item ${active ? 'active' : ''}" data-artist="${esc(artist.name)}" aria-pressed="${active}">
      <span class="legend-name">${esc(artist.name)}</span>
      <span class="legend-count" title="Songs with a file date">${count === null ? '' : count.toLocaleString()}</span>
    </button>`);
  });

  list.innerHTML = items.join('');
}

function setLegendOpen(open){
  const page = document.querySelector('.page');
  const toggle = document.getElementById('legendToggle');
  const close = document.getElementById('legendClose');
  page.classList.toggle('legend-open', open);
  toggle.setAttribute('aria-expanded', String(open));
  // Keyboard users: focus follows whichever button is showing.
  (open ? close : toggle).focus();
}

function updateShowingLabel(){
  const btn = document.getElementById('showingBtn');
  if (!btn) return;
  btn.textContent = `Showing: ${selectedArtist || 'All artists'}`;
  btn.classList.toggle('filtered', selectedArtist !== null);
}

// Picking an artist re-renders the whole stats block against that artist.
// Re-rendering (rather than hiding lines) is what lets the y-axis rescale
// to the selected artist and empty years drop out entirely.
function selectArtist(name){
  if (name === selectedArtist) return;
  selectedArtist = name;
  renderLegend();
  updateShowingLabel();
  if (STATS) render(STATS);
}

document.getElementById('legendList').addEventListener('click', (e) => {
  const item = e.target.closest('.legend-item');
  if (!item) return;
  selectArtist(item.dataset.artist || null);
});

document.getElementById('legendToggle').addEventListener('click', () => setLegendOpen(true));
document.getElementById('legendClose').addEventListener('click', () => setLegendOpen(false));
document.getElementById('showingBtn').addEventListener('click', () => setLegendOpen(true));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.page').classList.contains('legend-open')) setLegendOpen(false);
});

function fetchSheetData(sheetId, tabName){
  return new Promise((resolve, reject) => {
    const callbackName = 'statsSheetCallback_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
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
        if (!data || !data.table) throw new Error("Google returned no table.");
        const cols = data.table.cols || [];
        const rows = data.table.rows || [];
        const result = [];
        result.push(cols.map(c => (c && c.label) || ""));
        for (const row of rows) {
          const cells = row.c || [];
          const converted = [];
          for (let i = 0; i < cols.length; i++) {
            const cell = cells[i];
            if (!cell) converted.push("");
            else if (cell.v !== null && cell.v !== undefined && cell.v !== "") converted.push(String(cell.v));
            else if (cell.f) converted.push(String(cell.f));
            else converted.push("");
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

    script.onerror = () => { cleanup(); reject(new Error("Could not load Google Sheet.")); };
    document.body.appendChild(script);
  });
}

/* ---------------- artist list (same spreadsheet index tab as index.html) ----------------
   gviz answers an unknown sheet name by quietly serving the FIRST tab, so a
   table that looks like an album tab means the index tab wasn't found. */

function parseArtistIndexRows(rows){
  const labels = (rows[0] || []).map(v => String(v || "").trim());
  const albumTabHeaders = /^(original era|feature\(s\)|discord link\(s\)|cover & yt link\(s\))$/i;
  if (labels.length > 6 || labels.some(l => albumTabHeaders.test(l))) return null;

  const isHeaderWord = v => /^(artist|artists|artist name|name|tab|sheet ?tab|sheet|worksheet)$/i.test(String(v || "").trim());

  const data = rows.slice(1);
  // headers=1 hands the sheet's first row over as column labels. The index
  // tab may not have a header row at all, in which case those labels are
  // really its first artist - so only drop them when they look like a header.
  if (labels.length && !isHeaderWord(labels[0])) data.unshift(labels);

  const out = [];
  for (const row of data) {
    const name = String((row || [])[0] || "").trim();
    if (!name || isHeaderWord(name)) continue;
    out.push(name);
  }
  return out;
}

// Reads the index tab and fills ARTISTS. Leaves the current list alone when
// the tab is missing/unreadable/empty (so a dropped request can't blank the
// page); returns the list either way.
async function resolveArtists(){
  const tabName = String(CONFIG.artistIndexTab || "").trim();
  if (!tabName) return ARTISTS;
  try {
    const names = parseArtistIndexRows(await fetchSheetData(CONFIG.spreadsheetId, tabName));
    if (!names || !names.length) return ARTISTS;
    const out = [];
    const seen = new Set();
    for (const name of names) {
      // The name is the tab name too, so this only guards duplicate rows.
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, sheetTab: name });
    }
    ARTISTS = out;
  } catch (err) {
    console.info(`Artist index tab "${tabName}" is unavailable.`, err);
  }
  return ARTISTS;
}

/* Same row-parsing rules as index.html's buildAlbumsFromRows (columns
   matched by their row-1 header label, cross-listed songs flagged so
   they aren't double-counted) — trimmed down to just what the chart
   needs: each song's name, its own release date, and its album's. */
function buildAlbumsFromRows(rows){
  const albums = [];
  let current = null;

  const headerLabels = (rows[0] || []).map(h => String(h || "").trim().toLowerCase());
  const col = (label) => headerLabels.indexOf(label.toLowerCase());

  const idx = {
    name:        col("Name"),
    releaseDate: col("Release & File Date"),
    originalEra: col("Original Era"),
    link:        col("Link(s)"),
  };

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const a = String(row[0] || "").trim();
    const b = String(row[idx.name] || "").trim();

    // Section divider row — not an album, skip it.
    if (a !== "" && a === b) { continue; }

    // Album header row.
    if (a === "" && b !== "") {
      current = {
        name: b,
        releaseDate: String(row[idx.releaseDate] || "").trim(),
        songs: []
      };
      albums.push(current);
      continue;
    }

    // Song row.
    if (a !== "" && b !== "" && current) {
      current.songs.push({
        name: b,
        releaseDate: String(row[idx.releaseDate] || "").trim(),
        originalEra: String(row[idx.originalEra] || "").trim(),
        playLink: String(row[idx.link] || "").trim()
      });
    }
  }

  // Cross-list: a song with "Original Era" set also counts toward that
  // album, flagged so the totals below don't count it twice.
  const byName = new Map();
  albums.forEach(a => byName.set(a.name.trim().toLowerCase(), a));
  albums.forEach(album => {
    album.songs.slice().forEach(song => {
      if (!song.originalEra) return;
      const target = byName.get(song.originalEra.toLowerCase());
      if (!target || target === album) return;
      target.songs.push({ ...song, crossListed: true });
    });
  });

  return albums;
}

/* Reads a song's (or, if blank, its album's) "Release & File Date"
   cell. Google's gviz endpoint sends real Date-typed cells back as a
   JS-constructor string like "Date(2024,2,15)" (month is 0-indexed)
   rather than plain text, so that's checked first; anything else
   falls through to normal date parsing, then to a bare 4-digit year
   as a last resort. Returns null if nothing usable is found. */
function parseReleaseDate(raw){
  const str = String(raw || "").trim();
  if (!str) return null;

  const gviz = str.match(/^Date\((\d+),\s*(\d+),\s*(\d+)/);
  if (gviz) return { year: +gviz[1], month: +gviz[2] };

  const d = new Date(str);
  if (!isNaN(d.getTime())) return { year: d.getFullYear(), month: d.getMonth() };

  const yearOnly = str.match(/\b(19|20)\d{2}\b/);
  return yearOnly ? { year: +yearOnly[0], month: null } : null;
}

const MONTH_LABELS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// Same pillows.su share-link -> direct-stream-endpoint conversion as
// index.html's toStreamUrl() — kept in sync deliberately, since a track's
// duration can only ever be read off the actual audio file (see the
// comment on probeDuration below), never off the sheet.
function toStreamUrl(shareUrl){
  if (!shareUrl) return null;
  const m = shareUrl.match(/pillows\.su\/f\/([a-zA-Z0-9]+)/i);
  if (m) return `https://api.pillows.su/api/get/${m[1]}`;
  return shareUrl;
}

// Same localStorage key index.html's probeDuration() reads and writes, so
// the two pages share one cache: a track probed while browsing the
// archive is already known here, and vice versa, rather than each page
// re-probing everything from scratch.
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

// Probes one track's audio file for its duration via a throwaway <audio
// preload="metadata">, same as index.html — only the file's header gets
// fetched, not the whole track.
function probeDurationOnce(playLink){
  return new Promise(resolve => {
    const cached = getDurationCache()[playLink];
    if (cached !== undefined) { resolve(cached); return; }
    const probe = document.createElement('audio');
    probe.preload = 'metadata';
    const cleanup = () => { probe.removeAttribute('src'); probe.load(); };
    probe.addEventListener('loadedmetadata', () => {
      const secs = probe.duration;
      if (isFinite(secs) && secs > 0) { cacheDuration(playLink, secs); resolve(secs); }
      else resolve(0);
      cleanup();
    }, { once: true });
    probe.addEventListener('error', () => { cleanup(); resolve(0); }, { once: true });
    probe.src = toStreamUrl(playLink);
  });
}

// Total runtime has to be built by probing every track's audio file
// individually (see above) — for a whole catalog that can be a lot of
// files, so this works through them a handful at a time (CONCURRENCY)
// rather than firing every probe at once, and reports the running total
// back via onUpdate after each batch so the stat can count up live
// instead of sitting blank until the very last track resolves.
async function computeTotalRuntime(songs, onUpdate){
  const CONCURRENCY = 8;
  let totalSeconds = 0;
  let done = 0;
  let i = 0;
  async function worker(){
    while (i < songs.length) {
      const song = songs[i++];
      const secs = await probeDurationOnce(song.playLink);
      totalSeconds += secs;
      done++;
      onUpdate(totalSeconds, done, songs.length);
    }
  }
  const workers = Array.from({ length: Math.min(CONCURRENCY, songs.length) }, worker);
  await Promise.all(workers);
  return totalSeconds;
}

// "1,284 hrs" — a whole-catalog total reads better as a big round number
// of hours than the H:MM:SS format index.html uses for one track/album.
function formatTotalHours(totalSeconds){
  return `${Math.round(totalSeconds / 3600).toLocaleString()} hrs`;
}

async function loadAllAlbums(){
  const results = await Promise.allSettled(
    ARTISTS.map(artist =>
      fetchSheetData(CONFIG.spreadsheetId, artist.sheetTab)
        .then(buildAlbumsFromRows)
        .then(albums => albums.map(album => ({ ...album, artist: artist.name })))
    )
  );
  const allAlbums = [];
  results.forEach(r => {
    if (r.status === 'fulfilled') allAlbums.push(...r.value);
    else console.error("A tab failed to load for stats:", r.reason);
  });
  return allAlbums;
}

function aggregate(albums){
  const buckets = {};      // "year-month" -> { [artistName]: count }
  const artistTotals = {}; // artistName -> how many dated songs they have
  let minYear = null, maxYear = null;
  let totalSongs = 0, totalDated = 0;

  albums.forEach(album => {
    album.songs.forEach(song => {
      if (song.crossListed) return;
      totalSongs++;
      const parsed = parseReleaseDate(song.releaseDate || album.releaseDate);
      if (!parsed || parsed.month === null) return;
      totalDated++;
      const key = `${parsed.year}-${parsed.month}`;
      const bucket = buckets[key] || (buckets[key] = {});
      bucket[album.artist] = (bucket[album.artist] || 0) + 1;
      artistTotals[album.artist] = (artistTotals[album.artist] || 0) + 1;
      if (minYear === null || parsed.year < minYear) minYear = parsed.year;
      if (maxYear === null || parsed.year > maxYear) maxYear = parsed.year;
    });
  });

  return { buckets, artistTotals, minYear, maxYear, totalSongs, totalDated };
}

// Sum of every artist's count in a single month's bucket.
function bucketTotal(bucket){
  return bucket ? Object.values(bucket).reduce((a, b) => a + b, 0) : 0;
}

/* =====================================================================
   Charts. One line chart per year, drawn as inline SVG sized in real CSS
   pixels rather than as a fixed viewBox scaled to fit - a 720-unit
   viewBox squeezed into a 320px phone would shrink the month labels to
   about 4px. Anything width-dependent is therefore re-painted on resize.

   Scaling. The sheet's monthly counts are lopsided: one month can carry
   99 songs while the months around it carry 5 to 20, and whole years
   differ by two orders of magnitude (2 songs in 2023, 219 in 2026). A
   single linear axis across every year - what this page used to do - left
   the quiet years as a flat line on the floor and even the busy years
   looking flat outside their one spike. So each year is now scaled to
   itself, on a square-root vertical axis:
     - own axis: every card uses its full height, so the shape of the
       year is readable whatever its total. The header still carries the
       year total, its change against the year before and its peak month
       count, which is where the across-year comparison belongs; the
       chart's own axis labels show the scale it was drawn on.
     - square root: y = sqrt(v / top). It pulls the low months up off the
       baseline (a 16 next to a 99 sits at 40% height, not 16%) without
       the brutal compression of a log scale, which would have flattened
       everything into the top half instead. Gridlines sit at round song
       counts chosen to fall roughly evenly on that axis, and each month's
       count is printed above its dot so the exact value never depends on
       reading the curve.
   ===================================================================== */

let STATS = null;        // last aggregate() result
let totalRuntimeSeconds = null; // survives re-renders when the filter changes

// The twelve monthly counts for one year, for whatever is selected.
function seriesFor(stats, year){
  const out = new Array(12).fill(0);
  for (let m = 0; m < 12; m++){
    const bucket = stats.buckets[`${year}-${m}`] || {};
    out[m] = selectedArtist ? (bucket[selectedArtist] || 0) : bucketTotal(bucket);
  }
  return out;
}

// Years newest-first, dropping any the selection has nothing in: an artist
// who only turns up from 2023 on shouldn't get three flat empty blocks.
function visibleYears(stats){
  const years = [];
  for (let y = stats.maxYear; y >= stats.minYear; y--){
    if (seriesFor(stats, y).some(v => v > 0)) years.push(y);
  }
  return years;
}

// Round axis top at or just above a year's busiest month (1 / 2 / 2.5 / 5
// x 10^n): 99 -> 100, 50 -> 50, 37 -> 50, 21 -> 25, 16 -> 20, 3 -> 5.
function niceCeil(raw){
  if (raw <= 1) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const n = raw / base;
  const mult = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return mult * base;
}

// Gridline values for a square-root axis. The lines sit at round song
// counts (whole numbers, 1-2-2.5-5 series) picked to land roughly evenly
// once passed through sqrt, so the labels stay readable - 0, 5, 25, 50,
// 100 on a 100-top year - while the uneven pixel gaps between them are the
// visible tell that the axis is not linear.
function sqrtTicks(top){
  const cands = [];
  for (let e = 0; e <= 6; e++){
    for (const m of [1, 2, 2.5, 5]){
      const v = m * Math.pow(10, e);
      if (Number.isInteger(v) && v > 0 && v < top) cands.push(v);
    }
  }
  const ticks = [0];
  for (let k = 1; k <= 3; k++){
    const target = top * Math.pow(k / 4, 2);
    let best = null;
    for (const v of cands){
      if (ticks.includes(v)) continue;
      if (best === null || Math.abs(v - target) < Math.abs(best - target)) best = v;
    }
    if (best !== null) ticks.push(best);
  }
  ticks.push(top);
  return ticks.sort((a, b) => a - b);
}

// padT leaves room for the peak month's value label above its dot, and for
// the hover tooltip to sit above that label without leaving the card.
const CHART = { padL: 34, padR: 10, padT: 22, padB: 24 };

function render(stats){
  const slot = document.getElementById('statsContent');

  if (stats.totalSongs === 0) {
    slot.innerHTML = `<div class="stats-empty">Couldn't load any songs from the sheet.<br>If you're opening this file directly instead of through GitHub Pages (or a local server), that's expected — try it live instead.</div>`;
    return;
  }
  if (stats.totalDated === 0) {
    slot.innerHTML = `<div class="stats-empty">None of the ${stats.totalSongs.toLocaleString()} tracked songs have a usable "Release &amp; File Date" yet — fill that column in to see monthly stats here.</div>`;
    return;
  }

  const years = visibleYears(stats);

  // The busiest month follows the filter too - it sits directly above the
  // charts and would otherwise contradict them.
  let busiest = null;
  years.forEach(y => seriesFor(stats, y).forEach((v, m) => {
    if (!busiest || v > busiest.count) busiest = { year: y, month: m, count: v };
  }));

  const runtimeHtml = totalRuntimeSeconds === null
    ? '<span class="skel" style="display:inline-block;width:64px;height:24px;"></span>'
    : formatTotalHours(totalRuntimeSeconds);

  let html = `<div class="summary-row">
    <div class="summary-stat"><span class="summary-num">${stats.totalSongs.toLocaleString()}</span><span class="summary-label">Total Edits</span></div>
    <div class="summary-stat"><span class="summary-num">${ARTISTS.length.toLocaleString()}</span><span class="summary-label">Total Artists</span></div>
    <div class="summary-stat"><span class="summary-num" id="totalRuntimeVal">${runtimeHtml}</span><span class="summary-label">Total Runtime</span></div>
    ${busiest ? `<div class="summary-stat"><span class="summary-num">${MONTH_LABELS[busiest.month]} ${busiest.year}</span><span class="summary-label">Busiest Month · ${busiest.count}</span></div>` : ''}
  </div>`;

  if (!years.length) {
    html += `<div class="stats-empty">${esc(selectedArtist)} has no dated songs on the sheet yet.</div>`;
    slot.innerHTML = html;
    return;
  }

  years.forEach(year => {
    const values = seriesFor(stats, year);
    const total = values.reduce((a, b) => a + b, 0);
    // The chart is drawn against this year's own peak, so the peak is
    // stated here rather than left for the reader to infer from the axis.
    const peak = Math.max(...values);
    // Change against the year before, but only when that year actually had
    // something - "+42" measured against an empty 2022 says nothing.
    const prevTotal = (year - 1 >= stats.minYear)
      ? seriesFor(stats, year - 1).reduce((a, b) => a + b, 0)
      : 0;
    const delta = prevTotal > 0 ? total - prevTotal : 0;
    const deltaHtml = delta === 0
      ? ''
      : `<span class="year-delta">${delta > 0 ? '▲' : '▼'} ${Math.abs(delta).toLocaleString()} vs ${year - 1}</span>`;

    html += `<div class="year-block">
      <div class="year-header">
        <span class="year-label">${year}</span>
        <span class="year-total">${total.toLocaleString()} song${total === 1 ? '' : 's'} · peak ${peak}${deltaHtml}</span>
      </div>
      <div class="chart" data-year="${year}" role="img" aria-label="${year}: ${total} song${total === 1 ? '' : 's'} across the year, busiest month ${peak}"></div>
    </div>`;
  });

  slot.innerHTML = html;
  paintCharts(true);
}

// Draws every .chart on the page. animate is false on resize re-paints,
// so dragging the window doesn't replay the line-drawing animation.
function paintCharts(animate){
  if (!STATS) return;
  document.querySelectorAll('.chart[data-year]').forEach(container => {
    const year = Number(container.dataset.year);
    paintChart(container, year, seriesFor(STATS, year), animate);
  });
}

function paintChart(container, year, values, animate){
  const W = Math.max(240, Math.round(container.clientWidth || 600));
  const H = Math.round(container.clientHeight || 200);
  const { padL, padR, padT, padB } = CHART;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  // This year's own axis: top is the busiest month rounded up to a friendly
  // number, and the vertical position of a count is its square root over
  // that top (see the block comment above the chart code).
  const axisTop = niceCeil(Math.max(1, ...values));
  const sqrtTop = Math.sqrt(axisTop);
  const x = i => padL + (i / 11) * plotW;
  const y = v => padT + plotH - (Math.sqrt(Math.max(0, v)) / sqrtTop) * plotH;
  const gid = `chartFill-${year}`;

  const parts = [];
  parts.push(`<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" style="stop-color:var(--stamp);stop-opacity:.22"/>
      <stop offset="100%" style="stop-color:var(--stamp);stop-opacity:0"/>
    </linearGradient></defs>`);

  // Horizontal gridlines + their value labels: round counts at their
  // square-root heights, so the gaps between lines are uneven by design.
  sqrtTicks(axisTop).forEach(v => {
    const gy = y(v);
    parts.push(`<line class="chart-grid" x1="${padL}" y1="${gy.toFixed(1)}" x2="${padL + plotW}" y2="${gy.toFixed(1)}"/>`);
    parts.push(`<text class="chart-axis" x="${padL - 8}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end">${Math.round(v)}</text>`);
  });

  // Month labels. On a narrow chart every other month is dropped rather
  // than letting the abbreviations run into each other.
  const labelEvery = (plotW / 11) < 24 ? 2 : 1;
  MONTH_LABELS.forEach((label, i) => {
    if (i % labelEvery !== 0) return;
    parts.push(`<text class="chart-axis" x="${x(i).toFixed(1)}" y="${H - 7}" text-anchor="middle">${label}</text>`);
  });

  const pts = values.map((v, i) => [x(i), y(v)]);
  const linePath = 'M' + pts.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L ');
  const baseY = (padT + plotH).toFixed(1);
  const areaPath = `${linePath} L ${x(11).toFixed(1)} ${baseY} L ${x(0).toFixed(1)} ${baseY} Z`;

  parts.push(`<path d="${areaPath}" fill="url(#${gid})"/>`);
  parts.push(`<path class="chart-line${animate ? ' draw' : ''}" pathLength="1" d="${linePath}"/>`);
  // The count above every non-zero month. Dropped when the months get too
  // close for a number to sit between them (narrow windows); the hover
  // tooltip still has the exact value there. The first and last months'
  // labels shift inward and anchor to the side, so the January one never
  // stacks on top of the axis label at the left edge.
  const showValues = (plotW / 11) >= 26;
  pts.forEach((p, i) => {
    parts.push(`<circle class="chart-dot${values[i] ? '' : ' zero'}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6"/>`);
    if (showValues && values[i] > 0) {
      const anchor = i === 0 ? 'start' : i === 11 ? 'end' : 'middle';
      const dx = i === 0 ? 6 : i === 11 ? -6 : 0;
      parts.push(`<text class="chart-val" x="${(p[0] + dx).toFixed(1)}" y="${(p[1] - 8).toFixed(1)}" text-anchor="${anchor}">${values[i]}</text>`);
    }
  });
  parts.push(`<line class="chart-cursor" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}"/>`);
  parts.push(`<circle class="chart-focus" r="4.5" cx="0" cy="0"/>`);
  parts.push(`<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>`);

  container.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${parts.join('')}</svg>` +
    `<div class="chart-tip"></div>`;

  const svg = container.querySelector('svg');
  const tip = container.querySelector('.chart-tip');
  const cursor = svg.querySelector('.chart-cursor');
  const focus = svg.querySelector('.chart-focus');

  if (animate) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduce) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const line = svg.querySelector('.chart-line');
        if (line) line.classList.add('in');
      }));
    }
  }

  // Hover: nearest month wins, so the pointer never has to land exactly on
  // a dot. The crosshair + tooltip are the stock-chart part of this.
  const hide = () => {
    cursor.classList.remove('on');
    focus.classList.remove('on');
    tip.classList.remove('on');
  };
  container.addEventListener('pointerleave', hide);
  container.addEventListener('pointermove', (e) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const local = pt.matrixTransform(ctm.inverse());
    const i = Math.max(0, Math.min(11, Math.round((local.x - padL) / (plotW / 11))));
    const value = values[i];
    const px = x(i);
    const py = y(value);

    cursor.setAttribute('x1', px.toFixed(1));
    cursor.setAttribute('x2', px.toFixed(1));
    focus.setAttribute('cx', px.toFixed(1));
    focus.setAttribute('cy', py.toFixed(1));
    cursor.classList.add('on');
    focus.classList.add('on');

    tip.innerHTML = `<b>${MONTH_LABELS[i]} ${year}</b> <span>· ${value} song${value === 1 ? '' : 's'}</span>`;
    tip.classList.add('on');

    const box = container.getBoundingClientRect();
    const svgBox = svg.getBoundingClientRect();
    const scale = svgBox.width / W;
    const left = (svgBox.left - box.left) + px * scale;
    const top = (svgBox.top - box.top) + py * scale;
    // Clamp horizontally so it never hangs off either edge of the chart.
    // Vertically it floats above the month's own count label - the number
    // printed above the dot - not just above the dot, with the arrow on
    // its underside pointing back down at the dot. That is ~54px above the
    // dot, so for the peak month it rises past the top of the plot into the
    // gap under the year header (sized for it in .year-header); keeping it
    // inside the box would push it back down over the number it is
    // describing. The arrow rides --arrow-x so it keeps pointing at the
    // dot even when the bubble itself is clamped at a chart edge.
    const TIP_LIFT = 28;
    const halfW = tip.offsetWidth / 2;
    const tipLeft = Math.max(halfW + 4, Math.min(box.width - halfW - 4, left));
    tip.style.left = `${tipLeft}px`;
    tip.style.top = `${top - TIP_LIFT}px`;
    const arrowX = Math.max(10, Math.min(tip.offsetWidth - 10, left - (tipLeft - halfW)));
    tip.style.setProperty('--arrow-x', `${arrowX.toFixed(1)}px`);
  });
}

// Charts are sized in real pixels, so a width change needs a re-paint.
let chartResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(chartResizeTimer);
  chartResizeTimer = setTimeout(() => paintCharts(false), 150);
});

(async function boot(){
  try {
    const artists = await resolveArtists();
    if (!artists.length) {
      document.getElementById('statsContent').innerHTML = `<div class="stats-empty">No artist tabs were found. List each artist on the spreadsheet's "Artists" tab (one per row in column A, matching its sheet tab) and check the spreadsheetId in CONFIG.</div>`;
      return;
    }
    renderLegend();

    const albums = await loadAllAlbums();
    const stats = aggregate(albums);
    STATS = stats;
    // Again, now that there are counts to put beside each name.
    renderLegend();
    updateShowingLabel();
    render(stats);

    // Runtime can only be known by probing each track's actual audio file
    // (see computeTotalRuntime above), so it's filled in after everything
    // else has already painted rather than delaying the rest of the page
    // on it. Cross-listed duplicates are skipped, same as the song counts
    // in aggregate(), so a track appearing on two albums isn't counted
    // twice; tracks with no file linked yet are skipped too, since there's
    // nothing to probe.
    const songs = [];
    albums.forEach(album => album.songs.forEach(song => {
      if (!song.crossListed && song.playLink) songs.push(song);
    }));
    if (songs.length) {
      computeTotalRuntime(songs, (totalSeconds) => {
        // Kept on the outside so switching artist doesn't reset the stat
        // back to a skeleton - render() reads it back on every re-render.
        totalRuntimeSeconds = totalSeconds;
        const runtimeEl = document.getElementById('totalRuntimeVal');
        if (runtimeEl) runtimeEl.textContent = formatTotalHours(totalSeconds);
      });
    } else {
      totalRuntimeSeconds = 0;
      const runtimeEl = document.getElementById('totalRuntimeVal');
      if (runtimeEl) runtimeEl.textContent = "0 hrs";
    }
  } catch (err) {
    console.error(err);
    document.getElementById('statsContent').innerHTML = `<div class="stats-empty">Something went wrong loading the stats — check the browser console for details.</div>`;
  }
})();
