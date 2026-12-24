import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownUp, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, CircleAlert,
  Clock3, Copy, History, LoaderCircle, PencilLine, RotateCcw, ShieldCheck
} from 'lucide-react';
import type { Connection, Direction, Quote, Swap, Terms } from '../shared.js';
import { BackupButton } from './BrowserConnections.js';
import { transactionUrl } from './progress.js';
import { browser, post } from './api.js';
import { changeSession } from './local.js';

const format = (n: number) => n.toLocaleString('en-US');
const sats = (n: number) => format(n) + ' sats';
const date = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const terminal = ['CLAIMED', 'SETTLED', 'EXPIRED', 'CANCELLED', 'PAYMENT_FAILED', 'REFUNDED'];
const statuses: Record<string, string> = {
  CREATED: 'Preparing swap', PAYING: 'Lightning payment in progress', FUNDING: 'Confirming funding',
  FUNDED: 'Contract funded', CLAIM_BROADCAST: 'Confirming claim', CLAIMED: 'Swap complete',
  SETTLED: 'Swap complete', EXPIRED: 'Expired', CANCELLED: 'Cancelled', PAYMENT_FAILED: 'Payment failed',
  REFUND_BROADCAST: 'Confirming refund', REFUNDED: 'Refund confirmed'
};
const refundable = (swap: Swap) => 'canRefund' in swap && !!swap.canRefund;
const urgent = (swap: Swap) => !!swap.action || refundable(swap);
const rail = (lightning: boolean) => lightning ? 'Lightning' : 'On-chain';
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

// React rewrites a changed value after the focus event, which drops the selection.
// Update the field first so new digits replace the amount instead of extending it.
export function editAmount(field: HTMLInputElement, plain: string, update: (value: string) => void) {
  field.value = plain;
  field.select();
  update(plain);
}

export function Coin({lightning}: {lightning: boolean}) {
  return <span className={'coin ' + (lightning ? 'bolt' : 'bitcoin')}>
    {lightning ? <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M13.6 2.3 5.3 13.1c-.35.46-.02 1.15.56 1.15h4.95l-1.15 7.2c-.1.64.72 1.02 1.12.5l8.3-10.8c.35-.46.02-1.15-.56-1.15h-4.95l1.15-7.2c.1-.64-.72-1.02-1.12-.5Z"/>
      </svg> :
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <g transform="rotate(14 12 12)">
          <path fillRule="evenodd" d="M8.9 2.3h1.95v2.75h1.55V2.3h1.95v2.82c2.45.22 4.1 1.32 4.1 3.43 0 1.38-.75 2.36-2.05 2.84 1.85.42 2.9 1.58 2.9 3.36 0 2.6-2.05 3.85-4.95 4.08v2.87h-1.95v-2.8h-1.55v2.8H8.9v-2.8H5.65v-2.1h1.55V7.15H5.65v-2.1H8.9ZM10.1 7.25v3.35h2.45c1.7 0 2.65-.52 2.65-1.68s-.95-1.67-2.65-1.67Zm0 5.4v3.85h2.85c1.95 0 3.05-.6 3.05-1.93s-1.1-1.92-3.05-1.92Z"/>
        </g>
      </svg>}
  </span>;
}

function Costs({reverse}: {reverse: boolean}) {
  return <p className="muted note">{reverse
    ? 'Routing fees are extra. The miner fee comes out of the on-chain amount.'
    : 'Your wallet also pays the funding miner fee. The provider fee includes the invoice allowance.'}</p>;
}

function TermsList({terms}: {terms: Terms}) {
  return <dl className="facts">
    <dt>Provider fee</dt><dd>{sats(terms.feeSat)}</dd>
    {terms.routingLimitSat !== undefined && <><dt>Routing fee limit</dt><dd>{sats(terms.routingLimitSat)}</dd></>}
    <dt>Funding confirmations</dt><dd>{terms.confirmations}</dd>
  </dl>;
}

