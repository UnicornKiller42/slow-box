// Recent steps per second, so the time left can follow this device.

export function createPace(windowMs = 2000) {
  const samples = [];
  return {
    push(done, atMs) {
      samples.push({ done, at: atMs });
      const keepAfter = atMs - windowMs * 2;
      while (samples.length > 2 && samples[0].at < keepAfter) samples.shift();
    },
    rate(nowMs) {
      if (samples.length < 2) return null;
      const latest = samples[samples.length - 1];
      const cutoff = nowMs - windowMs;
      let start = null;
      for (const sample of samples) {
        if (sample.at <= cutoff) start = sample;
        else break;
      }
      if (start === null || start === latest) start = samples[0];
      if (start === latest) return null;
      const span = (latest.at - start.at) / 1000;
      if (!(span >= 0.3) || latest.done < start.done) return null;
      return (latest.done - start.done) / span;
    },
  };
}

export function secondsLeft(total, done, rate) {
  if (!(rate > 0) || !(total >= done)) return null;
  return (total - done) / rate;
}
