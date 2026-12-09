import { readZip, extractEntry, isAudio } from './zip.js';
import { readMeta } from './meta.js';

const store = SillyTavern.libs.localforage.createInstance({ name: 'chain-player' });
const COVERS = [1, 2, 3].map(n => new URL(`./cover${n}.jpg`, import.meta.url).href);
const UI_KEY = 'cbp-ui', ST_KEY = 'cbp-state', MAN = 'cbp_library.json';
const XF = 4, SLEEP_FADE = 10, SLEEP_OPTS = [0, 15, 30, 60, 90];
// iOS ไม่ให้โปรแกรมคุมความดัง: ปิดครอสเฟดแล้วเปลี่ยนเพลงแบบตัดทันที
const canVol = (() => { const a = new Audio(); a.volume = 0.5; return a.volume === 0.5; })();

// เครื่องเล่นสองตัวสลับกัน ตัวหนึ่งค่อยๆ เบาลง อีกตัวค่อยๆ ดังขึ้น = ครอสเฟด
// ช่อง 0-1 ต่อ visualizer ได้ (ไฟล์ในเครื่อง/เซิร์ฟเวอร์ ST) ช่อง 2-3 สำหรับสตรีมจากเว็บอื่น (ต่อ visualizer ไม่ได้เพราะ CORS)
const els = [new Audio(), new Audio(), new Audio(), new Audio()], urls = [null, null, null, null];
const slotFor = (t, avoid) => { const b = t.kind === 'url' ? 2 : 0; return b === avoid ? b + 1 : b; };
let ai = 0, out = -1, outStart = 0, outFrom = 0;
const A = () => els[ai];

let art = 0, lastId = null, moved = false, coverUrl = null;
let list = [], cur = -1, shuffle = false, repeat = 'all', busy = false, tok = 0, status = '';
let vol = 0.7, fade = true, scope = null, query = '', chipKeys = [], pendingAt = 0;
let sleepEnd = 0, sleepMin = 0, counted = null;
let actx = null, an = null, vizOn = true, vizRaf = 0, eAvg = 0.05, beat = 0;
const vizOk = canVol && !matchMedia('(prefers-reduced-motion: reduce)').matches;
// ชุดพิเศษ: โปรด / ฟังล่าสุด / ฟังบ่อย (สองอันหลังจับลำดับไว้ตอนกดเลือก จะได้ไม่สลับไปมาระหว่างเล่น)
const SP = {
  '\x01fav': { label: 'โปรด', f: t => t.fav },
  '\x01recent': { label: 'ฟังล่าสุด', f: t => t.last, sort: (a, b) => b.last - a.last },
  '\x01top': { label: 'ฟังบ่อย', f: t => t.plays, sort: (a, b) => b.plays - a.plays || b.last - a.last },
};
let snap = null;
let queue = [], hist = []; // สุ่ม: ลำดับที่สับไว้ล่วงหน้า + ประวัติเพลงที่ฟังแล้ว

let S = {};
try { S = JSON.parse(localStorage.getItem(ST_KEY)) || {}; } catch { S = {}; }
let lastSave = 0;
function saveState(force) {
  const now = Date.now();
  if (!force && now - lastSave < 3000) return;
  lastSave = now;
  Object.assign(S, { vol, shuffle, repeat, fade, scope, viz: vizOn });
  if (cur >= 0 && list[cur]) { S.id = list[cur].id; S.t = T(); }
  try { localStorage.setItem(ST_KEY, JSON.stringify(S)); } catch { /* ไม่เป็นไร */ }
}

const P = {
  min: 'M5 11h14v2H5z',
  x: 'M6 4l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z',
  shuffle: 'M16 3l5 4-5 4V8h-2l-7 11H3v-2h3l7-11h3zM3 5h4l3 4-1 2-3-4H3zM14 16h2v-3l5 4-5 4v-3h-3l-2-3 1-2z',
  prev: 'M5 4h2v16H5zM20 4v16L8 12z',
  next: 'M17 4h2v16h-2zM4 4l12 8-12 8z',
  play: 'M7 3l14 9-14 9z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  repeat: 'M7 5h10V2l5 4-5 4V7H7v5H5V7zM17 19H7v3l-5-4 5-4v3h10v-5h2v5z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  list: 'M4 6h16v2H4zM4 11h16v2H4zM4 16h10v2H4z',
  vol: 'M3 9v6h4l5 4V5L7 9zM15.5 8.5a5 5 0 010 7l-1.4-1.4a3 3 0 000-4.2zM18 6a8.5 8.5 0 010 12l-1.4-1.4a6.5 6.5 0 000-9.2z',
  heart: 'M12 21l-1.5-1.3C5.4 15.1 2 12.1 2 8.4 2 5.4 4.4 3 7.4 3c1.7 0 3.4.8 4.6 2.1C13.2 3.8 14.9 3 16.6 3 19.6 3 22 5.4 22 8.4c0 3.7-3.4 6.7-8.5 11.3z',
  wave: 'M3 10h2v4H3zM7 7h2v10H7zM11 4h2v16h-2zM15 7h2v10h-2zM19 10h2v4h-2z',
  moon: 'M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z',
  link: 'M9.9 15.5l-1.4-1.4 5.6-5.6 1.4 1.4zM7.1 20.4a4 4 0 01-5.6-5.6l3.5-3.5 1.4 1.4-3.5 3.5a2 2 0 002.8 2.8l3.5-3.5 1.4 1.4zM19 12.7l-1.4-1.4 3.5-3.5a2 2 0 00-2.8-2.8l-3.5 3.5-1.4-1.4 3.5-3.5a4 4 0 015.6 5.6z',
  grip: 'M8 5h2v2H8zM14 5h2v2h-2zM8 11h2v2H8zM14 11h2v2h-2zM8 17h2v2H8zM14 17h2v2h-2z',
  more: 'M4 10h3v3H4zM10.5 10h3v3h-3zM17 10h3v3h-3z',
  up: 'M7 19a5 5 0 01-.6-10A6 6 0 0118 10a4.5 4.5 0 01-.5 9H13v-5h3l-4-4-4 4h3v5z',
  down: 'M7 19a5 5 0 01-.6-10A6 6 0 0118 10a4.5 4.5 0 01-.5 9zM11 10v4H8l4 4 4-4h-3v-4z',
};
const ic = (k, c = '') => `<svg${c ? ` class="${c}"` : ''} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${P[k]}"/></svg>`;
const playBtn = `<button data-a="play" class="cbp-play" aria-label="เล่นหรือหยุด">${ic('play', 'i-play')}${ic('pause', 'i-pause')}</button>`;

function chain(x1, y1, cx, cy, x2, y2, w, op, n = 34) {
  let s = '';
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const x = u * u * x1 + 2 * u * t * cx + t * t * x2, y = u * u * y1 + 2 * u * t * cy + t * t * y2;
    const a = Math.atan2(u * (cy - y1) + t * (y2 - cy), u * (cx - x1) + t * (x2 - cx)) * 180 / Math.PI;
    s += `<ellipse rx="${w * 1.7}" ry="${i % 2 ? w * .3 : w}" transform="translate(${x} ${y}) rotate(${a})"/>`;
  }
  return `<g fill="none" stroke="#000" stroke-width="${w * .6}" opacity="${op}">${s}</g>`;
}

