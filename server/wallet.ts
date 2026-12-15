import { mkdirSync, rmdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  BeignetClient, BitcoinCoreChain, NoisePeerLink, noopLog, parseNodeUri,
  isTerminalReverseSwapState, isTerminalSubmarineSwapState,
  type RouxNetwork,
} from 'roux';
import { buildDaemonClient, expandHome, loadBoltzDaemonConfig } from 'roux/boltz';
import { PublicError, type Engine } from '../shared.js';
import { startSharedWallet, type WalletOptions } from '../shared-wallet.js';

type Wallet = Engine & { client: BeignetClient };
const chains = { mainnet: 'main', testnet: 'test', signet: 'signet', regtest: 'regtest' };

export async function createWallet(env: NodeJS.ProcessEnv, notify: () => void): Promise<Wallet> {
  if (!env.ROUX_CONFIG) {
    const network = (env.ROUX_NETWORK ?? 'mainnet') as RouxNetwork;
    if (!Object.hasOwn(chains, network) || !env.ROUX_PROVIDER) {
      throw new PublicError('Set a provider and a supported Bitcoin network for quotes.');
    }
    const client = new BeignetClient({ network, link: new NoisePeerLink({ network }) });
    return startWallet({ client, provider: env.ROUX_PROVIDER, network, node: 'standalone', notify });
  }

  const file = expandHome(env.ROUX_CONFIG);
  const config = loadBoltzDaemonConfig(['--configfile', file, '--datadir', dirname(file)]);
  const { network, node, provider, storePath } = config;
  if (network === 'mainnet' && env.ROUX_ALLOW_MAINNET !== '1') {
    throw new PublicError('Set ROUX_ALLOW_MAINNET=1 to enable a mainnet wallet.');
  }
  if (parseNodeUri(provider).webSocketUrl) {
    throw new PublicError('Use a TCP or Iroh provider in wallet mode.');
  }
  if (config.routingFeeLimitPpm !== undefined) {
    // Apply the daemon setting to both new and recovered swaps.
    config.policy.maxLightningFeePpm = config.routingFeeLimitPpm;
  }
  const chain = new BitcoinCoreChain(config.bitcoind);
  const { chain: bitcoinNetwork } = await chain.rpc<{ chain: string }>('getblockchaininfo');
  if (bitcoinNetwork !== chains[network]) {
    throw new PublicError('Bitcoin Core and Roux must use the same network.');
  }

  // Never time out a lock based on the age of a long-running process.
  const lock = storePath + '.roux-web.lock';
  mkdirSync(dirname(storePath), { recursive: true, mode: 0o700 });
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new PublicError('Cannot lock the wallet store. Check for another writer or a stale lock.');
  }
  const release = () => rmdirSync(lock);
  try {
    const client = buildDaemonClient(config, chain, noopLog);
    return await startWallet({ client, chain, network, node, provider, notify, release });
  } catch (error) {
    release();
    throw error;
  }
}

export function startWallet(options: WalletOptions<BeignetClient>): Promise<Wallet> {
  return startSharedWallet(options, { parseNodeUri, isTerminalReverseSwapState, isTerminalSubmarineSwapState });
}
