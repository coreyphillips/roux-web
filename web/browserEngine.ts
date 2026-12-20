import { startSharedWallet } from '../shared-wallet.js';
import { PublicError, type Engine } from '../shared.js';
import { validateBrowserSettings, type BrowserSettings } from './browserSettings.js';

type BrowserSDK = typeof import('roux/browser');
type WalletConfig = Extract<BrowserSettings, { mode: 'wallet' }>;

async function unlock(sdk: BrowserSDK, settings: WalletConfig, provider: string) {
  const { network, lndUrl, chainUrl, passphrase, macaroonHex } = settings;
  const chain = new sdk.EsploraChain(chainUrl, network);
  if (typeof chain.currentHeight === 'function') {
    const fetchHeight = chain.currentHeight.bind(chain);
    let cachedHeight: number | undefined;
    let cachedAt = 0;
    let inFlight: Promise<number> | undefined;
    chain.currentHeight = () => {
      if (cachedHeight !== undefined && Date.now() - cachedAt < 5_000) return Promise.resolve(cachedHeight);
      if (inFlight) return inFlight;
      const pending = fetchHeight().then(height => {
        cachedHeight = height;
        cachedAt = Date.now();
        return height;
      }).finally(() => {
        if (inFlight === pending) inFlight = undefined;
      });
      inFlight = pending;
      return pending;
    };
  }
  let wallet: InstanceType<BrowserSDK['BrowserLndWallet']> | undefined;
  try {
    await chain.verifyNetwork();
    wallet = new sdk.BrowserLndWallet({ network, url: lndUrl, macaroonHex });
    const nodeId = await wallet.connect();
    const binding = { network, nodeId, provider, passphrase };
    const vault = settings.vault === 'restore'
      ? await sdk.BrowserVault.restore(binding, settings.backup!)
      : await sdk.BrowserVault[settings.vault](binding);
    return { chain, wallet, vault, nodeId };
  } catch (error) {
    wallet?.close();
    chain.close();
    if (error instanceof sdk.BrowserVaultError) throw new PublicError(error.message);
    throw new PublicError(wallet
      ? 'Unable to verify LND. Check the network, endpoint, TLS, CORS and macaroon permissions.'
      : 'Unable to verify Esplora. Check the network, API endpoint, TLS and CORS.');
  }
}

// Keep credentials out of the returned session, including its closures.
export async function createBrowserEngine(
  settings: BrowserSettings,
  notify: () => void = () => window.dispatchEvent(new Event('roux-change')),
  load: () => Promise<BrowserSDK> = () => import('roux/browser')
): Promise<Engine> {
  validateBrowserSettings(settings);
  const sdk = await load();
  const { provider, network } = settings;
  let peer;
  try { peer = sdk.parseNodeUri(provider); }
  catch { throw new PublicError('Invalid Beignet pairing URI. Check the key and transport.'); }
  const session = settings.mode === 'wallet' ? await unlock(sdk, settings, peer.pubkeyHex) : undefined;
  return start(sdk, network, provider, peer, session, notify);
}

async function start(
  sdk: BrowserSDK, network: BrowserSettings['network'], provider: string,
  peer: ReturnType<BrowserSDK['parseNodeUri']>, session: Awaited<ReturnType<typeof unlock>> | undefined,
  notify: () => void
): Promise<Engine> {
  let link: InstanceType<BrowserSDK['BrowserPeerLink']> | undefined;
  let swaps: InstanceType<BrowserSDK['SwapClient']> | undefined;
  let engine: Engine | undefined;
  let stopped = false;
  let key: Uint8Array | undefined;

  async function dispose() {
    if (stopped) return;
    stopped = true;
    try {
      await swaps?.stop();
    } finally {
      try { await link?.close(); } finally {
        key?.fill(0);
        session?.wallet.close();
        session?.chain.close();
        await session?.vault.close();
      }
    }
  }

  try {
    key = session?.vault.peerKey();
    const transport = new sdk.BrowserPeerLink({ network, privateKey: key });
    link = transport;
    swaps = new sdk.SwapClient({
      link: transport, network, storage: session?.vault, chain: session?.chain,
      payer: session?.wallet, invoiceSource: session?.wallet, funder: session?.wallet,
      refuseEphemeralStorage: !session,
      policy: { chainPollMs: network === 'regtest' ? 15_000 : 30_000 }
    });
    const client = {
      swaps,
      async open() {},
      async connect() { await transport.connectNode(peer); return peer; },
      isConnected: (key: string) => transport.isPeerConnected(key),
      lightningNodeIdHex: async () => session?.nodeId ?? transport.nodeIdHex(),
      close: dispose
    };
    engine = await startSharedWallet({
      client, provider, network, chain: session?.chain, node: session ? 'lnd' : 'standalone', notify
    }, sdk);
    // Recovery can make progress without a provider. A quotes session cannot.
    if (!session) await engine.reconnect();
    return browserSession(engine, Boolean(session));
  } catch (error) {
    if (engine) await engine.close();
    else await dispose();
    if (error instanceof PublicError) throw error;
    throw new PublicError('Cannot start the swap client. Check the provider and local wallet data.');
  }
}

export function monitoring(engine: Engine) {
  const terminal = ['CLAIMED', 'PAYMENT_FAILED', 'EXPIRED', 'SETTLED', 'CANCELLED', 'REFUNDED'];
  return engine.snapshot().swaps.some(s => s.action !== 'confirm' && !terminal.includes(s.state));
}

function browserSession(engine: Engine, wallet: boolean): Engine {
  const jobs = new Set<Promise<unknown>>();
  let closing: Promise<void> | undefined;
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!jobs.size && !monitoring(engine)) return;
    event.preventDefault();
    event.returnValue = true;
  }
  if (wallet && typeof window !== 'undefined') window.addEventListener('beforeunload', beforeUnload);

  // Wait for short-lived operations to finish before closing the SDK, including
  // any write following a funding request. The SDK itself parks its swap loops.
  async function run<T>(fn: () => Promise<T>, message: string): Promise<T> {
    if (closing) throw new PublicError('The wallet is locked.');
    const pending = Promise.resolve().then(fn);
    jobs.add(pending);
    try { return await pending; }
    catch (error) {
      if (error instanceof PublicError) throw error;
      throw new PublicError(message);
    } finally { jobs.delete(pending); }
  }

  return {
    snapshot: engine.snapshot,
    reconnect: () => run(engine.reconnect, 'Could not connect to the provider.'),
    quote: (...args) => run(() => engine.quote(...args), 'Could not get a quote. Check the provider and network.'),
    prepare: (...args) => run(() => engine.prepare(...args), 'Could not verify and save the swap. Check the provider, wallet and available browser storage.'),
    confirm: id => run(() => engine.confirm(id), 'Could not confirm the swap. Check the wallet and history before retrying.'),
    close() {
      return closing ??= (async () => {
        await Promise.allSettled(jobs);
        try { await engine.close(); } finally {
          if (wallet && typeof window !== 'undefined') window.removeEventListener('beforeunload', beforeUnload);
        }
      })();
    }
  };
}
