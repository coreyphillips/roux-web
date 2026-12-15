import {
  DirectFundingClient, KeyedUtxoWallet,
  type BeignetClient, type RouxNetwork,
} from 'roux';
import type { Connection } from '../shared.js';
import { liquidityActions } from './liquidity-actions.js';
export type * from './liquidity-actions.js';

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
  const { mode, network } = connection();
  if ((mode === 'demo') !== !client) throw new Error('Invalid liquidity configuration');
  const funding = mode === 'quotes' ? verifier(client!, network as RouxNetwork) : client?.directFunding;
  return liquidityActions(client, connection, funding);
}