const root = document.createElement('div');
root.id = 'cbp';
root.innerHTML = `
<section class="cbp-full">
  <svg class="cbp-drape" viewBox="0 0 300 80" aria-hidden="true">${chain(-8, 46, 150, 86, 308, 46, 3.2, 1)}</svg>
  <header><span class="cbp-logo">NOCTURNE</span><button data-a="min" aria-label="ย่อ">${ic('min')}</button><button data-a="hide" aria-label="ปิด">${ic('x')}</button></header>
  <div class="cbp-stage"><img class="cbp-img" alt="ปกเพลง"></div>
  <div class="cbp-trow"><div class="cbp-title">ยังไม่มีเพลง</div><button data-a="fav" class="cbp-fav" aria-label="รายการโปรด">${ic('heart')}</button></div>
  <div class="cbp-subrow">
    <span class="cbp-sub"></span>
    <span class="cbp-pills">
      <button data-a="fade" class="on" aria-label="ครอสเฟดระหว่างเพลง">ครอสเฟด</button>
      <button data-a="viz" class="on" aria-label="ภาพเต้นตามจังหวะ">${ic('wave')}</button>
      <button data-a="sleep" aria-label="ตั้งเวลาหยุดเล่น">${ic('moon')}<span class="cbp-sl">ตั้งเวลา</span></button>
    </span>
  </div>
  <input class="cbp-seek" type="range" min="0" max="1000" value="0" aria-label="ตำแหน่งเพลง">
  <div class="cbp-time"><span>0:00</span><span>0:00</span></div>
  <div class="cbp-ctl">
    <button data-a="shuffle" aria-label="สุ่มเพลง">${ic('shuffle')}</button>
    <button data-a="prev" aria-label="เพลงก่อนหน้า">${ic('prev')}</button>
    ${playBtn}
    <button data-a="next" aria-label="เพลงถัดไป">${ic('next')}</button>
    <button data-a="repeat" class="on" aria-label="วนซ้ำ">${ic('repeat')}</button>
  </div>
  <div class="cbp-util">
    ${ic('vol', 'cbp-vi')}<input class="cbp-vol" type="range" min="0" max="1" step="0.01" value="0.7" aria-label="ความดัง">
    <button data-a="add" class="cbp-sq" aria-label="เพิ่มเพลงหรือ ZIP">${ic('plus')}</button>
    <button data-a="link" class="cbp-sq" aria-label="เพิ่มจากลิงก์">${ic('link')}</button>
    <button data-a="list" class="cbp-listbtn" aria-label="รายการเพลง">${ic('list')}<span class="cbp-n">0</span></button>
  </div>
  <div class="cbp-import"><span class="cbp-import-t"></span><b><i></i></b></div>
  <div class="cbp-panel">
    <div class="cbp-ph"><span class="cbp-count"></span><button data-a="clear">ล้างทั้งหมด</button></div>
    <div class="cbp-chips"></div>
    <div class="cbp-gbar"><span class="cbp-gname"></span><button data-a="gren">เปลี่ยนชื่อชุด</button><button data-a="gdel">ลบชุด</button></div>
    <input class="cbp-q" type="search" placeholder="ค้นหาเพลงหรือศิลปิน" aria-label="ค้นหาเพลง" autocomplete="off" hidden>
    <ol class="cbp-list"></ol>
    <div class="cbp-none">ไม่พบเพลงที่ตรงกับคำค้น</div>
    <div class="cbp-empty">รองรับ mp3 · wav · flac · ogg · m4a, ZIP ขนาดใหญ่ และลิงก์เพลย์ลิสต์<br>ลากไฟล์มาวางบนเครื่องเล่นได้เลย<button data-a="add">เพิ่มเพลง / ZIP</button></div>
    <div class="cbp-sync"><button data-a="up">${ic('up')}อัปขึ้นเซิร์ฟเวอร์</button><button data-a="down">${ic('down')}ดึงจากเซิร์ฟเวอร์</button></div>
  </div>
  <input class="cbp-file" type="file" multiple hidden accept="audio/*,.zip,.flac,.opus">
</section>
<div class="cbp-mini">
  <svg class="cbp-drape" viewBox="0 0 264 12" preserveAspectRatio="none" aria-hidden="true">${chain(-6, 3, 132, 13, 270, 3, 1.6, .5, 30)}</svg>
  <button data-a="max" aria-label="ขยาย"><img class="cbp-img" alt="ปกเพลง"></button>
  <div class="cbp-side"><div class="cbp-name">ยังไม่มีเพลง</div><div class="cbp-clock">0:00 / 0:00</div></div>
  <div class="cbp-btns"><button data-a="prev" aria-label="เพลงก่อนหน้า">${ic('prev')}</button>${playBtn}<button data-a="next" aria-label="เพลงถัดไป">${ic('next')}</button></div>
  <div class="cbp-prog"><i></i></div>
</div>
<div class="cbp-dot" data-a="restore" role="button" tabindex="0" aria-label="เปิดเครื่องเล่นเพลง"><img class="cbp-img" alt=""></div>`;

const $ = s => root.querySelector(s);
const fmt = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
const mb = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1048576)) + ' MB';
const clamp = v => Math.min(1, Math.max(0, v));
const saveList = () => store.setItem('list', list);
const isQuota = e => e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '');
const spec = (g = scope) => g !== null && Object.hasOwn(SP, g) ? SP[g] : null;
const gname = g => spec(g)?.label || g || 'เพลงเดี่ยว';
const curGroup = () => scope !== null && !spec() ? scope : null;
function makeSnap() { const s = spec(); snap = s?.sort ? list.filter(s.f).sort(s.sort).slice(0, 50).map(t => t.id) : null; }
const nm = t => t ? t.title || t.song || t.name.replace(/\.[^.]+$/, '') : '';
const idx = id => list.findIndex(t => t.id === id);
const newId = () => 't' + Date.now() + Math.random().toString(36).slice(2);
const inScope = t => scope === null ? true : spec() ? (snap ? snap.includes(t.id) : !!spec().f(t)) : (t.group || '') === scope;
const pool = () => snap ? snap.map(idx).filter(i => i >= 0) : list.map((_, i) => i).filter(i => inScope(list[i]));
const T = () => A().currentTime || 0;
const D = () => A().duration;

