import type { ExternalSwap } from './external.js';

export function transactionUrl(network: string, txid: string) {
  if (!/^[a-f0-9]{64}$/i.test(txid)) return;
  if (network === 'mainnet') return 'https://mempool.space/tx/' + txid;
  if (network === 'testnet' || network === 'signet') return 'https://mempool.space/' + network + '/tx/' + txid;
}

// An absent height means zero only for an observed transaction still awaiting
// funding depth. A missing tip, a failed scan or an old backup is inconclusive.
export function fundingDepth(s: ExternalSwap, tip?: number) {
  if (!s.funded || !s.fundingTxid || s.syncIssue || !tip || !Number.isSafeInteger(tip) || tip < 1) return;
  if (s.fundingHeight === undefined) {
    return s.state === 'PAYING' || s.state === 'FUNDING' ? 0 : undefined;
  }
  if (s.fundingHeight > 0 && s.fundingHeight <= tip) return tip - s.fundingHeight + 1;
}

// Bitcoin averages one block every ten minutes. Round down to keep deadline
// estimates conservative. Regtest blocks are mined on demand.
export function blockTime(blocks: number, network: string) {
  if (network === 'regtest' || !Number.isSafeInteger(blocks) || blocks < 1) return;
  const [count, unit] = blocks < 6 ? [blocks * 10, 'minute'] : blocks < 288 ? [Math.floor(blocks / 6), 'hour'] : [Math.floor(blocks / 144), 'day'];
  return 'about ' + count + ' ' + unit + (count === 1 ? '' : 's');
}

export function reason(s: ExternalSwap) {
  if (s.unknownSpend) return 'Roux could not identify the transaction that spent this deposit. Check both wallets and the transaction before taking further action.';
  if (s.providerRefunded) return 'The provider reclaimed the Bitcoin deposit. Check your Lightning wallet for the payment outcome.';
  if (s.deadline) return 'The safe claim window has closed. Check your Lightning wallet. Do not pay again.';
  if (s.publishing) return 'Roux has no receipt for the latest broadcast. It will check the chain and retry if necessary. Do not pay again.';
  if (s.state === 'CLAIMED') return 'Bitcoin confirmed the claim to your receive address. Check your sending wallet for Lightning settlement.';
  if (s.state === 'SETTLED') return 'The provider claimed the deposit with the invoice secret. Check your Lightning wallet to confirm receipt.';
  if (s.state === 'REFUNDED') return 'Bitcoin confirmed your refund. Check the refund address in your wallet.';
  if (['CANCELLED', 'PAYMENT_FAILED', 'EXPIRED'].includes(s.state)) return 'Check your wallet for the final payment status before starting another swap.';
  if (s.shortSat !== undefined && s.state === 'CREATED') return 'The deposit of ' + s.shortSat.toLocaleString('en-US') + ' sats is too small. Do not top it up. ' +
    (s.canRefund ? 'You can now request a refund.' : 'Check for a refund after the timeout.');
  if (s.previouslyFunded && !s.funded) return 'The deposit disappeared. Roux is looking for a replacement. Do not send again.';
  if (s.syncIssue || s.action === 'attention') return 'Roux could not verify the latest status. Check your connection. Do not pay again.';
  if (s.state === 'CLAIM_BROADCAST') return s.lightningSettlement === 'provider'
    ? 'The provider reports that it settled Lightning. Check your sending wallet. Your Bitcoin payout is still waiting for confirmation.'
    : 'Your claim is on the Bitcoin network. The provider can settle Lightning as soon as it verifies the claim in the mempool. Check your sending wallet for the result.';
  if (s.state === 'REFUND_BROADCAST') return 'Your refund is on the Bitcoin network. Waiting for confirmation at your refund address.';
  if (s.canRefund) return 'The refund height has arrived. Check for a paid or pending Lightning payment before requesting a refund.';
  if (s.direction === 'reverse') {
    if (s.state === 'FUNDED') return 'Funding confirmed. Roux is preparing the Bitcoin claim to your receive address.';
    if (s.funded) return 'The provider holds the Lightning payment until Roux claims the bitcoin. Roux waits for confirmed funding to protect your payment.';
    if (s.paymentSent) return 'Waiting for the provider’s Bitcoin deposit. Lightning can stay pending during the swap. Do not pay again.';
  } else {
    if (s.state === 'FUNDED') return 'The provider can now pay your Lightning invoice without this tab. Roux is watching for its Bitcoin claim.';
    if (s.funded) return 'The provider waits for the required Bitcoin confirmations before attempting to pay your Lightning invoice.';
    if (s.paymentSent) return 'Looking for your deposit on the Bitcoin network. Do not send again.';
  }
}

// Omit the chain when its latest height is stale, so no estimate is shown.
export function closeAdvice(s: ExternalSwap, otherOpen: boolean, chain?: { network: string; tip: number }) {
  const left = (height: number) => {
    const time = chain && blockTime(height - chain.tip, chain.network);
    return time ? ', ' + time + ' from now' : '';
  };
  if (s.unknownSpend) return { title: 'Check both wallets', text: 'Keep your recovery backup and investigate this spend.' };
  if (['CLAIMED', 'SETTLED', 'REFUNDED'].includes(s.state) || s.providerRefunded) {
    if (otherOpen) return { title: 'Other swaps are still open', text: 'Check History before closing this tab.' };
    return { title: 'Safe to close this tab', text: 'No more browser actions are required for this swap. Keep your backup.', safe: true };
  }
  if (['CANCELLED', 'PAYMENT_FAILED', 'EXPIRED'].includes(s.state)) {
    return { title: 'Monitoring ended', text: 'Keep your backup and check your wallet before discarding this swap.' };
  }
  if (!s.publishing && !s.deadline && !s.syncIssue && (s.state === 'CLAIM_BROADCAST' || s.state === 'REFUND_BROADCAST')) {
    return { title: 'Keep open until confirmed', text: 'The transaction can confirm with this tab closed. Roux needs it open and unlocked to retry or raise the fee.' };
  }
  if (s.deadline) return { title: 'Keep monitoring', text: 'Leave this tab open to detect a claim or provider refund.' };
  if (s.canRefund) {
    return { title: 'Keep this tab open and unlocked', text: 'The refund height has passed. If your invoice is unpaid, request the refund on this page.' };
  }
  return { title: 'Keep this tab open and unlocked', text: s.direction === 'reverse'
    ? 'Roux must publish the claim before block ' + s.claimCutoff!.toLocaleString('en-US') + left(s.claimCutoff!) + '. If interrupted, reopen and unlock promptly.'
    : 'If payment fails, return to request a refund from block ' + s.refundHeight.toLocaleString('en-US') + left(s.refundHeight) + '. Refunds require your approval.' };
}

export function resumeRoute(swaps: Pick<ExternalSwap, 'state' | 'id'>[], done: (s: {state: string}) => boolean) {
  const active = swaps.filter(s => !done(s));
  return active.length === 1 ? 'swap/' + active[0].id : 'history';
}
