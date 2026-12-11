// The toy warning is part of the header, before any panel.
// Run: node --test tests/page.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('toy notice is under the subtitle and above the lock panel', () => {
  const lead = html.indexOf('class="lead"');
  const notice = html.indexOf('id="toynotice"');
  const lock = html.indexOf('id="lock"');
  assert.ok(lead > 0 && notice > lead && notice < lock);
  const slice = html.slice(notice, lock);
  assert.match(slice, /toy/i);
  assert.match(slice, /not for real secrets/i);
});

test('opening offers pause and resume', () => {
  const open = html.indexOf('id="open"');
  const grind = html.indexOf('id="grind"', open);
  const pause = html.indexOf('id="pausebtn"', grind);
  const revealed = html.indexOf('id="revealed"', grind);
  assert.ok(pause > grind && pause < revealed);
  assert.match(html.slice(pause, revealed), /\[\s*PAUSE\s*\]/);
});
