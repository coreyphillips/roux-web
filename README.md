# Roux Web

Swap bitcoin between Lightning and the chain with [Roux](https://github.com/coreyphillips/roux) and a Beignet provider. [Open Roux Web](https://coreyphillips.github.io/roux-web/) to swap in either direction without connecting a wallet. The static app runs in your browser. The original Node.js app supports LND and Core Lightning.

| Deployment | Quotes | Wallet and swaps | Other features |
| --- | --- | --- | --- |
| [GitHub Pages](https://coreyphillips.github.io/roux-web/) | Live, including mainnet | External payments by default, optional LND | Offline demo |
| [Standalone browser build](https://coreyphillips.github.io/roux-web/roux-web.zip) | Live | External payments or LND on HTTPS or localhost | Offline demo |
| [Node.js](#run-with-nodejs) or [Docker](#docker) | Live | LND and Core Lightning with Bitcoin Core | Live inbound liquidity, direct funding and persistent monitoring |

Use the **Theme** menu beside the connection button to choose **Light**, **Dark** or **System**. Light is the default. System follows your device, and the app remembers your choice when browser storage is available.

## Swap without connecting a wallet

Open [Swap](https://coreyphillips.github.io/roux-web/#swap). The browser app defaults to mainnet. Use the arrows to switch direction.

* **Lightning to on-chain**. Enter the on-chain amount before the claim fee and a native SegWit or Taproot receive address. Review the Lightning total, provider fee and estimated payout. Once the contract and backup are saved, pay the Lightning invoice from your preferred wallet by scanning the QR or copying the invoice. It can show as pending while the provider funds the contract and the browser claims the bitcoin to your address.
* **On-chain to Lightning**. Generate a fresh, fixed-amount BOLT 11 invoice in your own receiving wallet. Use whole sats and allow plenty of time for Bitcoin confirmations. Paste the invoice and supply a native SegWit or Taproot refund address you control. Once the contract and backup are saved, scan the Bitcoin QR or copy the deposit address. Send the exact amount in one output, once, with the network fee added separately. Never split, top up or repeat a deposit. The provider attempts to pay your invoice after the required confirmations.

Select **Review swap** to get live fees. The app validates your address and invoice locally. Check the amounts, fees and destination. **Edit swap** returns to your entries. Select **Set recovery passphrase** for your first swap in this browser. If you already have saved swaps, select **Enter recovery passphrase** to unlock them.

**Create swap** sends the receiving invoice to the provider for on-chain to Lightning swaps. No wallet password, seed or node credentials are required. Use a new recovery passphrase, save the encrypted backup before paying, and keep the passphrase separately. Download an updated backup for each new swap. The QR is generated locally.

### Following a payment

Roux hides the payment details when you switch to another app. When you return, check your wallet. For a pending or sent payment, choose **I sent the payment** and confirm **Start monitoring**. Roux saves the reminder in the encrypted vault and hides the payment instructions. If you haven't paid, choose **I haven’t paid** and verify the payment window again. This reminder does not prove payment. An older backup can predate it. Check the sending wallet before using any invoice or deposit address.

**Keep the tab open, awake and unlocked until the swap says it is safe to close.** The progress view shows the Bitcoin block height, funding confirmations and the reason for the current wait. **Check now** refreshes the chain without initiating a second payment. Selecting a transaction link shares its ID and your IP address with mempool.space. Transaction IDs are also available under **Swap details**.

* **Lightning to on-chain**. Lightning can stay pending while the provider holds the payment. Roux waits for one funding confirmation before revealing the payment secret in the Bitcoin claim. Providers running [Beignet's mempool watcher](https://github.com/coreyphillips/beignet/pull/2245) with a compatible chain backend can settle Lightning as soon as they verify the claim. Providers that check once per block can take longer.
* **Settled per provider** means the provider reported settlement for your published claim. Check your sending wallet for the final Lightning result. **Check wallet** means Roux has no matching report yet. With an optional connected wallet, **Lightning settled** appears when Roux verifies the wallet's payment receipt. In either case, the Bitcoin payout may still be confirming.
* **After a claim or refund is broadcast**, Bitcoin can confirm it with the browser closed. Leave Roux running until confirmation so it can retry a dropped transaction or increase the fee.
* **On-chain to Lightning**. The provider can pay an invoice after the required funding depth without the browser. The browser still monitors the outcome. Return if you need to request a refund.

### Resuming a swap

A closed or suspended tab cannot publish a claim or manage fees. Reopen the same site in the same browser profile and select **Unlock and resume saved swaps** or [History](https://coreyphillips.github.io/roux-web/#history) promptly. Unlocking checks all pending swaps and resumes monitoring. Returning to the tab or reconnecting to the internet triggers a fresh check. The site does not store your passphrase. No background service is required.

If browser storage was lost, select **Restore from backup** in History and enter the latest backup and its passphrase in an empty profile. Stop any previous session. Backups are specific to a network and provider key. Save your provider pairing URI and network with the backup. If you used custom settings, reselect them under **Advanced** before unlocking. A stale backup can miss transactions. Check your wallet before sending any payment.

**Check your own receiving wallet for Lightning settlement.** A provider claim proves knowledge of the invoice secret. Roux cannot see pending payments or the receiving wallet's balance. Use a fresh invoice only for this swap and keep its preimage private. If payment fails, wait for the displayed refund height, confirm in your wallet that the invoice is unpaid with nothing pending, then request a refund in the swap details. Refunds are manual and deduct a miner fee. Small or split deposits may be unrecoverable.

The default mainnet chain service is [Blockstream Esplora](https://github.com/Blockstream/esplora/blob/master/API.md). It sees chain requests and broadcasts and is trusted for confirmation depth and chain membership. Choose a trusted alternative in **Advanced**. Mainnet uses real bitcoin. Review the [hosting considerations](#browser-wallet) before paying. The optional LND vault is separate from external swaps.

## Choose a provider

Open [Advanced](https://coreyphillips.github.io/roux-web/#connections) and select **Network, provider and Esplora**. If recovery is unlocked, finish pending swaps before selecting **Lock recovery**. Locking pauses claims and monitoring. A swap stays tied to its original network and provider key.

1. Select the Bitcoin network. Paste the full Beignet pairing URI or choose a saved provider for this network. The browser supports secure WebSocket and Iroh with an HTTPS relay hint. A standard Lightning TCP address will not work.
2. **Test connection** opens a temporary peer connection and asks for swap limits in both directions. It uses no wallet credentials and creates no swap. A successful test does not guarantee liquidity for a particular amount or check Esplora.
3. **Save provider** stores a name and pairing URI for this network. Select an entry to rename it or remove it from the list. Saved providers are also available in **Live quotes** and **LND wallet** setup.
4. Check the Esplora URL and select **Use settings**. Roux remembers the network, provider and Esplora URL for future visits to this site. **Restore default** switches back to the public mainnet provider and Blockstream Esplora, keeping saved providers and recovery vaults intact.

These preferences are stored locally in plain text. Use public endpoints without credentials and keep the original URI and network with your backup. If storage is blocked, the active settings last only for this tab. Loading preferences does not contact any provider.

## Get a live quote

For quotes without entering an address, open [Advanced](https://coreyphillips.github.io/roux-web/#connections), select **Live quotes only** and click **Connect for live quotes**. Enter the on-chain amount in sats, switch direction with the arrows and expand **Provider fee** to see limits and confirmations. No wallet is needed. Use **Advanced** then **Try offline demo** for simulated swaps.

The static app runs the same swap client as Node via `roux/browser`. It talks directly to a Beignet peer over secure WebSocket or Iroh via WebAssembly. An Iroh URI must include the HTTPS relay hint. The relay sees your IP address and the provider sees your quote requests. The app has no Roux HTTP backend, API keys or proxy. Live services still require internet access and a compatible provider.

## Browser wallet

**Mainnet swaps spend real bitcoin.** To enable them, open [Advanced](https://coreyphillips.github.io/roux-web/#connections) in its own tab, choose **Connect LND wallet**, select **mainnet** and acknowledge the spending risk. Regtest remains the wallet default. If you already have a test vault, use a separate browser profile for mainnet to preserve the original vault.

[GitHub advises against sensitive transactions on Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Other projects served from the same host [share the browser origin](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy). A CORS permission for that origin covers every project on it. For better isolation, serve a reviewed [standalone build](#standalone-browser-build) on a dedicated origin you control or use the Node app.

1. Select **Advanced**, then **Connect LND wallet**. Choose the network and verify the Beignet pairing URI. Roux prefills the last applied provider if its network matches. You can select another saved provider or paste a URI. The provider must offer the requested swap direction and have a route to or from your node.
2. Supply your own LND REST and trusted Esplora API base URLs. Use browser-trusted HTTPS certificates. The APIs must allow the exact web origin via CORS, including GET, POST and OPTIONS, Content-Type and the LND Grpc-Metadata-macaroon header. Origins have no path. Avoid exposing your node publicly or enabling wildcard access. Plain HTTP and WebSocket are limited to loopback on regtest. Browser mixed-content or local network protections may require a local build.
3. Verify the LND URL. Use a short-lived, [narrowly scoped LND macaroon](https://docs.lightning.engineering/lightning-network-tools/lnd/macaroons) in hex. Never enter an admin macaroon. The adapter uses GetInfo, NewAddress, SendPaymentSync, ListPayments, AddInvoice, LookupInvoice, SendCoins and GetTransactions. It checks the node and network before spending. Only the selected LND endpoint receives the macaroon. The app keeps it in memory until you lock or close the session. Esplora sees chain queries and broadcasts. You trust it for chain membership and confirmation depth.
4. Create a recovery vault with a unique passphrase. Review the [fees](#swaps-and-fees), then select **Review swap**. Save the encrypted backup and keep the passphrase separately. Confirm only after checking the verified terms. The approval can send a payment or broadcast a funding transaction.
5. **Keep this tab open, unlocked and awake** until settlement, claim or refund. Browsers may suspend background tabs. A missed claim deadline can cost funds. Use the Node app when you need ongoing background monitoring.

### Browser recovery

The encrypted vault in site storage holds the peer identity, swap secrets and ledger. It uses Web Crypto, Web Locks and local storage, and supports one node, network and provider per browser profile and origin. Download a fresh backup after each change. Clearing site data, private browsing, eviction or losing the passphrase can prevent recovery. Code running on the same origin can access an unlocked session.

After a reload, go to **Advanced**, choose **Connect LND wallet** and unlock using the original node, network, provider and passphrase. Check **History** before submitting anything else. If site data was lost, first stop the original session. Select **Restore an encrypted backup** in an empty browser profile and use the latest backup. Never run two copies. A stale backup can omit payments and contracts. Check your node and the chain before retrying. The browser vault and Node ledger use different formats.

### Standalone browser build

Download the [static files](https://coreyphillips.github.io/roux-web/roux-web.zip) and [SHA-256 checksum](https://coreyphillips.github.io/roux-web/roux-web.zip.sha256) or build from a reviewed checkout with `npm ci && npm run build:browser`. Extract the ZIP and double-click **index.html** for the offline demo and live quotes. The HTML contains the code, styles, font, icon and WebAssembly. Live quotes still require a provider connection.

For swaps and wallet access, use HTTPS on a dedicated trusted origin or localhost. Browsers [handle storage for local files inconsistently](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage#description). Do not allow the [`null` origin](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Origin#directives) on your node. To run locally, open a terminal in the extracted directory or `dist/browser`, run the command below and open [127.0.0.1:4173](http://127.0.0.1:4173/).

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

This serves static files only. Keep the same trusted origin, including port, to reopen the vault. Never serve other projects from the same origin. Mainnet wallet mode requires explicit spending acknowledgment.

## Run with Node.js

Use Git and Node.js 24.22.1 or later in the 24.x line. The full supported range is in [package.json](package.json).

```sh
git clone https://github.com/coreyphillips/roux-web.git
cd roux-web
npm ci
npm start
```

Open [127.0.0.1:3131](http://127.0.0.1:3131). The default demo simulates both swap directions, live progress, history, inbound liquidity and direct funding. It uses no wallet or external provider. Restart the server to clear demo history.

| Mode | How to start | What it can do |
| --- | --- | --- |
| Demo | `npm start` | Simulate swaps and liquidity requests offline |
| Quotes | `npm start -- --quotes` | Request real quotes and inspect funding requests without a wallet |
| Wallet | `ROUX_CONFIG=./wallet.toml npm start -- --wallet` | Create, approve and recover swaps with your node |

Stop the first server before changing modes or set `ROUX_PORT` to a different port. You can set `ROUX_MODE` to `demo`, `quotes` or `wallet` instead of using a flag. An explicit flag wins.

### Live quotes

Quote mode defaults to the public mainnet Beignet provider in the [Roux quickstart](https://github.com/coreyphillips/roux#get-a-swap-quote). It connects over Iroh. A direct peer connection can reveal your IP to the provider. To choose another provider, set both variables below. A full Iroh pairing URI with its relay hint also works.

```sh
ROUX_NETWORK=regtest ROUX_PROVIDER='<pubkey>@<host>:<port>' npm start -- --quotes
```

## Configuration

Start with **regtest**. Wallet mode can spend bitcoin. This project is intended for one operator on a trusted local machine. Do not publish the HTTP endpoint or share login links, logs, node credentials or wallet files.

1. Run the demo. Open the network menu in the header, choose your Lightning implementation and Bitcoin network, enter the Beignet provider, and download the configuration. Alternatively, copy [config.example.toml](config.example.toml) to `wallet.toml`.
2. Check the node addresses, credential paths and store location. Use **a dedicated store for each wallet and network**. Keep the file outside the checkout. Supply the LND REST certificate and macaroon or the clnrest CA and rune file. Use the [Roux wallet examples](https://github.com/coreyphillips/roux/tree/main/example) to check permissions. The Bitcoin Core RPC cookie, provider and Lightning node must be for the same network.
3. Enable swaps on the provider. On-chain to Lightning also requires submarine swaps. Make sure the nodes have a route in the required direction. Mine blocks during regtest swaps.
4. Run `ROUX_CONFIG=/absolute/path/to/wallet.toml npm start -- --wallet`. Open the **single-use link** printed in the terminal. The server exchanges the link token for a session cookie. To revoke it and get another link without interrupting swaps, use the `kill -HUP` command printed at startup on Unix.
5. Confirm the network and provider in **Connections**. Mainnet wallet mode additionally requires `ROUX_ALLOW_MAINNET=1`. Review the code and test your setup on regtest before using real funds.

The server uses the Roux daemon configuration format and calls the SDK directly. It does not start a gRPC listener. Wallet mode accepts a TCP provider URI or a full Iroh pairing URI. Iroh uses a dedicated peer identity saved in the wallet store. Use credentials and certificates from your own node. The browser only needs the local session.

### Swaps and fees

The editable amount is the **on-chain contract output**, in whole sats. The arrow button reverses direction. Expand the provider fee for limits and required confirmations.

- **Lightning to on-chain** pays a Lightning invoice for the contract plus the provider fee. Routing fees are additional. The claim transaction deducts a miner fee from the contract.
- **On-chain to Lightning** funds the contract and pays a separate miner fee. The invoice is the contract less the provider fee, including Roux's allowance for an automatically minted invoice. A refund can also incur a miner fee.

**Review swap** asks Roux to verify and persist the contract. It caps the provider fee at the quoted amount. Check the terms and approve on the next screen to pay or fund. Leaving the review does not send money. Open **History** to return to an existing swap.

### Recovery

Keep the server running during a swap. Closing a tab does not stop monitoring. After a restart with the same configuration, Roux checks unresolved records and continues monitoring claims and refunds. It asks for explicit approval before paying or funding an untouched swap.

- If funding is uncertain, check the wallet for the original transaction. **Do not send again.** Roux watches for the output. If automatic detection fails, use the [Roux recovery procedure](https://github.com/coreyphillips/roux#recover-a-swap) with the same ledger after stopping the web server.
- The store can contain signing keys, preimages and peer identity. Back it up privately with the wallet. Never run another writer, including a separate daemon, on that store.
- Roux Web creates an empty `<store>.roux-web.lock` directory. After an unclean shutdown, check that all writers have stopped before removing a stale lock directory. Preserve the wallet file.

### Liquidity

**Receive** requests a just-in-time inbound liquidity quote. Authorization requires the receiving node's own peer connection. A standalone Iroh connection can quote only for this service. Configure zero-confirmation acceptance for the trusted provider first. LND requires a channel acceptor. After authorization, use the returned route hint and final CLTV to create the invoice on that node before the grant expires.

**Direct funding** checks a signed Beignet BIP 21 request containing `bgnq`. Review the receiver, peer addresses, amount and maximum fee before confirming payment. The server tracks signed payments and reconciles them with the wallet. CLN can only verify funding inputs known to its wallet in this setup.

## Docker

```sh
docker build -t roux-web:local .
docker run --rm -p 127.0.0.1:3131:3131 roux-web:local
```

Append `--quotes` for live quotes. The image binds to all interfaces inside the container, so publish the port on loopback only. Use an isolated Docker network. For wallet mode, mount the configuration and credentials read-only and a separate persistent store directory writable by the container's `node` user. Set `ROUX_CONFIG` and file paths to their container locations. Use node addresses reachable inside the container. Protect container logs because the initial login link is printed there.

## Development

The React and TypeScript client is in [web](web). A Node.js HTTP server in [server](server) serves the Vite build and streams status updates. In Node mode the SDK runs on the server. Static builds load it in the browser when needed. Live liquidity operations require the Node app.

```sh
npm run check
npm test
npm run build
npm run build:pages
npm run build:browser
node --test tests/static.mjs
npm start
```

The tests use temporary stores, mocked wallet adapters and a loopback Beignet peer. They need local socket access and never make a real payment. Rebuild and restart after edits. The SDK dependency is pinned to a Git revision because the npm registry name belongs to a different project.

The [Pages workflow](.github/workflows/pages.yml) tests the Node app, builds both static variants, packages the standalone files and publishes only `dist/pages` on pushes to `main`.
