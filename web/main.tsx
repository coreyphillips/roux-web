import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownUp, ChevronDown, Droplets, History, Radio, ShieldCheck, SlidersHorizontal, RotateCcw, Unplug } from 'lucide-react';
import type { Connection, Snapshot } from '../shared.js';
import { BrowserConnections } from './BrowserConnections.js';
import { currentSession, changeSession } from './local.js';
import { browser, request, post, SignInRequired } from './api.js';
import { Activity, Composer, CopyValue, Detail } from './Swap.js';
import { External } from './ExternalSwap.js';
import type { ExternalEngine } from './external.js';
import { ThemePicker } from './ThemePicker.js';
import { Setup } from './Setup.js';
import type { ChannelState } from '../channel.js';
import { RegtestChannel } from './RegtestChannel.js';
import { Liquidity } from './Liquidity.js';
import './style.css';

const iconUrl = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href;
const nav = [
  {hash:'swap', label:'Swap', Icon:ArrowDownUp},
  {hash:'history', label:'History', Icon:History},
  {hash:'liquidity', label:'Liquidity', Icon:Droplets}
];

const labels = {external:'External wallet', demo:'Demo', quotes:'Quotes only', wallet:'Wallet'};
const nodes = {demo:'Simulated node', standalone:'Standalone', lnd:'LND', cln:'Core Lightning'};

function Connections({connection: c, refresh}: {connection: Connection; refresh: () => void}) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  async function reconnect() {
    setBusy(true);
    fail('');
    try { await post('reconnect', {}); }
    catch (err) { fail((err as Error).message); }
    finally { setBusy(false); refresh(); }
  }
  return <section className="card connections">
    <h1>Connections</h1>
    <dl className="facts">
      <dt>Mode</dt><dd>{labels[c.mode]}</dd>
      <dt>Network</dt><dd>{c.network}</dd>
      <dt>Lightning node</dt><dd>{nodes[c.node]}</dd>
      <dt>Peer transport</dt><dd>{c.transport}</dd>
      <dt>Beignet provider</dt><dd>{c.mode === 'demo' ? 'Simulated' : c.connected ? 'Connected' : 'Disconnected'}</dd>
    </dl>
    {c.mode !== 'demo' && <CopyValue label="Provider public key" value={c.provider} />}
    {!c.connected && <button className="primary" onClick={reconnect} disabled={busy}><RotateCcw size={17} />
      {busy ? 'Connecting…' : 'Reconnect provider'}</button>}
    {error && <p className="error" role="alert">{error}</p>}
    <h2>{c.mode === 'wallet' ? 'Wallet configuration' : 'Connect your node'}</h2>
    <p className="muted">{c.mode === 'wallet'
      ? 'Roux reads node credentials and the provider from the server configuration. Use the same wallet and store when resuming swaps.'
      : 'Use a server-side configuration file to connect LND or Core Lightning, Bitcoin Core and a Beignet provider.'}</p>
    {c.mode !== 'wallet' && <Setup />}
    {c.mode === 'demo' && <>
      <h2>Try live quotes</h2>
      <p className="muted">Start a quote-only server with a public mainnet provider. No wallet is needed.</p>
      <pre>npm start -- --quotes</pre>
    </>}
    <a className="secondary" href="https://github.com/coreyphillips/roux-web#configuration" target="_blank" rel="noreferrer">Setup guide</a>
  </section>;
}

