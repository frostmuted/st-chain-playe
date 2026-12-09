// อ่าน ZIP ทีละส่วนด้วย Blob.slice — ไม่โหลดทั้งไฟล์เข้าหน่วยความจำ
// รองรับ ZIP64 (ไฟล์ใหญ่กว่า 4 GB หรือมีไฟล์มากกว่า 65,535 รายการ)
// ไม่รองรับ ZIP ที่ใส่รหัสผ่าน

const AUDIO = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg', oga: 'audio/ogg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm' };
export const isAudio = n => AUDIO.test(n);

const u64 = (d, p) => Number(d.getBigUint64(p, true));
const MAX32 = 0xffffffff;

function decodeName(b, utf8) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder(utf8 ? 'utf-8' : 'windows-874').decode(b); }
}

// ฟิลด์ extra id=1 เก็บค่า 64 บิต เรียงตาม: ขนาดจริง, ขนาดบีบอัด, ตำแหน่ง header
// และมีเฉพาะฟิลด์ที่ใน central directory เป็น 0xFFFFFFFF
function zip64Extra(d, at, len, need) {
  for (let q = at, end = at + len; q + 4 <= end;) {
    const id = d.getUint16(q, true), sz = d.getUint16(q + 2, true);
    if (id === 1) {
      let r = q + 4;
      const out = {};
      for (const k of ['u', 'c', 'o']) if (need[k]) { out[k] = u64(d, r); r += 8; }
      return out;
    }
    q += 4 + sz;
  }
  return {};
}

// คืนรายการเพลงใน ZIP (เรียงตามชื่อ) โดยยังไม่แตกไฟล์
export async function readZip(file) {
  const base = Math.max(0, file.size - 65557 - 20);
  const tail = new DataView(await file.slice(base).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ไม่ใช่ไฟล์ ZIP หรือไฟล์เสียหาย (ดาวน์โหลดไม่ครบ?)');
  let count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  if ((count === 0xffff || size === MAX32 || start === MAX32) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
    const off = u64(tail, e - 20 + 8);
    const z = new DataView(await file.slice(off, off + 56).arrayBuffer());
    if (z.byteLength < 56 || z.getUint32(0, true) !== 0x06064b50) throw new Error('โครงสร้าง ZIP64 ผิดปกติ');
    count = u64(z, 32); size = u64(z, 40); start = u64(z, 48);
  }
  if (start + size > file.size) throw new Error('ไฟล์ ZIP ไม่ครบ (ขนาดน้อยกว่าที่ควรเป็น)');

  const buf = await file.slice(start, start + size).arrayBuffer(), d = new DataView(buf);
  const entries = [];
  let encrypted = 0;
  for (let i = 0, p = 0; i < count && p + 46 <= buf.byteLength; i++) {
    if (d.getUint32(p, true) !== 0x02014b50) break;
    const flags = d.getUint16(p + 8, true), method = d.getUint16(p + 10, true);
    let csize = d.getUint32(p + 20, true), usize = d.getUint32(p + 24, true), offset = d.getUint32(p + 42, true);
    const n = d.getUint16(p + 28, true), x = d.getUint16(p + 30, true), c = d.getUint16(p + 32, true);
    const path = decodeName(new Uint8Array(buf, p + 46, n), flags & 0x800).replace(/\\/g, '/');
    if (csize === MAX32 || usize === MAX32 || offset === MAX32) {
      const z = zip64Extra(d, p + 46 + n, x, { u: usize === MAX32, c: csize === MAX32, o: offset === MAX32 });
      if (z.u !== undefined) usize = z.u;
      if (z.c !== undefined) csize = z.c;
      if (z.o !== undefined) offset = z.o;
    }
    p += 46 + n + x + c;
    const name = path.split('/').pop();
    if (!name || !isAudio(name) || name.startsWith('._') || path.startsWith('__MACOSX/')) continue;
    if (flags & 1) { encrypted++; continue; }
    if (method !== 0 && method !== 8) continue;
    entries.push({ name, group: path.split('/').slice(0, -1).filter(Boolean).join(' › '), method, csize, usize, offset });
  }
  const cmp = (a, b) => a.localeCompare(b, 'th', { numeric: true });
  entries.sort((a, b) => cmp(a.group, b.group) || cmp(a.name, b.name));
  return { entries, encrypted };
}

// แตกเพลงเดียว คืน Blob (แบบไม่บีบอัดจะเป็นแค่ slice ไม่กินหน่วยความจำเพิ่ม)
export async function extractEntry(file, en) {
  const h = new DataView(await file.slice(en.offset, en.offset + 30).arrayBuffer());
  if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw new Error('โครงสร้าง ZIP ผิดปกติ');
  const from = en.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  let blob = file.slice(from, from + en.csize);
  if (blob.size !== en.csize) throw new Error('ข้อมูลในไฟล์ ZIP ไม่ครบ');
  if (en.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้แตก ZIP แบบบีบอัดไม่ได้ — ให้อัดแบบ Store (ไม่บีบอัด) หรืออัปเดตเบราว์เซอร์');
    const rd = blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); }
    blob = new Blob(parts);
  }
  const ext = en.name.split('.').pop().toLowerCase();
  return new Blob([blob], { type: MIME[ext] || 'audio/' + ext });
}
