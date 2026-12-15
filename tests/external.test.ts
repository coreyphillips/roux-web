import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { crypto, invoice, message, swaps } from 'beignet/lightning';
import * as sdk from 'roux/browser';
import { mainnetProvider } from '../shared.js';
import { createExternalEngine } from '../web/external.js';

const config = { network: 'mainnet', provider: mainnetProvider, chainUrl: 'https://chain.invalid/api' } as const;
const address = 'bc1qyv3jxgeryv3jxgeryv3jxgeryv3jxgere2dw55';
const testnet = 'tb1qyv3jxgeryv3jxgeryv3jxgeryv3jxgernvka08';
const access = { passphrase: 'offline swap test passphrase', acceptMainnet: true };
const needsLocks = { skip: !globalThis.navigator?.locks && 'Requires Web Locks' };
const height = 900_000;
const fee = 10n;
const wire = message.BeignetCustomSubtype;

function bolt11(changes: Partial<Parameters<typeof invoice.encode>[0]> = {}) {
  return invoice.encode({
    network: invoice.Network.MAINNET, timestamp: Math.floor(Date.now() / 1000),
    amountMsat: 100_000_000n, paymentHash: Buffer.alloc(32, 1), paymentSecret: Buffer.alloc(32, 2),
    description: 'Offline test', expiry: 3600, minFinalCltvExpiry: 40, privateKey: Buffer.alloc(32, 3),
    ...changes
  });
}

// Exercise the actual browser engine, encrypted vault, and SDK verification.
// Only the provider transport, storage medium, and Esplora responses are local doubles.
function fixture(t: TestContext) {
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value)
  } });
  const unexpected: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'GET' && url.startsWith(config.chainUrl + '/')) {
      const path = url.slice(config.chainUrl.length);
      if (path === '/block-height/0') return new Response('000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f');
      if (path === '/blocks/tip/height') return new Response(String(height));
      if (path === '/fee-estimates') return Response.json({ 2: 2 });
      if (/^\/address\/bc1q[0-9a-z]+\/(utxo|txs)$/.test(path)) return Response.json([]);
    }
    unexpected.push(url);
    throw new Error('Unexpected HTTP request');
  });
  const offered = { invoice: '', deposit: '', creates: 0 };
  class Peer extends sdk.BrowserPeerLink {
    connected = false;
    callbacks = new Set<(frame: sdk.ICustomMessage) => void>();
    override async connectNode() { this.connected = true; }
    override isPeerConnected() { return this.connected; }
    override onCustomMessage(cb: (frame: sdk.ICustomMessage) => void) {
      this.callbacks.add(cb);
      return () => { this.callbacks.delete(cb); };
    }
    override sendCustomMessage(peerPubkey: string, subtype: number, payload: Buffer) {
      const data = Buffer.from(payload);
      const reply = (kind: number, bytes: Buffer) => {
        for (const cb of this.callbacks) cb({
          version: message.BEIGNET_CUSTOM_PROTOCOL_VERSION, peerPubkey, subtype: kind, payload: sdk.Buffer.from(bytes)
        });
      };
      if (subtype === wire.SWAP_QUOTE_REQUEST) {
        const { requestId, amountSat, direction } = swaps.decodeSwapQuoteRequest(data);
        const totalFeeSat = amountSat ? fee : 0n;
        const delta = direction === swaps.SwapWireDirection.REVERSE ? totalFeeSat : -totalFeeSat;
        return reply(wire.SWAP_QUOTE, swaps.encodeSwapQuote({
          requestId, direction, accepted: true, reason: swaps.SwapRefusalReason.NONE, currentHeight: height,
          minSwapSat: 1_000n, maxSwapSat: 1_000_000n, refundDeltaBlocks: 144, fundingConfirmations: 1,
          invoiceExpirySeconds: 600, totalFeeSat, flatFeeSat: fee, feePpm: 0, minerFeeSat: 0n,
          invoiceAmountMsat: (amountSat + delta) * 1000n
        }));
      }
      if (subtype === wire.SWAP_STATUS_REQUEST) {
        const { requestId, swapId } = swaps.decodeSwapStatusRequest(data);
        return reply(wire.SWAP_STATUS, swaps.encodeSwapStatus({
          requestId, swapId, found: false, state: swaps.SwapWireState.UNKNOWN, currentHeight: height
        }));
      }
      const key = crypto.getPublicKey(Buffer.alloc(32, 4));
      const refundHeight = height + 144;
      const timestamp = Math.floor(Date.now() / 1000);
      const terms = {
        swapId: Buffer.alloc(16, ++offered.creates), refundHeight, currentHeight: height,
        totalFeeSat: fee, minerFeeSat: 0n, fundingConfirmations: 1
      };
      if (subtype === wire.SWAP_CREATE) {
        const { requestId, paymentHash, onchainAmountSat, claimPubkey } = swaps.decodeSwapCreate(data);
        const contract = swaps.buildSwapHtlc({ paymentHash, refundHeight, claimPublicKey: claimPubkey, refundPublicKey: key });
        const invoiceAmountMsat = (onchainAmountSat + fee) * 1000n;
        offered.invoice = bolt11({ timestamp, paymentHash, amountMsat: invoiceAmountMsat, minFinalCltvExpiry: 194 });
        return reply(wire.SWAP_CREATE_ACK, swaps.encodeSwapCreateAck({
          requestId, paymentHash, accepted: true, reason: swaps.SwapRefusalReason.NONE,
          terms: { ...terms, ...contract, refundPubkey: key, invoiceAmountMsat, onchainAmountSat,
            bolt11: offered.invoice, invoiceExpiresAt: timestamp + 3600 }
        }));
      }
      assert.equal(subtype, wire.SWAP_SUBMARINE_CREATE);
      const { requestId, paymentHash, onchainAmountSat, refundPubkey, bolt11: supplied } = swaps.decodeSwapSubmarineCreate(data);
      const contract = swaps.buildSwapHtlc({ paymentHash, refundHeight, claimPublicKey: key, refundPublicKey: refundPubkey });
      offered.deposit = contract.address;
      const decoded = invoice.decode(supplied);
      return reply(wire.SWAP_SUBMARINE_CREATE_ACK, swaps.encodeSwapSubmarineCreateAck({
        requestId, paymentHash, accepted: true, reason: swaps.SwapRefusalReason.NONE,
        terms: { ...terms, ...contract, claimPubkey: key, onchainAmountSat, invoiceAmountMsat: decoded.amountMsat!,
          expiresAt: decoded.timestamp + decoded.expiry!, paymentCeilingHeight: refundHeight - 12 }
      }));
    }
  }
  const engines: ReturnType<typeof createExternalEngine>[] = [];
  const start = () => {
    const engine = createExternalEngine(config, () => true, async () => ({ ...sdk, BrowserPeerLink: Peer }));
    engines.push(engine);
    return engine;
  };
  t.after(async () => {
    try { await Promise.all(engines.map(engine => engine.close())); }
    finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
    assert.deepEqual(unexpected, []);
  });
  return { start, saved, offered };
}

