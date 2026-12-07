import * as db from './db.js';
import { readTags } from './id3.js';

const $ = sel => document.querySelector(sel);
const audio = $('#audio');

const state = {
  tracks: [],            // all tracks, metadata + blobs
  urls: new Map(),       // id -> { audio, art }
  filter: 'all',
  sort: localStorage.getItem('sort') || 'added',
  query: '',
  queue: [],             // ids in play order
  baseQueue: [],         // ids before shuffling
  qIndex: -1,
  shuffle: false,
  repeat: 'off',         // off | all | one
  sleepTimer: null,      // { until: ms } or { endOfSong: true }
  seeking: false,
};

/* ---------- Helpers ---------- */

const fmt = s => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const hash = str => [...str].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const byId = id => state.tracks.find(t => t.id === id);
const current = () => byId(state.queue[state.qIndex]);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/* ---------- Festive default artwork ---------- */

const PALETTES = [
  { bg: ['#9e2f2c', '#5a1717'], orb: '#e7b75f', glint: '#fff3d1' },   // cranberry + gold
  { bg: ['#2f6b47', '#12301f'], orb: '#c8423c', glint: '#ffd6cf' },   // pine + red
  { bg: ['#7a4b2a', '#3b2212'], orb: '#2f8a5a', glint: '#d9ffe8' },   // cocoa + green
  { bg: ['#2b3d6b', '#121b33'], orb: '#e7b75f', glint: '#fff3d1' },   // midnight + gold
  { bg: ['#5b2a4f', '#2a1024'], orb: '#f2cf7c', glint: '#fff' },      // plum + champagne
];
const artCache = new Map();
function defaultArt(seed) {
  const i = hash(seed || 'x') % PALETTES.length;
  if (artCache.has(i)) return artCache.get(i);
  const p = PALETTES[i], S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, S, S);
  bg.addColorStop(0, p.bg[0]); bg.addColorStop(1, p.bg[1]);
  g.fillStyle = bg; g.fillRect(0, 0, S, S);
  // soft snow dots
  g.fillStyle = 'rgba(255,255,255,0.18)';
  for (let k = 0; k < 40; k++) {
    const x = (hash('x' + k + i) % S), y = (hash('y' + k + i) % S), r = 1.5 + (k % 4);
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // hanging string
  g.strokeStyle = 'rgba(247,238,220,.6)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, 150); g.stroke();
  // ornament cap
  const cap = g.createLinearGradient(0, 150, 0, 190);
  cap.addColorStop(0, '#f2cf7c'); cap.addColorStop(1, '#a87a2e');
  g.fillStyle = cap; g.fillRect(S / 2 - 28, 150, 56, 38);
  // ornament ball
  const cx = S / 2, cy = 300, r = 125;
  const orb = g.createRadialGradient(cx - 45, cy - 50, 10, cx, cy, r);
  orb.addColorStop(0, p.glint); orb.addColorStop(0.18, p.orb); orb.addColorStop(1, shade(p.orb, -0.45));
  g.fillStyle = orb; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  // band + music note
  g.save(); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip();
  g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(cx - r, cy - 18, r * 2, 36);
  g.restore();
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.font = 'bold 120px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('♪', cx + 4, cy + 6);
  const url = c.toDataURL('image/png');
  artCache.set(i, url);
  return url;
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.max(0, Math.min(255, Math.round(v + v * amt)));
  return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map(v => v.toString(16).padStart(2, '0')).join('');
}
const artFor = t => (t && state.urls.get(t.id)?.art) || defaultArt(t ? t.title + t.artist : '');

/* ---------- Library ---------- */

function registerUrls(t) {
  if (state.urls.has(t.id)) return;
  state.urls.set(t.id, {
    audio: URL.createObjectURL(t.blob),
    art: t.art ? URL.createObjectURL(t.art) : null,
  });
}

