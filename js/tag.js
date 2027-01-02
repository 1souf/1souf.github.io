/* =====================================================================
   tag.js — the UI for tag.html.
   All the format work lives in tag-core.js (window.TagCore); this file
   only moves values between the form, the cover preview and the file.
   ===================================================================== */
(function () {
  'use strict';

  const TC = window.TagCore;
  const $ = id => document.getElementById(id);

  const els = {
    dropzone: $('dropzone'), browseBtn: $('browseBtn'), fileInput: $('fileInput'), dropError: $('dropError'),
    editor: $('editor'), fileFormat: $('fileFormat'), fileName: $('fileName'), fileMeta: $('fileMeta'), changeBtn: $('changeBtn'),
    coverFrame: $('coverFrame'), coverImg: $('coverImg'), coverEmpty: $('coverEmpty'),
    coverAddBtn: $('coverAddBtn'), coverRemoveBtn: $('coverRemoveBtn'), coverInput: $('coverInput'),
    fTitle: $('fTitle'), fArtist: $('fArtist'), fAlbumArtist: $('fAlbumArtist'), fAlbum: $('fAlbum'),
    fYear: $('fYear'), fTrack: $('fTrack'), fDisc: $('fDisc'),
    advBtns: Array.from(document.querySelectorAll('.seg button[data-adv]')),
    exportBar: $('exportBar'), barCover: $('barCover'), barName: $('barName'), barStatus: $('barStatus'),
    revertBtn: $('revertBtn'), exportBtn: $('exportBtn'),
    dropOverlay: $('dropOverlay'), overlayText: $('overlayText')
  };

  const state = {
    file: null,       // the File the user opened
    name: '',
    bytes: null,      // its contents (never mutated; every export builds from this)
    format: '',       // 'mp3' | 'flac' | 'mp4'
    original: null,   // normalized tags as read from the file
    totals: { track: '', disc: '' },   // "/12" halves of track and disc numbers, carried through untouched
    cover: null,      // { mime, data, width, height } | null
    coverUrl: '',     // object URL backing both previews
    advisory: 0,
    exported: null,   // { hash } of the last successful export, until the next edit
    busy: false
  };

  /* ---------- small helpers ---------- */
  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function setStatus(text, cls) {
    els.barStatus.textContent = text;
    els.barStatus.className = 'export-status' + (cls ? ' ' + cls : '');
  }

  function reportError(msg) {
    if (state.file) { setStatus(msg, 'err'); return; }
    els.dropError.textContent = msg;
    els.dropError.hidden = false;
    els.dropzone.classList.add('has-error');
  }

  /* ---------- form <-> state ---------- */
  function setAdvisory(v) {
    state.advisory = Number(v) === 1 ? 1 : 0;
    els.advBtns.forEach(btn => {
      const on = Number(btn.dataset.adv) === state.advisory;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
  }

  function setCover(cover) {
    if (state.coverUrl) { URL.revokeObjectURL(state.coverUrl); state.coverUrl = ''; }
    const has = !!(cover && cover.data && cover.data.length);
    state.cover = has ? {
      mime: cover.mime === 'image/png' ? 'image/png' : 'image/jpeg',
      data: cover.data,
      width: cover.width || 0,
      height: cover.height || 0
    } : null;

    if (state.cover) {
      state.coverUrl = URL.createObjectURL(new Blob([state.cover.data], { type: state.cover.mime }));
      els.coverImg.src = state.coverUrl;
      els.coverImg.hidden = false;
      els.coverEmpty.hidden = true;
      els.barCover.src = state.coverUrl;
      els.barCover.hidden = false;
      els.coverAddBtn.textContent = 'Replace';
      els.coverRemoveBtn.hidden = false;
    } else {
      els.coverImg.removeAttribute('src');
      els.coverImg.hidden = true;
      els.coverEmpty.hidden = false;
      els.barCover.removeAttribute('src');
      els.barCover.hidden = true;
      els.coverAddBtn.textContent = 'Add cover';
      els.coverRemoveBtn.hidden = true;
    }
  }

  function currentTags() {
    return TC.normalizeTags({
      title: els.fTitle.value,
      artist: els.fArtist.value,
      albumArtist: els.fAlbumArtist.value,
      album: els.fAlbum.value,
      year: els.fYear.value,
      track: els.fTrack.value,
      disc: els.fDisc.value,
      trackTotal: state.totals.track,
      discTotal: state.totals.disc,
      advisory: state.advisory,
      cover: state.cover
    });
  }

  // Which fields differ from what was read off the file. Drives the
  // "N changes ready" line and the Revert button.
  function changedList() {
    if (!state.original) return [];
    const a = currentTags();
    const b = state.original;
    const out = [];
    for (const k of ['title', 'artist', 'albumArtist', 'album', 'year', 'track', 'disc', 'advisory']) {
      if (a[k] !== b[k]) out.push(k);
    }
    const ca = a.cover, cb = b.cover;
    if ((ca && !cb) || (!ca && cb) || (ca && cb && (ca.mime !== cb.mime || !TC.bytesEqual(ca.data, cb.data)))) out.push('cover');
    return out;
  }

  function updateStatus() {
    if (!state.file) return;
    const n = changedList().length;
    els.revertBtn.disabled = n === 0;
    if (state.exported) return;   // keep the verification line until the next edit
    setStatus(n === 0 ? 'No changes yet' : n + (n === 1 ? ' change' : ' changes') + ' ready to export');
  }

  function onEdit() {
    state.exported = null;
    updateStatus();
  }

  function revertAll() {
    const o = state.original;
    if (!o) return;
    els.fTitle.value = o.title;
    els.fArtist.value = o.artist;
    els.fAlbumArtist.value = o.albumArtist;
    els.fAlbum.value = o.album;
    els.fYear.value = o.year;
    els.fTrack.value = o.track;
    els.fDisc.value = o.disc;
    setAdvisory(o.advisory);
    setCover(o.cover ? { mime: o.cover.mime, data: o.cover.data, width: o.cover.width, height: o.cover.height } : null);
    state.exported = null;
    updateStatus();
  }

  /* ---------- loading a file ---------- */
  async function loadFile(file) {
    if (!file) return;
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      reportError('Could not read that file.');
      return;
    }
    const info = TC.read(bytes);
    if (!info) {
      reportError('That file isn\u2019t an MP3, FLAC or M4A \u2014 nothing was changed.');
      return;
    }

    state.file = file;
    state.name = file.name || ('audio.' + info.format);
    state.bytes = bytes;
    state.format = info.format;
    state.original = TC.normalizeTags(info.tags);
    state.totals = { track: info.tags.trackTotal || '', disc: info.tags.discTotal || '' };
    state.exported = null;

    const t = info.tags;
    els.fTitle.value = t.title || '';
    els.fArtist.value = t.artist || '';
    els.fAlbumArtist.value = t.albumArtist || '';
    els.fAlbum.value = t.album || '';
    els.fYear.value = t.year || '';
    els.fTrack.value = t.track || '';
    els.fDisc.value = t.disc || '';
    setAdvisory(t.advisory);
    setCover(t.cover ? { mime: t.cover.mime, data: t.cover.data, width: t.cover.width || 0, height: t.cover.height || 0 } : null);

    els.fileFormat.textContent = TC.formatLabel(info.format);
    els.fileName.textContent = state.name;
    els.fileMeta.textContent = formatBytes(bytes.length) + ' \u00b7 ' + info.tagLabel;
    els.barName.textContent = state.name;

    els.dropError.hidden = true;
    els.dropzone.classList.remove('has-error');
    els.dropzone.hidden = true;
    els.editor.hidden = false;
    els.exportBar.hidden = false;
    window.scrollTo(0, 0);
    updateStatus();
  }

  /* ---------- cover art ---------- */
  async function handleCoverFile(file) {
    if (!file) return;
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      reportError('Could not read that image.');
      return;
    }
    const mime = TC.sniffImage(bytes);
    if (!mime) {
      reportError('Cover art has to be a JPEG or PNG image.');
      return;
    }
    setCover({ mime, data: bytes, width: 0, height: 0 });
    onEdit();
  }

  // The preview <img> decodes the image anyway, so its natural size is
  // free to read - FLAC PICTURE blocks carry width/height fields and we
  // fill them in properly instead of writing zeros.
  els.coverImg.addEventListener('load', () => {
    if (state.cover && !state.cover.width) {
      state.cover.width = els.coverImg.naturalWidth;
      state.cover.height = els.coverImg.naturalHeight;
    }
  });

  /* ---------- export ---------- */
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function doExport() {
    if (!state.file || state.busy) return;
    state.busy = true;
    els.exportBtn.disabled = true;
    try {
      // write() is synchronous, so the download click still happens inside
      // the click's own task - no browser treats it as a blocked pop-up.
      const res = TC.write(state.bytes, currentTags());
      const blob = new Blob([res.bytes], { type: state.file.type || 'application/octet-stream' });
      downloadBlob(blob, state.name);
      setStatus('Exported \u00b7 checking audio\u2026');

      // Proof for the promise: hash the audio payload before and after.
      // (crypto.subtle needs a secure context; if it is missing the export
      // still stands, just without the receipt.)
      let before = null;
      try {
        before = await TC.hashAudio(state.bytes, state.format);
        const after = await TC.hashAudio(res.bytes, state.format);
        if (before !== after) {
          setStatus('Audio check failed \u2014 don\u2019t use the exported file', 'err');
          return;
        }
      } catch (e) {
        before = null;
      }
      if (!before) { setStatus('\u2713 Exported', 'ok'); return; }
      state.exported = { hash: before };
      setStatus('\u2713 Exported \u00b7 audio stream bit-identical \u00b7 SHA-256 ' + before.slice(0, 10) + '\u2026', 'ok');
    } catch (err) {
      setStatus('Export failed: ' + ((err && err.message) || 'unknown error'), 'err');
    } finally {
      state.busy = false;
      els.exportBtn.disabled = false;
    }
  }

  /* ---------- events ---------- */
  els.fileInput.addEventListener('change', () => {
    const f = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    if (f) loadFile(f);
  });
  els.browseBtn.addEventListener('click', () => els.fileInput.click());
  els.changeBtn.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('click', e => {
    if (e.target.closest('button')) return;
    els.fileInput.click();
  });

  els.coverAddBtn.addEventListener('click', () => els.coverInput.click());
  els.coverRemoveBtn.addEventListener('click', () => { setCover(null); onEdit(); });
  els.coverInput.addEventListener('change', () => {
    const f = els.coverInput.files && els.coverInput.files[0];
    els.coverInput.value = '';
    if (f) handleCoverFile(f);
  });

  for (const input of [els.fTitle, els.fArtist, els.fAlbumArtist, els.fAlbum]) {
    input.addEventListener('input', onEdit);
  }
  // Numeric fields: digits only, capped at their natural width.
  for (const [input, max] of [[els.fYear, 4], [els.fTrack, 3], [els.fDisc, 3]]) {
    input.addEventListener('input', () => {
      const v = input.value.replace(/\D/g, '').slice(0, max);
      if (v !== input.value) input.value = v;
      onEdit();
    });
  }

  els.advBtns.forEach((btn, i) => {
    btn.addEventListener('click', () => { setAdvisory(btn.dataset.adv); onEdit(); });
    btn.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = els.advBtns[(i + 1) % els.advBtns.length];
      next.focus();
      setAdvisory(next.dataset.adv);
      onEdit();
    });
  });

  els.revertBtn.addEventListener('click', revertAll);
  els.exportBtn.addEventListener('click', doExport);

  /* ---------- drag & drop anywhere in the window ---------- */
  let dragDepth = 0;
  function hasFiles(e) {
    return !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') !== -1);
  }
  function dragIsImage(e) {
    const items = e.dataTransfer && e.dataTransfer.items;
    if (!items || !items.length) return false;
    const it = items[0];
    return it.kind === 'file' && /^image\//.test(it.type || '');
  }
  function showOverlay(e) {
    const forCover = !!state.file && dragIsImage(e);
    els.overlayText.textContent = forCover ? 'Drop to set cover art' : 'Drop to edit tags';
    els.dropOverlay.classList.add('on');
    els.dropzone.classList.toggle('is-drag', !state.file);
  }
  function hideOverlay() {
    els.dropOverlay.classList.remove('on');
    els.dropzone.classList.remove('is-drag');
    els.coverFrame.classList.remove('is-drag');
  }

  window.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    showOverlay(e);
  });
  window.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    if (dragDepth === 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideOverlay();
  });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    hideOverlay();
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    // An image dropped while a file is open sets the cover; anything else
    // is treated as the next audio file to edit.
    if (state.file && /^image\//.test(files[0].type || '')) handleCoverFile(files[0]);
    else loadFile(files[0]);
  });

  // Keep the browser from navigating away when a file is dropped on the
  // page but not on a drop target (e.g. over the header).
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });

  window.addEventListener('beforeunload', () => {
    if (state.coverUrl) URL.revokeObjectURL(state.coverUrl);
  });
})();
