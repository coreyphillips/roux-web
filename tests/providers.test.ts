import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { defaults } from '../web/external.js';
import { preferredConfig, rememberConfig, removeProvider, savedProviders, saveProvider, sessionOnly } from '../web/providers.js';

const key = '02' + 'ab'.repeat(32);
const custom = {network: 'signet', provider: key + '@wss://peer.invalid/Path', chainUrl: 'https://chain.invalid/api'} as const;
const named = {network: custom.network, provider: custom.provider, name: 'Home'};
const secretFields = {macaroonHex: 'sensitive', passphrase: 'sensitive', lndUrl: 'sensitive', backup: 'sensitive'};

function storage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map<string,string>();
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return {map, store};
}

test('the selected network and public endpoints survive a new session without a connection or wallet data', async t => {
  const {map} = storage(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const options = {...custom, ...secretFields};
  rememberConfig(options);
  assert.equal(sessionOnly(), false);
  assert.deepEqual(preferredConfig(), custom);
  assert.deepEqual(JSON.parse([...map.values()][0]), custom);
  const {currentSession} = await import('../web/local.js');
  const session = currentSession();
  t.after(() => session.close());
  const state = session.engine.snapshot();
  assert.equal(state.connection.network, 'signet');
  assert.equal(state.connection.provider, key);
  assert.equal(state.connection.connected, false);
  assert.deepEqual(state.swaps, []);
  assert.equal(fetch.mock.callCount(), 0);
});

test('names and URIs are unique per network, and the saved list is independent of the active settings', t => {
  const {map} = storage(t);
  const options = {...named, ...secretFields, name: ' Home ', provider: key.toUpperCase() + '@wss://peer.invalid/Path'};
  assert.deepEqual(saveProvider(options), [named]);
  assert.doesNotMatch([...map.values()].join(''), /sensitive/);
  assert.deepEqual(preferredConfig(), defaults);
  assert.deepEqual(savedProviders('mainnet'), []);
  assert.throws(() => saveProvider({...named, name: 'HOME', provider: defaults.provider}), /already in use/);
  assert.throws(() => saveProvider({...named, name: '  '}), /name/);
  assert.throws(() => saveProvider({...named, name: 'a'.repeat(49)}), /name/);
  saveProvider({...named, network: 'testnet'});
  const renamed = {...named, name: 'Work'};
  assert.deepEqual(saveProvider(renamed), [renamed]);
  rememberConfig(custom);
  assert.deepEqual(removeProvider(renamed), []);
  assert.deepEqual(preferredConfig(), custom);
  rememberConfig(defaults);
  assert.deepEqual(preferredConfig(), defaults);
  assert.deepEqual(savedProviders('testnet'), [{...named, network: 'testnet'}]);
});

test('invalid endpoints never overwrite trusted settings and corrupt storage can be repaired', t => {
  const {map} = storage(t);
  rememberConfig(custom);
  for (const provider of [key + '@127.0.0.1:9735', key + '@ws://localhost', key + '@wss://user:pass@peer.invalid', key + '@wss://peer.invalid/?sensitive']) {
    assert.throws(() => rememberConfig({...custom, provider}));
    assert.throws(() => saveProvider({...named, provider}));
  }
  assert.throws(() => rememberConfig({...custom, chainUrl: 'https://chain.invalid/?sensitive'}));
  assert.throws(() => rememberConfig({...custom, backupChainUrl: 'https://backup.invalid/?sensitive'}));
  assert.deepEqual(preferredConfig(), custom);
  const withBackup = {...custom, backupChainUrl: 'https://backup.invalid/api'};
  assert.deepEqual(rememberConfig(withBackup), withBackup);
  assert.deepEqual(preferredConfig(), withBackup);
  assert.deepEqual(rememberConfig({...custom, backupChainUrl: custom.chainUrl}), custom);
  assert.deepEqual(preferredConfig(), custom);
  const preference = [...map.keys()][0];
  for (const broken of ['bad data', 'null', JSON.stringify({...custom, provider: 'invalid'}), JSON.stringify({...custom, network: 'other'})]) {
    map.set(preference, broken);
    assert.deepEqual(preferredConfig(), defaults);
  }
  saveProvider(named);
  const book = [...map.keys()][1];
  map.set(book, JSON.stringify([null, {...named, provider: 'invalid'}, named]));
  assert.deepEqual(savedProviders('signet'), [named]);
  map.set(book, '{');
  assert.deepEqual(savedProviders('signet'), []);
  assert.deepEqual(saveProvider(named), [named]);
});

test('blocked storage keeps applied settings in memory and reports failed saves', t => {
  const {store} = storage(t);
  const blocked = () => { throw new Error('sensitive'); };
  t.mock.method(store, 'getItem', blocked);
  const write = t.mock.method(store, 'setItem', blocked);
  assert.deepEqual(preferredConfig(), defaults);
  assert.deepEqual(rememberConfig(custom), custom);
  assert.equal(sessionOnly(), true);
  assert.deepEqual(preferredConfig(), custom);
  assert.deepEqual(savedProviders('signet'), []);
  assert.throws(() => saveProvider(named), /Check browser storage/);
  write.mock.restore();
  rememberConfig(defaults);
  assert.equal(sessionOnly(), false);
});
