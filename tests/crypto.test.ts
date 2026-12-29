import { describe, expect, it } from 'vitest';
import { checkVerifier, deriveKey, makeVerifier, newConnectorKey, newKdf, open, seal, sha256Hex, suggestPassphrase, passphraseBits } from '../src/lib/crypto';

describe('vault crypto', () => {
  it('round trips and binds each record to its row', async () => {
    const kdf = newKdf();
    const key = await deriveKey('correct horse battery staple', kdf);
    const box = await seal(key, { title: 'Longday', notes: 'yearly planner' }, 'entries:abc');
    expect(box.ct).not.toContain('Longday');
    expect(await open(key, box, 'entries:abc')).toEqual({ title: 'Longday', notes: 'yearly planner' });
    await expect(open(key, box, 'entries:other')).rejects.toBeTruthy();
  }, 30000);

  it('checks the passphrase with the verifier', async () => {
    const kdf = newKdf();
    const good = await deriveKey('right one', kdf);
    const bad = await deriveKey('wrong one', kdf);
    const v = await makeVerifier(good);
    expect(await checkVerifier(good, v)).toBe(true);
    expect(await checkVerifier(bad, v)).toBe(false);
  }, 30000);

  it('makes strong keys and passphrases', async () => {
    const k = newConnectorKey();
    expect(k.startsWith('iv_')).toBe(true);
    expect(k.length).toBeGreaterThan(40);
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const p = suggestPassphrase(6);
    expect(p.split(' ').length).toBe(6);
    expect(passphraseBits(p)).toBeGreaterThan(45);
  });
});
