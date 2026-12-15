import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { BeignetClient, NoisePeerLink } from 'roux';
import { createLiquidity, type FundingQuote, type Grant, type JitQuote } from '../server/liquidity.js';
import type { Connection } from '../shared.js';

const wallet: Connection = {
  mode: 'wallet', provider: 'provider', node: 'lnd', connected: true, network: 'regtest', transport: 'TCP'
};

test('demo funding requires a review and refuses reuse, invalid inputs and unsupported requests', async t => {
  const service = createLiquidity(undefined, () => ({ ...wallet, mode: 'demo', node: 'demo' }));
  t.after(() => service.close());
  const query = {
    action: 'funding', request: 'bitcoin:?bgnq=demo-' + randomUUID(), maxFeeSat: 200
  };
  await assert.rejects(service.action({ ...query, request: 'bad' }), /sample request/);
  await assert.rejects(service.action({ ...query, maxFeeSat: -1 }), /whole sats/);
  await assert.rejects(service.action({ ...query, amountSat: 1.5 }), /whole sats/);
  const inspection = await service.action(query) as FundingQuote;
  assert.equal(inspection.token, undefined);
  const offer = await service.action({ ...query, amountSat: 20000 }) as FundingQuote;
  assert.ok(offer.token);
  const confirm = { action: 'confirm', token: offer.token };
  const result = await service.action(confirm);
  assert.deepEqual(result, { status: 'CONFIRMED', caution: false });
  await assert.rejects(service.action(confirm), /expired/);
  await assert.rejects(service.action(query), /already exists/);
});

test('JIT checks node identity and pins the quoted fee ceilings for approval', async t => {
  let node = 'standalone';
  const calls: object[] = [];
  const client = {
    directFunding: { start() {}, payments: () => [] },
    nodeIdHex: () => node, lightningNodeIdHex: () => 'lnd',
    jit: {
      quote: async () => ({
        accepted: true, withinCeilings: true, feeSats: 13n, fundingSats: 50000n,
        flatFeeSat: 3n, feePpm: 100
      }),
      authorize: async (_: string, params: object) => {
        calls.push(params);
        return { openingFeeSats: () => 13n, lndHopHint: () => ({ chan_id: '9' }), minFinalCltvExpiry: 72 };
      }
    }
  } as unknown as BeignetClient;
  const service = createLiquidity(client, () => wallet);
  t.after(() => service.close());
  const query = { action: 'jit', amountSat: 100000 };
  const standalone = await service.action(query) as JitQuote;
  assert.equal(standalone.token, undefined);
  node = 'lnd';
  const { token } = await service.action(query) as JitQuote;
  assert.ok(token);
  assert.equal(calls.length, 0);
  const grant = await service.action({ action: 'confirm', token, amountSat: 999999 }) as Grant;
  assert.deepEqual(calls, [{
    maxAmountSat: 100000, expectedTotalSat: 100000, expirySeconds: 3600, maxFlatFeeSat: 3n, maxFeePpm: 100
  }]);
  assert.deepEqual(grant.invoiceParams, {
    value: '100000', route_hints: [{ hop_hints: [{ chan_id: '9' }] }], cltv_expiry: '72'
  });
  await assert.rejects(service.action({ action: 'confirm', token }), /expired/);
});

test('funding uses reviewed terms once and exposes only safe history fields', async t => {
  const sends: unknown[] = [];
  const ledger = [{
    requestId: 'old', amountSat: '4000', createdAt: 1, status: 'SIGNED_PENDING',
    witness: ['secret'], receiptPreimage: 'secret', changeScript: 'secret'
  }];
  let reconciled = false;
  const client = {
    directFunding: {
      start() {}, payments: () => ledger, async reconcile() { reconciled = true; },
      inspect: () => ({
        amountSat: 10000n, requestIdHex: 'new', receiverNodeIdHex: 'receiver',
        expiresAt: Date.now() + 10_000,
        transports: [{ supported: true, host: 'receiver.example', port: 9735 }]
      }),
      quote: () => ({ amountSat: 10000n }),
      async pay(request: string, options: object) {
        sends.push({ request, options });
        return { status: 'SIGNED_PENDING', caveat: 'secret', rawTxHex: 'secret' };
      }
    }
  } as unknown as BeignetClient;
  const service = createLiquidity(client, () => wallet);
  t.after(() => service.close());
  assert.ok(reconciled);
  const history = await service.action({ action: 'history' });
  assert.doesNotMatch(JSON.stringify(history), /secret/);
  const query = { action: 'funding', request: 'signed-request', maxFeeSat: 50 };
  const first = await service.action(query) as FundingQuote;
  const second = await service.action(query) as FundingQuote;
  assert.equal(first.amountSat, 10000);
  assert.equal(sends.length, 0);
  const a = service.action({ action: 'confirm', token: first.token, request: 'other', maxFeeSat: 800 });
  const b = service.action({ action: 'confirm', token: second.token });
  await assert.rejects(b, /already exists/);
  assert.deepEqual(await a, { status: 'SIGNED_PENDING', caution: true });
  assert.deepEqual(sends, [{ request: 'signed-request', options: { maxTotalFeeSat: 50 } }]);
});

test('wallet-free quote mode verifies requests offline and cannot confirm', async t => {
  const network = 'regtest';
  const client = new BeignetClient({ network, link: new NoisePeerLink({ network }) });
  const service = createLiquidity(client, () => ({ ...wallet, mode: 'quotes', node: 'standalone' }));
  t.after(async () => { await service.close(); await client.close(); });
  await assert.rejects(service.action({ action: 'funding', request: 'invalid' }), /signed request/);
  await assert.rejects(service.action({ action: 'confirm', token: randomUUID() }), /expired/);
});
