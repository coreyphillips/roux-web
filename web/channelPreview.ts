// Match the two-input Beignet regtest example. These assumptions are local
// to the demo and never enter a live quote or payment.
const minerFee = 1_000;
const commitmentCost = 284 + 2 * 330;

export const sampleRecipient = '03d54507eb36534b2740991ec6acca63636b95506063f16f650d11c87b43bdb737';

function nodeId(input: string) {
  const match = /^(0[23][a-f0-9]{64})(?:@(\[[a-f0-9:.]+\]|[a-z0-9.-]+):([0-9]{1,5}))?$/i.exec(input.trim());
  if (!match) return;
  if (match[2]) {
    if (Number(match[3]) < 1 || Number(match[3]) > 65535) return;
    try {
      // Parse locally. The demo never dials the host or saves it.
      const host = new URL('http://' + match[2]).hostname;
      if (!host.startsWith('[')) {
        const labels = host.replace(/\.$/, '').split('.');
        if (host.length > 254 || labels.some(label =>
          !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return;
      }
    } catch { return; }
  }
  return match[1].toLowerCase();
}

export function channelPreview(recipient: string, balance: string, provider: string) {
  const id = nodeId(recipient);
  if (!id) return { error: 'Enter a 66-character node ID or a node URI with a host and port.' } as const;
  if (![balance, provider].every(value => /^\d+$/.test(value) && Number(value) > 0)) {
    return { error: 'Enter both contributions in positive whole sats.' } as const;
  }
  const local = Number(balance);
  const contribution = Number(provider);
  const capacity = local + contribution;
  if (capacity >= 2 ** 24) return { error: 'Keep demo capacity below 16,777,216 sats.' } as const;
  const reserve = Math.max(354, Math.floor(capacity / 100));
  if (local <= reserve) return { error: 'Increase the starting balance above the demo reserve.' } as const;
  if (contribution <= reserve + commitmentCost) {
    return { error: 'Increase the provider contribution to cover the demo reserve and commitment costs.' } as const;
  }
  if (capacity < 20_000) return { error: 'Use at least 20,000 sats of capacity for the default LND minimum.' } as const;
  return { id, local, contribution, capacity, reserve, commitmentCost, minerFee, total: local + minerFee } as const;
}
