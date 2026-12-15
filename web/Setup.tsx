import {useState} from 'react';
import {Download} from 'lucide-react';

const networks = {
  regtest: {port: 18443, directory: 'regtest/'},
  signet: {port: 38332, directory: 'signet/'},
  testnet: {port: 18332, directory: 'testnet3/'},
  mainnet: {port: 8332, directory: ''}
};

export function Setup() {
  const [node, choose] = useState('lnd');
  const [network, select] = useState<keyof typeof networks>('regtest');
  const [provider, setProvider] = useState('');
  const [message, show] = useState('');
  function download() {
    const uri = provider.trim();
    if (!/^0[23][a-f0-9]{64}@(?:iroh:[a-f0-9]{64}(?:\?[^\s"\\]+)?|[a-z0-9.:[\]-]+:[0-9]{1,5})$/i.test(uri)) {
      show('Enter a public key followed by @host:port or a complete Iroh pairing URI.');
      return;
    }
    const {port, directory} = networks[network];
    const config = [
      'network = "' + network + '"', 'node = "' + node + '"', '', '[Roux]',
      'provider = ' + JSON.stringify(uri), 'store = "~/.roux-web/' + network + '-' + node + '.json"', '',
      '[Roux.Bitcoind]', 'host = "127.0.0.1"', 'port = ' + port, 'cookie = "~/.bitcoin/' + directory + '.cookie"', '',
      ...(node === 'lnd' ? [
        '[LND]', 'certificate = "~/.lnd/tls.cert"',
        'macaroon = "~/.lnd/data/chain/bitcoin/' + network + '/admin.macaroon"', '',
        '[Roux.LND]', 'restHost = "127.0.0.1"', 'restPort = 8080'
      ] : [
        '[Roux.CLN]', 'host = "127.0.0.1"', 'port = 3010',
        'runeFile = "~/.lightning/roux.rune"', 'ca = "~/.lightning/' + network + '/ca.pem"'
      ]), ''
    ].join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([config], {type: 'application/toml'}));
    link.download = 'wallet.toml';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    show('Check the file paths and ports in wallet.toml before starting the server.');
  }
  return <div className="setup">
    <div className="row">
      <label>Lightning node<select value={node} onChange={e => choose(e.target.value)}>
        <option value="lnd">LND</option><option value="cln">Core Lightning</option>
      </select></label>
      <label>Bitcoin network<select value={network} onChange={e => select(e.target.value as keyof typeof networks)}>
        {Object.keys(networks).map(key => <option key={key} value={key}>{key}</option>)}
      </select></label>
    </div>
    <label>Beignet provider<input placeholder="pubkey@host:port or Iroh URI" value={provider}
      autoComplete="off" spellCheck={false} onChange={e => {setProvider(e.target.value); show('');}} /></label>
    <button className="secondary" disabled={!provider.trim()} onClick={download}><Download size={16} /> Download wallet.toml</button>
    {message && <p className="muted note" role="status">{message}</p>}
    {network === 'mainnet' && <p className="error">Mainnet uses real bitcoin. The server requires a separate opt-in.</p>}
    <pre>ROUX_CONFIG=./wallet.toml npm start -- --wallet</pre>
  </div>;
}
