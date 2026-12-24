import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test, type TestContext } from 'node:test';
import { decodeRawTransaction, Network } from 'beignet';
import { crypto, invoice, message, swaps } from 'beignet/lightning';
import * as sdk from 'roux/browser';
import { mainnetProvider } from '../shared.js';
import {
  bitcoinAmount, bitcoinUri, createExternalEngine, defaults, fromPaymentLink, parseAmount, SwapInputError, type ExternalConfig
} from '../web/external.js';
import { preferredConfig, rememberConfig, removeProvider, saveProvider } from '../web/providers.js';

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

function transaction(raw: string) {
  const parsed = decodeRawTransaction(raw, Network.bitcoin);
  assert.ok(parsed.isOk());
  return { raw, txid: parsed.value.txid, block: 0 };
}

function fundingTransaction(address: string, value: number) {
  const script = sdk.toOutputScript(address, 'mainnet');
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(BigInt(value));
  const raw = '0200000001' + 'ab'.repeat(32) + '0000000000ffffffff01' +
    amount.toString('hex') + '22' + script.toString('hex') + '00000000';
  return { address, value, ...transaction(raw) };
}

// Exercise the actual browser engine, encrypted vault, and SDK verification.
// Only the provider transport, storage medium, and Esplora responses are local doubles.
function fixture(t: TestContext) {
  const saved = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key)
  } });
  const unexpected: string[] = [];
  const network = {
    tip: height, heightReads: 0, dials: 0, disconnected: false, refusing: false, mute: false, unavailable: false,
    deposit: undefined as ReturnType<typeof fundingTransaction> | undefined,
    claim: undefined as ReturnType<typeof transaction> | undefined, loseReply: false, broadcasts: 0,
    settledClaimTxid: undefined as string | undefined
  };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (network.loseReply && init.method === 'POST' && url === config.chainUrl + '/tx') {
      network.broadcasts++;
      network.claim = transaction(String(init.body));
      throw new Error('Lost response');
    }
    if (init.method === 'GET' && url.startsWith(config.chainUrl + '/')) {
      const path = url.slice(config.chainUrl.length);
      if (path === '/block-height/0') return new Response('000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f');
      if (path === '/blocks/tip/height') {
        network.heightReads++;
        if (network.unavailable) throw new Error('Private chain error');
        return new Response(String(network.tip));
      }
      if (path === '/fee-estimates') return Response.json({ 2: 2 });
      if (path === '/tx/' + 'ff'.repeat(32) + '/hex') return new Response(null, { status: 404 });
      if (path === '/tx/' + 'ee'.repeat(32) + '/hex') return new Response(null, { status: 503 });
      const deposit = network.deposit;
      if (deposit && path === '/address/' + deposit.address + '/utxo') {
        return Response.json([{ txid: deposit.txid, value: deposit.value, vout: 0 }]);
      }
      if (deposit && path === '/tx/' + deposit.txid + '/outspend/0') {
        return Response.json(network.claim ? { spent: true, txid: network.claim.txid } : { spent: false });
      }
      for (const tx of [deposit, network.claim]) {
        if (!tx) continue;
        const { txid, raw, block } = tx;
        const hash = 'cb'.repeat(32);
        if (path === '/tx/' + txid + '/hex') return new Response(raw);
        if (path === '/tx/' + txid + '/status') return Response.json(block
          ? { confirmed: true, block_height: block, block_hash: hash } : { confirmed: false });
        if (path === '/block-height/' + block) return new Response(hash);
      }
      if (/^\/address\/bc1q[0-9a-z]+\/(utxo|txs)$/.test(path)) return Response.json([]);
    }
    unexpected.push(url);
    throw new Error('Unexpected HTTP request');
  });
  const offered = { invoice: '', deposit: '', creates: 0 };
  class Peer extends sdk.BrowserPeerLink {
    connected = false;
    callbacks = new Set<(frame: sdk.ICustomMessage) => void>();
    override async connectNode() {
      network.dials++;
      if (network.refusing) throw new Error('Private peer error');
      network.disconnected = false;
      this.connected = true;
    }
    override isPeerConnected() { return this.connected && !network.disconnected; }
    override onCustomMessage(cb: (frame: sdk.ICustomMessage) => void) {
      this.callbacks.add(cb);
      return () => { this.callbacks.delete(cb); };
    }
    override sendCustomMessage(peerPubkey: string, subtype: number, payload: Buffer) {
      const data = Buffer.from(payload);
      const reply = (kind: number, bytes: Buffer) => {
        if (network.mute) return;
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
        if (network.deposit && network.settledClaimTxid) {
          return reply(wire.SWAP_STATUS, swaps.encodeSwapStatus({
            requestId, swapId, found: true, state: swaps.SwapWireState.SETTLED, currentHeight: network.tip,
            fundingTxid: Buffer.from(network.deposit.txid, 'hex'), fundingVout: 0,
            fundingHeight: network.deposit.block, fundingConfirmations: 1,
            resolutionKind: swaps.SwapWireResolutionKind.CLAIM,
            resolutionTxid: Buffer.from(network.settledClaimTxid, 'hex'), resolutionConfirmations: 0
          }));
        }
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
        offered.deposit = contract.address;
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
  const start = (settings: ExternalConfig = config) => {
    const engine = createExternalEngine(settings, () => true, async () => ({ ...sdk, BrowserPeerLink: Peer }));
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
  return { start, saved, offered, network };
}

function browserEvents(t: TestContext) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  for (const [key, value] of Object.entries({ window, document })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { window, document };
}

test('changing, forgetting or resetting a provider leaves a locked swap recoverable with its original key', needsLocks, async t => {
  const { start, saved, offered } = fixture(t);
  const engine = start();
  const review = await engine.review({ direction: 'reverse', amountSat: 100_000, address });
  await engine.unlock({ ...access, vault: 'create' });
  const id = await engine.create(review);
  await engine.close();
  const locked = new Map(saved);

  const other = { ...config, provider: crypto.getPublicKey(Buffer.alloc(32, 1)).toString('hex') + '@wss://other.invalid' };
  saveProvider({...other, name: 'Other'});
  const second = start(rememberConfig(other));
  assert.equal(await second.hasVault(), false);
  await second.close();
  removeProvider(other);
  rememberConfig(defaults);
  assert.deepEqual(saved, locked);

  rememberConfig(config);
  const resumed = start(preferredConfig());
  assert.equal(await resumed.hasVault(), true);
  await resumed.unlock({ ...access, vault: 'open' });
  assert.equal(resumed.snapshot().swaps[0].id, id);
  assert.equal(offered.creates, 1);
});

test('wake events join a single recovery check and stop on lock', needsLocks, async t => {
  const { start, network } = fixture(t);
  const { window, document } = browserEvents(t);
  const engine = start();
  await assert.rejects(engine.refresh(), /Unlock/);
  await engine.unlock({ ...access, vault: 'create' });
  assert.equal(engine.currentHeight, height);
  assert.ok(engine.heightUpdatedAt);
  document.visibilityState = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(engine.refreshing, false);
  for (const [target, name] of [
    [window, 'online'], [window, 'pageshow'], [document, 'visibilitychange']
  ] as const) {
    const { heightReads, dials } = network;
    network.tip++;
    network.disconnected = true;
    document.visibilityState = 'visible';
    target.dispatchEvent(new Event(name));
    assert.equal(engine.refreshing, true);
    window.dispatchEvent(new Event('online'));
    const check = engine.refresh();
    assert.equal(engine.refresh(), check);
    await check;
    assert.equal(engine.refreshing, false);
    assert.equal(engine.currentHeight, network.tip);
    assert.equal(network.dials, dials + 1);
    assert.equal(network.heightReads, heightReads + 1);
  }
  await engine.close();
  for (const name of ['beforeunload', 'online', 'pageshow']) assert.equal(getEventListeners(window, name).length, 0);
  assert.equal(getEventListeners(document, 'visibilitychange').length, 0);
  await assert.rejects(engine.refresh(), /Unlock/);
});

test('reopening during a failed chain check recovers an existing deposit on reconnect', needsLocks, async t => {
  const { start, network, offered } = fixture(t);
  const { window } = browserEvents(t);
  const engine = start();
  const review = await engine.review({ direction: 'submarine', invoice: bolt11(), address });
  await engine.unlock({ ...access, vault: 'create' });
  const id = await engine.create(review);
  engine.backup();
  await engine.payment(id);
  network.deposit = fundingTransaction(offered.deposit, review.amountSat);
  await engine.refresh();
  const pending = engine.snapshot().swaps[0];
  assert.equal(pending.state, 'FUNDING');
  assert.equal(pending.fundingTxid, network.deposit.txid);
  assert.equal(pending.fundingHeight, undefined);
  await engine.close();

  network.unavailable = true;
  const reopened = start();
  await reopened.unlock({ ...access, vault: 'open' });
  assert.ok(reopened.unlocked);
  assert.equal(reopened.currentHeight, undefined);
  assert.ok(reopened.syncIssue);
  assert.ok(reopened.snapshot().swaps[0].syncIssue);
  await assert.rejects(reopened.refresh(), /^Error: Could not verify all swaps\. Roux will retry\. Do not pay again\.$/);

  network.unavailable = false;
  network.deposit.block = ++network.tip;
  window.dispatchEvent(new Event('online'));
  assert.ok(reopened.refreshing);
  await reopened.refresh();
  const funded = reopened.snapshot().swaps[0];
  assert.equal(funded.id, id);
  assert.equal(funded.state, 'FUNDED');
  assert.equal(funded.fundingHeight, network.tip);
  assert.equal(funded.claimTxid, undefined);
  assert.equal(funded.refundTxid, undefined);
  assert.equal(funded.syncIssue, false);
  assert.equal(reopened.syncIssue, false);
  reopened.backup();
  await assert.rejects(reopened.payment(id), /no longer available/);
  assert.equal(offered.creates, 1);
});

test('reverse recovery distinguishes provider settlement from Bitcoin confirmation after a lost broadcast reply', needsLocks, async t => {
  const { start, network, offered } = fixture(t);
  const { window } = browserEvents(t);
  const engine = start();
  const review = await engine.review({ direction: 'reverse', amountSat: 100_000, address });
  await engine.unlock({ ...access, vault: 'create' });
  const id = await engine.create(review);
  engine.backup();
  await engine.payment(id);
  engine.markPaymentSent(id);
  network.deposit = fundingTransaction(offered.deposit, review.amountSat);
  await engine.refresh();
  const pending = engine.snapshot().swaps[0];
  assert.equal(pending.fundingTxid, network.deposit.txid);
  assert.equal(pending.fundingHeight, undefined);
  assert.equal(pending.claimTxid, undefined);
  assert.equal(network.broadcasts, 0);

  network.loseReply = true;
  network.deposit.block = ++network.tip;
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('pageshow'));
  await engine.refresh();
  assert.equal(network.broadcasts, 1);
  assert.ok(network.claim);
  const publishing = engine.snapshot().swaps[0];
  assert.equal(publishing.fundingHeight, network.deposit.block);
  assert.ok(publishing.publishing);
  assert.equal(publishing.claimTxid, undefined);
  assert.equal(publishing.lightningSettlement, undefined);
  assert.equal(publishing.txid, network.deposit.txid);
  await engine.close();

  network.loseReply = false;
  network.settledClaimTxid = 'fe'.repeat(32);
  const reopened = start();
  await reopened.unlock({ ...access, vault: 'open' });
  await reopened.refresh();
  const observed = reopened.snapshot().swaps[0];
  assert.equal(observed.state, 'CLAIM_BROADCAST');
  assert.equal(observed.claimTxid, network.claim.txid);
  assert.equal(observed.claimHeight, undefined);
  assert.equal(observed.publishing, false);
  assert.equal(observed.lightningSettlement, undefined);
  assert.equal(network.broadcasts, 1);
  await reopened.close();

  const chain = new sdk.EsploraChain(config.chainUrl, config.network);
  t.after(() => chain.close());
  assert.equal(await chain.confirmations('ff'.repeat(32)), null);
  await assert.rejects(chain.confirmations('ee'.repeat(32)), /503/);
  assert.equal(await chain.confirmations(network.claim.txid), 0);

  network.settledClaimTxid = network.claim.txid;
  const reported = start();
  await reported.unlock({ ...access, vault: 'open' });
  await reported.refresh();
  const advisory = reported.snapshot().swaps[0];
  assert.equal(advisory.lightningSettlement, 'provider');
  assert.equal(advisory.state, 'CLAIM_BROADCAST');
  assert.equal(advisory.claimTxid, network.claim.txid);
  assert.equal(advisory.claimHeight, undefined);
  assert.equal(network.broadcasts, 1);
  await reported.close();

  // The encrypted vault retains the report even if the provider forgets the swap.
  network.settledClaimTxid = undefined;
  const resumed = start();
  await resumed.unlock({ ...access, vault: 'open' });
  assert.equal(resumed.snapshot().swaps[0].lightningSettlement, 'provider');
  assert.equal(resumed.snapshot().swaps[0].state, 'CLAIM_BROADCAST');
  assert.equal(network.broadcasts, 1);
  network.claim.block = ++network.tip;
  assert.equal(await chain.confirmations(network.claim.txid), 1);
  await resumed.refresh();
  const claimed = resumed.snapshot().swaps[0];
  assert.equal(claimed.state, 'CLAIMED');
  assert.equal(claimed.claimTxid, network.claim.txid);
  assert.equal(claimed.claimHeight, network.claim.block);
  assert.equal(claimed.txid, network.claim.txid);
  assert.equal(claimed.providerRefunded, false);
  assert.equal(claimed.unknownSpend, false);
  assert.equal(network.broadcasts, 1);
  assert.equal(offered.creates, 1);
});

test('whole-sat entries accept thousands separators and reject ambiguous pastes', () => {
  assert.equal(parseAmount('1234'), 1234);
  assert.equal(parseAmount(' 1,234,567 '), 1234567);
  assert.equal(parseAmount('2,100,000,000,000,000'), 2100000000000000);
  for (const value of ['', '0', '-42', '1,2', '1.234', '1234,567', '1e4', '100 sats', '2,100,000,000,000,001']) {
    assert.ok(Number.isNaN(parseAmount(value)), value);
  }
});

test('field errors point to the offending input before any provider request', async t => {
  const { start, network } = fixture(t);
  const engine = start();
  const field = (name: string) => (error: unknown) => error instanceof SwapInputError && error.field === name;
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: NaN, address }), field('amount'));
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 1000, address: testnet }), field('address'));
  await assert.rejects(engine.review({ direction: 'submarine', invoice: 'bad', address }), field('invoice'));
  assert.equal(network.dials, 0);
});

