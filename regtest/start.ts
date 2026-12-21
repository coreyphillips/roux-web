/** Developer-only entry point. Ordinary server and static builds never import the test harness. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExternalFundingRegtest } from '../../beignet/scripts/regtest-live/external-funding-lnd.js';
import { FileStorage } from '../../roux/src/storage.js';
import {
  fundLndRegtestChannel, getLndRegtestFundingStatus, listLndRegtestFundingAttempts, observeLndOpening
} from '../../roux/src/lnd.js';
import { openingOptions } from '../../roux/tests/wire/lnd-scb/session.js';
import type { ChannelReceipt } from '../channel.js';
import { startHttp } from '../server/http.js';
import { channelSession, type RunChannel } from './session.js';

const args = process.argv.slice(2);
assert(!args.length || (args.length === 1 && args[0] === '--six'), 'Only --six is supported');
process.umask(0o077);

const run: RunChannel = async steps => {
  const root = mkdtempSync(join(tmpdir(), 'roux-channel-'));
  const ledger = new FileStorage(join(root, 'ledger.json'));
  const requestId = randomBytes(32).toString('hex');
  let funding: ReturnType<typeof openingOptions> | undefined;
  let receipt: ChannelReceipt | undefined;
  let confirmations = 0;
  try {
    await runExternalFundingRegtest(async opening => {
      if (opening.phase !== 'active') return;
      assert(funding);
      const observation = await observeLndOpening(opening.lnd, funding.terms, opening.evidence, funding.keys);
      assert.equal(observation.state, 'active');
      const output = await getLndRegtestFundingStatus(funding.core, ledger, requestId);
      assert.equal(output.output, 'confirmed');
      confirmations = output.confirmations;
    }, {
      requireSix: args.includes('--six'),
      expectedPayerCalls: ['claim', 'persist', 'sign', 'publish'],
      async selfFund(session) {
        funding = openingOptions(session, requestId);
        funding.terms.expiresAtMs = Date.now() + 300_000;
        try {
          return await fundLndRegtestChannel({ ...funding, approve: steps.approve }, ledger);
        } finally {
          const [attempt] = listLndRegtestFundingAttempts(ledger);
          if (attempt) steps.recorded(attempt.lastStep);
        }
      },
      interactive: {
        async beforeMining(depth) {
          assert(funding);
          const status = await getLndRegtestFundingStatus(funding.core, ledger, requestId);
          assert.equal(status.output, 'mempool');
          assert.equal(status.lastStep, 'submitted');
          assert.equal(depth, args.includes('--six') ? 6 : 1);
          await steps.submitted();
        },
        beforePayment: payment => steps.active(confirmations, payment),
        paid(result) { receipt = result; }
      }
    });
    assert(receipt);
    return receipt;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

let http: Awaited<ReturnType<typeof startHttp>>;
const session = channelSession(run, () => http.notify());
http = await startHttp({
  mode: 'wallet', port: 0, docker: false,
  webRoot: fileURLToPath(new URL('../dist/web', import.meta.url)),
  snapshot: session.snapshot, action: session.action
});
console.log('Regtest only. Open this private one-time link ' + http.url);
async function stop() {
  await Promise.all([session.close(), http.close()]);
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
