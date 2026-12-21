<p align="center">
  <img src="web/public/icon.svg" width="56" height="56" alt="Roux Web logo" />
</p>

<h1 align="center">Roux Web</h1>

<p align="center">
  Swap Bitcoin between Lightning and on-chain with <a href="https://github.com/coreyphillips/roux">Roux</a> and a Beignet provider.<br />
  Runs directly in your browser with no wallet connection required, or self-hosted with Node.js, LND, and Core Lightning.
</p>

<p align="center">
  <a href="https://coreyphillips.github.io/roux-web/"><strong>Open Roux Web</strong></a>
  &middot;
  <a href="https://coreyphillips.github.io/roux-web/roux-web.zip">Download Standalone Build</a>
  &middot;
  <a href="#run-with-nodejs">Self-Host with Node.js</a>
  &middot;
  <a href="#docker">Docker</a>
</p>

| Light theme | Dark theme |
| :---: | :---: |
| ![Roux Web Swap Bitcoin in Light theme](docs/screenshots/swap-light.png) | ![Roux Web Swap Bitcoin in Dark theme](docs/screenshots/swap-dark.png) |

## Overview

Roux Web talks directly to Beignet swap providers over secure WebSocket or Iroh (via WebAssembly) with no Roux backend, API keys, or proxy required. Use the **Theme** picker in the header to switch between **Light**, **Dark**, and **System** themes.

