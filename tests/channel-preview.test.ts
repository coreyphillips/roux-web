import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelPreview, sampleRecipient } from '../web/channelPreview.js';

test('the channel preview separates provider liquidity from payer cost', () => {
  const expected = {
    id: sampleRecipient, local: 100000, contribution: 50000, capacity: 150000,
    reserve: 1500, commitmentCost: 944, minerFee: 1000, total: 101000
  };
  for (const suffix of ['', '@example.org:9735', '@[::1]:9735', '@[64:ff9b::192.0.2.10]:9735']) {
    assert.deepEqual(channelPreview(sampleRecipient.toUpperCase() + suffix, '100000', '50000'), expected);
  }
});

test('no preview for malformed destinations or impossible demo amounts', () => {
  for (const uri of ['', 'lnbc', sampleRecipient.slice(1), sampleRecipient + '@host:0',
    sampleRecipient + '@node-.example:9735', sampleRecipient + '@-node.test:9735',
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

test('capacity and reserve errors identify the limit and the field to change', () => {
  const preview = (a: number, b: number) => channelPreview(sampleRecipient, String(a), String(b));
  assert.equal(preview(10000, 10000).capacity, 20000);
  assert.match(preview(10000, 9999).error!, /20,000/);
  assert.match(preview(1000, 2000).error!, /20,000/);
  assert.match(preview(100000000, 10000).error!, /16,777,216/);
  assert.match(preview(354, 20000).error!, /starting balance/i);
  assert.equal(preview(355, 20000).capacity, 20355);
  assert.match(preview(355, 1000).error!, /provider contribution/i);
  assert.match(preview(20000, 1298).error!, /provider contribution/i);
  assert.equal(preview(20000, 1299).capacity, 21299);
});
