import { unzip, isAudio } from './zip.js';

const store = SillyTavern.libs.localforage.createInstance({ name: 'chain-player' });
const audio = new Audio();
const COVERS = [1, 2, 3].map(n => new URL(`./cover${n}.jpg`, import.meta.url).href);
let art = 0, lastId = null;
let list = [], cur = -1, url = null, shuffle = false, repeat = 'all';

function chain(x1, y1, cx, cy, x2, y2, w, op) {
  let s = '';
  for (let i = 0; i <= 34; i++) {
    const t = i / 34, u = 1 - t;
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
  <svg class="cbp-drape" viewBox="0 0 310 300" aria-hidden="true">${chain(-10, 34, 130, 104, 320, 44, 3.5, 1)}${chain(320, 168, 296, 262, 196, 250, 3, 1)}</svg>
  <header><span class="cbp-logo">NOCTURNE</span><button data-a="min" aria-label="ย่อ"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 11h14v2H5z"/></svg></button><button data-a="hide" aria-label="ปิด"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z"/></svg></button></header>
  <div class="cbp-stage"><img class="cbp-img" alt="ปกเพลง"><svg class="s1" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 0l1.6 10.4L24 12l-10.4 1.6L12 24l-1.6-10.4L0 12l10.4-1.6z"/></svg><svg class="s2" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 0l1.6 10.4L24 12l-10.4 1.6L12 24l-1.6-10.4L0 12l10.4-1.6z"/></svg><svg class="cbp-fly" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 10C9 2 1 1 2 5s3 7 8 7c-5 1-6 8-2 8s3-4 4-6c1 2 0 6 4 6s3-7-2-8c5 0 7-3 8-7s-7-3-10 5z"/></svg></div>
  <div class="cbp-title">ยังไม่มีเพลง</div>
  <input class="cbp-seek" type="range" min="0" max="1000" value="0" aria-label="ตำแหน่งเพลง">
  <div class="cbp-time"><span>0:00</span><span>0:00</span></div>
  <div class="cbp-ctl"><button data-a="shuffle" aria-label="สุ่มเพลง"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 3l5 4-5 4V8h-2l-7 11H3v-2h3l7-11h3zM3 5h4l3 4-1 2-3-4H3zM14 16h2v-3l5 4-5 4v-3h-3l-2-3 1-2z"/></svg></button><button data-a="prev" aria-label="เพลงก่อนหน้า"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4h2v16H5zM20 4v16L8 12z"/></svg></button><button data-a="play" class="cbp-play" aria-label="เล่นหรือหยุด"><svg class="i-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 3l14 9-14 9z"/></svg><svg class="i-pause" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg></button><button data-a="next" aria-label="เพลงถัดไป"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 4h2v16h-2zM4 4l12 8-12 8z"/></svg></button><button data-a="repeat" class="on" aria-label="วนซ้ำ"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h10V2l5 4-5 4V7H7v5H5V7zM17 19H7v3l-5-4 5-4v3h10v-5h2v5z"/></svg></button></div>
  <input class="cbp-vol" type="range" min="0" max="1" step="0.01" value="0.7" aria-label="ความดัง">
  <ol class="cbp-list"></ol>
  <footer><button data-a="add">เพิ่มเพลง / ZIP</button><button data-a="clear">ล้างทั้งหมด</button></footer>
  <input class="cbp-file" type="file" multiple hidden accept="audio/*,.zip,.flac,.opus">
</section>
<div class="cbp-mini"><svg class="cbp-drape" viewBox="0 0 310 24" aria-hidden="true">${chain(-6, 8, 155, 30, 316, 8, 2.5, 1)}</svg><button data-a="max" aria-label="ขยาย"><img class="cbp-img" alt="ปกเพลง"></button><div class="cbp-side"><div class="cbp-name">ยังไม่มีเพลง</div><div class="cbp-clock">0:00 / 0:00</div><div class="cbp-btns"><button data-a="prev" aria-label="เพลงก่อนหน้า"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4h2v16H5zM20 4v16L8 12z"/></svg></button><button data-a="play" class="cbp-play" aria-label="เล่นหรือหยุด"><svg class="i-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 3l14 9-14 9z"/></svg><svg class="i-pause" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg></button><button data-a="next" aria-label="เพลงถัดไป"><svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 4h2v16h-2zM4 4l12 8-12 8z"/></svg></button></div></div><div class="cbp-prog"><i></i></div></div>`;

const $ = s => root.querySelector(s);
const fmt = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
const saveList = () => store.setItem('list', list);

function render() {
  const title = list[cur]?.name.replace(/\.[^.]+$/, '') || (list.length ? 'เลือกเพลง' : 'ยังไม่มีเพลง');
  $('.cbp-title').textContent = $('.cbp-name').textContent = title;
  $('.cbp-list').replaceChildren(...list.map((t, i) => {
    const li = document.createElement('li'), b = document.createElement('button'), x = document.createElement('button');
    li.className = i === cur ? 'on' : '';
    b.textContent = t.name.replace(/\.[^.]+$/, ''); b.onclick = () => load(i);
    x.innerHTML = '<svg class="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z"/></svg>'; x.setAttribute('aria-label', 'ลบเพลง'); x.onclick = () => remove(i);
    li.append(b, x); return li;
  }));
}
function stop() {
  audio.pause(); audio.removeAttribute('src'); audio.load();
  if (url) URL.revokeObjectURL(url);
  url = null; cur = -1;
}
async function load(i, play = true) {
  stop();
  const blob = await store.getItem(list[i].id);
  if (!blob) return;
  if (lastId && lastId !== list[i].id) {
    art = (art + 1) % COVERS.length;
    root.querySelectorAll('.cbp-img').forEach(el => { el.src = COVERS[art]; });
    $('.cbp-img').animate([{ opacity: 0 }, { opacity: 1 }], 500);
  }
  lastId = list[i].id;
  cur = i; url = URL.createObjectURL(blob); audio.src = url; render();
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: $('.cbp-name').textContent });
  if (play) audio.play().catch(() => {});
}
function step(d) {
  if (!list.length) return;
  let i = (cur + d + list.length) % list.length;
  if (shuffle && list.length > 1) do { i = Math.floor(Math.random() * list.length); } while (i === cur);
  load(i);
}
async function remove(i) {
  const [t] = list.splice(i, 1);
  if (i === cur) stop(); else if (i < cur) cur--;
  await store.removeItem(t.id); await saveList(); render();
}
async function add(files) {
  for (const f of files) {
    try {
      const tracks = /\.zip$/i.test(f.name) ? await unzip(f) : isAudio(f.name) ? [{ name: f.name, blob: f }] : [];
      if (!tracks.length) toastr.warning(`ไม่พบเพลงใน ${f.name}`);
      for (const t of tracks) {
        const id = 't' + Date.now() + Math.random().toString(36).slice(2);
        await store.setItem(id, t.blob); list.push({ id, name: t.name });
      }
      await saveList(); render();
    } catch (e) { toastr.error(`เพิ่ม ${f.name} ไม่ได้: ${e.message}`); }
  }
}
const toggle = () => cur < 0 ? step(1) : audio.paused ? audio.play() : audio.pause();
const actions = {
  play: toggle, prev: () => step(-1), next: () => step(1),
  min: () => root.classList.add('mini'), max: () => root.classList.remove('mini'),
  hide: () => { root.hidden = true; },
  add: () => $('.cbp-file').click(),
  clear: async () => { if (!confirm('ลบเพลงทั้งหมด?')) return; stop(); list = []; await store.clear(); render(); },
  shuffle: b => { shuffle = !shuffle; b.classList.toggle('on', shuffle); },
  repeat: b => { repeat = { all: 'one', one: 'off', off: 'all' }[repeat]; b.classList.toggle('one', repeat === 'one'); b.classList.toggle('on', repeat !== 'off'); },
};

function init() {
  document.body.append(root);
  root.classList.add('mini');
  root.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a](b); });
  $('.cbp-file').onchange = async e => { await add([...e.target.files]); e.target.value = ''; };
  root.querySelectorAll('.cbp-img').forEach(el => { el.src = COVERS[0]; });
  $('.cbp-vol').oninput = e => { audio.volume = e.target.value; };
  audio.volume = 0.7;
  $('.cbp-seek').oninput = e => { if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration; };
  audio.ontimeupdate = () => {
    const [a, b] = $('.cbp-time').children;
    a.textContent = fmt(audio.currentTime); b.textContent = fmt(audio.duration);
    root.style.setProperty('--p', (audio.currentTime / audio.duration || 0) * 100 + '%');
    $('.cbp-clock').textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration)}`;
    $('.cbp-seek').value = audio.duration ? audio.currentTime / audio.duration * 1000 : 0;
  };
  audio.onplay = audio.onpause = () => {
    root.classList.toggle('playing', !audio.paused);
  };
  audio.onended = () => {
    if (repeat === 'one') audio.play();
    else if (repeat === 'all' || shuffle || cur < list.length - 1) step(1);
  };
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  }
  // ลากย้ายที่หัวหน้าต่างหรือชื่อเพลงในแถบย่อ
  root.addEventListener('pointerdown', e => {
    const h = e.target.closest('header, .cbp-name');
    if (!h || e.target.closest('button')) return;
    const r = root.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    h.setPointerCapture(e.pointerId);
    h.onpointermove = m => {
      root.style.left = Math.max(0, Math.min(innerWidth - root.offsetWidth, m.clientX - dx)) + 'px';
      root.style.top = Math.max(0, Math.min(innerHeight - 60, m.clientY - dy)) + 'px';
    };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
  });
  const item = document.createElement('div');
  item.className = 'list-group-item flex-container flexGap5 interactable';
  item.tabIndex = 0;
  item.innerHTML = '<div class="fa-solid fa-music extensionsMenuExtensionButton"></div>เครื่องเล่นเพลง';
  item.onclick = () => { root.hidden = !root.hidden; };
  document.getElementById('extensionsMenu')?.append(item);
  store.getItem('list').then(v => { list = v || []; render(); });
}
jQuery(init);
