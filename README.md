# The Slow Box

Lock a message so it takes real time to open.

Type a message, pick how long opening should take (10 seconds, 1 minute or 5 minutes) and press **[ LOCK IT ]**. You get a link. Whoever opens the link presses **[ START OPENING ]** and watches the box grind open. There is no password: opening just takes a fixed number of steps, done one after another.

## How it works

This is the time-lock puzzle of Rivest, Shamir and Wagner (1996).

- **Locking.** The page picks two random 512-bit primes `p` and `q` and multiplies them into a 1024-bit number `N`. It times how many *squarings* this device can do per second (a squaring is: multiply a number by itself, keep the remainder after dividing by `N`) and sets `t` so that `t` squarings take about the chosen time. Because it knows `p` and `q`, it can skip straight to the answer `y = x^(2^t) mod N` using `2^t mod (p-1)(q-1)`. The message is encrypted with AES-GCM under `SHA-256(y)`, and the primes are thrown away.
- **The link** carries `N`, the starting number `x`, `t`, the IV and the ciphertext in the URL fragment (after the `#`), which browsers never send to a server.
- **Opening.** Without the primes, the only known way to get `y` is to square `x` exactly `t` times. Each squaring needs the previous result, so the work can't be split across cores. It runs in a Web Worker with a live progress bar, and the message appears at the end. **[ PAUSE ]** keeps the squarings already done in this tab's memory and shows that progress. **[ RESUME ]** continues the same chain, so those squarings are not repeated. Closing the tab drops the progress.

All big-number maths (Montgomery multiplication, prime generation with Miller-Rabin, the shortcut) is written in Zig in [`zig/bigint.zig`](zig/bigint.zig) and compiled to WebAssembly. The page only uses the browser for randomness, SHA-256 and AES-GCM.

## Honest limits

This is a toy. `N` is demo-sized (1024 bits) and the code is unaudited, so don't lock real secrets in it. The time is measured on the locking device; a faster device opens the box sooner, a slower one later. The person who locked the box can of course read the message.

## Run it

It's a static page with no build step: `slowbox.wasm` is committed. Serve the folder over http, for example:

```sh
python3 -m http.server 8000
```

and open http://localhost:8000/. (Opening `index.html` straight from disk won't work, because browsers don't load Web Workers or WebAssembly from `file://`.)

## Rebuilding the WebAssembly

You need [Zig](https://ziglang.org/download/) 0.14.1. Then:

```sh
./build.sh
```

This runs the Zig maths tests and rebuilds `slowbox.wasm` (target `wasm32-freestanding`). To cross-check the compiled file against JavaScript BigInt maths, run:

```sh
node tests/wasm-check.mjs
```

## Files

- `index.html`, `style.css`, `app.js` – the page
- `open-ui.js` – paused progress text; holds the locked message while opening
- `worker.js` – runs the squaring off the main thread
- `opening.js` – pause and resume for that squaring chain
- `slowbox.wasm` – compiled maths
- `zig/bigint.zig` – big integers, primes, the shortcut, plus tests
- `zig/wasm.zig` – functions exported to the page
- `build.sh` – rebuild script
- `tests/wasm-check.mjs` – checks the compiled file against BigInt
- `tests/pause-resume.mjs` – pause, resume, and uninterrupted opening

## License

MIT
