import { mkdirSync, rmdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  BeignetClient, BitcoinCoreChain, NoisePeerLink, noopLog, parseNodeUri,
  isTerminalReverseSwapState, isTerminalSubmarineSwapState,
  type IReverseSwapRecord, type ISubmarineSwapRecord, type ISwapChain, type RouxNetwork,
} from 'roux';
import { buildDaemonClient, expandHome, loadBoltzDaemonConfig } from 'roux/boltz';
import { PublicError, type Direction, type Engine, type Swap } from '../shared.js';

type Wallet = Engine & { client: BeignetClient };
type RecordView = IReverseSwapRecord | ISubmarineSwapRecord;
type Options = {
  client: BeignetClient;
  provider: string;
  network: RouxNetwork;
  node: 'lnd' | 'cln' | 'standalone';
  chain?: Pick<ISwapChain, 'currentHeight'>;
  notify: () => void;
  release?: () => void;
};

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

function sat(value: string | bigint): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new PublicError('The provider or ledger returned an invalid amount.');
  }
  return amount;
}

export async function startWallet(options: Options): Promise<Wallet> {
  const { client, network, node, chain, notify } = options;
  const { pubkeyHex: provider, iroh, webSocketUrl } = parseNodeUri(options.provider);
  const transport = iroh ? 'Iroh' : webSocketUrl ? 'WebSocket' : 'TCP';
  const { reverse, submarine, policy } = client.swaps;
  const approvals = new Map<string, 'ready' | 'submitted'>();
  const errors = new Set<string>();
  let closed = false;
  let connecting: Promise<void> | undefined;
  let recovery: Promise<void> | undefined;
  let retry: NodeJS.Timeout | undefined;

  async function reconnect() {
    if (closed) throw new PublicError('Roux is shutting down.', 503);
    if (client.isConnected(provider)) return;
    connecting ??= client.connect(options.provider)
      .then(() => undefined)
      .catch(() => { throw new PublicError('Could not connect to the Beignet provider.', 503); })
      .finally(() => {
        connecting = undefined;
        if (!closed) notify();
      });
    return connecting;
  }

  function confirmations(direction: Direction, requested: number) {
    return direction === 'reverse' ? policy.minFundingConfirmations : requested;
  }

  // Mirror the SDK limit applied by ReverseSwap.payVerified.
  function routingLimit(invoiceSat: bigint) {
    const variableFee = invoiceSat * BigInt(policy.maxLightningFeePpm) / 1_000_000n;
    return sat(variableFee > policy.minLightningFeeSat ? variableFee : policy.minLightningFeeSat);
  }

  // Construct a public view field by field. The ledger can contain private
  // keys, preimages, signed transactions and sensitive node errors.
  function view(r: RecordView): Swap {
    const sub = 'providerExpiresAt' in r;
    const direction = sub ? 'submarine' : 'reverse';
    const id = r.swapIdHex;
    const expiresAt = 1000 * (sub ? Math.min(r.invoiceExpiresAt, r.providerExpiresAt) : r.invoiceExpiresAt);
    const untouched = r.state === 'CREATED' && !r.funding;
    const unknown = untouched && sub && r.fundingAttempt;
    const expired = untouched && !unknown && Date.now() >= expiresAt;
    const terminal = sub ? isTerminalSubmarineSwapState(r.state) : isTerminalReverseSwapState(r.state);
    let action: Swap['action'];
    if (unknown) action = 'checkFunding';
    else if (!terminal && !expired && (errors.has(id) || r.providerNodeIdHex !== provider)) action = 'attention';
    else if (untouched && !expired && approvals.get(id) === 'ready' && (sub || !r.payment)) action = 'confirm';
    const msat = BigInt(r.invoiceAmountMsat);
    if (msat % 1000n !== 0n) throw new PublicError('Expected a whole-satoshi invoice.');
    return {
      id, direction, createdAt: r.createdAt, expiresAt, refundHeight: r.refundHeight,
      state: expired ? (sub ? 'CANCELLED' : 'EXPIRED') : r.state,
      amountSat: sat(r.onchainAmountSat), invoiceSat: sat(msat / 1000n), feeSat: sat(r.totalFeeSat),
      confirmations: confirmations(direction, r.providerFundingConfirmations),
      ...(!sub && action === 'confirm' ? { routingLimitSat: routingLimit(msat / 1000n) } : {}),
      txid: r.resolution?.txidHex ?? r.funding?.txidHex,
      action,
    };
  }

  // A reverse run() on a recovered PAYING record can send the invoice again
  // if the node reports an unknown payment. Use passive resume passes for
  // these records. A submarine resume with run:true never initiates funding.
  async function resume() {
    let again = false;
    const reports = await Promise.allSettled([reverse.resume(), submarine.resume({ run: true })]);
    if (closed) return;
    for (const report of reports) {
      if (report.status === 'rejected') {
        again = true;
        continue;
      }
      const result = report.value;
      for (const swap of result.resumed) {
        if (swap.state !== 'CREATED') errors.delete(swap.swapIdHex);
      }
      for (const { swapIdHex } of result.errors) {
        errors.add(swapIdHex);
        again = true;
      }
      const untouched = 'needsPayment' in result ? result.needsPayment : result.needsFunding;
      for (const swap of untouched) {
        if (approvals.get(swap.swapIdHex) === 'submitted') continue;
        errors.delete(swap.swapIdHex);
        approvals.set(swap.swapIdHex, 'ready');
      }
      if ('needsPayment' in result && result.resumed.some(s => !isTerminalReverseSwapState(s.state))) {
        again = true;
      }
    }
    if (again) {
      retry = setTimeout(() => { recovery = resume(); }, policy.chainPollMs);
      retry.unref();
    }
    notify();
  }

  try {
    await client.open();
    if (chain) {
      await client.lightningNodeIdHex();
      await (recovery = resume());
    }
  } catch (error) {
    await client.close();
    throw error;
  }

  const unsubscribe = [reverse.onChange(() => notify()), submarine.onChange(() => notify())];
  const dial = () => void reconnect().catch(() => {});
  dial();
  const timer = setInterval(dial, 60_000);
  timer.unref();

  function follow(id: string, job: Promise<unknown>) {
    void job.catch(() => {
      errors.add(id);
      if (!closed) notify();
    });
  }

  return {
    client,
    reconnect,
    snapshot() {
      const swaps = chain
        ? [...reverse.list(), ...submarine.list()].map(s => view(s.record())).sort((a, b) => b.createdAt - a.createdAt)
        : [];
      return {
        connection: {
          mode: chain ? 'wallet' : 'quotes', node, network, provider, transport,
          connected: client.isConnected(provider),
        },
        swaps,
      };
    },
    async quote(direction, amountSat) {
      await reconnect();
      const q = await client.swaps.quote(provider, { direction, amountSat });
      const allowance = direction === 'submarine' ? policy.submarineFeeSlackSat : 0n;
      const feeSat = sat(q.totalFeeSat + allowance);
      const invoice = direction === 'reverse' ? BigInt(amountSat) + q.totalFeeSat : BigInt(amountSat) - BigInt(feeSat);
      const allowed = q.accepted && q.withinPolicy && invoice > 0n;
      return {
        direction, amountSat, feeSat, invoiceSat: allowed ? sat(invoice) : 0,
        minSat: sat(q.minSwapSat), maxSat: sat(q.maxSwapSat), allowed,
        confirmations: confirmations(direction, q.fundingConfirmations),
        ...(direction === 'reverse' && allowed ? { routingLimitSat: routingLimit(invoice) } : {}),
        reason: allowed ? undefined : q.accepted ? 'Quote exceeds wallet policy.' : 'Provider declined this amount.',
      };
    },
    async prepare(direction, amountSat, maxFeeSat) {
      if (!chain) throw new PublicError('Connect a wallet to create a swap.', 403);
      await reconnect();
      const swap = await client.swaps[direction].create(provider, { amountSat, maxTotalFeeSat: maxFeeSat });
      approvals.set(swap.swapIdHex, 'ready');
      const summary = view(swap.record());
      notify();
      return summary;
    },
    async confirm(id) {
      if (!chain || closed) throw new PublicError('A running wallet is required.', 403);
      const rev = reverse.get(id);
      const sub = submarine.get(id);
      const record = (rev ?? sub)?.record();
      if (!record || (rev && sub) || view(record).action !== 'confirm') {
        throw new PublicError('This swap is not awaiting approval. Check its status in history.', 409);
      }
      // Consume approval before any asynchronous work, including chain reads.
      approvals.set(id, 'submitted');
      if (rev) {
        try {
          const tip = await chain.currentHeight();
          if (closed || rev.record().state !== 'CREATED' || tip >= record.refundHeight - policy.claimSafetyBlocks) {
            throw new PublicError('The claim window is too short to pay this invoice.', 409);
          }
          follow(id, rev.run());
        } catch (error) {
          errors.add(id);
          notify();
          throw error;
        }
      } else if (sub) {
        // resume() may already have started a watch-only run. Calling run()
        // again would just join that loop without actually requesting funds.
        try {
          await sub.fund();
        } catch {
          errors.add(id);
          throw new PublicError('Funding could not be verified. Check the wallet before trying another swap.', 409);
        } finally {
          if (!closed) follow(id, sub.run({ fund: false }));
          notify();
        }
      }
      notify();
    },
    async close() {
      if (closed) return;
      closed = true;
      clearTimeout(retry);
      clearInterval(timer);
      for (const off of unsubscribe) off();
      await recovery;
      await client.close();
      options.release?.();
    },
  };
}
