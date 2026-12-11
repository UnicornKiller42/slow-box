// Pace over a short window, so the time left follows the device you are on.
// Run: node --test tests/pace.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPace, secondsLeft } from '../pace.js';

test('rate stays quiet until a third of a second of samples exists', () => {
  const pace = createPace(2000);
  pace.push(0, 0);
  pace.push(4000, 200);
  assert.equal(pace.rate(200), null);
});

test('steady work reports steps per second across the window', () => {
  const pace = createPace(2000);
  pace.push(0, 0);
  pace.push(5000, 500);
  pace.push(10000, 1000);
  assert.ok(Math.abs(pace.rate(1000) - 10000) < 1);
});

test('a slowdown inside the window replaces the older pace', () => {
  const pace = createPace(1000);
  pace.push(0, 0);
  pace.push(10000, 1000);
  pace.push(12000, 2000);
  assert.ok(Math.abs(pace.rate(2000) - 2000) < 1);
});

test('seconds left is the remaining steps divided by the measured pace', () => {
  assert.equal(secondsLeft(1000, 250, 100), 7.5);
  assert.equal(secondsLeft(100, 100, 50), 0);
  assert.equal(secondsLeft(100, 50, 0), null);
  assert.equal(secondsLeft(100, 50, null), null);
});
