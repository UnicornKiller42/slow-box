// The opening loop must stop between chunks and continue the same count.
// Run: node --test tests/open-loop.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOpening } from '../open-loop.js';

test('progress rate and time left follow the clock passed in', async () => {
  let clock = 0;
  const posts = [];
  await runOpening({
    t: 100,
    initialChunk: 25,
    minChunk: 25,
    maxChunk: 25,
    postEveryMs: 0,
    now: () => clock,
    yieldToLoop: () => Promise.resolve(),
    runChunk() { clock += 200; },
    control: { paused: false, wait: () => Promise.resolve() },
    onProgress(m) { posts.push(m); },
  });
  const mid = posts.find((m) => m.done === 50 && !m.paused);
  assert.ok(mid, 'expected a progress post at 50 steps');
  assert.ok(Math.abs(mid.rate - 125) < 1, `rate ${mid.rate}`);
  assert.ok(Math.abs(mid.left - 0.4) < 0.05, `left ${mid.left}`);
  const last = posts.at(-1);
  assert.equal(last.done, 100);
  assert.equal(last.paused, false);
  assert.ok(Math.abs(last.elapsed - 0.8) < 0.05, `elapsed ${last.elapsed}`);
});

test('pause freezes the step count and resume finishes that same chain', async () => {
  let clock = 0;
  let steps = 0;
  const posts = [];
  let release;
  let held = false;
  const control = {
    paused: false,
    wait() { return new Promise((resolve) => { release = resolve; }); },
    resume() { this.paused = false; clock += 10000; release(); },
  };
  const pending = runOpening({
    t: 100,
    initialChunk: 25,
    minChunk: 25,
    maxChunk: 25,
    postEveryMs: 0,
    now: () => clock,
    yieldToLoop: () => Promise.resolve(),
    runChunk() { steps += 25; clock += 200; },
    control,
    onProgress(m) {
      posts.push(m);
      if (!held && !m.paused && m.done >= 50) {
        held = true;
        control.paused = true;
      }
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const frozen = posts.at(-1);
  assert.equal(frozen.paused, true);
  assert.equal(frozen.done, 50);
  assert.equal(steps, 50);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(steps, 50, 'steps moved while paused');
  assert.equal(posts.at(-1).done, 50);
  control.resume();
  await pending;
  assert.equal(steps, 100);
  const finished = posts.filter((m) => m.done === 100 && !m.paused).at(-1);
  assert.ok(finished);
  assert.ok(Math.abs(finished.elapsed - 0.8) < 0.05, `elapsed included the pause: ${finished.elapsed}`);
});
