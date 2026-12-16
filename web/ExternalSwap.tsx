import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowRightLeft, Clock3, Download, History, Lock, Wallet } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { PublicError } from '../shared.js';
import { LocalWalletHelp, Setup } from './BrowserConnections.js';
import { hostedPages, networks, openedAsFile } from './browserSettings.js';
import { ProviderFields, RestoreDefault } from './ProviderFields.js';
import { rememberConfig, savedProviders, sessionOnly } from './providers.js';
import { changeSession, startDemo } from './local.js';
import { Activity, Coin, CopyValue, title } from './Swap.js';
import {
  createExternalEngine, defaults, finished,
  type ExternalConfig, type ExternalEngine, type ExternalSwap, type Payment, type Review, type Unlock
} from './external.js';
import { SwapProgress, transactions } from './SwapProgress.js';
import { resumeRoute } from './progress.js';
import './external.css';

type Props = { engine: ExternalEngine };
const sats = (amount: number) => amount.toLocaleString('en-US') + ' sats';
const message = (e: unknown) => e instanceof PublicError ? e.message : 'Unable to continue. Check your connection and browser storage.';
const mainnet = (engine: ExternalEngine) => engine.config.network === 'mainnet';

function providerLabel({network, provider}: ExternalConfig) {
  const saved = savedProviders(network).find(item => item.provider === provider);
  if (network === 'mainnet' && provider === defaults.provider) return saved?.name ?? 'Default mainnet provider';
  return (saved?.name ?? 'Custom provider') + ' · ' + provider.slice(0, 8) + '…' + provider.slice(60, 66);
}

function Backup({ engine, saved }: Props & { saved?: () => void }) {
  const [failed, fail] = useState(false);
  function download() {
    try {
      const bytes = engine.backup();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      link.download = 'roux-swaps-' + engine.config.network + '-' + Date.now() + '.vault';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      fail(false);
      saved?.();
    } catch { fail(true); }
  }
  return <>
    <button type="button" className="secondary" onClick={download}><Download size={17}/> Save encrypted backup</button>
    {failed && <p className="error" role="alert">Backup failed. Check site storage and download permissions before paying.</p>}
  </>;
}