function visibleTracks() {
  const q = state.query.trim().toLowerCase();
  let list = state.tracks.filter(t =>
    (state.filter !== 'fav' || t.fav) &&
    (!q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)));
  const cmp = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  if (state.sort === 'title') list.sort((a, b) => cmp(a.title, b.title));
  else if (state.sort === 'artist') list.sort((a, b) => cmp(a.artist || '~', b.artist || '~') || cmp(a.title, b.title));
  else list.sort((a, b) => b.addedAt - a.addedAt);
  return list;
}

function renderList() {
  const list = visibleTracks();
  const ul = $('#tracks');
  const cur = current();
  ul.innerHTML = list.map(t => `
    <li class="track ${cur && cur.id === t.id ? 'playing' : ''}" data-id="${t.id}">
      <span class="thumb"><img src="${artFor(t)}" alt="" loading="lazy">${cur && cur.id === t.id ? '<span class="eq"><i></i><i></i><i></i></span>' : ''}</span>
      <span class="track-text">
        <div class="track-title">${esc(t.title)}</div>
        <div class="track-sub">${t.fav ? '<span class="fav">♥</span>' : ''}${esc(t.artist || 'Unknown artist')}${t.album ? ' · ' + esc(t.album) : ''}</div>
      </span>
      <span class="track-dur">${t.duration ? fmt(t.duration) : ''}</span>
      <button class="more" data-more="${t.id}" aria-label="More for ${esc(t.title)}">
        <svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
      </button>
    </li>`).join('');

  const n = list.length;
  $('#count').textContent = state.filter === 'fav' || state.query
    ? `${n} of ${state.tracks.length} songs`
    : `${n} song${n === 1 ? '' : 's'}`;
  const none = state.tracks.length === 0;
  $('#empty').hidden = !none;
  document.querySelector('.list-head').style.visibility = none ? 'hidden' : '';
  $('#installHint').hidden = !(none && isIOS() && !isStandalone());
  document.body.classList.toggle('paused', audio.paused);
}

async function loadLibrary() {
  try {
    state.tracks = await db.getAll();
  } catch (e) {
    console.error(e);
    toast('Could not open your music library');
    state.tracks = [];
  }
  state.tracks.forEach(registerUrls);
  renderList();
}

function getDuration(url) {
  return new Promise(resolve => {
    const a = new Audio();
    const done = d => { a.removeAttribute('src'); a.load(); resolve(d); };
    const timer = setTimeout(() => done(0), 8000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(timer); done(isFinite(a.duration) ? a.duration : 0); };
    a.onerror = () => { clearTimeout(timer); done(0); };
    a.src = url;
  });
}

