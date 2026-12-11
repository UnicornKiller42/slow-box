// Text and session state for opening. The locked message stays on the
// session object across pause and resume.

export function fmt(n) {
  return Math.round(n).toLocaleString('en-US');
}

export function clock(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}

export function statsText(m) {
  if (m.paused) {
    return 'squarings done  ' + fmt(m.done) + ' / ' + fmt(m.t) +
      '\nspeed           paused' +
      '\ntime left       paused  (elapsed ' + clock(m.elapsed) + ')';
  }
  const rate = m.done / Math.max(m.elapsed, 1e-3);
  return 'squarings done  ' + fmt(m.done) + ' / ' + fmt(m.t) +
    '\nspeed           ' + fmt(rate) + ' per second' +
    '\ntime left       ' + clock((m.t - m.done) / rate) + '  (elapsed ' + clock(m.elapsed) + ')';
}

export function pausedCaption(done, t) {
  const pct = Math.floor((done / t) * 100);
  return 'paused at ' + pct + '%. squarings so far stay in memory. resume continues this chain.';
}

export function createOpenSession(box) {
  let phase = 'ready';
  let last = { done: 0, t: box.t, elapsed: 0, paused: false };
  let plain = null;
  return {
    get box() { return box; },
    get phase() { return phase; },
    get last() { return last; },
    get plain() { return plain; },
    start() {
      if (phase !== 'ready') return false;
      phase = 'running';
      return true;
    },
    onWorker(m) {
      if (phase === 'opened' || phase === 'error') return;
      if (m.type === 'progress') {
        phase = 'running';
        last = { done: m.done, t: m.t, elapsed: m.elapsed, paused: false };
      } else if (m.type === 'paused') {
        phase = 'paused';
        last = { done: m.done, t: m.t, elapsed: m.elapsed, paused: true };
      } else if (m.type === 'opened') {
        phase = 'opened';
        plain = m.plain;
        last = { done: m.done, t: m.t, elapsed: m.elapsed, paused: false };
      } else if (m.type === 'error') {
        phase = 'error';
      }
    },
  };
}
