import { useEffect, useRef, useState } from 'react';
import { Bookmark, CheckCircle2, LoaderCircle, Pencil, Radio, RotateCcw, Trash2 } from 'lucide-react';
import { mainnetProvider, PublicError } from '../shared.js';
import { normalizeUri, removeProvider, savedProviders, saveProvider, type Provider } from './providers.js';
import { testProvider } from './providerTest.js';

type Props = Provider & { onChange: (uri: string) => void; resetUri?: boolean };
type Feedback = { error?: boolean; text: string };

const problem = (err: unknown) => ({
  error: true, text: err instanceof PublicError ? err.message : 'Unable to complete this action. Try again.'
});

// A selection edits the current form only. Connecting or applying the settings
// is always an explicit action in the parent form.
export function ProviderFields({network, provider, onChange, resetUri}: Props) {
  const [saved, setSaved] = useState(() => savedProviders(network));
  const [editing, edit] = useState<'name' | 'remove'>();
  const [name, setName] = useState('');
  const [feedback, show] = useState<Feedback>();
  const [testing, setTesting] = useState(false);
  const request = useRef<AbortController | null>(null);
  const current = saved.find(p => p.provider === provider);
  const mainnet = network === 'mainnet';
  const standard = mainnet && provider === mainnetProvider;

  function cancel() {
    request.current?.abort();
    request.current = null;
    setTesting(false);
  }
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);
  function change(value: string) {
    cancel();
    show(undefined);
    edit(undefined);
    onChange(normalizeUri(value));
  }

  async function test() {
    if (request.current) return;
    const controller = request.current = new AbortController();
    setTesting(true);
    show(undefined);
    edit(undefined);
    try {
      const text = await testProvider({network, provider}, controller.signal);
      if (!controller.signal.aborted) show({text});
    } catch (err) {
      if (!controller.signal.aborted) show(problem(err));
    } finally {
      if (request.current === controller) cancel();
    }
  }

  function save() {
    try {
      setSaved(saveProvider({name, network, provider}));
      show({text: current ? 'Provider renamed.' : 'Provider saved in this browser.'});
      edit(undefined);
    } catch (err) { show(problem(err)); }
  }
  function remove() {
    try {
      setSaved(removeProvider({network, provider}));
      show({text: 'Removed from the list. Your active settings are unchanged.'});
      edit(undefined);
    } catch (err) { show(problem(err)); }
  }

  return <div className="provider-fields">
    <label>Saved providers
      <select value={current || standard ? provider : ''} onChange={e => change(e.target.value)}>
        <option value="">{provider && !current && !standard ? 'Custom provider' : 'Enter a pairing URI'}</option>
        {mainnet && !saved.some(p => p.provider === mainnetProvider) &&
          <option value={mainnetProvider}>Default mainnet provider</option>}
        {saved.map(p => <option key={p.provider} value={p.provider}>{p.name}</option>)}
      </select>
    </label>
    <label>Beignet pairing URI
      <textarea rows={4} required autoCapitalize="none" autoComplete="off" spellCheck="false"
        placeholder="Public key followed by @wss://… or @iroh:…" value={provider}
        onChange={e => change(e.target.value)} />
    </label>
    <p className="muted note">{standard ? 'Public mainnet provider from the Roux quickstart.' :
      network === 'regtest' ? 'Regtest also accepts local WebSocket connections.' :
      'Use a secure WebSocket or an Iroh URI with its HTTPS relay hint.'} Testing requests swap limits only.</p>
    <div className="provider-actions">
      <button type="button" className="secondary" disabled={!provider} onClick={testing ? cancel : test}>
        {testing ? <LoaderCircle className="spin" size={16}/> : <Radio size={16}/>}
        {testing ? 'Cancel test' : 'Test connection'}
      </button>
      <button type="button" className="secondary" disabled={!provider || testing} onClick={() => {
        setName(current?.name ?? ''); edit('name'); show(undefined);
      }}>
        {current ? <Pencil size={15}/> : <Bookmark size={16}/>} {current ? 'Rename' : 'Save provider'}
      </button>
      {current && <button type="button" className="secondary remove-provider" disabled={testing}
        aria-label="Remove provider" title="Remove provider" onClick={() => { edit('remove'); show(undefined); }}>
        <Trash2 size={16}/>
      </button>}
    </div>
    {editing && <div className="provider-edit">
      {editing === 'name' ? <label>Provider name
        <input autoFocus maxLength={48} autoComplete="off" placeholder="My provider" value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            if (e.key === 'Escape') { edit(undefined); show(undefined); }
          }}/>
      </label> : <p className="note">Remove <b>{current?.name}</b> from saved providers? This keeps your settings and backups.</p>}
      <div className="provider-actions">
        <button type="button" className="secondary" onClick={() => { edit(undefined); show(undefined); }}>Cancel</button>
        {editing === 'name' ? <button type="button" className="primary" disabled={!name.trim()} onClick={save}>Save</button>
          : <button type="button" className="primary" onClick={remove}>Remove</button>}
      </div>
    </div>}
    {feedback && <p className={feedback.error ? 'error' : 'provider-feedback note'} role={feedback.error ? 'alert' : 'status'}>
      {!feedback.error && <CheckCircle2 size={16}/>} {feedback.text}
    </p>}
    {resetUri && mainnet && !standard && <RestoreDefault restore={() => change(mainnetProvider)}/>}
  </div>;
}

export function RestoreDefault({restore, disabled}: {restore: () => void; disabled?: boolean}) {
  return <button type="button" className="restore-default" disabled={disabled} onClick={restore}>
    <RotateCcw size={15}/> Restore default
  </button>;
}
