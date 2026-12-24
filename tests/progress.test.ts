import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { finished, type ExternalEngine, type ExternalSwap } from '../web/external.js';
import { blockTime, closeAdvice, fundingDepth, reason, resumeRoute, transactionUrl } from '../web/progress.js';
import { SwapProgress, transactions } from '../web/SwapProgress.js';

const fundingTxid = 'ab'.repeat(32);
const claimTxid = 'cd'.repeat(32);
const original: ExternalSwap = {
  id: '01'.repeat(32), amountSat: 100_000, feeSat: 500, invoiceSat: 100_500, createdAt: 1,
  address: 'example', direction: 'reverse', state: 'PAYING', expiresAt: 1000,
  paymentHash: 'de'.repeat(32), previouslyFunded: true, funded: true, fundingTxid,
  confirmations: 1, paymentSent: true, providerRefunded: false, unknownSpend: false,
  canRefund: false, claimCutoff: 1350, refundHeight: 1400, syncIssue: false
};

function render(swap: ExternalSwap, age = 0, network = 'mainnet') {
  const engine = {
    currentHeight: 1250, heightUpdatedAt: Date.now() - age, config: { network },
    snapshot: () => ({swaps: [swap]})
  } as ExternalEngine;
  return renderToStaticMarkup(createElement(SwapProgress, { engine, swap }));
}

test('shows current funding depth, keeps a mempool deposit pending and hides stale or missing evidence', () => {
  const partial = { ...original, fundingHeight: 1250, confirmations: 2 };
  assert.equal(fundingDepth(original, 1250), 0);
  assert.match(render(original), /0 \/ 1/);
  assert.match(render(original), /holds the Lightning payment/);
  assert.match(render(partial), /1 \/ 2/);
  assert.equal(fundingDepth(partial, 1251), 2);
  assert.equal(fundingDepth({...partial, fundingHeight: undefined}, 1251), 0);
  assert.equal(fundingDepth(partial, 1249), undefined);
  assert.equal(fundingDepth({...partial, syncIssue: true}, 1250), undefined);
  assert.equal(fundingDepth({...partial, funded: false}, 1250), undefined);
  assert.doesNotMatch(render(partial, 121000), /1 \/ 2/);
  assert.match(render(partial, 121000), /unavailable/i);
  assert.match(render({...original, funded: false}), /disappeared/);
});

test('distinguishes a signed transaction, a broadcast claim and a confirmed payout', () => {
  const signed = { ...original, state: 'CLAIM_BROADCAST', publishing: true, fundingHeight: 1248 };
  const sent = { ...signed, publishing: false, claimTxid };
  const paid = { ...sent, state: 'CLAIMED', claimHeight: 1250 };
  assert.match(render(signed), /no receipt/);
  assert.deepEqual(transactions(signed), [['Funding', fundingTxid]]);
  assert.match(render(sent), /can settle Lightning/);
  assert.match(render(sent), /keep open until confirmed/i);
  assert.match(render(sent), /rel="noopener noreferrer"/);
  assert.ok(render(sent).includes('https://mempool.space/tx/' + claimTxid));
  assert.doesNotMatch(render(sent), /Safe to close/);
  assert.match(render(paid), /Claim confirmed/);
  assert.match(render(paid), /Safe to close/);
  assert.doesNotMatch(render(paid), /Check now/);
  assert.ok(!closeAdvice(paid, true).safe);
  assert.ok(!closeAdvice({...paid, unknownSpend: true}, false).safe);
  assert.match(reason({...original, deadline: true})!, /window has closed/);
  assert.match(reason({...original, providerRefunded: true})!, /reclaimed/);
});

test('a provider report keeps Bitcoin progress and the close warning visible until confirmation', () => {
  const sent = { ...original, state: 'CLAIM_BROADCAST', claimTxid, fundingHeight: 1248 };
  assert.match(render(sent), /Check wallet/);
  assert.doesNotMatch(render(sent), /Settled per provider/);
  const reported = { ...sent, lightningSettlement: 'provider' as const };
  const html = render(reported);
  assert.match(html, /Settled per provider/);
  assert.match(html, /Check your sending wallet/);
  assert.match(html, /Bitcoin payout<\/span><strong>Confirming/);
  assert.match(html, /keep open until confirmed/i);
  assert.doesNotMatch(html, /Safe to close|Claim confirmed|wallet confirmed/i);
  assert.match(render(reported, 121000), /Bitcoin payout<\/span><strong>Checking/);
  assert.match(render({...reported, state: 'CLAIMED', claimHeight: 1250}), /Safe to close/);
  assert.doesNotMatch(render({...reported, direction: 'submarine', state: 'SETTLED'}), /Settled per provider/);
});

