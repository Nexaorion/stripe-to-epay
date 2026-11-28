import * as OTPAuth from 'otpauth';
import { describe, expect, it } from 'vitest';
import { verifyTotpCode } from './totp.js';

describe('totp', () => {
  it('verifies valid 6-digit TOTP code and prevents same-step replay', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const fixedNow = 1_760_000_000_000;
    const totp = new OTPAuth.TOTP({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });
    const code = totp.generate({ timestamp: fixedNow });

    expect(verifyTotpCode(secret, code, { now: fixedNow })).toBe(true);
    expect(verifyTotpCode(secret, code, { now: fixedNow })).toBe(false);
    expect(verifyTotpCode(secret, '000000', { now: fixedNow })).toBe(false);
  });
});
