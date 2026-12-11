// One chain of squarings. `step` keeps the value in memory (the wasm
// state). Pause stops scheduling the next chunk. Resume continues from
// the same count, so finished squarings are not done again.

export function createOpening({ t, step, finish, now, post, schedule, chunk }) {
  if (!(t > 0)) throw new Error('t');
  let size = chunk || 5000;
  let done = 0;
  let started = false;
  let paused = false;
  let finished = false;
  let scheduled = false;
  let startAt = 0;
  let pausedAt = 0;
  let pausedMs = 0;
  let lastPost = 0;

  function elapsedSec() {
    const end = paused ? pausedAt : now();
    return Math.max(0, (end - startAt - pausedMs) / 1000);
  }

  function postProgress(type) {
    post({ type, done, t, elapsed: elapsedSec() });
  }

  function arm() {
    if (scheduled || paused || finished) return;
    scheduled = true;
    schedule(pump);
  }

  function fail(err) {
    finished = true;
    scheduled = false;
    post({ type: 'error', text: String(err && err.message || err) });
  }

  function complete() {
    if (finished) return;
    finished = true;
    let y;
    try { y = finish(); }
    catch (err) { fail(err); return; }
    post({ type: 'opened', y, elapsed: elapsedSec(), done, t });
  }

  function pump() {
    scheduled = false;
    if (finished) return;
    if (paused) { postProgress('paused'); return; }
    if (done >= t) { postProgress('progress'); complete(); return; }
    const n = Math.min(size, t - done);
    const c0 = now();
    try { step(n); }
    catch (err) { fail(err); return; }
    done += n;
    const took = now() - c0;
    if (took > 0) size = Math.max(1000, Math.min(200000, Math.round(n * 40 / took)));
    if (paused) { postProgress('paused'); return; }
    if (done >= t) { postProgress('progress'); complete(); return; }
    if (now() - lastPost > 100) {
      lastPost = now();
      postProgress('progress');
    }
    arm();
  }

  return {
    start() {
      if (started) return;
      started = true;
      startAt = now();
      lastPost = startAt;
      pump();
    },
    pause() {
      if (!started || finished || paused) return false;
      paused = true;
      pausedAt = now();
      if (!scheduled) postProgress('paused');
      return true;
    },
    resume() {
      if (!started || finished || !paused) return false;
      pausedMs += now() - pausedAt;
      paused = false;
      lastPost = now();
      postProgress('progress');
      arm();
      return true;
    },
  };
}