test('shows the net claim output only for a published claim with a known fee', () => {
  const claim = { ...original, state: 'CLAIM_BROADCAST', claimTxid, claimFeeSat: 210, fundingHeight: 1249 };
  assert.match(render(claim), /Claim amount[\s\S]+99,790 sats/);
  const done = render({ ...claim, state: 'CLAIMED', claimHeight: 1250 });
  assert.match(done, /Confirmed payout[\s\S]+99,790 sats/);
  assert.match(done, /2 confirmed/);
  assert.doesNotMatch(done, /2 \/ 1/);
  for (const patch of [{ claimFeeSat: undefined }, { claimTxid: undefined }, { publishing: true },
    { unknownSpend: true }, { providerRefunded: true }, { state: 'EXPIRED' }]) {
    assert.doesNotMatch(render({ ...claim, ...patch }), /Claim amount|Confirmed payout|99,790/);
  }
});

test('receiving wallets must verify receipt and manual refunds stay distinct from successful swaps', () => {
  const sub = { ...original, direction: 'submarine' as const, state: 'FUNDED', fundingHeight: 1249 };
  assert.match(render(sub), /without this tab/);
  const refundable = render({...sub, canRefund: true});
  assert.match(refundable, /paid or pending/);
  assert.match(refundable, /request the refund on this page/);
  assert.doesNotMatch(refundable, /return to request a refund from block/);
  const short = { ...sub, state: 'CREATED', funded: false, shortSat: 50_000, action: 'attention' as const };
  assert.match(render(short), /refund after the timeout/);
  assert.match(render({...short, canRefund: true}), /can now request a refund/);
  assert.doesNotMatch(render({...short, canRefund: true}), /after the timeout/);
  assert.match(render({...sub, state: 'SETTLED', claimTxid}), /confirm receipt/);
  const refund = { ...sub, state: 'REFUND_BROADCAST', refundTxid: claimTxid };
  assert.deepEqual(transactions(refund), [['Funding', fundingTxid], ['Refund', claimTxid]]);
  assert.ok(!closeAdvice(refund, false).safe);
  assert.match(render({...refund, state: 'REFUNDED'}), /Safe to close/);
  assert.match(render({...sub, state: 'CANCELLED', unknownSpend: true}), /Check both wallets/);
});

test('block deadlines include a conservative time estimate only while the chain height is fresh', () => {
  for (const [blocks, text] of [
    [1, 'about 10 minutes'], [5, 'about 50 minutes'], [6, 'about 1 hour'], [11, 'about 1 hour'],
    [138, 'about 23 hours'], [287, 'about 47 hours'], [288, 'about 2 days']
  ] as const) assert.equal(blockTime(blocks, 'mainnet'), text);
  for (const blocks of [0, -1, NaN]) assert.equal(blockTime(blocks, 'mainnet'), undefined);
  assert.equal(blockTime(6, 'regtest'), undefined);

  // The tip is 1,250, the claim cutoff 1,350 and the refund height 1,400.
  assert.match(render(original), /before block 1,350, about 16 hours from now\. If/);
  assert.match(render({...original, direction: 'submarine'}), /from block 1,400, about 25 hours from now\. Refunds/);
  assert.match(render(original, 121000), /before block 1,350\. If/);
  assert.match(render(original, 0, 'regtest'), /before block 1,350\. If/);
  assert.match(render({...original, claimCutoff: 1250}), /before block 1,250\. If/);
});

test('only valid transaction IDs on public networks have explorer links', () => {
  for (const network of ['testnet', 'signet']) {
    assert.equal(transactionUrl(network, fundingTxid), 'https://mempool.space/' + network + '/tx/' + fundingTxid);
  }
  assert.doesNotMatch(render(original, 0, 'regtest'), /mempool.space/);
  assert.equal(transactionUrl('example', fundingTxid), undefined);
  for (const invalid of ['ab', fundingTxid + '?token', 'x'.repeat(64), 'https://example.invalid']) {
    assert.equal(transactionUrl('mainnet', invalid), undefined);
  }
});

test('reopening selects only a single unfinished swap and falls back to History for multiple or none', () => {
  const done = { ...original, state: 'CLAIMED', id: '02'.repeat(32) };
  assert.equal(resumeRoute([done, original], finished), 'swap/' + original.id);
  assert.equal(resumeRoute([done], finished), 'history');
  assert.equal(resumeRoute([original, {...original, id: '03'.repeat(32)}], finished), 'history');
});
