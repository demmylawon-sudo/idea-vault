import { b64, openBytes, sealBytes, unb64 } from './crypto';
import { BUCKET } from './images';
import { supabase } from './supabase';
import type { Attachment } from './types';

export const MAX_FILE_MB = 25;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
export const MAX_VOICE_SECS = 10 * 60;

export type Draft = { blob: Blob; name: string; type: string; kind: Attachment['kind']; w?: number; h?: number; secs?: number };

async function shrinkPhoto(file: Blob, max = 2048): Promise<{ blob: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not read that photo'))), 'image/jpeg', 0.85));
  return { blob, w, h };
}

const baseName = (n: string) => n.replace(/\.[^.]+$/, '') || 'photo';

export async function draftFrom(file: File, asPhoto: boolean): Promise<Draft> {
  const name = (file.name || 'file').slice(0, 120);
  const type = file.type || 'application/octet-stream';
  if (asPhoto && type.startsWith('image/') && type !== 'image/gif' && type !== 'image/svg+xml') {
    try {
      const { blob, w, h } = await shrinkPhoto(file);
      return { blob, name: `${baseName(name)}.jpg`, type: 'image/jpeg', kind: 'image', w, h };
    } catch {
    }
  }
  if (file.size > MAX_FILE_BYTES) throw new Error(`${name} is bigger than ${MAX_FILE_MB} MB.`);
  const kind: Attachment['kind'] = type.startsWith('image/') && type !== 'image/svg+xml' ? 'image' : type.startsWith('audio/') ? 'audio' : 'file';
  return { blob: file, name, type, kind };
}

export async function uploadDraft(key: CryptoKey, vaultId: string, d: Draft): Promise<Attachment> {
  if (d.blob.size > MAX_FILE_BYTES) throw new Error(`${d.name} is bigger than ${MAX_FILE_MB} MB.`);
  const path = `${vaultId}/${crypto.randomUUID()}`;
  const sealed = await sealBytes(key, new Uint8Array(await d.blob.arrayBuffer()), `files:${path}`);
  const { error } = await supabase.storage.from(BUCKET).upload(path, new Blob([sealed.ct], { type: 'application/octet-stream' }), {
    contentType: 'application/octet-stream',
    upsert: false,
  });
  if (error) throw error;
  return {
    path,
    iv: b64(sealed.iv),
    name: d.name,
    type: d.type,
    size: d.blob.size,
    kind: d.kind,
    ...(d.w ? { w: d.w, h: d.h } : {}),
    ...(d.secs !== undefined ? { secs: d.secs } : {}),
  };
}

const cache = new Map<string, Promise<Blob>>();

export function attachmentBlob(key: CryptoKey, a: Attachment): Promise<Blob> {
  const hit = cache.get(a.path);
  if (hit) return hit;
  const p = (async () => {
    const { data, error } = await supabase.storage.from(BUCKET).download(a.path);
    if (error || !data) throw error || new Error('missing');
    const plain = await openBytes(key, unb64(a.iv), await data.arrayBuffer(), `files:${a.path}`);
    return new Blob([plain], { type: a.type || 'application/octet-stream' });
  })();
  cache.set(a.path, p);
  p.catch(() => cache.delete(a.path));
  return p;
}

export async function removeFiles(paths: string[]) {
  if (!paths.length) return;
  await supabase.storage.from(BUCKET).remove(paths);
  paths.forEach((p) => cache.delete(p));
}

export async function moveSealed(oldKey: CryptoKey, newKey: CryptoKey, vaultId: string, path: string, iv: string, what: string): Promise<{ path: string; iv: string }> {
  const got = await supabase.storage.from(BUCKET).download(path);
  if (got.error || !got.data) throw new Error(`${what} could not be read, so nothing was changed.`);
  let plain: ArrayBuffer;
  try {
    plain = await openBytes(oldKey, unb64(iv), await got.data.arrayBuffer(), `files:${path}`);
  } catch {
    throw new Error(`${what} could not be unlocked with the current passphrase, so nothing was changed.`);
  }
  const next = `${vaultId}/${crypto.randomUUID()}`;
  const sealed = await sealBytes(newKey, new Uint8Array(plain), `files:${next}`);
  const put = await supabase.storage.from(BUCKET).upload(next, new Blob([sealed.ct], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream', upsert: false });
  if (put.error) throw put.error;
  return { path: next, iv: b64(sealed.iv) };
}

export function fileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function voiceMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const t of ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return '';
}

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

export function preview(files: Attachment[] | undefined): string {
  if (!files?.length) return '';
  const a = files[0];
  const label = a.kind === 'image' ? 'Photo' : a.kind === 'audio' ? 'Voice note' : a.name;
  return files.length > 1 ? `${label} and ${files.length - 1} more` : label;
}

export const MAX_STICKER_BYTES = 3 * 1024 * 1024;

export async function draftSticker(file: Blob, name = 'sticker'): Promise<Draft> {
  const type = file.type || 'image/png';
  if (!type.startsWith('image/') || type === 'image/svg+xml') throw new Error('Stickers need to be a picture, like PNG, WebP or GIF.');
  const animated = type === 'image/gif' || type === 'image/webp' || type === 'image/apng';
  if (animated) {
    if (file.size > MAX_STICKER_BYTES) throw new Error('That sticker is bigger than 3 MB.');
    return { blob: file, name, type, kind: 'image' };
  }
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error("That picture couldn't be read.");
  });
  const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= MAX_STICKER_BYTES && (type === 'image/png' || type === 'image/jpeg')) {
    bmp.close?.();
    return { blob: file, name, type, kind: 'image', w: bmp.width, h: bmp.height };
  }
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("That picture couldn't be read."))), 'image/png'));
  if (blob.size > MAX_STICKER_BYTES) throw new Error('That sticker is bigger than 3 MB.');
  return { blob, name, type: 'image/png', kind: 'image', w, h };
}

