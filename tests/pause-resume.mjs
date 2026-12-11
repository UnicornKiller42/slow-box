// Pause keeps the squaring chain in memory. Resume continues it.
// Repeated pauses must not redo finished squarings or drop the message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createOpening } from '../opening.js';
import { createOpenSession, statsText, pausedCaption } from '../open-ui.js';

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function queueHarness({ t, chunk, step, finish }) {
  const posts = [];
  const q = [];
  let time = 0;
  const opening = createOpening({
    t,
    chunk,
    step(n) {
      step(n);
      time += 40;
    },
    finish,
    now: () => time,
    post: (m) => posts.push({ ...m }),
    schedule: (fn) => q.push(fn),
  });
  return {
    opening,
    posts,
    flush(n) {
      for (let i = 0; i < n; i++) {
        if (!q.length) throw new Error('expected scheduled work');
        q.shift()();
      }
    },
    flushAll() {
      let guard = 0;
      while (q.length) {
        q.shift()();
        if (++guard > 100000) throw new Error('runaway schedule');
      }
    },
    bump(ms) { time += ms; },
  };
}

test('uninterrupted opening squares t times once and keeps the result', () => {
  const steps = [];
  let finishes = 0;
  const posts = [];
  let time = 0;
  const opening = createOpening({
    t: 12000,
    step(n) { steps.push(n); time += 40; },
    finish() { finishes += 1; return 'chain-result'; },
    now: () => time,
    post: (m) => posts.push(m),
    schedule: (fn) => fn(),
  });
  opening.start();
  opening.start();
  assert.equal(sum(steps), 12000);
  assert.equal(finishes, 1);
  assert.equal(posts.filter((p) => p.type === 'paused').length, 0);
  const opened = posts.filter((p) => p.type === 'opened');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].y, 'chain-result');
  assert.equal(opened[0].done, 12000);
});

test('repeated pause and resume continues without repeating squarings', () => {
  const steps = [];
  let finishes = 0;
  const h = queueHarness({
    t: 5000,
    chunk: 1000,
    step(n) { steps.push(n); },
    finish() { finishes += 1; return 'kept'; },
  });
  h.opening.start();
  assert.equal(sum(steps), 1000);
  h.flush(1);
  assert.equal(sum(steps), 2000);

  assert.equal(h.opening.pause(), true);
  h.flush(1);
  assert.equal(sum(steps), 2000);
  assert.equal(finishes, 0);
  assert.equal(h.posts.at(-1).type, 'paused');
  assert.equal(h.posts.at(-1).done, 2000);
  const elapsedAtPause = h.posts.at(-1).elapsed;

  h.bump(5000);
  assert.equal(h.opening.resume(), true);
  assert.equal(h.posts.at(-1).type, 'progress');
  assert.equal(h.posts.at(-1).done, 2000);
  assert.equal(h.posts.at(-1).elapsed, elapsedAtPause);

  h.flush(1);
  assert.equal(sum(steps), 3000);
  assert.equal(h.opening.pause(), true);
  h.flush(1);
  assert.equal(sum(steps), 3000);
  assert.equal(h.posts.at(-1).type, 'paused');
  assert.equal(h.posts.at(-1).done, 3000);

  h.bump(9000);
  assert.equal(h.opening.resume(), true);
  h.flushAll();

  assert.deepEqual(steps, [1000, 1000, 1000, 1000, 1000]);
  assert.equal(finishes, 1);
  const opened = h.posts.filter((p) => p.type === 'opened');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].y, 'kept');
  assert.equal(opened[0].done, 5000);
  assert.ok(Math.abs(opened[0].elapsed - 0.2) < 1e-9);
  assert.equal(h.opening.pause(), false);
  assert.equal(h.opening.resume(), false);
});

test('pause before start does nothing', () => {
  const posts = [];
  const opening = createOpening({
    t: 1000,
    step() { throw new Error('should not step'); },
    finish() { throw new Error('should not finish'); },
    now: () => 0,
    post: (m) => posts.push(m),
    schedule: (fn) => fn(),
  });
  assert.equal(opening.pause(), false);
  assert.equal(opening.resume(), false);
  assert.equal(posts.length, 0);
});

test('a squaring error stops the chain', () => {
  const posts = [];
  const q = [];
  let calls = 0;
  const opening = createOpening({
    t: 5000,
    chunk: 1000,
    step() {
      calls += 1;
      if (calls === 2) throw new Error('boom');
    },
    finish() { throw new Error('should not finish'); },
    now: () => 0,
    post: (m) => posts.push(m),
    schedule: (fn) => q.push(fn),
  });
  opening.start();
  assert.equal(calls, 1);
  q.shift()();
  assert.equal(posts.at(-1).type, 'error');
  assert.match(posts.at(-1).text, /boom/);
  const stopped = calls;
  opening.pause();
  opening.resume();
  while (q.length) q.shift()();
  assert.equal(calls, stopped);
  assert.equal(posts.some((p) => p.type === 'opened'), false);
});

