import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BitcoinCoreChain, SWAP_DEFAULT_POLICY, type BeignetClient } from 'roux';
import { createWallet, startWallet } from '../server/wallet.js';
import type { Direction } from '../shared.js';

const peer = '02' + 'ac'.repeat(32);

function handle(direction: Direction, id: string, patch: object = {}) {
  const data = {
    swapIdHex: id, providerNodeIdHex: peer, state: 'CREATED',
    createdAt: Date.now(), invoiceExpiresAt: Math.floor(Date.now() / 1000) + 3600,
    refundHeight: 1144, providerFundingConfirmations: 2, onchainAmountSat: '100000',
    invoiceAmountMsat: direction === 'reverse' ? '100300000' : '99600000',
    totalFeeSat: direction === 'reverse' ? '300' : '400',
    ...(direction === 'submarine' ? { providerExpiresAt: Math.floor(Date.now() / 1000) + 300 } : {}),
    preimageHex: 'sensitive', claimPrivkeyHex: 'sensitive', bolt11: 'sensitive',
    refundPrivkeyHex: 'sensitive', lastError: 'sensitive', ...patch,
  };
  const calls: unknown[] = [];
  return {
    swapIdHex: id, calls, data, record: () => data,
    async run(opts?: unknown) { calls.push(['run', opts]); },
    async fund() { calls.push('fund'); },
  };
}

async function fixture(t: TestContext, options: {
  quotes?: boolean; offline?: boolean; tip?: number;
  reverse?: ReturnType<typeof handle>[]; submarine?: ReturnType<typeof handle>[];
  failFirst?: string; onRetry?: () => void; currentHeight?: () => Promise<number>;
} = {}) {
  const reverse = options.reverse ?? [];
  const submarine = options.submarine ?? [];
  const resumes: unknown[] = [];
  const creates: unknown[] = [];
  const network = (direction: Direction, list: typeof reverse) => ({
    list: () => list,
    get: (id: string) => list.find(s => s.swapIdHex === id),
    onChange: () => () => {},
    async resume(params: unknown) {
      resumes.push(params);
      if (options.failFirst && resumes.length === 1) {
        return { resumed: [], needsPayment: list.filter(s => s.swapIdHex !== options.failFirst),
          errors: [{ swapIdHex: options.failFirst, error: 'sensitive' }] };
      }
      if (resumes.length === 3) options.onRetry?.();
      const report = { errors: [], resumed: [] };
      return direction === 'reverse' ? { ...report, needsPayment: list } : {
        ...report, needsFunding: list, fundingUnknown: [],
      };
    },
    async create(_peer: string, params: unknown) {
      creates.push(params);
      const swap = handle(direction, (list.length + 1).toString().padStart(32, direction === 'reverse' ? 'a' : 'b'));
      list.push(swap);
      return swap;
    },
  });
  const client = {
    async open() {}, async close() {}, async lightningNodeIdHex() { return peer; },
    isConnected: () => !options.offline,
    async connect() { throw new Error('sensitive'); },
    swaps: {
      policy: { ...SWAP_DEFAULT_POLICY, chainPollMs: 10 },
      reverse: network('reverse', reverse),
      submarine: network('submarine', submarine),
      async quote() {
        return { accepted: true, withinPolicy: true, minSwapSat: 1000n, maxSwapSat: 1000000n,
          totalFeeSat: 300n, fundingConfirmations: 2 };
      },
    },
  } as unknown as BeignetClient;
  const engine = await startWallet({
    client, network: 'regtest', node: options.quotes ? 'standalone' : 'lnd',
    provider: peer + '@example.invalid:9735', notify() {},
    chain: options.quotes ? undefined : { currentHeight: options.currentHeight ?? (async () => options.tip ?? 1000) },
  });
  t.after(() => engine.close());
  return { engine, reverse, submarine, resumes, creates };
}

