// Cross-checks the compiled slowbox.wasm against plain JavaScript BigInt maths.
// Run: node tests/wasm-check.mjs
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';

const bytes = readFileSync(new URL('../slowbox.wasm', import.meta.url));
let mem;
const { instance } = await WebAssembly.instantiate(bytes, {
  env: { random_fill: (p, n) => webcrypto.getRandomValues(new Uint8Array(mem.buffer, p, n)) },
});
const w = instance.exports;
mem = w.memory;
const L = w.buf_limbs();

const get = (i, nl) => {
  const a = new Uint32Array(mem.buffer, w.buf(i), L);
  let v = 0n;
  for (let k = nl - 1; k >= 0; k--) v = (v << 32n) | BigInt(a[k]);
  return v;
};
const put = (i, v) => {
  const a = new Uint32Array(mem.buffer, w.buf(i), L);
  a.fill(0);
  for (let k = 0; v > 0n; k++, v >>= 32n) a[k] = Number(v & 0xffffffffn);
};
const modpow = (b, e, m) => {
  let r = 1n; b %= m;
  while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; }
  return r;
};
const isPrime = (n) => {
  let d = n - 1n, s = 0;
  while (!(d & 1n)) { d >>= 1n; s++; }
  for (const a of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    let y = modpow(a, d, n);
    if (y === 1n || y === n - 1n) continue;
    let ok = false;
    for (let j = 1; j < s; j++) { y = y * y % n; if (y === n - 1n) { ok = true; break; } }
    if (!ok) return false;
  }
  return true;
};

let fails = 0;
const check = (name, cond) => { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) fails++; };

for (let round = 0; round < 3; round++) {
  w.gen_prime(512, 0);
  w.gen_prime(512, 1);
  const p = get(0, 16), q = get(1, 16);
  check(`round ${round}: p is a 512-bit prime`, p.toString(2).length === 512 && isPrime(p));
  check(`round ${round}: q is a 512-bit prime`, q.toString(2).length === 512 && isPrime(q));
  const x = BigInt('0x' + Buffer.from(webcrypto.getRandomValues(new Uint8Array(120))).toString('hex'));
  put(2, x);
  const t = 30000 + round * 777;
  w.shortcut(0, 1, 16, 2, 0, t, 3, 4);
  const N = get(3, 32), y = get(4, 32);
  check(`round ${round}: N = p*q, 1024 bits`, N === p * q && N.toString(2).length === 1024);
  const phi = (p - 1n) * (q - 1n);
  check(`round ${round}: shortcut matches BigInt`, y === modpow(x, modpow(2n, BigInt(t), phi), N));
  w.sq_setup(3, 32, 2);
  w.sq_run(t);
  w.sq_result(5);
  check(`round ${round}: ${t} squarings in a row match the shortcut`, get(5, 32) === y);
}

// large t across the 32-bit split
{
  w.gen_prime(512, 0); w.gen_prime(512, 1);
  const p = get(0, 16), q = get(1, 16);
  put(2, 123456789n);
  const t = 2n ** 33n + 5n;
  w.shortcut(0, 1, 16, 2, Number(t >> 32n), Number(t & 0xffffffffn), 3, 4);
  const N = p * q, phi = (p - 1n) * (q - 1n);
  check('t above 2^32 handled', get(4, 32) === modpow(123456789n, modpow(2n, t, phi), N));
}

// speed
{
  w.sq_setup(3, 32, 2);
  const t0 = performance.now();
  let n = 0;
  while (performance.now() - t0 < 1000) { w.sq_run(10000); n += 10000; }
  console.log(`speed: ${Math.round(n / ((performance.now() - t0) / 1000)).toLocaleString('en')} squarings/s (1024-bit N)`);
}

if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('all passed');