test('an unreachable provider keeps the review for a retry, but a sent request never does', needsLocks, async t => {
  const { start, network, offered } = fixture(t);
  const engine = start();
  const review = await engine.review({ direction: 'submarine', invoice: bolt11(), address });
  await engine.unlock({ ...access, vault: 'create' });
  assert.ok(engine.canCreate(review));
  network.disconnected = network.refusing = true;
  await assert.rejects(engine.create(review), /Cannot reach/);
  assert.equal(offered.creates, 0);
  assert.equal(engine.snapshot().swaps.length, 0);
  assert.ok(engine.canCreate(review));
  assert.ok(!engine.canCreate({ ...review }));
  network.refusing = false;
  network.mute = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lost = assert.rejects(engine.create(review), /Check history/);
  for (let i = 0; i < 20; i++) { await new Promise(setImmediate); t.mock.timers.tick(60_000); }
  await lost;
  t.mock.timers.reset();
  assert.ok(!engine.canCreate(review));
  await assert.rejects(engine.create(review), /review a fresh quote/);
});

test('payment links copied from a wallet yield only the address or invoice', async t => {
  const { start } = fixture(t);
  const invoice = bolt11();
  const link = 'bitcoin:' + address + '?amount=0.5&label=Savings&lightning=' + invoice;
  assert.equal(fromPaymentLink(' ' + address + ' ', 'address'), address);
  assert.equal(fromPaymentLink(link, 'address'), address);
  assert.equal(fromPaymentLink(link, 'invoice'), invoice);
  assert.equal(fromPaymentLink('BITCOIN:' + address.toUpperCase() + '?LIGHTNING=' + invoice.toUpperCase(), 'invoice'), invoice.toUpperCase());
  assert.equal(fromPaymentLink('LIGHTNING:' + invoice, 'invoice'), invoice);
  // Leave anything ambiguous or not understood unchanged so validation rejects it.
  for (const text of ['bitcoin:' + address, link + '&lightning=' + invoice, link + '&req-example=1']) {
    assert.equal(fromPaymentLink(text, 'invoice'), text);
  }
  assert.equal(fromPaymentLink(link + '&req-example=1', 'address'), link + '&req-example=1');

  const engine = start();
  const reverse = await engine.review({ direction: 'reverse', amountSat: 100_000, address: link });
  assert.equal(reverse.address, address);
  assert.equal(reverse.amountSat, 100_000);
  const submarine = await engine.review({ direction: 'submarine', invoice: link, address: 'bitcoin:' + address });
  assert.equal(submarine.address, address);
  assert.equal(submarine.invoice, invoice);
  assert.equal(submarine.invoiceSat, 100_000);
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 100_000, address: 'bitcoin:' + testnet }), /for mainnet/);
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 100_000, address: link + '&req-example=1' }), /for mainnet/);
});

