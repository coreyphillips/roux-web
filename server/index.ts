#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { PublicError, type Engine } from '../shared.js';
import { createDemo } from './demo.js';
import { actions } from './actions.js';
import { startHttp } from './http.js';
import { createWallet } from './wallet.js';
import { createLiquidity } from './liquidity.js';

const mainnetProvider = '025501f56b72e7b999443b836ae1bff4c6fff514943d3f6677302a9189949bd99c@iroh:8ec01f040891cb3f9973a1f6139d36c24a4e42b2939186e1508848fc09f8a640?relay=https%3A%2F%2Fuse1-1.relay.n0.iroh.link.%2F';

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('Usage: roux-web [--demo | --quotes | --wallet]\nSet ROUX_CONFIG to a TOML file for --wallet. Default mode is demo.');
    return;
  }
  const mode = args[0]?.slice(2) ?? process.env.ROUX_MODE ?? 'demo';
  if (args.length > 1 || (args[0] && !args[0].startsWith('--')) ||
      (mode !== 'demo' && mode !== 'quotes' && mode !== 'wallet')) {
    throw new PublicError('Choose --demo, --quotes or --wallet.');
  }
  const port = Number(process.env.ROUX_PORT ?? 3131);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new PublicError('Use a port from 1024 to 65535.');
  const env = { ...process.env };
  if (mode === 'wallet' && !env.ROUX_CONFIG) throw new PublicError('Set ROUX_CONFIG to a wallet TOML file.');
  if (mode === 'quotes') {
    delete env.ROUX_CONFIG;
    if (!env.ROUX_PROVIDER && (!env.ROUX_NETWORK || env.ROUX_NETWORK === 'mainnet')) env.ROUX_PROVIDER = mainnetProvider;
    if (!env.ROUX_PROVIDER) throw new PublicError('Set ROUX_PROVIDER for this network.');
  }
  process.umask(0o077);
  let http: Awaited<ReturnType<typeof startHttp>> | undefined;
  const notify = () => http?.notify();
  const real = mode === 'demo' ? undefined : await createWallet(env, notify);
  const engine: Engine = real ?? createDemo(notify);
  let liquidity: ReturnType<typeof createLiquidity> | undefined;
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    try {
      await http?.close();
      await liquidity?.close();
    } finally {
      await engine.close();
    }
  }
  try {
    const connection = () => engine.snapshot().connection;
    if (connection().mode !== mode) throw new PublicError('Unexpected connection mode.');
    liquidity = createLiquidity(real?.client, connection);
    http = await startHttp({
      mode, port, docker: env.ROUX_DOCKER === '1',
      webRoot: fileURLToPath(new URL('../web', import.meta.url)),
      snapshot: () => engine.snapshot(), action: actions(engine, liquidity)
    });
    console.log('Roux Web (' + mode + ') ' + http.url);
    if (mode === 'wallet') {
      console.log('Keep this single-use link private. To issue a fresh link, run kill -HUP ' + process.pid);
      process.on('SIGHUP', () => { if (!closing) console.log('Sign in ' + http!.issueLink()); });
    }
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
      close().catch(() => { process.exitCode = 1; console.error('Check the wallet before restarting.'); });
    });
  } catch (err) {
    await close();
    throw err;
  }
}

main().catch(error => {
  process.exitCode = 1;
  console.error(error instanceof PublicError ? error.message :
    error?.code === 'EADDRINUSE' ? 'Port in use. Set ROUX_PORT to a free port.' :
    'Unable to start Roux Web. Check configuration, credentials and node connectivity.');
});
