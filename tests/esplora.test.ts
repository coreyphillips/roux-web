import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import * as sdk from 'roux/browser';
import { createResilientChain } from '../web/esplora.js';

const primary = 'https://primary.invalid/api';
const backup = 'https://backup.invalid/api';
const genesis = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';

function mockEsplora(t: TestContext, handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    return handler(url, init);
  });
  return calls;
}

test('coalesces concurrent tip height reads and reuses a fresh tip until invalidated', async t => {
  let height = 900_000;
  const calls = mockEsplora(t, url => {
    if (url === primary + '/block-height/0') return new Response(genesis);
    if (url === primary + '/blocks/tip/height') return new Response(String(height));
    throw new Error('Unexpected URL ' + url);
  });
  const seen: number[] = [];
  const chain = createResilientChain(sdk.EsploraChain, [primary], 'mainnet', {
    onHeight: value => seen.push(value),
    heightCacheMs: 5_000
  });
  t.after(() => chain.close());

  const [a, b, c] = await Promise.all([chain.currentHeight(), chain.currentHeight(), chain.currentHeight()]);
  assert.deepEqual([a, b, c], [900_000, 900_000, 900_000]);
  assert.equal(calls.filter(u => u.endsWith('/blocks/tip/height')).length, 1);

  assert.equal(await chain.currentHeight(), 900_000);
  assert.equal(calls.filter(u => u.endsWith('/blocks/tip/height')).length, 1);

  height = 900_001;
  chain.invalidateHeight();
  assert.equal(await chain.currentHeight(), 900_001);
  assert.equal(calls.filter(u => u.endsWith('/blocks/tip/height')).length, 2);
  assert.deepEqual(seen, [900_000, 900_001]);
});

test('fails over to backup Esplora on HTTP 429 and keeps rate-limited primary in cooldown', async t => {
  let primaryStatus = 429;
  const calls = mockEsplora(t, url => {
    if (url.endsWith('/block-height/0')) return new Response(genesis);
    if (url === primary + '/blocks/tip/height') {
      return primaryStatus === 200 ? new Response('900010') : new Response('Too Many Requests', { status: primaryStatus });
    }
    if (url === backup + '/blocks/tip/height') return new Response('900011');
    if (url === primary + '/fee-estimates') return new Response('Too Many Requests', { status: 429 });
    if (url === backup + '/fee-estimates') return Response.json({ 2: 7 });
    throw new Error('Unexpected URL ' + url);
  });

  const chain = createResilientChain(sdk.EsploraChain, [primary, backup], 'mainnet', {
    heightCacheMs: 0,
    rateLimitCooldownMs: 60_000
  });
  t.after(() => chain.close());

  assert.equal(await chain.currentHeight(), 900_011);
  assert.equal(calls.filter(u => u === primary + '/blocks/tip/height').length, 1);
  assert.equal(calls.filter(u => u === backup + '/blocks/tip/height').length, 1);

  // Subsequent reads stay on the healthy backup without hitting the cooling primary.
  assert.equal(await chain.currentHeight(), 900_011);
  assert.equal(calls.filter(u => u === primary + '/blocks/tip/height').length, 1);
  assert.equal(calls.filter(u => u === backup + '/blocks/tip/height').length, 2);

  // Fee estimates also stick with the healthy backup.
  assert.equal(await chain.estimateFeeRateSatPerVb(2), 7);
  assert.equal(calls.filter(u => u === primary + '/fee-estimates').length, 0);
  assert.equal(calls.filter(u => u === backup + '/fee-estimates').length, 1);

  // Primary is only used again if the backup fails.
  primaryStatus = 200;
  const failingBackup = mockEsplora(t, url => {
    if (url.endsWith('/block-height/0')) return new Response(genesis);
    if (url === backup + '/blocks/tip/height') return new Response('Service Unavailable', { status: 503 });
    if (url === primary + '/blocks/tip/height') return new Response('900012');
    throw new Error('Unexpected URL ' + url);
  });
  assert.equal(await chain.currentHeight(), 900_012);
  assert.deepEqual(failingBackup, [backup + '/blocks/tip/height', primary + '/blocks/tip/height']);
});

test('verifies backup Esplora network if primary is unavailable', async t => {
  const calls = mockEsplora(t, url => {
    if (url === primary + '/block-height/0') return new Response('Too Many Requests', { status: 429 });
    if (url === backup + '/block-height/0') return new Response(genesis);
    throw new Error('Unexpected URL ' + url);
  });

  const chain = createResilientChain(sdk.EsploraChain, [primary, backup], 'mainnet');
  t.after(() => chain.close());
  await chain.verifyNetwork();
  assert.deepEqual(calls, [primary + '/block-height/0', backup + '/block-height/0']);
});
