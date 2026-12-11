// Runs squarings in chunks and can wait between them without dropping the count.
import { createPace, secondsLeft } from './pace.js';

function defaultYield() {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
}

export async function runOpening({
  t,
  runChunk,
  onProgress,
  control,
  now = () => performance.now(),
  yieldToLoop = defaultYield,
  initialChunk = 5000,
  minChunk = 1000,
  maxChunk = 200000,
  targetMs = 40,
  postEveryMs = 100,
}) {
  let done = 0;
  let chunk = initialChunk;
  const start = now();
  let pausedMs = 0;
  let lastPost = 0;
  const pace = createPace(2000);
  pace.push(0, 0);

  const snapshot = (paused) => {
    const elapsedMs = Math.max(0, now() - start - pausedMs);
    const rate = pace.rate(elapsedMs);
    return {
      done,
      t,
      elapsed: elapsedMs / 1000,
      rate,
      left: secondsLeft(t, done, rate),
      paused,
    };
  };

  while (done < t) {
    await yieldToLoop();
    while (control.paused) {
      onProgress(snapshot(true));
      const pausedAt = now();
      await control.wait();
      pausedMs += Math.max(0, now() - pausedAt);
    }
    if (done >= t) break;
    const n = Math.min(chunk, t - done);
    const began = now();
    runChunk(n);
    done += n;
    const tnow = now();
    const took = tnow - began;
    if (took > 0) chunk = Math.max(minChunk, Math.min(maxChunk, Math.round(n * targetMs / took)));
    pace.push(done, Math.max(0, tnow - start - pausedMs));
    if (tnow - lastPost >= postEveryMs || done === t) {
      lastPost = tnow;
      onProgress(snapshot(false));
    }
  }

  return Math.max(0, now() - start - pausedMs) / 1000;
}
