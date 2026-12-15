import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Download, Lock, Radio, RotateCcw, Wallet } from 'lucide-react';
import { mainnetProvider, PublicError, type Engine } from '../shared.js';
import { createBrowserEngine, monitoring } from './browserEngine.js';
import { hostedPages, networks, openedAsFile, type BrowserSettings } from './browserSettings.js';
import './browserConnections.css';

type Props = { engine: Engine; onChange: (next: Engine | null) => void };
type Network = BrowserSettings['network'];
type Slot = 'loading' | 'empty' | 'saved' | 'blocked';

export function BackupButton() {
  const [error, fail] = useState(false);
  async function download() {
    try {
      const { BrowserVault } = await import('roux/browser');
      const bytes = BrowserVault.exportBackup();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      link.download = 'roux-' + Date.now() + '.vault';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      fail(false);
    } catch {
      fail(true);
    }
  }
  return <>
    <button className="secondary" type="button" onClick={download}>
      <Download size={16} /> Download encrypted backup
    </button>
    {error && <p className="error" role="alert">Cannot access the vault. Check site storage in this browser.</p>}
  </>;
}

function Session({ engine, onChange }: Props) {
  const { connection } = engine.snapshot();
  const wallet = connection.mode === 'wallet';
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState(false);
  const [warn, setWarn] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  if (!wallet && upgrade) return <Setup onChange={onChange} initialWallet />;
  async function reconnect() {
    setBusy(true);
    fail(false);
    try { await engine.reconnect(); }
    catch { fail(true); }
    finally { setBusy(false); }
  }
  function disconnect() {
    if (wallet && monitoring(engine) && !warn) { setWarn(true); return; }
    setBusy(true);
    onChange(null);
  }
  return <section className="card connections browser-connections">
    <div className="row"><h1>Connections</h1><span className="pill">{connection.network}</span></div>
    <dl className="facts">
      <dt>Wallet</dt><dd>{wallet ? 'LND' : 'Quotes only'}</dd>
      <dt>Transport</dt><dd>{connection.transport}</dd>
      <dt>Beignet provider</dt><dd>{connection.connected ? 'Connected' : 'Disconnected'}</dd>
    </dl>
    <div className="copy"><span>Provider public key</span><p><code>{connection.provider}</code></p></div>
    {!connection.connected && <button className="secondary" onClick={reconnect} disabled={busy}>
      <RotateCcw size={16} /> Reconnect provider
    </button>}
    {error && <p className="error" role="alert">Unable to reach the provider. Check the endpoint and network.</p>}
    {!wallet && <button className="secondary" disabled={busy} onClick={() => setUpgrade(true)}>
      <Wallet size={16} /> Connect LND wallet
    </button>}
    {wallet && <>
      <h2>Recovery vault</h2>
      <p className="muted note">Keep this tab open and unlocked while swaps are active. Save a fresh backup after each swap and keep the passphrase separately. To resume, use the same node, provider and network.</p>
      <BackupButton />
    </>}
    {warn && <p role="alert" className="error">Locking pauses monitoring, claims and refunds. It does not cancel pending payments. Unlock again promptly to resume.</p>}
    <button className="secondary" disabled={busy} onClick={disconnect}>
      {wallet && <Lock size={16} />} {warn ? 'Lock and pause monitoring' : wallet ? 'Lock wallet' : 'Disconnect'}
    </button>
    <a className="primary" href="#swap">{warn ? 'Keep monitoring' : 'Back to swaps'} <ArrowRight size={16} /></a>
  </section>;
}

function LocalWalletHelp() {
  return <>
    <h2>Open the wallet on localhost</h2>
    <p className="muted">This file supports the demo and live quotes. Your wallet needs a stable web address for the encrypted recovery vault and LND permissions.</p>
    <p>In a terminal, open the extracted Roux Web folder and run</p>
    <pre>python3 -m http.server 4173 --bind 127.0.0.1</pre>
    <p className="muted note">Once it starts, open the address below. Use the same address and port each time. Keep the server and tab open during swaps.</p>
    <a className="primary" href="http://127.0.0.1:4173/#connections" target="_blank" rel="noreferrer">
      Open 127.0.0.1:4173 <ArrowRight size={16} />
    </a>
    <a className="secondary" href="https://github.com/coreyphillips/roux-web#browser-wallet" target="_blank" rel="noreferrer">Wallet setup guide</a>
  </>;
}

