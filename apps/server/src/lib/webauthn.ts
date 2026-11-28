import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { getEnv } from '../env.js';

interface StoredChallenge {
  challenge: string;
  expiresAt: number;
}

const challengeStore = new Map<string, StoredChallenge>();

function pruneChallenges() {
  const now = Date.now();
  for (const [key, entry] of challengeStore.entries()) {
    if (entry.expiresAt < now) challengeStore.delete(key);
  }
}

export function saveChallenge(id: string, challenge: string, ttlMs = 5 * 60_000) {
  pruneChallenges();
  challengeStore.set(id, { challenge, expiresAt: Date.now() + ttlMs });
}

export function consumeChallenge(id: string): string | null {
  pruneChallenges();
  const entry = challengeStore.get(id);
  challengeStore.delete(id);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry.challenge;
}

export async function createPasskeyRegistrationOptions(
  existingCredentialIds: string[],
  rpNameOverride?: string,
) {
  const env = getEnv();
  return generateRegistrationOptions({
    rpName: rpNameOverride || env.rpName,
    rpID: env.rpId,
    userName: 'admin',
    userDisplayName: 'Administrator',
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
    excludeCredentials: existingCredentialIds.map((id) => ({ id })),
  });
}

export async function verifyPasskeyRegistration(
  response: RegistrationResponseJSON,
  expectedChallenge: string,
) {
  const env = getEnv();
  return verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: env.rpOrigin,
    expectedRPID: env.rpId,
    requireUserVerification: false,
  });
}

export async function createPasskeyAuthOptions(
  passkeys: Array<{ credentialId: string; transports: string[] }>,
) {
  const env = getEnv();
  return generateAuthenticationOptions({
    rpID: env.rpId,
    userVerification: 'preferred',
    allowCredentials: passkeys.map((pk) => ({
      id: pk.credentialId,
      transports: pk.transports as AuthenticatorTransport[],
    })),
  });
}

export async function verifyPasskeyAuth(
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  credential: { credentialId: string; publicKey: string; counter: number; transports: string[] },
) {
  const env = getEnv();
  return verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: env.rpOrigin,
    expectedRPID: env.rpId,
    requireUserVerification: false,
    credential: {
      id: credential.credentialId,
      publicKey: Buffer.from(credential.publicKey, 'base64url'),
      counter: credential.counter,
      transports: credential.transports as AuthenticatorTransport[],
    },
  });
}
