import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Clipboard, Globe2, LoaderCircle } from 'lucide-react';
import { Coin } from './Swap.js';

export function NetworkBadge({network}: {network: string}) {
  return <span className="pill network-badge"><Globe2 size={14} aria-hidden="true"/>{network}</span>;
}

export function DirectionPicker({reverse, toggle}: {reverse: boolean; toggle: () => void}) {
  function side(send: boolean) {
    const lightning = send === reverse;
    return <div className={'route-side ' + (lightning ? 'route-bolt' : 'route-btc')}>
      <Coin lightning={lightning}/>
      <span><small>{send ? 'You send' : 'You receive'}</small>
        <strong>{lightning ? 'Lightning' : 'On-chain'}</strong>
      </span>
    </div>;
  }
  return <div className="route" role="group" aria-label="Swap direction">
    {side(true)}
    <button type="button" className="switch" aria-label="Reverse swap direction" title="Reverse swap direction"
      onClick={toggle}><ArrowRightLeft size={19} aria-hidden="true"/></button>
    {side(false)}
  </div>;
}

type DestinationProps = {
  id: string; label: string; value: string; placeholder: string;
  onChange: (value: string) => void; hint?: string; error?: string; multiline?: boolean;
};

export function Destination({id, label, value, placeholder, onChange, hint, error, multiline}: DestinationProps) {
  const [blocked, setBlocked] = useState(false);
  const [reading, setReading] = useState(false);
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);
  function change(text: string) {
    revision.current++;
    setBlocked(false);
    onChange(text);
  }
  async function paste() {
    const version = revision.current;
    setReading(true);
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error();
      if (version === revision.current) change(text);
    } catch {
      if (version === revision.current) {
        setBlocked(true);
        document.getElementById(id)?.focus();
      }
    } finally { setReading(false); }
  }
  const common = {
    id, value, placeholder, spellCheck: false, autoComplete: 'off', autoCapitalize: 'none',
    'aria-invalid': !!error, 'aria-describedby': (error || blocked || hint) ? id + '-hint' : undefined
  };
  return <div className="swap-field">
    <label htmlFor={id}>{label}</label>
    <div className="paste-field">
      {multiline ? <textarea {...common} rows={2} onChange={e => change(e.target.value)}/> :
        <input {...common} onChange={e => change(e.target.value)} />}
      <button type="button" onClick={paste} disabled={reading} aria-label={'Paste ' + label}>
        {reading ? <LoaderCircle size={15} className="spin"/> : <Clipboard size={15}/>} Paste
      </button>
    </div>
    {(error || blocked || hint) && <p id={id + '-hint'} className={error || blocked ? 'error' : 'muted note'}
      role={error || blocked ? 'alert' : undefined}>
      {error || (blocked ? 'Clipboard unavailable. Paste directly into the field.' : hint)}
    </p>}
  </div>;
}