test('amounts outside the provider range point to the field and suggest the nearest limit', async t => {
  const { start } = fixture(t);
  const engine = start();
  const limited = (field: string, nearestSat?: number) => (error: unknown) => error instanceof SwapInputError &&
    error.field === field && error.nearestSat === nearestSat && /between 1,000 and 1,000,000 sats/.test(error.message);
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 999, address }), limited('amount', 1_000));
  await assert.rejects(engine.review({ direction: 'reverse', amountSat: 1_000_001, address }), limited('amount', 1_000_000));
  for (const amountMsat of [500_000n, 1_000_000_000n]) {
    await assert.rejects(engine.review({ direction: 'submarine', invoice: bolt11({ amountMsat }), address }), limited('invoice'));
  }
});

test('the copied BTC amount matches the payment request exactly', () => {
  for (const [sat, btc] of [[1, '0.00000001'], [100_350, '0.00100350'], [123_456_789, '1.23456789'], [2_100_000_000_000_000, '21000000.00000000']] as const) {
    assert.equal(bitcoinAmount(sat), btc);
    assert.equal(bitcoinUri(address, sat), 'bitcoin:' + address + '?amount=' + btc);
  }
});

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
    assert.equal(engine.snapshot().swaps[0].paymentSent, false);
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
    const state = engine.snapshot().swaps[0].state;
    engine.markPaymentSent(id);
    assert.equal(engine.snapshot().swaps[0].state, state);
    assert.equal(engine.snapshot().swaps[0].paymentSent, true);
    assert.equal(saved.size, 1);
    await assert.rejects(engine.payment(id), /Do not pay again/);
    await engine.close();
    assert.throws(() => engine.markPaymentSent(id), /Unlock/);
    const reopened = start();
    await reopened.unlock({ ...access, vault: 'open' });
    assert.equal(reopened.snapshot().swaps[0].id, id);
    assert.equal(reopened.snapshot().swaps[0].paymentSent, true);
    reopened.backup();
    await assert.rejects(reopened.payment(id), /Do not pay again/);
    await reopened.close();
    saved.clear();
    const restored = start();
    await restored.unlock({ ...access, vault: 'restore', backup });
    assert.equal(restored.snapshot().swaps[0].id, id);
    assert.equal(restored.snapshot().swaps[0].paymentSent, false);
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
