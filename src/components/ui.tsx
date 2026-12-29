import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { Member } from '../lib/types';
import { getKey, useVault } from '../lib/store';
import { attachmentBlob } from '../lib/files';

const routeListeners = new Set<() => void>();
window.addEventListener('popstate', () => routeListeners.forEach((l) => l()));

export function navigate(path: string, replace = false) {
  if (path === location.pathname) return;
  if (replace) history.replaceState(history.state, '', path);
  else history.pushState({ inApp: true }, '', path);
  routeListeners.forEach((l) => l());
  window.scrollTo(0, 0);
}
export function goBack(fallback = '/') {
  if (history.state && history.state.inApp) history.back();
  else navigate(fallback, true);
}
export function usePath(): string {
  return useSyncExternalStore(
    (l) => {
      routeListeners.add(l);
      return () => routeListeners.delete(l);
    },
    () => location.pathname,
  );
}

let toastMsg = '';
const toastListeners = new Set<() => void>();
let toastTimer: number | undefined;
export function toast(msg: string) {
  toastMsg = msg;
  toastListeners.forEach((l) => l());
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg = '';
    toastListeners.forEach((l) => l());
  }, 2600);
}
export function Toaster() {
  const msg = useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => toastListeners.delete(l);
    },
    () => toastMsg,
  );
  return msg ? (
    <div className="toast" role="status">
      {msg}
    </div>
  ) : null;
}
export const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : 'Something went wrong');

const AV_COLORS = ['#FF5A1F', '#DCAE4C', '#96C49B', '#93B0CB', '#D9A7C7', '#EDE6D4'];
export function colorFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return AV_COLORS[Math.abs(h) % AV_COLORS.length];
}
export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
}
const avatarUrls = new Map<string, Promise<string | null>>();

export function useAvatarUrl(userId: string | undefined): string | null {
  const pic = useVault((s) => (userId ? s.avatars[userId] : undefined));
  const [url, setUrl] = useState<string | null>(null);
  const path = pic?.path;
  useEffect(() => {
    setUrl(null);
    if (!pic) return;
    const k = getKey();
    if (!k) return;
    let live = true;
    let p = avatarUrls.get(pic.path);
    if (!p) {
      p = attachmentBlob(k, { path: pic.path, iv: pic.iv, type: pic.type, name: '', size: 0, kind: 'image' })
        .then((b) => URL.createObjectURL(b))
        .catch(() => {
          avatarUrls.delete(pic.path);
          return null;
        });
      avatarUrls.set(pic.path, p);
    }
    p.then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

export function Avatar({ member, userId, size }: { member?: Member | null; userId?: string; size?: 'lg' | 'xl' }) {
  const id = member?.userId || userId || 'x';
  const name = member?.displayName || member?.username || '?';
  const url = useAvatarUrl(member?.userId || userId);
  return (
    <span className={`avatar ${size || ''} ${url ? 'pic' : ''}`} style={{ background: url ? 'var(--card-2)' : colorFor(id) }} aria-hidden>
      {url ? <img src={url} alt="" draggable={false} /> : initials(name)}
    </span>
  );
}

export function Ring({ value, size = 52, color }: { value: number; size?: number; color?: string }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ ['--size' as string]: `${size}px` }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--card-2)" strokeWidth="3" fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color || 'var(--c, var(--accent))'} strokeWidth="3" fill="none" strokeLinecap="butt" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} style={{ transition: 'stroke-dashoffset 0.4s ease' }} />
      </svg>
      <b>{value}%</b>
    </div>
  );
}
export const Bar = ({ value }: { value: number }) => (
  <div className="bar" role="img" aria-label={`${value} percent`}>
    {Array.from({ length: 10 }, (_, i) => (
      <i key={i} className={i < Math.round(value / 10) ? 'on' : ''} />
    ))}
  </div>
);
export const Dots = ({ n, of = 5 }: { n: number; of?: number }) => (
  <span className="dots">
    {Array.from({ length: of }, (_, i) => (
      <i key={i} className={i < n ? 'on' : ''} />
    ))}
  </span>
);

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="grabber" />
        {children}
      </div>
    </>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div style={{ marginBottom: 12, color: 'var(--accent)' }}>{icon}</div>}
      <h3>{title}</h3>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g;
export function Linkify({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}
export const safeUrl = (u: string) => {
  const t = u.trim();
  if (!t) return '';
  const withScheme = /^[a-z]+:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
};
export const hostOf = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return u;
  }
};

export function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
export function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

export function useNow(ms = 60000) {
  const [, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function PassphraseField({ value, onChange, placeholder, autoFocus, reveal = false }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; reveal?: boolean }) {
  const [show, setShow] = useState(reveal);
  return (
    <div className="phrase">
      <input
        className={`input${show ? '' : ' masked'}`}
        type="text"
        name="vault-words"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        data-1p-ignore="true"
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        placeholder={placeholder}
        autoFocus={autoFocus}
      />
      <button type="button" className="phrase-eye" onClick={() => setShow(!show)} aria-label={show ? 'Hide passphrase' : 'Show passphrase'}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}