function App() {
  const [hash, route] = useState(location.hash);
  const [state, update] = useState<Snapshot>();
  const [channel, setChannel] = useState<ChannelState>();
  const [error, fail] = useState('');
  const [offline, setOffline] = useState(false);
  const sequence = useRef(0);
  const [screen, id] = hash.slice(1).split('/');
  const current = screen || 'swap';
  const navPage = ['resume','restore'].includes(current) ? 'history' : current;

  const refresh = useCallback(async () => {
    const version = ++sequence.current;
    try {
      const snapshot = await request<Snapshot | { channel: ChannelState }>('state');
      if (version !== sequence.current) return;
      if ('channel' in snapshot) setChannel(snapshot.channel);
      else update(snapshot);
      fail('');
      setOffline(false);
    } catch (e) {
      if (version !== sequence.current) return;
      if (e instanceof SignInRequired) { update(undefined); setChannel(undefined); fail(e.message); }
      else setOffline(true);
    }
  }, []);

  useEffect(() => {
    let stream: EventSource | undefined;
    let interval: number | undefined;
    const navigate = () => {
      if (!browser && location.hash.startsWith('#token=')) {
        location.reload();
        return;
      }
      route(location.hash);
      window.scrollTo(0,0);
    };
    window.addEventListener('hashchange', navigate);
    async function init() {
      if (!browser && location.hash.startsWith('#token=')) {
        const token = location.hash.slice(7);
        history.replaceState(null, '', '/');
        route('');
        try { await post('session', {token}); }
        catch (e) { fail((e as Error).message); return; }
      }
      await refresh();
      if (browser) {
        window.addEventListener('roux-change', refresh);
      } else {
        stream = new EventSource('/api/events');
        stream.onmessage = refresh;
        stream.onerror = () => { void refresh(); };
      }
      interval = window.setInterval(refresh, 15000);
    }
    void init();
    return () => {
      stream?.close();
      window.removeEventListener('roux-change', refresh);
      window.clearInterval(interval);
      window.removeEventListener('hashchange', navigate);
    };
  }, [refresh]);

  if (!browser && channel) return <RegtestChannel state={channel} offline={offline} refresh={refresh} />;
  const c = state?.connection;
  const external = browser && c?.mode === 'external';
  const demo = c?.mode === 'demo';
  return <>
    <header className="shell"><div className="bar">
      <a href="#swap" className="brand"><img src={iconUrl} width="34" height="34" alt="" />Roux</a>
      <nav aria-label="Main">{nav.filter(item => !browser || demo || item.hash !== 'liquidity').map(({hash,label,Icon}) =>
        <a key={hash} href={'#'+hash} aria-current={navPage === hash ? 'page' : undefined}>
          <Icon size={17} strokeWidth={2.1} />{label}
        </a>)}</nav>
      <div className="toolbar">
        <ThemePicker />
        {c && <a href="#connections" className="connection" aria-label={external ? 'Advanced settings' : 'Connections'} aria-current={current === 'connections' ? 'page' : undefined}>
          {external ? <><SlidersHorizontal size={16}/>Advanced</> : <>
          <span className={'led ' + (offline || !c.connected ? 'off' : demo ? 'simulated' : '')} />
          {demo && browser ? 'Connect' : <span>
            <span className="node-status">{demo ? 'Demo' : !c.connected ? 'Disconnected' : c.mode === 'wallet' ? nodes[c.node] : 'Quotes'} · </span>{c.network}
          </span>}
          </>}{!external && <ChevronDown size={15} />}
        </a>}
      </div>
    </div></header>
    <main className={current === 'swap' ? 'narrow' : ''}>
      {error || offline || !state || !c ? <section className="card empty" role="status">
        <Unplug size={28} /><h1>{error ? 'Sign in' : offline ? browser ? 'Wallet unavailable' : 'Server unavailable' : 'Connecting…'}</h1>
        <p>{error || (offline ? browser ? 'Check your vault and connection before retrying any payment.' : 'Check that Roux Web is running. Check history before retrying any payment.' : '')}</p>
        {offline && <button className="secondary" onClick={refresh}>Try again</button>}
      </section> : <>
        {external ? <External engine={currentSession().engine as ExternalEngine} screen={current} id={id} /> :
          current === 'connections' ? (browser
          ? <BrowserConnections engine={currentSession().engine} onChange={changeSession} />
          : <Connections connection={c} refresh={refresh} />) :
          current === 'liquidity' && (!browser || demo) ? <Liquidity connection={c} /> :
          current === 'history' ? <Activity swaps={state.swaps} /> :
          id ? <Detail key={id} swap={state.swaps.find(s => s.id === id)} connection={c} refresh={refresh} /> :
          <Composer key={c.mode + c.provider} connection={c} swaps={state.swaps} refresh={refresh} />}
        {browser && c.mode === 'wallet' && current !== 'connections' &&
          <p className="muted note monitor">Keep this tab open and unlocked for claims and refunds. <a href="#connections">Manage wallet</a></p>}
        {(!external || (current === 'swap' && !id)) && <footer>{external ? <ShieldCheck size={16}/> : <Radio size={15} />}
          {external ? 'No wallet connection required' : demo ? 'Offline demo · No real funds' :
            c.mode === 'quotes' ? 'Live quotes · No wallet connected' : 'Wallet mode · ' + c.network}
        </footer>}
      </>}
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
