import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Swap } from '../shared.js';
import { alerts, awake, news } from '../web/alerts.js';

const minute = 60_000;
const swap: Swap = {
  id: 'example', direction: 'submarine', amountSat: 100_350, feeSat: 350, invoiceSat: 100_000,
  confirmations: 1, createdAt: 1, expiresAt: 1, refundHeight: 1400, state: 'FUNDING'
};

test('alerts report a finished swap or an available refund once and stay quiet for ordinary progress', () => {
  const seen = new Map();
  assert.deepEqual(news(seen, [swap], 0), []);
  assert.deepEqual(news(seen, [{ ...swap, state: 'FUNDED' }], 1), []);
  const refund = { ...swap, state: 'FUNDED', canRefund: true };
  assert.deepEqual(news(seen, [refund], 2), [{ id: swap.id, status: 'Refund available' }]);
  assert.deepEqual(news(seen, [refund], 60 * minute), []);
  const done = { ...swap, state: 'SETTLED' };
  assert.deepEqual(news(seen, [done], 61 * minute), [{ id: swap.id, status: 'Swap complete' }]);
  assert.deepEqual(news(seen, [done], 62 * minute), []);
});

test('alerts skip swaps already in that state when the page opens', () => {
  const seen = new Map();
  const stuck = { ...swap, action: 'attention' as const };
  assert.deepEqual(news(seen, [{ ...swap, state: 'SETTLED' }, { ...stuck, id: 'other' }], 0), []);
  assert.deepEqual(news(seen, [{ ...swap, state: 'SETTLED' }, { ...stuck, id: 'other' }], 60 * minute), []);
});

test('alerts wait out a brief connection loss but report one that lasts', () => {
  const seen = new Map();
  const stuck = { ...swap, action: 'attention' as const };
  news(seen, [swap], 0);
  assert.deepEqual(news(seen, [stuck], 1 * minute), []);
  assert.deepEqual(news(seen, [swap], 3 * minute), []);
  assert.deepEqual(news(seen, [stuck], 4 * minute), []);
  assert.deepEqual(news(seen, [stuck], 8 * minute), []);
  assert.deepEqual(news(seen, [stuck], 9 * minute), [{ id: swap.id, status: 'Needs attention' }]);
  assert.deepEqual(news(seen, [stuck], 30 * minute), []);
});

test('reminders are off and hidden without browser support', () => {
  for (const reminder of [alerts, awake]) {
    assert.equal(reminder.available, false);
    assert.equal(reminder.get().on, false);
  }
});
