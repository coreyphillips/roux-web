import { PublicError, type Engine, type Direction, type Quote, type Swap } from '../shared.js';

function randomHex(length: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), b => b.toString(16).padStart(2, '0')).join('');
}

export function createDemo(notify: () => void, stepMs = 2500): Engine {
  const swaps: Swap[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const minSat = 10000;
  const maxSat = 5000000;

  async function quote(direction: Direction, amountSat: number): Promise<Quote> {
    const feeSat = Math.ceil(amountSat * 0.003) + (direction === 'submarine' ? 100 : 0);
    const allowed = amountSat >= minSat && amountSat <= maxSat;
    return {
      direction, amountSat, feeSat, confirmations: 1,
      invoiceSat: amountSat + (direction === 'reverse' ? feeSat : -feeSat),
      minSat, maxSat, allowed, reason: allowed ? undefined : 'Outside the demo range.'
    };
  }

  function advance(swap: Swap, states: string[]) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      swap.state = states.shift()!;
      if (swap.state === 'FUNDED') swap.txid = randomHex(32);
      if (states.length) advance(swap, states);
      notify();
    }, stepMs);
    timers.add(timer);
  }

  return {
    snapshot() {
      const now = Date.now();
      for (const swap of swaps) {
        if (swap.action === 'confirm' && swap.expiresAt <= now) {
          delete swap.action;
          swap.state = swap.direction === 'reverse' ? 'EXPIRED' : 'CANCELLED';
        }
      }
      return {
        connection: {
          mode: 'demo', network: 'regtest', node: 'demo', connected: true,
          provider: 'Simulated Beignet provider', transport: 'Offline'
        },
        swaps: structuredClone(swaps)
      };
    },
    quote,
    async prepare(direction, amountSat, maxFeeSat) {
      const q = await quote(direction, amountSat);
      if (!q.allowed || q.feeSat > maxFeeSat) throw new PublicError('Check the amount and fee limit.');
      const createdAt = Date.now();
      const swap: Swap = {
        direction, amountSat, invoiceSat: q.invoiceSat, feeSat: q.feeSat, confirmations: q.confirmations,
        id: randomHex(16), createdAt, expiresAt: createdAt + 600000,
        state: 'CREATED', refundHeight: 840144, action: 'confirm'
      };
      swaps.unshift(swap);
      notify();
      return { ...swap };
    },
    async confirm(id) {
      const swap = swaps.find(s => s.id === id);
      if (swap?.action !== 'confirm' || swap.expiresAt <= Date.now()) {
        throw new PublicError('This swap is no longer awaiting confirmation.', 409);
      }
      delete swap.action;
      const reverse = swap.direction === 'reverse';
      swap.state = reverse ? 'PAYING' : 'FUNDING';
      advance(swap, reverse ? ['FUNDED', 'CLAIM_BROADCAST', 'CLAIMED'] : ['FUNDED', 'SETTLED']);
      notify();
    },
    async reconnect() {},
    async close() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    }
  };
}
