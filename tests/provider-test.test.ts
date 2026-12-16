import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { message, swaps } from 'beignet/lightning';
import * as sdk from 'roux/browser';
import { mainnetProvider, PublicError } from '../shared.js';
import { testProvider } from '../web/providerTest.js';

const config = { network: 'mainnet', provider: mainnetProvider } as const;
const directions = swaps.SwapWireDirection;

// Keep the SDK's actual quote codec and request matching. Only the transport
// is replaced, so no test opens a connection or depends on a live provider.
function fixture(accepted: swaps.SwapWireDirection[], dial = async () => {}) {
  const requests: swaps.SwapWireDirection[] = [];
  const peers: string[] = [];
  let closed = 0;
  class Peer extends sdk.BrowserPeerLink {
    receivers = new Set<(frame: sdk.ICustomMessage) => void>();
    override async connectNode(peer: sdk.INodeUri) {
      peers.push(this.nodeIdHex());
      assert.equal(peer.pubkeyHex, mainnetProvider.split('@')[0]);
      await dial();
    }
    override isPeerConnected() { return true; }
    override onCustomMessage(cb: (frame: sdk.ICustomMessage) => void) {
      this.receivers.add(cb);
      return () => { this.receivers.delete(cb); };
    }
    override sendCustomMessage(peerPubkey: string, subtype: number, payload: Buffer) {
      assert.equal(subtype, message.BeignetCustomSubtype.SWAP_QUOTE_REQUEST);
      const { direction, requestId, amountSat } = swaps.decodeSwapQuoteRequest(Buffer.from(payload));
      assert.equal(amountSat, 0n);
      requests.push(direction);
      const enabled = accepted.includes(direction);
      const reply = swaps.encodeSwapQuote({
        requestId, direction, accepted: enabled,
        reason: enabled ? swaps.SwapRefusalReason.NONE : swaps.SwapRefusalReason.DISABLED,
        minSwapSat: 1000n, maxSwapSat: 100000n, refundDeltaBlocks: 144,
        fundingConfirmations: 1, invoiceExpirySeconds: 600, currentHeight: 500,
        totalFeeSat: 0n, flatFeeSat: 10n, feePpm: 0, minerFeeSat: 0n, invoiceAmountMsat: 0n
      });
      queueMicrotask(() => {
        for (const receive of this.receivers) receive({
          peerPubkey, version: message.BEIGNET_CUSTOM_PROTOCOL_VERSION,
          subtype: message.BeignetCustomSubtype.SWAP_QUOTE, payload: sdk.Buffer.from(reply)
        });
      });
    }
    override async close() { closed++; await super.close(); }
  }
  return {
    load: async () => ({ parseNodeUri: sdk.parseNodeUri, SwapClient: sdk.SwapClient, BrowserPeerLink: Peer }),
    requests, peers, get closed() { return closed; }
  };
}

test('checks both directions using only limit requests and fresh ephemeral identities', async () => {
  const f = fixture([directions.REVERSE, directions.SUBMARINE]);
  const { signal } = new AbortController();
  const ws = mainnetProvider.split('@')[0] + '@wss://peer.invalid/socket';
  for (const provider of [mainnetProvider, ws]) {
    assert.match(await testProvider({ ...config, provider }, signal, f.load), /both directions/);
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  }
  assert.deepEqual(f.requests, [directions.REVERSE, directions.SUBMARINE, directions.REVERSE, directions.SUBMARINE]);
  assert.equal(new Set(f.peers).size, 2);
  assert.equal(f.closed, 2);
});

test('reports individual swap directions and distinguishes a refusal from an unreachable peer', async () => {
  const { signal } = new AbortController();
  assert.match(await testProvider(config, signal, fixture([directions.REVERSE]).load), /Lightning to on-chain/);
  assert.match(await testProvider(config, signal, fixture([directions.SUBMARINE]).load), /on-chain to Lightning/);
  const refused = fixture([]);
  await assert.rejects(testProvider(config, signal, refused.load), /declined both/);
  assert.equal(refused.closed, 1);
  const offline = fixture([], async () => { throw new Error('sensitive'); });
  await assert.rejects(testProvider(config, signal, offline.load), e =>
    e instanceof PublicError && /Unable to connect/.test(e.message) && !e.message.includes('sensitive'));
  assert.equal(offline.closed, 1);
  assert.deepEqual(offline.requests, []);
});

test('invalid settings and pre-cancelled tests never load the SDK', async () => {
  const controller = new AbortController();
  let loaded = false;
  const load = async () => { loaded = true; return sdk; };
  await assert.rejects(testProvider({ ...config, provider: mainnetProvider.split('?')[0] }, controller.signal, load), /relay/);
  controller.abort();
  await assert.rejects(testProvider(config, controller.signal, load), /cancelled/);
  assert.equal(loaded, false);
});

test('aborting during a pending dial closes the peer and prevents late quote requests', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = fixture([], () => gate);
  const controller = new AbortController();
  const pending = testProvider(config, controller.signal, f.load);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.peers.length, 1);
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.closed, 1);
  assert.deepEqual(f.requests, []);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('the deadline closes a stalled dial even when the provider never answers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture([], () => new Promise<void>(() => {}));
  const { signal } = new AbortController();
  const pending = testProvider(config, signal, f.load);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(25_000);
  await assert.rejects(pending, /timed out/);
  assert.equal(f.closed, 1);
  assert.deepEqual(f.requests, []);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
});