async function importFiles(fileList) {
  const files = [...fileList].filter(f => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(f.name));
  if (!files.length) return toast('No audio files found');
  let added = 0, skipped = 0;
  for (const [i, file] of files.entries()) {
    toast(`🎁 Wrapping ${i + 1} of ${files.length}…`, 60000);
    if (state.tracks.some(t => t.fileName === file.name && t.size === file.size)) { skipped++; continue; }
    const tags = await readTags(file);
    const blob = new Blob([file], { type: file.type || 'audio/mpeg' });
    const track = {
      id: uid(), title: tags.title, artist: tags.artist, album: tags.album, art: tags.art,
      blob, fileName: file.name, size: file.size, addedAt: Date.now() + i, fav: false, duration: 0,
    };
    registerUrls(track);
    track.duration = await getDuration(state.urls.get(track.id).audio);
    try {
      await db.put(track);
      state.tracks.push(track);
      added++;
    } catch (e) {
      console.error(e);
      URL.revokeObjectURL(state.urls.get(track.id).audio);
      state.urls.delete(track.id);
      toast('Out of storage space — some songs were not added', 4000);
      break;
    }
  }
  renderList();
  toast(added ? `🎄 Added ${added} song${added === 1 ? '' : 's'}${skipped ? ` (${skipped} already here)` : ''}` : 'Those songs are already in your library');
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

async function deleteTrack(id) {
  const t = byId(id);
  if (!t) return;
  const wasCurrent = current()?.id === id;
  await db.remove(id);
  state.tracks = state.tracks.filter(x => x.id !== id);
  const qi = state.queue.indexOf(id);
  if (qi !== -1) {
    state.queue.splice(qi, 1);
    if (qi < state.qIndex) state.qIndex--;
  }
  state.baseQueue = state.baseQueue.filter(x => x !== id);
  if (wasCurrent) {
    audio.pause();
    if (state.queue.length) loadIndex(Math.min(state.qIndex, state.queue.length - 1), false);
    else { state.qIndex = -1; audio.removeAttribute('src'); closePlayer(); updateNowPlaying(); }
  }
  const u = state.urls.get(id);
  if (u) { URL.revokeObjectURL(u.audio); u.art && URL.revokeObjectURL(u.art); state.urls.delete(id); }
  renderList();
  saveSession();
  toast(`Removed “${t.title}”`);
}

async function toggleFav(id) {
  const t = byId(id);
  if (!t) return;
  t.fav = !t.fav;
  await db.put(t);
  renderList();
  updateNowPlaying();
  toast(t.fav ? '♥ Added to Favorites' : 'Removed from Favorites');
}

/* ---------- Playback ---------- */

function playList(ids, startIndex = 0, shuffle = state.shuffle) {
  if (!ids.length) return;
  state.baseQueue = ids.slice();
  state.shuffle = shuffle;
  if (shuffle) {
    const first = ids[startIndex];
    const rest = ids.filter((_, i) => i !== startIndex);
    shuffleInPlace(rest);
    state.queue = [first, ...rest];
    loadIndex(0, true);
  } else {
    state.queue = ids.slice();
    loadIndex(startIndex, true);
  }
  updateModes();
}

function shuffleInPlace(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function loadIndex(i, autoplay) {
  if (i < 0 || i >= state.queue.length) return;
  state.qIndex = i;
  const t = current();
  if (!t) return;
  audio.src = state.urls.get(t.id).audio;
  if (autoplay) audio.play().catch(err => console.warn('play blocked', err));
  updateNowPlaying();
  renderList();
  saveSession();
}

function togglePlay() {
  if (!current()) {
    const list = visibleTracks();
    if (list.length) playList(list.map(t => t.id), 0);
    return;
  }
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (auto && state.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  let i = state.qIndex + 1;
  if (i >= state.queue.length) {
    if (state.repeat === 'off' && auto) { audio.pause(); audio.currentTime = 0; return; }
    if (state.shuffle) { // reshuffle for the next lap
      state.queue = shuffleInPlace(state.baseQueue.slice());
    }
    i = 0;
  }
  loadIndex(i, true);
}

function prev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 3 || state.qIndex === 0) { audio.currentTime = 0; return; }
  loadIndex(state.qIndex - 1, true);
}

function setShuffle(on) {
  const cur = state.queue[state.qIndex];
  state.shuffle = on;
  if (!state.queue.length) return updateModes();
  if (on) {
    const rest = shuffleInPlace(state.baseQueue.filter(id => id !== cur));
    state.queue = [cur, ...rest];
    state.qIndex = 0;
  } else {
    state.queue = state.baseQueue.slice();
    state.qIndex = Math.max(0, state.queue.indexOf(cur));
  }
  updateModes();
  saveSession();
  toast(on ? '🔀 Shuffle on' : 'Shuffle off', 1200);
}

function cycleRepeat() {
  state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat];
  updateModes();
  saveSession();
  toast({ off: 'Repeat off', all: '🔁 Repeat all', one: '🔂 Repeat this song' }[state.repeat], 1200);
}

function updateModes() {
  $('#shuffleBtn').setAttribute('aria-pressed', String(state.shuffle));
  const rb = $('#repeatBtn');
  rb.dataset.mode = state.repeat;
  rb.setAttribute('aria-label', `Repeat: ${state.repeat}`);
}

