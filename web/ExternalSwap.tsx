import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import {
  ArrowLeft, ArrowRight, ChevronDown, ChevronRight, Clock3, Download, Eye, EyeOff, FlaskConical,
  History, KeyRound, Lock, Radio, Server, SlidersHorizontal, Wallet
} from 'lucide-react';
import { DirectionPicker, Destination, NetworkBadge } from './SwapFields.js';
import { PaymentRequest } from './PaymentRequest.js';
import { PublicError } from '../shared.js';
import { LocalWalletHelp, Setup } from './BrowserConnections.js';
import { hostedPages, networks, openedAsFile } from './browserSettings.js';
import { ProviderFields, RestoreDefault } from './ProviderFields.js';
import { rememberConfig, savedProviders, sessionOnly } from './providers.js';
import { changeSession, startDemo } from './local.js';
import { Activity, Coin, CopyValue, editAmount } from './Swap.js';
import { title } from './status.js';
import {
  createExternalEngine, defaults, esploraDefaults, finished, SwapInputError, parseAmount,
  type ExternalConfig, type ExternalEngine, type ExternalSwap, type Review, type Unlock
} from './external.js';
import { SwapProgress, transactions } from './SwapProgress.js';
import { blockTime, resumeRoute } from './progress.js';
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
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, show] = useState(false);
  const [error, fail] = useState<{text: string; at?: RefObject<HTMLElement | null>}>();
  const password = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const restore = slot === 'restore';
  const unlocked = engine.unlocked;
  const create = slot === 'create';
  useEffect(() => {
    if (unlocked) return;
    let active = true;
    engine.hasVault().then(saved => {
      if (active) setSlot(saved ? 'open' : review ? 'create' : 'restore');
    }).catch(() => {
      if (active) { setBlocked(true); fail({text: 'Enable site storage and reload to save and recover swaps.'}); }
    });
    return () => { active = false; };
  }, [engine, unlocked, review]);

  // The form is disabled while busy, which drops keyboard focus.
  useEffect(() => {
    if (busy) return;
    const field = error?.at?.current;
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
  }, [error, busy]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail(undefined);
    const form = new FormData(e.currentTarget);
    const passphrase = password.current?.value ?? '';
    const repeated = repeat.current?.value;
    if (create && passphrase !== repeated) {
      fail({text: 'The passphrases do not match. Re-enter the confirmation.', at: repeat});
      setBusy(false);
      return;
    }
    show(false);
    if (password.current) password.current.value = '';
    if (repeat.current) repeat.current.value = '';
    try {
      if (!engine.unlocked) {
        if (!slot) return;
        const file = form.get('backup');
        const backup = file instanceof File ? await file.text() : undefined;
        await engine.unlock({ vault: slot, passphrase, backup, acceptMainnet: form.has('accept') });
      }
      if (review && !restore) {
        try { location.hash = 'swap/' + await engine.create(review); }
        finally {
          // Once the provider may have seen the terms, the next swap needs a fresh invoice.
          if (!engine.canCreate(review)) draft = { network: '', ...blank };
        }
      } else if (!location.hash.startsWith('#swap/')) {
        location.hash = location.hash === '#resume' || restore ? resumeRoute(engine.snapshot().swaps, finished) : 'history';
      }
    } catch (err) { fail({text: message(err), at: engine.unlocked ? action : password}); }
    finally { setBusy(false); }
  }

  const retry = !!review && engine.canCreate(review);
  // A visible passphrase is a plain text field. Keep it away from spell checkers and autofill.
  const secret = { type: shown ? 'text' : 'password', required: true, minLength: 12, autoComplete: 'off',
    autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false };
  return <form onSubmit={submit} autoComplete="off" className="browser-connections recovery-form">
    <fieldset disabled={busy} className="setup">
      {!unlocked && slot && <>
        <h2>{create ? 'Protect your swaps' : restore ? 'Restore from backup' : 'Unlock recovery'}</h2>
        <p className="muted note">{create
          ? 'Choose a new passphrase for the encrypted swap keys stored in this browser. Save it separately. Roux cannot reset it.'
          : 'Use your original passphrase, network and provider. Unlocking resumes monitoring and can broadcast outstanding claims.'}</p>
        {restore && <label>Latest encrypted backup<input type="file" name="backup" required /></label>}
        <div className="swap-field">
          <label htmlFor="passphrase">Recovery passphrase</label>
          <div className="paste-field">
            <input id="passphrase" ref={password} {...secret} placeholder="At least 12 characters"/>
            <button type="button" aria-label={(shown ? 'Hide' : 'Show') + ' passphrase'} onClick={() => show(!shown)}>
              {shown ? <EyeOff size={15}/> : <Eye size={15}/>} {shown ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>
        {create && <div className="swap-field">
          <label htmlFor="passphrase-repeat">Confirm passphrase</label>
          <div className="paste-field"><input id="passphrase-repeat" ref={repeat} {...secret}/></div>
        </div>}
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
      {error && <p className="error" role="alert">{error.text}</p>}
      {blocked ? null : error && unlocked && !retry ? <a className="secondary" href="#history">Check swap history</a> :
        <button className="primary" ref={action} disabled={busy || (!unlocked && !slot)}>{busy ? 'Verifying…' :
          !slot && !unlocked ? 'Checking saved swaps…' : restore ? 'Restore swaps' : review ? 'Create swap' : 'Resume swaps'} <ArrowRight size={18}/></button>}
      {onBack && <button type="button" className="secondary" onClick={onBack}>Edit swap</button>}
      {create && !unlocked && <a href="#restore" className="text-link">Restore an existing backup</a>}
    </fieldset>
  </form>;
}

function Totals({ data, network }: { data: Review | ExternalSwap; network: string }) {
  const wait = blockTime(data.confirmations, network);
  const reverse = data.direction === 'reverse';
  const estimated = 'estimatedClaimSat' in data;
  const fee = estimated ? data.estimatedClaimSat : 'claimFeeSat' in data ? data.claimFeeSat : undefined;
  return <>
    <div className="quote-receipt">
      <div className="row"><span><Coin lightning={reverse}/>You send</span>
        <b>{sats(reverse ? data.invoiceSat : data.amountSat)}</b></div>
      <div className="row"><span><Coin lightning={!reverse}/>{!reverse ? 'You receive' :
        fee === undefined ? 'Before miner fee' : estimated ? 'Estimated payout' : 'Claim output'}</span>
        <b>{sats(reverse ? data.amountSat - (fee ?? 0) : data.invoiceSat)}</b></div>
    </div>
    <dl className="facts fee-summary">
      <dt>Provider fee included</dt><dd>{sats(data.feeSat)}</dd>
      {reverse && fee !== undefined && <>
        <dt>On-chain amount</dt><dd>{sats(data.amountSat)}</dd>
        <dt>{estimated ? 'Estimated miner fee' : 'Claim fee'}</dt><dd>{sats(fee)}</dd>
      </>}
      {!('funded' in data && data.funded) && <><dt>Funding confirmations</dt><dd>{data.confirmations}{wait && ' · ' + wait}</dd></>}
    </dl>
    <p className="muted note">{reverse
      ? 'Your wallet may add a routing fee. The miner fee comes out of the on-chain amount and can reach ' + sats(data.claimCapSat!) + '.'
      : 'Send the exact deposit in one payment. Your wallet adds the Bitcoin network fee.'}</p>
    <CopyValue label={reverse ? 'Receive address' : 'Refund address'} value={data.address}/>
  </>;
}

// Keep an unfinished form while the user checks Settings or History. Memory only.
// Addresses and invoices must not reach browser storage or another network.
const blank = { reverse: true, amount: '', invoice: '', destination: '', refund: '' };
let draft = { network: '', ...blank };

function Composer({ engine, saved }: Props & { saved: boolean | 'unavailable' | undefined }) {
  const network = engine.config.network;
  const [form, setForm] = useState(() => draft.network === network ? draft : { network, ...blank });
  const { reverse, amount, invoice, destination, refund } = form;
  const [review, setReview] = useState<Review>();
  const [protect, setProtect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState<{field?: string; text: string; nearestSat?: number}>();
  const address = reverse ? destination : refund;
  const pending = engine.snapshot().swaps.filter(s => !finished(s));
  const file = openedAsFile();
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    heading.current?.focus({preventScroll: true});
    window.scrollTo(0, 0);
  }, [review, protect]);

  useEffect(() => {
    if (error && !busy) document.getElementById(error.field ?? 'review-swap')?.focus();
  }, [error, busy]);

  useEffect(() => { draft = form; }, [form]);
  // Merge into the latest form. A paste can finish after another field changes.
  const update = (next: Partial<typeof blank>) => setForm(previous => ({ ...previous, ...next }));
  const setAmount = (value: string) => update({amount: value});
  function change(next: Partial<typeof blank>) {
    fail(undefined);
    update(next);
  }

  async function request(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (reverse && !parseAmount(amount)) {
      fail({field: 'amount', text: 'Enter a positive amount in whole sats.'});
      return;
    }
    setBusy(true);
    fail(undefined);
    try {
      const result = await engine.review(reverse
        ? { direction: 'reverse', amountSat: parseAmount(amount), address }
        : { direction: 'submarine', invoice, address });
      setReview(result);
    } catch (err) {
      fail({text: message(err), ...(err instanceof SwapInputError && {field: err.field, nearestSat: err.nearestSat})});
    } finally { setBusy(false); }
  }

  function edit() {
    setProtect(false);
    setReview(undefined);
  }

  if (review) return <section className="card detail review">
    <div className="row"><h1 ref={heading} tabIndex={-1}>{protect ? 'Swap recovery' : 'Review swap'}</h1>
      <NetworkBadge network={network}/></div>
    {protect ? <details className="review-summary">
      <summary><span>You send</span><b>{sats(reverse ? review.invoiceSat : review.amountSat)}</b><ChevronDown size={16}/></summary>
      <Totals data={review} network={network}/>
      {review.invoice && <CopyValue label="Receiving invoice" value={review.invoice}/>}
    </details> : <>
      <Totals data={review} network={network}/>
      {review.invoice && <CopyValue label="Receiving invoice" value={review.invoice}/>}
      <p className="notice note"><Clock3 size={17}/><span><strong>Keep this tab open.</strong> {review.invoice
        ? 'The provider gets your invoice and attempts payment after confirmation. If unpaid, request a refund after the timeout.'
        : 'Roux claims after one funding confirmation. Lightning can settle while the payout confirms.'}</span></p>
    </>}
    {file ? <><LocalWalletHelp/><button className="secondary" onClick={edit}>Edit swap</button></>
      : saved === 'unavailable' && !engine.unlocked ? <>
        <p role="alert" className="error">Enable site storage and reload to save swap keys before creating a swap.</p>
        <button className="secondary" onClick={edit}>Edit swap</button>
      </> : protect || engine.unlocked ? <Recovery engine={engine} review={review} onBack={edit}/>
      : <div className="review-actions">
        <button className="primary" disabled={saved === undefined} onClick={() => setProtect(true)}>
          {saved === undefined ? 'Checking saved swaps…' : saved ? 'Enter recovery passphrase' : 'Set recovery passphrase'} <ArrowRight size={18}/>
        </button>
        <button className="secondary" onClick={edit}>Edit swap</button>
      </div>}
  </section>;

  const addressHint = network === 'mainnet' ? 'bc1q… or bc1p…' : network === 'regtest' ? 'bcrt1…' : 'tb1…';
  const amountError = error?.field === 'amount' ? error.text : undefined;
  return <>
    {!engine.unlocked && saved === true && !file && <a className="pending resume-link" href="#resume">
      <History size={17}/> Unlock and resume saved swaps <ArrowRight size={16}/>
    </a>}
    <section className="card external-form">
      <div className="row"><h1 ref={heading} tabIndex={-1}>Swap Bitcoin</h1><NetworkBadge network={network}/></div>
      <p className="swap-intro" aria-live="polite">{reverse
        ? 'Pay a Lightning invoice to receive bitcoin on-chain.'
        : 'Pay on-chain to receive sats over Lightning.'}</p>
      <form autoComplete="off" onSubmit={request} className="browser-connections">
        <fieldset disabled={busy} className="setup">
          <DirectionPicker reverse={reverse} toggle={() => change({reverse: !reverse})}/>
          {reverse ? <div className="swap-field">
            <label htmlFor="amount">On-chain amount</label>
            <div className="amount-field">
              <input id="amount" aria-label="On-chain amount in sats" aria-describedby="amount-hint"
                aria-invalid={!!amountError} required inputMode="numeric" placeholder="0" value={amount}
                onChange={e => change({amount: e.target.value})}
                onFocus={e => editAmount(e.target, parseAmount(amount) ? amount.replaceAll(',', '') : amount, setAmount)}
                onBlur={() => {
                  const n = Number(amount);
                  if (/^\d+$/.test(amount) && Number.isSafeInteger(n)) setAmount(n.toLocaleString('en-US'));
                }}/>
              <span className="unit">sats</span>
            </div>
            <p id="amount-hint" role={amountError ? 'alert' : undefined} className={amountError ? 'error' : 'muted note'}>
              {amountError || 'The miner fee is deducted from this amount.'}</p>
            {amountError && error?.nearestSat && <button type="button" className="use-amount" onClick={e => {
              const form = e.currentTarget.form;
              change({amount: error.nearestSat!.toLocaleString('en-US')});
              // This button is about to disappear. Keep keyboard focus on the next step.
              form?.querySelector<HTMLElement>('[type=submit]')?.focus();
            }}>Use {sats(error.nearestSat)}</button>}
          </div> : <Destination key="invoice" id="invoice" label="Lightning invoice" multiline value={invoice}
            placeholder="Fixed-amount BOLT 11 invoice" error={error?.field === 'invoice' ? error.text : undefined}
            onChange={value => change({invoice: value})}
            hint="Use a fresh invoice with time for confirmation."/>}
          <Destination key={reverse ? 'receive' : 'refund'} id="address" label={reverse ? 'Bitcoin receive address' : 'Bitcoin refund address'}
            placeholder={addressHint} value={address} error={error?.field === 'address' ? error.text : undefined}
            onChange={value => change(reverse ? {destination: value} : {refund: value})}
            hint={reverse ? undefined : 'For refunds if the invoice goes unpaid.'}/>
          {error && !error.field && <p role="alert" className="error">{error.text}</p>}
          <button type="submit" id="review-swap" className="primary" disabled={busy || !address.trim() || !(reverse ? amount.trim() : invoice.trim())}>
            {busy ? 'Getting live quote…' : 'Review swap'} <ArrowRight size={19}/>
          </button>
        </fieldset>
      </form>
      <a className="provider-summary" href="#connections"><Server size={15}/>{providerLabel(engine.config)}<ChevronRight size={15}/></a>
      {sessionOnly() && <p className="error" role="alert">Browser storage is unavailable. These settings apply only to this tab. Keep the provider URI for recovery.</p>}
    </section>
    {pending.length > 0 ? <a className="pending" href="#history"><Clock3 size={17}/>{pending.length} open {pending.length === 1 ? 'swap' : 'swaps'}</a>
      : !engine.unlocked && saved === false && !file && <a href="#restore" className="text-link restore-swap"><History size={16}/>
        Restore a swap</a>}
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
    <div className="row"><a href="#history" className="back"><ArrowLeft size={16}/> History</a><NetworkBadge network={engine.config.network}/></div>
    {(!waiting || swap.paymentSent || swap.action || swap.deadline) && <h1 aria-live="polite">{title(swap)}</h1>}
    {waiting && !swap.action && !swap.deadline &&
      <PaymentRequest engine={engine} swap={swap} backup={saved => <Backup engine={engine} saved={saved}/>}/>}
    <SwapProgress swap={swap} engine={engine}/>
    <details className="review-summary">
      <summary><span>Amounts and fees</span><b>{sats(swap.direction === 'reverse' ? swap.invoiceSat : swap.amountSat)}</b><ChevronDown size={16}/></summary>
      <Totals data={swap} network={engine.config.network}/>
    </details>
    {swap.canRefund && <form className="browser-connections setup" onSubmit={refund}>
      <h2>Refund deposit</h2>
      <p className="note">Roux cannot check your receiving wallet. A refund can race a pending payment. The miner fee is deducted from the refund and can reach {sats(swap.refundCapSat!)}.</p>
      <label className="browser-consent"><input name="unpaid" type="checkbox" required/>I checked my wallet. The invoice is unpaid and no payment is pending.</label>
      <button className="primary" disabled={busy}>{busy ? 'Checking deposit…' : 'Send refund to my address'}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
    <details className="review-summary">
      <summary><span>Swap details</span><ChevronDown size={16}/></summary>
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

export function Settings({engine}: Props) {
  const [advanced, showAdvanced] = useState<'wallet' | 'quotes' | 'provider'>();
  const [config, edit] = useState<ExternalConfig>({...engine.config});
  const [error, fail] = useState('');
  const [warn, setWarn] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = engine.snapshot().swaps.some(s => !finished(s));
  async function apply(next: ExternalConfig) {
    if (engine.working || pending || busy) return;
    setBusy(true);
    fail('');
    try {
      const selected = rememberConfig(next);
      await changeSession(createExternalEngine(selected));
    } catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }
  async function lock() {
    if (engine.working || busy) return;
    setBusy(true);
    fail('');
    try {
      await changeSession(createExternalEngine(engine.config), null);
    } catch (err) { fail(message(err)); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    edit({...engine.config});
    setWarn(false);
    fail('');
  }, [engine]);
  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus({preventScroll: true});
    window.scrollTo(0, 0);
  }, [advanced]);
  if (advanced === 'provider' && !pending) return <section className="card connections browser-connections">
    <button type="button" className="back" onClick={() => { showAdvanced(undefined); edit({...engine.config}); fail(''); }}>
      <ArrowLeft size={15}/> Advanced settings
    </button>
    <div className="row"><h1 tabIndex={-1}>Provider settings</h1><NetworkBadge network={config.network}/></div>
    <form className="setup network-form" autoComplete="off" onSubmit={e => { e.preventDefault(); void apply(config); }}>
      <p className="muted note">The provider and relay can see your IP. Use an Esplora service you trust for confirmations, claims and refunds.</p>
      <label>Bitcoin network<select value={config.network} onChange={e => {
        const network = e.target.value as ExternalConfig['network'];
        fail('');
        edit(network === engine.config.network ? {...engine.config} : network === 'mainnet' ? {...defaults} :
          { network, provider: '', ...esploraDefaults[network] });
      }}>{networks.map(n => <option key={n}>{n}</option>)}</select></label>
      <ProviderFields key={config.network} network={config.network} provider={config.provider}
        onChange={provider => { fail(''); edit({...config, provider}); }}/>
      <label>Esplora API URL<input type="url" required value={config.chainUrl}
        placeholder={esploraDefaults[config.network].chainUrl || 'http://127.0.0.1:3002'}
        onChange={e => { fail(''); edit({...config, chainUrl: e.target.value.trim()}); }}/></label>
      <label>Backup Esplora API URL (optional)<input type="url" value={config.backupChainUrl ?? ''}
        placeholder={esploraDefaults[config.network].backupChainUrl || 'Optional failover Esplora URL'}
        onChange={e => {
          fail('');
          const backup = e.target.value.trim();
          edit({...config, backupChainUrl: backup || undefined});
        }}/></label>
      <p className="muted note">{engine.unlocked
        ? 'No active swaps are open. Applying new settings locks the current recovery session and saves these endpoints in this browser.'
        : 'Used automatically if the primary Esplora rate-limits or is unavailable. This browser remembers the endpoints you apply. Use public URLs without credentials.'}</p>
      <button className="primary" disabled={engine.working || busy}>{busy ? 'Applying…' : 'Use settings'}</button>
      {error && <p className="error" role="alert">{error}</p>}
      <RestoreDefault disabled={engine.working || busy} restore={() => void apply(defaults)}/>
      <p className="muted note reset-hint">Switch back to the mainnet provider, mempool.space Esplora and Blockstream backup. Your saved list stays intact.</p>
    </form>
  </section>;
  if (advanced && !pending) return <>
    <button type="button" className="back settings-back" onClick={() => showAdvanced(undefined)}><ArrowLeft size={15}/> Advanced settings</button>
    <Setup initialWallet={advanced === 'wallet'} onChange={changeSession}/>
  </>;
  return <section className="card connections browser-connections settings">
    <div className="row"><h1 tabIndex={-1}>Advanced settings</h1><NetworkBadge network={engine.config.network}/></div>
    {pending ? <>
      <h2>Swap recovery</h2>
      <p className="muted note">Active swaps are being monitored. Finish them or lock recovery to change providers, networks or wallet modes.</p>
      <CopyValue label="Provider URI" value={engine.config.provider}/>
      <CopyValue label="Esplora API" value={engine.config.chainUrl}/>
      {engine.config.backupChainUrl && <CopyValue label="Backup Esplora API" value={engine.config.backupChainUrl}/>}
      <Backup engine={engine}/>
      {warn && <p className="mainnet-warning">Locking will pause monitoring and claims for open swaps. Resume using this network, provider and passphrase.</p>}
      <button type="button" className="secondary" disabled={engine.working || busy} onClick={() => !warn ? setWarn(true) : void lock()}>
        <Lock size={17}/>{busy ? 'Locking…' : warn ? 'Lock and pause monitoring' : 'Lock recovery'}
      </button>
    </> : <>
      <h2>Swap preferences</h2>
      <div className="settings-list">
        <button type="button" className="setting-option" disabled={engine.working || busy} onClick={() => showAdvanced('provider')}>
          <SlidersHorizontal size={20}/>
          <span><b>Network, provider and Esplora</b><small>{providerLabel(engine.config)}</small></span>
          <ChevronRight size={17}/>
        </button>
        {!engine.unlocked && <a href="#restore" className="setting-option"><KeyRound size={20}/>
          <span><b>Resume or restore swaps</b><small>Unlock this browser or use a backup</small></span><ChevronRight size={17}/></a>}
      </div>
      {engine.unlocked && <>
        <h2>Swap recovery</h2>
        <p className="muted note">Recovery is unlocked with no active swaps. Changing network, provider or Esplora will lock this session.</p>
        <Backup engine={engine}/>
        <button type="button" className="secondary" disabled={engine.working || busy} onClick={() => void lock()}>
          <Lock size={17}/>{busy ? 'Locking…' : 'Lock recovery'}
        </button>
      </>}
      <h2>Other modes</h2>
      <div className="settings-list">
        <button type="button" className="setting-option" disabled={engine.working || busy} onClick={() => showAdvanced('wallet')}><Wallet size={20}/>
          <span><b>Connect LND wallet</b><small>Pay and receive through your node</small></span><ChevronRight size={17}/></button>
        <button type="button" className="setting-option" disabled={engine.working || busy} onClick={() => showAdvanced('quotes')}><Radio size={20}/>
          <span><b>Live quotes only</b><small>Check fees and swap limits</small></span><ChevronRight size={17}/></button>
        <button type="button" className="setting-option" disabled={engine.working || busy} onClick={() => void startDemo()}><FlaskConical size={20}/>
          <span><b>Try offline demo</b><small>Practice without using real funds</small></span><ChevronRight size={17}/></button>
      </div>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    {import.meta.env?.MODE === 'pages' && <a className="text-link" href={import.meta.env.BASE_URL + 'roux-web.zip'} download>
      <Download size={16}/> Download standalone app</a>}
  </section>;
}

export function External({engine, screen, id}: Props & {screen: string; id?: string}) {
  const [vault, setVault] = useState<{owner: ExternalEngine; saved: boolean | 'unavailable'}>();
  const saved = vault?.owner === engine ? vault.saved : undefined;
  useEffect(() => {
    let active = true;
    if (!openedAsFile()) engine.hasVault().then(value => {
      if (active) setVault({owner: engine, saved: value});
    }).catch(() => { if (active) setVault({owner: engine, saved: 'unavailable'}); });
    return () => { active = false; };
  }, [engine, engine.unlocked]);
  const {swaps} = engine.snapshot();
  if (screen === 'connections') return <Settings engine={engine}/>;
  if (screen === 'history' || screen === 'resume' || screen === 'restore' || id) {
    if (!engine.unlocked) {
      const empty = screen === 'history' && !id && saved === false;
      return <section className="card detail recovery-page">
        <div className="row"><h1>Swap history</h1><NetworkBadge network={engine.config.network}/></div>
        {openedAsFile() ? <LocalWalletHelp/> : saved === 'unavailable' ?
          <p className="error" role="alert">Cannot read saved swaps. Enable browser storage and reload to check recovery.</p> :
          saved === undefined ? <p role="status">Checking this browser…</p> :
          empty ? <div className="empty-history">
            <div className="empty-art"><History size={32}/></div>
            <h2>No saved swaps here</h2>
            <p className="muted">This browser has no swaps for the selected network and provider.</p>
            <a className="primary" href="#swap">New swap <ArrowRight size={17}/></a>
            <a className="secondary" href="#restore"><KeyRound size={17}/> Restore from backup</a>
          </div> : <>
            {id && !saved && <p role="status">No recovery keys found here. Check your provider or restore your backup.</p>}
            <Recovery engine={engine}/>
            <a className="back" href="#swap"><ArrowLeft size={15}/> Back to swaps</a>
          </>}
        {!openedAsFile() && <a className="provider-summary" href="#connections">
          <Server size={15}/> {providerLabel(engine.config)} <ChevronRight size={15}/>
        </a>}
      </section>;
    }
    const found = swaps.find(s => s.id === id);
    if (id && found) return <Detail key={id} engine={engine} swap={found}/>;
    return <>
      {id && <p className="notice swap-missing" role="status">This swap was not found. Check the original network, provider and backup.</p>}
      <Activity swaps={swaps} badge={<NetworkBadge network={engine.config.network}/>}/>
    </>;
  }
  return <Composer engine={engine} saved={saved}/>;
}
