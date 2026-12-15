import type { RouxNetwork } from 'roux';
import { PublicError } from '../shared.js';

export const hostedPages = import.meta.env?.MODE === 'pages' ||
  (typeof location !== 'undefined' && /(^|\.)github\.io$/i.test(location.hostname));
export const networks = ['regtest', 'signet', 'testnet', 'mainnet'] as const;

export function openedAsFile() {
  return typeof location !== 'undefined' && location.protocol === 'file:';
}

export type BrowserSettings = {
  network: RouxNetwork;
  provider: string;
} & ({ mode: 'quotes' } | {
  mode: 'wallet';
  lndUrl: string;
  chainUrl: string;
  macaroonHex: string;
  passphrase: string;
  vault: 'create' | 'open' | 'restore';
  backup?: string;
  acceptMainnet?: boolean;
  acceptTestWallet?: boolean;
});

export function endpoint(value: string, name: string, protocol: 'https:' | 'wss:', local: boolean) {
  const failure = new PublicError('Check the ' + name + ' URL. Use ' + protocol + '// without credentials, query or fragment.');
  if (!/^[a-z]+:\/\//i.test(value) || /[\s\\?#]/.test(value)) throw failure;
  let url;
  try { url = new URL(value); } catch { throw failure; }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localProtocol = protocol === 'https:' ? 'http:' : 'ws:';
  if (url.username || url.password ||
      (url.protocol !== protocol && !(local && loopback && url.protocol === localProtocol))) {
    throw failure;
  }
}

export function validateBrowserSettings(settings: BrowserSettings, pages = hostedPages) {
  const { network, provider, mode } = settings;
  if (!networks.includes(network) || (mode !== 'quotes' && mode !== 'wallet')) {
    throw new PublicError('Choose a Bitcoin network and connection type.');
  }
  const local = network === 'regtest';
  const address = /^0[23][a-f0-9]{64}@(\S+)$/i.exec(provider)?.[1];
  if (!address) throw new PublicError('Use the full Beignet pairing URI, including the provider public key.');
  if (/^iroh:/i.test(address)) {
    const hint = /^iroh:[a-f0-9]{64}\?relay=([^&#]+)$/i.exec(address)?.[1];
    if (!hint) throw new PublicError('Include the Iroh endpoint ID and one HTTPS relay hint.');
    endpoint(new URLSearchParams('relay=' + hint).get('relay')!, 'relay', 'https:', false);
  } else {
    endpoint(address, 'provider', 'wss:', local);
  }
  if (mode === 'quotes') return;
  if (openedAsFile()) throw new PublicError('Open Roux Web on localhost or HTTPS to connect a wallet.');
  if (network === 'mainnet') {
    if (settings.acceptMainnet !== true) throw new PublicError('Acknowledge real bitcoin spending to continue.');
  } else if (pages && !settings.acceptTestWallet) {
    throw new PublicError('Confirm this is a dedicated test wallet.');
  }
  endpoint(settings.lndUrl, 'LND REST', 'https:', local);
  endpoint(settings.chainUrl, 'Esplora', 'https:', local);
  if (!/^(?:[0-9a-f]{2})+$/i.test(settings.macaroonHex)) {
    throw new PublicError('Enter a hex-encoded LND macaroon.');
  }
  if (!['create', 'open', 'restore'].includes(settings.vault) || !settings.passphrase ||
      settings.passphrase.trim().length < 12) {
    throw new PublicError('Use a vault passphrase of at least 12 characters.');
  }
  if (settings.vault === 'restore' && !settings.backup) {
    throw new PublicError('Select an encrypted backup to restore.');
  }
}
