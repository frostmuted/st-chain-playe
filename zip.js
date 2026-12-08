const AUDIO = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
export const isAudio = n => AUDIO.test(n);
function decodeName(b) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
  catch { return new TextDecoder('windows-874').decode(b); }
}
export async function unzip(file) {
  const tail = new DataView(await file.slice(-65557).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ไม่ใช่ไฟล์ ZIP');
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  const buf = await file.slice(start, start + size).arrayBuffer(), d = new DataView(buf);
  const out = [];
  for (let i = 0, p = 0; i < count; i++) {
    const flags = d.getUint16(p + 8, true), method = d.getUint16(p + 10, true), len = d.getUint32(p + 20, true);
    const n = d.getUint16(p + 28, true), x = d.getUint16(p + 30, true), c = d.getUint16(p + 32, true), at = d.getUint32(p + 42, true);
    const path = decodeName(new Uint8Array(buf, p + 46, n));
    p += 46 + n + x + c;
    const name = path.split('/').pop();
    if (!isAudio(name) || name.startsWith('._') || flags & 1 || (method !== 0 && method !== 8)) continue;
    const h = new DataView(await file.slice(at, at + 30).arrayBuffer());
    const from = at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    let blob = file.slice(from, from + len);
    if (method === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    const ext = name.split('.').pop().toLowerCase();
    const type = { mp3: 'audio/mpeg', m4a: 'audio/mp4', opus: 'audio/ogg', oga: 'audio/ogg' }[ext] || 'audio/' + ext;
    out.push({ name, blob: new Blob([blob], { type }) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }));
}
