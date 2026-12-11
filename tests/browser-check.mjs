// Headless check: toy notice above the fold, pause holds the step count, resume unlocks.
// Run from the repo root: node tests/browser-check.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MESSAGE = 'harbor-light-42';
const errors = [];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 0;
    this.pending = new Map();
    this.waiters = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.exception && d.exception.description || d.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        const text = msg.params.args.map((a) => a.value || a.description || '').join(' ');
        errors.push(text);
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push(msg.params.entry.text);
      }
      for (const waiter of this.waiters) waiter(msg);
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.next;
    const body = { id, method, params };
    if (sessionId) body.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(body));
    });
  }
  once(method) {
    return new Promise((resolve) => {
      const waiter = (msg) => {
        if (msg.method !== method) return;
        this.waiters = this.waiters.filter((w) => w !== waiter);
        resolve(msg);
      };
      this.waiters.push(waiter);
    });
  }
}

async function evalValue(cdp, expression, sessionId) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (result.exceptionDetails) {
    const d = result.exceptionDetails;
    throw new Error(d.exception && d.exception.description || d.text || 'evaluate failed');
  }
  return result.result.value;
}

async function waitFor(cdp, expression, timeoutMs, sessionId) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await evalValue(cdp, expression, sessionId);
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out waiting for ' + expression + ' last=' + JSON.stringify(last));
}

const pageExpr = `(function () {
  const stats = document.getElementById('stats');
  const text = stats ? stats.textContent : '';
  const done = text.match(/squarings done\\s+([\\d,]+)/);
  const speed = text.match(/speed\\s+(\\S.*)/);
  const left = text.match(/time left\\s+(\\S.*)/);
  const elapsed = text.match(/elapsed\\s+(\\d+):(\\d{2})/);
  const revealed = document.getElementById('revealed');
  const err = document.getElementById('openerr');
  const log = document.getElementById('locklog');
  return {
    text,
    done: done ? Number(done[1].replace(/,/g, '')) : null,
    speed: speed ? speed[1].trim() : '',
    left: left ? left[1].trim() : '',
    elapsed: elapsed ? Number(elapsed[1]) * 60 + Number(elapsed[2]) : null,
    plain: document.getElementById('plain') ? document.getElementById('plain').textContent : '',
    revealed: revealed ? !revealed.hidden : false,
    err: err && !err.hidden ? err.textContent : '',
    log: log ? log.textContent : '',
    pause: document.getElementById('pausebtn') ? document.getElementById('pausebtn').textContent : '',
    opened: document.getElementById('opentime') ? document.getElementById('opentime').textContent : '',
  };
})()`;

