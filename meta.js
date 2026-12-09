// อ่านแท็กจากไฟล์เสียง: ชื่อเพลง ศิลปิน อัลบั้ม และรูปปก
// รองรับ ID3v2/ID3v1 (mp3 และไฟล์ที่มี ID3 นำหน้า), FLAC, M4A/AAC/MP4 — อ่านทีละส่วน ไม่โหลดทั้งไฟล์
const MAXR = 16 << 20;
const rd = async (b, s, e) => new DataView(await b.slice(s, e).arrayBuffer());
const str = (d, p, n) => { let s = ''; for (let i = 0; i < n && p + i < d.byteLength; i++) s += String.fromCharCode(d.getUint8(p + i)); return s; };
const ss = (d, p) => (d.getUint8(p) & 127) << 21 | (d.getUint8(p + 1) & 127) << 14 | (d.getUint8(p + 2) & 127) << 7 | (d.getUint8(p + 3) & 127);

// encoding 0 ส่วนใหญ่ในไฟล์ไทยคือ TIS-620 จึงถอดด้วย windows-874 (ตัวอังกฤษเหมือนเดิม)
function text(f, enc) {
  if (enc === 1 && f[0] === 0xfe && f[1] === 0xff) { enc = 2; f = f.subarray(2); }
  else if (enc === 1 && f[0] === 0xff && f[1] === 0xfe) f = f.subarray(2);
  return new TextDecoder(['windows-874', 'utf-16le', 'utf-16be', 'utf-8'][enc] || 'utf-8').decode(f).split('\0')[0].trim();
}
function skipStr(f, q, enc) {
  if (enc === 1 || enc === 2) { while (q + 1 < f.length && (f[q] || f[q + 1])) q += 2; return q + 2; }
  while (q < f.length && f[q]) q++;
  return q + 1;
}

async function id3(b, out) {
  const h = await rd(b, 0, 10);
  if (h.byteLength < 10 || str(h, 0, 3) !== 'ID3') return 0;
  const v = h.getUint8(3), fl = h.getUint8(5), end = 10 + ss(h, 6);
  const d = await rd(b, 10, Math.min(end, MAXR));
  let p = fl & 0x40 ? (v === 4 ? ss(d, 0) : d.getUint32(0) + 4) : 0;
  const il = v === 2 ? 3 : 4, hl = v === 2 ? 6 : 10;
  const K = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album' };
  while (p + hl <= d.byteLength) {
    const id = str(d, p, il);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const n = v === 2 ? d.getUint8(p + 3) << 16 | d.getUint8(p + 4) << 8 | d.getUint8(p + 5) : v === 4 ? ss(d, p + 4) : d.getUint32(p + 4);
    const s = p + hl;
    p = s + n;
    if (p > d.byteLength) break;
    if (n < 2) continue;
    const f = new Uint8Array(d.buffer, s, n), enc = f[0];
    if (K[id] && !out[K[id]]) out[K[id]] = text(f.subarray(1), enc);
    else if ((id === 'APIC' || id === 'PIC') && !out.pic) {
      let q, mime;
      if (id === 'PIC') { mime = /png/i.test(str(d, s + 1, 3)) ? 'image/png' : 'image/jpeg'; q = 4; }
      else { const z = f.indexOf(0, 1); mime = new TextDecoder().decode(f.subarray(1, z)) || 'image/jpeg'; q = z + 1; }
      q = skipStr(f, q + 1, enc);
      if (!mime.includes('/')) mime = 'image/' + mime.toLowerCase();
      if (q < f.length) out.pic = new Blob([f.slice(q)], { type: mime });
    }
  }
  return end;
}

async function id3v1(b, out) {
  if (b.size < 128) return;
  const d = await rd(b, b.size - 128, b.size);
  if (str(d, 0, 3) !== 'TAG') return;
  const t = (p, n) => new TextDecoder('windows-874').decode(new Uint8Array(d.buffer, p, n)).split('\0')[0].trim();
  out.title ||= t(3, 30); out.artist ||= t(33, 30); out.album ||= t(63, 30);
}