function paint() {
  const t = nm(list[cur]) || (list.length ? 'เลือกเพลง' : 'ยังไม่มีเพลง');
  $('.cbp-title').textContent = t;
  $('.cbp-name').textContent = status || t;
  const f = $('.cbp-fav');
  f.classList.toggle('on', !!list[cur]?.fav);
  f.style.visibility = cur < 0 ? 'hidden' : '';
}
function render() {
  const total = list.reduce((s, t) => s + (t.size || 0), 0);
  const groups = new Map();
  list.forEach(t => groups.set(t.group || '', (groups.get(t.group || '') || 0) + 1));
  if (scope !== null && !spec() && !groups.has(scope)) { scope = null; snap = null; }
  const p = pool(), pos = new Map(p.map((i, n) => [i, n + 1]));
  const q = query.trim().toLowerCase();
  const rows = p.filter(i => !q || [list[i].name, list[i].title, list[i].song, list[i].artist, list[i].group].some(s => s && s.toLowerCase().includes(q)));
  const k = p.indexOf(cur), ct = list[cur];
  root.classList.toggle('empty', !list.length);
  root.classList.toggle('nomatch', !!list.length && !rows.length);
  root.classList.toggle('gsel', scope !== null && !spec());
  const where = scope !== null ? gname(scope) + ' · ' : '';
  $('.cbp-sub').textContent = !list.length ? '' : ct?.artist ? ct.artist : k >= 0 ? `${where}เพลงที่ ${k + 1} จาก ${p.length}` : cur >= 0 ? `เพลงที่ ${cur + 1} จาก ${list.length}` : `${where}${p.length} เพลง`;
  $('.cbp-n').textContent = list.length;
  $('.cbp-count').textContent = q || scope !== null ? `แสดง ${rows.length} จาก ${list.length} เพลง` : `${list.length} เพลง${total ? ' · ' + mb(total) : ''}`;
  $('.cbp-q').hidden = list.length < 8;
  $('.cbp-gname').textContent = scope !== null ? gname(scope) : '';
  const cnt = g => spec(g) ? Math.min(spec(g).sort ? 50 : 1e9, list.filter(spec(g).f).length) : groups.get(g);
  chipKeys = [...Object.keys(SP).filter(k => k === scope || list.some(SP[k].f)), ...groups.keys()];
  $('.cbp-chips').replaceChildren(...(chipKeys.length > 1 || scope !== null ? [['ทั้งหมด', list.length, -1], ...chipKeys.map((g, n) => [gname(g), cnt(g), n])].map(([label, c, n]) => {
    const b = document.createElement('button');
    b.dataset.a = 'group'; b.dataset.k = n;
    b.className = ((n < 0 ? scope === null : chipKeys[n] === scope) ? 'on' : '') + (n >= 0 && spec(chipKeys[n]) ? ' spc' : '');
    b.innerHTML = n >= 0 && chipKeys[n] === '\x01fav' ? ic('heart', 'cbp-hi') : '';
    b.append(`${label} · ${c}`);
    return b;
  }) : []));
  paint();
  const tag = t => t.kind === 'url' ? 'ลิงก์' : '';
  $('.cbp-list').classList.toggle('nodrag', !!q);
  $('.cbp-list').replaceChildren(...rows.map(i => {
    const t = list[i], li = document.createElement('li');
    li.className = i === cur ? 'on' : '';
    li.dataset.i = i;
    li.innerHTML = `<div class="cbp-row"><button data-a="pick" class="cbp-pick"><i></i><span><b></b><small></small></span></button><span class="cbp-grip" aria-label="ลากเพื่อเรียง">${ic('grip')}</span><button data-a="more" class="cbp-more" aria-label="ตัวเลือก">${ic('more')}</button></div>
<div class="cbp-acts"><button data-a="rfav"></button><button data-a="ren">เปลี่ยนชื่อ</button><button data-a="mv">ย้ายชุด</button><button data-a="del">ลบ</button></div>`;
    li.querySelector('i').textContent = pos.get(i);
    li.querySelector('b').textContent = nm(t);
    const sm = li.querySelector('small');
    sm.innerHTML = t.fav ? ic('heart', 'cbp-hi') : '';
    const st = [t.artist, tag(t)].filter(Boolean).join(' · ');
    if (st) sm.append(st);
    const rf = li.querySelector('[data-a=rfav]');
    rf.innerHTML = ic('heart', 'cbp-hi');
    rf.append(t.fav ? 'เลิกโปรด' : 'โปรด');
    return li;
  }));
  if (!q) $('.cbp-list .on')?.scrollIntoView({ block: 'nearest' });
}

function tick() {
  const t = T(), d = D(), [a, b] = $('.cbp-time').children;
  a.textContent = fmt(t); b.textContent = fmt(d);
  root.style.setProperty('--p', (t / d || 0) * 100 + '%');
  $('.cbp-clock').textContent = `${fmt(t)} / ${fmt(d)}`;
  $('.cbp-seek').value = d ? t / d * 1000 : 0;
  // นับว่าฟังแล้วเมื่อเล่นถึง 30 วินาที (หรือครึ่งเพลงถ้าสั้นกว่า)
  const ct = list[cur];
  if (ct && counted !== ct.id && t > 0 && !A().paused && t >= Math.min(30, (d || 1e9) / 2)) {
    counted = ct.id; ct.plays = (ct.plays || 0) + 1; ct.last = Date.now(); saveList();
  }
  if ('mediaSession' in navigator && isFinite(d) && d > 0) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(t, d), playbackRate: 1 }); } catch { /* บางเบราว์เซอร์ไม่รองรับ */ }
  }
}

// ---------- ปกและแท็ก ----------
async function applyMeta(t, m) {
  t.meta = 1;
  if (m.title) t.song = m.title;
  if (m.artist) t.artist = m.artist;
  if (m.album) t.album = m.album;
  if (m.pic?.size > 0 && m.pic.size < 8e6) { try { await store.setItem('c' + t.id, m.pic); t.cover = 1; } catch { /* พื้นที่ไม่พอก็ข้ามปกไป */ } }
}
async function showCover(t, changed) {
  let src = null;
  if (t?.cover) {
    const b = await store.getItem('c' + t.id);
    if (b) { if (coverUrl) URL.revokeObjectURL(coverUrl); coverUrl = URL.createObjectURL(b); src = coverUrl; }
  }
  if (!src && t?.art) src = t.art;
  if (!src) { if (changed) art = (art + 1) % COVERS.length; src = COVERS[art]; }
  root.querySelectorAll('.cbp-img').forEach(el => { el.src = src; });
  if (changed) $('.cbp-img').animate([{ opacity: 0 }, { opacity: 1 }], 500);
  if (t && 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: nm(t), artist: t.artist || '', album: t.album || gname(t.group), artwork: [{ src: new URL(src, location.href).href }] });
  }
}