function Setup({ onChange, initialWallet = false }: Pick<Props, 'onChange'> & { initialWallet?: boolean }) {
  const [wallet, setWallet] = useState(initialWallet);
  const [network, setNetwork] = useState<Network>(initialWallet ? 'regtest' : 'mainnet');
  const [provider, setProvider] = useState(initialWallet ? '' : mainnetProvider);
  const [slot, setSlot] = useState<Slot>('loading');
  const [restore, setRestore] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const mounted = useRef(true);
  const macaroon = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const repeat = useRef<HTMLInputElement>(null);
  const mainnet = network === 'mainnet';
  const framed = mainnet && window.self !== window.top;
  const needsConsent = hostedPages || mainnet;
  const ready = !wallet || (!framed && (slot === 'saved' || slot === 'empty') && (!needsConsent || accepted));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!wallet || openedAsFile()) return;
    let active = true;
    import('roux/browser').then(({ BrowserVault }) => {
      if (active) setSlot(BrowserVault.exists() ? 'saved' : 'empty');
    }).catch(() => { if (active) setSlot('blocked'); });
    return () => { active = false; };
  }, [wallet]);

  function select(nextWallet: boolean, next: Network) {
    setWallet(nextWallet);
    setNetwork(next);
    setProvider(next === 'mainnet' ? mainnetProvider : '');
    setAccepted(false);
    setRestore(false);
    fail('');
  }

  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !ready) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    // Unnamed credentials stay out of form serialization. Clear the fields
    // immediately before the first asynchronous step, even on failure.
    const passphrase = password.current?.value ?? '';
    const repeated = repeat.current?.value;
    const macaroonHex = macaroon.current?.value.trim() ?? '';
    for (const field of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) field.value = '';
    setBusy(true);
    fail('');
    try {
      const base = { network, provider: provider.trim() };
      let config: BrowserSettings = { ...base, mode: 'quotes' };
      if (wallet) {
        const vault = slot === 'saved' ? 'open' : restore ? 'restore' : 'create';
        if (vault === 'create' && passphrase !== repeated) {
          throw new PublicError('The passphrases do not match.');
        }
        const backup = values.get('backup');
        config = {
          ...base, mode: 'wallet', vault, passphrase,
          lndUrl: String(values.get('lnd')).trim(), chainUrl: String(values.get('chain')).trim(),
          macaroonHex,
          backup: backup instanceof File ? await backup.text() : undefined,
          acceptMainnet: network === 'mainnet' && accepted,
          acceptTestWallet: network !== 'mainnet' && accepted
        };
      }
      if (!mounted.current) return;
      const next = await createBrowserEngine(config);
      if (!mounted.current) { await next.close(); return; }
      onChange(next);
    } catch (err) {
      fail(err instanceof PublicError ? err.message : 'Could not connect. Check browser support and site permissions.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="card connections browser-connections">
    <div className="row"><h1>Connections</h1><span className="pill">Browser</span></div>
    <div className="browser-modes" role="group" aria-label="Connection type">
      <button disabled={busy} aria-pressed={!wallet} onClick={() => wallet && select(false, 'mainnet')}>
        <Radio size={17} /> Live quotes
      </button>
      <button disabled={busy} aria-pressed={wallet} onClick={() => !wallet && select(true, 'regtest')}>
        <Wallet size={17} /> LND wallet
      </button>
    </div>
    {wallet && openedAsFile() ? <LocalWalletHelp /> : <>
    <p className="muted note">{wallet
      ? 'Connect directly to your LND node and trusted Esplora API. Both endpoints must allow this site via CORS.'
      : 'Check current swap fees without a wallet. Connecting may reveal your IP address to the provider or relay.'}</p>
    {wallet && <div className="browser-help">
      <a href="https://github.com/coreyphillips/roux-web#browser-wallet" target="_blank" rel="noreferrer">Wallet setup guide</a>
      {import.meta.env?.MODE === 'pages' && <a href={import.meta.env.BASE_URL + 'roux-web.zip'} download>
        <Download size={15} /> Download standalone app
      </a>}
    </div>}
    <form autoComplete="off" onSubmit={connect}>
      <fieldset className="setup" disabled={busy}>
        <label>Bitcoin network
          <select value={network} onChange={e => select(wallet, e.target.value as Network)}>
            {networks.map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
        <label>Beignet pairing URI
          <textarea required rows={3} value={provider} autoCapitalize="none" spellCheck="false"
            placeholder="Public key followed by @wss://… or @iroh:…" onChange={e => setProvider(e.target.value)} />
        </label>
        <p className="muted note">{provider === mainnetProvider
          ? 'The default is the public mainnet Beignet provider from the Roux quickstart.'
          : 'Use a secure WebSocket address or an Iroh URI with its HTTPS relay hint.'}</p>
        {wallet && <>
          {slot === 'blocked' && <p className="error" role="alert">Enable site storage and reload to use the wallet.</p>}
          {framed && <p className="error" role="alert">Open Roux Web directly in its own tab to connect a wallet.</p>}
          {mainnet && hostedPages && <p className="mainnet-warning note">
            <strong>GitHub Pages shares this origin with other projects.</strong> Code on this origin can access an unlocked wallet.
            For better isolation, serve the standalone app on a dedicated origin you control.
          </p>}
          {needsConsent && !framed && <label className="browser-consent">
            <input type="checkbox" required checked={accepted} onChange={e => setAccepted(e.target.checked)} />
            {mainnet ? 'I trust this site and understand that this mainnet connection can spend real bitcoin.'
              : 'I am using a dedicated test node and test credentials only.'}
          </label>}
          {ready && <div className="setup" key={network}>
            <label>LND REST URL<input required type="url" name="lnd" placeholder="https://…" /></label>
            <label>Esplora API URL<input required type="url" name="chain" placeholder="https://…" /></label>
            <label>Scoped LND macaroon (hex)
              <input required type="password" ref={macaroon} autoComplete="off" spellCheck="false" />
            </label>
            <p className="muted note">Verify the LND URL before connecting. Use a short-lived, limited macaroon. Never enter an admin macaroon.</p>
            <h2>{slot === 'saved' ? 'Unlock recovery vault' : restore ? 'Restore backup' : 'Create recovery vault'}</h2>
            {slot === 'empty' && <>
              <label className="browser-consent">
                <input type="checkbox" checked={restore} onChange={e => setRestore(e.target.checked)} />
                Restore an encrypted backup
              </label>
              {restore && <label>Latest vault backup<input type="file" name="backup" required /></label>}
            </>}
            <p className="muted note">{slot === 'saved' || restore
              ? 'Use the original node, network, provider and passphrase. For a different network, use a separate browser profile.'
              : 'This browser stores one encrypted ledger for this node, network and provider. Keep a backup and a separate copy of the passphrase.'}</p>
            <label>Vault passphrase
              <input type="password" ref={password} required autoComplete="off" minLength={12} placeholder="At least 12 characters" />
            </label>
            {slot === 'empty' && !restore && <label>Confirm passphrase
              <input type="password" ref={repeat} required autoComplete="off" minLength={12} />
            </label>}
          </div>}
        </>}
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" className="primary" disabled={!ready || !provider.trim() || busy}>
          {busy ? 'Connecting…' : !wallet ? 'Connect for live quotes' : slot === 'saved'
            ? 'Unlock and connect' : restore ? 'Restore and connect' : 'Create vault and connect'}
          <ArrowRight size={17} />
        </button>
        {wallet && slot === 'saved' && <BackupButton />}
      </fieldset>
    </form>
    </>}
  </section>;
}

export function BrowserConnections(props: Props) {
  return props.engine.snapshot().connection.mode === 'demo'
    ? <Setup onChange={props.onChange} /> : <Session {...props} />;
}