test('quotes include the submarine invoice allowance and never unlock the wallet', async t => {
  const { engine, creates, resumes } = await fixture(t, { quotes: true });
  assert.deepEqual(await engine.quote('submarine', 100000), {
    direction: 'submarine', amountSat: 100000, feeSat: 400, invoiceSat: 99600, confirmations: 2,
    allowed: true, minSat: 1000, maxSat: 1000000, reason: undefined,
  });
  assert.equal((await engine.quote('reverse', 100000)).invoiceSat, 100300);
  await assert.rejects(engine.prepare('reverse', 100000, 300), /Connect a wallet/);
  await assert.rejects(engine.confirm('a'.repeat(32)), /running wallet/);
  assert.deepEqual([creates, resumes], [[], []]);
});

test('only a connected payment receipt signals settlement and the newest private attempt stays hidden', async t => {
  const funding = { txidHex: 'ab'.repeat(32) };
  const txid = 'cd'.repeat(32);
  const common = { state: 'CLAIM_BROADCAST', funding, claim: { attempts: [
    { broadcastAt: 1, txidHex: txid }, { txidHex: 'unpublished' }
  ] } };
  const paid = handle('reverse', 'a'.repeat(32), { ...common,
    payment: { status: 'succeeded', preimageHex: 'private-receipt' } });
  const pending = handle('reverse', 'b'.repeat(32), { ...common,
    payment: { status: 'succeeded' }, providerSettlement: { claimTxidHex: txid, reportedAt: 1 } });
  const { engine } = await fixture(t, { reverse: [paid, pending] });
  const { swaps } = engine.snapshot();
  assert.equal(swaps.find(s => s.id === paid.swapIdHex)?.lightningSettlement, 'wallet');
  assert.equal(swaps.find(s => s.id === pending.swapIdHex)?.lightningSettlement, undefined);
  assert.deepEqual(swaps.map(s => s.txid), [txid, txid]);
  assert.doesNotMatch(JSON.stringify(swaps), /sensitive|private-receipt|unpublished|preimage/i);
});

test('preparation verifies only, keeps secrets private and consumes approval once', async t => {
  const { engine, reverse, creates } = await fixture(t);
  const swap = await engine.prepare('reverse', 100000, 300);
  assert.deepEqual(creates, [{ amountSat: 100000, maxTotalFeeSat: 300 }]);
  assert.deepEqual(reverse[0].calls, []);
  assert.equal(swap.action, 'confirm');
  assert.equal(swap.routingLimitSat, 1003);
  const snapshot = engine.snapshot();
  assert.equal(snapshot.connection.provider, peer);
  assert.deepEqual(snapshot.swaps[0], swap);
  assert.doesNotMatch(JSON.stringify(snapshot), /sensitive|example.invalid/);
  const outcomes = await Promise.allSettled([engine.confirm(swap.id), engine.confirm(swap.id)]);
  assert.deepEqual(outcomes.map(r => r.status), ['fulfilled', 'rejected']);
  assert.deepEqual(reverse[0].calls, [['run', undefined]]);
});

test('offline provider does not block recovery, which never sends automatically', async t => {
  const sub = handle('submarine', 'b'.repeat(32));
  const unknown = handle('submarine', 'c'.repeat(32), { fundingAttempt: { error: 'sensitive' } });
  const { engine, resumes } = await fixture(t, { offline: true, submarine: [sub, unknown] });
  assert.deepEqual(resumes, [undefined, { run: true }]);
  assert.equal(engine.snapshot().swaps.find(s => s.id === unknown.swapIdHex)?.action, 'checkFunding');
  await assert.rejects(engine.confirm(unknown.swapIdHex), /not awaiting/);
  assert.deepEqual(unknown.calls, []);
  assert.deepEqual(sub.calls, []);
  await engine.confirm(sub.swapIdHex);
  assert.deepEqual(sub.calls, ['fund', ['run', { fund: false }]]);
  await assert.rejects(engine.confirm(sub.swapIdHex), /not awaiting/);
  await assert.rejects(engine.reconnect(), /Could not connect/);
});