function updateNowPlaying() {
  const t = current();
  $('#mini').hidden = !t;
  if (!t) return;
  const art = artFor(t);
  $('#miniArt').src = art;
  $('#bigArt').src = art;
  $('#playerBg').style.backgroundImage = `url("${art}")`;
  $('#miniTitle').textContent = t.title;
  $('#miniArtist').textContent = t.artist || 'Unknown artist';
  $('#pTitle').textContent = t.title;
  $('#pArtist').textContent = [t.artist || 'Unknown artist', t.album].filter(Boolean).join(' — ');
  $('#favBtn').setAttribute('aria-pressed', String(!!t.fav));
  document.title = `${t.title} · Mistletunes`;

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist || 'Unknown artist',
      album: t.album || 'Mistletunes',
      artwork: [{ src: art, sizes: '512x512', type: t.art?.type || 'image/png' }],
    });
  }
}

function updateProgress() {
  const d = audio.duration, c = audio.currentTime;
  const p = d ? (c / d) * 100 : 0;
  $('#miniBar').style.width = p + '%';
  if (!state.seeking) {
    const seek = $('#seek');
    seek.value = d ? Math.round((c / d) * 1000) : 0;
    seek.style.setProperty('--p', p + '%');
    $('#tCur').textContent = fmt(c);
    $('#tLeft').textContent = '-' + fmt((d || 0) - c);
  }
}

let posTick = 0;
function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  const d = audio.duration;
  if (!isFinite(d) || d <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration: d, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, d) });
  } catch {}
}

/* ---------- Session persistence ---------- */

function saveSession() {
  localStorage.setItem('session', JSON.stringify({
    queue: state.queue, baseQueue: state.baseQueue, qIndex: state.qIndex,
    shuffle: state.shuffle, repeat: state.repeat, time: audio.currentTime || 0,
  }));
}

function restoreSession() {
  try {
    const s = JSON.parse(localStorage.getItem('session') || 'null');
    if (!s) return;
    const ok = id => state.tracks.some(t => t.id === id);
    const curId = s.queue?.[s.qIndex];
    state.queue = (s.queue || []).filter(ok);
    state.baseQueue = (s.baseQueue || s.queue || []).filter(ok);
    state.shuffle = !!s.shuffle;
    state.repeat = ['off', 'all', 'one'].includes(s.repeat) ? s.repeat : 'off';
    updateModes();
    const idx = state.queue.indexOf(curId);
    if (idx !== -1) {
      loadIndex(idx, false);
      const seekTo = s.time || 0;
      audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(seekTo, audio.duration || 0); updateProgress(); }, { once: true });
    }
  } catch (e) { console.warn(e); }
}

/* ---------- Sleep timer ---------- */

let sleepInterval;
function setSleep(option) {
  clearInterval(sleepInterval);
  state.sleepTimer = null;
  if (option === 'song') state.sleepTimer = { endOfSong: true };
  else if (option) {
    state.sleepTimer = { until: Date.now() + option * 60000 };
    sleepInterval = setInterval(checkSleep, 1000);
  }
  updateSleepLabel();
  toast(option ? '🌙 Sleep timer set' : 'Sleep timer off', 1400);
}
function checkSleep() {
  const s = state.sleepTimer;
  if (!s?.until) return;
  if (Date.now() >= s.until) {
    fadeOutAndPause();
    clearInterval(sleepInterval);
    state.sleepTimer = null;
  }
  updateSleepLabel();
}
function fadeOutAndPause() {
  // iOS ignores audio.volume, so on iPhone this simply pauses.
  const start = audio.volume;
  let k = 0;
  const iv = setInterval(() => {
    k++;
    audio.volume = Math.max(0, start * (1 - k / 20));
    if (k >= 20) { clearInterval(iv); audio.pause(); audio.volume = start; toast('🌙 Sweet dreams'); }
  }, 100);
}
function updateSleepLabel() {
  const s = state.sleepTimer, label = $('#timerLabel'), btn = $('#timerBtn');
  btn.classList.toggle('on', !!s);
  if (!s) label.textContent = 'Sleep timer';
  else if (s.endOfSong) label.textContent = 'End of song';
  else label.textContent = fmt(Math.max(0, (s.until - Date.now()) / 1000));
}

