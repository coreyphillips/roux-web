import { PublicError } from '../shared.js';
import { validateBrowserSettings } from './browserSettings.js';
import { defaults, validateConfig, type ExternalConfig } from './external.js';

type Network = ExternalConfig['network'];
export type Provider = Pick<ExternalConfig, 'network' | 'provider'>;
export type SavedProvider = Provider & { name: string };

// Keep public endpoints separate from encrypted swap and wallet storage. Only
// explicit fields may cross this boundary, even if a caller passes a larger object.
const preferenceKey = 'roux-web:connection:v1';
const savedKey = 'roux-web:providers:v1';
let temporary: ExternalConfig | undefined;

export function normalizeUri(value: string) {
  const uri = value.trim();
  return uri.slice(0, 66).toLowerCase() + uri.slice(66);
}

function endpoint({network, provider}: Provider): Provider {
  if (typeof provider !== 'string' || provider.length > 4096) throw new PublicError('Check the pairing URI.');
  validateBrowserSettings({mode: 'quotes', network, provider});
  return {network, provider: normalizeUri(provider)};
}

function settings(value: ExternalConfig): ExternalConfig {
  const {chainUrl, backupChainUrl} = value;
  if (typeof chainUrl !== 'string' || chainUrl.length > 2048) throw new PublicError('Check the Esplora URL.');
  if (backupChainUrl !== undefined && (typeof backupChainUrl !== 'string' || backupChainUrl.length > 2048)) {
    throw new PublicError('Check the backup Esplora URL.');
  }
  const primary = chainUrl.trim();
  const backup = backupChainUrl?.trim();
  const config: ExternalConfig = {
    ...endpoint(value),
    chainUrl: primary,
    ...(backup && backup !== primary ? { backupChainUrl: backup } : {})
  };
  validateConfig(config);
  return config;
}

export function preferredConfig(): ExternalConfig {
  if (temporary) return {...temporary};
  try {
    const raw = localStorage.getItem(preferenceKey);
    if (raw) return settings(JSON.parse(raw));
  } catch { /* Unavailable storage or invalid settings. Never dial on startup. */ }
  return {...defaults};
}

export function sessionOnly() {
  return !!temporary;
}

export function rememberConfig(value: ExternalConfig): ExternalConfig {
  const config = settings(value);
  try {
    if (config.network === defaults.network && config.provider === defaults.provider &&
        config.chainUrl === defaults.chainUrl && config.backupChainUrl === defaults.backupChainUrl) {
      localStorage.removeItem(preferenceKey);
    } else {
      localStorage.setItem(preferenceKey, JSON.stringify(config));
    }
    temporary = undefined;
  } catch {
    temporary = config;
  }
  return {...config};
}

function entry(value: SavedProvider): SavedProvider {
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name || name.length > 48 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)) {
    throw new PublicError('Enter a provider name of 1 to 48 characters.');
  }
  return {name, ...endpoint(value)};
}

function readProviders(): SavedProvider[] {
  const raw = localStorage.getItem(savedKey);
  if (!raw) return [];
  let values: unknown;
  try { values = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(values)) return [];
  const valid: SavedProvider[] = [];
  for (const value of values) {
    try { valid.push(entry(value)); } catch { /* Ignore malformed entries individually. */ }
  }
  return valid;
}

export function savedProviders(network: Network): SavedProvider[] {
  try { return readProviders().filter(p => p.network === network); }
  catch { return []; }
}

function update(value: Provider, add?: SavedProvider) {
  const { network, provider } = endpoint(value);
  try {
    const list = readProviders();
    const next = list.filter(p => p.network !== network || p.provider !== provider);
    if (add) {
      if (next.some(p => p.network === network && p.name.toLowerCase() === add.name.toLowerCase())) {
        throw new PublicError('That name is already in use on this network. Choose another name.');
      }
      next.push(add);
    }
    if (next.length) localStorage.setItem(savedKey, JSON.stringify(next));
    else localStorage.removeItem(savedKey);
    return next.filter(p => p.network === network);
  } catch (error) {
    if (error instanceof PublicError) throw error;
    throw new PublicError('Unable to update saved providers. Check browser storage and available space.');
  }
}

export function saveProvider(value: SavedProvider) {
  const provider = entry(value);
  return update(provider, provider);
}

export function removeProvider(value: Provider) {
  return update(value);
}
