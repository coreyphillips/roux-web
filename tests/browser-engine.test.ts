import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SWAP_DEFAULT_POLICY, isTerminalReverseSwapState, isTerminalSubmarineSwapState, parseNodeUri
} from 'roux';
import { createBrowserEngine } from '../web/browserEngine.js';
import { mainnetProvider } from '../shared.js';

const network = 'regtest';
const provider = '02' + 'ab'.repeat(32);
const nodeId = '03' + 'cd'.repeat(32);
const settings = {
  mode: 'wallet', network, provider: provider + '@wss://node.invalid/ws',
  lndUrl: 'https://lnd.invalid', chainUrl: 'https://chain.invalid/api',
  macaroonHex: 'abcd', passphrase: 'testing only', vault: 'open'
} as const;

// Exercise the browser session boundary without contacting any peers or nodes.
function fixture(failure?: string) {
  const events: string[] = [];
  const key = new Uint8Array(32).fill(5);
  const binding = { network, nodeId, provider, passphrase: settings.passphrase };
  function step(name: string) {
    events.push(name);
    if (failure === name) throw new Error('sensitive wallet error');
  }
  class BrowserVault {
    static async open(options: object) {
      assert.deepEqual(options, binding);
      step('open');
      return new BrowserVault();
    }
    static async create(options: object) {
      assert.deepEqual(options, binding);
      step('create');
      return new BrowserVault();
    }
    static async restore(options: object, backup: string) {
      assert.deepEqual(options, binding);
      assert.equal(backup, 'encrypted');
      step('restore');
      return new BrowserVault();
    }
    peerKey() { step('peer key'); return key; }
    async close() { step('lock'); }
  }
  class BrowserPeerLink {
    connected = false;
    constructor({ privateKey }: { privateKey?: Uint8Array }) {
      assert.equal(privateKey, events.includes('peer key') ? key : undefined);
    }
    async connectNode() { step('dial'); this.connected = true; }
    isPeerConnected() { return this.connected; }
    async close() { step('disconnect'); }
  }
  class BrowserLndWallet {
    async connect() { step('node'); return nodeId; }
    close() { step('forget credentials'); }
  }
  class EsploraChain {
    async verifyNetwork() { step('verify'); }
    close() { step('close chain'); }
  }
  class SwapClient {
    policy = SWAP_DEFAULT_POLICY;
    constructor(options: Record<string, unknown>) {
      if (options.storage) {
        assert.ok(options.storage instanceof BrowserVault);
        assert.ok(options.payer instanceof BrowserLndWallet);
        assert.equal(options.payer, options.funder);
        assert.equal(options.payer, options.invoiceSource);
        assert.ok(options.chain instanceof EsploraChain);
      } else {
        assert.equal(options.refuseEphemeralStorage, true);
      }
    }
    reverse = {
      list: () => [],
      onChange: () => () => {},
      async resume() { step('recover'); return { errors: [], resumed: [], needsPayment: [] }; }
    };
    submarine = {
      ...this.reverse,
      async resume() { return { errors: [], resumed: [], needsFunding: [] }; }
    };
    async quote() {
      step('quote');
      return { totalFeeSat: 300n, accepted: true, withinPolicy: true, minSwapSat: 10000n, maxSwapSat: 5000000n };
    }
    async stop() { step('park'); }
  }
  const sdk = {
    BrowserVault, BrowserVaultError: class extends Error {}, BrowserLndWallet, EsploraChain,
    BrowserPeerLink, SwapClient, isTerminalReverseSwapState, isTerminalSubmarineSwapState, parseNodeUri
  };
  const load = async () => sdk as unknown as typeof import('roux/browser');
  return { events, key, load };
}

test('browser quotes use a standalone peer without opening any wallet', async t => {
  const { events, load } = fixture();
  const engine = await createBrowserEngine({ mode: 'quotes', network: 'mainnet', provider: mainnetProvider }, () => {}, load);
  t.after(() => engine.close());
  assert.equal(engine.snapshot().connection.transport, 'Iroh');
  const quote = await engine.quote('reverse', 100000);
  assert.equal(quote.invoiceSat, 100300);
  await assert.rejects(engine.prepare('reverse', 100000, 300), /Connect a wallet/);
  assert.deepEqual(events, ['dial', 'quote']);
});

test('vault binds to the checked node, network and provider before recovery and locks last', async () => {
  for (const vault of ['create', 'open', 'restore'] as const) {
    const { events, load, key } = fixture();
    const engine = await createBrowserEngine({ ...settings, vault, backup: 'encrypted' }, () => {}, load);
    assert.equal(engine.snapshot().connection.node, 'lnd');
    assert.deepEqual(events, ['verify', 'node', vault, 'peer key', 'recover', 'dial']);
    const quote = engine.quote('submarine', 100000);
    await Promise.all([engine.close(), engine.close()]);
    assert.equal((await quote).invoiceSat, 99600);
    assert.deepEqual(events.slice(6), ['quote', 'park', 'disconnect', 'forget credentials', 'close chain', 'lock']);
    assert.ok(key.every(value => value === 0));
    await assert.rejects(engine.reconnect(), /locked/);
  }
});

test('verification failures release resources without dialing or displaying credential errors', async () => {
  for (const step of ['verify', 'node', 'peer key']) {
    const { events, load } = fixture(step);
    await assert.rejects(createBrowserEngine(settings, () => {}, load), /Unable to verify|Cannot start/);
    assert.ok(!events.includes('dial'));
    assert.ok(events.includes('close chain'));
    assert.equal(events.includes('forget credentials'), step !== 'verify');
    assert.equal(events.includes('lock'), step === 'peer key');
  }
});

test('a failed quote connection parks the engine and closes the peer', async () => {
  const { events, load } = fixture('dial');
  await assert.rejects(createBrowserEngine({
    mode: 'quotes', network: 'mainnet', provider: mainnetProvider
  }, () => {}, load), /Could not connect/);
  assert.deepEqual(events.slice(-2), ['park', 'disconnect']);
});