// ---------- ความดัง / ครอสเฟด / ตั้งเวลา ----------
function clearEl(k) {
  const e = els[k];
  e.pause(); e.removeAttribute('src'); e.load();
  if (urls[k]) URL.revokeObjectURL(urls[k]);
  urls[k] = null;
}
const autoNext = () => repeat === 'one' ? -1 : peekNext(repeat === 'all');
const willXf = () => { if (!fade || !canVol) return false; const n = autoNext(); return n >= 0; };
function applyGain() {
  const a = A(), d = a.duration, t = a.currentTime;
  const sg = sleepEnd ? clamp((sleepEnd - Date.now()) / 1000 / SLEEP_FADE) : 1;
  const near = isFinite(d) && d > XF * 3 && d - t <= XF, xfNext = near && willXf();
  let g = 1;
  if (fade && isFinite(d) && d > XF * 3) { g = Math.min(1, t / XF); if (near && !xfNext) g = Math.min(g, (d - t) / XF); }
  if (canVol) a.volume = clamp(vol * g * sg);
  if (out >= 0) {
    const k = 1 - (Date.now() - outStart) / (XF * 1000);
    if (k <= 0) { clearEl(out); out = -1; } else els[out].volume = clamp(outFrom * k * sg);
  }
  // ใกล้จบเพลง: เริ่มเพลงถัดไปซ้อนกันเลย
  if (out < 0 && !a.paused && xfNext) next(false, true);
}
const fmtLeft = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function paintSleep() {
  $('[data-a=sleep]').classList.toggle('on', !!sleepEnd);
  $('.cbp-sl').textContent = sleepEnd ? fmtLeft(sleepEnd - Date.now()) : 'ตั้งเวลา';
}
function setSleep(min) {
  sleepMin = min;
  sleepEnd = min ? Date.now() + min * 60000 : 0;
  applyGain(); paintSleep();
}
function sleepCheck() {
  if (!sleepEnd) return;
  if (sleepEnd - Date.now() <= 0) {
    pauseAll(); sleepEnd = 0; sleepMin = 0; applyGain();
    toastr.info('หยุดเล่นตามเวลาที่ตั้งไว้');
  }
  paintSleep();
}

// ---------- Visualizer: วัดเสียงเบส แล้วส่งค่า --beat (0-1) ให้ CSS ขยับโซ่และขอบปก ----------
const fbuf = new Uint8Array(128);
function vizInit() {
  if (actx || !vizOk || !vizOn) return;
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    an = actx.createAnalyser(); an.fftSize = 256; an.smoothingTimeConstant = 0.5;
    an.connect(actx.destination);
    [els[0], els[1]].forEach(e => actx.createMediaElementSource(e).connect(an));
  } catch { actx = null; an = null; }
}
function vizStart() { if (!vizRaf && an && vizOn) vizRaf = requestAnimationFrame(vizLoop); }
function vizLoop() {
  const live = vizOn && !A().paused && ai < 2;
  if (live) {
    an.getByteFrequencyData(fbuf);
    let e = 0;
    for (let i = 1; i < 10; i++) e += fbuf[i];
    e /= 9 * 255;
    eAvg += (e - eAvg) * 0.02;
    const hit = clamp((e - eAvg * 1.05) / Math.max(0.06, eAvg * 0.5));
    beat = hit > beat ? hit : beat * 0.88;
  } else beat *= 0.85;
  if (!live && beat < 0.01) { beat = 0; vizRaf = 0; root.style.setProperty('--beat', 0); return; }
  root.style.setProperty('--beat', beat.toFixed(3));
  vizRaf = requestAnimationFrame(vizLoop);
}

// ---------- เล่นเพลง ----------
function pauseAll() {
  els.forEach(e => e.pause());
  if (out >= 0) { clearEl(out); out = -1; }
}
function stopAll() {
  els.forEach((_, k) => clearEl(k)); out = -1; cur = -1;
}
async function load(i, play = true, at = 0, xf = false) {
  const my = ++tok, t = list[i];
  if (!t) return;
  const changed = lastId !== t.id;
  lastId = t.id;
  if (xf && canVol && fade && !A().paused) {
    out = ai; outStart = Date.now(); outFrom = A().volume; ai = slotFor(t, out); clearEl(ai);
  } else { stopAll(); ai = slotFor(t, -1); }
  cur = i; pendingAt = at; counted = at > 1 ? t.id : null;
  root.classList.remove('playing');
  render(); showCover(t, changed); saveState(true);

  let src = t.kind === 'url' ? t.src : null;
  if (!src) {
    const blob = await store.getItem(t.id);
    if (my !== tok) return;
    if (blob) {
      src = urls[ai] = URL.createObjectURL(blob);
      if (!t.meta) readMeta(blob).then(m => applyMeta(t, m)).then(() => { saveList(); if (list[cur] === t) { render(); showCover(t, false); } });
    } else if (t.srv) src = t.srv;
    else { toastr.error('ไม่พบไฟล์เพลงนี้ในเครื่อง (เบราว์เซอร์อาจล้างพื้นที่เก็บไป) ลองเพิ่มใหม่ หรือดึงจากเซิร์ฟเวอร์'); return; }
  }
  const a = A();
  a.src = src;
  if (canVol) a.volume = xf && fade ? 0 : vol;
  if (play) a.play().catch(() => {});
}
// ดูเพลงถัดไปโดยยังไม่เลื่อน (wrap = วนกลับต้นรายการได้)
function peekNext(wrap) {
  const p = pool();
  if (!p.length) return -1;
  if (shuffle && p.length > 1) {
    queue = queue.filter(id => { const i = idx(id); return i >= 0 && i !== cur && inScope(list[i]); });
    if (!queue.length) {
      if (!wrap && hist.length) return -1;
      queue = p.filter(i => i !== cur).map(i => list[i].id);
      for (let i = queue.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [queue[i], queue[j]] = [queue[j], queue[i]]; }
    }
    return idx(queue[0]);
  }
  const k = p.indexOf(cur);
  if (k < 0) return p[0];
  if (k === p.length - 1 && !wrap) return -1;
  return p[(k + 1) % p.length];
}
function pushHist() { if (cur >= 0) { hist.push(list[cur].id); if (hist.length > 200) hist.shift(); } }
function next(manual = true, xf = false) {
  const i = manual ? peekNext(true) : autoNext();
  if (i < 0) return;
  queue = queue.filter(id => id !== list[i].id);
  pushHist();
  load(i, true, 0, xf);
}
function prev() {
  if (cur >= 0 && T() > 3) { seekTo(0); return; }
  if (shuffle) {
    while (hist.length) {
      const i = idx(hist.pop());
      if (i >= 0 && i !== cur && inScope(list[i])) { if (cur >= 0) queue.unshift(list[cur].id); load(i); return; }
    }
  }
  const p = pool();
  if (!p.length) return;
  const k = p.indexOf(cur);
  load(p[k < 0 ? p.length - 1 : (k - 1 + p.length) % p.length]);
}
function onEnded() {
  if (repeat === 'one') {
    counted = null; A().currentTime = 0; A().play().catch(() => {});
    return;
  }
  next(false);
}
function seekTo(s) { if (A().duration) A().currentTime = s; }
function toggle() {
  if (!list.length) return $('.cbp-file').click();
  if (cur < 0) return next();
  const a = A();
  if (a.paused) a.play().catch(() => {}); else { a.pause(); if (out >= 0) { clearEl(out); out = -1; } }
}

