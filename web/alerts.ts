import type { Swap } from '../shared.js';
import { refundable, terminal, title, urgent } from './status.js';

type Seen = Map<string, { status: string; since: number; told: boolean }>;

const finished = (swap: Swap) => terminal.includes(swap.state);

// A brief connection loss also reads as "Needs attention". Wait before interrupting for it.
const patience = 5 * 60_000;

// Swaps that finished or now need the user, each reported once per status. The
// first sight of a swap is never news, such as after a reload or an unlock.
export function news(seen: Seen, swaps: Swap[], now: number) {
  const ready: { id: string; status: string }[] = [];
  for (const swap of swaps) {
    const { id } = swap;
    const status = title(swap);
    const last = seen.get(id);
    if (last?.status !== status) seen.set(id, { status, since: now, told: !last });
    const current = seen.get(id)!;
    const done = finished(swap);
    if (current.told || !(done || urgent(swap))) continue;
    if (!done && !refundable(swap) && now - current.since < patience) continue;
    current.told = true;
    ready.push({ id, status });
  }
  return ready;
}

type Choice = { on: boolean; problem?: string };

function choice(initial: Choice) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: Choice) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}

const alertsKey = 'roux:alerts';
const web = typeof window !== 'undefined' && window.isSecureContext;
// Chrome on Android only shows notifications from a service worker, which Roux does not install.
const canAlert = web && 'Notification' in window && !/Android/i.test(navigator.userAgent);
const canWake = web && 'wakeLock' in navigator;

function remembered() {
  // Other sites on a shared origin can hold the browser permission. Require a choice made here too.
  try { return canAlert && Notification.permission === 'granted' && localStorage.getItem(alertsKey) === 'on'; }
  catch { return false; }
}

export const alerts = {
  available: canAlert,
  ...choice({ on: remembered() }),
  async turn(on: boolean) {
    const allowed = !on || await Notification.requestPermission() === 'granted';
    alerts.set(allowed ? { on } : { on: false, problem: 'Notifications are blocked. Allow them for this site in your browser settings.' });
    try { localStorage.setItem(alertsKey, alerts.get().on ? 'on' : 'off'); }
    catch { /* Keep the choice for this tab even if persistence is blocked. */ }
  }
};

const seen: Seen = new Map();

export function follow(swaps: Swap[]) {
  if (swaps.every(finished)) void awake.turn(false);
  // Track every change, even while alerts are off or the user is already looking.
  const ready = news(seen, swaps, Date.now());
  if (!alerts.get().on || (!document.hidden && document.hasFocus())) return;
  for (const { id, status } of ready) {
    try {
      // Lock screens can show this text. Leave out amounts, addresses and the network.
      const note = new Notification('Roux: ' + status, { body: 'Open Roux to check your swap.', tag: 'roux-' + id });
      note.onclick = () => {
        window.focus();
        location.hash = 'swap/' + id;
        note.close();
      };
    } catch { /* The tab title still shows the status. */ }
  }
}

let lock: WakeLockSentinel | undefined;
let asking = false;

// Browsers drop the lock whenever the tab is hidden, so ask again on return.
async function hold() {
  if (!awake.get().on || lock || asking || document.hidden) return;
  asking = true;
  try {
    const next = await navigator.wakeLock.request('screen');
    if (!awake.get().on) return void next.release();
    lock = next;
    next.addEventListener('release', () => { if (lock === next) lock = undefined; });
  } catch {
    if (!document.hidden) awake.set({ on: false, problem: 'This device did not allow it. Check its battery saver and screen settings.' });
  } finally { asking = false; }
}

export const awake = {
  available: canWake,
  ...choice({ on: false }),
  async turn(on: boolean) {
    if (on === awake.get().on) return;
    awake.set({ on });
    if (on) return hold();
    await lock?.release();
  }
};

if (canWake) document.addEventListener('visibilitychange', () => void hold());
