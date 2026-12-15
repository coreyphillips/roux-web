import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { crypto, message, swaps, transport } from 'beignet/lightning';
import { createWallet } from '../server/wallet.js';

test('quote-only mode exchanges both directions with a loopback Beignet peer', async t => {
  const host = '127.0.0.1';
  const probe = createServer().listen(0, host);
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await probe[Symbol.asyncDispose]();

  const key = Buffer.alloc(32, 1);
  const provider = crypto.getPublicKey(key).toString('hex');
  const peer = new transport.PeerManager({ localPrivateKey: key, autoReconnect: false });
  t.after(() => peer.destroy());
  peer.on('message', (id: string, type: number, data: Buffer) => {
    if (type !== message.BEIGNET_CUSTOM_MESSAGE_TYPE) return;
    const frame = message.decodeCustomMessage(data);
    if (frame.subtype !== message.BeignetCustomSubtype.SWAP_QUOTE_REQUEST) return;
    const { requestId, direction, amountSat } = swaps.decodeSwapQuoteRequest(frame.payload);
    const invoice = direction === swaps.SwapWireDirection.REVERSE ? amountSat + 10n : amountSat - 10n;
    const reply = swaps.encodeSwapQuote({
      requestId, direction, accepted: true, reason: swaps.SwapRefusalReason.NONE,
      minSwapSat: 1000n, maxSwapSat: 1_000_000n, refundDeltaBlocks: 144,
      fundingConfirmations: 1, invoiceExpirySeconds: 600, currentHeight: 500,
      totalFeeSat: 10n, flatFeeSat: 10n, feePpm: 0, minerFeeSat: 0n,
      invoiceAmountMsat: invoice * 1000n,
    });
    peer.sendToPeer(id, type, message.encodeCustomMessage(message.BeignetCustomSubtype.SWAP_QUOTE, reply));
  });
  await peer.listen(port, host);
  const wallet = await createWallet({
    ROUX_NETWORK: 'regtest', ROUX_PROVIDER: provider + '@' + host + ':' + port,
  }, () => {});
  t.after(() => wallet.close());

  const reverse = await wallet.quote('reverse', 100000);
  const submarine = await wallet.quote('submarine', 100000);
  assert.equal(reverse.invoiceSat, 100010);
  assert.equal(submarine.invoiceSat, 99890); // Includes the SDK's 100 sat allowance.
  assert.equal(reverse.allowed && submarine.allowed, true);
  assert.deepEqual(wallet.snapshot(), {
    swaps: [], connection: { mode: 'quotes', network: 'regtest', node: 'standalone',
      provider, connected: true, transport: 'TCP' },
  });
  await assert.rejects(wallet.prepare('reverse', 100000, 10), /Connect a wallet/);
});
