import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startHttp } from '../server/http.js';
import { PublicError, type Mode } from '../shared.js';

async function fixture(t: TestContext, mode: Mode = 'demo', prepare?: () => Promise<void>) {
  const webRoot = mkdtempSync(join(tmpdir(), 'roux-assets-'));
  t.after(() => rmSync(webRoot, { recursive: true }));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), '<main>Roux</main>');
  writeFileSync(join(webRoot, 'assets', 'app.js'), 'console.log("ok")');
  writeFileSync(join(webRoot, 'assets', 'keys.json'), 'private');
  writeFileSync(join(webRoot, 'config.toml'), 'private');
  const actions: string[] = [];
  const app = await startHttp({
    port: 0, docker: false, webRoot, mode,
    snapshot: () => ({
      connection: { mode, network: 'regtest', provider: 'test', transport: 'mock', connected: true, node: 'demo' },
      swaps: []
    }),
    action: async (name, body) => {
      actions.push(name);
      if (name === 'prepare') return prepare?.();
      if (name === 'fail') throw new Error('sensitive information');
      if (name === 'decline') throw new PublicError('Expired.', 409);
      return { amountSat: body.amountSat };
    }
  });
  t.after(() => app.close());
  const { origin } = new URL(app.url);
  function post(endpoint: string, body: unknown, cookie = '') {
    return fetch(origin + '/api/' + endpoint, {
      method: 'POST', headers: { origin, cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }
  return { ...app, origin, post, actions };
}

test('serves built files only, with no framing or caching', async t => {
  const { origin } = await fixture(t);
  const index = await fetch(origin);
  assert.equal(await index.text(), '<main>Roux</main>');
  assert.match(index.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.equal(index.headers.get('cache-control'), 'no-store');
  const script = await fetch(origin + '/assets/app.js?v=1');
  assert.equal(script.headers.get('content-type'), 'text/javascript');
  for (const path of ['/config.toml', '/assets/keys.json', '/assets/..%2fconfig.toml', '/.env']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
});

test('rejects foreign hosts, untrusted origins, missing origins and cross-site reads', async t => {
  const { origin, actions } = await fixture(t, 'quotes');
  const url = origin + '/api/state';
  const status = await new Promise<number | undefined>((resolve, reject) => {
    request(url, { headers: { Host: 'example.org' } }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject).end();
  });
  assert.equal(status, 403);
  assert.equal((await fetch(url, { headers: { origin: 'https://example.org' } })).status, 403);
  for (const host of ['', 'http://127.0.0.1:1', 'null']) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (host) headers.origin = host;
    const res = await fetch(origin + '/api/quote', { method: 'POST', headers, body: '{}' });
    assert.equal(res.status, 403);
  }
  assert.deepEqual(actions, []);
  assert.equal((await fetch(url)).status, 200);
});

test('JSON actions validate bodies and expose only explicit public errors', async t => {
  const { origin, post, actions } = await fixture(t);
  const url = origin + '/api/quote';
  assert.equal((await fetch(url, { method: 'POST', headers: { origin }, body: '{}' })).status, 415);
  const malformed = await fetch(url, {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: '{'
  });
  assert.equal(malformed.status, 400);
  assert.equal((await post('quote', [])).status, 400);
  assert.equal((await post('quote', { field: 'x'.repeat(65536) })).status, 413);
  const chunked = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(url, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' }
    }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.write('{"field":"');
    req.end('x'.repeat(65536) + '"}');
  });
  assert.equal(chunked, 413);
  assert.deepEqual(actions, []);
  const response = await post('quote', { amountSat: 4000 });
  assert.deepEqual(await response.json(), { amountSat: 4000 });
  const decline = await post('decline', {});
  assert.equal(decline.status, 409);
  assert.deepEqual(await decline.json(), { error: 'Expired.' });
  const error = await post('fail', {});
  assert.equal(error.status, 500);
  assert.doesNotMatch(await error.text(), /sensitive/);
});

test('wallet login token can be redeemed once and replacement invalidates prior access', async t => {
  const { url, origin, post, actions, issueLink } = await fixture(t, 'wallet');
  const token = new URLSearchParams(new URL(url).hash.slice(1)).get('token');
  assert.match(token!, /^[A-Za-z0-9_-]{43}$/);
  for (const path of ['/api/events', '/api/state']) {
    assert.equal((await fetch(origin + path)).status, 401);
  }
  assert.equal((await post('confirm', {})).status, 401);
  assert.equal((await post('session', { token: 'wrong' })).status, 401);
  const login = await post('session', { token });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie')!;
  assert.match(setCookie, /HttpOnly; SameSite=Strict/);
  assert.ok(!setCookie.includes(token!));
  const cookie = setCookie.split(';')[0];
  assert.equal((await post('session', { token })).status, 401);
  assert.equal((await post('confirm', {}, cookie)).status, 200);
  const events = await fetch(origin + '/api/events', { headers: { cookie } });
  assert.equal(events.status, 200);
  const next = issueLink();
  assert.equal(await events.text(), 'data: refresh\n\n');
  assert.notEqual(next, url);
  assert.equal((await post('confirm', {}, cookie)).status, 401);
  assert.deepEqual(actions, ['confirm']);
  const fresh = new URLSearchParams(new URL(next).hash.slice(1)).get('token');
  assert.equal((await post('session', { token: fresh })).status, 200);
});

test('events refresh on connection and when notified', { timeout: 5000 }, async t => {
  const { origin, notify } = await fixture(t);
  const res = await fetch(origin + '/api/events');
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.equal(await read(), 'data: refresh\n\n');
  notify();
  assert.equal(await read(), 'data: refresh\n\n');
  await reader.cancel();
});

test('shutdown waits for a pending action after the browser disconnects', { timeout: 5000 }, async t => {
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const { origin, close } = await fixture(t, 'demo', async () => {
    start();
    await pending;
  });
  const req = request(origin + '/api/prepare', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }
  });
  req.on('error', () => {});
  req.end('{}');
  await started;
  req.destroy();
  let stopped = false;
  const stopping = close().then(() => { stopped = true; });
  try {
    await delay(25);
    assert.equal(stopped, false);
  } finally {
    finish();
    await stopping;
  }
  assert.equal(stopped, true);
});
