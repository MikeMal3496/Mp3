// Minimal ID3v2 (2.2 / 2.3 / 2.4) reader: title, artist, album, cover art.
// Falls back to the file name when a file has no tag.

const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const u24 = (b, o) => (b[o] << 16) + (b[o + 1] << 8) + b[o + 2];

function decodeText(bytes, enc) {
  try {
    let text;
    if (enc === 0) text = new TextDecoder('latin1').decode(bytes);
    else if (enc === 1) {
      // UTF-16 with BOM
      if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
      else if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
      else text = new TextDecoder('utf-16le').decode(bytes);
    } else if (enc === 2) text = new TextDecoder('utf-16be').decode(bytes);
    else text = new TextDecoder('utf-8').decode(bytes);
    return text.replace(/\u0000+$/g, '').split('\u0000')[0].trim();
  } catch {
    return '';
  }
}

// Find the end of a null-terminated string that starts at `start`.
function nullEnd(b, start, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = start; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
    return b.length;
  }
  const i = b.indexOf(0, start);
  return i === -1 ? b.length : i;
}

function removeUnsync(b) {
  const out = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return new Uint8Array(out);
}

export function nameFromFile(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(?:\d+[\s.-]+)?(.+?)\s+-\s+(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base };
}

export async function readTags(file) {
  const fallback = nameFromFile(file.name || 'Untitled');
  const tags = { title: fallback.title, artist: fallback.artist, album: '', art: null };
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return tags; // "ID3"
    const ver = head[3];
    const flags = head[5];
    const size = syncsafe(head, 6);
    let b = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
    if (flags & 0x80 && ver < 4) b = removeUnsync(b);

    let pos = 0;
    if (flags & 0x40 && ver >= 3) pos = ver === 4 ? syncsafe(b, 0) : u32(b, 0) + 4;

    const idLen = ver === 2 ? 3 : 4;
    const hdrLen = ver === 2 ? 6 : 10;
    const map = ver === 2
      ? { TT2: 'title', TP1: 'artist', TAL: 'album', PIC: 'art' }
      : { TIT2: 'title', TPE1: 'artist', TALB: 'album', APIC: 'art' };

    while (pos + hdrLen <= b.length) {
      if (b[pos] === 0) break;
      const id = String.fromCharCode(...b.subarray(pos, pos + idLen));
      const fsize = ver === 2 ? u24(b, pos + 3) : ver === 4 ? syncsafe(b, pos + 4) : u32(b, pos + 4);
      const fflags = ver === 2 ? 0 : b[pos + 9];
      const start = pos + hdrLen;
      const end = Math.min(start + fsize, b.length);
      if (fsize <= 0) break;
      const key = map[id];
      // Skip compressed / encrypted frames
      const skip = ver === 3 ? fflags & 0xc0 : ver === 4 ? fflags & 0x0c : 0;
      if (key && !skip) {
        let data = b.subarray(start, end);
        if (ver === 4 && fflags & 0x02) data = removeUnsync(data);
        if (ver === 4 && fflags & 0x01) data = data.subarray(4); // data length indicator
        const enc = data[0];
        if (key === 'art') {
          let p = 1, mime;
          if (ver === 2) {
            const fmt = String.fromCharCode(...data.subarray(1, 4)).toLowerCase();
            mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
            p = 4;
          } else {
            const mEnd = nullEnd(data, 1, 0);
            mime = new TextDecoder('latin1').decode(data.subarray(1, mEnd)).toLowerCase() || 'image/jpeg';
            if (!mime.includes('/')) mime = 'image/' + (mime === 'png' ? 'png' : 'jpeg');
            p = mEnd + 1;
          }
          const picType = data[p];
          p += 1;
          const dEnd = nullEnd(data, p, enc);
          p = dEnd + (enc === 1 || enc === 2 ? 2 : 1);
          // Prefer the front cover (type 3); otherwise take the first picture.
          if (!tags.art || picType === 3) tags.art = new Blob([data.slice(p)], { type: mime });
        } else {
          const v = decodeText(data.subarray(1), enc);
          if (v) tags[key] = v;
        }
      }
      pos = end;
    }
  } catch (e) {
    console.warn('ID3 read failed for', file.name, e);
  }
  return tags;
}
