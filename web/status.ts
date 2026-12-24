import type { Swap } from '../shared.js';

export const terminal = ['CLAIMED', 'SETTLED', 'EXPIRED', 'CANCELLED', 'PAYMENT_FAILED', 'REFUNDED'];
export const statuses: Record<string, string> = {
  CREATED: 'Preparing swap', PAYING: 'Lightning payment in progress', FUNDING: 'Confirming funding',
  FUNDED: 'Contract funded', CLAIM_BROADCAST: 'Confirming claim', CLAIMED: 'Swap complete',
  SETTLED: 'Swap complete', EXPIRED: 'Expired', CANCELLED: 'Cancelled', PAYMENT_FAILED: 'Payment failed',
  REFUND_BROADCAST: 'Confirming refund', REFUNDED: 'Refund confirmed'
};
export const refundable = (swap: Swap) => 'canRefund' in swap && !!swap.canRefund;
export const urgent = (swap: Swap) => !!swap.action || refundable(swap);
export const title = (swap: Swap) =>
  'unknownSpend' in swap && swap.unknownSpend ? 'Unrecognized spend' :
  'providerRefunded' in swap && swap.providerRefunded ? 'Provider refunded' :
  'deadline' in swap && swap.deadline ? 'Claim window closed' :
  'publishing' in swap && swap.publishing ? 'Checking broadcast' :
  refundable(swap) ? 'Refund available' :
  'paymentSent' in swap && swap.paymentSent && !swap.action && 'funded' in swap && !swap.funded &&
    ['PAYING', 'CREATED'].includes(swap.state) ? 'Watching for funding' :
  'funded' in swap && swap.funded && !swap.action && swap.state === 'PAYING' ? 'Confirming funding' :
  'funded' in swap && !swap.funded && !swap.action && ['PAYING','CREATED'].includes(swap.state)
    ? swap.expiresAt <= Date.now() ? 'Offer expired' : 'Awaiting payment' :
  'funded' in swap && swap.state === 'SETTLED' ? 'Provider claimed' : swap.action === 'confirm' ? 'Awaiting approval' :
  swap.action ? 'Needs attention' :
  swap.state === 'CLAIM_BROADCAST' && swap.lightningSettlement ? 'Confirming Bitcoin payout' :
  statuses[swap.state] ?? swap.state;

// Swaps run while the user is in a wallet or another tab. Mirror the status
// heading, starting with any open swap that needs a decision.
export function tabTitle(swaps: Swap[], id?: string) {
  const open = swaps.filter(s => !terminal.includes(s.state));
  const first = open.find(urgent);
  const shown = first ?? swaps.find(s => s.id === id) ?? (open.length === 1 ? open[0] : undefined);
  const status = shown ? title(shown) : open.length ? open.length + ' open swaps' : '';
  return status ? (first ? '(!) ' : '') + status + ' | Roux' : 'Roux | Bitcoin swaps';
}