export function Composer({connection, swaps, refresh}: {connection: Connection; swaps: Swap[]; refresh: () => void}) {
  const [direction, change] = useState<Direction>('submarine');
  const [input, setInput] = useState('100,000');
  const [quote, setQuote] = useState<Quote>();
  const [error, fail] = useState('');
  const [expanded, expand] = useState(false);
  const [revision, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const reverse = direction === 'reverse';
  const amountSat = Number(input.replaceAll(',', ''));
  const valid = Number.isSafeInteger(amountSat) && amountSat > 0 && amountSat <= 2100000000000000;
  const quotesOnly = connection.mode === 'quotes';
  const current = quote?.direction === direction && quote.amountSat === amountSat ? quote : undefined;
  const waiting = swaps.filter(s => !terminal.includes(s.state));

  useEffect(() => {
    let active = true;
    fail('');
    setQuote(undefined);
    if (!valid) return;
    const timer = setTimeout(async () => {
      try {
        const result = await post<Quote>('quote', {direction, amountSat});
        if (active) setQuote(result);
      } catch (err) {
        if (active) fail((err as Error).message);
      }
    }, connection.mode === 'demo' ? 0 : 450);
    return () => { active = false; clearTimeout(timer); };
  }, [direction, amountSat, valid, revision, connection.mode, connection.connected]);

  async function prepare() {
    if (!current?.allowed || busy || quotesOnly) return;
    setBusy(true);
    fail('');
    try {
      const swap = await post<Swap>('prepare', {direction, amountSat, maxFeeSat: current.feeSat});
      refresh();
      location.hash = 'swap/' + swap.id;
    } catch (err) {
      fail((err as Error).message + ' Check history before creating another swap.');
      refresh();
    } finally {
      setBusy(false);
    }
  }

  function panel(send: boolean) {
    const lightning = send === reverse;
    const label = send ? 'You send' : reverse ? 'Receive before miner fee' : 'You receive';
    return <div className={'swap-panel' + (lightning ? '' : ' editable')}>
      <div className="row">
        <span className="caption">{label}{!lightning && <PencilLine size={14} />}</span>
        <span className="rail"><Coin lightning={lightning} />{rail(lightning)}</span>
      </div>
      <div className="row volume">
        {lightning ? <output aria-live="polite" className="amount">{current?.allowed ?
          format(current.invoiceSat) : valid && !error && !current ? '…' : '–'}</output> :
          <input aria-label={label + ' on-chain in sats'} className="amount" type="text" inputMode="numeric"
            disabled={busy} autoComplete="off" value={input} placeholder="0"
            onFocus={e => editAmount(e.target, input.replaceAll(',', ''), setInput)}
            onChange={e => {
              const raw = e.target.value;
              if (/^(?:[0-9]{0,16}|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(raw)) setInput(raw.replaceAll(',', ''));
            }}
            onBlur={() => {if (valid) setInput(format(amountSat));}} />}
        <span className="unit">sats</span>
      </div>
    </div>;
  }

  const retryable = error || quotesOnly;
  return <>
    <section className="card composer">
      <div className="row heading">
        <h1>Swap</h1>
        <span className="pill">{connection.mode === 'demo' ? 'Demo' : quotesOnly ? 'Quotes only' : connection.network}</span>
      </div>
      {panel(true)}
      <div className="switch-row">
        <button type="button" className="switch" disabled={busy} aria-label="Reverse swap direction"
          onClick={() => change(reverse ? 'submarine' : 'reverse')}><ArrowDownUp size={21} /></button>
      </div>
      {panel(false)}
      <button className="fee-button row" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <span>Provider fee <ChevronDown size={16} /></span>
        <strong>{current?.allowed ? sats(current.feeSat) : '–'}</strong>
      </button>
      {expanded && current && <dl className="facts more">
        <dt>Minimum</dt><dd>{sats(current.minSat)}</dd>
        <dt>Maximum</dt><dd>{sats(current.maxSat)}</dd>
        {current.routingLimitSat !== undefined && <><dt>Routing fee limit</dt><dd>{sats(current.routingLimitSat)}</dd></>}
        <dt>Funding confirmations</dt><dd>{current.confirmations}</dd>
      </dl>}
      <Costs reverse={reverse} />
      {!valid && <p className="error" role="alert">Enter a positive amount in whole sats.</p>}
      {current && !current.allowed && <p className="error" role="alert">{current.reason} Range {format(current.minSat)} to {sats(current.maxSat)}.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={!valid || busy || (!error && !current?.allowed)}
        onClick={() => retryable ? retry(r => r + 1) : void prepare()}>
        {busy ? 'Verifying contract…' : retryable ? 'Refresh quote' :
          !current && valid ? 'Getting quote…' : 'Review swap'}
        {retryable ? <RotateCcw size={17} /> : <ArrowRight size={19} />}
      </button>
      {browser && (connection.mode === 'demo' || quotesOnly) && <button className="text-link return-to-swaps" onClick={() => void changeSession(null)}>
        Return to live swaps <ArrowRight size={15} />
      </button>}
      {!browser && quotesOnly && <a className="text-link" href="#connections">Connect a wallet to swap <ArrowRight size={15} /></a>}
    </section>
    {waiting.length > 0 && <a className="pending" href="#history"><Clock3 size={17} />
      {waiting.length} open {waiting.length === 1 ? 'swap' : 'swaps'}<ChevronRight size={17} /></a>}
  </>;
}

export function CopyValue({value, label, compactInvoice}: {value: string; label: string; compactInvoice?: boolean}) {
  const [result, set] = useState<'copied' | 'manual'>();
  const [expanded, expand] = useState(false);
  const code = useRef<HTMLElement>(null);
  const expandable = compactInvoice || value.length > 100;
  const compact = expandable && !expanded && result !== 'manual';
  useEffect(() => { set(undefined); expand(false); }, [value]);
  useEffect(() => {
    if (result === 'manual' && code.current) {
      const range = document.createRange();
      range.selectNodeContents(code.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    if (result !== 'copied') return;
    const timer = setTimeout(() => set(undefined), 2000);
    return () => clearTimeout(timer);
  }, [result]);

  return <div className="copy">
    <div className="row">
      {compactInvoice && result !== 'manual' ? <button type="button" className="back" aria-expanded={expanded}
        onClick={() => expand(!expanded)}>{expanded ? 'Hide invoice' : 'Show invoice'}</button> : <span>{label}</span>}
      <button type="button" className="copy-action" aria-label={result === 'copied' ? undefined : compactInvoice ? 'Copy invoice' : 'Copy ' + label} onClick={async () => {
        try { await navigator.clipboard.writeText(value); set('copied'); }
        catch { set('manual'); }
      }}>{result === 'copied' ? <><Check size={15}/> Copied</> : <><Copy size={15}/> {compactInvoice ? 'Copy invoice' : 'Copy'}</>}</button>
    </div>
    <code ref={code} hidden={compactInvoice && compact}>{compact ? value.slice(0, 28) + '…' + value.slice(-16) : value}</code>
    {!compactInvoice && expandable && result !== 'manual' && <button className="back" type="button" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>{compact ? 'Show full value' : 'Show less'}</button>}
    <span className={result === 'manual' ? 'error' : 'visually-hidden'} role="status">
      {result === 'manual' ? 'Clipboard unavailable. Copy the full value manually.' : result ? label + ' copied' : ''}
    </span>
  </div>;
}

export function Activity({swaps, badge}: {swaps: Swap[]; badge?: ReactNode}) {
  return <section className="card activity">
    <div className="row heading"><h1>Swap history</h1>{badge}</div>
    {!swaps.length && <div className="empty">
      <History size={32} /><h2>No swaps yet</h2>
      <p className="muted">Prepared and completed swaps will appear here.</p>
      <a className="secondary" href="#swap">New swap <ArrowRight size={16} /></a>
    </div>}
    {swaps.map(s => <a className="history-row" key={s.id} href={'#swap/' + s.id}>
      <Coin lightning={s.direction === 'reverse'} />
      <span><b><span className="visually-hidden">Send </span>{sats(s.direction === 'reverse' ? s.invoiceSat : s.amountSat)}</b><small>{rail(s.direction === 'reverse')} → {rail(s.direction !== 'reverse')}</small><small>{date(s.createdAt)}</small></span>
      <span className={urgent(s) ? 'attention' : 'history-status'}>{title(s)}</span>
      <ChevronRight size={16} />
    </a>)}
  </section>;
}

export function Detail({swap, connection, refresh}: {swap?: Swap; connection: Connection; refresh: () => void}) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  if (!swap) return <section className="card empty"><h2>Looking up swap</h2>
    {browser && connection.mode === 'demo' && <a className="text-link" href="#connections">Unlock your wallet to resume</a>}
    <p className="muted">If this swap is missing, check your connection and history.</p>
    <a className="secondary" href="#history">View history</a></section>;
  const {id, action, state, direction, amountSat, invoiceSat} = swap;
  const reverse = direction === 'reverse';
  const review = action === 'confirm';
  const done = terminal.includes(state);
  const success = state === 'SETTLED' || state === 'CLAIMED';
  const demo = connection.mode === 'demo';
  const steps = reverse ? ['PAYING','FUNDED','CLAIM_BROADCAST','CLAIMED'] :
    ['FUNDING','FUNDED',...(['REFUND_BROADCAST','REFUNDED'].includes(state) ? ['REFUND_BROADCAST','REFUNDED'] : ['SETTLED'])];
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      await post('confirm', { id });
    } catch (e) {
      fail((e as Error).message);
    } finally {
      refresh();
      setBusy(false);
    }
  }
  return <section className="card detail">
    <a href="#history" className="back"><ArrowLeft size={16} /> History</a>
    <h1 aria-live="polite">{review ? 'Review swap' : title(swap)}</h1>
    <div className="pair">
      <div className="row"><span className="rail"><Coin lightning={reverse} />Send · {rail(reverse)}</span><b>{sats(reverse ? invoiceSat : amountSat)}</b></div>
      <div className="row"><span className="rail"><Coin lightning={!reverse} />Receive · {rail(!reverse)}</span><b>{sats(reverse ? amountSat : invoiceSat)}</b></div>
    </div>
    <TermsList terms={swap} />
    <Costs reverse={reverse} />
    {review && <>
      <div className="verified"><ShieldCheck size={18} />
        {demo ? 'Simulated contract' : connection.network === 'mainnet' ? 'Mainnet contract verified' : 'Contract verified'} · Expires {date(swap.expiresAt)}</div>
      <p className="muted note">{demo ? 'This simulation uses no funds.' :
        reverse ? 'Approving pays the Lightning invoice from your node.' : 'Approving funds the contract from your on-chain wallet.'}</p>
    </>}
    {!review && !action && (success || !done || state === 'REFUNDED') &&
      <ol className="steps">{steps.map((name, i) => {
        const position = steps.indexOf(state);
        const complete = i < position || (done && i === position);
        return <li key={name} className={complete ? 'done' : i === position ? 'now' : ''}>
          {complete ? <Check size={17} /> : i === position ? <LoaderCircle className="spin" size={17} /> : <Clock3 size={16} />}
          {complete ? ({PAYING: swap.lightningSettlement === 'wallet' ? 'Lightning settled' : 'Payment initiated', FUNDING: 'Funding sent', CLAIM_BROADCAST: 'Claim broadcast',
            REFUND_BROADCAST: 'Refund broadcast'} as Record<string,string>)[name] ?? statuses[name] : statuses[name]}
        </li>;
      })}</ol>}
    {!demo && reverse && state === 'PAYING' && !action && <p className="note muted">Lightning may stay pending until the provider funds the contract, Bitcoin confirms it and Roux publishes your claim.</p>}
    {!demo && reverse && state === 'CLAIM_BROADCAST' && !action && <p className="note" role="status">
      {swap.lightningSettlement === 'wallet'
        ? 'Your wallet confirmed Lightning settlement. Roux is still monitoring the Bitcoin payout.'
        : 'Your provider can settle Lightning before the claim confirms. Roux is checking your wallet for a payment receipt.'}
    </p>}
    {!demo && swap.txid && transactionUrl(connection.network, swap.txid) && <a className="text-link" rel="noopener noreferrer" target="_blank"
      href={transactionUrl(connection.network, swap.txid)}>View transaction on mempool.space <ArrowRight size={15}/></a>}
    {action === 'checkFunding' && <p className="error" role="alert">Funding is uncertain. Check the wallet for an existing transaction. Do not send again. Roux will keep looking for the funding output.</p>}
    {action === 'attention' && <p className="error" role="alert">{browser ? 'Check the provider, LND and Esplora. Keep this tab open for recovery.' : 'Check the configured provider, wallet and Bitcoin Core. Keep the server running for recovery.'}</p>}
    {error && <p className="error" role="alert"><CircleAlert size={16} /> {error} Check the wallet and history before retrying.</p>}
    {browser && !demo && !done && <>
      <p className="muted note">{review ? 'Save this contract and its keys before approving.' : 'Keep a fresh copy of your recovery vault.'}</p>
      <BackupButton />
    </>}
    {review && !error && <button className="primary" disabled={busy} onClick={confirm}>
      {busy ? 'Submitting…' : demo ? 'Confirm demo swap' : reverse ? 'Pay Lightning invoice' : 'Fund swap'} <ArrowRight size={18} />
    </button>}
    {done && <a className="primary" href="#swap">New swap <ArrowRight size={18} /></a>}
    <details className="metadata">
      <summary>Swap details</summary>
      <dl className="facts"><dt>Network</dt><dd>{connection.network}</dd>
        <dt>Created</dt><dd>{date(swap.createdAt)}</dd>
        <dt>Refund height</dt><dd>{format(swap.refundHeight)}</dd>
      </dl>
      <CopyValue label="Swap ID" value={id} />
      {swap.txid && <CopyValue label="Transaction ID" value={swap.txid} />}
    </details>
  </section>;
}
