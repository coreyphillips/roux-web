import type { RouxNetwork } from 'roux';
import type { IReverseSwapRecord, ISubmarineSwapRecord } from 'roux/browser';
import { mainnetProvider, PublicError, type Engine, type Swap, type Terms } from '../shared.js';
import { endpoint, openedAsFile, validateBrowserSettings } from './browserSettings.js';
import { createResilientChain, type ResilientChain } from './esplora.js';

type SDK = typeof import('roux/browser');
type Swaps = InstanceType<SDK['SwapClient']>;
type Peer = InstanceType<SDK['BrowserPeerLink']>;
type Vault = import('roux/browser').BrowserVault;
type ActiveSwap = import('roux/browser').ReverseSwap | import('roux/browser').SubmarineSwap;
type RecordView = IReverseSwapRecord | ISubmarineSwapRecord;
export type ExternalConfig = {
  network: RouxNetwork;
  chainUrl: string;
  backupChainUrl?: string;
  provider: string;
};
export const esploraDefaults: Record<RouxNetwork, { chainUrl: string; backupChainUrl?: string }> = {
  mainnet: { chainUrl: 'https://mempool.space/api', backupChainUrl: 'https://blockstream.info/api' },
  testnet: { chainUrl: 'https://mempool.space/testnet/api', backupChainUrl: 'https://blockstream.info/testnet/api' },
  signet: { chainUrl: 'https://mempool.space/signet/api' },
  regtest: { chainUrl: '' }
};
export const defaults: ExternalConfig = {
  network: 'mainnet', provider: mainnetProvider, ...esploraDefaults.mainnet
};
export type SwapInput = { address: string } & (
  { direction: 'reverse'; amountSat: number } | { direction: 'submarine'; invoice: string }
);
export type Review = Terms & { address: string; invoice?: string; estimatedClaimSat?: number; claimCapSat?: number };
export type Unlock = {
  passphrase: string; vault: 'create' | 'open' | 'restore'; backup?: string; acceptMainnet?: boolean;
};
export type ExternalSwap = Swap & {
  address: string; funded: boolean; canRefund: boolean; claimFeeSat?: number; claimCapSat?: number;
  previouslyFunded: boolean; shortSat?: number; deadline?: boolean; publishing?: boolean;
  claimCutoff?: number; paymentHash: string; refundCapSat?: number;
  fundingTxid?: string; fundingHeight?: number; claimTxid?: string; claimHeight?: number;
  refundTxid?: string; refundConfirmationHeight?: number;
  providerRefunded: boolean; unknownSpend: boolean; syncIssue: boolean; paymentSent: boolean;
};
export type Payment = { value: string; uri: string };
export type ExternalEngine = ReturnType<typeof createExternalEngine>;
const paymentSentKey = 'roux-web:payment-sent';

export function validateConfig(config: ExternalConfig) {
  validateBrowserSettings({ ...config, mode: 'quotes' });
  endpoint(config.chainUrl, 'Esplora', 'https:', config.network === 'regtest');
  if (config.backupChainUrl) {
    endpoint(config.backupChainUrl, 'Backup Esplora', 'https:', config.network === 'regtest');
  }
}

function safe(value: bigint) {
  if (value < 0n || value > 2100000000000000n) throw new PublicError('Invalid Bitcoin amount.');
  return Number(value);
}

export class SwapInputError extends PublicError {
  // nearestSat is the closest accepted amount, when a different amount would fix the error.
  constructor(readonly field: 'invoice' | 'address' | 'amount', message: string, readonly nearestSat?: number) { super(message); }
}

// A maximum of zero means the provider has not set one.
function range(field: 'invoice' | 'amount', amount: bigint, min: bigint, max: bigint) {
  return new SwapInputError(field, 'The provider needs an on-chain amount ' + (max
    ? 'between ' + min.toLocaleString('en-US') + ' and ' + max.toLocaleString('en-US')
    : 'of at least ' + min.toLocaleString('en-US')) + ' sats.', field === 'amount' ? safe(amount < min ? min : max) : undefined);
}

