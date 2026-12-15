import { useEffect, useState } from 'react';
import { ArrowDownLeft, Check, Copy, Send } from 'lucide-react';
import type { Connection } from '../shared.js';
import type { FundingHistory, FundingQuote, Grant, JitQuote } from '../server/liquidity.js';
import { post } from './api.js';
import './liquidity.css';

const sats = (amount: number) => amount.toLocaleString('en-US') + ' sats';
const date = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const status = (name: string) => name.charAt(0) + name.slice(1).toLowerCase().replaceAll('_', ' ');

function NumberField({ title, value, change }: {
  title: string; value: string; change: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  return <label>{title}
    <span className="liq-number">
      <input inputMode="numeric" required autoComplete="off" placeholder="0"
        value={focused || !value ? value : Number(value).toLocaleString('en-US')}
        onFocus={e => { setFocused(true); e.target.select(); }}
        onBlur={() => setFocused(false)}
        onChange={e => {
          const raw = e.target.value;
          if (/^(?:[0-9]{0,16}|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(raw)) change(raw.replaceAll(',', ''));
        }} />
      <span>sats</span>
    </span>
  </label>;
}

function Hint({ grant, demo }: { grant: Grant; demo: boolean }) {
  const [copy, setCopy] = useState('Copy parameters');
  const params = JSON.stringify(grant.invoiceParams, null, 2);
  async function copyHint() {
    try {
      await navigator.clipboard.writeText(params);
      setCopy('Copied');
    } catch {
      setCopy('Select the text above to copy');
    }
  }
  return <>
    <div className="liq-ok" role="status"><Check size={18} /> {demo ? 'Demo authorization' : 'Receive authorized'}</div>
    <p>Sender fee {sats(grant.feeSat)}. Valid until {date(grant.expiresAt)}.</p>
    <p className="muted">{demo ? 'Example invoice parameters' :
      'Create the invoice on this node using the route hint and final CLTV below. Set it to expire before the authorization ends.'}</p>
    <pre>{params}</pre>
    <button type="button" className="secondary" onClick={copyHint}><Copy size={16} /> {copy}</button>
  </>;
}

function History({ revision }: { revision: number }) {
  const [data, setData] = useState<FundingHistory>();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const result = await post<FundingHistory>('liquidity', { action: 'history' });
        if (!closed) { setData(result); setOffline(false); }
      } catch {
        if (!closed) setOffline(true);
      }
      if (!closed) timer = setTimeout(update, 15_000);
    }
    void update();
    return () => { closed = true; clearTimeout(timer); };
  }, [revision]);
  if (!offline && !data?.payments.length) return null;
  return <section className="card">
    <h2>Funding history</h2>
    {(offline || data?.stale) && <p className="error" role="alert">Unable to refresh payment status. Check your wallet.</p>}
    {data?.payments.map(payment => <details key={payment.id}>
      <summary>{sats(payment.amountSat)} · {status(payment.status)} · {date(payment.createdAt)}</summary>
      <p>Request ID <code>{payment.id}</code></p>
      {payment.txid && <p>Funding transaction <code>{payment.txid}</code></p>}
      {['SIGNED_PENDING', 'MEMPOOL_SEEN'].includes(payment.status) &&
        <p>Payment signed. Wait for confirmation and avoid sending again.</p>}
    </details>)}
  </section>;
}

