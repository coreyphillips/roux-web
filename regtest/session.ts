import { randomUUID } from 'node:crypto';
import type { ChannelReceipt, ChannelReview, ChannelState, TestPayment } from '../channel.js';
import { PublicError } from '../shared.js';

export interface ChannelDecisions {
  approve(review: ChannelReview): Promise<boolean>;
  submitted(): Promise<void>;
  confirmed(confirmations: number): void;
  active(payment: TestPayment): Promise<void>;
  paid(receipt: ChannelReceipt): void;
  recorded(step: string): void;
}

export type RunChannel = (steps: ChannelDecisions) => Promise<void>;

// One session owns one disposable chain. Browser reloads read this same session.
// A failed call never creates another run or repeats an earlier decision.
export function channelSession(run: RunChannel, notify: () => void) {
  let state: ChannelState = { phase: 'idle', decision: randomUUID() };
  let waiting: ((approved: boolean) => void) | undefined;
  let running: Promise<void> | undefined;
  let closing = false;

  function change(update: Partial<ChannelState>) {
    state = { ...state, ...update };
    notify();
  }

  function pause(phase: 'review' | 'pending' | 'active', expiresAtMs = Date.now() + 300_000) {
    if (closing || expiresAtMs <= Date.now()) throw new Error('Decision expired');
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => finish(false), expiresAtMs - Date.now());
      function finish(approved: boolean) {
        clearTimeout(timer);
        waiting = undefined;
        change({
          phase: !approved ? 'canceled' : phase === 'review' ? 'funding' : phase === 'pending' ? 'confirming' : 'paying',
          decision: undefined, expiresAtMs: undefined
        });
        resolve(approved);
      }
      waiting = finish;
      change({ phase, decision: randomUUID(), expiresAtMs });
    });
  }

  async function execute() {
    try {
      await run({
        approve(review) {
          if (state.phase !== 'preparing') throw new Error('Unexpected review');
          change({ review });
          return pause('review', review.expiresAtMs);
        },
        recorded(lastStep) { change({ lastStep }); },
        async submitted() {
          if (state.phase !== 'funding') throw new Error('Unexpected submission');
          change({ confirmations: 0 });
          if (!await pause('pending')) throw new Error('Mining stopped');
        },
        confirmed(confirmations) {
          if (state.phase !== 'confirming' || !Number.isSafeInteger(confirmations) || confirmations < 1) {
            throw new Error('Unexpected confirmation');
          }
          change({ confirmations });
        },
        async active(payment) {
          if (state.phase !== 'confirming' || !state.review || state.confirmations !== state.review.requiredConfs) {
            throw new Error('Channel not confirmed');
          }
          change({ payment });
          if (!await pause('active', Date.now() + 120_000)) throw new Error('Payment stopped');
        },
        paid(receipt) {
          if (state.phase !== 'paying' || !state.payment || state.payment.paymentHash !== receipt.paymentHash) {
            throw new Error('Unexpected receipt');
          }
          change({ phase: 'cleaning', receipt });
        }
      });
      if (state.phase !== 'cleaning') throw new Error('Missing receipt');
      change({ phase: 'paid' });
    } catch {
      if (state.phase === 'canceled') return;
      change({ phase: state.receipt ? 'cleanup-failed' : 'stopped', decision: undefined, expiresAtMs: undefined });
    }
  }

  return {
    snapshot: () => ({ channel: state }),
    async action(name: string, body: Record<string, unknown>) {
      if (name !== 'channel' || Object.keys(body).length !== 2 || !state.decision ||
          body.decision !== state.decision || closing || (state.expiresAtMs && state.expiresAtMs <= Date.now())) {
        throw new PublicError('Review the latest channel status.', 409);
      }
      if (body.action === 'start' && state.phase === 'idle') {
        change({ phase: 'preparing', decision: undefined });
        running = execute();
        return;
      }
      const expected = state.phase === 'review' ? 'fund' : state.phase === 'pending' ? 'mine' : 'pay';
      if (!waiting || (body.action !== expected && body.action !== 'cancel')) {
        throw new PublicError('This step is unavailable.', 409);
      }
      waiting(body.action === expected);
    },
    async close() {
      closing = true;
      waiting?.(false);
      await running;
    }
  };
}