/* ---------- Sheets ---------- */

function openSheet(title, sub, items) {
  $('#sheetTitle').textContent = title;
  $('#sheetSub').textContent = sub || '';
  const body = $('#sheetBody');
  body.innerHTML = '';
  for (const it of items) {
    const b = document.createElement('button');
    b.className = it.cls || '';
    b.innerHTML = it.html || esc(it.label);
    b.onclick = () => { closeSheet(); it.action(); };
    body.appendChild(b);
  }
  $('#sheet').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; }

function trackSheet(id) {
  const t = byId(id);
  if (!t) return;
  const items = [
    { label: '▶︎  Play', action: () => { const ids = visibleTracks().map(x => x.id); playList(ids, Math.max(0, ids.indexOf(id)), false); } },
  ];
  if (current() && current().id !== id) {
    items.push({ label: '⤵︎  Play next', action: () => {
      const insertAt = state.qIndex + 1;
      state.queue = state.queue.filter(x => x !== id);
      state.queue.splice(Math.min(insertAt, state.queue.length), 0, id);
      if (!state.baseQueue.includes(id)) state.baseQueue.push(id);
      state.qIndex = state.queue.indexOf(current().id);
      saveSession();
      toast('Playing next');
    } });
  }
  items.push({ label: t.fav ? '♡  Remove from Favorites' : '♥  Add to Favorites', action: () => toggleFav(id) });
  items.push({ label: '🗑  Delete from iPhone', cls: 'danger', action: () => {
    openSheet(`Delete “${t.title}”?`, 'This removes the song from Mistletunes on this device.', [
      { label: 'Delete song', cls: 'danger', action: () => deleteTrack(id) },
    ]);
  } });
  openSheet(t.title, t.artist || 'Unknown artist', items);
}

function queueSheet() {
  if (!state.queue.length) return;
  const items = state.queue.map((id, i) => {
    const t = byId(id);
    return {
      cls: i === state.qIndex ? 'current' : '',
      html: `<span class="q-title">${i === state.qIndex ? '♪ ' : ''}${esc(t?.title || '')}</span><span class="q-sub">${esc(t?.artist || '')}</span>`,
      action: () => loadIndex(i, true),
    };
  });
  const after = state.queue.length - state.qIndex - 1;
  openSheet('Up next', `${after} more song${after === 1 ? '' : 's'}`, items);
  const cur = $('#sheetBody .current');
  cur && cur.scrollIntoView({ block: 'center' });
}

function sleepSheet() {
  const opts = [
    { label: '15 minutes', v: 15 }, { label: '30 minutes', v: 30 },
    { label: '45 minutes', v: 45 }, { label: '1 hour', v: 60 }, { label: 'End of this song', v: 'song' },
  ].map(o => ({ label: o.label, action: () => setSleep(o.v) }));
  if (state.sleepTimer) opts.push({ label: 'Turn off timer', cls: 'danger', action: () => setSleep(null) });
  openSheet('Sleep timer', 'Drift off by the fire 🔥', opts);
}

/* ---------- Player sheet ---------- */

function openPlayer() {
  if (!current()) return;
  $('#player').classList.add('open');
  $('#player').setAttribute('aria-hidden', 'false');
}
function closePlayer() {
  $('#player').classList.remove('open');
  $('#player').setAttribute('aria-hidden', 'true');
}