function Recovery({engine, review, onBack}: Props & {review?: Review; onBack?: () => void}) {
  const [slot, setSlot] = useState<Unlock['vault']>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const password = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const restore = slot === 'restore';
  const unlocked = engine.unlocked;
  const create = slot === 'create';
  useEffect(() => {
    if (unlocked) return;
    let active = true;
    engine.hasVault().then(saved => {
      if (active) setSlot(saved ? 'open' : review ? 'create' : 'restore');
    }).catch(() => { if (active) fail('Enable site storage to save and recover swaps.'); });
    return () => { active = false; };
  }, [engine, unlocked, review]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail('');
    const form = new FormData(e.currentTarget);
    const passphrase = password.current?.value ?? '';
    const repeated = repeat.current?.value;
    if (password.current) password.current.value = '';
    if (repeat.current) repeat.current.value = '';
    try {
      if (!engine.unlocked) {
        if (!slot) return;
        if (create && passphrase !== repeated) throw new PublicError('The passphrases do not match.');
        const file = form.get('backup');
        const backup = file instanceof File ? await file.text() : undefined;
        await engine.unlock({ vault: slot, passphrase, backup, acceptMainnet: form.has('accept') });
      }
      if (review && !restore) {
        const id = await engine.create(review);
        location.hash = 'swap/' + id;
      } else if (!location.hash.startsWith('#swap/')) {
        location.hash = location.hash === '#resume' || restore ? resumeRoute(engine.snapshot().swaps, finished) : 'history';
      }
    } catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} autoComplete="off" className="browser-connections">
    <fieldset disabled={busy} className="setup">
      {!unlocked && slot && <>
        <h2>{create ? 'Protect your swaps' : restore ? 'Restore from backup' : 'Unlock recovery'}</h2>
        <p className="muted note">{create
          ? 'Choose a new passphrase for the encrypted swap keys stored in this browser. Save it separately. Roux cannot reset it.'
          : 'Use your original passphrase, network and provider. Unlocking resumes monitoring and can broadcast outstanding claims.'}</p>
        {restore && <label>Latest encrypted backup<input type="file" name="backup" required /></label>}
        <label>Recovery passphrase<input type="password" required ref={password} minLength={12}
          autoComplete="off" placeholder="At least 12 characters" /></label>
        {create && <label>Confirm passphrase<input type="password" required ref={repeat} minLength={12} autoComplete="off" /></label>}
        {mainnet(engine) && <>
          {hostedPages && <p className="mainnet-warning note">GitHub Pages shares storage with this account’s other sites. For isolation, use the standalone build on your own origin.</p>}
          <label className="browser-consent"><input type="checkbox" required name="accept"/>
            I trust this site and the selected chain service with real bitcoin swaps.
          </label>
        </>}
      </>}
      {review?.invoice && !restore && <label className="browser-consent"><input type="checkbox" required/>
        This is a fresh, unpaid invoice from my own wallet. I will use it only for this swap.
      </label>}
      {error && <p className="error" role="alert">{error}</p>}
      {error && unlocked ? <a className="secondary" href="#history">Check swap history</a> :
        <button className="primary" disabled={busy || (!unlocked && !slot)}>{busy ? 'Verifying…' :
          restore ? 'Restore swaps' : review ? 'Create swap' : 'Resume swaps'} <ArrowRight size={18}/></button>}
      {onBack && <button type="button" className="secondary" onClick={onBack}>Edit swap</button>}
      {create && <a href="#history" className="text-link">Restore an existing backup</a>}
    </fieldset>
  </form>;
}

function Totals({ data }: { data: Review | ExternalSwap }) {
  const reverse = data.direction === 'reverse';
  const fee = 'estimatedClaimSat' in data ? data.estimatedClaimSat : 'claimFeeSat' in data ? data.claimFeeSat : undefined;
  return <>
    <div className="pair">
      <div className="row"><span className="rail"><Coin lightning={reverse}/> Send {reverse ? 'Lightning' : 'on-chain'}</span>
        <b>{sats(reverse ? data.invoiceSat : data.amountSat)}</b></div>
      <div className="row"><span className="rail"><Coin lightning={!reverse}/> {reverse ? 'On-chain lockup' : 'Receive Lightning'}</span>
        <b>{sats(reverse ? data.amountSat : data.invoiceSat)}</b></div>
    </div>
    <dl className="facts">
      <dt>Provider fee included</dt><dd>{sats(data.feeSat)}</dd>
      {!('funded' in data && data.funded) && <><dt>Required confirmations</dt><dd>{data.confirmations}</dd></>}
      {reverse && fee !== undefined && <>
        <dt>{'estimatedClaimSat' in data ? 'Estimated claim fee' : 'Claim fee'}</dt><dd>{sats(fee)}</dd>
        <dt>{'estimatedClaimSat' in data ? 'Estimated payout' : 'Claim output'}</dt><dd>{sats(data.amountSat - fee)}</dd>
      </>}
    </dl>
    <p className="muted note">{reverse
      ? 'Your wallet may charge a routing fee. The miner fee comes out of the lockup and can change up to ' + sats(data.claimCapSat!) + '.'
      : 'Pay your Bitcoin network fee separately. The provider attempts payment after the deposit confirms.'}</p>
    <CopyValue label={reverse ? 'Receive address' : 'Refund address'} value={data.address}/>
  </>;
}

