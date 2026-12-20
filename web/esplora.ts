import type { RouxNetwork } from 'roux';

type SDK = typeof import('roux/browser');
export type RawEsploraChain = InstanceType<SDK['EsploraChain']>;
export type EsploraConstructor = SDK['EsploraChain'];

export type ResilientChain = RawEsploraChain & {
  invalidateHeight: () => void;
};

type Backend = {
  url: string;
  raw: RawEsploraChain;
  fetchHeight: () => Promise<number>;
  cooldownUntil: number;
};

export type ResilientChainOptions = {
  onHeight?: (height: number) => void;
  heightCacheMs?: number;
  rateLimitCooldownMs?: number;
  errorCooldownMs?: number;
};

function isRateLimited(error: unknown) {
  if (!(error instanceof Error)) return false;
  const status = (error as { status?: unknown }).status;
  return status === 429 || /\b429\b/.test(error.message);
}

// Coalesce concurrent tip reads, avoid redundant tip fetches within a single
// swap tick, and fail over to an optional backup Esplora on 429 or outages.
export function createResilientChain(
  EsploraChain: EsploraConstructor,
  urls: string[],
  network: RouxNetwork,
  options: ResilientChainOptions = {}
): ResilientChain {
  const unique = [...new Set(urls.map(u => u.trim()).filter(Boolean))];
  if (!unique.length) throw new Error('At least one Esplora URL is required.');
  const heightCacheMs = options.heightCacheMs ?? 5_000;
  const rateLimitCooldownMs = options.rateLimitCooldownMs ?? 60_000;
  const errorCooldownMs = options.errorCooldownMs ?? 15_000;

  let activeIndex = 0;
  let closed = false;
  let cachedHeight: number | undefined;
  let cachedAt = 0;
  let inFlightHeight: Promise<number> | undefined;

  function invalidateHeight() {
    cachedHeight = undefined;
    cachedAt = 0;
  }

  function order(): number[] {
    const now = Date.now();
    const indices = backends.map((_, i) => (activeIndex + i) % backends.length);
    const ready = indices.filter(i => now >= backends[i].cooldownUntil);
    const cooling = indices
      .filter(i => now < backends[i].cooldownUntil)
      .sort((a, b) => backends[a].cooldownUntil - backends[b].cooldownUntil);
    return [...ready, ...cooling];
  }

  async function run<T>(op: (backend: Backend) => Promise<T>): Promise<T> {
    if (closed) throw new Error('Endpoint closed');
    let lastError: unknown;
    for (const index of order()) {
      const backend = backends[index];
      try {
        const result = await op(backend);
        activeIndex = index;
        backend.cooldownUntil = 0;
        return result;
      } catch (error) {
        if (closed) throw error;
        lastError = error;
        invalidateHeight();
        backend.cooldownUntil = Date.now() + (isRateLimited(error) ? rateLimitCooldownMs : errorCooldownMs);
      }
    }
    throw lastError;
  }

  function readHeight(): Promise<number> {
    if (cachedHeight !== undefined && Date.now() - cachedAt < heightCacheMs) {
      return Promise.resolve(cachedHeight);
    }
    if (inFlightHeight) return inFlightHeight;
    const pending = run(b => b.fetchHeight()).then(height => {
      if (!closed && Number.isSafeInteger(height) && height >= 1) {
        cachedHeight = height;
        cachedAt = Date.now();
        options.onHeight?.(height);
      }
      return height;
    }).finally(() => {
      if (inFlightHeight === pending) inFlightHeight = undefined;
    });
    inFlightHeight = pending;
    return pending;
  }

  const backends: Backend[] = unique.map(url => {
    const raw = new EsploraChain(url, network);
    const fetchHeight = raw.currentHeight.bind(raw);
    raw.currentHeight = () => readHeight();
    return { url, raw, fetchHeight, cooldownUntil: 0 };
  });

  return {
    verifyNetwork: () => run(b => b.raw.verifyNetwork()),
    currentHeight: () => readHeight(),
    getTransaction: id => run(b => b.raw.getTransaction(id)),
    getOutput: (id, vout) => run(b => b.raw.getOutput(id, vout)),
    findFundingHistory: script => run(b => b.raw.findFundingHistory(script)),
    findOutputs: script => run(b => b.raw.findOutputs(script)),
    findSpender: (id, vout, script) => run(b => b.raw.findSpender(id, vout, script)),
    confirmations: id => run(b => b.raw.confirmations(id)),
    broadcast: rawHex => run(b => b.raw.broadcast(rawHex)),
    async estimateFeeRateSatPerVb(target) {
      if (closed) return null;
      for (const index of order()) {
        const backend = backends[index];
        const rate = await backend.raw.estimateFeeRateSatPerVb(target);
        if (rate !== null) {
          activeIndex = index;
          backend.cooldownUntil = 0;
          return rate;
        }
      }
      return null;
    },
    invalidateHeight,
    close() {
      closed = true;
      invalidateHeight();
      inFlightHeight = undefined;
      for (const backend of backends) backend.raw.close();
    }
  } as ResilientChain;
}