// Swipe down to close the player.
(() => {
  const el = $('#player');
  let y0 = null, dy = 0;
  el.addEventListener('touchstart', e => {
    if (e.target.closest('input, .controls')) return;
    y0 = e.touches[0].clientY; dy = 0;
    el.style.transition = 'none';
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    el.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  el.addEventListener('touchend', () => {
    if (y0 === null) return;
    el.style.transition = '';
    el.style.transform = '';
    if (dy > 120) closePlayer();
    y0 = null;
  });
})();

/* ---------- Snow ---------- */

const snow = (() => {
  const c = $('#snow'), g = c.getContext('2d');
  let flakes = [], raf = null, w = 0, h = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth; h = innerHeight;
    c.width = w * dpr; c.height = h * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(70, (w * h) / 9000));
    flakes = Array.from({ length: n }, () => make(true));
  }
  function make(anywhere) {
    const r = Math.random() * 2.2 + 0.8;
    return { x: Math.random() * w, y: anywhere ? Math.random() * h : -10, r, vy: r * 0.25 + 0.2, sway: Math.random() * Math.PI * 2, a: Math.random() * 0.5 + 0.35 };
  }
  function frame() {
    g.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.y += f.vy; f.sway += 0.01; f.x += Math.sin(f.sway) * 0.3;
      if (f.y > h + 10) Object.assign(f, make(false));
      g.globalAlpha = f.a;
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(f.x, f.y, f.r, 0, Math.PI * 2); g.fill();
    }
    raf = requestAnimationFrame(frame);
  }
  const start = () => { if (!raf && !reduced) { c.style.display = ''; raf = requestAnimationFrame(frame); } };
  const stop = () => { cancelAnimationFrame(raf); raf = null; g.clearRect(0, 0, w, h); c.style.display = 'none'; };
  addEventListener('resize', resize);
  resize();
  return { start, stop, isOn: () => !!raf };
})();

function setSnow(on) {
  on ? snow.start() : snow.stop();
  $('#snowToggle').setAttribute('aria-pressed', String(on));
  localStorage.setItem('snow', on ? '1' : '0');
}

/* ---------- Greeting ---------- */

