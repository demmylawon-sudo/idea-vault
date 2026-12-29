import { describe, expect, it, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';

vi.mock('../src/lib/supabase', () => ({ configured: false, supabase: {} }));
const { stickersFromZip } = await import('../src/lib/files');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(entries: { name: string; data: Uint8Array; deflate?: boolean }[]): Blob {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const body = e.deflate ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, e.deflate ? 8 : 0, true);
    local.setUint32(14, crc32(e.data), true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(10, e.deflate ? 8 : 0, true);
    cd.setUint32(16, crc32(e.data), true);
    cd.setUint32(20, body.length, true);
    cd.setUint32(24, e.data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, body);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)].map((p) => p.slice()), { type: 'application/zip' });
}

describe('WhatsApp chat export import', () => {
  it('pulls out the stickers and leaves the chat text and photos behind', async () => {
    const webp = new Uint8Array(4000).map((_, i) => (i * 7) % 251);
    const z = zip([
      { name: '_chat.txt', data: new TextEncoder().encode('[29/12/2026, 10:00:00] Lawon: <attached: 00000012-STICKER-2026-12-29-10-00-00.webp>'), deflate: true },
      { name: '00000012-STICKER-2026-12-29-10-00-00.webp', data: webp, deflate: true },
      { name: 'STK-20261229-WA0003.webp', data: webp.slice(0, 1000) },
      { name: '00000014-PHOTO-2026-12-29-10-01-00.jpg', data: new Uint8Array([255, 216, 255]) },
      { name: '__MACOSX/._00000012-STICKER.webp', data: new Uint8Array([1, 2]) },
    ]);
    let seen = 0;
    const { files, skipped } = await stickersFromZip(z, (n) => (seen = n));
    expect(files.map((f) => f.name)).toEqual(['00000012-STICKER-2026-12-29-10-00-00.webp', 'STK-20261229-WA0003.webp']);
    expect(files.every((f) => f.blob.type === 'image/webp')).toBe(true);
    expect(new Uint8Array(await files[0].blob.arrayBuffer())).toEqual(webp);
    expect(new Uint8Array(await files[1].blob.arrayBuffer())).toEqual(webp.slice(0, 1000));
    expect(seen).toBe(2);
    expect(skipped).toBeGreaterThanOrEqual(0);
  });

  it('says plainly when the file is not a zip', async () => {
    await expect(stickersFromZip(new Blob([new Uint8Array(100)]))).rejects.toThrow();
  });
});
