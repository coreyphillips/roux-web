// Only public observations cross the local HTTP boundary.
export interface ChannelReview {
  requestId: string;
  point: string;
  payerPoint: string;
  recipient: string;
  provider: string;
  capacitySat: number;
  localBalanceSat: number;
  reserveSat: number;
  walletCostSat: number;
  feeSat: number;
  requiredConfs: number;
  expiryHeight: number;
  expiresAtMs: number;
}

export interface TestPayment {
  paymentHash: string;
  amountSat: number;
  channelId: string;
}

export interface ChannelReceipt {
  paymentHash: string;
  feeSat: number;
  balanceSat: number;
}

export interface ChannelState {
  phase: 'idle' | 'preparing' | 'review' | 'funding' | 'pending' | 'confirming' | 'active' | 'paying' | 'cleaning' | 'cleanup-failed' | 'paid' | 'canceled' | 'stopped';
  decision?: string;
  expiresAtMs?: number;
  review?: ChannelReview;
  confirmations?: number;
  payment?: TestPayment;
  receipt?: ChannelReceipt;
  lastStep?: string;
}
