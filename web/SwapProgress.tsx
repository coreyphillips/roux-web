import { Check, Clock3, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { finished, type ExternalEngine, type ExternalSwap } from './external.js';
import { Reminders } from './Reminders.js';
import { closeAdvice, fundingDepth, reason, transactionUrl } from './progress.js';

type Props = {engine: ExternalEngine; swap: ExternalSwap};
const number = (value: number) => value.toLocaleString('en-US');

export function transactions(swap: ExternalSwap) {
  const rows: [string, string | undefined][] = [
    ['Funding', swap.fundingTxid],
    ['Claim', swap.claimTxid],
    [swap.providerRefunded ? 'Provider refund' : 'Refund', swap.refundTxid],
    ['Unknown spend', swap.unknownSpend ? swap.txid : undefined]
  ];
  return rows.filter((row): row is [string, string] => !!row[1]);
}

export function SwapProgress({engine, swap}: Props) {
  const done = finished(swap);
  const otherOpen = engine.snapshot().swaps.some(s => s.id !== swap.id && !finished(s));
  const tip = engine.currentHeight;
  const checked = engine.heightUpdatedAt;
  const stale = !tip || !checked || Date.now() - checked > 120000 || swap.syncIssue;
  const depth = stale ? undefined : fundingDepth(swap, tip);
  const advice = closeAdvice(swap, otherOpen, stale ? undefined : { network: engine.config.network, tip });
  const detail = reason(swap);
  const payout = swap.claimHeight ?? swap.refundConfirmationHeight;
  const claimAmount = swap.direction === 'reverse' && swap.claimTxid && swap.claimFeeSat !== undefined &&
    !swap.unknownSpend && !swap.providerRefunded && !swap.publishing &&
    (swap.state === 'CLAIMED' || swap.state === 'CLAIM_BROADCAST') ? swap.amountSat - swap.claimFeeSat : undefined;
  const network = engine.config.network;
  const links = transactions(swap).filter(([,txid]) => transactionUrl(network, txid));
  const caution = swap.action === 'attention' || swap.unknownSpend || swap.deadline || swap.publishing;
  function check() {
    // The engine publishes errors to all open views and schedules retries.
    void engine.refresh().catch(() => {});
  }

  return <>
    {claimAmount !== undefined && <div className="payout-amount">
      <span>{swap.state === 'CLAIMED' ? 'Confirmed payout' : 'Claim amount'}</span>
      <strong>{number(claimAmount)} sats</strong>
    </div>}
    {detail && <p className={caution ? 'error' : 'note'} role={caution ? 'alert' : 'status'}>{detail}</p>}
    <section className="chain-status" aria-label="Swap progress">
      {swap.direction === 'reverse' && swap.claimTxid && (swap.state === 'CLAIM_BROADCAST' || swap.state === 'CLAIMED') &&
        <div className="row depth settlement">
          <span>Lightning payment</span>
          <strong aria-live="polite">{swap.lightningSettlement === 'provider' ? 'Settled per provider' : 'Check wallet'}</strong>
        </div>}
      {swap.state === 'CLAIM_BROADCAST' && swap.claimTxid && !swap.publishing &&
        <div className="row depth"><span>Bitcoin payout</span><strong>{stale || !swap.funded ? 'Checking' : 'Confirming'}</strong></div>}
      {swap.funded && <div className="row depth">
        <span>Funding confirmations</span>
        {depth !== undefined ? <strong aria-live="polite" className={depth >= swap.confirmations ? 'reached' : ''}>
          {depth >= swap.confirmations && <Check size={15}/>} {depth > swap.confirmations ? number(depth) + ' confirmed' : number(depth) + ' / ' + swap.confirmations}
        </strong> : <strong>{stale || done ? 'Unavailable' : 'Checking'}</strong>}
      </div>}
      {payout && <div className="row note"><span>{swap.claimHeight ? 'Claim' : 'Refund'} confirmed</span><b>Block {number(payout)}</b></div>}
      {links.length > 0 && <div className="chain-links">
        {links.map(([label, txid]) => <a key={label} target="_blank" rel="noopener noreferrer"
          href={transactionUrl(network, txid)} title={label + ' transaction on mempool.space'}>{label} transaction <ExternalLink size={13}/></a>)}
      </div>}
      <div className="row chain-check">
        <span className="muted">{stale ? 'Chain status unavailable' : 'Block ' + number(tip)}
          {checked && <time dateTime={new Date(checked).toISOString()}>Last checked {new Date(checked).toLocaleTimeString()}</time>}
        </span>
        {!done && <button type="button" onClick={check} disabled={engine.refreshing || engine.working}>
          <RefreshCw size={14} className={engine.refreshing ? 'spin' : ''}/>{engine.refreshing ? 'Checking' : 'Check now'}
        </button>}
      </div>
      {!done && stale && !swap.syncIssue && <p className="error" role="alert">Waiting for a fresh chain check. Roux will retry automatically. Do not pay again.</p>}
    </section>
    <div className={'close-advice note' + (advice.safe ? ' safe' : '')}>
      {advice.safe ? <ShieldCheck size={18}/> : <Clock3 size={17}/>}
      <div><strong>{advice.title}</strong>{advice.text}</div>
    </div>
    {!done && (swap.paymentSent || swap.previouslyFunded || swap.funded) && <Reminders/>}
  </>;
}
