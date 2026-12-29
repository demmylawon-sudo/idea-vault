import { b64, openBytes, sealBytes, unb64 } from './crypto';
import { supabase } from './supabase';
import type { ImageRef } from './types';

export const BUCKET = 'vault-files';

async function shrink(file: File, max = 1600): Promise<{ bytes: Uint8Array<ArrayBuffer>; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that photo'))), 'image/jpeg', 0.82));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h };
}

// Photos are shrunk, encrypted on the phone, then uploaded as opaque bytes.
export async function uploadImage(key: CryptoKey | null, vaultId: string, file: File): Promise<ImageRef> {
  const { bytes, w, h } = await shrink(file);
  const path = `${vaultId}/${crypto.randomUUID()}`;
  let body: Uint8Array<ArrayBuffer> | ArrayBuffer = bytes;
  let iv = '';
  if (key) {
    const sealed = await sealBytes(key, bytes, `files:${path}`);
    body = sealed.ct;
    iv = b64(sealed.iv);
  }
  const { error } = await supabase.storage.from(BUCKET).upload(path, new Blob([body], { type: 'application/octet-stream' }), {
    contentType: 'application/octet-stream',
    upsert: false,
  });
  if (error) throw error;
  return { path, w, h, iv };
}

const cache = new Map<string, Promise<string>>();

export function imageUrl(key: CryptoKey | null, ref: ImageRef): Promise<string> {
  const hit = cache.get(ref.path);
  if (hit) return hit;
  const p = (async () => {
    const { data, error } = await supabase.storage.from(BUCKET).download(ref.path);
    if (error || !data) throw error || new Error('missing');
    const buf = await data.arrayBuffer();
    const plain = ref.iv && key ? await openBytes(key, unb64(ref.iv), buf, `files:${ref.path}`) : buf;
    return URL.createObjectURL(new Blob([plain], { type: 'image/jpeg' }));
  })();
  cache.set(ref.path, p);
  p.catch(() => cache.delete(ref.path));
  return p;
}

export async function removeImage(ref: ImageRef) {
  await supabase.storage.from(BUCKET).remove([ref.path]);
  cache.delete(ref.path);
}