function vorbis(d, out) {
  let p = 4 + d.getUint32(0, true);
  const c = d.getUint32(p, true);
  p += 4;
  const K = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album' };
  for (let i = 0; i < c && p + 4 <= d.byteLength; i++) {
    const n = d.getUint32(p, true); p += 4;
    const s = new TextDecoder().decode(new Uint8Array(d.buffer, p, Math.min(n, d.byteLength - p))); p += n;
    const e = s.indexOf('='), k = K[s.slice(0, e).toUpperCase()];
    if (k && !out[k]) out[k] = s.slice(e + 1).trim();
  }
}

async function flac(b, at, out) {
  if (str(await rd(b, at, at + 4), 0, 4) !== 'fLaC') return false;
  let p = at + 4;
  for (let n = 0; n < 64; n++) {
    const h = await rd(b, p, p + 4);
    if (h.byteLength < 4) break;
    const last = h.getUint8(0) & 128, type = h.getUint8(0) & 127, len = h.getUint32(0) & 0xffffff;
    p += 4;
    if ((type === 4 || (type === 6 && !out.pic)) && len < MAXR) {
      const d = await rd(b, p, p + len);
      if (type === 4) vorbis(d, out);
      else {
        let q = 4;
        const ml = d.getUint32(q); q += 4;
        const mime = str(d, q, ml); q += ml;
        q += 4 + d.getUint32(q) + 16;
        const sz = d.getUint32(q); q += 4;
        out.pic = new Blob([new Uint8Array(d.buffer, q, sz)], { type: mime || 'image/jpeg' });
      }
    }
    p += len;
    if (last) break;
  }
  return true;
}

function kids(d, s, e, f) {
  while (s + 8 <= e) {
    const sz = d.getUint32(s), t = str(d, s + 4, 4);
    if (sz < 8 || s + sz > e) break;
    f(t, s + 8, s + sz);
    s += sz;
  }
}
async function mp4(b, out) {
  let p = 0, moov = null;
  for (let n = 0; n < 64 && p + 8 <= b.size; n++) {
    const h = await rd(b, p, p + 16);
    let sz = h.getUint32(0), hl = 8;
    const t = str(h, 4, 4);
    if (sz === 1) { sz = Number(h.getBigUint64(8)); hl = 16; } else if (sz === 0) sz = b.size - p;
    if (n === 0 && t !== 'ftyp') return;
    if (t === 'moov') { if (sz < MAXR) moov = await rd(b, p + hl, p + sz); break; }
    if (sz < 8) return;
    p += sz;
  }
  if (!moov) return;
  const K = { '\xa9nam': 'title', '\xa9ART': 'artist', 'aART': 'artist', '\xa9alb': 'album' };
  const into = (name, fn) => (t, s, e) => { if (t === name) fn(s, e); };
  kids(moov, 0, moov.byteLength, into('udta', (s, e) => kids(moov, s, e, into('meta', (s, e) => kids(moov, s + 4, e, into('ilst', (s, e) =>
    kids(moov, s, e, (item, s, e) => kids(moov, s, e, into('data', (s, e) => {
      const ty = moov.getUint32(s) & 0xffffff, v = new Uint8Array(moov.buffer, s + 8, e - s - 8);
      if (K[item] && !out[K[item]]) out[K[item]] = new TextDecoder().decode(v).trim();
      else if (item === 'covr' && !out.pic) out.pic = new Blob([v.slice()], { type: ty === 14 ? 'image/png' : 'image/jpeg' });
    })))))))));
}

export async function readMeta(blob) {
  const out = {};
  try {
    const end = await id3(blob, out);
    if (!await flac(blob, end, out)) {
      if (!end) await mp4(blob, out);
      if (!out.title) await id3v1(blob, out);
    }
  } catch { /* แท็กเสียหาย ใช้ชื่อไฟล์แทน */ }
  return out;
}
