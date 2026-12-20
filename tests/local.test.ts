import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../web/local.js';
import type { Snapshot, Quote, Swap } from '../shared.js';

test('the static demo runs the entire review and approval path without fetch', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request'); });
  const local = session();
  t.after(() => local.close());
  const input = {direction: 'reverse', amountSat: 100000};
  const quote = await local.request<Quote>('quote', {body: JSON.stringify(input)});
  assert.equal(quote.allowed, true);
  const review = await local.request<Swap>('prepare', {body: JSON.stringify({...input, maxFeeSat: quote.feeSat})});
  assert.equal(review.action, 'confirm');
  const confirm = {body: JSON.stringify({id: review.id})};
  await local.request('confirm', confirm);
  await assert.rejects(local.request('confirm', confirm), /current swap status/);
  const state = await local.request<Snapshot>('state');
  assert.equal(state.swaps.length, 1);
  assert.equal(state.swaps[0].state, 'PAYING');
  await local.request('liquidity', {body: JSON.stringify({action: 'jit', amountSat: 100000})});
  assert.equal(network.mock.callCount(), 0);
});

test('a fresh browser session starts on external mainnet swaps without network traffic', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const { currentSession } = await import('../web/local.js');
  const current = currentSession();
  t.after(() => current.close());
  const state = await current.request<Snapshot>('state');
  assert.equal(state.connection.mode, 'external');
  assert.equal(state.connection.node, 'standalone');
  assert.equal(state.connection.network, 'mainnet');
  assert.equal(state.connection.connected, false);
  assert.deepEqual(state.swaps, []);
  assert.equal(network.mock.callCount(), 0);
});

test('changeSession closes the previous session before activating the next one and can keep the current route', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const win = Object.assign(new EventTarget(), { location: { hash: '#connections' } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const events: string[] = [];
  win.addEventListener('roux-change', () => events.push('notify'));
  const { changeSession, currentSession } = await import('../web/local.js');
  const first = {
    snapshot: () => ({ connection: { mode: 'external' as const, network: 'mainnet' as const, provider: '', node: 'standalone' as const, connected: false, transport: 'WebSocket' }, swaps: [] }),
    close: async () => { events.push('close-first'); },
    reconnect: async () => {},
    quote: async () => { throw new Error('unused'); },
    prepare: async () => { throw new Error('unused'); },
    confirm: async () => { throw new Error('unused'); }
  };
  const second = { ...first, close: async () => { events.push('close-second'); } };
  await changeSession(first, null);
  events.length = 0;
  win.location.hash = '#connections';
  await changeSession(second, null);
  assert.deepEqual(events, ['close-first', 'notify']);
  assert.equal(win.location.hash, '#connections');
  assert.equal(currentSession().engine, second);
  await changeSession(null);
  assert.equal(win.location.hash, 'swap');
  await currentSession().close();
});
