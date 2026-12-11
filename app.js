'use strict';

const $ = (id) => document.getElementById(id);
const boxWorker = () => new Worker('worker.js', { type: 'module' });
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function clock(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}
function durWord(sec) {
  return sec >= 60 ? (sec / 60) + (sec === 60 ? ' minute' : ' minutes') : sec + ' seconds';
}

async function keyFrom(y) {
  const h = await crypto.subtle.digest('SHA-256', y);
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// ------------------------------------------------------------ lock

function setupLock() {
  const msg = $('msg'), btn = $('lockbtn'), log = $('locklog');
  msg.addEventListener('input', () => { $('msgcount').textContent = msg.value.length; });
  let worker;

  btn.addEventListener('click', () => {
    const text = msg.value.trim();
    if (!text) { log.textContent = '> type a message first.'; msg.focus(); return; }
    const seconds = Number(document.querySelector('input[name=dur]:checked').value);
    btn.disabled = true; msg.disabled = true;
    $('share').hidden = true;
    const lines = [];
    const say = (l) => { lines.push('> ' + l); log.textContent = lines.join('\n'); };
    worker = boxWorker();
    worker.onerror = (e) => { say('error: ' + (e.message || 'worker failed')); btn.disabled = false; msg.disabled = false; };
    worker.onmessage = async (e) => {
      const m = e.data;
      if (m.type === 'step') say(m.text + ' ...');
      else if (m.type === 'error') { say('error: ' + m.text); btn.disabled = false; msg.disabled = false; }
      else if (m.type === 'locked') {
        worker.terminate();
        say('this device does ' + fmt(m.rate) + ' squarings per second');
        say('t = ' + fmt(m.t) + ' squarings, about ' + durWord(seconds) + ' here');
        const key = await keyFrom(m.y);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)));
        say('message encrypted. the primes are thrown away. locked.');
        const frag = 'n=' + b64u(m.N) + '&x=' + b64u(m.x) + '&t=' + m.t + '&s=' + seconds + '&iv=' + b64u(iv) + '&c=' + b64u(ct);
        const url = location.href.split('#')[0] + '#' + frag;
        $('link').value = url;
        $('openhere').href = '#' + frag;
        $('share').hidden = false;
        $('copied').textContent = '';
        btn.disabled = false; msg.disabled = false;
      }
    };
    worker.postMessage({ type: 'lock', seconds });
  });

  $('copybtn').addEventListener('click', async () => {
    const link = $('link');
    try { await navigator.clipboard.writeText(link.value); }
    catch (e) { link.select(); document.execCommand('copy'); }
    $('copied').textContent = 'copied. send it to someone (or open it in a new tab).';
  });
  $('againbtn').addEventListener('click', () => {
    msg.value = ''; $('msgcount').textContent = '0';
    $('share').hidden = true; log.textContent = ''; msg.focus();
  });
}

// ------------------------------------------------------------ open

let box = null;

function parseFragment() {
  const h = location.hash.slice(1);
  if (!h) return null;
  const p = new URLSearchParams(h);
  try {
    const b = {
      N: unb64u(p.get('n')), x: unb64u(p.get('x')), t: Number(p.get('t')),
      s: Number(p.get('s')) || 0, iv: unb64u(p.get('iv')), c: unb64u(p.get('c')),
    };
    if (b.N.length !== 128 || b.x.length !== 128 || !(b.t > 0) || b.t > 2 ** 40 || b.iv.length !== 12 || !b.c.length) return 'bad';
    return b;
  } catch (e) { return 'bad'; }
}

function barWidth() {
  const el = $('bar');
  const probe = document.createElement('span');
  probe.textContent = '0000000000';
  el.appendChild(probe);
  const ch = probe.getBoundingClientRect().width / 10 || 9;
  el.removeChild(probe);
  return Math.max(10, Math.min(48, Math.floor(el.clientWidth / ch) - 7));
}

function drawBar(done, t) {
  const w = barWidth();
  const f = done / t;
  const full = Math.floor(f * w);
  $('bar').textContent = '[' + '█'.repeat(full) + '░'.repeat(w - full) + '] ' + String(Math.floor(f * 100)).padStart(3) + '%';
}

