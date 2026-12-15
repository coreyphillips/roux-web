import assert from 'node:assert/strict';
import { test } from 'node:test';
import { message, swaps } from 'beignet/lightning';
import * as sdk from 'roux/browser';
import { createBrowserEngine } from '../web/browserEngine.js';
import { mainnetProvider } from '../shared.js';

// Import the published browser entry, including its crypto self-tests. Only
// substitute the wire so the test never opens a provider connection.
test('browser SDK exchanges encoded quotes in both directions offline', async t => {
  class Peer extends sdk.BrowserPeerLink {
    connected = false;
    receive?: (frame: sdk.ICustomMessage) => void;

    override async connectNode(peer: sdk.INodeUri) {
      assert.ok(peer.iroh?.relayUrl);
      this.connected = true;
    }
    override isPeerConnected() { return this.connected; }
    override onCustomMessage(cb: (frame: sdk.ICustomMessage) => void) {
      this.receive = cb;
      return () => { this.receive = undefined; };
    }
    override sendCustomMessage(peerPubkey: string, subtype: number, payload: Buffer) {
      assert.equal(subtype, message.BeignetCustomSubtype.SWAP_QUOTE_REQUEST);
      const { requestId, amountSat, direction } = swaps.decodeSwapQuoteRequest(Buffer.from(payload));
      const invoice = direction === swaps.SwapWireDirection.REVERSE ? amountSat + 10n : amountSat - 10n;
      const reply = swaps.encodeSwapQuote({
        requestId, direction, accepted: true, reason: swaps.SwapRefusalReason.NONE,
        minSwapSat: 1_000n, maxSwapSat: 1_000_000n, refundDeltaBlocks: 144,
        fundingConfirmations: 1, invoiceExpirySeconds: 600, currentHeight: 500,
        totalFeeSat: 10n, flatFeeSat: 10n, feePpm: 0, minerFeeSat: 0n,
        invoiceAmountMsat: invoice * 1000n,
      });
      this.receive!({
        peerPubkey, version: message.BEIGNET_CUSTOM_PROTOCOL_VERSION,
        subtype: message.BeignetCustomSubtype.SWAP_QUOTE, payload: sdk.Buffer.from(reply)
      });
    }
  }
  const engine = await createBrowserEngine(
    { mode: 'quotes', network: 'mainnet', provider: mainnetProvider },
    () => {}, async () => ({ ...sdk, BrowserPeerLink: Peer })
  );
  t.after(() => engine.close());
  const reverse = await engine.quote('reverse', 100000);
  const submarine = await engine.quote('submarine', 100000);
  assert.equal(reverse.invoiceSat, 100010);
  assert.equal(submarine.invoiceSat, 99890);
  assert.ok(reverse.allowed && submarine.allowed);
});

test('the browser bundle verifies LND and Esplora and reopens encrypted recovery data', {
  skip: !globalThis.navigator?.locks && 'Requires Web Locks'
}, async t => {
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const settings = {
    mode: 'wallet', network: 'regtest', provider: '02' + 'ab'.repeat(32) + '@wss://peer.invalid',
    lndUrl: 'https://lnd.invalid', chainUrl: 'https://chain.invalid/api',
    macaroonHex: 'abba', passphrase: 'test vault passphrase'
  } as const;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const key = new Headers(init.headers).get('Grpc-Metadata-macaroon');
    if (url === settings.chainUrl + '/block-height/0') {
      assert.equal(key, null);
      return new Response('0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206');
    }
    assert.equal(url, settings.lndUrl + '/v1/getinfo');
    assert.equal(key, settings.macaroonHex);
    return Response.json({ identity_pubkey: '03' + 'cd'.repeat(32), chains: [{ network: 'regtest' }] });
  });
  class OfflinePeer extends sdk.BrowserPeerLink {
    override async connectNode() { throw new Error('Provider offline'); }
  }
  const start = (vault: 'open' | 'restore' | 'create', backup?: string) =>
    createBrowserEngine({ ...settings, vault, backup }, () => {}, async () => ({ ...sdk, BrowserPeerLink: OfflinePeer }));
  const fresh = await start('create');
  t.after(() => fresh.close());
  assert.equal(fresh.snapshot().connection.node, 'lnd');
  await assert.rejects(start('open'), /another tab/);
  const backup = sdk.BrowserVault.exportBackup();
  assert.ok(!backup.includes(settings.passphrase));
  await fresh.close();
  const reopened = await start('open');
  await reopened.close();
  saved.clear();
  const restored = await start('restore', backup);
  await restored.close();
});
