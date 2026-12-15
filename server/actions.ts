import { PublicError, type Engine } from '../shared.js';

function sats(n: unknown, min: number) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > 2100000000000000) {
    throw new PublicError('Enter an amount in whole sats.');
  }
  return n;
}

type Input = Record<string, unknown>;

export function actions(engine: Engine, liquidity: { action(body: Input): Promise<unknown> }) {
  let preparing = false;
  return async (name: string, body: Input) => {
    if (name === 'liquidity') return liquidity.action(body);
    if (name === 'reconnect') return engine.reconnect();
    if (name === 'quote' || name === 'prepare') {
      const {direction} = body;
      if (direction !== 'reverse' && direction !== 'submarine') throw new PublicError('Choose a swap direction.');
      const amount = sats(body.amountSat, 1);
      if (name === 'quote') return engine.quote(direction, amount);
      if (engine.snapshot().connection.mode === 'quotes') throw new PublicError('Quotes only.', 403);
      if (preparing) throw new PublicError('Already preparing a swap.', 409);
      preparing = true;
      try {
        return await engine.prepare(direction, amount, sats(body.maxFeeSat, 0));
      } finally {
        preparing = false;
      }
    }
    if (name === 'confirm') {
      const {id} = body;
      if (typeof id !== 'string' || !/^[a-f0-9]{32,64}$/.test(id)) throw new PublicError('Invalid swap ID.');
      const {connection, swaps} = engine.snapshot();
      if (connection.mode === 'quotes') throw new PublicError('Quotes only.', 403);
      const swap = swaps.find(s => s.id === id);
      if (swap?.action !== 'confirm' || swap.expiresAt <= Date.now()) {
        throw new PublicError('Check the current swap status before continuing.', 409);
      }
      return engine.confirm(id);
    }
    throw new PublicError('Unknown request.', 404);
  };
}