function greeting() {
  const now = new Date();
  const xmas = new Date(now.getFullYear(), 11, 25);
  const days = Math.ceil((xmas - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  let text = 'Merry & bright';
  if (days === 0) text = 'Merry Christmas! 🎄';
  else if (days === 1) text = 'Christmas Eve ✨';
  else if (days > 1 && days <= 31) text = `${days} sleeps till Christmas`;
  else if (now.getMonth() === 11 && now.getDate() === 31) text = 'Happy New Year’s Eve';
  $('#greeting').textContent = text;
}

/* ---------- Platform ---------- */

const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;

/* ---------- Wire up ---------- */

for (const id of ['#fileInput', '#fileInputEmpty']) {
  $(id).addEventListener('change', e => { importFiles(e.target.files); e.target.value = ''; });
}

$('#tracks').addEventListener('click', e => {
  const more = e.target.closest('[data-more]');
  if (more) { e.stopPropagation(); return trackSheet(more.dataset.more); }
  const li = e.target.closest('.track');
  if (!li) return;
  const id = li.dataset.id;
  if (current()?.id === id) { if (audio.paused) audio.play(); openPlayer(); return; }
  const ids = visibleTracks().map(t => t.id);
  playList(ids, ids.indexOf(id), state.shuffle);
});

// Long-press a song for options.
(() => {
  let t;
  $('#tracks').addEventListener('touchstart', e => {
    const li = e.target.closest('.track');
    if (!li) return;
    t = setTimeout(() => { navigator.vibrate?.(10); trackSheet(li.dataset.id); }, 550);
  }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach(ev => $('#tracks').addEventListener(ev, () => clearTimeout(t), { passive: true }));
  $('#tracks').addEventListener('contextmenu', e => {
    const li = e.target.closest('.track');
    if (li) { e.preventDefault(); trackSheet(li.dataset.id); }
  });
})();

$('#search').addEventListener('input', e => { state.query = e.target.value; renderList(); });
document.querySelectorAll('.chip[data-filter]').forEach(ch => ch.addEventListener('click', () => {
  document.querySelectorAll('.chip[data-filter]').forEach(c => c.classList.toggle('active', c === ch));
  state.filter = ch.dataset.filter;
  renderList();
}));
$('#sort').value = state.sort;
$('#sort').addEventListener('change', e => { state.sort = e.target.value; localStorage.setItem('sort', state.sort); renderList(); });

$('#playAll').addEventListener('click', () => playList(visibleTracks().map(t => t.id), 0, false));
$('#shuffleAll').addEventListener('click', () => {
  const ids = visibleTracks().map(t => t.id);
  playList(ids, Math.floor(Math.random() * ids.length), true);
});

$('#mini').addEventListener('click', e => {
  if (e.target.closest('#miniPlay')) return togglePlay();
  if (e.target.closest('#miniNext')) return next();
  openPlayer();
});
$('#closePlayer').addEventListener('click', closePlayer);
$('#playBtn').addEventListener('click', togglePlay);
$('#nextBtn').addEventListener('click', () => next());
$('#prevBtn').addEventListener('click', prev);
$('#shuffleBtn').addEventListener('click', () => setShuffle(!state.shuffle));
$('#repeatBtn').addEventListener('click', cycleRepeat);
$('#favBtn').addEventListener('click', () => current() && toggleFav(current().id));
$('#playerMore').addEventListener('click', () => current() && trackSheet(current().id));
$('#queueBtn').addEventListener('click', queueSheet);
$('#timerBtn').addEventListener('click', sleepSheet);
$('#snowToggle').addEventListener('click', () => setSnow(!snow.isOn()));
$('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

const seek = $('#seek');
seek.addEventListener('input', () => {
  state.seeking = true;
  const d = audio.duration || 0, c = (seek.value / 1000) * d;
  seek.style.setProperty('--p', seek.value / 10 + '%');
  $('#tCur').textContent = fmt(c);
  $('#tLeft').textContent = '-' + fmt(d - c);
});
seek.addEventListener('change', () => {
  if (audio.duration) audio.currentTime = (seek.value / 1000) * audio.duration;
  state.seeking = false;
});

audio.addEventListener('play', () => { document.body.classList.add('is-playing'); renderList(); });
audio.addEventListener('pause', () => { document.body.classList.remove('is-playing'); renderList(); saveSession(); });
audio.addEventListener('timeupdate', () => {
  updateProgress();
  if (++posTick % 8 === 0) { updatePositionState(); saveSession(); }
});
audio.addEventListener('loadedmetadata', () => {
  updateProgress(); updatePositionState();
  const t = current();
  if (t && !t.duration && isFinite(audio.duration)) { t.duration = audio.duration; db.put(t); renderList(); }
});
audio.addEventListener('ended', () => {
  if (state.sleepTimer?.endOfSong) { state.sleepTimer = null; updateSleepLabel(); toast('🌙 Sweet dreams'); return; }
  next(true);
});
audio.addEventListener('error', () => {
  if (!audio.getAttribute('src')) return;
  toast('This song can’t be played — skipping');
  setTimeout(() => next(true), 800);
});

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch {} };
  set('play', () => audio.play());
  set('pause', () => audio.pause());
  set('previoustrack', prev);
  set('nexttrack', () => next());
  set('seekto', d => { audio.currentTime = d.seekTime; updatePositionState(); });
  set('seekbackward', d => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
  set('seekforward', d => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10)); });
}

document.addEventListener('keydown', e => {
  if (e.target.matches('input[type=search]')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowRight') next();
  else if (e.code === 'ArrowLeft') prev();
  else if (e.code === 'Escape') { closeSheet(); closePlayer(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { saveSession(); snow.stop(); }
  else if (localStorage.getItem('snow') !== '0') snow.start();
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

greeting();
setSnow(localStorage.getItem('snow') !== '0');
updateModes();
loadLibrary().then(restoreSession);
