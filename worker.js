// Runs the slow maths off the main page so the page stays responsive.
// All big-number work happens in slowbox.wasm (compiled from zig/).
import { runOpening } from './open-loop.js';

let w, mem, L;
const ready = (async () => {
  const imports = { env: { random_fill: (p, n) => crypto.getRandomValues(new Uint8Array(mem.buffer, p, n)) } };
  let inst;
  try {
    inst = await WebAssembly.instantiateStreaming(fetch('slowbox.wasm'), imports);
  } catch (e) {
    const bytes = await (await fetch('slowbox.wasm')).arrayBuffer();
    inst = await WebAssembly.instantiate(bytes, imports);
  }
  w = inst.instance.exports;
  mem = w.memory;
  L = w.buf_limbs();
})();

const BYTES = 128; // 1024-bit numbers
const LIMBS = BYTES / 4;

const control = {
  paused: false,
  _resume: null,
  pause() { this.paused = true; },
  resume() {
    this.paused = false;
    const resume = this._resume;
    this._resume = null;
    if (resume) resume();
  },
  wait() {
    if (!this.paused) return Promise.resolve();
    return new Promise((resolve) => { this._resume = resolve; });
  },
};

// big-endian bytes <-> little-endian limbs in a wasm buffer
function put(i, bytes) {
  const a = new Uint32Array(mem.buffer, w.buf(i), L);
  a.fill(0);
  const n = bytes.length;
  for (let k = 0; k < n; k++) {
    const pos = n - 1 - k; // byte index from the low end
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

// Squarings per second on this device, measured on the real modulus.
function measure(ms) {
  let chunk = 2000, done = 0;
  const end = performance.now() + ms;
  const t0 = performance.now();
  while (performance.now() < end) { w.sq_run(chunk); done += chunk; }
  return done / ((performance.now() - t0) / 1000);
}

async function lock(seconds) {
  post({ type: 'step', text: 'finding two random 512-bit primes' });
  w.gen_prime(512, 0);
  w.gen_prime(512, 1);
  post({ type: 'step', text: 'timing this device' });
  // x: random, a little shorter than N so it is always smaller than N
  const x = crypto.getRandomValues(new Uint8Array(BYTES));
  x[0] = 0; x[1] &= 0x3f;
  put(2, x);
  w.shortcut(0, 1, LIMBS / 2, 2, 0, 1, 3, 4); // N into buffer 3
  w.sq_setup(3, LIMBS, 2);
  measure(300); // warm up
  const rate = measure(1200);
  const t = Math.max(1000, Math.round(rate * seconds));
  post({ type: 'step', text: 'computing the answer the fast way, using the primes' });
  w.shortcut(0, 1, LIMBS / 2, 2, Math.floor(t / 2 ** 32), t >>> 0, 3, 4);
  const N = get(3, BYTES), y = get(4, BYTES);
  w.wipe(0); w.wipe(1); w.wipe(4);
  post({ type: 'locked', N, x, t, y, rate });
}

async function open(N, x, t) {
  put(3, N); put(2, x);
  w.sq_setup(3, LIMBS, 2);
  const elapsed = await runOpening({
    t,
    runChunk: (n) => { w.sq_run(n); },
    onProgress: (m) => post({ type: 'progress', ...m }),
    control,
  });
  w.sq_result(5);
  post({ type: 'opened', y: get(5, BYTES), elapsed });
}

function post(m) { self.postMessage(m); }

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'pause') { control.pause(); return; }
  if (m.type === 'resume') { control.resume(); return; }
  try {
    await ready;
    if (m.type === 'lock') await lock(m.seconds);
    else if (m.type === 'open') await open(m.N, m.x, m.t);
  } catch (err) {
    post({ type: 'error', text: String(err && err.message || err) });
  }
};