export function Liquidity({ connection }: { connection: Connection }) {
  const demo = connection.mode === 'demo';
  const [receive, setReceive] = useState(true);
  const [amount, setAmount] = useState('100000');
  const [request, setRequest] = useState('');
  const [fee, setFee] = useState('1000');
  const [jit, setJit] = useState<JitQuote>();
  const [funding, setFunding] = useState<FundingQuote>();
  const [grant, setGrant] = useState<Grant>();
  const [result, setResult] = useState<{ status: string; caution: boolean }>();
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const openAmount = funding && funding.amountSat === undefined;
  const review = jit || (funding && !openAmount ? funding : undefined);
  const done = result || grant;

  function edit(next = receive) {
    if (next !== receive || done) {
      setAmount(next ? '100000' : '');
      setRequest('');
    } else if (!next) {
      setAmount('');
    }
    setReceive(next);
    setJit(undefined); setFunding(undefined); setResult(undefined); setGrant(undefined);
    setFailed('');
  }

  async function submit(confirm: boolean) {
    if (busy) return;
    setBusy(true);
    setFailed('');
    try {
      if (confirm) {
        const body = { action: 'confirm', token: review?.token };
        if (receive) setGrant(await post<Grant>('liquidity', body));
        else setResult(await post<{ status: string; caution: boolean }>('liquidity', body));
      } else if (receive) {
        setJit(await post<JitQuote>('liquidity', { action: 'jit', amountSat: Number(amount) }));
      } else {
        setFunding(await post<FundingQuote>('liquidity', {
          action: 'funding', request, maxFeeSat: Number(fee),
          amountSat: openAmount ? Number(amount) : undefined
        }));
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to process this request.';
      setFailed(confirm && !receive ? message + ' Check your wallet before sending again.' : message);
    } finally {
      if (confirm && !receive) setRevision(n => n + 1);
      setBusy(false);
    }
  }

  return <div className="liquidity">
    <section className="card">
      <div className="row">
        <h1>Liquidity</h1>
        <span className="pill">{demo ? 'Demo' : connection.mode === 'quotes' ? 'Quotes only' : connection.network}</span>
      </div>
      <div className="liq-tabs" role="group" aria-label="Liquidity service">
        <button disabled={busy} aria-pressed={receive} onClick={() => !receive && edit(true)}>
          <ArrowDownLeft size={17} /> Receive
        </button>
        <button disabled={busy} aria-pressed={!receive} onClick={() => receive && edit(false)}>
          <Send size={16} /> Direct funding
        </button>
      </div>
      {!review && <form onSubmit={e => { e.preventDefault(); void submit(false); }}>
        <fieldset disabled={busy}>
          {receive ? <>
            <p className="muted">Get a quote for just-in-time inbound liquidity. The sender pays the channel opening fee.</p>
            <NumberField title="Amount to receive" value={amount} change={setAmount} />
          </> : <>
            <p className="muted">Fund a recipient’s Lightning channel from your on-chain wallet.</p>
            {openAmount ? <>
              <p>Receiver <code>{funding.receiver}</code></p>
              <NumberField title="Amount to send" value={amount} change={setAmount} />
            </> : <>
              <label>Beignet payment request
                <textarea required rows={3} placeholder="bitcoin:…?bgnq=…" value={request} spellCheck={false}
                  onChange={e => setRequest(e.target.value)} />
              </label>
              {demo && <button type="button" className="liq-sample"
                onClick={() => setRequest('bitcoin:?bgnq=demo-' + crypto.randomUUID())}>Use sample request</button>}
            </>}
            <NumberField title="Maximum fee" value={fee} change={setFee} />
          </>}
          <button type="submit" className="primary">
            {busy ? 'Checking…' : receive ? 'Get quote' : openAmount ? 'Review payment' : 'Check request'}
          </button>
        </fieldset>
      </form>}
      {grant && <Hint grant={grant} demo={demo} />}
      {result && <div role="status">
        <h2>{demo ? 'Demo payment' : 'Funding payment'} · {status(result.status)}</h2>
        {(result.caution || result.status === 'SIGNED_PENDING') &&
          <p>Check funding history for confirmation. Avoid sending again.</p>}
      </div>}
      {jit && !grant && <>
        <dl>
          <dt>You receive</dt><dd>{sats(jit.amountSat)}</dd>
          <dt>Provider funds</dt><dd>{sats(jit.fundingSat)}</dd>
          <dt>Sender pays in fees</dt><dd>{sats(jit.feeSat)}</dd>
        </dl>
        <p className="muted">{jit.token
          ? 'Authorize a one-hour receive and get invoice parameters. Your node must accept zero-confirmation channels from this provider.'
          : 'To authorize a receive, connect the provider through your Lightning node’s own peer connection.'}</p>
      </>}
      {funding?.amountSat !== undefined && !result && <>
        <dl>
          <dt>Amount</dt><dd>{sats(funding.amountSat)}</dd>
          <dt>Fee limit</dt><dd>{sats(funding.maxFeeSat)}</dd>
          <dt>Maximum spend</dt><dd>{sats(funding.amountSat + funding.maxFeeSat)}</dd>
        </dl>
        <p>Receiver <code>{funding.receiver}</code></p>
        <p>Peers <code>{funding.peers.join(', ')}</code></p>
        <p className="muted">Request expires {date(funding.expiresAt)}. {funding.token ?
          'Verify the receiver and peer addresses before funding.' : 'Connect a wallet to pay.'}</p>
      </>}
      {failed && <p className="error" role="alert">{failed}</p>}
      {review?.token && !done && !failed && <button type="button" className="primary" disabled={busy}
        onClick={() => void submit(true)}>
        {busy ? 'Processing…' : receive ? 'Authorize receive' : demo ? 'Confirm demo payment' : 'Confirm payment'}
      </button>}
      {(review || openAmount) && <button disabled={busy} className="secondary" onClick={() => edit()}>
        {done ? 'Start another' : 'Back'}
      </button>}
    </section>
    {!receive && connection.mode !== 'quotes' && <History revision={revision} />}
  </div>;
}
