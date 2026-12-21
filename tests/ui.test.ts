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
  assert.match(html, /force-close/);
  assert.match(html, /Your LND node sets the confirmation count/);
  assert.match(html, /One confirmation was enough in the 150,000 sat test/);
  assert.match(html, /Wait until LND shows the channel as active/);
  assert.match(html, /keep the original wallet, node data, request and backup/);
  assert.match(html, /This preview cannot recover funds/);
  assert.match(html, /The provider may already have signed/);
  assert.match(html, /A disconnect does not cancel the opening/);
  assert.match(html, /another window has reserved this coin/);
  assert.match(html, /Do not unlock the coin or start a second payment/);
  assert.match(html, /even if you saw no receipt/);
  assert.match(html, /Reopen the original wallet and check the saved request/);
  assert.match(html, /A signed transaction can reach the network later/);
  assert.match(html, /Bitcoin transaction can still confirm/);
  assert.match(html, /deadline block, check whether LND lists the channel as open/);
  assert.match(html, /If recovery stops midway/);
  assert.match(html, /144 blocks after the close/);
  assert.match(html, /Check the close and sweep separately in Bitcoin Core and LND/);
  assert.match(html, /If a signature or broadcast is uncertain, do not sign or send again/);
  assert.match(html, /If another recovery is in progress/);
  assert.match(html, /Stop the second attempt/);
  assert.match(html, /Keep the wallet reservation and check the original recovery records/);
  assert.match(html, /If a transaction is missing after a restart/);
  assert.match(html, /Wait for Bitcoin Core and LND to sync/);
  assert.match(html, /A close or sweep missing from your mempool can still confirm/);
  assert.match(html, /Keep the reservation and do not resend/);
  assert.match(html, /If the chain changed while you were offline/);
  assert.match(html, /The same transaction can return in a different block/);
  assert.match(html, /Check the original close and payout blocks/);
  assert.match(html, /A competing spend can confirm at a different height/);
  assert.match(html, /A search of the last 12 blocks can miss an older spend/);
  assert.match(html, /If you cannot verify the full replacement history, do not retry/);
  assert.match(html, /If a long scan stops/);
  assert.match(html, /If Bitcoin Core has pruned a block/);
  assert.match(html, /If every history source disconnects/);
  assert.match(html, /A requested block may still arrive/);
  assert.match(html, /If the chain changed, discard the old result/);
  assert.match(html, /Wait for a source you choose before requesting any missing block/);
  assert.match(html, /The scan pauses at the first missing block/);
  assert.match(html, /A request for the block can fail or be interrupted/);
  assert.match(html, /Resume the same scan once Bitcoin Core can read the block/);
  assert.match(html, /Resume the scan from the same observation/);
  assert.match(html, /earlier matches may no longer apply/);
  assert.match(html, /A partial scan cannot tell you whether it is safe to pay again/);
  assert.match(html, /another transaction spent the same coin, stop and keep the wallet reservation/);
  assert.match(html, /your coin or the provider’s coin/);
  assert.match(html, /chain reorganization can undo/);
  assert.match(html, /Do not pay again or broadcast an old commitment/);
  assert.doesNotMatch(html, /<form|<button|bitcoin:|bgnq=/);
});
