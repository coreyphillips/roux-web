# Roux Web

Swap bitcoin between Lightning and your on-chain wallet from a local browser. Roux Web runs [Roux](https://github.com/coreyphillips/roux) on your own machine and connects to a Beignet liquidity provider. It supports LND and Core Lightning.

## Try it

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

The React and TypeScript client is in [web](web). A Node.js HTTP server in [server](server) serves the Vite build and streams status updates. The SDK runs only on the server.

```sh
npm run check
npm test
npm run build
npm start
```

The tests use temporary stores, mocked wallet adapters and a loopback Beignet peer. They need local socket access and never make a real payment. Rebuild and restart after edits. The SDK dependency is pinned to a Git revision because the npm registry name belongs to a different project.
