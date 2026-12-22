import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import type { ChannelReview } from '../channel.js';
import { channelSession, type RunChannel } from '../regtest/session.js';

const review = (): ChannelReview => ({
  requestId: 'request', point: 'funding:0', payerPoint: 'payer:1', provider: 'peer', recipient: 'lnd',
  capacitySat: 150000, localBalanceSat: 100000, reserveSat: 1500, walletCostSat: 101000,
  feeSat: 1000, requiredConfs: 1, expiryHeight: 2123, expiresAtMs: Date.now() + 60000
});
const payment = { paymentHash: 'invoice', amountSat: 1000, channelId: '42' };
const receipt = { paymentHash: 'invoice', feeSat: 0, balanceSat: 99000 };

function fixture(options: {
  depth?: number; expired?: boolean; failed?: boolean; wrongReceipt?: boolean;
  routeFailed?: boolean; cleanupFailed?: boolean;
} = {}) {
  const calls: string[] = [];
  const run: RunChannel = async steps => {
    const terms = review();
    if (options.routeFailed) terms.requiredConfs = 6;
    if (options.expired) terms.expiresAtMs = Date.now() - 1;
    if (!await steps.approve(terms)) throw new Error('declined');
    calls.push('fund');
    steps.recorded(options.failed ? 'publishing' : 'submitted');
    if (options.failed) throw new Error('internal failure');
    await steps.submitted();
    calls.push('mine');
    steps.confirmed(options.depth ?? terms.requiredConfs);
    if (options.routeFailed) throw new Error('No route');
    await steps.active(payment);
    calls.push('pay');
    steps.paid(options.wrongReceipt ? { ...receipt, paymentHash: 'different' } : receipt);
    if (options.cleanupFailed) throw new Error('Cleanup failed');
  };
  const session = channelSession(run, () => {});
  const current = () => session.snapshot().channel;
  const choose = async (action: string, decision = current().decision) => {
    await session.action('channel', { action, decision });
    await tick();
  };
  return { session, calls, current, choose };
}

test('one browser decision per stage, even if a duplicate arrives before the reply', async () => {
  const { session, calls, current, choose } = fixture();
  await choose('start');
  const { decision } = current();
  assert.equal(current().phase, 'review');
  assert.deepEqual(calls, []);
  await assert.rejects(session.action('channel', { action: 'fund', decision, amount: 1 }));
  await assert.rejects(session.action('channel', { action: 'fund', decision, network: 'mainnet' }));
  await assert.rejects(session.action('swap', { action: 'fund', decision }));
  await assert.rejects(choose('pay'));
  const responses = await Promise.allSettled([choose('fund'), choose('fund', decision)]);
  assert.deepEqual(responses.map(r => r.status), ['fulfilled', 'rejected']);
  assert.equal(current().phase, 'pending');
  assert.equal(current().confirmations, 0);
  await assert.rejects(choose('mine', decision));
  await assert.rejects(choose('pay'));
  await choose('mine');
  assert.equal(current().phase, 'active');
  assert.equal(current().confirmations, 1);
  const token = current().decision;
  await choose('pay');
  await assert.rejects(choose('pay', token));
  assert.equal(current().phase, 'paid');
  assert.deepEqual(current().receipt, receipt);
  assert.deepEqual(calls, ['fund', 'mine', 'pay']);
  await session.close();
});

test('declining, closing or expiring a review leaves the wallet untouched', async () => {
  for (const end of ['cancel', 'close', 'expiry']) {
    const { session, current, calls, choose } = fixture({ expired: end === 'expiry' });
    await choose('start');
    if (end === 'cancel') await choose('cancel');
    await session.close();
    assert.equal(current().phase, end === 'expiry' ? 'stopped' : 'canceled');
    await assert.rejects(choose('fund'));
    assert.deepEqual(calls, []);
  }
});

test('unknown publication remains terminal with the last recorded wallet step', async () => {
  const { current, calls, choose } = fixture({ failed: true });
  await choose('start');
  const decision = current().decision;
  await choose('fund');
  assert.equal(current().phase, 'stopped');
  assert.equal(current().lastStep, 'publishing');
  assert(!JSON.stringify(current()).includes('internal failure'));
  await assert.rejects(choose('fund', decision));
  await assert.rejects(choose('start'));
  assert.deepEqual(calls, ['fund']);
});

test('a route failure preserves the observed six confirmations without enabling payment', async () => {
  const { current, choose, calls } = fixture({ routeFailed: true });
  await choose('start');
  await choose('fund');
  await choose('mine');
  assert.equal(current().phase, 'stopped');
  assert.equal(current().confirmations, 6);
  assert.equal(current().payment, undefined);
  assert.equal(current().decision, undefined);
  await assert.rejects(choose('pay'));
  assert.deepEqual(calls, ['fund', 'mine']);
});

test('a verified receipt survives cleanup failure without another payment decision', async () => {
  const { current, choose, calls } = fixture({ cleanupFailed: true });
  await choose('start');
  await choose('fund');
  await choose('mine');
  const token = current().decision;
  await choose('pay');
  assert.equal(current().phase, 'cleanup-failed');
  assert.deepEqual(current().receipt, receipt);
  assert.equal(current().decision, undefined);
  await assert.rejects(choose('pay', token));
  assert.deepEqual(calls, ['fund', 'mine', 'pay']);
});

test('wrong confirmation depth blocks payment and a mismatched receipt cannot complete it', async () => {
  for (const wrongReceipt of [false, true]) {
    const { current, calls, choose } = fixture({ depth: wrongReceipt ? 1 : 0, wrongReceipt });
    await choose('start');
    await choose('fund');
    await choose('mine');
    if (wrongReceipt) await choose('pay');
    assert.equal(current().phase, 'stopped');
    assert.equal(current().receipt, undefined);
    assert.equal(calls.includes('pay'), wrongReceipt);
  }
});
