import { randomUUID } from 'node:crypto';
import {
  DirectFundingClient, KeyedUtxoWallet,
  type BeignetClient, type RouxNetwork,
} from 'roux';
import { PublicError, type Connection } from '../shared.js';

export type JitQuote = {
  amountSat: number;
  feeSat: number;
  fundingSat: number;
  token?: string;
};
export type Grant = {
  feeSat: number;
  expiresAt: number;
  invoiceParams: object;
};
export type FundingQuote = {
  id: string;
  receiver: string;
  expiresAt: number;
  peers: string[];
  amountSat?: number;
  maxFeeSat: number;
  token?: string;
};
export type Payment = {
  id: string;
  amountSat: number;
  status: string;
  createdAt: number;
  txid?: string;
};
export type FundingHistory = { payments: Payment[]; stale: boolean };
type Input = Record<string, unknown>;

function sats(value: unknown, min = 1) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
      value < min || value > 2_100_000_000_000_000) {
    throw new PublicError('Enter a valid amount in whole sats.');
  }
  return value;
}

// A verifier for wallet-free quote mode. No coins, storage or signing keys.
function verifier(client: BeignetClient, network: RouxNetwork) {
  return new DirectFundingClient({
    link: client.link, network, refuseEphemeralStorage: true,
    wallet: new KeyedUtxoWallet({
      network, coins: [], changeScript: Buffer.alloc(0),
      async getTransaction() { throw new Error('Quotes only'); }
    })
  });
}

