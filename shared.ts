export type Direction = 'reverse' | 'submarine';
export type Mode = 'demo' | 'quotes' | 'wallet';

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
