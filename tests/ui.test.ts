import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaults, type ExternalEngine, type ExternalSwap } from '../web/external.js';
import { tabTitle } from '../web/status.js';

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
const { Activity, Coin } = await import('../web/Swap.js');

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

test('the tab title follows the open swap and puts one that needs a decision first', () => {
  const idle = 'Roux | Bitcoin swaps';
  const done = { ...baseSwap, id: '02'.repeat(32), state: 'CLAIMED' };
  const blocked = { ...baseSwap, id: '03'.repeat(32), action: 'attention' as const };
  assert.equal(tabTitle([]), idle);
  assert.equal(tabTitle([done]), idle);
  assert.equal(tabTitle([baseSwap, done]), 'Confirming funding | Roux');
  assert.equal(tabTitle([done], done.id), 'Swap complete | Roux');
  assert.equal(tabTitle([baseSwap, { ...baseSwap, id: '04'.repeat(32) }]), '2 open swaps | Roux');
  assert.equal(tabTitle([baseSwap, done, blocked], done.id), '(!) Needs attention | Roux');
  assert.equal(tabTitle([{ ...blocked, state: 'CLAIMED' }]), idle);
  const refund = { ...baseSwap, direction: 'submarine' as const, state: 'FUNDED', canRefund: true };
  assert.equal(tabTitle([refund, done], done.id), '(!) Refund available | Roux');
  const row = renderToStaticMarkup(createElement(Activity, { swaps: [refund, done] }));
  assert.match(row, /class="attention">Refund available/);
  assert.match(row, /class="history-status">Swap complete/);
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
