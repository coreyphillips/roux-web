import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaults, type ExternalEngine, type ExternalSwap } from '../web/external.js';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export default {};' };
    if (url.endsWith('/web/api.ts')) {
      return { format: 'module', shortCircuit: true, source: 'export const browser = true; export async function post() { return {}; } export async function request() { return {}; } export class SignInRequired extends Error {}' };
    }
    return nextLoad(url, context);
  }
});

const { Settings } = await import('../web/ExternalSwap.js');
const { Coin } = await import('../web/Swap.js');

const baseSwap: ExternalSwap = {
  id: '01'.repeat(32), amountSat: 100_000, feeSat: 500, invoiceSat: 100_500, createdAt: 1,
  address: 'bc1qyv3jxgeryv3jxgeryv3jxgeryv3jxgere2dw55', direction: 'reverse', state: 'PAYING',
  expiresAt: 1000, paymentHash: 'de'.repeat(32), previouslyFunded: true, funded: true,
  confirmations: 1, paymentSent: true, providerRefunded: false, unknownSpend: false,
  canRefund: false, claimCutoff: 1350, refundHeight: 1400, syncIssue: false
};

function fakeEngine(unlocked: boolean, swaps: ExternalSwap[]): ExternalEngine {
  return {
    config: defaults,
    unlocked,
    working: false,
    snapshot: () => ({
      connection: {
        mode: 'external', network: defaults.network, provider: defaults.provider.split('@')[0],
        node: 'standalone', connected: false, transport: 'WebSocket'
      },
      swaps
    })
  } as unknown as ExternalEngine;
}

test('Settings allows editing provider and Esplora when unlocked with no active swaps', () => {
  const lockedHtml = renderToStaticMarkup(createElement(Settings, { engine: fakeEngine(false, []) }));
  assert.match(lockedHtml, /Network, provider and Esplora/);
  assert.match(lockedHtml, /Resume or restore swaps/);

  const unlockedEmptyHtml = renderToStaticMarkup(createElement(Settings, { engine: fakeEngine(true, []) }));
  assert.match(unlockedEmptyHtml, /Network, provider and Esplora/);
  assert.match(unlockedEmptyHtml, /Lock recovery/);
  assert.doesNotMatch(unlockedEmptyHtml, /Resume or restore swaps/);

  const finishedSwap = { ...baseSwap, state: 'CLAIMED' };
  const unlockedDoneHtml = renderToStaticMarkup(createElement(Settings, { engine: fakeEngine(true, [finishedSwap]) }));
  assert.match(unlockedDoneHtml, /Network, provider and Esplora/);
  assert.match(unlockedDoneHtml, /Lock recovery/);
  assert.doesNotMatch(unlockedDoneHtml, /Active swaps are being monitored/);
});

test('Settings locks provider and Esplora changes while an active swap is open', () => {
  const activeHtml = renderToStaticMarkup(createElement(Settings, { engine: fakeEngine(true, [baseSwap]) }));
  assert.match(activeHtml, /Active swaps are being monitored/);
  assert.match(activeHtml, /Lock recovery/);
  assert.doesNotMatch(activeHtml, /Network, provider and Esplora/);
});

test('Coin renders centered SVGs and receipt row CSS does not override coin alignment', () => {
  const bolt = renderToStaticMarkup(createElement(Coin, { lightning: true }));
  const btc = renderToStaticMarkup(createElement(Coin, { lightning: false }));
  assert.match(bolt, /class="coin bolt"/);
  assert.match(btc, /class="coin bitcoin"/);
  assert.doesNotMatch(bolt, /\bwidth="/);
  assert.doesNotMatch(btc, /\bwidth="/);

  const externalCss = readFileSync('web/external.css', 'utf8');
  assert.match(externalCss, /\.quote-receipt \.row > span\b/);
  assert.doesNotMatch(externalCss, /\.quote-receipt \.row span\b/);

  const styleCss = readFileSync('web/style.css', 'utf8');
  assert.match(styleCss, /\.coin svg\b/);
  assert.match(styleCss, /--key-hover:/);
});

test('channel preview stays in demo and has no submit or payment request', async () => {
  const { ChannelPreview, Liquidity } = await import('../web/Liquidity.js');
  const connection = { network: 'regtest', provider: '', node: 'lnd' as const, connected: true, transport: 'TCP' };
  for (const mode of ['quotes', 'wallet', 'demo'] as const) {
    const html = renderToStaticMarkup(createElement(Liquidity, { connection: { ...connection, mode } }));
    assert.equal(html.includes(' Channel</button>'), mode === 'demo');
  }
  const html = renderToStaticMarkup(createElement(ChannelPreview));
  assert.match(html, /150,000 sats/);
  assert.match(html, /101,000 sats/);
  assert.match(html, /Fund your own LND channel/);
  assert.match(html, /98,500 sats/);
  assert.match(html, /cannot verify a node or send funds/);
  assert.match(html, /provider signs first.*wallet signs last/i);
  assert.match(html, /Wait until LND shows the channel as active/);
  assert.match(html, /Keep the original records and wallet reservation/);
  assert.match(html, /Do not pay again/);
  assert.equal(html.match(/<h3>/g)?.length, 3);
  assert.match(html, /This preview cannot recover funds/);
  assert.match(html, /<h3>.*<\/h3>/);
  assert.match(html, /href="https:\/\/github.com\/coreyphillips\/roux\/blob\/[^"]+\/docs\/lnd-opening.md"/);
  assert.doesNotMatch(html, /<form|<button|bitcoin:|bgnq=/);
});

test('verified payment and cleanup status are displayed separately', async () => {
  const { RegtestChannel } = await import('../web/RegtestChannel.js');
  for (const phase of ['cleaning', 'cleanup-failed', 'paid'] as const) {
    const html = renderToStaticMarkup(createElement(RegtestChannel, {
      state: {
        phase, payment: { paymentHash: 'invoice', amountSat: 1000, channelId: '42' },
        receipt: { paymentHash: 'invoice', feeSat: 0, balanceSat: 99000 },
        review: {
          requestId: 'request', point: 'tx:0', payerPoint: 'coin:1', recipient: 'lnd', provider: 'peer',
          capacitySat: 150000, localBalanceSat: 100000, reserveSat: 1500, feeSat: 1000,
          walletCostSat: 101000, requiredConfs: 6, expiryHeight: 2123, expiresAtMs: 1
        },
        confirmations: 6
      },
      offline: false, refresh: async () => {}
    }));
    assert.match(html, /Paid to Beignet/);
    assert.match(html, /99,000 sats/);
    assert.match(html, /6 of 6/);
    assert.doesNotMatch(html, /Pay 1,000 sats/);
    assert.equal(html.includes('nodes have shut down'), phase === 'paid');
    assert.equal(html.includes('Cleanup could not be verified'), phase === 'cleanup-failed');
  }
});
