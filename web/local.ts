import { createExternalEngine } from './external.js';
import { preferredConfig } from './providers.js';
import { actions } from '../server/actions.js';
import { createDemo } from '../server/demo.js';
import { liquidityActions } from '../server/liquidity-actions.js';
import { PublicError, type Engine } from '../shared.js';

function notify() {
  window.dispatchEvent(new Event('roux-change'));
}

// Keep request validation and duplicate approval checks identical to Node.
export function session(engine: Engine = createDemo(notify)) {
  const liquidity = engine.snapshot().connection.mode === 'demo'
    ? liquidityActions(undefined, () => engine.snapshot().connection)
    : { async action() { throw new PublicError('Live liquidity requires the Node app.'); }, async close() {} };
  const handle = actions(engine, liquidity);
  return {
    engine,
    async request<T>(name: string, options?: RequestInit): Promise<T> {
      if (name === 'state') return engine.snapshot() as T;
      try {
        return await handle(name, JSON.parse(String(options?.body))) as T;
      } finally { notify(); }
    },
    async close() {
      await Promise.all([liquidity.close(), engine.close()]);
    }
  };
}

let active: ReturnType<typeof session> | undefined;

export function currentSession() {
  return active ??= session(createExternalEngine(preferredConfig()));
}

export async function changeSession(next: Engine | null, hash: string | null = 'swap') {
  const previous = active;
  try { await previous?.close(); }
  finally {
    active = session(next ?? createExternalEngine(preferredConfig()));
    notify();
    if (hash !== null) window.location.hash = hash;
  }
}

export function startDemo() {
  return changeSession(createDemo(notify));
}
