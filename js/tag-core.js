/* =====================================================================
   tag-core.js — the tag readers and writers behind tag.html.
   No DOM in here: the same file runs in the browser (window.TagCore) and
   in Node for the test harness.

   The promise this file has to keep: the audio stream is never touched.
   For every format the write path is "parse the metadata container, emit
   a new one, splice it around the original bytes" — MP3 audio frames,
   FLAC frames and MP4 mdat payloads are copied verbatim, never decoded
   or re-encoded.

   Formats:
     mp3   ID3v2.2 / 2.3 / 2.4 read, ID3v2.3 written (widest support),
           trailing ID3v1 (if present) updated in place.
     flac  Vorbis comments + PICTURE block; STREAMINFO and frames untouched.
     mp4   iTunes ilst atoms inside moov/udta/meta; chunk offsets patched
           when the rebuilt moov moves mdat.
   ===================================================================== */
(function (root) {
  'use strict';

  /* ---------- tiny byte helpers ---------- */
  const UTF8 = new TextEncoder();
  const DEC_UTF8 = new TextDecoder('utf-8');
  const DEC_LATIN1 = new TextDecoder('latin1');
  const DEC_UTF16LE = new TextDecoder('utf-16le');
  const DEC_UTF16BE = new TextDecoder('utf-16be');

  function asciiBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }
  function asciiStr(bytes, offset, length) {
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(bytes[offset + i]);
    return s;
  }
  function u16be(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u24be(b, o) { return (b[o] << 16) | (b[o + 1] << 8) | b[o + 2]; }
  function u32be(b, o) { return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0; }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function putU32be(b, o, v) {
    b[o] = (v >>> 24) & 0xff; b[o + 1] = (v >>> 16) & 0xff; b[o + 2] = (v >>> 8) & 0xff; b[o + 3] = v & 0xff;
  }
  function putU32le(b, o, v) {
    b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff;
  }
  function syncsafe(b, o) {
    return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
  }
  function concat(parts) {
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }
  function digits(v, max) {
    const s = String(v == null ? '' : v).replace(/\D/g, '');
    return max ? s.slice(0, max) : s;
  }
  function bytesEqual(a, b) {
    if (!a || !b) return a === b;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function sniffImage(data) {
    if (!data || data.length < 4) return null;
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
    return null;
  }

  function emptyTags() {
    return {
      title: '', artist: '', albumArtist: '', album: '',
      year: '', track: '', disc: '', trackTotal: '', discTotal: '',
      advisory: 0, cover: null
    };
  }

  function normalizeTags(tags) {
    const src = tags || {};
    const t = emptyTags();
    t.title = String(src.title == null ? '' : src.title);
    t.artist = String(src.artist == null ? '' : src.artist);
    t.albumArtist = String(src.albumArtist == null ? '' : src.albumArtist);
    t.album = String(src.album == null ? '' : src.album);
    t.year = digits(src.year, 4);
    t.track = digits(src.track, 3);
    t.disc = digits(src.disc, 3);
    t.trackTotal = digits(src.trackTotal, 3);
    t.discTotal = digits(src.discTotal, 3);
    t.advisory = String(src.advisory) === '1' ? 1 : 0;
    if (src.cover && src.cover.data && src.cover.data.length) {
      t.cover = {
        mime: src.cover.mime === 'image/png' ? 'image/png' : 'image/jpeg',
        data: src.cover.data,
        width: src.cover.width || 0,
        height: src.cover.height || 0
      };
    }
    return t;
  }

  /* =====================================================================
     ID3v2 (MP3)
     ===================================================================== */

  // v2.2 three-character ids that have a v2.3 four-character twin. Frames
  // not in this table are dropped on the way out (v2.2 is ancient anyway).
  const ID3_V22_MAP = {
    TT2: 'TIT2', TP1: 'TPE1', TP2: 'TPE2', TAL: 'TALB', TRK: 'TRCK', TPA: 'TPOS',
    TYE: 'TYER', TCO: 'TCON', TCM: 'TCOM', TP3: 'TPE3', TPB: 'TPUB', TEN: 'TENC',
    TSS: 'TSSE', TBP: 'TBPM', TLA: 'TLAN', TLE: 'TLEN', TCR: 'TCOP', TXX: 'TXXX',
    COM: 'COMM', TT1: 'TIT1', TT3: 'TIT3', TOT: 'TOAL', TOA: 'TOPE', TOF: 'TOFN',
    TOL: 'TOLY', TOR: 'TORY', TSI: 'TSIZ', TKE: 'TKEY', TMT: 'TMED', TFT: 'TFLT',
    WXX: 'WXXX'
  };
  // Frames the editor owns outright. Everything else in the tag is carried
  // over untouched so a genre, comment or replaygain frame survives an edit.
  const ID3_SKIP_IDS = new Set(['TIT2', 'TPE1', 'TPE2', 'TALB', 'TRCK', 'TPOS', 'TYER', 'TDRC']);

  function decodeId3Text(enc, bytes) {
    if (!bytes.length) return '';
    if (enc === 0) return DEC_LATIN1.decode(bytes);
    if (enc === 3) return DEC_UTF8.decode(bytes);
    if (enc === 2) return DEC_UTF16BE.decode(bytes);
    // enc 1: a BOM decides; without one assume little-endian
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return DEC_UTF16BE.decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return DEC_UTF16LE.decode(bytes.subarray(2));
    return DEC_UTF16LE.decode(bytes);
  }

  // Splits an ID3 text payload on its terminators (single NUL for 8-bit
  // encodings, aligned double NUL for UTF-16). The last piece is whatever
  // follows the final terminator and may be empty.
  function splitId3Strings(enc, bytes) {
    const wide = enc === 1 || enc === 2;
    const out = [];
    let start = 0;
    if (!wide) {
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 0) { out.push(decodeId3Text(enc, bytes.subarray(start, i))); start = i + 1; }
      }
    } else {
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        if (bytes[i] === 0 && bytes[i + 1] === 0) {
          out.push(decodeId3Text(enc, bytes.subarray(start, i)));
          start = i + 2;
        }
      }
    }
    out.push(decodeId3Text(enc, bytes.subarray(start)));
    return out;
  }

  function readId3Terminated(enc, bytes, start) {
    const wide = enc === 1 || enc === 2;
    if (!wide) {
      for (let i = start; i < bytes.length; i++) {
        if (bytes[i] === 0) return { text: decodeId3Text(enc, bytes.subarray(start, i)), next: i + 1 };
      }
      return { text: decodeId3Text(enc, bytes.subarray(start)), next: bytes.length };
    }
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        return { text: decodeId3Text(enc, bytes.subarray(start, i)), next: i + 2 };
      }
    }
    return { text: decodeId3Text(enc, bytes.subarray(start)), next: bytes.length };
  }

  function deUnsync(b) {
    const out = [];
    for (let i = 0; i < b.length; i++) {
      out.push(b[i]);
      if (b[i] === 0xff && i + 1 < b.length && b[i + 1] === 0x00) i++;
    }
    return new Uint8Array(out);
  }

  // Parses one ID3v2 tag starting at `offset`. Returns null when there is
  // no tag there. `frames[].raw` holds the original frame bytes (only for
  // plain v2.3 frames, which can be re-emitted verbatim); `data` is the
  // decoded payload with any v2.4 prefixes stripped.
  function parseId3TagAt(bytes, offset) {
    if (offset + 10 > bytes.length) return null;
    if (bytes[offset] !== 0x49 || bytes[offset + 1] !== 0x44 || bytes[offset + 2] !== 0x33) return null;
    const major = bytes[offset + 3];
    if (major < 2 || major > 4) return null;
    const flags = bytes[offset + 5];
    const size = syncsafe(bytes, offset + 6);
    if (offset + 10 + size > bytes.length) return null;
    const end = offset + 10 + size + ((major === 4 && (flags & 0x10)) ? 10 : 0);
    const tagUnsync = (flags & 0x80) !== 0;
    let body = bytes.subarray(offset + 10, offset + 10 + size);
    if (tagUnsync && major < 4) body = deUnsync(body);
    let pos = 0;
    if (flags & 0x40) {
      if (major === 3) pos = 4 + u32be(body, 0);
      else if (major === 4) pos = syncsafe(body, 0);
    }
    const frames = [];
    if (major === 2) {
      while (pos + 6 <= body.length) {
        const id = asciiStr(body, pos, 3);
        if (!/^[A-Z0-9]{3}$/.test(id)) break;
        const fsize = u24be(body, pos + 3);
        if (fsize === 0 || pos + 6 + fsize > body.length) break;
        let data = body.subarray(pos + 6, pos + 6 + fsize);
        let nid = ID3_V22_MAP[id] || null;
        if (id === 'PIC') {
          // enc(1) + "JPG"/"PNG"(3) + rest  ->  enc(1) + mime + NUL + rest
          const enc = data[0];
          const fmt = asciiStr(data, 1, 3).toUpperCase();
          const mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
          const mb = asciiBytes(mime);
          const rest = data.subarray(4);
          const nd = new Uint8Array(1 + mb.length + 1 + rest.length);
          nd[0] = enc;
          nd.set(mb, 1);
          nd[1 + mb.length] = 0;
          nd.set(rest, 2 + mb.length);
          data = nd;
          nid = 'APIC';
        }
        if (nid) frames.push({ id: nid, data, raw: null });
        pos += 6 + fsize;
      }
    } else {
      const v4 = major === 4;
      while (pos + 10 <= body.length) {
        const id = asciiStr(body, pos, 4);
        if (!/^[A-Z0-9]{4}$/.test(id)) break;   // padding
        const fsize = v4 ? syncsafe(body, pos + 4) : u32be(body, pos + 4);
        const fflags = u16be(body, pos + 8);
        if (fsize === 0) { pos += 10; continue; }
        if (pos + 10 + fsize > body.length) break;
        const fmtFlags = fflags & 0x00ff;
        if (v4) {
          if (fmtFlags & 0x0c) { pos += 10 + fsize; continue; }   // compressed / encrypted
          let p = pos + 10;
          if (fmtFlags & 0x40) p += 1;                            // grouping id
          if (fmtFlags & 0x01) p += 4;                            // data length indicator
          if (p > pos + 10 + fsize) { pos += 10 + fsize; continue; }
          let data = body.subarray(p, pos + 10 + fsize);
          if ((fmtFlags & 0x02) || tagUnsync) data = deUnsync(data);
          frames.push({ id, data, raw: null });
        } else {
          if (fmtFlags & 0xc0) { pos += 10 + fsize; continue; }   // compressed / encrypted
          const raw = (tagUnsync ? null : bytes.subarray(offset + 10 + pos, offset + 10 + pos + 10 + fsize));
          const data = (fmtFlags & 0x20) ? null : body.subarray(pos + 10, pos + 10 + fsize);
          frames.push({ id, data, raw });
        }
        pos += 10 + fsize;
      }
    }
    return { version: major, flags, size, end, frames };
  }

  function id3FirstText(data) {
    if (!data || !data.length) return '';
    const enc = data[0];
    return splitId3Strings(enc, data.subarray(1))
      .map(s => s.replace(/\0+$/g, '').trim())
      .filter(Boolean)
      .join('/');
  }

  // "3/12" -> { n: '3', total: '12' }. The total is carried through
  // untouched so editing only the number never eats it.
  function id3Pair(data) {
    const p = id3FirstText(data).split('/');
    return { n: digits(p[0], 3), total: p[1] ? digits(p[1], 3) : '' };
  }

  function id3ParseTxxx(data) {
    if (!data || !data.length) return null;
    const enc = data[0];
    const r = readId3Terminated(enc, data, 1);
    const value = decodeId3Text(enc, data.subarray(r.next)).replace(/\0+$/g, '');
    return { desc: r.text, value };
  }

  function id3ParseApic(data) {
    if (!data || data.length < 4) return null;
    const enc = data[0];
    let p = 1;
    let mimeEnd = p;
    while (mimeEnd < data.length && data[mimeEnd] !== 0) mimeEnd++;
    let mime = asciiStr(data, p, mimeEnd - p).toLowerCase();
    p = mimeEnd + 1;
    if (p >= data.length) return null;
    const type = data[p++];
    const { next } = readId3Terminated(enc, data, p);
    const img = data.subarray(next);
    if (!img.length) return null;
    if (mime === 'image/jpg' || mime === 'jpg' || mime === 'jpeg') mime = 'image/jpeg';
    if (mime === 'png') mime = 'image/png';
    if (mime !== 'image/jpeg' && mime !== 'image/png') mime = sniffImage(img) || 'image/jpeg';
    return { mime, type, data: img };
  }

  function id3ReadTags(frames) {
    const tags = emptyTags();
    let fallbackCover = null;
    for (const f of frames) {
      if (!f.data) continue;
      switch (f.id) {
        case 'TIT2': tags.title = id3FirstText(f.data); break;
        case 'TPE1': tags.artist = id3FirstText(f.data); break;
        case 'TPE2': tags.albumArtist = id3FirstText(f.data); break;
        case 'TALB': tags.album = id3FirstText(f.data); break;
        case 'TRCK': {
          const p = id3Pair(f.data);
          tags.track = p.n; tags.trackTotal = p.total;
          break;
        }
        case 'TPOS': {
          const p = id3Pair(f.data);
          tags.disc = p.n; tags.discTotal = p.total;
          break;
        }
        case 'TYER': if (!tags.year) tags.year = digits(id3FirstText(f.data), 4); break;
        case 'TDRC': if (!tags.year) tags.year = digits(id3FirstText(f.data), 4); break;
        case 'TXXX': {
          const t = id3ParseTxxx(f.data);
          if (t && t.desc.toUpperCase() === 'ITUNESADVISORY') tags.advisory = t.value.trim() === '1' ? 1 : 0;
          break;
        }
        case 'APIC': {
          const c = id3ParseApic(f.data);
          if (c) {
            if (c.type === 3 && !tags.cover) tags.cover = { mime: c.mime, data: c.data };
            else if (!fallbackCover) fallbackCover = { mime: c.mime, data: c.data };
          }
          break;
        }
      }
    }
    if (!tags.cover && fallbackCover) tags.cover = fallbackCover;
    return tags;
  }

  function encodeId3Text(str) {
    let latin = true;
    for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) > 0xff) { latin = false; break; }
    if (latin) return { enc: 0, bytes: asciiBytes(str) };
    const out = new Uint8Array(2 + str.length * 2);
    out[0] = 0xff; out[1] = 0xfe;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      out[2 + i * 2] = c & 0xff;
      out[3 + i * 2] = c >> 8;
    }
    return { enc: 1, bytes: out };
  }

  function id3Frame(id, data) {
    const out = new Uint8Array(10 + data.length);
    out.set(asciiBytes(id), 0);
    putU32be(out, 4, data.length);
    out.set(data, 10);
    return out;
  }

  function id3TextFrame(id, str) {
    if (!str) return null;
    const { enc, bytes } = encodeId3Text(str);
    const data = new Uint8Array(1 + bytes.length);
    data[0] = enc;
    data.set(bytes, 1);
    return id3Frame(id, data);
  }

  function id3TxxxFrame(desc, value) {
    const db = asciiBytes(desc);
    const { enc, bytes } = encodeId3Text(value);
    const data = new Uint8Array(1 + db.length + 1 + bytes.length);
    data[0] = enc;
    data.set(db, 1);
    data[1 + db.length] = 0;
    data.set(bytes, 2 + db.length);
    return id3Frame('TXXX', data);
  }

  function id3ApicFrame(mime, img) {
    const mb = asciiBytes(mime === 'image/png' ? 'image/png' : 'image/jpeg');
    // enc 0 | mime | NUL | picture type 3 (front cover) | empty description | image
    const data = new Uint8Array(1 + mb.length + 1 + 1 + 1 + img.length);
    data[0] = 0;
    data.set(mb, 1);
    data[1 + mb.length] = 0;
    data[2 + mb.length] = 3;
    data[3 + mb.length] = 0;
    data.set(img, 4 + mb.length);
    return id3Frame('APIC', data);
  }

  function id3BuildTag(frames) {
    const body = concat(frames);
    const head = new Uint8Array(10);
    head[0] = 0x49; head[1] = 0x44; head[2] = 0x33;
    head[3] = 3; head[4] = 0; head[5] = 0;
    const n = body.length;
    head[6] = (n >>> 21) & 0x7f;
    head[7] = (n >>> 14) & 0x7f;
    head[8] = (n >>> 7) & 0x7f;
    head[9] = n & 0x7f;
    return concat([head, body]);
  }

  function id3v1Write(bytes, tags) {
    const len = bytes.length;
    if (len < 128) return bytes;
    const o = len - 128;
    if (!(bytes[o] === 0x54 && bytes[o + 1] === 0x41 && bytes[o + 2] === 0x47)) return bytes;
    const out = bytes.slice();
    const put = (off, size, str) => {
      out.fill(0, off, off + size);
      const b = asciiBytes(String(str == null ? '' : str).replace(/[^\x00-\xff]/g, '?'));
      out.set(b.subarray(0, size), off);
    };
    put(o + 3, 30, tags.title);
    put(o + 33, 30, tags.artist);
    put(o + 63, 30, tags.album);
    put(o + 93, 4, tags.year);
    if (tags.track) {
      out[o + 125] = 0;
      out[o + 126] = Math.min(255, parseInt(tags.track, 10) || 0);
    }
    return out;
  }

  // ID3v1 (128 bytes at the very end, "TAG" + fixed-width fields). Only
  // read as a fallback when there is no ID3v2 tag at all, so a v1-only
  // file still opens with its values in the form.
  function id3v1Read(bytes) {
    const len = bytes.length;
    if (len < 128) return null;
    const o = len - 128;
    if (!(bytes[o] === 0x54 && bytes[o + 1] === 0x41 && bytes[o + 2] === 0x47)) return null;
    const field = (off, size) => DEC_LATIN1.decode(bytes.subarray(o + off, o + off + size)).replace(/\0+$/g, '').trim();
    const tags = emptyTags();
    tags.title = field(3, 30);
    tags.artist = field(33, 30);
    tags.album = field(63, 30);
    tags.year = digits(field(93, 4), 4);
    if (bytes[o + 125] === 0 && bytes[o + 126] !== 0) tags.track = String(bytes[o + 126]);
    return tags;
  }

  function mp3Read(bytes) {
    let off = 0;
    let first = null;
    for (;;) {
      const t = parseId3TagAt(bytes, off);
      if (!t) break;
      if (!first) first = t;
      off = t.end;
    }
    const v1 = first ? null : id3v1Read(bytes);
    return {
      tags: first ? id3ReadTags(first.frames) : (v1 || emptyTags()),
      tagLabel: first ? 'ID3v2.' + first.version : (v1 ? 'ID3v1 only' : 'No tag')
    };
  }

  function mp3Write(bytes, rawTags) {
    const tags = normalizeTags(rawTags);
    let audioStart = 0;
    let first = null;
    for (;;) {
      const t = parseId3TagAt(bytes, audioStart);
      if (!t) break;
      if (!first) first = t;
      audioStart = t.end;
    }
    const frames = [];

    // Our fields, in a fixed order, only when they have a value.
    if (tags.title) frames.push(id3TextFrame('TIT2', tags.title));
    if (tags.artist) frames.push(id3TextFrame('TPE1', tags.artist));
    if (tags.albumArtist) frames.push(id3TextFrame('TPE2', tags.albumArtist));
    if (tags.album) frames.push(id3TextFrame('TALB', tags.album));
    if (tags.year) frames.push(id3TextFrame('TYER', tags.year));
    if (tags.track) frames.push(id3TextFrame('TRCK', tags.trackTotal ? tags.track + '/' + tags.trackTotal : tags.track));
    if (tags.disc) frames.push(id3TextFrame('TPOS', tags.discTotal ? tags.disc + '/' + tags.discTotal : tags.disc));
    frames.push(id3TxxxFrame('ITUNESADVISORY', String(tags.advisory)));
    if (tags.cover) frames.push(id3ApicFrame(tags.cover.mime, tags.cover.data));

    // Everything else the original tag carried, verbatim where possible.
    if (first) {
      // "The cover" is the first front-cover APIC, or the first APIC of any
      // type when the file has no type-3 frame (ffmpeg writes type 0).
      // That one frame is ours to replace or remove; other pictures stay.
      let coverIdx = -1, firstApic = -1;
      first.frames.forEach((f, i) => {
        if (f.id !== 'APIC' || !f.data) return;
        const c = id3ParseApic(f.data);
        if (!c) return;
        if (firstApic < 0) firstApic = i;
        if (c.type === 3 && coverIdx < 0) coverIdx = i;
      });
      if (coverIdx < 0) coverIdx = firstApic;
      first.frames.forEach((f, i) => {
        if (i === coverIdx) return;
        if (ID3_SKIP_IDS.has(f.id)) return;
        if (f.id === 'TXXX' && f.data) {
          const t = id3ParseTxxx(f.data);
          if (t && t.desc.toUpperCase() === 'ITUNESADVISORY') return;
        }
        if (f.raw) frames.push(f.raw);
        else if (f.data) frames.push(id3Frame(f.id, f.data));
      });
    }

    const head = frames.length ? id3BuildTag(frames) : new Uint8Array(0);
    const out = concat([head, bytes.subarray(audioStart)]);
    return id3v1Write(out, tags);
  }

  function mp3AudioRanges(bytes) {
    let start = 0;
    for (;;) {
      const t = parseId3TagAt(bytes, start);
      if (!t) break;
      start = t.end;
    }
    let end = bytes.length;
    if (end - start >= 128 &&
        bytes[end - 128] === 0x54 && bytes[end - 127] === 0x41 && bytes[end - 126] === 0x47) end -= 128;
    if (end < start) end = start;
    return [[start, end]];
  }

  /* =====================================================================
     FLAC (Vorbis comments + PICTURE blocks)
     ===================================================================== */
  const FLAC_MANAGED = new Set([
    'TITLE', 'ARTIST', 'ALBUMARTIST', 'ALBUM', 'DATE',
    'TRACKNUMBER', 'TRACKTOTAL', 'TOTALTRACKS', 'DISCNUMBER', 'DISCTOTAL',
    'TOTALDISCS', 'ITUNESADVISORY'
  ]);

  function flacParseBlocks(bytes) {
    if (bytes.length < 8 || asciiStr(bytes, 0, 4) !== 'fLaC') return null;
    const blocks = [];
    let p = 4;
    for (;;) {
      if (p + 4 > bytes.length) return null;
      const h = bytes[p];
      const type = h & 0x7f;
      const len = u24be(bytes, p + 1);
      if (p + 4 + len > bytes.length) return null;
      blocks.push({ type, data: bytes.subarray(p + 4, p + 4 + len) });
      p += 4 + len;
      if (h & 0x80) break;
    }
    if (!blocks.length || blocks[0].type !== 0) return null;
    return { blocks, audioStart: p };
  }

  function parseVorbisComment(data) {
    if (data.length < 8) return null;
    let p = 0;
    const vlen = u32le(data, p); p += 4;
    if (p + vlen + 4 > data.length) return null;
    const vendor = DEC_UTF8.decode(data.subarray(p, p + vlen)); p += vlen;
    const count = u32le(data, p); p += 4;
    const list = [];
    for (let i = 0; i < count; i++) {
      if (p + 4 > data.length) break;
      const len = u32le(data, p); p += 4;
      if (p + len > data.length) break;
      const s = DEC_UTF8.decode(data.subarray(p, p + len)); p += len;
      const eq = s.indexOf('=');
      if (eq > 0) list.push({ key: s.slice(0, eq), value: s.slice(eq + 1) });
    }
    return { vendor, list };
  }

  function buildVorbisComment(vendor, list) {
    const parts = [];
    const vb = UTF8.encode(vendor || '');
    const vh = new Uint8Array(4); putU32le(vh, 0, vb.length);
    parts.push(vh, vb);
    const ch = new Uint8Array(4); putU32le(ch, 0, list.length);
    parts.push(ch);
    for (const c of list) {
      const b = UTF8.encode(c.key + '=' + c.value);
      const lh = new Uint8Array(4); putU32le(lh, 0, b.length);
      parts.push(lh, b);
    }
    return concat(parts);
  }

  function parseFlacPicture(data) {
    if (data.length < 32) return null;
    let p = 0;
    const type = u32be(data, p); p += 4;
    const mlen = u32be(data, p); p += 4;
    if (p + mlen + 4 > data.length) return null;
    const mime = asciiStr(data, p, mlen).toLowerCase(); p += mlen;
    const dlen = u32be(data, p); p += 4;
    if (p + dlen + 20 > data.length) return null;
    p += dlen;
    const width = u32be(data, p); p += 4;
    const height = u32be(data, p); p += 4;
    const depth = u32be(data, p); p += 4;
    const colors = u32be(data, p); p += 4;
    const len = u32be(data, p); p += 4;
    if (p + len > data.length) return null;
    return { type, mime, width, height, depth, colors, data: data.subarray(p, p + len) };
  }

  function buildFlacPicture(pic) {
    const mime = pic.mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const mb = asciiBytes(mime);
    const head = new Uint8Array(4 + 4 + mb.length + 4 + 16 + 4);
    let p = 0;
    putU32be(head, p, 3); p += 4;               // picture type: front cover
    putU32be(head, p, mb.length); p += 4;
    head.set(mb, p); p += mb.length;
    putU32be(head, p, 0); p += 4;               // empty description
    putU32be(head, p, pic.width || 0); p += 4;
    putU32be(head, p, pic.height || 0); p += 4;
    putU32be(head, p, 24); p += 4;              // depth (bits per pixel)
    putU32be(head, p, 0); p += 4;               // colours used
    putU32be(head, p, pic.data.length); p += 4;
    return concat([head, pic.data]);
  }

  function flacRead(bytes) {
    const parsed = flacParseBlocks(bytes);
    if (!parsed) return null;
    const tags = emptyTags();
    let hasVc = false;
    let fallbackCover = null;
    for (const b of parsed.blocks) {
      if (b.type === 4) {
        const vc = parseVorbisComment(b.data);
        if (!vc) continue;
        hasVc = true;
        for (const c of vc.list) {
          const k = c.key.toUpperCase();
          if (k === 'TITLE') tags.title = c.value;
          else if (k === 'ARTIST' && !tags.artist) tags.artist = c.value;
          else if (k === 'ALBUMARTIST' || k === 'ALBUM ARTIST') tags.albumArtist = c.value;
          else if (k === 'ALBUM') tags.album = c.value;
          else if (k === 'DATE' || k === 'YEAR') { if (!tags.year) tags.year = digits(c.value, 4); }
          else if (k === 'TRACKNUMBER') {
            const p = c.value.split('/');
            tags.track = digits(p[0], 3);
            if (p[1]) tags.trackTotal = digits(p[1], 3);
          }
          else if (k === 'DISCNUMBER') {
            const p = c.value.split('/');
            tags.disc = digits(p[0], 3);
            if (p[1]) tags.discTotal = digits(p[1], 3);
          }
          else if (k === 'TRACKTOTAL' || k === 'TOTALTRACKS') tags.trackTotal = digits(c.value, 3);
          else if (k === 'DISCTOTAL' || k === 'TOTALDISCS') tags.discTotal = digits(c.value, 3);
          else if (k === 'ITUNESADVISORY') tags.advisory = c.value.trim() === '1' ? 1 : 0;
        }
      } else if (b.type === 6) {
        const pic = parseFlacPicture(b.data);
        if (pic && pic.type === 3 && !tags.cover) {
          tags.cover = { mime: pic.mime === 'image/png' ? 'image/png' : 'image/jpeg', data: pic.data, width: pic.width, height: pic.height };
        } else if (pic && !fallbackCover) {
          fallbackCover = { mime: pic.mime === 'image/png' ? 'image/png' : 'image/jpeg', data: pic.data, width: pic.width, height: pic.height };
        }
      }
    }
    if (!tags.cover && fallbackCover) tags.cover = fallbackCover;
    return { tags, tagLabel: hasVc ? 'Vorbis comments' : 'No tag' };
  }

  function flacWrite(bytes, rawTags) {
    const parsed = flacParseBlocks(bytes);
    const tags = normalizeTags(rawTags);

    let vendor = '1souf tag editor';
    let existing = null;
    for (const b of parsed.blocks) {
      if (b.type === 4 && !existing) {
        const vc = parseVorbisComment(b.data);
        if (vc) { existing = vc; if (vc.vendor) vendor = vc.vendor; }
      }
    }
    const kept = (existing ? existing.list : []).filter(c => !FLAC_MANAGED.has(c.key.toUpperCase()));
    const added = [];
    if (tags.title) added.push({ key: 'TITLE', value: tags.title });
    if (tags.artist) added.push({ key: 'ARTIST', value: tags.artist });
    if (tags.albumArtist) added.push({ key: 'ALBUMARTIST', value: tags.albumArtist });
    if (tags.album) added.push({ key: 'ALBUM', value: tags.album });
    if (tags.year) added.push({ key: 'DATE', value: tags.year });
    if (tags.track) added.push({ key: 'TRACKNUMBER', value: tags.track });
    if (tags.trackTotal) added.push({ key: 'TRACKTOTAL', value: tags.trackTotal });
    if (tags.disc) added.push({ key: 'DISCNUMBER', value: tags.disc });
    if (tags.discTotal) added.push({ key: 'DISCTOTAL', value: tags.discTotal });
    added.push({ key: 'ITUNESADVISORY', value: String(tags.advisory) });
    const newVc = buildVorbisComment(vendor, added.concat(kept));
    const newPic = tags.cover ? buildFlacPicture(tags.cover) : null;

    // Rebuild the block list in its original order. One picture block is
    // "the cover" - the first front-cover picture, or the first picture of
    // any type when there is no type-3 one (ffmpeg writes type 0) - and it
    // is replaced (or dropped) in place. Other pictures stay as they were.
    let coverBlock = -1, firstPic = -1;
    parsed.blocks.forEach((b, i) => {
      if (b.type !== 6) return;
      const pic = parseFlacPicture(b.data);
      if (!pic) return;
      if (firstPic < 0) firstPic = i;
      if (pic.type === 3 && coverBlock < 0) coverBlock = i;
    });
    if (coverBlock < 0) coverBlock = firstPic;

    const out = [];
    let vcDone = false;
    parsed.blocks.forEach((b, i) => {
      if (b.type === 4) {
        if (!vcDone) { out.push({ type: 4, data: newVc }); vcDone = true; }
        return;
      }
      if (i === coverBlock) {
        if (newPic) out.push({ type: 6, data: newPic });
        return;
      }
      out.push(b);
    });
    if (!vcDone) {
      // No comment block existed: put it straight after STREAMINFO.
      out.splice(1, 0, { type: 4, data: newVc });
    }
    if (newPic && coverBlock < 0) {
      const vcIndex = out.findIndex(b => b.type === 4);
      out.splice(vcIndex + 1, 0, { type: 6, data: newPic });
    }

    const parts = [asciiBytes('fLaC')];
    out.forEach((b, i) => {
      const h = new Uint8Array(4);
      h[0] = b.type | (i === out.length - 1 ? 0x80 : 0);
      h[1] = (b.data.length >>> 16) & 0xff;
      h[2] = (b.data.length >>> 8) & 0xff;
      h[3] = b.data.length & 0xff;
      parts.push(h, b.data);
    });
    parts.push(bytes.subarray(parsed.audioStart));
    return concat(parts);
  }

  /* =====================================================================
     MP4 / M4A (iTunes ilst atoms)
     ===================================================================== */
  const MP4_MANAGED = new Set(['\u00A9nam', '\u00A9ART', 'aART', '\u00A9alb', '\u00A9day', 'trkn', 'disk', 'rtng', 'covr']);

  function readBoxes(bytes, start, end) {
    const list = [];
    let p = start;
    while (p + 8 <= end) {
      let size = u32be(bytes, p);
      const type = asciiStr(bytes, p + 4, 4);
      let header = 8;
      if (size === 1) {
        if (p + 16 > end) break;
        size = u32be(bytes, p + 8) * 4294967296 + u32be(bytes, p + 12);
        header = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (size < header || p + size > end) break;
      list.push({ type, start: p, header, size, end: p + size, dataStart: p + header, dataEnd: p + size });
      p += size;
    }
    return list;
  }
  function findBox(list, type) {
    for (const b of list) if (b.type === type) return b;
    return null;
  }
  function mp4Box(type, payload) {
    const out = new Uint8Array(8 + payload.length);
    putU32be(out, 0, out.length);
    out.set(asciiBytes(type), 4);
    out.set(payload, 8);
    return out;
  }
  function mp4DataBox(type, payload) {
    const out = new Uint8Array(16 + payload.length);
    putU32be(out, 0, out.length);
    out.set(asciiBytes('data'), 4);
    out[8] = 0;
    out[9] = (type >>> 16) & 0xff;
    out[10] = (type >>> 8) & 0xff;
    out[11] = type & 0xff;
    out.set(payload, 16);
    return out;
  }
  function mp4Item(type, dataBoxes) {
    return mp4Box(type, concat(dataBoxes));
  }
  function mp4TextItem(type, str) {
    return mp4Item(type, [mp4DataBox(1, UTF8.encode(str))]);
  }
  function mp4Hdlr() {
    const p = new Uint8Array(25);
    p.set(asciiBytes('mdir'), 8);
    p.set(asciiBytes('appl'), 12);
    return mp4Box('hdlr', p);
  }
  function mp4DataPayload(bytes, d) {
    return bytes.subarray(d.dataStart + 8, d.dataEnd);
  }
  function mp4DataText(bytes, d) {
    const type = u24be(bytes, d.dataStart + 1);
    const payload = mp4DataPayload(bytes, d);
    if (type === 2) return DEC_UTF16BE.decode(payload).replace(/\0+$/g, '');
    return DEC_UTF8.decode(payload).replace(/\0+$/g, '');
  }

  function mp4Locate(bytes) {
    const top = readBoxes(bytes, 0, bytes.length);
    const moov = findBox(top, 'moov');
    if (!moov) return null;
    const moovChildren = readBoxes(bytes, moov.dataStart, moov.end);
    const udta = findBox(moovChildren, 'udta');
    let meta = null, metaFull = true, ilst = null, metaChildren = [], udtaChildren = [];
    if (udta) {
      udtaChildren = readBoxes(bytes, udta.dataStart, udta.end);
      meta = findBox(udtaChildren, 'meta');
      if (meta) {
        metaFull = bytes[meta.dataStart] === 0 && bytes[meta.dataStart + 1] === 0 &&
                   bytes[meta.dataStart + 2] === 0 && bytes[meta.dataStart + 3] === 0;
        metaChildren = readBoxes(bytes, meta.dataStart + (metaFull ? 4 : 0), meta.end);
        ilst = findBox(metaChildren, 'ilst');
      }
    }
    return { top, moov, moovChildren, udta, udtaChildren, meta, metaFull, metaChildren, ilst };
  }

  function mp4Read(bytes) {
    const loc = mp4Locate(bytes);
    if (!loc) return null;
    const tags = emptyTags();
    let hasIlst = false;
    let fallbackCover = null;
    if (loc.ilst) {
      hasIlst = true;
      for (const item of readBoxes(bytes, loc.ilst.dataStart, loc.ilst.end)) {
        const datas = readBoxes(bytes, item.dataStart, item.end).filter(b => b.type === 'data');
        if (!datas.length) continue;
        const d0 = datas[0];
        const payload = mp4DataPayload(bytes, d0);
        switch (item.type) {
          case '\u00A9nam': tags.title = mp4DataText(bytes, d0); break;
          case '\u00A9ART': tags.artist = mp4DataText(bytes, d0); break;
          case 'aART': tags.albumArtist = mp4DataText(bytes, d0); break;
          case '\u00A9alb': tags.album = mp4DataText(bytes, d0); break;
          case '\u00A9day': tags.year = digits(mp4DataText(bytes, d0), 4); break;
          case 'trkn':
            if (payload.length >= 4) tags.track = digits(u16be(payload, 2), 3);
            if (payload.length >= 6 && u16be(payload, 4)) tags.trackTotal = digits(u16be(payload, 4), 3);
            break;
          case 'disk':
            if (payload.length >= 4) tags.disc = digits(u16be(payload, 2), 3);
            if (payload.length >= 6 && u16be(payload, 4)) tags.discTotal = digits(u16be(payload, 4), 3);
            break;
          case 'rtng': if (payload.length >= 1) tags.advisory = (payload[0] === 1 || payload[0] === 4) ? 1 : 0; break;
          case 'covr': {
            const type = u24be(bytes, d0.dataStart + 1);
            const mime = type === 14 ? 'image/png' : type === 13 ? 'image/jpeg' : (sniffImage(payload) || 'image/jpeg');
            const c = { mime, data: payload };
            if (!tags.cover) tags.cover = c;
            break;
          }
        }
      }
    }
    if (!tags.cover && fallbackCover) tags.cover = fallbackCover;
    return { tags, tagLabel: hasIlst ? 'iTunes tags' : 'No tag' };
  }

  function mp4PatchOffsets(buf, start, end, oldEnd, delta) {
    for (const b of readBoxes(buf, start, end)) {
      if (b.type === 'trak' || b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        mp4PatchOffsets(buf, b.dataStart, b.end, oldEnd, delta);
      } else if (b.type === 'stco') {
        const count = u32be(buf, b.dataStart + 4);
        for (let i = 0; i < count; i++) {
          const o = b.dataStart + 8 + i * 4;
          if (o + 4 > b.end) break;
          const v = u32be(buf, o);
          if (v >= oldEnd) putU32be(buf, o, v + delta);
        }
      } else if (b.type === 'co64') {
        const count = u32be(buf, b.dataStart + 4);
        for (let i = 0; i < count; i++) {
          const o = b.dataStart + 8 + i * 8;
          if (o + 8 > b.end) break;
          const v = u32be(buf, o) * 4294967296 + u32be(buf, o + 4);
          if (v >= oldEnd) {
            const nv = v + delta;
            putU32be(buf, o, Math.floor(nv / 4294967296));
            putU32be(buf, o + 4, nv >>> 0);
          }
        }
      }
    }
  }

  function mp4Write(bytes, rawTags) {
    const loc = mp4Locate(bytes);
    if (!loc) throw new Error('No movie header in this file');
    const tags = normalizeTags(rawTags);

    // Existing items, in order, with their payloads for the bits we keep.
    const items = new Map();
    let oldTrackTotal = 0, oldDiscTotal = 0;
    if (loc.ilst) {
      for (const item of readBoxes(bytes, loc.ilst.dataStart, loc.ilst.end)) {
        const raw = bytes.subarray(item.start, item.end);
        if (items.has(item.type)) continue;
        items.set(item.type, raw);
        const datas = readBoxes(bytes, item.dataStart, item.end).filter(b => b.type === 'data');
        if (datas.length) {
          const payload = mp4DataPayload(bytes, datas[0]);
          if (item.type === 'trkn' && payload.length >= 6) oldTrackTotal = u16be(payload, 4);
          if (item.type === 'disk' && payload.length >= 6) oldDiscTotal = u16be(payload, 4);
        }
      }
    }

    const newItems = [];
    if (tags.title) newItems.push(mp4TextItem('\u00A9nam', tags.title));
    if (tags.artist) newItems.push(mp4TextItem('\u00A9ART', tags.artist));
    if (tags.albumArtist) newItems.push(mp4TextItem('aART', tags.albumArtist));
    if (tags.album) newItems.push(mp4TextItem('\u00A9alb', tags.album));
    if (tags.year) newItems.push(mp4TextItem('\u00A9day', tags.year));
    if (tags.track) {
      const n = Math.min(65535, parseInt(tags.track, 10) || 0);
      const total = Math.min(65535, parseInt(tags.trackTotal, 10) || oldTrackTotal);
      const p = new Uint8Array(8);
      p[2] = (n >>> 8) & 0xff; p[3] = n & 0xff;
      p[4] = (total >>> 8) & 0xff; p[5] = total & 0xff;
      newItems.push(mp4Item('trkn', [mp4DataBox(0, p)]));
    }
    if (tags.disc) {
      const n = Math.min(65535, parseInt(tags.disc, 10) || 0);
      const total = Math.min(65535, parseInt(tags.discTotal, 10) || oldDiscTotal);
      const p = new Uint8Array(6);
      p[2] = (n >>> 8) & 0xff; p[3] = n & 0xff;
      p[4] = (total >>> 8) & 0xff; p[5] = total & 0xff;
      newItems.push(mp4Item('disk', [mp4DataBox(0, p)]));
    }
    newItems.push(mp4Item('rtng', [mp4DataBox(21, new Uint8Array([tags.advisory]))]));
    if (tags.cover) {
      newItems.push(mp4Item('covr', [mp4DataBox(tags.cover.mime === 'image/png' ? 14 : 13, tags.cover.data)]));
    }
    for (const [type, raw] of items) {
      if (MP4_MANAGED.has(type)) continue;
      newItems.push(raw);
    }

    const ilstBox = mp4Box('ilst', concat(newItems));

    // meta: keep its other children (hdlr, free, ...), swap ilst.
    const metaOthers = [];
    let sawHdlr = false;
    for (const b of loc.metaChildren) {
      if (b.type === 'ilst') continue;
      if (b.type === 'hdlr') sawHdlr = true;
      metaOthers.push(bytes.subarray(b.start, b.end));
    }
    if (!loc.meta && !sawHdlr) metaOthers.unshift(mp4Hdlr());
    const metaPayload = concat([
      loc.meta && loc.metaFull ? new Uint8Array(4) : new Uint8Array(0),
      ...metaOthers,
      ilstBox
    ]);
    const metaBox = mp4Box('meta', metaPayload);

    const udtaOthers = [];
    for (const b of loc.udtaChildren) {
      if (b.type === 'meta') continue;
      udtaOthers.push(bytes.subarray(b.start, b.end));
    }
    const udtaBox = mp4Box('udta', concat([...udtaOthers, metaBox]));

    const moovOthers = [];
    for (const b of loc.moovChildren) {
      if (b.type === 'udta') continue;
      moovOthers.push(bytes.subarray(b.start, b.end));
    }
    const moovPayload = concat([...moovOthers, udtaBox]);
    const newMoov = mp4Box('moov', moovPayload);

    const delta = newMoov.length - loc.moov.size;
    if (delta !== 0) mp4PatchOffsets(newMoov, 8, newMoov.length, loc.moov.end, delta);

    const parts = [];
    for (const b of loc.top) {
      if (b === loc.moov) parts.push(newMoov);
      else parts.push(bytes.subarray(b.start, b.end));
    }
    return concat(parts);
  }

  function mp4AudioRanges(bytes) {
    const top = readBoxes(bytes, 0, bytes.length);
    const out = [];
    for (const b of top) if (b.type !== 'moov') out.push([b.start, b.end]);
    return out;
  }

  /* =====================================================================
     facade
     ===================================================================== */
  function detect(bytes) {
    if (!bytes || bytes.length < 4) return null;
    if (asciiStr(bytes, 0, 4) === 'fLaC') return 'flac';
    if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return 'mp3';
    if (bytes.length >= 12 && asciiStr(bytes, 4, 4) === 'ftyp') return 'mp4';
    // Bare MPEG audio (no ID3): frame sync 11 bits + layer III.
    if (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) === 0x02) return 'mp3';
    return null;
  }

  function formatLabel(format) {
    return format === 'mp3' ? 'MP3' : format === 'flac' ? 'FLAC' : format === 'mp4' ? 'M4A' : 'Audio';
  }

  function read(bytes) {
    const format = detect(bytes);
    if (!format) return null;
    if (format === 'mp3') {
      const r = mp3Read(bytes);
      return { format, tags: r.tags, tagLabel: r.tagLabel };
    }
    if (format === 'flac') {
      const r = flacRead(bytes);
      return r ? { format, tags: r.tags, tagLabel: r.tagLabel } : null;
    }
    if (format === 'mp4') {
      const r = mp4Read(bytes);
      return r ? { format, tags: r.tags, tagLabel: r.tagLabel } : null;
    }
    return null;
  }

  function write(bytes, tags) {
    const format = detect(bytes);
    if (format === 'mp3') return { bytes: mp3Write(bytes, tags), format };
    if (format === 'flac') {
      if (!flacParseBlocks(bytes)) throw new Error('Not a valid FLAC file');
      return { bytes: flacWrite(bytes, tags), format };
    }
    if (format === 'mp4') return { bytes: mp4Write(bytes, tags), format };
    throw new Error('Unsupported format');
  }

  function audioRanges(bytes, format) {
    if (format === 'mp3') return mp3AudioRanges(bytes);
    if (format === 'flac') {
      const p = flacParseBlocks(bytes);
      return p ? [[p.audioStart, bytes.length]] : [[0, 0]];
    }
    if (format === 'mp4') return mp4AudioRanges(bytes);
    return [[0, 0]];
  }

  async function hashAudio(bytes, format) {
    const ranges = audioRanges(bytes, format);
    let total = 0;
    for (const r of ranges) total += Math.max(0, r[1] - r[0]);
    const buf = new Uint8Array(total);
    let pos = 0;
    for (const r of ranges) {
      const len = Math.max(0, r[1] - r[0]);
      if (!len) continue;
      buf.set(bytes.subarray(r[0], r[1]), pos);
      pos += len;
    }
    const digest = await root.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  root.TagCore = {
    detect, read, write, normalizeTags, audioRanges, hashAudio,
    formatLabel, sniffImage, bytesEqual, emptyTags
  };
})(typeof window !== 'undefined' ? window : globalThis);
