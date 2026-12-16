import type { RouxNetwork } from 'roux';
import { PublicError } from '../shared.js';
import { validateBrowserSettings } from './browserSettings.js';

type SDK = Pick<typeof import('roux/browser'), 'BrowserPeerLink' | 'SwapClient' | 'parseNodeUri'>;

// Use an ephemeral peer and ask for limits only. This does not touch the
// active session, its wallet, the recovery vault or the chain backend.
export async function testProvider(
  { network, provider }: { network: RouxNetwork; provider: string },
  signal: AbortSignal,
  load: () => Promise<SDK> = () => import('roux/browser')
): Promise<string> {
  validateBrowserSettings({ mode: 'quotes', network, provider });
  const cancelled = 'Connection test cancelled.';
  if (signal.aborted) throw new PublicError(cancelled);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, 25_000);
  signal.addEventListener('abort', cancel, { once: true });
  let link: InstanceType<SDK['BrowserPeerLink']> | undefined;
  let client: InstanceType<SDK['SwapClient']> | undefined;
  let failure = 'Unable to load the provider connection tools. Reload and try again.';

  async function probe() {
    const sdk = await load();
    controller.signal.throwIfAborted();
    failure = 'Invalid Beignet pairing URI. Check the key and transport.';
    const peer = sdk.parseNodeUri(provider);
    failure = 'Unable to connect. Check the provider URI, Bitcoin network and relay.';
    link = new sdk.BrowserPeerLink({ network, connectTimeoutMs: 10_000, handshakeTimeoutMs: 8_000 });
    await link.connectNode(peer);
    controller.signal.throwIfAborted();
    if (!link.isPeerConnected(peer.pubkeyHex)) throw new Error();

    failure = 'Connected, but the provider did not return valid swap limits.';
    const swaps = client = new sdk.SwapClient({ network, link, refuseEphemeralStorage: true });
    const results = await Promise.allSettled((['reverse', 'submarine'] as const).map(direction =>
      swaps.quote(peer.pubkeyHex, { direction, amountSat: 0n, timeoutMs: 6_000 })
    ));
    const [reverse, submarine] = results.map(r => r.status === 'fulfilled' && r.value.accepted);
    if (reverse && submarine) return 'Connected. The provider offers swaps in both directions.';
    if (reverse) return 'Connected. The provider offers Lightning to on-chain swaps.';
    if (submarine) return 'Connected. The provider offers on-chain to Lightning swaps.';
    if (results.every(r => r.status === 'fulfilled')) {
      failure = 'Connected, but the provider declined both swap directions.';
    }
    throw new Error();
  }

  try {
    const interrupted = new Promise<never>((_, reject) =>
      controller.signal.addEventListener('abort', () => reject(), { once: true }));
    return await Promise.race([probe(), interrupted]);
  } catch {
    if (signal.aborted) throw new PublicError(cancelled);
    if (controller.signal.aborted) throw new PublicError('Connection test timed out. Check the provider and retry.');
    throw new PublicError(failure);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    await Promise.allSettled([client?.stop(), link?.close()]);
  }
}
