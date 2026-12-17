import { sha256hex } from '../hash.ts';

const ITERATIONS = 310_000;
const enc = new TextEncoder();

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** `pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>`, with a fresh per-employee salt. */
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${ITERATIONS}$${b64(salt)}$${b64(await pbkdf2(pin, salt, ITERATIONS))}`;
}

/**
 * Verifies a PIN against a stored hash. Legacy unsalted `sha256(workspace:pin)` hashes still verify
 * and report `upgrade: true` so the caller can rewrite them. A null `stored` burns the same work, so
 * an unknown employee costs the same time as a wrong PIN.
 */
export async function verifyPin(pin: string, stored: string | null, workspaceId: string): Promise<{ ok: boolean; upgrade: boolean }> {
  if (stored?.startsWith('pbkdf2-sha256$')) {
    const [, iter, salt, hash] = stored.split('$');
    const got = await pbkdf2(pin, unb64(salt), Number(iter));
    return { ok: sameBytes(got, unb64(hash)), upgrade: Number(iter) < ITERATIONS };
  }
  if (stored && /^[0-9a-f]{64}$/.test(stored)) {
    await pbkdf2(pin, new Uint8Array(16), ITERATIONS);
    const ok = sameBytes(enc.encode(await sha256hex(`${workspaceId}:${pin}`)), enc.encode(stored));
    return { ok, upgrade: ok };
  }
  await pbkdf2(pin, new Uint8Array(16), ITERATIONS);
  return { ok: false, upgrade: false };
}
