import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Clock3, LoaderCircle } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { PublicError } from '../shared.js';
import { bitcoinAmount, type ExternalEngine, type ExternalSwap, type Payment } from './external.js';
import { CopyValue } from './Swap.js';
import './paymentRequest.css';

type Props = {
  engine: ExternalEngine;
  swap: ExternalSwap;
  backup: (saved: () => void) => ReactNode;
};
type Step = 'prepare' | 'checking' | 'returned' | 'confirm' | Payment;

const message = (error: unknown) => error instanceof PublicError ? error.message :
  'Could not verify the payment window. Check your wallet before trying again.';

export function PaymentRequest({ engine, swap, backup }: Props) {
  const { id, paymentSent, expiresAt } = swap;
  const reverse = swap.direction === 'reverse';
  const [saved, setSaved] = useState(false);
  const [step, setStep] = useState<Step>('prepare');
  const [error, fail] = useState('');
  const [now, setTime] = useState(Date.now);
  const revision = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const remaining = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const expired = !remaining;
  const pay = typeof step === 'object' ? step : undefined;

  // Leaving for a wallet must also invalidate a reveal still awaiting the chain.
  useEffect(() => {
    if (paymentSent || expired) return;
    const tick = () => setTime(Date.now());
    const hide = () => {
      revision.current++;
      setStep(previous => previous === 'checking' || typeof previous === 'object' ? 'returned' : previous);
    };
    const visibility = () => document.hidden ? hide() : tick();
    const timer = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', tick);
    return () => {
      revision.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', tick);
    };
  }, [engine, id, paymentSent, expired]);

  useEffect(() => {
    if (!pay || expired || paymentSent) return;
    const version = revision.current;
    let stopped = false;
    async function check() {
      try {
        await engine.payment(id);
        if (!stopped && version === revision.current) timer = setTimeout(check, 30000);
      } catch (err) {
        if (stopped || version !== revision.current) return;
        setStep('prepare');
        fail(message(err));
      }
    }
    let timer = setTimeout(check, 30000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [engine, id, pay, expired, paymentSent]);

  useEffect(() => {
    if (!paymentSent && step !== 'checking') heading.current?.focus();
  }, [step, paymentSent]);

  async function show(e: FormEvent) {
    e.preventDefault();
    if (!saved || step !== 'prepare' || document.hidden || Date.now() >= expiresAt) return;
    const version = ++revision.current;
    setStep('checking');
    fail('');
    try {
      const request = await engine.payment(id);
      if (version !== revision.current) return;
      setTime(Date.now());
      setStep(document.hidden || Date.now() >= expiresAt ? 'returned' : request);
    } catch (err) {
      if (version !== revision.current) return;
      setStep('prepare');
      fail(message(err));
    }
  }

  function confirm() {
    fail('');
    setStep('confirm');
  }

  function monitor() {
    try { engine.markPaymentSent(id); }
    catch (err) { fail(message(err)); }
    void engine.refresh().catch(() => {});
  }

  const alert = error && <p className="error" role="alert">{error}</p>;
  if (paymentSent) return alert || null;

  const title = step === 'confirm' ? 'Start monitoring?' : expired ? 'Payment window closed' :
    step === 'returned' ? 'Did you send the payment?' : pay ? (reverse ? 'Pay with Lightning' : 'Send bitcoin') :
      saved ? 'Before you pay' : 'Save your backup';

  return <section className="payment-request" aria-label="Payment instructions">
    <div className="row payment-heading">
      <h1 aria-live="polite" ref={heading} tabIndex={-1}>{title}</h1>
      {!expired && step !== 'confirm' && <span className="payment-time" role="timer">
        <Clock3 size={15}/> {Math.floor(remaining / 60)}m {String(remaining % 60).padStart(2, '0')}s left
      </span>}
    </div>
    {step === 'confirm' ? <>
      <p className="note">Only continue if your wallet shows a sent or pending payment. This permanently hides payment instructions for this swap. Roux will keep checking for funding.</p>
      <button type="button" className="primary" onClick={monitor}>Start monitoring</button>
      <button type="button" className="secondary" onClick={() => setStep('prepare')}>Go back</button>
    </> : expired ? <>
      <p role="status" className="mainnet-warning note">Do not send any funds. Keep this tab open to detect payments already in progress.</p>
      <button type="button" className="secondary" onClick={confirm}>Monitor a payment already sent</button>
    </> : step === 'returned' ? <>
      <p role="status" className="note">We hid the payment details while you were away. Check your wallet first. If the payment is pending, do not send it again.</p>
      <button type="button" className="primary" onClick={confirm}>I sent the payment</button>
      <button type="button" className="secondary" onClick={() => setStep('prepare')}>I haven’t paid</button>
    </> : pay ? <>
      <div className="payment-box">
        <strong>{(reverse ? swap.invoiceSat : swap.amountSat).toLocaleString('en-US')} sats</strong>
        {pay.uri.length <= 2000 && <QRCodeSVG className="payment-qr" title={reverse ? 'Lightning invoice QR code' : 'Bitcoin payment QR code'}
          size={260} marginSize={4} value={reverse ? pay.uri.toUpperCase() : pay.uri}/>}
        <p className="note">{reverse
          ? (pay.uri.length <= 2000 ? 'Scan or copy the invoice.' : 'Copy the invoice into your Lightning wallet.') + ' Pay once. Lightning may stay pending until Roux claims the bitcoin.'
          : 'Send the exact amount once, in one output. Add your wallet’s network fee separately.'}</p>
      </div>
      <CopyValue compactInvoice={reverse} label={reverse ? 'Lightning invoice' : 'Deposit address'} value={pay.value}/>
      {!reverse && <>
        <CopyValue label="Exact amount in BTC" value={bitcoinAmount(swap.amountSat)}/>
        <CopyValue label="Bitcoin payment request with amount" value={pay.uri}/>
      </>}
      <button type="button" className="primary" onClick={confirm}>I sent the payment</button>
    </> : step === 'checking' ? <p className="payment-check" role="status">
      <LoaderCircle size={18} className="spin"/> Checking payment window…
    </p> : <>
      {!saved && <p className="muted note">Save the encrypted file before paying. Keep the provider URI and network with it, and store your passphrase separately.</p>}
      <div className={saved ? '' : 'first-backup'}>{backup(() => setSaved(true))}</div>
      {saved && <form className="browser-connections setup" onSubmit={show}>
        <label className="browser-consent"><input type="checkbox" required/>I saved my backup and have not sent this payment.</label>
        <button className="primary">{reverse ? 'Show Lightning invoice' : 'Show deposit address'}<ArrowRight size={16}/></button>
      </form>}
      <button type="button" className="text-link" onClick={confirm}>Monitor a payment already sent</button>
    </>}
    {alert}
  </section>;
}
