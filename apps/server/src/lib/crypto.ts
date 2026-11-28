import crypto from 'node:crypto';
import { getEnv } from '../env.js';

function getKeyBuffer(hexKey?: string): Buffer {
  return Buffer.from(hexKey ?? getEnv().appEncryptionKey, 'hex');
}

export function encryptSecret(plaintext: string, hexKey?: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKeyBuffer(hexKey), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string, hexKey?: string): string {
  const [ivStr, tagStr, dataStr] = payload.split('.');
  if (!ivStr || !tagStr || !dataStr) {
    throw new Error('Invalid encrypted payload format');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getKeyBuffer(hexKey),
    Buffer.from(ivStr, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagStr, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataStr, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomHex(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function randomLetters(length = 8): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}

export function generateTradeNo(prefix = ''): string {
  const now = new Date();
  const stamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
    String(now.getUTCHours()).padStart(2, '0'),
    String(now.getUTCMinutes()).padStart(2, '0'),
    String(now.getUTCSeconds()).padStart(2, '0'),
  ].join('');
  const rand = crypto.randomInt(100000, 999999);
  return `${prefix}${stamp}${rand}`;
}

export function maskSecret(value: string | undefined | null): string {
  if (!value) return '';
  if (value.length <= 10) return '••••••••';
  return `${value.slice(0, 7)}••••••${value.slice(-4)}`;
}