let openWorker = null;
let openingPaused = false;
let lastProgress = null;

function renderProgress(m) {
  lastProgress = m;
  const paused = openingPaused;
  const speed = paused ? 'paused' : (m.rate > 0 ? fmt(m.rate) + ' steps/sec' : 'measuring...');
  const left = paused ? 'paused' : (m.left != null && isFinite(m.left) ? clock(m.left) : '...');
  $('stats').textContent =
    'squarings done  ' + fmt(m.done) + ' / ' + fmt(m.t) +
    '\nspeed           ' + speed +
    '\ntime left       ' + left + '  (elapsed ' + clock(m.elapsed) + ')';
}

function setPauseButton(paused) {
  openingPaused = paused;
  const btn = $('pausebtn');
  btn.textContent = paused ? '[ RESUME ]' : '[ PAUSE ]';
  btn.setAttribute('aria-pressed', paused ? 'true' : 'false');
  if (lastProgress) renderProgress(lastProgress);
}

function setupOpen() {
  $('pausebtn').addEventListener('click', () => {
    if (!openWorker) return;
    setPauseButton(!openingPaused);
    openWorker.postMessage({ type: openingPaused ? 'pause' : 'resume' });
  });

  $('startbtn').addEventListener('click', () => {
    if (!box || openWorker) return;
    $('startbtn').hidden = true;
    $('grind').hidden = false;
    setPauseButton(false);
    $('pausebtn').hidden = false;
    $('pausebtn').disabled = false;
    lastProgress = null;
    drawBar(0, box.t);
    $('stats').textContent = 'squarings done  0 / ' + fmt(box.t) + '\nspeed           measuring...\ntime left       ...';
    openWorker = boxWorker();
    openWorker.onerror = (e) => fail('worker failed: ' + (e.message || ''));
    openWorker.onmessage = async (e) => {
      const m = e.data;
      if (m.type === 'progress') {
        drawBar(m.done, m.t);
        renderProgress(m);
      } else if (m.type === 'opened') {
        openWorker.terminate(); openWorker = null;
        $('pausebtn').hidden = true;
        try {
          const key = await keyFrom(m.y);
          const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.c);
          $('plain').textContent = dec.decode(pt);
          $('revealed').hidden = false;
          $('opentime').textContent = 'opened after ' + fmt(box.t) + ' squarings in ' + m.elapsed.toFixed(1) + ' s.';
          $('grind').querySelector('.why').hidden = true;
        } catch (err) {
          fail('the maths finished but the message would not decrypt. the link was probably cut short or changed.');
        }
      } else if (m.type === 'error') fail(m.text);
    };
    openWorker.postMessage({ type: 'open', N: box.N, x: box.x, t: box.t });
  });
}

function fail(text) {
  const el = $('openerr');
  el.textContent = '! ' + text;
  el.hidden = false;
  $('pausebtn').disabled = true;
}

// ------------------------------------------------------------ routing

function route() {
  if (openWorker) { openWorker.terminate(); openWorker = null; }
  openingPaused = false;
  lastProgress = null;
  const pauseBtn = $('pausebtn');
  pauseBtn.hidden = false;
  pauseBtn.disabled = false;
  pauseBtn.textContent = '[ PAUSE ]';
  pauseBtn.setAttribute('aria-pressed', 'false');
  const b = parseFragment();
  $('lock').hidden = !!b;
  $('open').hidden = !b;
  if (!b) return;
  window.scrollTo(0, 0);
  $('grind').hidden = true;
  $('revealed').hidden = true;
  $('openerr').hidden = true;
  $('grind').querySelector('.why').hidden = false;
  if (b === 'bad') {
    box = null;
    $('openintro').textContent = 'This link looks broken or cut short, so there is nothing to open.';
    $('startbtn').hidden = true;
    return;
  }
  box = b;
  $('startbtn').hidden = false;
  $('openintro').textContent = 'Someone locked a message in here. Opening it takes ' + fmt(b.t) +
    ' squarings in a row' + (b.s ? ', about ' + durWord(b.s) + ' on the device that locked it' : '') +
    '. Keep this tab open while it works.';
}

setupLock();
setupOpen();
window.addEventListener('hashchange', route);
route();