test('a recovery retry clears errors without rearming an in-flight approval', async t => {
  const rev = handle('reverse', 'e'.repeat(32));
  const other = handle('reverse', 'f'.repeat(32));
  let advance!: (height: number) => void;
  const height = new Promise<number>(resolve => { advance = resolve; });
  let onRetry!: () => void;
  const nextPass = new Promise<void>(resolve => { onRetry = resolve; });
  const { engine } = await fixture(t, {
    reverse: [rev, other], failFirst: other.swapIdHex, onRetry, currentHeight: () => height,
  });
  const action = () => engine.snapshot().swaps.find(s => s.id === other.swapIdHex)?.action;
  assert.equal(action(), 'attention');
  const confirmation = engine.confirm(rev.swapIdHex);
  const timeout = setTimeout(() => onRetry(), 1000);
  await nextPass;
  clearTimeout(timeout);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(action(), 'confirm');
  const duplicate = engine.confirm(rev.swapIdHex);
  advance(1000);
  await assert.rejects(duplicate, /not awaiting/);
  await confirmation;
  assert.deepEqual(rev.calls, [['run', undefined]]);
});

test('a lost funding reply keeps the observer running without resending', async t => {
  const sub = handle('submarine', 'c'.repeat(32));
  sub.fund = async () => {
    Object.assign(sub.data, { fundingAttempt: { requestedAt: Date.now() } });
    throw new Error('sensitive');
  };
  const { engine } = await fixture(t, { submarine: [sub] });
  await assert.rejects(engine.confirm(sub.swapIdHex), /Check the wallet/);
  assert.deepEqual(sub.calls, [['run', { fund: false }]]);
  assert.equal(engine.snapshot().swaps[0].action, 'checkFunding');
  await assert.rejects(engine.confirm(sub.swapIdHex), /not awaiting/);
});

test('stale, ambiguous and wrong-provider records cannot be paid', async t => {
  const stale = handle('reverse', 'a'.repeat(32), { invoiceExpiresAt: 1 });
  const other = handle('reverse', 'b'.repeat(32), { providerNodeIdHex: '02' + 'ab'.repeat(32) });
  const late = handle('reverse', 'c'.repeat(32));
  const duplicate = handle('reverse', 'd'.repeat(32));
  const { engine, reverse } = await fixture(t, {
    tip: 1140, reverse: [stale, other, late, duplicate],
    submarine: [handle('submarine', duplicate.swapIdHex)],
  });
  for (const swap of reverse) {
    await assert.rejects(engine.confirm(swap.swapIdHex));
    assert.deepEqual(swap.calls, []);
  }
});

test('mainnet wallet needs separate opt-in even when TOML defaults to mainnet', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roux-wallet-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'config.toml');
  writeFileSync(file, '[Roux]\nprovider="' + peer + '@example.invalid:9735"\n[Roux.Bitcoind]\nuser="rpc"\npass="pass"\n');
  await assert.rejects(createWallet({ ROUX_CONFIG: file }, () => {}), /ROUX_ALLOW_MAINNET/);
});

test('wallet startup fails closed on a different chain or an existing store lock', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'roux-wallet-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'config.toml');
  const lock = join(dir, 'roux-swaps.json.roux-web.lock');
  writeFileSync(file, [
    'network="regtest"', '[LND]', 'macaroon="' + join(dir, 'missing') + '"',
    '[Roux]', 'provider="' + peer + '@example.invalid:9735"',
    '[Roux.Bitcoind]', 'user="rpc"', 'pass="pass"',
  ].join('\n'));
  let chain = 'main';
  t.mock.method(BitcoinCoreChain.prototype, 'rpc', async () => ({ chain }));
  const launch = () => createWallet({ ROUX_CONFIG: file }, () => {});
  await assert.rejects(launch(), /same network/);
  chain = 'regtest';
  await assert.rejects(launch(), /macaroon/);
  assert.equal(existsSync(lock), false);
  mkdirSync(lock);
  await assert.rejects(launch(), /another writer/);
  assert.equal(existsSync(lock), true);
});
