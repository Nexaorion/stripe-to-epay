import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

const usedSteps = new Map<string, number>();

function createTotp(secretBase32: string, issuer = 'Stripe Epay Gateway', label = 'Admin'): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer,
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function verifyTotpCode(
  secretBase32: string,
  token: string,
  options?: { preventReplay?: boolean; now?: number },
): boolean {
  const clean = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;

  const now = options?.now ?? Date.now();
  const totp = createTotp(secretBase32);
  const delta = totp.validate({ token: clean, window: 1, timestamp: now });
  if (delta === null) return false;

  if (options?.preventReplay !== false) {
    const step = Math.floor(now / 1000 / 30) + delta;
    const replayKey = `${step}:${clean}`;
    if (usedSteps.has(replayKey)) return false;
    usedSteps.set(replayKey, now);
    for (const [k, ts] of usedSteps.entries()) {
      if (now - ts > 120_000) usedSteps.delete(k);
    }
  }

  return true;
}

export function generateTotpUri(secretBase32: string, issuer: string, label = 'Admin'): string {
  return createTotp(secretBase32, issuer, label).toString();
}

export async function generateTotpQrDataUrl(secretBase32: string, issuer: string): Promise<{
  uri: string;
  qrDataUrl: string;
}> {
  const uri = generateTotpUri(secretBase32, issuer);
  const qrDataUrl = await QRCode.toDataURL(uri, { width: 220, margin: 1 });
  return { uri, qrDataUrl };
}