export async function clipboardImage(): Promise<Blob | null> {
  if (!navigator.clipboard?.read) return null;
  const items = await navigator.clipboard.read();
  for (const it of items) {
    const t = it.types.find((x) => x.startsWith('image/'));
    if (t) return it.getType(t);
  }
  return null;
}

export async function avatarDraft(file: Blob): Promise<Draft> {
  if (!(file.type || 'image/').startsWith('image/')) throw new Error('Pick a photo for your picture.');
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error("That photo couldn't be read.");
  });
  const side = Math.min(bmp.width, bmp.height);
  const size = Math.min(512, side);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  canvas.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  bmp.close?.();
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("That photo couldn't be read."))), 'image/jpeg', 0.85));
  return { blob, name: 'picture.jpg', type: 'image/jpeg', kind: 'image', w: size, h: size };
}

export async function bytesHash(b: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()));
  return Array.from(d.slice(0, 16), (x) => x.toString(16).padStart(2, '0')).join('');
}

const STICKER_EXT: Record<string, string> = { webp: 'image/webp', png: 'image/png', gif: 'image/gif' };

export const MAX_IMPORT = 200;

export async function stickersFromZip(file: Blob, onFound: (n: number) => void = () => {}): Promise<{ files: { name: string; blob: Blob }[]; skipped: number }> {
  const u16 = (v: DataView, o: number) => v.getUint16(o, true);
  const u32 = (v: DataView, o: number) => v.getUint32(o, true);
  const tailLen = Math.min(file.size, 65557);
  const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("That file isn't a zip that can be opened here.");
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOff = u32(tail, eocd + 16);
  if (cdOff === 0xffffffff || count === 0xffff) throw new Error('That export is too big to open here. Export a smaller chat with just the stickers.');
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const found: { name: string; type: string; method: number; comp: number; size: number; at: number }[] = [];
  let skipped = 0;
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const method = u16(cd, p + 10);
    const comp = u32(cd, p + 20);
    const size = u32(cd, p + 24);
    const nl = u16(cd, p + 28);
    const el = u16(cd, p + 30);
    const cl = u16(cd, p + 32);
    const at = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    p += 46 + nl + el + cl;
    const base = name.split('/').pop() || '';
    const ext = base.split('.').pop()?.toLowerCase() || '';
    if (name.startsWith('__MACOSX') || base.startsWith('.') || !STICKER_EXT[ext]) continue;
    if (ext !== 'webp' && !/sticker|stk-/i.test(base)) continue;
    if (size > MAX_STICKER_BYTES || (method !== 0 && method !== 8)) {
      skipped++;
      continue;
    }
    found.push({ name: base, type: STICKER_EXT[ext], method, comp, size, at });
  }
  if (found.length > MAX_IMPORT) skipped += found.length - MAX_IMPORT;
  const out: { name: string; blob: Blob }[] = [];
  for (const f of found.slice(0, MAX_IMPORT)) {
    try {
      const lh = new DataView(await file.slice(f.at, f.at + 30).arrayBuffer());
      if (u32(lh, 0) !== 0x04034b50) throw new Error();
      const start = f.at + 30 + u16(lh, 26) + u16(lh, 28);
      const raw = file.slice(start, start + f.comp);
      const blob = f.method === 0 ? raw : await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      out.push({ name: f.name, blob: new Blob([blob], { type: f.type }) });
      onFound(out.length);
    } catch {
      skipped++;
    }
  }
  return { files: out, skipped };
}
