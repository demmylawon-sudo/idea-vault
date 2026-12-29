import { useEffect, useRef, useState } from 'react';
import { BellRing, CircleHelp, ClipboardPaste, FolderArchive, Download, FileText, ImagePlus, Loader2, Mic, Pencil, Plus, Smile, Share, Square, Trash2, X } from 'lucide-react';
import { addSticker, getKey, importStickers, removeSticker, useVault } from '../lib/store';
import { attachmentBlob, canRecord, clipboardImage, draftSticker, fileSize, MAX_IMPORT, MAX_VOICE_SECS, stickersFromZip, voiceMime, type Draft } from '../lib/files';
import { enablePush, pushState } from '../lib/push';
import type { Attachment, Message, StickerRef } from '../lib/types';
import { errText, Sheet, toast } from '../components/ui';

export function msgPreview(m: Message): string {
  if (m.text) return m.text;
  if (m.sticker) return 'Sticker';
  const f = m.files || [];
  if (!f.length) return '';
  const label = f[0].kind === 'image' ? 'Photo' : f[0].kind === 'audio' ? 'Voice note' : f[0].name;
  return f.length > 1 ? `${label} and ${f.length - 1} more` : label;
}

const secs = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;

function useBlobUrl(a: { path: string; iv: string; type: string } | null, auto = true) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = a?.path;
  async function load() {
    if (!a || url || busy) return null;
    const k = getKey();
    if (!k) return null;
    setBusy(true);
    try {
      const blob = await attachmentBlob(k, { ...a, name: '', size: 0, kind: 'file' });
      const u = URL.createObjectURL(blob);
      setUrl(u);
      return { url: u, blob };
    } catch {
      setErr(true);
      return null;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setUrl(null);
    setErr(false);
    if (auto && a) load();
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return { url, err, busy, load };
}

export function StickerImg({ sticker, size = 132 }: { sticker: StickerRef; size?: number }) {
  const enc = sticker.path && sticker.iv ? { path: sticker.path, iv: sticker.iv, type: sticker.type || 'image/png' } : null;
  const { url, err } = useBlobUrl(enc);
  const src = sticker.builtin ? `/stickers/${sticker.builtin}.png` : url;
  if (err) return <div className="sticker-missing" style={{ width: size, height: size }}>Sticker unavailable</div>;
  return <div className="sticker" style={{ width: size, height: size }}>{src ? <img src={src} alt="Sticker" draggable={false} /> : <Loader2 size={18} className="spin muted" />}</div>;
}

function ImageThumb({ a, onOpen }: { a: Attachment; onOpen: (url: string, a: Attachment) => void }) {
  const { url, err } = useBlobUrl(a);
  const ratio = a.w && a.h ? a.w / a.h : 1;
  return (
    <button className="att-img" style={{ aspectRatio: String(Math.max(0.6, Math.min(1.8, ratio))) }} onClick={(e) => { e.stopPropagation(); if (url) onOpen(url, a); }}>
      {url ? <img src={url} alt={a.name} /> : err ? <span className="tiny">Photo unavailable</span> : <Loader2 size={18} className="spin" />}
    </button>
  );
}

function VoiceNote({ a }: { a: Attachment }) {
  const { url, err } = useBlobUrl(a);
  return (
    <div className="att-voice" onClick={(e) => e.stopPropagation()}>
      <Mic size={15} style={{ flex: 'none' }} />
      {url ? <audio controls preload="metadata" src={url} /> : err ? <span className="small">Voice note unavailable</span> : <span className="small row" style={{ gap: 6 }}><Loader2 size={14} className="spin" /> Voice note{a.secs ? `, ${secs(a.secs)}` : ''}</span>}
    </div>
  );
}

async function hand(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (x) {
      if ((x as Error).name === 'AbortError') return;
    }
  }
  const u = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = u;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60_000);
}

