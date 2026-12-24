import { useSyncExternalStore } from 'react';
import { alerts, awake } from './alerts.js';

function Option({ source, label }: { source: typeof alerts | typeof awake; label: string }) {
  const { on, problem } = useSyncExternalStore(source.subscribe, source.get, source.get);
  if (!source.available) return null;
  return <>
    <label className="reminder"><input type="checkbox" checked={on} onChange={e => void source.turn(e.target.checked)}/>{label}</label>
    {problem && <p className="error" role="alert">{problem}</p>}
  </>;
}

// Shown while an open swap needs this browser. Both choices are optional.
export function Reminders({ monitors = true }: { monitors?: boolean }) {
  if (!alerts.available && !(monitors && awake.available)) return null;
  return <div className="reminders" role="group" aria-label="Reminders">
    <Option source={alerts} label="Notify me when a swap finishes or needs me"/>
    {monitors && <Option source={awake} label="Keep the screen awake while this tab is visible"/>}
  </div>;
}
