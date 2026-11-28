import crypto from 'node:crypto';

export function buildEpaySignString(params: Record<string, string | number | undefined | null>): string {
  return Object.keys(params)
    .filter((k) => k !== 'sign' && k !== 'sign_type')
    .filter((k) => {
      const v = params[k];
      return v !== undefined && v !== null && String(v) !== '';
    })
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

export function signEpayMd5(
  params: Record<string, string | number | undefined | null>,
  md5Key: string,
): string {
  const base = buildEpaySignString(params);
  return crypto.createHash('md5').update(`${base}${md5Key}`).digest('hex').toLowerCase();
}

export function verifyEpayMd5(
  params: Record<string, string | number | undefined | null>,
  md5Key: string,
  receivedSign: string | undefined | null,
): boolean {
  if (!receivedSign) return false;
  const expected = signEpayMd5(params, md5Key);
  const actual = receivedSign.trim().toLowerCase();
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

export function normalizePem(key: string, kind: 'PUBLIC' | 'PRIVATE'): string {
  const trimmed = key.trim();
  if (trimmed.includes('-----BEGIN')) return trimmed;
  const stripped = trimmed.replace(/\s+/g, '');
  const wrapped = stripped.match(/.{1,64}/g)?.join('\n') ?? stripped;
  const header = kind === 'PUBLIC' ? 'PUBLIC KEY' : 'PRIVATE KEY';
  return `-----BEGIN ${header}-----\n${wrapped}\n-----END ${header}-----`;
}

export function generateRsaKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

export function signEpayRsa2(
  params: Record<string, string | number | undefined | null>,
  privateKeyPem: string,
): string {
  const base = buildEpaySignString(params);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(base, 'utf8');
  signer.end();
  return signer.sign(normalizePem(privateKeyPem, 'PRIVATE'), 'base64');
}

export function verifyEpayRsa2(
  params: Record<string, string | number | undefined | null>,
  publicKeyPem: string,
  receivedSign: string | undefined | null,
): boolean {
  if (!receivedSign || !publicKeyPem) return false;
  try {
    const base = buildEpaySignString(params);
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(base, 'utf8');
    verifier.end();
    return verifier.verify(normalizePem(publicKeyPem, 'PUBLIC'), receivedSign.trim(), 'base64');
  } catch {
    return false;
  }
}

export function isTimestampFresh(timestamp: string | number | undefined, toleranceSeconds = 300): boolean {
  if (timestamp === undefined || timestamp === null || timestamp === '') return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return Math.abs(nowSec - ts) <= toleranceSeconds;
}
