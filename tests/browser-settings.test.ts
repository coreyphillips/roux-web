import { mainnetProvider } from '../shared.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { networks, validateBrowserSettings } from '../web/browserSettings.js';

const peer = '02' + '37'.repeat(32) + '@';
const common = {
  network: 'regtest', provider: peer + 'wss://peer.invalid/ws',
  mode: 'wallet', lndUrl: 'https://node.invalid', chainUrl: 'https://chain.invalid/api',
  macaroonHex: 'a1b2', passphrase: 'test passphrase', vault: 'create'
} as const;

test('browser quotes accept secure WebSocket paths and relayed Iroh on all networks', () => {
  for (const network of networks) {
    for (const provider of [common.provider, mainnetProvider]) {
      validateBrowserSettings({ mode: 'quotes', network, provider }, true);
    }
  }
  for (const provider of [
    'wss://peer.invalid', peer + 'peer.invalid:9735', peer + 'ws://peer.invalid',
    peer + 'wss://user:secret@peer.invalid', peer + 'wss://peer.invalid/?token=secret',
    mainnetProvider.split('?')[0], mainnetProvider.replace('https', 'http'),
    mainnetProvider + '&relay=https://other.invalid'
  ]) {
    assert.throws(() => validateBrowserSettings({ ...common, provider }, false), /provider|pairing|relay/);
  }
});

test('only loopback regtest may use plaintext transports', () => {
  const local = {
    ...common, provider: peer + 'ws://localhost:9735/ws', lndUrl: 'http://127.0.0.1:8080',
    chainUrl: 'http://[::1]:3000'
  };
  validateBrowserSettings(local, false);
  assert.throws(() => validateBrowserSettings({ ...local, network: 'testnet' }, false), /provider/);
  for (const url of ['http://localhost.invalid', 'https://user:pass@node.invalid', 'https://node.invalid#key']) {
    assert.throws(() => validateBrowserSettings({ ...common, lndUrl: url }, false), /LND REST/);
    assert.throws(() => validateBrowserSettings({ ...common, chainUrl: url }, false), /Esplora/);
  }
});

test('Pages and standalone mainnet wallets require explicit spending consent and secure endpoints', () => {
  const mainnet = { ...common, network: 'mainnet' } as const;
  for (const pages of [true, false]) {
    assert.throws(() => validateBrowserSettings(mainnet, pages), /Acknowledge/);
    assert.throws(() => validateBrowserSettings({ ...mainnet, acceptTestWallet: true }, pages), /Acknowledge/);
    const accepted = { ...mainnet, acceptMainnet: true };
    validateBrowserSettings(accepted, pages);
    validateBrowserSettings({ ...accepted, provider: mainnetProvider }, pages);
    assert.throws(() => validateBrowserSettings({ ...accepted, lndUrl: 'http://localhost:8080' }, pages), /LND REST/);
    assert.throws(() => validateBrowserSettings({ ...accepted, chainUrl: 'http://localhost:3000' }, pages), /Esplora/);
    assert.throws(() => validateBrowserSettings({ ...accepted, provider: peer + 'ws://localhost' }, pages), /provider/);
  }
});

test('test wallet and mainnet acknowledgments are independent on Pages', () => {
  assert.throws(() => validateBrowserSettings(common, true), /test wallet/);
  assert.throws(() => validateBrowserSettings({ ...common, acceptMainnet: true }, true), /test wallet/);
  validateBrowserSettings({ ...common, acceptTestWallet: true }, true);
});

test('invalid credentials and recovery options fail before connecting', () => {
  for (const macaroonHex of ['', 'abc', 'zz']) {
    assert.throws(() => validateBrowserSettings({ ...common, macaroonHex }, false), /macaroon/);
  }
  assert.throws(() => validateBrowserSettings({ ...common, passphrase: 'short' }, false), /passphrase/);
  assert.throws(() => validateBrowserSettings({ ...common, vault: 'restore' }, false), /backup/);
});

test('opening the download as a file allows quotes and keeps wallet credentials off opaque origins', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {configurable: true, value: { protocol: 'file:' }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'location', original);
    else Reflect.deleteProperty(globalThis, 'location');
  });
  validateBrowserSettings({ mode: 'quotes', network: 'mainnet', provider: mainnetProvider });
  for (const network of networks) {
    assert.throws(() => validateBrowserSettings({
      ...common, network, acceptMainnet: true, acceptTestWallet: true
    }), /localhost or HTTPS/);
  }
});