export function createLiquidity(client: BeignetClient | undefined, connection: () => Connection) {
  const { mode, network, provider, node } = connection();
  if ((mode === 'demo') !== !client) throw new Error('Invalid liquidity configuration');
  const funding = mode === 'quotes' ? verifier(client!, network as RouxNetwork) : client?.directFunding;
  const samples: Payment[] = [];
  const pending = new Map<string, { until: number; execute: () => Promise<unknown> }>();
  const paying = new Set<string>();
  const operations = new Set<Promise<unknown>>();
  let closing = false;
  let stale = false;
  let refreshing: Promise<void> | undefined;

  function history(): Payment[] {
    return funding ? funding.payments().map(p => ({
      id: p.requestId, amountSat: Number(p.amountSat), status: p.status,
      txid: p.fundingTxid, createdAt: p.createdAt
    })).sort((a, b) => b.createdAt - a.createdAt) : samples;
  }

  // The SDK sweep uses a snapshot. Refresh the remote wallet while signed
  // payments are awaiting chain confirmation, including after restart.
  function refresh() {
    if (refreshing || closing || mode !== 'wallet') return;
    if (!history().some(p => ['SIGNED_PENDING', 'MEMPOOL_SEEN'].includes(p.status))) return;
    refreshing = funding!.reconcile()
      .then(() => { stale = false; }, () => { stale = true; })
      .finally(() => { refreshing = undefined; });
  }
  if (mode === 'wallet') {
    funding!.start();
    refresh();
  }
  const timer = mode === 'wallet' ? setInterval(refresh, 30_000).unref() : undefined;

  // Bind one confirmation to exactly the request, amount and fee shown.
  function review(execute: () => Promise<unknown>, expiry = Infinity) {
    if (mode === 'quotes') return;
    const token = randomUUID();
    const until = Math.min(Date.now() + 120_000, expiry);
    for (const [id, item] of pending) if (item.until <= Date.now()) pending.delete(id);
    if (pending.size >= 32) throw new PublicError('Too many open reviews. Try again in two minutes.', 429);
    pending.set(token, { until, execute });
    return token;
  }

  async function jit(body: Input): Promise<JitQuote> {
    const amountSat = sats(body.amountSat);
    const quote = client ? await client.jit.quote(provider, { maxAmountSat: amountSat }) : {
      accepted: true, withinCeilings: true, feeSats: 50 + Math.ceil(amountSat / 500),
      fundingSats: amountSat, flatFeeSat: 50n, feePpm: 2000
    };
    if (!quote.accepted) throw new PublicError('The provider declined this receive amount.');
    if (!quote.withinCeilings) throw new PublicError('The opening fee exceeds your node policy.');
    const terms: JitQuote = {
      amountSat, feeSat: Number(quote.feeSats), fundingSat: Number(quote.fundingSats)
    };
    if (mode === 'quotes' || (client && client.nodeIdHex() !== await client.lightningNodeIdHex())) {
      return terms;
    }
    terms.token = review(async (): Promise<Grant> => {
      const expiresAt = Date.now() + 3_600_000;
      if (!client) return {
        feeSat: terms.feeSat, expiresAt,
        invoiceParams: { amountSat, routeHint: 'Demo channel', minFinalCltvExpiry: 72 }
      };
      const grant = await client.jit.authorize(provider, {
        maxAmountSat: amountSat, expectedTotalSat: amountSat, expirySeconds: 3600,
        maxFlatFeeSat: quote.flatFeeSat, maxFeePpm: quote.feePpm
      });
      const invoiceParams = node === 'lnd' ? {
        value: String(amountSat),
        route_hints: [{ hop_hints: [grant.lndHopHint()] }],
        cltv_expiry: String(grant.minFinalCltvExpiry)
      } : {
        amountSat, routeHint: grant.routeHint, shortChannelId: grant.clnShortChannelId(),
        minFinalCltvExpiry: grant.minFinalCltvExpiry
      };
      return { feeSat: Number(grant.openingFeeSats(amountSat)), expiresAt, invoiceParams };
    });
    return terms;
  }

  function unspent(id: string) {
    if (paying.has(id) || history().some(p => p.id === id)) {
      throw new PublicError('A payment already exists for this request. Check funding history.', 409);
    }
  }

  function inspect(request: string) {
    if (!funding) {
      const match = /^bitcoin:\?bgnq=demo-([a-f0-9-]{36})$/.exec(request);
      if (!match) throw new PublicError('Use a sample request in demo mode.');
      return {
        requestIdHex: match[1]!, receiverNodeIdHex: 'Demo receiver', amountSat: undefined,
        expiresAt: Date.now() + 600_000, transports: [{ supported: true, host: 'demo.invalid', port: 9735 }]
      };
    }
    try {
      return funding.inspect(request);
    } catch {
      throw new PublicError('Check the signed request, expiry and Bitcoin network.');
    }
  }

  function direct(body: Input): FundingQuote {
    if (typeof body.request !== 'string' || !body.request.trim()) {
      throw new PublicError('Paste a Beignet funding request.');
    }
    const request = body.request.trim();
    const info = inspect(request);
    const id = info.requestIdHex;
    unspent(id);
    const peers = info.transports.filter(t => t.supported).map(t => {
      if (!t.host || !/^[a-z0-9.:[\]-]+$/i.test(t.host) || !t.port) {
        throw new PublicError('Invalid peer address in the request.');
      }
      return `${t.host}:${t.port}`;
    });
    if (!peers.length) throw new PublicError('This request has no supported peer or relay.');
    const maxFeeSat = sats(body.maxFeeSat, 0);
    const view: FundingQuote = {
      id, receiver: info.receiverNodeIdHex, expiresAt: info.expiresAt, peers, maxFeeSat
    };
    if (info.amountSat === undefined && body.amountSat === undefined) return view;
    const options = {
      maxTotalFeeSat: maxFeeSat,
      ...(info.amountSat === undefined ? { amountSat: sats(body.amountSat) } : {})
    };
    const amountSat = sats(Number(funding?.quote(request, options).amountSat ?? options.amountSat));
    view.amountSat = amountSat;
    view.token = review(async () => {
      unspent(id);
      paying.add(id);
      try {
        if (funding) {
          const result = await funding.pay(request, options);
          return { status: result.status, caution: Boolean(result.caveat) };
        }
        samples.unshift({ id, amountSat, status: 'CONFIRMED', createdAt: Date.now() });
        return { status: 'CONFIRMED', caution: false };
      } catch {
        throw new PublicError('Could not complete payment. Check funding history before retrying.', 502);
      } finally {
        paying.delete(id);
      }
    }, info.expiresAt);
    return view;
  }

  return {
    async action(body: Input): Promise<unknown> {
      if (closing) throw new PublicError('Shutting down.', 503);
      switch (body.action) {
        case 'jit': return jit(body);
        case 'funding': return direct(body);
        case 'history': return { payments: history(), stale } satisfies FundingHistory;
        case 'confirm': {
          const item = typeof body.token === 'string' && pending.get(body.token);
          if (!item || item.until <= Date.now() || mode === 'quotes') {
            throw new PublicError('Review expired. Request fresh terms before confirming.', 409);
          }
          pending.delete(String(body.token));
          const operation = item.execute();
          operations.add(operation);
          try { return await operation; } finally { operations.delete(operation); }
        }
        default: throw new PublicError('Unknown liquidity action.');
      }
    },
    async close() {
      closing = true;
      clearInterval(timer);
      pending.clear();
      await Promise.allSettled([...operations, refreshing]);
      if (mode === 'quotes') funding?.stop();
    }
  };
}