// ---------- จัดการรายการ ----------
async function removeIds(ids) {
  if (busy) return;
  const set = new Set(ids), curId = list[cur]?.id;
  if (set.has(curId)) { tok++; stopAll(); root.classList.remove('playing'); }
  const gone = list.filter(t => set.has(t.id));
  list = list.filter(t => !set.has(t.id));
  cur = curId && !set.has(curId) ? idx(curId) : -1;
  if (set.has(S.id)) { delete S.id; delete S.t; }
  for (const t of gone) { await store.removeItem(t.id); if (t.cover) await store.removeItem('c' + t.id); }
  await saveList(); render(); saveState(true);
}
function moveTrack(from, to) {
  if (from === to) return;
  const curId = list[cur]?.id, [t] = list.splice(from, 1);
  list.splice(to, 0, t);
  if (curId) cur = idx(curId);
  saveList(); render();
}
function askGroup(title) {
  const gs = [...new Set(list.map(t => t.group || ''))];
  const ans = prompt(`${title}\n${gs.map((g, n) => `${n + 1}. ${gname(g)}`).join('\n')}\n\nพิมพ์เลข หรือพิมพ์ชื่อชุดใหม่`, '');
  if (ans === null) return null;
  const a = ans.trim();
  if (/^\d+$/.test(a) && gs[+a - 1] !== undefined) return gs[+a - 1];
  return a === 'เพลงเดี่ยว' ? '' : a;
}

// ---------- นำเข้าไฟล์และ ZIP ----------
async function saveTrack(blob, name, group) {
  const t = { id: newId(), name, size: blob.size, group };
  await store.setItem(t.id, blob);
  await applyMeta(t, await readMeta(blob));
  list.push(t);
  await saveList();
  return t;
}
async function add(files, loose = '') {
  if (busy) { toastr.info('กำลังทำงานอยู่ รอให้เสร็จก่อน'); return; }
  busy = true; root.classList.add('busy');
  let added = 0, failed = 0, bytes = 0, firstErr = '';
  try {
    const jobs = [];
    setBusy('กำลังอ่านไฟล์…');
    for (const f of files) {
      try {
        if (/\.zip$/i.test(f.name)) {
          const z = await readZip(f);
          if (z.encrypted) toastr.warning(`${f.name}: ข้าม ${z.encrypted} ไฟล์ที่ใส่รหัสผ่าน (ไม่รองรับ)`);
          if (!z.entries.length) toastr.warning(`ไม่พบเพลงใน ${f.name}`);
          const zname = f.name.replace(/\.zip$/i, '');
          for (const e of z.entries) jobs.push({ f, e, name: e.name, size: e.usize, group: e.group || zname });
        } else if (isAudio(f.name)) jobs.push({ name: f.name, size: f.size, blob: f, group: loose });
        else toastr.warning(`ข้าม ${f.name} (ไม่ใช่ไฟล์เสียงหรือ ZIP)`);
      } catch (e) { toastr.error(`เปิด ${f.name} ไม่ได้: ${e.message}`); }
    }
    const need = jobs.reduce((s, j) => s + j.size, 0);
    if (need && navigator.storage?.estimate) {
      const { quota, usage } = await navigator.storage.estimate();
      if (quota && need > quota - usage) toastr.warning(`พื้นที่เก็บของเบราว์เซอร์อาจไม่พอ (ต้องใช้ ${mb(need)} เหลือราว ${mb(Math.max(0, quota - usage))}) จะนำเข้าเท่าที่ได้`);
    }
    navigator.storage?.persist?.().catch(() => {});
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      setBusy(`กำลังนำเข้า ${i}/${jobs.length} · ${j.name}`, i / jobs.length, `นำเข้า ${i}/${jobs.length}`);
      try {
        const blob = j.blob || await extractEntry(j.f, j.e);
        await saveTrack(blob, j.name, j.group);
        added++; bytes += blob.size;
        if (added === 1 || added % 10 === 0) render();
      } catch (e) {
        if (isQuota(e)) { toastr.error('พื้นที่เก็บของเบราว์เซอร์เต็ม หยุดนำเข้า (เพลงที่เพิ่มแล้วยังอยู่) ลองลบเพลงเก่าหรือเคลียร์พื้นที่เครื่อง'); break; }
        failed++; firstErr ||= `${j.name}: ${e.message}`;
      }
    }
    if (failed) toastr.error(`นำเข้าไม่ได้ ${failed} ไฟล์ — ${firstErr}`);
    if (added) toastr.success(`เพิ่ม ${added} เพลง (${mb(bytes)})`);
  } finally { doneBusy(); }
}
function setBusy(text, frac = 0, short = text) {
  status = short;
  root.style.setProperty('--ip', frac * 100 + '%');
  $('.cbp-import-t').textContent = text;
  $('.cbp-name').textContent = status;
}
function doneBusy() { busy = false; status = ''; root.classList.remove('busy'); render(); fit(); }

// ---------- ลิงก์ (ไฟล์เสียงตรง, เพลย์ลิสต์ m3u/pls, ZIP) ----------
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
function normUrl(u) {
  let url;
  try { url = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const g = url.pathname.match(/\/file\/d\/([^/]+)/), gid = g?.[1] || url.searchParams.get('id');
  if (/^drive\.google\.com$|^drive\.usercontent\.google\.com$/.test(url.hostname) && gid) url = new URL(`https://drive.usercontent.google.com/download?id=${gid}&export=download&confirm=t`);
  if (/(^|\.)dropbox\.com$/.test(url.hostname)) { url.searchParams.delete('dl'); url.searchParams.set('raw', '1'); }
  return url;
}
const baseName = url => { let n = url.pathname.split('/').pop() || url.hostname; try { n = decodeURIComponent(n); } catch { /* ใช้ตามเดิม */ } return n; };
function dispName(h) {
  const cd = h.get('content-disposition') || '';
  const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="?([^";]+)"?/i);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}