| Deployment | Quotes | Wallet and swaps | Other features |
| --- | --- | --- | --- |
| [GitHub Pages](https://coreyphillips.github.io/roux-web/) | Live, including mainnet | External wallets by default, optional LND | Offline demo |
| [Standalone browser build](https://coreyphillips.github.io/roux-web/roux-web.zip) | Live | External wallets or LND on HTTPS or localhost | Offline demo |
| [Node.js](#run-with-nodejs) or [Docker](#docker) | Live | LND and Core Lightning with Bitcoin Core | Live inbound liquidity, direct funding, and persistent monitoring |

## Contents

- [Swap without connecting a wallet](#swap-without-connecting-a-wallet)
- [Choose a provider and Esplora](#choose-a-provider-and-esplora)
- [Get a live quote](#get-a-live-quote)
- [Browser wallet (LND)](#browser-wallet)
- [Standalone browser build](#standalone-browser-build)
- [Run with Node.js](#run-with-nodejs)
- [Configuration](#configuration)
- [Docker](#docker)
- [Development](#development)

## Preview self-funding your LND channel

Choose **Advanced**, then **Try offline demo**. Under **Liquidity**, choose **Channel**. Enter your own LND node ID or URI, a starting balance and a provider contribution. The preview separates channel capacity, your total cost and your balance above reserve. Payment fees and channel limits can reduce what you can spend. The example uses a fixed 1,000 sat miner fee, no service fee, a reserve on each side and a provider commitment cost of 944 sats.

The preview checks input format locally. It never contacts the node, creates a payment request or moves funds. The [Roux regtest](https://github.com/coreyphillips/roux/pull/10) uses an independent Bitcoin Core wallet and LND under the same owner. A node ID alone cannot verify the channel balance. **Direct funding** remains the separate flow for paying an existing Beignet request.

Stock LND v0.21.0-beta [chooses the confirmation count](https://github.com/lightningnetwork/lnd/blob/v0.21.0-beta/server.go#L1602-L1622) on the receiving node. The paired 150,000 sat regtest channel paid a 1,000 sat invoice after one confirmation. Another receiver can require more. Check that LND shows an active channel before paying. The offline preview cannot read the negotiated count.

Expand **How self-funding works** for guidance after an interruption. A provider can disconnect after signing its input. Keep the original request and check the payer wallet and LND. A disconnect alone cannot tell you whether the transaction can still confirm.

If another window reserved the same coin, check the original request. Leave the coin locked and avoid a second payment even if that window closes. A missing receipt can mean that the wallet broadcast the transaction before the app closed. Reopen the original wallet, keep the ledger and backup, and check the saved request against Bitcoin Core and LND. The offline preview has no funding session to restore.

A signed transaction can reach a miner long after the wallet signed it. In the paired regtest, Bitcoin Core confirmed funding in the exact block where LND canceled the opening. A later restart preserved the cancellation. Check the original channel point in both Core and LND. A confirmed funding output alone cannot tell you whether LND can close the channel.

If funding confirms but LND cancels, preserve the original node data, wallet, request and backup. Never upload them to a provider. The recovery experiment depends on the intact history of an isolated test node. An old commitment can put your balance at risk if the channel ever updated. The preview has no recovery controls.

A close and a sweep are two additional Bitcoin transactions. If recovery is interrupted, keep both local records and check each transaction separately. In this test the sweep can first confirm 144 blocks after the close. That delay starts from the close's confirmation block. A restart does not reset the clock. If the chain reorganizes, check the new block history before relying on the countdown. A missing reply cannot establish whether signing or publication succeeded. Never repeat an uncertain action from the preview.

If two apps try to recover the same channel, stop the second attempt. Keep the wallet reservation even if the first app disappears. Check the original records for the signed close and sweep before reviewing either transaction. The local regtest uses one shared reservation file for the receiving wallet. The preview cannot coordinate independent devices or sign transactions.

After an outage, wait for Bitcoin Core and LND to sync. Keep the original wallet, journal and reservations. Check the close and sweep separately. Your node can restart with an empty mempool while another participant still has a copy of the signed transaction. Leave a missing transaction unresolved. Do not sign again or resend it. The preview has no access to the local records.

After a chain reorganization, compare the saved block hashes for the close and payout with Bitcoin Core. The same transaction can have more confirmations on a different branch. If the saved block changed or another transaction spent the same output, stop and keep the original records and wallet reservation. A competing transaction can confirm at an earlier or later height. The ordinary Roux regtest lookup checks the mempool and up to 12 recent blocks. If a saved observation was displaced and the funding output is missing, Roux can also trace the replacement branch back to a common ancestor. An empty lookup or an incomplete scan leaves the outcome unresolved. The offline preview cannot verify this history or authorize a retry.

If Bitcoin Core has pruned a required block, the Roux regtest scan reports the first missing height and hash. The owner can separately request that block from a chosen peer. A scheduled transfer can fail. After an interruption, reopen the original records and resume the scan to check which blocks Bitcoin Core can actually read. The offline preview cannot request history or release a reservation.

If every selected history source disconnects, keep the original observation and reservation. A block can arrive after a disconnect. Resume the scan before asking a peer for it again. If the chain changed during a transfer, discard the stale result even if the requested block still has the same hash. The offline preview cannot inspect connections or start a download.

For a longer reorganization, the separate Roux regtest monitor can save scan progress in batches. Resume with the same original observation. If the earlier tip leaves the active chain, the monitor discards the old matches and starts again. Preserve the original ledger, backup and wallet reservation. A progress update contains no final spend evidence. The offline demo explains this behavior without reading or storing any scan data.

A competing transaction can spend either input. If its block leaves the active chain, the original funding transaction can confirm again. A cancellation, conflict or missing confirmation alone cannot establish that a retry is safe. The demo never imports a backup or signs a recovery transaction.

## Swap without connecting a wallet

Open [Swap](https://coreyphillips.github.io/roux-web/#swap). The browser app defaults to **Mainnet** and **Swap Bitcoin** lets you flip directions with the center arrow button.

- **Lightning to on-chain**: Enter the on-chain amount before the claim fee and a native SegWit or Taproot receive address. Review the Lightning total, provider fee, and estimated payout. Once the contract and encrypted backup are saved, pay the Lightning invoice from your preferred wallet by scanning the QR or copying the invoice. It can show as pending while the provider funds the contract and the browser claims the bitcoin to your address.
- **On-chain to Lightning**: Generate a fresh, fixed-amount BOLT 11 invoice in your own receiving wallet using whole sats with enough expiry time for Bitcoin confirmations. Paste the invoice and supply a native SegWit or Taproot refund address you control. Once the contract and backup are saved, scan the Bitcoin QR or copy the deposit address. Send the exact amount in one output, once, with the network fee added separately. Never split, top up, or repeat a deposit. The provider attempts to pay your invoice after the required confirmations.

Select **Review swap** to fetch live fees. The app validates your address and invoice locally before contacting the provider. Check the amounts, fees, and destination, or select **Edit swap** to adjust your inputs. Select **Set recovery passphrase** for your first swap in this browser, or **Enter recovery passphrase** to unlock existing saved swaps.

**Create swap** sends the receiving invoice to the provider for on-chain to Lightning swaps. No wallet password, seed, or node credentials are required. Use a unique recovery passphrase, save the encrypted backup before paying, and store the passphrase separately. Download a fresh backup after each new swap. QR codes are generated locally.

### Following a payment

Roux hides payment instructions when you switch away to another app. When you return, check your wallet first:

- If your wallet shows a pending or sent payment, choose **I sent the payment** and confirm **Start monitoring**. Roux saves the reminder in the encrypted vault and permanently hides the payment instructions.
- If you have not paid, choose **I haven't paid** and verify the payment window again. This reminder does not prove payment and an older backup can predate it, so always check your sending wallet before paying.

> [!IMPORTANT]
> **Keep the tab open, awake, and unlocked until the swap says it is safe to close.** The progress view shows the Bitcoin block height, funding confirmations, and the reason for the current wait. **Check now** refreshes the chain without initiating a second payment.

- **Lightning to on-chain**: Lightning can stay pending while the provider holds the payment. Roux waits for one funding confirmation before revealing the payment secret in the Bitcoin claim. Providers running [Beignet's mempool watcher](https://github.com/coreyphillips/beignet/pull/2245) with a compatible chain backend can settle Lightning as soon as they verify the claim. Providers that check once per block can take longer.
- **Settled per provider** means the provider reported settlement for your published claim. Check your sending wallet for the final Lightning result. **Check wallet** means Roux has no matching report yet. With an optional connected wallet, **Lightning settled** appears when Roux verifies the wallet's payment receipt. In either case, the Bitcoin payout may still be confirming.
- **After a claim or refund is broadcast**, Bitcoin can confirm it with the browser closed. Leave Roux running until confirmation so it can retry a dropped transaction or bump the fee.
- **On-chain to Lightning**: The provider can pay an invoice after the required funding depth without the browser. The browser still monitors the outcome. Return if you need to request a refund.
- Selecting a transaction link shares its ID and your IP address with `mempool.space`. Transaction IDs are also available under **Swap details**.

### Resuming a swap

A closed or suspended tab cannot publish a claim or manage fees. Reopen the same site in the same browser profile and select **Unlock and resume saved swaps** or [History](https://coreyphillips.github.io/roux-web/#history) promptly. Unlocking checks all pending swaps and resumes monitoring. Returning to the tab or reconnecting to the internet triggers a fresh check. The site never stores your passphrase and requires no background service.

If browser storage was lost, select **Restore from backup** in History and enter the latest backup and its passphrase in an empty profile. Stop any previous session first. Backups are specific to a network and provider key. Keep your provider pairing URI and network with the backup, and reselect custom settings under **Advanced** before unlocking. A stale backup can miss transactions, so check your wallet before sending any payment.

> [!NOTE]
> **Check your own receiving wallet for Lightning settlement.** A provider claim proves knowledge of the invoice secret. Roux cannot see pending payments or your receiving wallet's balance. Use a fresh invoice only for this swap and keep its preimage private. If payment fails, wait for the displayed refund height, confirm in your wallet that the invoice is unpaid with nothing pending, then request a refund in the swap details. Refunds are manual and deduct a miner fee. Small or split deposits may be unrecoverable.

The default chain service is [mempool.space Esplora](https://mempool.space/docs/api/rest) (`https://mempool.space/api` on mainnet, plus `/testnet/api` and `/signet/api`) with [Blockstream Esplora](https://github.com/Blockstream/esplora/blob/master/API.md) configured as an automatic backup on mainnet and testnet if the primary service rate-limits or is unavailable. Esplora sees chain requests and broadcasts and is trusted for confirmation depth and chain membership. You can configure any trusted primary and optional backup Esplora URL under **Advanced**. Mainnet uses real bitcoin. Review the [hosting considerations](#browser-wallet) before paying. The optional LND vault is separate from external swaps.

## Choose a provider and Esplora

Open [Advanced](https://coreyphillips.github.io/roux-web/#connections) and select **Network, provider and Esplora**. You can update your network, provider, and Esplora URLs on the fly whenever there are no active swaps (even if recovery is unlocked). While active swaps are open, finish them or select **Lock recovery** first. Locking pauses claims and monitoring, and each swap stays tied to its original network and provider key.

1. Select the Bitcoin network. Paste the full Beignet pairing URI or choose a saved provider for this network. The browser supports secure WebSocket and Iroh with an HTTPS relay hint. A standard Lightning TCP address will not work.
2. **Test connection** opens a temporary peer connection and asks for swap limits in both directions. It uses no wallet credentials and creates no swap. A successful test does not guarantee liquidity for a particular amount or check Esplora.
3. **Save provider** stores a name and pairing URI for this network. Select an entry to rename or remove it from the list. Saved providers are also available in **Live quotes** and **LND wallet** setup.
4. Set the **Esplora API URL** and an optional **Backup Esplora API URL** (used automatically on HTTP 429 or outages), then select **Use settings**. Roux remembers your network, provider, and Esplora URLs for future visits. **Restore default** switches back to the public mainnet provider, mempool.space Esplora, and Blockstream backup while keeping saved providers and recovery vaults intact.

These preferences are stored locally in plain text. Use public endpoints without credentials and keep the original URI and network with your backup. If storage is blocked, active settings last only for the current tab. Loading preferences never contacts any provider.

## Get a live quote

For quotes without entering an address, open [Advanced](https://coreyphillips.github.io/roux-web/#connections), select **Live quotes only**, and click **Connect for live quotes**. Enter the on-chain amount in sats, flip direction with the arrows, and expand **Provider fee** to see limits and required confirmations. No wallet is needed. Choose **Advanced** then **Try offline demo** for simulated swaps.

The static app runs the same swap client as Node via `roux/browser`. It talks directly to a Beignet peer over secure WebSocket or Iroh via WebAssembly. An Iroh URI must include the HTTPS relay hint. The relay sees your IP address and the provider sees your quote requests. The app has no Roux HTTP backend, API keys, or proxy.

## Browser wallet

> [!WARNING]
> **Mainnet swaps spend real bitcoin.** [GitHub advises against sensitive transactions on Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Other projects served from the same host [share the browser origin](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy), and a CORS permission for that origin covers every project on it. For better isolation, serve a reviewed [standalone build](#standalone-browser-build) on a dedicated origin you control or use the Node app.

To connect an LND wallet, open [Advanced](https://coreyphillips.github.io/roux-web/#connections) in its own tab and choose **Connect LND wallet**. Regtest is the wallet default; mainnet requires acknowledging the spending risk. If you already have a test vault, use a separate browser profile for mainnet to preserve the original vault.

1. Choose the network and verify the Beignet pairing URI. Roux prefills the last applied provider if its network matches. The provider must offer the requested swap direction and have a route to or from your node.
2. Supply your own LND REST and trusted Esplora API base URLs with browser-trusted HTTPS certificates. Both APIs must allow the exact web origin via CORS, including `GET`, `POST`, and `OPTIONS`, `Content-Type`, and the LND `Grpc-Metadata-macaroon` header. Origins have no path. Avoid exposing your node publicly or enabling wildcard access. Plain HTTP and WebSocket are limited to loopback on regtest.
3. Verify the LND URL. Use a short-lived, [narrowly scoped LND macaroon](https://docs.lightning.engineering/lightning-network-tools/lnd/macaroons) in hex. Never enter an admin macaroon. The adapter uses `GetInfo`, `NewAddress`, `SendPaymentSync`, `ListPayments`, `AddInvoice`, `LookupInvoice`, `SendCoins`, and `GetTransactions`. It checks the node and network before spending, sends the macaroon only to the selected LND endpoint, and keeps it in memory until you lock or close the session.
4. Create a recovery vault with a unique passphrase. Review the [fees](#swaps-and-fees), select **Review swap**, save the encrypted backup, and keep the passphrase separately. Confirm only after checking the verified terms.
5. **Keep this tab open, unlocked, and awake** until settlement, claim, or refund. Browsers may suspend background tabs and a missed claim deadline can cost funds. Use the Node app when you need ongoing background monitoring.

### Browser recovery

The encrypted vault in site storage holds the peer identity, swap secrets, and ledger using Web Crypto, Web Locks, and local storage. It supports one node, network, and provider per browser profile and origin. Download a fresh backup after each change. Clearing site data, private browsing, storage eviction, or losing the passphrase can prevent recovery.

After a reload, go to **Advanced**, choose **Connect LND wallet**, and unlock using the original node, network, provider, and passphrase. Check **History** before submitting anything else. If site data was lost, stop the original session first, then select **Restore an encrypted backup** in an empty browser profile using the latest backup. Never run two copies simultaneously. The browser vault and Node ledger use different formats.

### Standalone browser build

Download the [static files](https://coreyphillips.github.io/roux-web/roux-web.zip) and [SHA-256 checksum](https://coreyphillips.github.io/roux-web/roux-web.zip.sha256), or build from a reviewed checkout with `npm ci && npm run build:browser`. Extract the ZIP and double-click `index.html` for the offline demo and live quotes. The single HTML file bundles the code, styles, font, icon, and WebAssembly. Live quotes still require a provider connection.

For swaps and wallet access, serve it over HTTPS on a dedicated trusted origin or localhost. Browsers [handle storage for local files inconsistently](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage#description). Do not allow the [`null` origin](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Origin#directives) on your node. To run locally, open a terminal in the extracted directory or `dist/browser` and run:

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Open [127.0.0.1:4173](http://127.0.0.1:4173/). Keep the same trusted origin, including port, to reopen the vault, and never serve other projects from the same origin.

## Run with Node.js

Requires Git and Node.js 24.22.1 or later in the 24.x line (see [package.json](package.json) for the full supported range).

```sh
git clone https://github.com/coreyphillips/roux-web.git
cd roux-web
npm ci
npm start
```

Open [127.0.0.1:3131](http://127.0.0.1:3131). The default demo simulates both swap directions, live progress, history, inbound liquidity, and direct funding without a wallet or external provider. Restart the server to clear demo history.

| Mode | Command | Capabilities |
| --- | --- | --- |
| Demo | `npm start` | Simulate swaps and liquidity requests offline |
| Quotes | `npm start -- --quotes` | Request real quotes and inspect funding requests without a wallet |
| Wallet | `ROUX_CONFIG=./wallet.toml npm start -- --wallet` | Create, approve, and recover swaps with your node |

Stop the first server before changing modes or set `ROUX_PORT` to a different port. You can also set `ROUX_MODE` to `demo`, `quotes`, or `wallet` instead of passing a flag (an explicit flag takes precedence).

### Live quotes

Quote mode defaults to the public mainnet Beignet provider in the [Roux quickstart](https://github.com/coreyphillips/roux#get-a-swap-quote) over Iroh. A direct peer connection can reveal your IP to the provider. To use another provider, set both variables below (a full Iroh pairing URI with its relay hint also works):

```sh
ROUX_NETWORK=regtest ROUX_PROVIDER='<pubkey>@<host>:<port>' npm start -- --quotes
```

## Configuration

Start with **regtest**. Wallet mode can spend real bitcoin and is intended for one operator on a trusted local machine. Do not publish the HTTP endpoint or share login links, logs, node credentials, or wallet files.

1. Run the demo, open the network menu in the header, choose your Lightning implementation and Bitcoin network, enter the Beignet provider, and download the configuration. Alternatively, copy [config.example.toml](config.example.toml) to `wallet.toml`.
2. Check node addresses, credential paths, and store location. Use **a dedicated store for each wallet and network** outside the checkout. Supply the LND REST certificate and macaroon or the `clnrest` CA and rune file. See the [Roux wallet examples](https://github.com/coreyphillips/roux/tree/main/example) for permissions. Bitcoin Core, the provider, and the Lightning node must be on the same network.
3. Enable swaps on the provider (on-chain to Lightning also requires submarine swaps) and ensure a route exists in the required direction. Mine blocks during regtest swaps.
4. Run `ROUX_CONFIG=/absolute/path/to/wallet.toml npm start -- --wallet` and open the **single-use link** printed in the terminal. The server exchanges the link token for a session cookie. To revoke it and issue a new link without interrupting swaps, use the `kill -HUP` command printed at startup on Unix.
5. Confirm the network and provider in **Connections**. Mainnet wallet mode additionally requires `ROUX_ALLOW_MAINNET=1`. Review the code and test on regtest before using real funds.

The server uses the Roux daemon configuration format and calls the SDK directly without starting a gRPC listener. Wallet mode accepts a TCP provider URI or a full Iroh pairing URI. Iroh uses a dedicated peer identity saved in the wallet store.

### Swaps and fees

The editable amount is the **on-chain contract output**, in whole sats. The arrow button reverses direction. Expand **Provider fee** to inspect limits and required confirmations.

- **Lightning to on-chain** pays a Lightning invoice for the contract plus the provider fee. Routing fees are additional. The claim transaction deducts a miner fee from the contract.
- **On-chain to Lightning** funds the contract and pays a separate miner fee. The invoice is the contract less the provider fee, including Roux's allowance for an automatically minted invoice. A refund can also incur a miner fee.

**Review swap** asks Roux to verify and persist the contract, capping the provider fee at the quoted amount. Check the terms and approve on the next screen to pay or fund. Leaving the review does not send funds. Open **History** to return to an existing swap.

### Recovery

Keep the server running during a swap. Closing a tab does not stop monitoring. After a restart with the same configuration, Roux checks unresolved records and continues monitoring claims and refunds, asking for explicit approval before paying or funding an untouched swap.

- If funding is uncertain, check the wallet for the original transaction. **Do not send again.** Roux watches for the output. If automatic detection fails, stop the web server and follow the [Roux recovery procedure](https://github.com/coreyphillips/roux#recover-a-swap) with the same ledger.
- The store can contain signing keys, preimages, and peer identity. Back it up privately with the wallet and never run another writer, including a separate daemon, on that store.
- Roux Web creates an empty `<store>.roux-web.lock` directory. After an unclean shutdown, verify all writers have stopped before removing a stale lock directory while preserving the wallet file.

### Liquidity

- **Receive** requests a just-in-time inbound liquidity quote. Authorization requires the receiving node's own peer connection (a standalone Iroh connection can quote only). Configure zero-confirmation acceptance for the trusted provider first (LND requires a channel acceptor). After authorization, use the returned route hint and final CLTV to create the invoice on that node before the grant expires.
- **Direct funding** checks a signed Beignet BIP 21 request containing `bgnq`. Review the receiver, peer addresses, amount, and maximum fee before confirming payment. The server tracks signed payments and reconciles them with the wallet. CLN can only verify funding inputs known to its wallet in this setup.

## Docker

```sh
docker build -t roux-web:local .
docker run --rm -p 127.0.0.1:3131:3131 roux-web:local
```

Append `--quotes` for live quotes. The image binds to all interfaces inside the container, so publish the port on loopback only and use an isolated Docker network. For wallet mode, mount the configuration and credentials read-only and a separate persistent store directory writable by the container's `node` user. Set `ROUX_CONFIG` and file paths to their container locations, use node addresses reachable inside the container, and protect container logs because the initial login link is printed there.

## Development

The React and TypeScript client lives in [web](web), and the Node.js HTTP server in [server](server) serves the Vite build and streams status updates. In Node mode the SDK runs on the server; static builds load it in the browser on demand. Live liquidity operations require the Node app.

```sh
npm run check
npm test
npm run build
npm run build:pages
npm run build:browser
node --test tests/static.mjs
npm start
```

Tests use temporary stores, mocked wallet adapters, and a loopback Beignet peer. They require local socket access and never make a real payment. Rebuild and restart after edits. The SDK dependency is pinned to a Git revision because the npm registry name belongs to a different project.

The [Pages workflow](.github/workflows/pages.yml) tests the Node app, builds both static variants, packages the standalone files, and publishes only `dist/pages` on pushes to `main`.