test('external reviews validate network, invoice amount and lifetime without a wallet or vault', async t => {
  const { start, saved, offered } = fixture(t);
  const engine = start();
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 100_000, address: testnet }));
  await assert.rejects(engine.review({ direction: 'submarine', invoice: bolt11(), address: testnet }));
  for (const input of [
    'not an invoice', bolt11({ network: invoice.Network.TESTNET }), bolt11({ amountMsat: undefined }),
    bolt11({ amountMsat: 100_000_001n }), bolt11({ expiry: 60 })
  ]) await assert.rejects(engine.review({ direction: 'submarine', invoice: input, address }));
  const reverse = await engine.review({ direction: 'reverse', amountSat: 100_000, address });
  assert.equal(reverse.invoiceSat, 100_010);
  const supplied = bolt11();
  const submarine = await engine.review({ direction: 'submarine', invoice: 'lightning:' + supplied, address });
  assert.equal(submarine.invoice, supplied);
  assert.equal(submarine.amountSat, 100_010);
  assert.equal(submarine.invoiceSat, 100_000);
  assert.equal(submarine.feeSat, 10);
  assert.equal(submarine.confirmations, 1);
  await assert.rejects(engine.create(submarine));
  await assert.rejects(engine.unlock({ ...access, vault: 'create', acceptMainnet: false }), /mainnet/i);
  assert.equal(saved.size, 0);
  assert.equal(offered.creates, 0);
});

for (const direction of ['reverse', 'submarine'] as const) {
  test(`external ${direction} requires recovery before payment and restores without LND`, needsLocks, async t => {
    const { start, saved, offered } = fixture(t);
    const engine = start();
    const review = await engine.review(direction === 'reverse'
      ? { direction, amountSat: 100_000, address }
      : { direction, invoice: bolt11(), address });
    await engine.unlock({ ...access, vault: 'create' });
    await assert.rejects(engine.create({ ...review, amountSat: review.amountSat + 1 }), /review/i);
    const id = await engine.create(review);
    await assert.rejects(engine.create(review), /review/i);
    assert.equal(offered.creates, 1);
    assert.equal(engine.snapshot().swaps[0].address, address);
    await assert.rejects(engine.payment(id), /backup/i);
    const backup = engine.backup();
    assert.ok(backup.startsWith('roux-vault-v1:'));
    assert.ok(!backup.includes(access.passphrase));
    const payment = await engine.payment(id);
    if (direction === 'reverse') {
      assert.equal(payment.value, offered.invoice);
      assert.equal(payment.uri.toLowerCase(), 'lightning:' + offered.invoice);
      assert.equal(invoice.decode(payment.value).amountMsat, 100_010_000n);
    } else {
      assert.equal(payment.value, offered.deposit);
      assert.notEqual(payment.value, address);
      const uri = new URL(payment.uri);
      assert.equal(uri.protocol, 'bitcoin:');
      assert.equal(uri.pathname, offered.deposit);
      assert.equal(Number(uri.searchParams.get('amount')), 0.00100010);
      await assert.rejects(engine.refund(id, false), /unpaid/i);
      await assert.rejects(engine.refund(id, true), /not eligible/i);
    }
    await engine.close();
    const reopened = start();
    await reopened.unlock({ ...access, vault: 'open' });
    assert.equal(reopened.snapshot().swaps[0].id, id);
    await reopened.close();
    saved.clear();
    const restored = start();
    await restored.unlock({ ...access, vault: 'restore', backup });
    assert.equal(restored.snapshot().swaps[0].id, id);
    assert.equal(restored.snapshot().swaps[0].address, address);
    await assert.rejects(restored.payment(id), /backup/i);
    restored.backup();
    assert.deepEqual(await restored.payment(id), payment);
    const afterExpiry = Date.now() + 3601_000;
    const clock = t.mock.method(Date, 'now', () => afterExpiry);
    try { await assert.rejects(restored.payment(id), /no longer available|safe payment window/i); }
    finally { clock.mock.restore(); }
    assert.equal(offered.creates, 1);
  });
}