function Composer({ engine, saved }: Props & { saved: boolean }) {
  const [reverse, flip] = useState(true);
  const [amount, setAmount] = useState('');
  const [invoice, setInvoice] = useState('');
  const [destination, setDestination] = useState('');
  const [refund, setRefund] = useState('');
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const address = reverse ? destination : refund;
  const network = engine.config.network;
  const pending = engine.snapshot().swaps.filter(s => !finished(s));
  const file = openedAsFile();
  async function request(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail('');
    try {
      const result = await engine.review(reverse
        ? { direction: 'reverse', amountSat: Number(amount.replaceAll(',', '')), address }
        : { direction: 'submarine', invoice, address });
      setReview(result);
      window.scrollTo(0, 0);
    } catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }

  if (review) return <section className="card detail">
    <div className="row"><h1>Review swap</h1><span className="pill">{network}</span></div>
    <Totals data={review}/>
    {review.invoice && <details className="metadata">
      <summary>Receiving invoice</summary><CopyValue label="BOLT 11" value={review.invoice}/>
    </details>}
    <p className="muted note">Keep this tab open until the swap finishes. {review.invoice
      ? 'If payment fails, you can request a refund after the timeout. The provider will receive this invoice.'
      : 'Roux waits for one Bitcoin funding confirmation before claiming. Your provider can then settle Lightning while your payout confirms.'}</p>
    {file ? <><LocalWalletHelp/><button className="secondary" onClick={() => setReview(undefined)}>Edit swap</button></>
      : <Recovery engine={engine} review={review} onBack={() => setReview(undefined)}/>}
  </section>;

  return <>
    {!engine.unlocked && saved && !file && <a className="pending resume-link" href="#resume">
      <History size={17}/> Unlock and resume saved swaps <ArrowRight size={16}/>
    </a>}
    <section className="card external-form">
      <div className="row heading"><h1>Swap</h1><span className="pill">{network}</span></div>
      <form autoComplete="off" onSubmit={request} className="browser-connections">
        <fieldset disabled={busy} className="setup">
          <div className="route">
            <div><span className="caption">You send</span>
              <span className="rail"><Coin lightning={reverse}/>{reverse ? 'Lightning' : 'On-chain'}</span></div>
            <button type="button" className="switch" aria-label="Reverse swap direction"
              onClick={() => {flip(!reverse); fail('');}}><ArrowRightLeft size={21}/></button>
            <div><span className="caption">You receive</span>
              <span className="rail"><Coin lightning={!reverse}/>{reverse ? 'On-chain' : 'Lightning'}</span></div>
          </div>
          {reverse ? <label>On-chain amount before miner fee
            <span className="amount-field">
              <input required aria-label="On-chain amount in sats" inputMode="numeric" placeholder="0" value={amount}
                onChange={e => {if (/^(?:[0-9]{0,16}|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(e.target.value)) setAmount(e.target.value.replaceAll(',', ''));}}
                onFocus={e => {setAmount(amount.replaceAll(',', '')); e.target.select();}}
                onBlur={() => {if (Number(amount)) setAmount(Number(amount).toLocaleString('en-US'));}}/>
              <span className="unit">sats</span>
            </span>
          </label> : <label>Lightning invoice
            <textarea required rows={3} spellCheck="false" value={invoice} autoCapitalize="none"
              onChange={e => setInvoice(e.target.value)} placeholder="Paste a fixed-amount BOLT 11 invoice"/>
            <span className="muted note">Use a fresh invoice from your wallet with time for Bitcoin confirmations.</span>
          </label>}
          <label>{reverse ? 'Bitcoin receive address' : 'Bitcoin refund address'}
            <input required value={address} autoCapitalize="none" spellCheck="false"
              placeholder={network === 'mainnet' ? 'bc1q… or bc1p…' : network === 'regtest' ? 'bcrt1…' : 'tb1…'}
              onChange={e => (reverse ? setDestination : setRefund)(e.target.value)}/>
            {!reverse && <span className="muted note">If the invoice goes unpaid, you can refund the deposit here after the timeout.</span>}
          </label>
          {error && <p role="alert" className="error">{error}</p>}
          <button type="submit" className="primary" disabled={busy || !address.trim() || !(reverse ? amount : invoice.trim())}>
            {busy ? 'Getting live quote…' : 'Review swap'} <ArrowRight size={19}/>
          </button>
        </fieldset>
      </form>
      <p className="muted note privacy provider-summary">{providerLabel(engine.config)} · <a href="#connections">Advanced settings</a></p>
      {sessionOnly() && <p className="error" role="alert">Browser storage is unavailable. These settings apply only to this tab. Keep the provider URI for recovery.</p>}
    </section>
    {pending.length > 0 ? <a className="pending" href="#history"><Clock3 size={17}/>{pending.length} open {pending.length === 1 ? 'swap' : 'swaps'}</a>
      : !engine.unlocked && !saved && !file && <a href="#history" className="text-link"><History size={16}/>
        Restore a swap</a>}
  </>;
}

function PaymentRequest({engine, swap}: Props & {swap: ExternalSwap}) {
  const [saved, setSaved] = useState(false);
  const [pay, setPay] = useState<Payment>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setTime] = useState(Date.now);
  const sent = swap.paymentSent;
  const reverse = swap.direction === 'reverse';
  const remaining = Math.max(0, Math.floor((swap.expiresAt - now) / 1000));
  const id = swap.id;
  const active = !!pay;
  useEffect(() => {
    const tick = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const check = async () => {
      try { await engine.payment(id); }
      catch (e) { if (!disposed) { setPay(undefined); fail(message(e)); } }
    };
    const timer = setInterval(check, 30000);
    const hide = () => { if (document.hidden) setPay(undefined); };
    document.addEventListener('visibilitychange', hide);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', hide); };
  }, [engine, id, active]);

  async function show(e: FormEvent) {
    e.preventDefault();
    if (!saved || busy) return;
    setBusy(true);
    fail('');
    try { setPay(await engine.payment(id)); setTime(Date.now()); }
    catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }

  function monitor() {
    setPay(undefined);
    fail('');
    try { engine.markPaymentSent(id); }
    catch (err) { fail(message(err)); }
    void engine.refresh().catch(() => {});
  }

  if (sent) return error ? <p className="error" role="alert">{error}</p> : null;
  if (!remaining) return <p role="status" className="mainnet-warning">
    The payment window has closed. Do not send again. Keep this tab open to detect funding.
  </p>;

  return <>
    <div className="row note"><span>{reverse ? 'Lightning invoice' : 'Bitcoin deposit'}</span>
      <span className="caption"><Clock3 size={15}/> {Math.floor(remaining / 60)}m {remaining % 60}s left</span>
    </div>
    {pay ? <>
      <div className="payment-box">
        <strong>{sats(reverse ? swap.invoiceSat : swap.amountSat)}</strong>
        {pay.uri.length <= 2000 && <QRCodeSVG className="payment-qr" title={reverse ? 'Lightning invoice QR code' : 'Bitcoin payment QR code'}
          size={260} marginSize={4} value={reverse ? pay.uri.toUpperCase() : pay.uri}/>}
        <p className="note">{reverse ? 'Scan in a Lightning wallet. Payment can stay pending until the Bitcoin claim.'
          : 'Send the exact amount once, in one output. Add your wallet’s network fee separately.'}</p>
      </div>
      <CopyValue label={reverse ? 'Lightning invoice' : 'Deposit address'} value={pay.value}/>
      {!reverse && <CopyValue label="Bitcoin payment request with amount" value={pay.uri}/>}
      <button className="primary" onClick={monitor}>I sent the payment</button>
    </> : <>
      <p className="muted note">Save these encrypted swap keys and your passphrase separately. Keep the network and provider URI with the backup.</p>
      <Backup engine={engine} saved={() => setSaved(true)}/>
      {saved && <form className="browser-connections setup" onSubmit={show}>
        <label className="browser-consent"><input type="checkbox" required/>I saved my backup and have not sent this payment.</label>
        <button className="primary" disabled={busy}>{busy ? 'Checking payment window…' :
          reverse ? 'Show Lightning invoice' : 'Show deposit address'}<ArrowRight size={16}/></button>
      </form>}
      <button className="text-link" onClick={monitor}>Monitor a payment already sent</button>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

function Detail({ engine, swap }: Props & { swap: ExternalSwap }) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const waiting = !swap.previouslyFunded && !swap.funded && ['PAYING','CREATED'].includes(swap.state);
  async function refund(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail('');
    try { await engine.refund(swap.id, new FormData(e.currentTarget).has('unpaid')); }
    catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }
  return <section className="card detail">
    <div className="row"><a href="#history" className="back"><ArrowLeft size={16}/> History</a><span className="pill">{engine.config.network}</span></div>
    <h1 aria-live="polite">{title(swap)}</h1>
    {waiting && !swap.action && !swap.deadline && <PaymentRequest engine={engine} swap={swap}/>}
    <SwapProgress swap={swap} engine={engine}/>
    <Totals data={swap}/>
    {swap.canRefund && <form className="browser-connections setup" onSubmit={refund}>
      <h2>Refund deposit</h2>
      <p className="note">Roux cannot check your receiving wallet. A refund can race a pending payment. The miner fee is deducted from the refund and can reach {sats(swap.refundCapSat!)}.</p>
      <label className="browser-consent"><input name="unpaid" type="checkbox" required/>I checked my wallet. The invoice is unpaid and no payment is pending.</label>
      <button className="primary" disabled={busy}>{busy ? 'Checking deposit…' : 'Send refund to my address'}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    <details className="metadata">
      <summary>Swap details</summary>
      {transactions(swap).map(([label, txid]) => <CopyValue key={label} label={label + ' transaction ID'} value={txid}/>)}
      <CopyValue label="Provider URI" value={engine.config.provider}/>
      <CopyValue label="Swap ID" value={swap.id}/>
      <CopyValue label="Lightning payment hash" value={swap.paymentHash}/>
      <dl className="facts"><dt>Refund height</dt><dd>{swap.refundHeight.toLocaleString('en-US')}</dd></dl>
    </details>
    {(!waiting || swap.paymentSent || swap.action) && <Backup engine={engine}/>}
    {finished(swap) && <a href="#swap" className="primary">New swap <ArrowRight size={17}/></a>}
  </section>;
}

function Settings({engine}: Props) {
  const [advanced, showAdvanced] = useState<'wallet' | 'quotes'>();
  const [config, edit] = useState<ExternalConfig>({...engine.config});
  const [error, fail] = useState('');
  const [warn, setWarn] = useState(false);
  const pending = engine.snapshot().swaps.some(s => !finished(s));
  async function apply(next: ExternalConfig) {
    if (engine.working || engine.unlocked) return;
    try {
      const selected = rememberConfig(next);
      await changeSession(createExternalEngine(selected));
    } catch (err) { fail(message(err)); }
  }
  if (advanced) return <>
    <a href="#connections" className="back" onClick={() => showAdvanced(undefined)}><ArrowLeft size={15}/> Advanced settings</a>
    <Setup initialWallet={advanced === 'wallet'} onChange={changeSession}/>
  </>;
  return <section className="card connections browser-connections">
    <div className="row"><h1>Advanced settings</h1><span className="pill">{engine.unlocked ? engine.config.network : config.network}</span></div>
    <a href="#swap" className="back"><ArrowLeft size={16}/> Back to swaps</a>
    {engine.unlocked ? <>
      <h2>Swap recovery</h2>
      <p className="muted note">Lock recovery to change providers, networks or wallet modes.</p>
      <CopyValue label="Provider URI" value={engine.config.provider}/>
      <CopyValue label="Esplora API" value={engine.config.chainUrl}/>
      <Backup engine={engine}/>
      {warn && <p className="mainnet-warning">Locking will pause monitoring and claims for open swaps. Resume using this network, provider and passphrase.</p>}
      <button className="secondary" disabled={engine.working} onClick={() => pending && !warn ? setWarn(true)
        : void changeSession(createExternalEngine(engine.config))}><Lock size={17}/>{warn ? 'Lock and pause monitoring' : 'Lock recovery'}</button>
    </> : <>
      <h2>Swap without connecting a wallet</h2>
      <p className="muted note">The provider and relay can see your IP. Esplora reports Bitcoin confirmations and broadcasts claims and refunds. Use a service you trust.</p>
      <details className="metadata"><summary>Network, provider and Esplora</summary>
        <form className="setup network-form" autoComplete="off" onSubmit={e => { e.preventDefault(); void apply(config); }}>
          <label>Bitcoin network<select value={config.network} onChange={e => {
            const network = e.target.value as ExternalConfig['network'];
            fail('');
            edit(network === engine.config.network ? {...engine.config} : network === 'mainnet' ? {...defaults} :
              { network, provider: '', chainUrl: network === 'regtest' ? '' :
              'https://blockstream.info/' + network + '/api' });
          }}>{networks.map(n => <option key={n}>{n}</option>)}</select></label>
          <ProviderFields key={config.network} network={config.network} provider={config.provider}
            onChange={provider => { fail(''); edit({...config, provider}); }}/>
          <label>Esplora API URL<input type="url" required value={config.chainUrl}
            onChange={e => { fail(''); edit({...config, chainUrl: e.target.value.trim()}); }}/></label>
          <p className="muted note">This browser remembers the network, provider and Esplora URL you apply. Use public URLs without credentials.</p>
          <button className="primary" disabled={engine.working}>Use settings</button>
          {error && <p className="error" role="alert">{error}</p>}
          <RestoreDefault restore={() => void apply(defaults)}/>
          <p className="muted note reset-hint">Switch back to the mainnet provider and Blockstream Esplora. Your saved list stays intact.</p>
        </form>
      </details>
      <a href="#history" className="secondary"><History size={17}/> Resume or restore swaps</a>
      <h2>Other modes</h2>
      <button className="secondary" onClick={() => showAdvanced('wallet')}><Wallet size={17}/> Connect LND wallet</button>
      <button className="secondary" onClick={() => showAdvanced('quotes')}>Live quotes only</button>
      <button className="secondary" onClick={startDemo}>Try offline demo</button>
    </>}
    {import.meta.env?.MODE === 'pages' && <a className="text-link" href={import.meta.env.BASE_URL + 'roux-web.zip'} download>
      <Download size={16}/> Download standalone app</a>}
  </section>;
}

export function External({engine, screen, id}: Props & {screen: string; id?: string}) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    if (!openedAsFile()) engine.hasVault().then(value => { if (active) setSaved(value); }).catch(() => {});
    return () => { active = false; };
  }, [engine, engine.unlocked]);
  const {swaps} = engine.snapshot();
  if (screen === 'connections') return <Settings engine={engine}/>;
  if (screen === 'history' || screen === 'resume' || id) {
    if (!engine.unlocked) return <section className="card detail">
      <div className="row"><h1>Swap history</h1><span className="pill">{engine.config.network}</span></div>
      {openedAsFile() ? <LocalWalletHelp/> : <>
        <p className="muted note">If you used a custom network or provider, select it in <a href="#connections">Advanced</a> first.</p>
        <Recovery engine={engine}/>
      </>}
      <a className="back" href="#swap"><ArrowLeft size={15}/> Back to swaps</a>
    </section>;
    const found = swaps.find(s => s.id === id);
    if (id && found) return <Detail key={id} engine={engine} swap={found}/>;
    return <Activity swaps={swaps}/>;
  }
  return <Composer engine={engine} saved={saved}/>;
}
