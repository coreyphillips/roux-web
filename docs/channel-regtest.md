# Fund a stock LND channel from Roux Web

This developer command opens a one-use local session. It starts Bitcoin Core, stock LND and the Beignet test provider on your computer. The nodes and test coins are disposable. The regular wallet, quote, demo and static browser modes do not start these processes. No wallet configuration is needed.

## Prepare sibling checkouts

Use the matching branches of [Beignet #2281](https://github.com/coreyphillips/beignet/pull/2281), [Roux #10](https://github.com/coreyphillips/roux/pull/10) and [Roux Web #6](https://github.com/coreyphillips/roux-web/pull/6) in directories named `beignet`, `roux` and `roux-web` under the same parent.

Use a local POSIX filesystem and Node 24.22.1 with npm. Put `bitcoind`, `bitcoin-cli`, `lnd` and `lncli` on PATH. Tested with Bitcoin Core 30.99 and LND v0.21.0-beta built with WalletKit and router RPCs. Set `LND_SOURCE` to the absolute path of a trusted matching LND source tree with its Go modules available. The local backup reader uses LND's parser. The longer history suite is unnecessary for this flow.

From the parent directory, build the three checkouts. Beignet needs its optional native `better-sqlite3` module.

```sh
(cd beignet && npm ci --include=optional && npm run build)
(cd roux && npm ci && npm run link:beignet && npm run build)
tools_dir="$(mktemp -d)"
reader="$PWD/roux/tests/wire/lnd-scb/main.go"
(cd "$LND_SOURCE" && go build -mod=readonly -o "$tools_dir/read-regtest-scb" "$reader")
export PATH="$tools_dir:$PATH"
cd roux-web
npm ci
npm run build
npm run check:regtest
npm run regtest:channel
```

The last command prints a private, single-use loopback URL. Open it in one browser. Keep that terminal running. No public server, existing node credentials or network switch are involved. The web build still uses its pinned SDK for ordinary swaps. Only this command imports the sibling test sources. The paired type check uses Roux's compiler and Beignet's Node types to check those sources together.

## Try it

1. Select **Prepare channel**. Wait for the local nodes to start. Open **Nodes and transaction** to inspect both node IDs, your wallet input, the funding output, request ID and LND expiry height. The provider has signed. The payer has yet to sign.
2. Review 150,000 sats of capacity. Your wallet contributes 100,000 sats plus the 1,000 sat miner fee. The provider contributes 50,000 sats. Your reserve is 1,500 sats. Your opening balance is different from your spendable amount.
3. Select **Sign and fund 101,000 sats** once. The server checks the approval again and verifies that Core sees the transaction in its mempool. Reloading the page should preserve the same funding output and the submitted state.
4. Select **Mine 1 block**. Wait for LND to report the active channel and a direct route to the provider. An on-chain confirmation alone cannot enable payment.
5. Select **Pay 1,000 sats**. Verify the payment hash, zero routing fee and final local balance of **99,000 sats**. The server verifies one successful hop through this channel and shuts down the disposable nodes. The receipt stays available in the session.

Stop the server with Ctrl+C. Run `npm run regtest:channel -- --six` for a fresh chain requiring six confirmations. The harness checks that the link is still pending after the first block.

## If the test stops

Each decision is single use. Funding and mining have up to five minutes each. Payment has two minutes. Ending the test before funding leaves the payer unsigned. Ending it after submission cannot undo a transaction. Always check the last saved wallet step and observed confirmations separately. A lost reply does not establish failure. Confirmations remain visible if the route check fails. If cleanup fails after a verified payment, the receipt stays visible with a separate warning. Do not pay again.

Browser refresh reconnects to the same running process. The test has no server restart recovery or persistent wallet. A fresh command starts an unrelated disposable chain. Do not adapt this cleanup policy to a real wallet. The [pilot decision](https://github.com/coreyphillips/roux/blob/feat/lnd-channel-receive/docs/lnd-pilot.md) lists the requirements for a separate implementation.

The local provider may warn that its invoice lacks routing hints. These tests require a verified direct route to that provider and do not establish reachability from other senders.