// ดาวน์โหลดตรงก่อน ถ้าเว็บไม่อนุญาต (CORS) ลองผ่าน CORS proxy ของ SillyTavern
async function download(href, onProg) {
  let r;
  try { r = await fetch(href); } catch { r = null; }
  if (!r?.ok) {
    try { r = await fetch('/proxy/' + encodeURIComponent(href)); } catch { r = null; }
    if (!r?.ok) throw new Error(r && r.status !== 404 ? `HTTP ${r.status}` : 'เว็บนี้ไม่ให้ดาวน์โหลดตรง — เปิด enableCorsProxy: true ใน config.yaml ของ SillyTavern แล้วรีสตาร์ท');
  }
  const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg?.(got, total); }
  return { blob: new Blob(parts, { type: r.headers.get('content-type') || '' }), name: dispName(r.headers) };
}
function parsePlaylist(text, base) {
  const out = [], abs = s => { try { return new URL(s.trim(), base).href; } catch { return null; } };
  if (/^\s*\[playlist\]/i.test(text)) {
    const kv = {};
    text.split(/\r?\n/).forEach(l => { const m = l.match(/^\s*(File|Title)(\d+)\s*=\s*(.+)$/i); if (m) (kv[m[2]] ||= {})[m[1].toLowerCase()] = m[3].trim(); });
    Object.keys(kv).sort((a, b) => a - b).forEach(k => { const s = kv[k].file && abs(kv[k].file); if (s) out.push({ src: s, title: kv[k].title }); });
    return out;
  }
  let title = '';
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTINF')) { title = l.slice(l.indexOf(',') + 1).trim(); continue; }
    if (l.startsWith('#')) continue;
    const s = abs(l);
    if (s) out.push({ src: s, title });
    title = '';
  }
  return out;
}
async function addLinks() {
  if (busy) { toastr.info('กำลังทำงานอยู่ รอให้เสร็จก่อน'); return; }
  const raw = prompt('วางลิงก์ (หลายลิงก์คั่นด้วยเว้นวรรคได้)\n- ไฟล์เสียงตรง .mp3 .flac ฯลฯ\n- เพลย์ลิสต์ .m3u .m3u8 .pls\n- ไฟล์ ZIP\nรองรับลิงก์แชร์ Google Drive และ Dropbox');
  if (!raw) return;
  const streams = [], zips = [], files = [];
  let bad = 0;
  busy = true; root.classList.add('busy');
  try {
    const urls = raw.split(/\s+/).map(normUrl);
    bad = urls.filter(u => !u).length;
    for (const url of urls.filter(Boolean)) {
      const name0 = baseName(url);
      if (AUDIO_EXT.test(url.pathname)) { streams.push({ src: url.href, name: name0, group: curGroup() ?? 'ลิงก์' }); continue; }
      try {
        setBusy(`กำลังดาวน์โหลด ${name0}`, 0, 'ดาวน์โหลด…');
        const { blob, name: dn } = await download(url.href, (g, t) => setBusy(`กำลังดาวน์โหลด ${name0} · ${mb(g)}${t ? ' / ' + mb(t) : ''}`, t ? g / t : 0, t ? `โหลด ${Math.round(g / t * 100)}%` : `โหลด ${mb(g)}`));
        const name = dn || name0;
        const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
        const txt = blob.size < 2e6 ? await blob.slice(0, 4096).text() : '';
        const magic = String.fromCharCode(...head.slice(0, 4)), box = String.fromCharCode(...head.slice(4, 8));
        if (magic === 'PK\x03\x04') zips.push(new File([blob], /\.zip$/i.test(name) ? name : name + '.zip'));
        else if (/^(ID3|fLaC|OggS|RIFF)/.test(magic) || box === 'ftyp' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || /^audio\//.test(blob.type))
          files.push(new File([blob], AUDIO_EXT.test(name) ? name : name + '.mp3', { type: blob.type }));
        else if (/#EXT-X-/.test(txt)) streams.push({ src: url.href, name: name.replace(/\.m3u8?$/i, '') || 'สตรีม', group: curGroup() ?? 'ลิงก์' });
        else if (/^\s*(#EXTM3U|\[playlist\])/i.test(txt) || /\.(m3u8?|pls)$/i.test(name)) {
          const items = parsePlaylist(await blob.text(), url.href), g = name.replace(/\.(m3u8?|pls)$/i, '');
          if (!items.length) toastr.warning(`ไม่พบเพลงในเพลย์ลิสต์ ${name}`);
          items.forEach(it => streams.push({ src: it.src, name: it.title || baseName(new URL(it.src)), group: g }));
        } else if (/<html|<!doctype/i.test(txt)) toastr.error(`${name0}: ได้หน้าเว็บแทนไฟล์ (ลิงก์ต้องแชร์แบบ "ทุกคนที่มีลิงก์")`);
        else toastr.error(`${name0}: ไม่ใช่ไฟล์เสียง ZIP หรือเพลย์ลิสต์`);
      } catch (e) { toastr.error(`${name0}: ${e.message}`); }
    }
  } finally { doneBusy(); }
  if (bad) toastr.warning(`อ่านลิงก์ไม่ได้ ${bad} รายการ`);
  if (files.length) await add(files, curGroup() ?? 'ลิงก์');
  if (zips.length) await add(zips);
  if (!streams.length) return;
  const keep = confirm(`พบ ${streams.length} เพลงจากลิงก์\n\nตกลง = ดาวน์โหลดเก็บในเครื่อง (เล่นออฟไลน์ได้ ใช้พื้นที่)\nยกเลิก = สตรีมจากลิงก์ (ไม่กินพื้นที่ แต่ต้องออนไลน์)`);
  const addStream = s => list.push({ id: newId(), kind: 'url', size: 0, meta: 1, src: s.src, name: s.name, group: s.group });
  if (!keep) { streams.forEach(addStream); await saveList(); render(); fit(); toastr.success(`เพิ่ม ${streams.length} เพลง (สตรีม)`); return; }
  busy = true; root.classList.add('busy');
  let ok = 0, fell = 0, full = false;
  try {
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i];
      if (full) { addStream(s); fell++; continue; }
      setBusy(`ดาวน์โหลด ${i}/${streams.length} · ${s.name}`, i / streams.length, `โหลด ${i}/${streams.length}`);
      try {
        const { blob } = await download(s.src);
        await saveTrack(blob, AUDIO_EXT.test(s.name) ? s.name : s.name + '.' + (s.src.match(/\.([a-z0-9]{2,5})(?:\?|$)/i)?.[1] || 'mp3'), s.group);
        ok++;
      } catch (e) { if (isQuota(e)) full = true; addStream(s); fell++; }
    }
  } finally { doneBusy(); }
  if (full) toastr.error('พื้นที่เก็บของเบราว์เซอร์เต็ม เพลงที่เหลือเพิ่มแบบสตรีมแทน');
  toastr.success(`ดาวน์โหลด ${ok} เพลง${fell ? ` · สตรีม ${fell} เพลง (โหลดไม่ได้)` : ''}`);
}

// ---------- ซิงก์ผ่านเซิร์ฟเวอร์ SillyTavern (โฟลเดอร์ user/files) ----------
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
async function upFile(name, blob) {
  const r = await fetch('/api/files/upload', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: JSON.stringify({ name, data: await b64(blob) }) });
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || 'HTTP ' + r.status);
  const j = await r.json();
  return '/' + String(j.path || `user/files/${name}`).replace(/\\/g, '/').replace(/^\/+/, '');
}
async function delFile(path) {
  try { await fetch('/api/files/delete', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: JSON.stringify({ path: path.replace(/^\//, '') }) }); } catch { /* ไม่เป็นไร */ }
}
async function fetchMan() {
  try { const r = await fetch(`/user/files/${MAN}?t=${Date.now()}`, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function syncUp() {
  if (busy) return;
  busy = true; root.classList.add('busy');
  let up = 0, failed = 0, firstErr = '';
  try {
    setBusy('กำลังเตรียมซิงก์…');
    const old = await fetchMan();
    const todo = list.filter(t => !t.kind && !t.srv);
    for (let i = 0; i < todo.length; i++) {
      const t = todo[i];
      setBusy(`อัปโหลด ${i}/${todo.length} · ${nm(t)}`, i / todo.length, `อัป ${i}/${todo.length}`);
      try {
        const blob = await store.getItem(t.id);
        if (!blob) continue;
        const ext = (t.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'mp3').toLowerCase();
        t.srv = await upFile(`cbp_${t.id}.${ext}`, blob);
        if (t.cover && !t.art) { const c = await store.getItem('c' + t.id); if (c) t.art = await upFile(`cbp_c${t.id}.${/png/.test(c.type) ? 'png' : 'jpg'}`, c); }
        await saveList(); up++;
      } catch (e) { failed++; firstErr ||= `${nm(t)}: ${e.message}`; }
    }
    const keys = ['id', 'name', 'title', 'song', 'artist', 'album', 'group', 'size', 'kind', 'src', 'srv', 'art', 'meta', 'fav', 'plays', 'last'];
    const lib = list.filter(t => t.kind || t.srv).map(t => Object.fromEntries(keys.filter(k => t[k] !== undefined).map(k => [k, t[k]])));
    setBusy('บันทึกรายการเพลง…', 1);
    await upFile(MAN, new Blob([JSON.stringify({ v: 1, at: Date.now(), list: lib })], { type: 'application/json' }));
    const keep = new Set(lib.flatMap(t => [t.srv, t.art]));
    for (const t of old?.list || []) for (const p of [t.srv, t.art]) if (p?.startsWith('/user/files/cbp_') && !keep.has(p)) await delFile(p);
    if (failed) toastr.error(`อัปไม่ได้ ${failed} เพลง — ${firstErr}`);
    toastr.success(`ซิงก์แล้ว ${lib.length} รายการ (อัปใหม่ ${up} เพลง)`);
  } catch (e) { toastr.error('ซิงก์ไม่สำเร็จ: ' + e.message); }
  finally { doneBusy(); }
}
async function syncDown() {
  if (busy) return;
  const man = await fetchMan();
  if (!man?.list) { toastr.info('ยังไม่มีคลังเพลงบนเซิร์ฟเวอร์ — กด "อัปขึ้นเซิร์ฟเวอร์" จากเครื่องที่มีเพลงก่อน'); return; }
  let n = 0;
  for (const t of man.list) {
    const i = idx(t.id);
    if (i < 0) { list.push({ ...t }); n++; }
    else { const o = list[i]; Object.assign(o, { group: t.group, title: t.title, srv: t.srv, art: o.art || t.art, fav: o.fav || t.fav, plays: Math.max(o.plays || 0, t.plays || 0) || undefined, last: Math.max(o.last || 0, t.last || 0) || undefined }); }
  }
  await saveList(); render(); fit();
  toastr.success(n ? `ดึงมาใหม่ ${n} รายการ (เล่นจากเซิร์ฟเวอร์ ไม่กินพื้นที่เครื่อง)` : 'อัปเดตจากเซิร์ฟเวอร์แล้ว ไม่มีเพลงใหม่');
}

// ---------- ปุ่ม ----------
const rowI = b => +b.closest('li').dataset.i;
const actions = {
  play: toggle, prev, next: () => next(),
  min: () => { root.classList.add('mini'); fit(); }, max: () => { root.classList.remove('mini'); fit(); },
  list: () => { root.classList.toggle('open'); requestAnimationFrame(fit); },
  hide: () => { root.classList.add('dot'); fit(); },
  restore: () => { root.classList.remove('dot'); root.classList.add('mini'); fit(); },
  add: () => $('.cbp-file').click(),
  link: addLinks,
  up: syncUp, down: syncDown,
  clear: async () => {
    if (busy || !confirm('ลบเพลงทั้งหมดในเครื่องนี้? (ไฟล์บนเซิร์ฟเวอร์ยังอยู่)')) return;
    tok++; stopAll(); root.classList.remove('playing');
    list = []; lastId = null; scope = null; query = ''; queue = []; hist = []; $('.cbp-q').value = '';
    delete S.id; delete S.t; await store.clear(); render(); showCover(null, false); saveState(true);
  },
  group: b => { const n = +b.dataset.k; scope = n < 0 ? null : chipKeys[n]; makeSnap(); queue = []; saveState(true); render(); },
  fav: () => { const t = list[cur]; if (!t) return; t.fav = !t.fav || undefined; saveList(); render(); },
  rfav: b => { const t = list[rowI(b)]; t.fav = !t.fav || undefined; saveList(); render(); },
  viz: b => { vizOn = !vizOn; b.classList.toggle('on', vizOn); root.classList.toggle('viz', vizOn && vizOk); if (vizOn) { vizInit(); vizStart(); } saveState(true); },
  gren: () => {
    if (spec()) return;
    const v = prompt('ชื่อชุดใหม่', gname(scope));
    if (v === null || !v.trim()) return;
    const n = v.trim() === 'เพลงเดี่ยว' ? '' : v.trim();
    list.forEach(t => { if ((t.group || '') === scope) t.group = n; });
    scope = n; saveList(); saveState(true); render();
  },
  gdel: () => {
    if (spec()) return;
    const ids = list.filter(t => (t.group || '') === scope).map(t => t.id);
    if (confirm(`ลบชุด "${gname(scope)}" และเพลงทั้ง ${ids.length} เพลงในชุดนี้?`)) { scope = null; removeIds(ids); }
  },
  pick: b => {
    const i = rowI(b);
    if (i === cur) return toggle();
    pushHist(); queue = queue.filter(id => id !== list[i].id); load(i);
  },
  more: b => {
    const li = b.closest('li'), was = li.classList.contains('edit');
    root.querySelectorAll('.cbp-list li.edit').forEach(x => x.classList.remove('edit'));
    li.classList.toggle('edit', !was);
  },
  ren: b => {
    const t = list[rowI(b)], v = prompt('ชื่อเพลง (เว้นว่าง = ใช้ชื่อเดิมจากไฟล์)', nm(t));
    if (v === null) return;
    t.title = v.trim() || undefined;
    saveList(); render(); if (list[cur] === t) showCover(t, false);
  },
  mv: b => {
    const t = list[rowI(b)], g = askGroup(`ย้าย "${nm(t)}" ไปชุดไหน`);
    if (g === null) return;
    t.group = g; saveList(); render();
  },
  del: b => removeIds([list[rowI(b)].id]),
  fade: b => { fade = !fade; b.classList.toggle('on', fade); applyGain(); saveState(true); },
  sleep: () => {
    const n = SLEEP_OPTS[(SLEEP_OPTS.indexOf(sleepMin) + 1) % SLEEP_OPTS.length];
    setSleep(n);
    toastr.info(n ? `จะหยุดเล่นใน ${n} นาที` : 'ยกเลิกการตั้งเวลาแล้ว');
  },
  shuffle: b => { shuffle = !shuffle; queue = []; b.classList.toggle('on', shuffle); saveState(true); },
  repeat: b => { repeat = { all: 'one', one: 'off', off: 'all' }[repeat]; b.classList.toggle('one', repeat === 'one'); b.classList.toggle('on', repeat !== 'off'); saveState(true); },
};

function fit() {
  if (root.hidden) return;
  const l = Math.max(0, Math.min(innerWidth - root.offsetWidth, root.offsetLeft));
  const t = Math.max(0, Math.min(innerHeight - root.offsetHeight, root.offsetTop));
  root.style.left = l + 'px'; root.style.top = t + 'px';
}
const savePos = () => { try { localStorage.setItem(UI_KEY, JSON.stringify({ l: root.offsetLeft, t: root.offsetTop })); } catch { /* ไม่เป็นไร */ } };

function init() {
  document.body.append(root);
  root.classList.add('mini');
  try { const u = JSON.parse(localStorage.getItem(UI_KEY)); if (u) { root.style.left = u.l + 'px'; root.style.top = u.t + 'px'; } } catch { /* ใช้ตำแหน่งเริ่มต้น */ }
  fit();
  if (!canVol) $('[data-a=fade]').title = 'อุปกรณ์นี้ไม่ให้คุมความดัง (iOS) ครอสเฟดจะไม่ทำงาน';
  addEventListener('resize', fit);
  addEventListener('pagehide', () => saveState(true));
  root.addEventListener('click', e => { e.stopPropagation(); vizInit(); actx?.resume?.(); if (moved) { moved = false; return; } const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a]?.(b); });
  $('.cbp-file').onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; await add(fs); };
  root.querySelectorAll('.cbp-img').forEach(el => { el.src = COVERS[0]; });
  $('.cbp-vol').oninput = e => { vol = +e.target.value; e.target.style.setProperty('--v', vol * 100 + '%'); applyGain(); saveState(true); };
  const q = $('.cbp-q');
  q.oninput = () => { query = q.value; render(); };
  q.onkeydown = e => e.stopPropagation();
  $('.cbp-seek').oninput = e => { const d = D(); if (d) seekTo(e.target.value / 1000 * d); };

  els.forEach(el => {
    el.preload = 'auto';
    el.onloadedmetadata = () => {
      if (el !== A()) return;
      if (pendingAt > 1 && pendingAt < el.duration - 2) el.currentTime = pendingAt;
      pendingAt = 0; applyGain(); tick();
    };
    el.ontimeupdate = () => { if (el === A()) { tick(); saveState(); } };
    el.onplay = () => { if (el === A()) { root.classList.add('playing'); applyGain(); actx?.resume?.(); vizStart(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; } };
    el.onpause = () => { if (el === A()) { root.classList.remove('playing'); saveState(true); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; } };
    el.onerror = () => { if (el === A() && el.getAttribute('src')) toastr.error(list[cur]?.kind === 'url' ? 'เล่นลิงก์นี้ไม่ได้ (ลิงก์หมดอายุ ไม่ใช่ไฟล์เสียงตรง หรือเว็บไม่อนุญาต)' : 'เล่นไฟล์นี้ไม่ได้ (รูปแบบไม่รองรับหรือไฟล์เสีย)'); };
    el.onended = () => { if (el === A()) onEnded(); };
  });
  setInterval(() => { applyGain(); sleepCheck(); }, 100);

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession, set = (k, f) => { try { ms.setActionHandler(k, f); } catch { /* ไม่รองรับปุ่มนี้ */ } };
    set('play', () => { if (A().paused) toggle(); });
    set('pause', () => { if (!A().paused) toggle(); });
    set('stop', pauseAll);
    set('previoustrack', prev);
    set('nexttrack', () => next());
    set('seekto', e => seekTo(e.seekTime));
    set('seekbackward', e => seekTo(Math.max(0, T() - (e.seekOffset || 10))));
    set('seekforward', e => seekTo(Math.min(D() || 0, T() + (e.seekOffset || 10))));
  }

  // ลากย้ายหน้าต่าง
  root.addEventListener('pointerdown', e => {
    const h = e.target.closest('header, .cbp-side, .cbp-dot');
    if (!h || e.target.closest('button')) return;
    const r = root.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    h.setPointerCapture(e.pointerId);
    h.onpointermove = m => {
      if (Math.abs(m.clientX - e.clientX) + Math.abs(m.clientY - e.clientY) > 4) moved = true;
      root.style.left = Math.max(0, Math.min(innerWidth - root.offsetWidth, m.clientX - dx)) + 'px';
      root.style.top = Math.max(0, Math.min(innerHeight - 60, m.clientY - dy)) + 'px';
    };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; savePos(); setTimeout(() => { moved = false; }, 0); };
  });
  // ลากเรียงเพลงที่ปุ่มจับ (ปิดไว้ระหว่างค้นหา)
  const ol = $('.cbp-list');
  ol.addEventListener('pointerdown', e => {
    const g = e.target.closest('.cbp-grip');
    if (!g || query.trim() || busy) return;
    e.preventDefault();
    const li = g.closest('li'), from = +li.dataset.i;
    let over = null, scrollT = 0;
    li.classList.add('drag');
    g.setPointerCapture(e.pointerId);
    g.onpointermove = m => {
      const box = ol.getBoundingClientRect();
      clearInterval(scrollT);
      const dir = m.clientY < box.top + 24 ? -6 : m.clientY > box.bottom - 24 ? 6 : 0;
      if (dir) scrollT = setInterval(() => { ol.scrollTop += dir; }, 16);
      const el = document.elementFromPoint(m.clientX, m.clientY)?.closest('.cbp-list li');
      over?.classList.remove('over-up', 'over-down');
      over = el && el !== li ? el : null;
      over?.classList.add(+over.dataset.i < from ? 'over-up' : 'over-down');
    };
    g.onpointerup = g.onpointercancel = () => {
      g.onpointermove = g.onpointerup = g.onpointercancel = null;
      clearInterval(scrollT); li.classList.remove('drag');
      if (over) { over.classList.remove('over-up', 'over-down'); moveTrack(from, +over.dataset.i); }
    };
  });
  // ลากไฟล์มาวาง (stopPropagation กัน SillyTavern เอาไปนำเข้าเป็นการ์ด)
  const hasFiles = e => e.dataTransfer?.types?.includes('Files');
  root.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); root.classList.add('drop'); });
  root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) root.classList.remove('drop'); });
  root.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); root.classList.remove('drop'); add([...e.dataTransfer.files]); });

  const item = document.createElement('div');
  item.className = 'list-group-item flex-container flexGap5 interactable';
  item.tabIndex = 0;
  item.innerHTML = '<div class="fa-solid fa-music extensionsMenuExtensionButton"></div>เครื่องเล่นเพลง';
  item.onclick = () => root.classList.contains('dot') ? actions.restore() : actions.hide();
  const mount = () => { const m = document.getElementById('extensionsMenu'); if (m && !item.isConnected) m.append(item); return item.isConnected; };
  if (!mount()) { let n = 0; const t = setInterval(() => { if (mount() || ++n > 60) clearInterval(t); }, 1000); }

  store.getItem('list').then(v => {
    list = (v || []).filter(t => t.kind !== 'spotify');
    vol = typeof S.vol === 'number' ? clamp(S.vol) : 0.7;
    shuffle = !!S.shuffle;
    repeat = ['all', 'one', 'off'].includes(S.repeat) ? S.repeat : 'all';
    fade = S.fade !== false;
    scope = typeof S.scope === 'string' ? S.scope : null;
    makeSnap();
    vizOn = S.viz !== false;
    $('[data-a=viz]').classList.toggle('on', vizOn);
    $('[data-a=viz]').style.display = vizOk ? '' : 'none';
    root.classList.toggle('viz', vizOn && vizOk);
    const vi = $('.cbp-vol'); vi.value = vol; vi.style.setProperty('--v', vol * 100 + '%');
    $('[data-a=shuffle]').classList.toggle('on', shuffle);
    const rb = $('[data-a=repeat]'); rb.classList.toggle('one', repeat === 'one'); rb.classList.toggle('on', repeat !== 'off');
    $('[data-a=fade]').classList.toggle('on', fade);
    render();
    const i = idx(S.id);
    if (i >= 0) load(i, false, S.t || 0);
  });
}
jQuery(init);
