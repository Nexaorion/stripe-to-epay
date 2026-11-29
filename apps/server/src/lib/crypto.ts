import crypto from 'node:crypto';
import { getEnv } from '../env.js';

function keyIdForBuffer(keyBuf: Buffer): string {
  return crypto.createHash('sha256').update(keyBuf).digest('hex').slice(0, 8);
}

function getKeyBuffer(hexKey?: string): Buffer {
  return Buffer.from(hexKey ?? getEnv().appEncryptionKey, 'hex');
}

function decryptWithKeyBuffer(ivStr: string, tagStr: string, dataStr: string, keyBuf: Buffer): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(ivStr, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagStr, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataStr, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function encryptSecret(plaintext: string, hexKey?: string): string {
  const keyBuf = getKeyBuffer(hexKey);
  const keyId = keyIdForBuffer(keyBuf);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${keyId}.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload: string, hexKey?: string): string {
  let targetKeyId: string | null = null;
  let ivStr: string | undefined;
  let tagStr: string | undefined;
  let dataStr: string | undefined;

  if (payload.startsWith('v2:')) {
    const parts = payload.slice(3).split('.');
    if (parts.length !== 4 || !parts[0] || !parts[1] || !parts[2] || !parts[3]) {
      throw new Error('Invalid encrypted payload format');
    }
    [targetKeyId, ivStr, tagStr, dataStr] = parts;
  } else {
    const parts = payload.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      throw new Error('Invalid encrypted payload format');
    }
    [ivStr, tagStr, dataStr] = parts;
  }

  if (!ivStr || !tagStr || !dataStr) {
    throw new Error('Invalid encrypted payload format');
  }

  if (hexKey) {
    return decryptWithKeyBuffer(ivStr, tagStr, dataStr, getKeyBuffer(hexKey));
  }

  const keyring = getEnv().encryptionKeyring;
  const ordered = targetKeyId
    ? [...keyring.filter((k) => k.id === targetKeyId), ...keyring.filter((k) => k.id !== targetKeyId)]
    : keyring;

  let lastErr: unknown;
  for (const entry of ordered) {
    try {
      return decryptWithKeyBuffer(ivStr, tagStr, dataStr, Buffer.from(entry.keyHex, 'hex'));
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to decrypt secret payload');
}

export function needsReEncryption(payload: string): boolean {
  if (!payload.startsWith('v2:')) return true;
  const currentId = getEnv().encryptionKeyring[0]?.id;
  const payloadKeyId = payload.slice(3).split('.')[0];
  return !currentId || payloadKeyId !== currentId;
}

export function hmacSha256Hex(secretHex: string, message: string): string {
  return crypto.createHmac('sha256', Buffer.from(secretHex, 'hex')).update(message).digest('hex');
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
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
