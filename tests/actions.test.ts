import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actions} from '../server/actions.js';
import {createDemo} from '../server/demo.js';
import type {Quote, Swap} from '../shared.js';

const liquidity = {async action() { throw new Error('Unexpected liquidity action'); }};

for (const direction of ['reverse', 'submarine']) {
  test(direction + ' quote, review, confirmation and settlement', async t => {
    const reverse = direction === 'reverse';
    let done!: () => void;
    const completed = new Promise<void>(resolve => { done = resolve; });
    const end = reverse ? 'CLAIMED' : 'SETTLED';
    const engine = createDemo(() => {
      if (engine.snapshot().swaps[0]?.state === end) done();
    }, 5);
    t.after(() => engine.close());
    const action = actions(engine, liquidity);
    const params = {direction, amountSat: 100000};
    const quote = await action('quote', params) as Quote;
    assert.equal(quote.invoiceSat, reverse ? 100300 : 99600);
    await assert.rejects(action('prepare', {...params, maxFeeSat: quote.feeSat - 1}));
    assert.deepEqual(engine.snapshot().swaps, []);
    const swap = await action('prepare', {...params, maxFeeSat: quote.feeSat}) as Swap;
    assert.equal(swap.action, 'confirm');
    assert.equal(engine.snapshot().swaps[0].state, 'CREATED');
    const id = swap.id;
    await Promise.all([action('confirm', {id}), assert.rejects(action('confirm', {id}))]);
    await completed;
    const [final] = engine.snapshot().swaps;
    assert.equal(final.state, end);
    assert.equal(final.id, id);
    assert.match(final.txid!, /^[0-9a-f]{64}$/);
    await assert.rejects(action('confirm', {id}));
  });
}

test('invalid amounts, directions and unknown actions fail without creating a swap', async t => {
  const engine = createDemo(() => {});
  t.after(() => engine.close());
  const call = actions(engine, liquidity);
  for (const amountSat of [0, -1, 1.5, '100000', Infinity, null, true, 1e19]) {
    await assert.rejects(call('quote', {amountSat, direction: 'reverse'}));
  }
  await assert.rejects(call('prepare', {direction:'other', amountSat: 100000, maxFeeSat: 500}));
  await assert.rejects(call('confirm', {id: 'missing'}));
  await assert.rejects(call('pay', {}));
  assert.equal(engine.snapshot().swaps.length, 0);
});

test('concurrent prepare calls cannot create two records', async t => {
  const engine = createDemo(() => {});
  t.after(() => engine.close());
  const call = actions(engine, liquidity);
  const params = {direction:'reverse', amountSat: 100000, maxFeeSat: 300};
  const first = call('prepare', params);
  await assert.rejects(call('prepare', params), /Already preparing/);
  await first;
  assert.equal(engine.snapshot().swaps.length, 1);
});
