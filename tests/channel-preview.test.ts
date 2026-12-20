import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelPreview, sampleRecipient } from '../web/channelPreview.js';

test('the channel preview separates provider liquidity from payer cost', () => {
  const expected = {
    id: sampleRecipient, local: 100000, contribution: 50000, capacity: 150000,
    reserve: 1500, commitmentCost: 944, minerFee: 1000, total: 101000
  };
  for (const suffix of ['', '@example.org:9735', '@[::1]:9735']) {
    assert.deepEqual(channelPreview(sampleRecipient.toUpperCase() + suffix, '100000', '50000'), expected);
  }
});

test('no preview for malformed destinations or impossible demo amounts', () => {
  for (const uri of ['', 'lnbc', sampleRecipient.slice(1), sampleRecipient + '@host:0',
    sampleRecipient + '@[bad]:9735', sampleRecipient + '@host:65536', sampleRecipient + '@host:80/path']) {
    assert.ok(channelPreview(uri, '100000', '50000').error);
  }
  for (const amount of ['0', '-1', '2.5', '1e5', '1', '100000000000000000']) {
    assert.ok(channelPreview(sampleRecipient, amount, '50000').error);
    assert.ok(channelPreview(sampleRecipient, '50000', amount).error);
  }
  assert.ok(channelPreview(sampleRecipient, '8388608', '8388608').error);
  assert.equal(channelPreview(sampleRecipient, '8388608', '8388607').capacity, 16777215);
});