async function main() {
  const port = await freePort();
  const debugPort = await freePort();
  const profile = await mkdtemp(path.join(os.tmpdir(), 'slowbox-chrome-'));
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chromeBin = process.env.CHROME || '/opt/google/chrome/chrome';
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--no-first-run',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    '--window-size=1280,800',
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chromeLog = '';
  chrome.stderr.on('data', (chunk) => { chromeLog += chunk; });

  const stop = () => {
    server.kill('SIGKILL');
    chrome.kill('SIGKILL');
  };
  process.on('exit', stop);

  try {
    const base = `http://127.0.0.1:${port}/`;
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch(base);
        if (res.ok) break;
      } catch (e) { /* server still starting */ }
      if (i === 49) throw new Error('page server did not start');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    let version;
    for (let i = 0; i < 50; i++) {
      try {
        version = await fetch(`http://127.0.0.1:${debugPort}/json/version`).then((res) => res.json());
        break;
      } catch (e) { /* chrome still starting */ }
      if (i === 49) throw new Error('chrome did not open a debug port\n' + chromeLog);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve);
      ws.addEventListener('error', () => reject(new Error('devtools socket failed')));
    });
    const browser = new Cdp(ws);
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => browser.send(method, params, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const loaded = new Promise((resolve) => {
      const waiter = (msg) => {
        if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') {
          browser.waiters = browser.waiters.filter((w) => w !== waiter);
          resolve();
        }
      };
      browser.waiters.push(waiter);
    });
    await send('Page.navigate', { url: base });
    await loaded;

    const box = await evalValue(browser, `(() => {
      const el = document.getElementById('toynotice');
      const lead = document.querySelector('.lead').getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return {
        top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        width: r.width, height: r.height,
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        scrollY: window.scrollY, text: el.innerText, belowLead: r.top >= lead.bottom - 1,
      };
    })()`, sessionId);
    console.log('TOY_NOTICE ' + JSON.stringify(box));
    assert.equal(box.innerWidth, 1280);
    assert.equal(box.innerHeight, 800);
    assert.equal(box.scrollY, 0);
    assert.ok(box.top >= 0 && box.bottom <= 800, 'notice is not fully above the fold');
    assert.ok(box.belowLead, 'notice is not under the subtitle');
    assert.match(box.text, /toy/i);
    assert.match(box.text, /not for real secrets/i);
    assert.ok(box.height > 0 && box.height <= 52, 'notice is not a single line: height ' + box.height);

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const shotPath = path.join(os.tmpdir(), 'slowbox-fold.png');
    await writeFile(shotPath, Buffer.from(shot.data, 'base64'));
    console.log('SCREENSHOT ' + shotPath);

    await evalValue(browser, `(() => {
      document.getElementById('msg').value = ${JSON.stringify(MESSAGE)};
      document.getElementById('lockbtn').click();
      return true;
    })()`, sessionId);

    const link = await waitFor(browser, `(() => {
      const log = document.getElementById('locklog').textContent;
      if (/error/i.test(log)) return 'ERR ' + log;
      const share = document.getElementById('share');
      if (share.hidden) return null;
      return document.getElementById('link').value || null;
    })()`, 90000, sessionId);
    assert.ok(!String(link).startsWith('ERR'), link);
    console.log('LOCKED ' + link.replace(/#.*/, '#…'));

    // Same page, new fragment: the load event does not fire again.
    await evalValue(browser, `document.getElementById('openhere').click()`, sessionId);
    await waitFor(browser, `(() => {
      const btn = document.getElementById('startbtn');
      return btn && !btn.hidden ? true : null;
    })()`, 15000, sessionId);
    console.log('OPEN_PAGE');
    await evalValue(browser, `document.getElementById('startbtn').click()`, sessionId);

    const live = await waitFor(browser, `(() => {
      const view = ${pageExpr};
      if (view.err) return view;
      if (!/[\\d,]+\\s+steps\\/sec/.test(view.speed)) return null;
      if (!/^\\d+:\\d{2}/.test(view.left)) return null;
      if (!(view.done > 0)) return null;
      return view;
    })()`, 20000, sessionId);
    assert.equal(live.err, '');
    console.log('LIVE ' + JSON.stringify({ done: live.done, speed: live.speed, left: live.left, elapsed: live.elapsed }));

    await evalValue(browser, `document.getElementById('pausebtn').click()`, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const heldA = await evalValue(browser, pageExpr, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const heldB = await evalValue(browser, pageExpr, sessionId);
    console.log('PAUSED ' + JSON.stringify({
      a: { done: heldA.done, speed: heldA.speed, left: heldA.left, elapsed: heldA.elapsed, pause: heldA.pause, revealed: heldA.revealed },
      b: { done: heldB.done, speed: heldB.speed, left: heldB.left, elapsed: heldB.elapsed, pause: heldB.pause, revealed: heldB.revealed },
    }));
    assert.equal(heldA.err, '');
    assert.equal(heldB.err, '');
    assert.equal(heldA.pause, '[ RESUME ]');
    assert.equal(heldB.pause, '[ RESUME ]');
    assert.equal(heldA.revealed, false);
    assert.equal(heldB.revealed, false);
    assert.equal(heldB.done, heldA.done);
    assert.ok(heldA.done > 0);
    assert.match(heldB.speed, /^paused/);
    assert.match(heldB.left, /^paused/);
    assert.ok(heldB.elapsed <= heldA.elapsed + 1, 'elapsed moved while paused');

    await evalValue(browser, `document.getElementById('pausebtn').click()`, sessionId);
    const resumed = await waitFor(browser, `(() => {
      const view = ${pageExpr};
      if (view.err) return view;
      if (view.pause !== '[ PAUSE ]') return null;
      if (view.revealed) return view;
      if (view.done > ${heldB.done} && /steps\\/sec/.test(view.speed)) return view;
      return null;
    })()`, 15000, sessionId);
    assert.equal(resumed.err, '');
    console.log('RESUMED ' + JSON.stringify({ done: resumed.done, speed: resumed.speed, left: resumed.left, revealed: resumed.revealed }));

    const done = resumed.revealed ? resumed : await waitFor(browser, `(() => {
      const view = ${pageExpr};
      if (view.err) return view;
      return view.revealed ? view : null;
    })()`, 40000, sessionId);
    console.log('OPENED ' + JSON.stringify({ plain: done.plain, opened: done.opened, err: done.err }));
    assert.equal(done.err, '');
    assert.equal(done.plain, MESSAGE);
    assert.match(done.opened, /squarings in \d+\.\d s/);

    const noisy = errors.filter((line) => !/favicon/i.test(line));
    console.log('CONSOLE_ERRORS ' + JSON.stringify(noisy));
    assert.deepEqual(noisy, []);
    console.log('BROWSER_OK');
  } finally {
    stop();
    spawn('pkill', ['-f', profile], { stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
