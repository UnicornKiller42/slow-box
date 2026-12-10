// Runs the slow maths off the main page so the page stays responsive.
// All big-number work happens in slowbox.wasm (compiled from zig/).
'use strict';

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

function open(N, x, t) {
  put(3, N); put(2, x);
  w.sq_setup(3, LIMBS, 2);
  let done = 0, chunk = 5000;
  const start = performance.now();
  let lastPost = 0;
  while (done < t) {
    const n = Math.min(chunk, t - done);
    const c0 = performance.now();
    w.sq_run(n);
    done += n;
    const now = performance.now();
    // aim for ~40 ms per chunk so progress stays smooth
    const took = now - c0;
    if (took > 0) chunk = Math.max(1000, Math.min(200000, Math.round(n * 40 / took)));
    if (now - lastPost > 100 || done === t) {
      lastPost = now;
      post({ type: 'progress', done, t, elapsed: (now - start) / 1000 });
    }
  }
  w.sq_result(5);
  post({ type: 'opened', y: get(5, BYTES), elapsed: (performance.now() - start) / 1000 });
}

function post(m) { self.postMessage(m); }

self.onmessage = async (e) => {
  await ready;
  const m = e.data;
  try {
    if (m.type === 'lock') await lock(m.seconds);
    else if (m.type === 'open') open(m.N, m.x, m.t);
  } catch (err) {
    post({ type: 'error', text: String(err && err.message || err) });
  }
};
