
export type Kdf = { alg: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string; v: 1 };
export type Sealed = { iv: string; ct: string };

const enc = new TextEncoder();
const dec = new TextDecoder();
export const KDF_ITERATIONS = 600_000;
const VERIFIER_TEXT = 'idea-vault:passphrase-ok';

export function b64(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function newKdf(): Kdf {
  return { alg: 'PBKDF2', hash: 'SHA-256', iterations: KDF_ITERATIONS, salt: b64(randomBytes(16)), v: 1 };
}

export async function deriveKey(passphrase: string, kdf: Kdf): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: kdf.hash, iterations: kdf.iterations, salt: unb64(kdf.salt) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function sealBytes(key: CryptoKey, data: Uint8Array<ArrayBuffer>, aad: string): Promise<{ iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer }> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, data);
  return { iv, ct };
}

export async function openBytes(key: CryptoKey, iv: Uint8Array<ArrayBuffer>, ct: ArrayBuffer | Uint8Array<ArrayBuffer>, aad: string): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, ct);
}

export async function seal(key: CryptoKey, value: unknown, aad: string): Promise<Sealed> {
  const { iv, ct } = await sealBytes(key, enc.encode(JSON.stringify(value)), aad);
  return { iv: b64(iv), ct: b64(ct) };
}

export async function open<T>(key: CryptoKey, sealed: Sealed, aad: string): Promise<T> {
  const pt = await openBytes(key, unb64(sealed.iv), unb64(sealed.ct), aad);
  return JSON.parse(dec.decode(pt)) as T;
}

export async function makeVerifier(key: CryptoKey): Promise<Sealed> {
  return seal(key, VERIFIER_TEXT, 'verifier');
}

export async function checkVerifier(key: CryptoKey, v: Sealed): Promise<boolean> {
  try {
    return (await open<string>(key, v, 'verifier')) === VERIFIER_TEXT;
  } catch {
    return false;
  }
}

export function newConnectorKey(): string {
  const u = randomBytes(32);
  return 'iv_' + b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function sha256Hex(s: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

import { WORDS } from './words';

export function tidyPassphrase(p: string): string {
  return p
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u00B4\u0060]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212\u2043\uFE58\uFE63\uFF0D]/g, '-')
    .replace(/[\u2026]/g, '...')
    .replace(/[\s\u00A0\u200B-\u200D\u2060\uFEFF]+/g, ' ')
    .trim();
}

export function passphraseVariants(p: string): string[] {
  const t = tidyPassphrase(p);
  const out = [p, t, t.charAt(0).toLowerCase() + t.slice(1), t.toLowerCase()];
  return out.filter((x, i) => x && out.indexOf(x) === i);
}

export function suggestPassphrase(n = 6): string {
  const out: string[] = [];
  const r = new Uint32Array(n);
  crypto.getRandomValues(r);
  for (let i = 0; i < n; i++) out.push(WORDS[r[i] % WORDS.length]);
  return out.join(' ');
}

export function passphraseBits(p: string): number {
  if (!p) return 0;
  const words = p.trim().split(/\s+/);
  if (words.length >= 4 && words.every((w) => WORDS.includes(w.toLowerCase()))) return Math.round(words.length * Math.log2(WORDS.length));
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/[0-9]/.test(p)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(p)) pool += 20;
  return Math.round(p.length * Math.log2(Math.max(pool, 2)) * 0.6);
}
