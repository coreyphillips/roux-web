import { useEffect, useState } from 'react';
import { ArrowDownLeft, Check, Copy, Send, Cable } from 'lucide-react';
import type { Connection } from '../shared.js';
import type { FundingHistory, FundingQuote, Grant, JitQuote } from '../server/liquidity.js';
import { post } from './api.js';
import { channelPreview, sampleRecipient } from './channelPreview.js';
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

export function ChannelPreview() {
  const [recipient, setRecipient] = useState(sampleRecipient);
  const [balance, setBalance] = useState('100000');
  const [provider, setProvider] = useState('50000');
  const plan = channelPreview(recipient, balance, provider);

  return <>
    <div className="channel-intro">
      <h2>Fund your own LND channel</h2>
      <p className="muted">Preview a single Bitcoin transaction from your wallet to your own LND node. This demo cannot verify a node or send funds.</p>
    </div>
    <label>Your LND node ID or URI
      <textarea rows={2} className="channel-recipient" value={recipient} placeholder="02…@host:9735" autoComplete="off" spellCheck={false}
        maxLength={512} onFocus={e => e.target.select()} onChange={e => setRecipient(e.target.value)} />
    </label>
    <div className="channel-amounts">
      <NumberField title="Starting balance" value={balance} change={setBalance} />
      <NumberField title="Provider contribution" value={provider} change={setProvider} />
    </div>
    {'error' in plan ? <p role="alert" className="error">{plan.error}</p> :
      <div className="channel-plan" role="status">
        <div className="row"><h2>Channel capacity</h2><strong>{sats(plan.capacity)}</strong></div>
        <progress aria-label="Your share of capacity" value={plan.local} max={plan.capacity} />
        <div className="row channel-split">
          <span>You <b>{sats(plan.local)}</b></span>
          <span>Provider <b>{sats(plan.contribution)}</b></span>
        </div>
        <dl>
          <dt>Your LND node</dt><dd><code>{plan.id.slice(0, 8)}…{plan.id.slice(-8)}</code></dd>
          <dt>Balance above reserve</dt><dd>{sats(plan.local - plan.reserve)}</dd>
          <dt>Miner fee</dt><dd>{sats(plan.minerFee)}</dd>
          <dt>Service fee</dt><dd>0 sats</dd>
          <dt>You pay</dt><dd>{sats(plan.total)}</dd>
        </dl>
        <p className="muted">Each side reserves {sats(plan.reserve)}. The provider also covers {sats(plan.commitmentCost)} for the commitment fee and anchors.
          Payment fees and channel limits can reduce what you can spend.</p>
      </div>}
    <details>
      <summary>How self-funding works</summary>
      <p>The provider signs its contribution first. Your local app checks both coins and the fee with Bitcoin Core, verifies the pending balance with LND and saves a channel backup.</p>
      <p>Your wallet signs last and broadcasts. If the provider disconnects after the channel opens, you may need to force-close and wait for the on-chain payout. Closing and sweeping cost extra.</p>
      <p><strong>When can I pay?</strong></p>
      <p>Your LND node sets the confirmation count. One confirmation was enough in the 150,000 sat test. Wait until LND shows the channel as active.</p>
      <p><strong>If the provider goes offline</strong></p>
      <p>The provider may already have signed. Keep the original request and check your wallet and LND before acting. A disconnect does not cancel the opening.</p>
      <p><strong>If another window has reserved this coin</strong></p>
      <p>Check the original request. Do not unlock the coin or start a second payment, even if the other window closed.</p>
      <p><strong>If the app closes during funding</strong></p>
      <p>Your wallet may have sent the transaction even if you saw no receipt. Reopen the original wallet and check the saved request before taking any action.</p>
      <p><strong>If funding reaches the deadline</strong></p>
      <p>A signed transaction can reach the network later, even if your wallet does not see it now. LND may cancel the channel while the Bitcoin transaction can still confirm.</p>
      <p>If it confirms in the deadline block, check whether LND lists the channel as open. If LND canceled it, keep the original wallet, node data, request and backup. This preview cannot recover funds.</p>
      <p><strong>If recovery stops midway</strong></p>
      <p>A close can confirm before the payout is spendable. In the test, the sweep that returned funds to the wallet had to wait 144 blocks after the close.</p>
      <p>Keep the original recovery records. Check the close and sweep separately in Bitcoin Core and LND. If a signature or broadcast is uncertain, do not sign or send again.</p>
      <p><strong>If another recovery is in progress</strong></p>
      <p>Stop the second attempt. Even if the first app closed, it may have signed or broadcast a transaction. Keep the wallet reservation and check the original recovery records.</p>
      <p><strong>If a transaction is missing after a restart</strong></p>
      <p>Wait for Bitcoin Core and LND to sync. A close or sweep missing from your mempool can still confirm. Check the original transaction and its inputs. Keep the reservation and do not resend.</p>
      <p><strong>If the chain changed while you were offline</strong></p>
      <p>The same transaction can return in a different block. Check the original close and payout blocks, even if the confirmation count increased. A competing spend can confirm at a different height. If a block changed or another transaction spent the same coin, stop and keep the wallet reservation.</p>
      <p>A search of the last 12 blocks can miss an older spend. Keep the original records. If you cannot verify the full replacement history, do not retry.</p>
      <p><strong>If a long scan stops</strong></p>
      <p>Keep the original records and wallet reservation. Resume the scan from the same observation. If the chain changed again, earlier matches may no longer apply. A partial scan cannot tell you whether it is safe to pay again.</p>
      <p><strong>If Bitcoin Core has pruned a block</strong></p>
      <p>The scan pauses at the first missing block. Keep your records and wallet reservation. A request for the block can fail or be interrupted. Resume the same scan once Bitcoin Core can read the block. Do not pay again.</p>
      <p><strong>If every history source disconnects</strong></p>
      <p>Keep the wallet reservation. A requested block may still arrive. Resume the same scan to check what Bitcoin Core has. If the chain changed, discard the old result. Wait for a source you choose before requesting any missing block.</p>
      <p><strong>If confirmations disappear</strong></p>
      <p>Another transaction could spend your coin or the provider’s coin. A chain reorganization can undo either transaction’s confirmations.</p>
      <p>Keep your backup and check both Bitcoin Core and LND. Do not pay again or broadcast an old commitment.</p>
    </details>
  </>;
}

type Service = 'receive' | 'pay' | 'preview';

export function Liquidity({ connection }: { connection: Connection }) {
  const demo = connection.mode === 'demo';
  const [service, setService] = useState<Service>('receive');
  const receive = service === 'receive' || (!demo && service === 'preview');
  const preview = demo && service === 'preview';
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

  function edit(next = service) {
    if (next !== service || done) {
      setAmount(next === 'receive' ? '100000' : '');
      setRequest('');
    } else if (next === 'pay') {
      setAmount('');
    }
    setService(next);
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
        <button disabled={busy} aria-pressed={receive} onClick={() => !receive && edit('receive')}>
          <ArrowDownLeft size={17} /> Receive
        </button>
        <button disabled={busy} aria-pressed={service === 'pay'} onClick={() => service !== 'pay' && edit('pay')}>
          <Send size={16} /> Direct funding
        </button>
        {demo && <button disabled={busy} aria-pressed={preview} onClick={() => !preview && edit('preview')}>
          <Cable size={17} /> Channel
        </button>}
      </div>
      {preview && <ChannelPreview />}
      {!preview && !review && <form onSubmit={e => { e.preventDefault(); void submit(false); }}>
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
    {service === 'pay' && connection.mode !== 'quotes' && <History revision={revision} />}
  </div>;
}
