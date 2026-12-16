export const mainnetProvider = '025501f56b72e7b999443b836ae1bff4c6fff514943d3f6677302a9189949bd99c@iroh:8ec01f040891cb3f9973a1f6139d36c24a4e42b2939186e1508848fc09f8a640?relay=https%3A%2F%2Fuse1-1.relay.n0.iroh.link.%2F';

export type Direction = 'reverse' | 'submarine';
export type Mode = 'demo' | 'quotes' | 'wallet' | 'external';

export interface Connection {
  mode: Mode;
  network: string;
  node: 'lnd' | 'cln' | 'standalone' | 'demo';
  provider: string; // public key only
  connected: boolean;
  transport: string;
}

export interface Terms {
  direction: Direction;
  amountSat: number; // on-chain contract
  feeSat: number; // includes allowance when applicable
  invoiceSat: number;
  routingLimitSat?: number;
  confirmations: number;
}

export interface Quote extends Terms {
  minSat: number;
  maxSat: number;
  allowed: boolean;
  reason?: string;
}

export interface Swap extends Terms {
  id: string;
  createdAt: number; // milliseconds
  state: string; // Roux state names
  expiresAt: number; // milliseconds
  refundHeight: number;
  txid?: string;
  /** Source of the Lightning result, independent of Bitcoin confirmation. */
  lightningSettlement?: 'provider' | 'wallet';
  action?: 'confirm' | 'checkFunding' | 'attention';
}

export interface Snapshot {
  connection: Connection;
  swaps: Swap[];
}

export interface Engine {
  snapshot(): Snapshot;
  quote(direction: Direction, amountSat: number): Promise<Quote>;
  prepare(direction: Direction, amountSat: number, maxFeeSat: number): Promise<Swap>;
  confirm(id: string): Promise<void>;
  reconnect(): Promise<void>;
  close(): Promise<void>;
}

export class PublicError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