// Wallets often copy a BIP 21 link instead of a bare address or invoice. The
// amount in the link is ignored because the review always shows the exact terms.
// Required parameters are not understood here, so leave those for validation to reject.
export function fromPaymentLink(value: string, part: 'address' | 'invoice') {
  const text = value.trim();
  const link = /^bitcoin:([^?]*)(?:\?(.*))?$/i.exec(text);
  if (!link) return part === 'invoice' ? text.replace(/^lightning:/i, '') : text;
  const params = [...new URLSearchParams(link[2])].map(([key, item]) => [key.toLowerCase(), item]);
  if (params.some(([key]) => key.startsWith('req-'))) return text;
  if (part === 'address') return link[1];
  const invoices = params.filter(([key]) => key === 'lightning');
  return invoices.length === 1 ? invoices[0][1] : text;
}

// Only whole sats with optional thousands separators. Never turn a decimal
// comma, scientific notation or a truncated paste into a different amount.
export function parseAmount(value: string) {
  const text = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return NaN;
  const amount = Number(text.replaceAll(',', ''));
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 2100000000000000 ? amount : NaN;
}

function validateInvoice(sdk: SDK, invoice: string, network: RouxNetwork) {
  let facts;
  try {
    if (!invoice || invoice.length > 16000) throw new Error();
    facts = sdk.decodeSuppliedInvoice(invoice);
  } catch {
    throw new SwapInputError('invoice', 'Paste a valid BOLT 11 Lightning invoice.');
  }
  if (facts.network !== sdk.toBeignetNetwork(network)) throw new SwapInputError('invoice', 'This invoice is for another Bitcoin network.');
  if (!facts.amountMsat || facts.amountMsat % 1000n !== 0n) {
    throw new SwapInputError('invoice', 'Use an invoice with a fixed amount in whole sats.');
  }
  if (facts.expiresAt * 1000 <= Date.now()) throw new SwapInputError('invoice', 'This invoice has expired. Create a fresh invoice.');
  return { amount: facts.amountMsat / 1000n, expires: facts.expiresAt * 1000 };
}

export function bitcoinAmount(amountSat: number) {
  const digits = BigInt(amountSat).toString().padStart(9, '0');
  return digits.slice(0, -8) + '.' + digits.slice(-8);
}

export function bitcoinUri(address: string, amountSat: number) {
  return 'bitcoin:' + address + '?amount=' + bitcoinAmount(amountSat);
}

function blocked(): Promise<never> {
  return Promise.reject(new PublicError('Use the external swap form.'));
}