test('paused progress stays visible and the message is kept', () => {
  const paused = statsText({ done: 2000, t: 8000, elapsed: 1.2, paused: true });
  assert.match(paused, /2,000/);
  assert.match(paused, /8,000/);
  assert.match(paused, /paused/);
  assert.equal(paused.includes('per second'), false);
  const caption = pausedCaption(2000, 8000);
  assert.match(caption, /25%/);
  assert.match(caption, /memory/);
  assert.equal(/secret/i.test(caption + paused), false);

  const live = statsText({ done: 2000, t: 8000, elapsed: 1, paused: false });
  assert.match(live, /per second/);
  assert.match(live, /2,000/);

  const box = {
    t: 4000,
    c: Uint8Array.from([9, 8, 7]),
    iv: Uint8Array.from([1, 2, 3]),
    label: 'hello from the box',
  };
  const session = createOpenSession(box);
  assert.equal(session.start(), true);
  assert.equal(session.start(), false);
  session.onWorker({ type: 'progress', done: 1000, t: 4000, elapsed: 0.2 });
  session.onWorker({ type: 'paused', done: 1000, t: 4000, elapsed: 0.2 });
  assert.equal(session.phase, 'paused');
  assert.equal(session.last.done, 1000);
  assert.equal(session.last.paused, true);
  assert.equal(session.box, box);
  session.onWorker({ type: 'progress', done: 2000, t: 4000, elapsed: 0.4 });
  session.onWorker({ type: 'paused', done: 3000, t: 4000, elapsed: 0.5 });
  session.onWorker({ type: 'progress', done: 4000, t: 4000, elapsed: 0.8 });
  session.onWorker({ type: 'opened', plain: box.label, elapsed: 0.8, done: 4000, t: 4000 });
  assert.equal(session.phase, 'opened');
  assert.equal(session.plain, 'hello from the box');
  assert.equal(session.box, box);
  assert.deepEqual(session.box.c, Uint8Array.from([9, 8, 7]));
});

test('page and worker expose pause and resume', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="pausebtn"/);
  assert.match(html, /\[ PAUSE \]/);
  assert.match(html, /id="resumebtn"/);
  assert.match(html, /\[ RESUME \]/);
  assert.match(html, /type="module"/);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /createOpenSession/);
  assert.match(app, /statsText/);
  assert.match(app, /pausedCaption/);
  assert.match(app, /type: 'pause'/);
  assert.match(app, /type: 'resume'/);
  const worker = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(worker, /createOpening/);
  assert.match(worker, /type === 'pause'/);
  assert.match(worker, /type === 'resume'/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /don't lock real secrets/);
});

test('new copy does not claim real-secret safety', () => {
  const bad = /safe for real secrets|cryptographically secure|military[- ]grade|unbreakable/i;
  for (const f of ['opening.js', 'open-ui.js', 'app.js', 'worker.js', 'index.html', 'README.md']) {
    const text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.equal(bad.test(text), false, f);
  }
});

const wasmBytes = readFileSync(new URL('../slowbox.wasm', import.meta.url));
let mem;
const { instance } = await WebAssembly.instantiate(wasmBytes, {
  env: { random_fill: (p, n) => webcrypto.getRandomValues(new Uint8Array(mem.buffer, p, n)) },
});
const w = instance.exports;
mem = w.memory;
const L = w.buf_limbs();
const BYTES = 128;

function put(i, bytes) {
  const a = new Uint32Array(mem.buffer, w.buf(i), L);
  a.fill(0);
  const n = bytes.length;
  for (let k = 0; k < n; k++) {
    const pos = n - 1 - k;
    a[pos >> 2] |= bytes[k] << ((pos & 3) * 8);
  }
}
function get(i, nbytes) {
  const a = new Uint32Array(mem.buffer, w.buf(i), L);
  const out = new Uint8Array(nbytes);
  for (let k = 0; k < nbytes; k++) {
    const pos = nbytes - 1 - k;
    out[k] = (a[pos >> 2] >>> ((pos & 3) * 8)) & 255;
  }
  return out;
}
function beToBig(bytes) {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}
function squareTimes(x, t, m) {
  let y = x % m;
  for (let i = 0; i < t; i++) y = (y * y) % m;
  return y;
}

test('wasm pause and resume match one uninterrupted chain and keep the message', async () => {
  const t = 5000;
  const Nbytes = new Uint8Array(BYTES);
  const xbytes = new Uint8Array(BYTES);
  webcrypto.getRandomValues(Nbytes);
  webcrypto.getRandomValues(xbytes);
  Nbytes[0] |= 0x80;
  Nbytes[BYTES - 1] |= 1;
  xbytes[0] = 0;
  const message = 'kept through pause and resume';
  const expected = squareTimes(beToBig(xbytes), t, beToBig(Nbytes));

  const steps = [];
  let finishes = 0;
  const h = queueHarness({
    t,
    chunk: 1000,
    step(n) { w.sq_run(n); steps.push(n); },
    finish() {
      finishes += 1;
      w.sq_result(5);
      return get(5, BYTES);
    },
  });
  put(3, Nbytes);
  put(2, xbytes);
  w.sq_setup(3, 32, 2);
  h.opening.start();
  h.flush(1);
  assert.equal(h.opening.pause(), true);
  h.flush(1);
  assert.equal(sum(steps), 2000);
  h.opening.resume();
  h.flush(1);
  assert.equal(sum(steps), 3000);
  h.opening.pause();
  h.flush(1);
  assert.equal(sum(steps), 3000);
  h.opening.resume();
  h.flushAll();
  assert.deepEqual(steps, [1000, 1000, 1000, 1000, 1000]);
  assert.equal(finishes, 1);
  const pausedY = h.posts.find((p) => p.type === 'opened').y;
  assert.equal(beToBig(pausedY), expected);

  put(3, Nbytes);
  put(2, xbytes);
  w.sq_setup(3, 32, 2);
  w.sq_run(t);
  w.sq_result(5);
  const directY = get(5, BYTES);
  assert.deepEqual(directY, pausedY);

  const hash = await webcrypto.subtle.digest('SHA-256', directY);
  const key = await webcrypto.subtle.importKey('raw', hash, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(message),
  ));
  const hash2 = await webcrypto.subtle.digest('SHA-256', pausedY);
  const key2 = await webcrypto.subtle.importKey('raw', hash2, 'AES-GCM', false, ['decrypt']);
  const plain = new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, key2, ct));
  assert.equal(plain, message);
});