function DocChip({ a }: { a: Attachment }) {
  const [ready, setReady] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  async function tap(e: React.MouseEvent) {
    e.stopPropagation();
    if (ready) return hand(ready, a.name);
    const k = getKey();
    if (!k) return;
    setBusy(true);
    try {
      setReady(await attachmentBlob(k, a));
    } catch {
      toast("That file couldn't be opened.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button className="att-doc" onClick={tap}>
      <FileText size={20} style={{ flex: 'none' }} />
      <span className="grow" style={{ minWidth: 0, textAlign: 'left' }}>
        <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>{a.name}</span>
        <span className="tiny" style={{ opacity: 0.75 }}>{fileSize(a.size)}</span>
      </span>
      <span className="att-doc-act">{busy ? <Loader2 size={16} className="spin" /> : ready ? <><Share size={15} /> Open</> : <><Download size={15} /> Get</>}</span>
    </button>
  );
}

export function Attachments({ files, onOpenImage }: { files: Attachment[]; onOpenImage: (url: string, a: Attachment) => void }) {
  const imgs = files.filter((f) => f.kind === 'image');
  const rest = files.filter((f) => f.kind !== 'image');
  return (
    <div className="atts">
      {imgs.length > 0 && <div className={`att-grid n${Math.min(imgs.length, 4)}`}>{imgs.map((a) => <ImageThumb key={a.path} a={a} onOpen={onOpenImage} />)}</div>}
      {rest.map((a) => (a.kind === 'audio' ? <VoiceNote key={a.path} a={a} /> : <DocChip key={a.path} a={a} />))}
    </div>
  );
}

export function Viewer({ open, onClose }: { open: { url: string; a: Attachment } | null; onClose: () => void }) {
  if (!open) return null;
  async function save() {
    const k = getKey();
    if (!k) return;
    try {
      await hand(await attachmentBlob(k, open!.a), open!.a.name || 'photo.jpg');
    } catch {
      toast("That photo couldn't be saved.");
    }
  }
  return (
    <div className="viewer" onClick={onClose}>
      <img src={open.url} alt={open.a.name} onClick={(e) => e.stopPropagation()} />
      <div className="viewer-bar" onClick={(e) => e.stopPropagation()}>
        <button className="btn secondary sm" onClick={save}><Share size={15} /> Save or share</button>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
    </div>
  );
}

export function DraftStrip({ drafts, onRemove }: { drafts: Draft[]; onRemove: (i: number) => void }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const u = drafts.map((d) => (d.kind === 'image' ? URL.createObjectURL(d.blob) : ''));
    setUrls(u);
    return () => u.forEach((x) => x && URL.revokeObjectURL(x));
  }, [drafts]);
  if (!drafts.length) return null;
  return (
    <div className="draft-strip">
      {drafts.map((d, i) => (
        <div key={i} className="draft">
          {d.kind === 'image' && urls[i] ? <img src={urls[i]} alt="" /> : d.kind === 'audio' ? <Mic size={18} /> : <FileText size={18} />}
          <span className="tiny ellipsis">{d.kind === 'audio' && d.secs !== undefined ? secs(d.secs) : d.kind === 'image' ? fileSize(d.blob.size) : d.name}</span>
          <button className="draft-x" onClick={() => onRemove(i)} aria-label="Remove"><X size={12} /></button>
        </div>
      ))}
    </div>
  );
}

export function Recorder({ onDone, onCancel }: { onDone: (d: Draft) => void; onCancel: () => void }) {
  const [t, setT] = useState(0);
  const [ready, setReady] = useState(false);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const keep = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!alive) return s.getTracks().forEach((x) => x.stop());
        stream.current = s;
        const mime = voiceMime();
        const r = new MediaRecorder(s, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 48000 });
        rec.current = r;
        r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
        r.onstop = () => {
          s.getTracks().forEach((x) => x.stop());
          if (!keep.current) return;
          const type = (r.mimeType || mime || 'audio/mp4').split(';')[0];
          const blob = new Blob(chunks.current, { type });
          const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : 'm4a';
          const dur = Math.round((Date.now() - started.current) / 1000);
          if (blob.size) onDone({ blob, name: `Voice note.${ext}`, type, kind: 'audio', secs: dur });
          else onCancel();
        };
        r.start(1000);
        started.current = Date.now();
        setReady(true);
      } catch {
        toast('The microphone is off for Vault. Allow it in iPhone Settings, Apps, Safari, Microphone, or tap Allow when asked.');
        onCancel();
      }
    })();
    return () => {
      alive = false;
      if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
      stream.current?.getTracks().forEach((x) => x.stop());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready) return;
    const i = setInterval(() => {
      const n = (Date.now() - started.current) / 1000;
      setT(n);
      if (n >= MAX_VOICE_SECS) stop(true);
    }, 250);
    return () => clearInterval(i);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  function stop(save: boolean) {
    keep.current = save;
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
    if (!save) onCancel();
  }

  return (
    <div className="chat-input recorder">
      <button className="icon-btn" style={{ width: 44, height: 44 }} onClick={() => stop(false)} aria-label="Cancel voice note">
        <Trash2 size={18} />
      </button>
      <div className="grow row" style={{ gap: 10, height: 44 }}>
        <span className={`rec-dot ${ready ? 'on' : ''}`} />
        <span className="mono">{secs(t)}</span>
        <span className="small muted">{ready ? 'Recording' : 'Starting the microphone'}</span>
      </div>
      <button className="btn primary" style={{ width: 44, height: 44, padding: 0 }} onClick={() => stop(true)} disabled={!ready} aria-label="Finish voice note">
        <Square size={16} />
      </button>
    </div>
  );
}