// No provider or chain connection until the user requests a quote or recovery. Only the
// browser UI can call the methods below. Nothing sensitive enters the Node API.
export function createExternalEngine(
  config: ExternalConfig = defaults,
  notify: () => void = () => window.dispatchEvent(new Event('roux-change')),
  load: () => Promise<SDK> = () => import('roux/browser')
) {
  const { provider, network, chainUrl, backupChainUrl } = config;
  const pubkey = provider.split('@')[0].toLowerCase();
  const binding = { network, provider: pubkey };
  let sdk: SDK | undefined;
  let link: Peer | undefined;
  let peerKey: Uint8Array | undefined;
  let vault: Vault | undefined;
  let chain: ResilientChain | undefined;
  let swaps: Swaps | undefined;
  let closing = false;
  let busy: Promise<unknown> | undefined;
  let proposal: Review | undefined;
  let reconnectTimer: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryFailures = 0;
  let restoring: Promise<void> | undefined;
  let dial: Promise<void> | undefined;
  let tip: number | undefined;
  let heightUpdatedAt: number | undefined;
  let heightRead: Promise<void> | undefined;
  let recoveryFailed = false;
  const backedUp = new Set<string>();
  const sent = new Set<string>();
  const errors = new Set<string>();
  const watching = new Set<ActiveSwap>();

  async function checked<T>(job: () => Promise<T>, fallback: string): Promise<T> {
    if (closing || busy) throw new PublicError('Wait for the current operation to finish.');
    const pending = Promise.resolve().then(job);
    busy = pending;
    try { return await pending; }
    catch (e) {
      if (e instanceof PublicError) throw e;
      if (sdk && e instanceof sdk.BrowserVaultError) throw new PublicError(e.message);
      throw new PublicError(fallback);
    } finally {
      busy = undefined;
      if (!closing) notify();
    }
  }

  async function init() {
    validateConfig({ network, provider, chainUrl, backupChainUrl });
    sdk ??= await load();
    if (closing) throw new PublicError('Session closed.');
    chain ??= createResilientChain(
      sdk.EsploraChain,
      backupChainUrl ? [chainUrl, backupChainUrl] : [chainUrl],
      network,
      {
        onHeight(height) {
          tip = height;
          heightUpdatedAt = Date.now();
        }
      }
    );
    return sdk;
  }

  async function reconnect() {
    if (closing) throw new PublicError('Session closed.');
    const lib = await init();
    if (closing) throw new PublicError('Session closed.');
    if (link?.isPeerConnected(pubkey)) return;
    const transport = link ??= new lib.BrowserPeerLink({ network, privateKey: peerKey });
    dial ??= transport.connectNode(lib.parseNodeUri(provider)).then(() => undefined)
      .catch(() => { throw new PublicError('Cannot reach the swap provider. Retry or choose another provider in Advanced.'); })
      .finally(() => { dial = undefined; if (!closing) notify(); });
    return dial;
  }

  async function review(input: SwapInput): Promise<Review> {
    return checked(async () => {
      proposal = undefined;
      const lib = await init();
      const { direction } = input;
      const address = fromPaymentLink(input.address, 'address');
      try { lib.toOutputScript(address, network); }
      catch { throw new SwapInputError('address', 'Enter a native SegWit or Taproot address for ' + network + '.'); }
      const invoice = direction === 'submarine' ? fromPaymentLink(input.invoice, 'invoice') : undefined;
      const parsed = invoice === undefined ? undefined : validateInvoice(lib, invoice, network);
      const requested = direction === 'reverse' ? input.amountSat : safe(parsed!.amount);
      if (!Number.isSafeInteger(requested) || requested < 1 || requested > 2100000000000000) {
        throw new SwapInputError('amount', 'Enter a positive amount in whole sats.');
      }
      await reconnect();
      const client = swaps ?? new lib.SwapClient({ network, link: link!, refuseEphemeralStorage: true });
      const quote = (amountSat: bigint) => client.quote(pubkey, { direction, amountSat });
      let amount = BigInt(requested);
      if (parsed) {
        // Solve for the exact deposit, including the provider's amount-dependent
        // fee. A supplied invoice cannot absorb a fee change after review.
        const limits = await quote(0n);
        if (!limits.accepted) throw new PublicError('The provider is not offering this swap direction.');
        const { minSwapSat: min, maxSwapSat: max } = limits;
        amount = await lib.submarineOnchainFor(parsed.amount, async probe => {
          if (max && probe > max) throw range('invoice', probe, min, max);
          const q = await quote(probe < min ? min : probe);
          if (!q.accepted) throw new PublicError('Provider declined this amount. Try a different invoice or provider.');
          return q.totalFeeSat;
        }, 0n);
        if (amount < min || (max && amount > max)) throw range('invoice', amount, min, max);
      }
      const q = await quote(amount);
      if (amount < q.minSwapSat || (q.maxSwapSat && amount > q.maxSwapSat)) {
        throw range(parsed ? 'invoice' : 'amount', amount, q.minSwapSat, q.maxSwapSat);
      }
      if (!q.accepted || !q.withinPolicy) throw new PublicError('No quote within the swap limits. Try another amount or provider.');
      if (parsed && parsed.expires - Date.now() < q.invoiceExpirySeconds * 1000) {
        throw new PublicError('Use a fresh invoice with more than ' + Math.ceil(q.invoiceExpirySeconds / 60) + ' minutes remaining.');
      }
      if (parsed && amount !== parsed.amount + q.totalFeeSat) throw new PublicError('The fee changed. Review a new quote.');
      const terms: Review = {
        direction, address, invoice, amountSat: safe(amount), feeSat: safe(q.totalFeeSat),
        invoiceSat: safe(q.invoiceAmountMsat / 1000n),
        confirmations: parsed ? q.fundingConfirmations : client.policy.minFundingConfirmations
      };
      if (!parsed) {
        const rate = await chain!.estimateFeeRateSatPerVb(2) ?? client.policy.defaultFeeRateSatPerVb;
        terms.claimCapSat = safe(client.policy.maxClaimFeeSat);
        terms.estimatedClaimSat = Math.min(terms.claimCapSat, Math.ceil(rate * 150));
        if (terms.estimatedClaimSat + 546 >= requested) throw new SwapInputError('amount', 'This amount is too small to cover the estimated claim fee.');
      }
      proposal = Object.freeze(terms);
      return proposal;
    }, 'Unable to verify a quote. Check the provider and try again.');
  }

  function view(r: RecordView): ExternalSwap {
    const sub = 'invoiceSource' in r;
    const id = r.swapIdHex;
    const dest = sub ? r.refundDestinationScriptHex : r.destinationScriptHex;
    const spend = sub ? r.refund : r.claim;
    const attempt = spend?.attempts.at(-1);
    // The final spend may be an earlier attempt than the latest fee bump.
    // A transaction signed and saved before a failed broadcast is still private.
    const observed = r.resolution?.txidHex ?? spend?.confirmedTxidHex ??
      spend?.attempts.filter(a => a.broadcastAt !== undefined).at(-1)?.txidHex;
    const kind = r.resolution?.kind ?? (sub ? 'refund' : 'claim');
    const claimTxid = kind === 'claim' ? observed : undefined;
    const reportedClaim = !sub && r.payment?.external ? r.providerSettlement?.claimTxidHex : undefined;
    const reported = claimTxid && reportedClaim &&
      spend?.attempts.some(a => a.broadcastAt !== undefined && a.txidHex === reportedClaim);
    const refundTxid = kind === 'refund' ? observed : undefined;
    const claimFee = !sub && claimTxid ? spend?.attempts.find(a => a.txidHex === claimTxid)?.feeSat : undefined;
    const short = sub && !r.funding ? r.shortDeposit : undefined;
    const funding = r.funding ?? short;
    const previouslyFunded = !!(sub ? r.externalDepositSeen : r.payment?.fundingSeen);
    const done = finished(r);
    const publishing = !done && (r.state === 'CLAIM_BROADCAST' || r.state === 'REFUND_BROADCAST') &&
      (!attempt?.broadcastAt || !!r.lastError);
    const syncIssue = !done && (errors.has(id) || recoveryFailed || tip === undefined ||
      (funding?.confirmedHeight ?? 0) > tip);
    const knownHeight = (height?: number) => height && tip && height <= tip ? height : undefined;
    const expiry = sub ? Math.min(r.providerExpiresAt, r.invoiceExpiresAt - (r.minInvoiceExpirySeconds ?? 0)) : r.invoiceExpiresAt;
    return {
      id, createdAt: r.createdAt, refundHeight: r.refundHeight, state: r.state,
      address: sdk!.destinationAddress(dest, network), direction: sub ? 'submarine' : 'reverse',
      funded: !!r.funding, previouslyFunded, publishing, paymentHash: r.paymentHashHex,
      paymentSent: sent.has(id),
      claimCutoff: sub ? undefined : r.refundHeight - swaps!.policy.claimSafetyBlocks,
      refundCapSat: sub ? safe(swaps!.policy.maxRefundFeeSat) : undefined,
      deadline: !done && !sub && !!r.claimDeadlinePassedAt,
      shortSat: short ? safe(BigInt(short.valueSat)) : undefined,
      txid: observed ?? funding?.txidHex,
      fundingTxid: funding?.txidHex, fundingHeight: knownHeight(funding?.confirmedHeight),
      claimTxid, claimHeight: !sub && claimTxid ? knownHeight(r.claim?.confirmedHeight) : undefined,
      ...(reported ? { lightningSettlement: 'provider' as const } : {}),
      refundTxid, refundConfirmationHeight: sub && refundTxid ? knownHeight(r.refund?.confirmedHeight) : undefined,
      providerRefunded: !sub && r.resolution?.kind === 'refund', unknownSpend: r.resolution?.kind === 'other', syncIssue,
      expiresAt: 1000 * expiry,
      amountSat: safe(BigInt(r.onchainAmountSat)), feeSat: safe(BigInt(r.totalFeeSat)),
      invoiceSat: safe(BigInt(r.invoiceAmountMsat) / 1000n),
      confirmations: sub ? r.providerFundingConfirmations : swaps!.policy.minFundingConfirmations,
      claimFeeSat: claimFee !== undefined ? safe(BigInt(claimFee)) : undefined,
      claimCapSat: sub ? undefined : safe(swaps!.policy.maxClaimFeeSat),
      canRefund: sub && !syncIssue && tip !== undefined && tip >= r.refundHeight && ((!!r.funding && ['FUNDING','FUNDED'].includes(r.state)) ||
        (!!short && r.state === 'CREATED')),
      action: !done && (syncIssue || !!short || !!r.lastError || (!sub && r.claimDeadlinePassedAt) ||
        (!r.funding && previouslyFunded)) ? 'attention' : undefined
    };
  }

  function snapshot() {
    const records = swaps ? [...swaps.reverse.list(), ...swaps.submarine.list()] : [];
    return {
      connection: {
        mode: 'external' as const, network, provider: pubkey, node: 'standalone' as const,
        connected: link?.isPeerConnected(pubkey) ?? false, transport: provider.includes('@iroh:') ? 'Iroh' : 'WebSocket'
      },
      swaps: records.map(s => view(s.record())).sort((a,b) => b.createdAt - a.createdAt)
    };
  }

  function sampleHeight(force = false) {
    if (force) chain?.invalidateHeight();
    return heightRead ??= chain!.currentHeight().then(height => {
      if (height < 1 || !Number.isSafeInteger(height)) throw new Error();
      tip = height;
      heightUpdatedAt = Date.now();
    }).catch(() => { tip = undefined; }).finally(() => {
      heightRead = undefined;
      if (!closing) notify();
    });
  }

  function retryRecovery() {
    if (closing || !swaps || retry) return;
    const delay = swaps.policy.chainPollMs * Math.pow(2, Math.min(retryFailures, 3));
    retryFailures = Math.min(retryFailures + 1, 3);
    retry = setTimeout(wake, delay);
  }

  function changed() {
    if (closing) return;
    notify();
    if (!restoring && (tip === undefined || !heightUpdatedAt || Date.now() - heightUpdatedAt > 10_000)) {
      void sampleHeight();
    }
  }

  function failed(id: string) {
    errors.add(id);
    retryRecovery();
    if (!closing) notify();
  }

  // Each SDK swap owns one long-running watch. Rechecking a session must
  // neither restart that loop nor attach another listener to its promise.
  function watch(swap: ActiveSwap) {
    if (closing || finished(swap) || watching.has(swap)) return;
    watching.add(swap);
    const task = 'checkExternalFunding' in swap ? swap.run({ fund: false }) : swap.run();
    void task.then(() => {
      watching.delete(swap);
      errors.delete(swap.swapIdHex);
    }, () => {
      watching.delete(swap);
      failed(swap.swapIdHex);
    });
  }

  // resume() checks stored secrets and runs one chain pass, including for
  // swaps whose funding was already seen. It never initiates payment here.
  async function reconcile(client: Swaps) {
    clearTimeout(retry);
    retry = undefined;
    chain?.invalidateHeight();
    void reconnect().catch(() => {}); // Chain recovery also works without a peer.
    const [reverse, submarine] = await Promise.allSettled([
      client.reverse.resume(), client.submarine.resume(), sampleHeight()
    ]);
    if (closing) return;
    recoveryFailed = reverse.status === 'rejected' || submarine.status === 'rejected';
    errors.clear();
    for (const report of [reverse, submarine]) {
      if (report.status !== 'fulfilled') continue;
      for (const item of report.value.errors) errors.add(item.swapIdHex);
      for (const swap of report.value.resumed) watch(swap);
    }
  }

  function refresh(): Promise<void> {
    if (closing || !swaps) return Promise.reject(new PublicError('Unlock recovery to check swap progress.'));
    if (restoring) return restoring;
    const client = swaps;
    restoring = Promise.resolve().then(() => reconcile(client)).catch(() => {
      recoveryFailed = true;
    }).then(() => {
      if (recoveryFailed || errors.size || tip === undefined) {
        retryRecovery();
        throw new PublicError('Could not verify all swaps. Roux will retry. Do not pay again.');
      }
      retryFailures = 0;
    }).finally(() => {
      restoring = undefined;
      if (!closing) notify();
    });
    notify();
    return restoring;
  }

  function wake() {
    if (!closing) void refresh().catch(() => {});
  }

  function visible() {
    if (document.visibilityState === 'visible') wake();
  }

  function warn(event: BeforeUnloadEvent) {
    if (!busy && !snapshot().swaps.some(s => !finished(s))) return;
    event.preventDefault();
    event.returnValue = true;
  }

  async function unlock(input: Unlock) {
    return checked(async () => {
      if (vault) throw new PublicError('Recovery is already unlocked.');
      if (openedAsFile()) throw new PublicError('Open this app on localhost or HTTPS for reliable recovery storage.');
      if (typeof window !== 'undefined' && window.top !== window.self) throw new PublicError('Open Roux Web directly in its own tab.');
      if (network === 'mainnet' && input.acceptMainnet !== true) throw new PublicError('Confirm the mainnet warning first.');
      const lib = await init();
      try { await chain!.verifyNetwork(); }
      catch { throw new PublicError('Cannot verify the Bitcoin network. Check the Esplora URL and connection in Advanced.'); }
      const target = { ...binding, passphrase: input.passphrase };
      await link?.close();
      link = undefined;
      const opened = input.vault === 'create' ? await lib.BrowserVault.createExternal(target)
        : input.vault === 'restore' ? await lib.BrowserVault.restoreExternal(target, input.backup!)
        : await lib.BrowserVault.openExternal(target);
      try {
        vault = opened;
        const marked = JSON.parse(opened.loadWalletData(paymentSentKey) ?? '[]');
        if (!Array.isArray(marked) || !marked.every(id => typeof id === 'string')) throw new Error();
        for (const id of marked) sent.add(id);
        peerKey = opened.peerKey();
        link = new lib.BrowserPeerLink({ network, privateKey: peerKey });
        swaps = new lib.SwapClient({
          network, link, storage: opened, chain,
          policy: { chainPollMs: network === 'regtest' ? 15_000 : 30_000 },
          log(action, data) {
            // Never forward raw peer, wallet or chain errors to the UI.
            if (action === 'swap_tick_failed' && typeof data.swapId === 'string') failed(data.swapId);
          }
        });
        swaps.reverse.onChange(changed);
        swaps.submarine.onChange(changed);
        if (typeof window !== 'undefined') {
          window.addEventListener('beforeunload', warn);
          window.addEventListener('online', wake);
          window.addEventListener('pageshow', wake);
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
        reconnectTimer = setInterval(() => {
          if (closing || restoring) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          void reconnect().catch(() => {});
          if (snapshot().swaps.some(s => !finished(s)) && (!heightUpdatedAt || Date.now() - heightUpdatedAt >= 55_000)) {
            void sampleHeight(true);
          }
        }, 60_000);
        // A temporarily unavailable chain must not lock out a recovered swap.
        await refresh().catch(error => { if (recoveryFailed) throw error; });
      } catch (error) {
        await dispose();
        throw error;
      }
    }, 'Unable to unlock recovery. Check your backup, passphrase and browser storage.');
  }

  async function create(reviewed: Review) {
    return checked(async () => {
      if (!vault || !swaps || !sdk || !proposal || proposal !== reviewed) {
        throw new PublicError('Unlock recovery and review a fresh quote first.');
      }
      const script = sdk.toOutputScript(reviewed.address, network);
      const terms = { amountSat: reviewed.amountSat, maxTotalFeeSat: reviewed.feeSat };
      await reconnect();
      // A failed connection sends nothing, so the same review can be retried. From
      // here on the provider may hold a contract even if no reply arrives.
      proposal = undefined;
      if (reviewed.direction === 'reverse') {
        const swap = await swaps.reverse.create(pubkey, { ...terms, destinationScript: script, externalPayment: true });
        watch(swap);
        return swap.swapIdHex;
      }
      const swap = await swaps.submarine.create(pubkey, {
        ...terms, refundDestinationScript: script, externalInvoice: true, invoice: reviewed.invoice
      });
      watch(swap);
      return swap.swapIdHex;
    }, 'Could not verify or save the contract. Check history before getting a new quote. Use a fresh invoice for each swap.');
  }

  function backup() {
    if (!vault || closing) throw new PublicError('Unlock recovery to export your backup.');
    const ids = snapshot().swaps.map(s => s.id);
    const data = vault.exportBackup();
    for (const id of ids) backedUp.add(id);
    return data;
  }

  // This is a user reminder only. It never changes SDK state or proves payment.
  function markPaymentSent(id: string) {
    if (closing || !vault || !swaps || (!swaps.reverse.get(id) && !swaps.submarine.get(id))) {
      throw new PublicError('Unlock the swap to mark your payment as sent.');
    }
    sent.add(id);
    try { vault.saveWalletData(paymentSentKey, JSON.stringify([...sent])); }
    catch { throw new PublicError('Could not save the payment reminder. Check your wallet and do not pay again.'); }
    finally { notify(); }
  }

  async function payment(id: string): Promise<Payment> {
    return checked(async () => {
      if (sent.has(id)) throw new PublicError('You marked this payment as sent. Do not pay again.');
      if (!backedUp.has(id)) throw new PublicError('Save a recovery backup before paying.');
      const rev = swaps?.reverse.get(id);
      const sub = swaps?.submarine.get(id);
      const stop = new PublicError('Payment is no longer available. Check history and your wallet before taking further action.');
      if (!swaps || !chain || (!rev && !sub) || (rev && sub)) throw stop;
      // A recovered record can predate a deposit. Refresh before revealing
      // instructions, even if the background loop is already running.
      if (sub) {
        await sub.tick();
        if (sub.record().state !== 'CREATED') throw stop;
        await sub.checkExternalFunding();
        const r = sub.record();
        if (sent.has(id) || r.state !== 'CREATED' || r.externalDepositSeen || r.shortDeposit || r.funding || Date.now() >= view(r).expiresAt) throw stop;
        return { value: r.htlcAddress, uri: bitcoinUri(r.htlcAddress, safe(BigInt(r.onchainAmountSat))) };
      }
      await rev!.tick();
      chain.invalidateHeight();
      const height = await chain.currentHeight();
      const r = rev!.record();
      if (sent.has(id) || !r.payment?.external || r.payment.fundingSeen || r.funding || r.state !== 'PAYING' || Date.now() >= r.invoiceExpiresAt * 1000 ||
          !Number.isSafeInteger(height) || height < 1 ||
          height + swaps.policy.minFundingConfirmations >= r.refundHeight - swaps.policy.claimSafetyBlocks) throw stop;
      return { value: r.bolt11, uri: 'lightning:' + r.bolt11 };
    }, 'Could not verify a safe payment window. Check the chain connection and your wallet. Do not pay twice.');
  }

  async function refund(id: string, verifiedUnpaid: boolean) {
    return checked(async () => {
      const swap = swaps?.submarine.get(id);
      if (!swap || verifiedUnpaid !== true || swap.record().invoiceSource !== 'external') {
        throw new PublicError('Confirm the invoice is unpaid with no payment pending.');
      }
      await swap.tick();
      await sampleHeight(true);
      if (!view(swap.record()).canRefund) throw new PublicError('This deposit is not eligible for a refund.');
      await swap.refund({ allowUnknownInvoice: true });
    }, 'Unable to verify or broadcast the refund. Check history and the Bitcoin network before retrying.');
  }

  async function dispose() {
    closing = true;
    clearInterval(reconnectTimer);
    clearTimeout(retry);
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
    try { await swaps?.stop(); }
    finally {
      try { await link?.close(); }
      finally {
        peerKey?.fill(0);
        chain?.close();
        await vault?.close();
        vault = undefined;
        swaps = undefined;
        backedUp.clear();
        errors.clear();
        watching.clear();
        sent.clear();
        proposal = undefined;
      }
    }
  }

  async function close() {
    if (closing) return;
    closing = true;
    await Promise.allSettled([busy, restoring]);
    await dispose();
  }

  const engine = {
    snapshot, close, reconnect, refresh, quote: blocked, prepare: blocked, confirm: blocked,
    config: Object.freeze({network, provider, chainUrl, ...(backupChainUrl ? { backupChainUrl } : {})}), review, unlock, create, backup, payment, markPaymentSent, refund,
    canCreate(reviewed: Review) { return proposal === reviewed; },
    get unlocked() { return !!vault && !closing; },
    get working() { return !!busy; },
    get currentHeight() { return tip; },
    get heightUpdatedAt() { return heightUpdatedAt; },
    get refreshing() { return !!restoring; },
    get syncIssue() { return !!vault && (recoveryFailed || errors.size > 0 || tip === undefined); },
    async hasVault() { return (await load()).BrowserVault.hasExternal(binding); }
  };
  return engine satisfies Engine;
}

export function finished(s: { state: string }) {
  return ['CLAIMED', 'SETTLED', 'CANCELLED', 'PAYMENT_FAILED', 'EXPIRED', 'REFUNDED'].includes(s.state);
}
