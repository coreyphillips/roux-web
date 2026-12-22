import { useEffect, useState } from 'react';
import { ArrowRight, Check, CircleCheck, Link2, Zap } from 'lucide-react';
import type { ChannelState } from '../channel.js';
import { post } from './api.js';
import { OpeningBalance } from './Liquidity.js';
import { ThemePicker } from './ThemePicker.js';
import './regtest.css';

const sats = (value: number) => value.toLocaleString('en-US') + ' sats';
const stages = ['Review', 'Fund', 'Confirm', 'Pay'];
const phases: Record<ChannelState['phase'], [number, string, string]> = {
  idle: [0, 'Fund an LND channel', 'Start a private Bitcoin Core chain, a Beignet provider and a stock LND receiver. Only disposable test coins are used.'],
  preparing: [0, 'Checking the opening', 'Starting the nodes and verifying both inputs, the provider signature and your LND channel backup.'],
  review: [0, 'Review your channel', 'Roux verified both inputs, the provider signature and the pending channel against your local LND backup.'],
  funding: [1, 'Funding the channel', 'Core is reserving your coin, signing the transaction and submitting it. Do not send another payment.'],
  pending: [2, 'Waiting for confirmation', 'Bitcoin Core sees the funding transaction in its mempool. Mine on this private chain to confirm the channel.'],
  confirming: [2, 'Checking activation', 'Waiting for the confirmed output, an active link and a direct route to the provider.'],
  active: [3, 'Your channel is active', 'Send one test payment to the Beignet provider through this channel. The direct route has no routing fee.'],
  paying: [3, 'Sending the payment', 'Waiting for LND to confirm the result. Do not submit again.'],
  cleaning: [4, 'Payment verified', 'LND confirmed the payment. Shutting down the disposable nodes.'],
  'cleanup-failed': [4, 'Payment complete', 'LND confirmed the payment. Cleanup could not be verified. Do not pay again.'],
  paid: [4, 'Payment complete', 'LND confirmed a direct payment through the new channel. The disposable nodes have shut down.'],
  canceled: [0, 'Session ended', 'The next step was canceled or expired. Ending a test cannot reverse a transaction already submitted.'],
  stopped: [0, 'Test interrupted', 'The last operation could not be verified. Its result may be unknown. This session cannot submit again.']
};

export function RegtestChannel({ state, offline, refresh }: {
  state: ChannelState; offline: boolean; refresh: () => Promise<void>;
}) {
  const { phase, review, decision, payment, receipt, confirmations, expiresAtMs } = state;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [step, title, description] = phases[phase];
  useEffect(() => {
    if (!expiresAtMs) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAtMs]);
  useEffect(() => setError(''), [phase]);
  const seconds = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - now) / 1000)) : undefined;
  const buttons = {
    idle: ['start', 'Prepare channel'], review: ['fund', 'Sign and fund ' + sats(review?.walletCostSat ?? 0)],
    pending: ['mine', review?.requiredConfs === 1 ? 'Mine 1 block' : 'Mine ' + review?.requiredConfs + ' blocks'],
    active: ['pay', 'Pay ' + sats(payment?.amountSat ?? 0)]
  };
  const button = Object.hasOwn(buttons, phase) ? buttons[phase as keyof typeof buttons] : undefined;
  const disabled = busy || offline || seconds === 0;

  async function act(action: string) {
    if (disabled || !decision) return;
    setBusy(true);
    try { await post('channel', { decision, action }); }
    catch { setError('Unable to confirm that action. Check the current status before continuing.'); }
    finally { await refresh(); setBusy(false); }
  }

  return <>
    <header className="shell"><div className="bar trial-bar">
      <div className="brand"><img src="/icon.svg" width="34" height="34" alt="" />Roux</div>
      <div className="toolbar"><span className="pill">Regtest</span><ThemePicker /></div>
    </div></header>
    <main className="trial">
      <section className="card">
        {phase !== 'stopped' && phase !== 'canceled' && <ol aria-label="Channel progress">
          {stages.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
            className={index < step ? 'done' : ''}><span>{index < step ? <Check size={14}/> : index + 1}</span>{label}</li>)}
        </ol>}
        <div role="status">
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>
        {offline && <p className="error" role="alert">Server unavailable. These are the last known details.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {payment && <div className="trial-payment">
          {receipt ? <CircleCheck/> : <Zap/>}
          <span>{receipt ? 'Paid to Beignet' : 'Test invoice from Beignet'}</span><strong>{sats(payment.amountSat)}</strong>
        </div>}
        {review ? <>
          <div className="channel-plan">
            <OpeningBalance capacity={review.capacitySat} local={review.localBalanceSat} />
          </div>
          <dl>
            <dt>Channel reserve</dt><dd>{sats(review.reserveSat)}</dd>
            <dt>Miner fee</dt><dd>{sats(review.feeSat)}</dd>
            <dt>Provider fee</dt><dd>0 sats</dd>
            <dt>Wallet cost</dt><dd>{sats(review.walletCostSat)}</dd>
            {state.lastStep && <><dt>Wallet status</dt><dd>{state.lastStep}</dd></>}
            <dt>Confirmations</dt><dd>{confirmations === undefined ? review.requiredConfs + ' required' : confirmations + ' of ' + review.requiredConfs}</dd>
            {receipt && <><dt>Routing fee</dt><dd>{sats(receipt.feeSat)}</dd>
              <dt>Final local balance</dt><dd>{sats(receipt.balanceSat)}</dd></>}
          </dl>
          <details><summary>Nodes and transaction</summary>
            {Object.entries({
              'Your LND node': review.recipient, 'Provider': review.provider, 'Wallet input': review.payerPoint,
              'Funding output': review.point, 'Request ID': review.requestId, 'LND expiry height': review.expiryHeight,
              'Channel ID': payment?.channelId, 'Payment hash': payment?.paymentHash
            }).map(([label, value]) => value !== undefined && <p key={label}>{label}<code>{value}</code></p>)}
          </details>
        </> : phase === 'idle' && <div className="trial-plan">
          <div className="row"><strong>Bitcoin Core</strong><ArrowRight size={17}/><strong>Stock LND</strong></div>
          <p>Review one funding transaction, confirm it on regtest, then pay a 1,000 sat Lightning invoice.</p>
        </div>}
        {decision && button && <div className="trial-actions">
          <button type="button" className="primary" disabled={disabled} onClick={() => act(button[0])}>
            {phase === 'active' ? <Zap size={18}/> : <Link2 size={18}/>}{button[1]}
          </button>
          {seconds !== undefined && <div className="row">
            <button type="button" disabled={disabled} onClick={() => act('cancel')}>End test</button>
            <span className="muted">Decision expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
          </div>}
        </div>}
      </section>
      <footer>Local regtest only · Test balances disappear at shutdown</footer>
    </main>
  </>;
}