export const STARTERS = [
  'thumbs-up', 'red-heart', 'face-with-tears-of-joy', 'smiling-face-with-heart-eyes', 'fire', 'clapping-hands', 'party-popper', 'rocket',
  'light-bulb', 'hundred-points', 'thinking-face', 'loudly-crying-face', 'folded-hands', 'star-struck', 'sparkles', 'money-bag',
  'eyes', 'saluting-face', 'face-with-rolling-eyes', 'check-mark-button',
];

export function StickerTray({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: StickerRef) => void }) {
  const stickers = useVault((s) => s.stickers);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const list = Object.values(stickers).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  async function add(blobs: Blob[]) {
    setBusy(true);
    let n = 0;
    try {
      for (const b of blobs) {
        await addSticker(await draftSticker(b));
        n++;
      }
      if (n) toast(n === 1 ? 'Sticker added for both of you' : `${n} stickers added`);
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }

  async function fromZip(f: File) {
    setBusy(true);
    setNote('Opening the export');
    try {
      const { files, skipped } = await stickersFromZip(f, (n) => setNote(`Found ${n} sticker${n === 1 ? '' : 's'}`));
      if (!files.length) {
        toast(skipped ? 'No stickers in that export that this app can use.' : "No stickers in that export. Send the stickers into the chat first, then export it again with media.");
        return;
      }
      const take = files.slice(0, MAX_IMPORT);
      const r = await importStickers(take, (done, total) => setNote(`Encrypting ${Math.min(done + 1, total)} of ${total}`));
      const parts = [`${r.added} sticker${r.added === 1 ? '' : 's'} added`];
      if (r.dupes) parts.push(`${r.dupes} already here`);
      if (r.failed) parts.push(`${r.failed} couldn't be read`);
      if (files.length > take.length) parts.push(`stopped at ${MAX_IMPORT}, import again for more`);
      toast(parts.join(', '));
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
      setNote(null);
    }
  }

  async function paste() {
    try {
      const b = await clipboardImage();
      if (!b) return toast('Nothing to paste. Copy a sticker or picture first.');
      await add([b]);
    } catch {
      toast("Pasting didn't work here. Save the sticker to Photos and add it from there.");
    }
  }

  return (
    <Sheet open={open} onClose={() => { setEdit(false); onClose(); }}>
      <div className="row between" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Stickers</h3>
        {list.length > 0 && (
          <button className="btn ghost sm" onClick={() => setEdit(!edit)}>
            <Pencil size={14} /> {edit ? 'Done' : 'Edit'}
          </button>
        )}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button className="btn secondary sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Add from Photos or Files
        </button>
        <button className="btn secondary sm" disabled={busy} onClick={paste}>
          <ClipboardPaste size={15} /> Paste
        </button>
        <button className="btn secondary sm" disabled={busy} onClick={() => zipRef.current?.click()}>
          <FolderArchive size={15} /> Import WhatsApp export
        </button>
        <button className="btn ghost sm" onClick={() => setHelp(!help)}>
          <CircleHelp size={15} /> How
        </button>
        <input ref={fileRef} type="file" accept="image/png,image/webp,image/gif,image/jpeg,image/heic" multiple hidden onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) add(f); }} />
        <input ref={zipRef} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) fromZip(f); }} />
      </div>
      {note && <div className="tiny muted" style={{ marginBottom: 10 }}>{note}</div>}
      {help && (
        <div className="banner small" style={{ display: 'block', marginBottom: 12 }}>
          <b>A whole WhatsApp pack</b>
          <ol style={{ margin: '6px 0 10px', paddingLeft: 18 }}>
            <li>In WhatsApp, make a group with just yourself, or use any chat.</li>
            <li>Send it every sticker you want to keep.</li>
            <li>Open the chat, tap its name, then Export Chat, then Attach Media.</li>
            <li>Choose Save to Files.</li>
            <li>Come back here, tap Import WhatsApp export and pick that .zip.</li>
          </ol>
          <b>One WhatsApp sticker</b>
          <div style={{ margin: '4px 0 10px' }}>Touch and hold it in WhatsApp, tap Copy, then tap Paste here.</div>
          <b>TikTok</b>
          <div style={{ marginTop: 4 }}>TikTok has no way to save a sticker to your phone. Take a screenshot, open it in Photos, touch and hold the sticker until it lifts, tap Copy, then tap Paste here.</div>
        </div>
      )}
      <div className="sticker-scroll">
        {list.length > 0 && <div className="eyebrow" style={{ marginBottom: 6 }}>Ours</div>}
        {list.length > 0 && (
          <div className="sticker-grid">
            {list.map((s) => (
              <div key={s.id} className="sticker-cell">
                <button className="sticker-pick" onClick={() => !edit && (onPick({ path: s.path, iv: s.iv, type: s.type }), onClose())}>
                  <StickerImg sticker={{ path: s.path, iv: s.iv, type: s.type }} size={72} />
                </button>
                {edit && (
                  <button className="draft-x" onClick={() => removeSticker(s.id).catch((x) => toast(errText(x)))} aria-label="Remove sticker">
                    <X size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="eyebrow" style={{ margin: '12px 0 6px' }}>Starter set</div>
        <div className="sticker-grid">
          {STARTERS.map((b) => (
            <button key={b} className="sticker-pick" onClick={() => (onPick({ builtin: b }), onClose())}>
              <StickerImg sticker={{ builtin: b }} size={72} />
            </button>
          ))}
        </div>
        <p className="tiny muted" style={{ marginTop: 12 }}>Stickers you add are encrypted and shared with everyone in the vault. Starter set: Fluent Emoji by Microsoft, MIT licence.</p>
      </div>
    </Sheet>
  );
}

export function AttachMenu({ open, onClose, onPhotos, onFiles, onStickers }: { open: boolean; onClose: () => void; onPhotos: () => void; onFiles: () => void; onStickers: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <div className="list">
        <button className="card tap row" style={{ gap: 12 }} onClick={() => { onClose(); onPhotos(); }}>
          <ImagePlus size={20} /> <span className="grow" style={{ textAlign: 'left' }}>Photos</span>
        </button>
        <button className="card tap row" style={{ gap: 12 }} onClick={() => { onClose(); onFiles(); }}>
          <FileText size={20} /> <span className="grow" style={{ textAlign: 'left' }}>Documents and files</span>
        </button>
        <button className="card tap row" style={{ gap: 12 }} onClick={() => { onClose(); onStickers(); }}>
          <Smile size={20} /> <span className="grow" style={{ textAlign: 'left' }}>Stickers</span>
        </button>
      </div>
      <p className="tiny muted" style={{ marginTop: 12 }}>Everything is encrypted on this phone before it is sent. Up to 25 MB a file.</p>
    </Sheet>
  );
}

export const recordingPossible = canRecord;

const NUDGE_KEY = 'idea-vault-push-nudge';

export function PushNudge() {
  const [st, setSt] = useState<Awaited<ReturnType<typeof pushState>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(() => localStorage.getItem(NUDGE_KEY) === '1');
  useEffect(() => {
    pushState().then(setSt).catch(() => setSt('unsupported'));
  }, []);
  if (hidden || !st || st === 'on' || st === 'unsupported' || st === 'needsInstall') return null;
  async function on() {
    setBusy(true);
    try {
      await enablePush();
      setSt(await pushState());
      toast('Alerts are on for this phone');
    } catch (x) {
      toast(errText(x));
      setSt(await pushState().catch(() => 'off' as const));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="banner push-nudge">
      <BellRing size={18} style={{ color: 'var(--accent)', flex: 'none' }} />
      <div className="small grow">{st === 'denied' ? 'Alerts are blocked. Turn them on in iPhone Settings, Notifications, Vault.' : 'Get an alert on this phone when a new message comes in.'}</div>
      {st === 'off' && (
        <button className="btn primary sm" disabled={busy} onClick={on}>
          {busy ? <Loader2 size={15} className="spin" /> : 'Turn on'}
        </button>
      )}
      <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => { localStorage.setItem(NUDGE_KEY, '1'); setHidden(true); }} aria-label="Hide">
        <X size={14} />
      </button>
    </div>
  );
}
