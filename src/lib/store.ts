import { useMemo, useSyncExternalStore } from 'react';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { supabase, configured } from './supabase';
import { b64, checkVerifier, deriveKey, makeVerifier, newKdf, open, openBytes, passphraseBits, passphraseVariants, seal, sealBytes, newConnectorKey, sha256Hex, tidyPassphrase, unb64, type Kdf, type Sealed } from './crypto';
import { BUCKET } from './images';
import { bytesHash, draftSticker, moveSealed, removeFiles, uploadDraft, type Draft } from './files';
import { forgetKeys, loadKey, saveKey } from './keystore';
import { blankEntry, type Attachment, type Avatar, type Entry, type Reaction, type ReadMark, type Receipt, type Sticker, type StickerRef, type ImageRef, type EntryData, type Invite, type Kind, type Member, type Message, type Role, type UpdateNote, type Vault } from './types';

export type Phase = 'boot' | 'unconfigured' | 'signedOut' | 'setup' | 'notInvited' | 'locked' | 'loading' | 'ready';

const LOGIN_DOMAIN = 'idea-vault.invalid';
const loginEmail = (username: string) => `${username.trim().toLowerCase()}@${LOGIN_DOMAIN}`;
export const cleanUsername = (u: string) => u.trim().toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 20);
export const usernameOk = (u: string) => /^[a-z0-9_.]{3,20}$/.test(u);

export type ConnectorToken = { id: string; label: string; createdAt: string; lastUsedAt: string | null };

type State = {
  phase: Phase;
  session: Session | null;
  userId: string | null;
  username: string | null;
  vault: Vault | null;
  me: Member | null;
  members: Member[];
  invites: Invite[];
  entries: Record<string, Entry>;
  updates: Record<string, UpdateNote>;
  messages: Record<string, Message>;
  stickers: Record<string, Sticker>;
  reactions: Record<string, Reaction>;
  reads: Record<string, ReadMark>;
  avatars: Record<string, Avatar>;
  tokens: ConnectorToken[];
  online: boolean;
  error: string | null;
  notice: string | null;
};

let state: State = {
  phase: 'boot',
  session: null,
  userId: null,
  username: null,
  vault: null,
  me: null,
  members: [],
  invites: [],
  entries: {},
  updates: {},
  messages: {},
  stickers: {},
  reactions: {},
  reads: {},
  avatars: {},
  tokens: [],
  online: true,
  error: null,
  notice: null,
};

let key: CryptoKey | null = null;
let channel: RealtimeChannel | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function useVault<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pick(state),
  );
}
export const getState = () => state;
export const getKey = () => key;
const kid = () => state.vault!.kdf.salt;
const STALE = 'passphrase_changed';
let rekeying = false;

async function relock(v?: { kdf: Kdf; verifier: Sealed }) {
  const cur = state.vault;
  if (!cur || rekeying) return;
  let next = v;
  if (!next) {
    const { data } = await supabase.from('vaults').select('kdf, verifier').eq('id', cur.id).single();
    if (!data) return;
    next = { kdf: data.kdf as Kdf, verifier: data.verifier as Sealed };
  }
  if (next.kdf.salt === cur.kdf.salt) return;
  key = null;
  await forgetKeys();
  teardown();
  set({ phase: 'locked', vault: { ...cur, kdf: next.kdf, verifier: next.verifier }, entries: {}, updates: {}, messages: {}, stickers: {}, reactions: {}, reads: {}, avatars: {}, notice: 'The vault passphrase was changed. Enter the new one to unlock.' });
}

async function guard<T extends { error: { message: string } | null }>(res: T): Promise<T> {
  if (res.error && res.error.message.includes(STALE)) {
    await relock();
    throw new Error('The vault passphrase was just changed. Enter the new one to carry on.');
  }
  return res;
}

async function checkFresh() {
  if (state.vault && state.phase === 'ready') await relock();
}

type EntryRow = { id: string; vault_id: string; kind: Kind; open: boolean; plain: Partial<EntryData> | null; iv: string | null; ct: string | null; created_by: string; updated_by: string | null; created_at: string; updated_at: string };
type UpdateRow = { id: string; vault_id: string; entry_id: string; plain: { text: string; progress?: number; via?: string } | null; iv: string | null; ct: string | null; created_by: string; created_at: string };
type MessageRow = { id: string; vault_id: string; channel: string; iv: string; ct: string; sender: string; created_at: string };

async function entryFromRow(r: EntryRow): Promise<Entry> {
  const base = { id: r.id, kind: r.kind, open: r.open, createdBy: r.created_by, updatedBy: r.updated_by, createdAt: r.created_at, updatedAt: r.updated_at };
  try {
    const raw = r.open ? r.plain || {} : await open<Partial<EntryData>>(key!, { iv: r.iv!, ct: r.ct! }, `entries:${r.id}`);
    return { ...base, data: normalize(raw) };
  } catch {
    checkFresh().catch(() => {});
    return { ...base, data: blankEntry({ title: 'Locked item' }), broken: true };
  }
}

function normalize(raw: Partial<EntryData>): EntryData {
  const d = blankEntry(raw);
  d.title = String(d.title || '').slice(0, 140);
  d.tags = Array.isArray(d.tags) ? d.tags.map(String).slice(0, 12) : [];
  d.links = Array.isArray(d.links) ? d.links.filter((l) => l && typeof l.url === 'string').slice(0, 12) : [];
  d.owners = Array.isArray(d.owners) ? d.owners.map(String) : [];
  d.images = Array.isArray(d.images) ? d.images : [];
  d.impact = clamp(Number(d.impact) || 3, 1, 5);
  d.effort = clamp(Number(d.effort) || 3, 1, 5);
  d.progress = clamp(Number(d.progress) || 0, 0, 100);
  return d;
}
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, Math.round(n)));

async function updateFromRow(r: UpdateRow): Promise<UpdateNote | null> {
  try {
    const body = r.plain ? r.plain : await open<{ text: string; progress?: number }>(key!, { iv: r.iv!, ct: r.ct! }, `updates:${r.id}`);
    return { id: r.id, entryId: r.entry_id, text: String(body.text || ''), progress: body.progress, createdBy: r.created_by, createdAt: r.created_at, viaConnector: (body as { via?: string }).via };
  } catch {
    return null;
  }
}

function cleanSticker(x: StickerRef | undefined, vaultId: string): StickerRef | null {
  if (!x || typeof x !== 'object') return null;
  if (typeof x.builtin === 'string' && /^[a-z0-9-]{1,40}$/.test(x.builtin)) return { builtin: x.builtin };
  if (typeof x.path === 'string' && x.path.startsWith(`${vaultId}/`) && typeof x.iv === 'string') return { path: x.path, iv: x.iv, type: typeof x.type === 'string' ? x.type : 'image/png' };
  return null;
}

type StickerRow = { id: string; vault_id: string; iv: string; ct: string; created_by: string; created_at: string };

async function stickerFromRow(r: StickerRow): Promise<Sticker | null> {
  try {
    const body = await open<{ path: string; iv: string; type: string; h?: string }>(key!, { iv: r.iv, ct: r.ct }, `stickers:${r.id}`);
    if (typeof body.path !== 'string' || !body.path.startsWith(`${r.vault_id}/`)) return null;
    return { id: r.id, path: body.path, iv: body.iv, type: body.type || 'image/png', ...(typeof body.h === 'string' ? { h: body.h } : {}), createdBy: r.created_by, createdAt: r.created_at };
  } catch {
    return null;
  }
}

async function messageFromRow(r: MessageRow): Promise<Message> {
  try {
    const body = await open<{ text: string; replyTo?: string; files?: Attachment[]; sticker?: StickerRef }>(key!, { iv: r.iv, ct: r.ct }, `messages:${r.id}`);
    const files = Array.isArray(body.files) ? body.files.filter((f) => f && typeof f.path === 'string' && f.path.startsWith(`${r.vault_id}/`)) : [];
    const sticker = cleanSticker(body.sticker, r.vault_id);
    return { id: r.id, channel: r.channel, text: String(body.text || ''), replyTo: body.replyTo, ...(files.length ? { files } : {}), ...(sticker ? { sticker } : {}), sender: r.sender, createdAt: r.created_at };
  } catch {
    return { id: r.id, channel: r.channel, text: 'This message could not be unlocked.', sender: r.sender, createdAt: r.created_at, broken: true };
  }
}

type ReactionRow = { id: string; vault_id: string; message_id: string; user_id: string; iv: string; ct: string; created_at: string };
type ReadRow = { channel: string; user_id: string; delivered_upto: string | null; seen_upto: string | null };
type AvatarRow = { id: string; vault_id: string; user_id: string; iv: string; ct: string; updated_at: string };

export const readKey = (channel: string, userId: string) => `${channel}|${userId}`;
export const ts = (s: string | null | undefined) => (s ? Date.parse(s.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)$/, '$1:00')) : NaN);

async function reactionFromRow(r: ReactionRow): Promise<Reaction | null> {
  try {
    const b = await open<{ e: string; m: string }>(key!, { iv: r.iv, ct: r.ct }, `reactions:${r.id}`);
    if (b.m !== r.message_id || typeof b.e !== 'string' || !b.e || b.e.length > 16) return null;
    return { id: r.id, messageId: r.message_id, userId: r.user_id, emoji: b.e, createdAt: r.created_at };
  } catch {
    return null;
  }
}

const readFromRow = (r: ReadRow): ReadMark => ({ channel: r.channel, userId: r.user_id, delivered: r.delivered_upto, seen: r.seen_upto });

async function avatarFromRow(r: AvatarRow): Promise<Avatar | null> {
  try {
    const b = await open<{ path: string; iv: string; type: string }>(key!, { iv: r.iv, ct: r.ct }, `avatars:${r.id}`);
    if (typeof b.path !== 'string' || !b.path.startsWith(`${r.vault_id}/`) || typeof b.iv !== 'string') return null;
    return { id: r.id, userId: r.user_id, path: b.path, iv: b.iv, type: b.type || 'image/jpeg', updatedAt: r.updated_at };
  } catch {
    return null;
  }
}

const memberFromRow = (r: { user_id: string; username: string; display_name: string | null; role: Role; created_at: string }): Member => ({
  userId: r.user_id,
  username: r.username,
  displayName: r.display_name,
  role: r.role,
  createdAt: r.created_at,
});

export async function boot() {
  if (!configured) return set({ phase: 'unconfigured' });
  const { data } = await supabase.auth.getSession();
  await onSession(data.session);
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') onSession(null);
    else if (event === 'SIGNED_IN' && session?.user.id !== state.userId) onSession(session);
    else if (session) set({ session });
  });
  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.phase === 'ready') checkFresh().then(() => (state.phase === 'ready' ? refreshAll() : undefined)).catch(() => {});
  });
}

async function onSession(session: Session | null) {
  if (!session) {
    teardown();
    key = null;
    return set({ phase: 'signedOut', session: null, userId: null, username: null, vault: null, me: null, entries: {}, updates: {}, messages: {}, stickers: {}, reactions: {}, reads: {}, avatars: {}, members: [] });
  }
  set({ session, userId: session.user.id, username: String(session.user.user_metadata?.username || session.user.email?.split('@')[0] || '') || null });
  await findVault();
}

async function findVault() {
  const { data: mem, error } = await supabase.from('members').select('vault_id, user_id, username, display_name, role, created_at').eq('user_id', state.userId!).limit(1);
  if (error) return set({ error: error.message, phase: 'signedOut' });
  if (!mem || mem.length === 0) {
    const { data: exists } = await supabase.rpc('vault_exists');
    return set({ phase: exists ? 'notInvited' : 'setup' });
  }
  const { data: v, error: vErr } = await supabase.from('vaults').select('id, name, kdf, verifier').eq('id', mem[0].vault_id).single();
  if (vErr || !v) return set({ error: vErr?.message || 'Vault missing', phase: 'notInvited' });
  const vault: Vault = { id: v.id, name: v.name, kdf: v.kdf as Kdf, verifier: v.verifier as Sealed };
  set({ vault, me: memberFromRow(mem[0]) });
  const stored = await loadKey(vault.id);
  if (stored && (await checkVerifier(stored, vault.verifier))) {
    key = stored;
    await loadAll();
  } else {
    set({ phase: 'locked' });
  }
}

export async function vaultExists(): Promise<boolean> {
  const { data, error } = await supabase.rpc('vault_exists');
  if (error) throw error;
  return Boolean(data);
}

export async function signIn(username: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: loginEmail(username), password });
  if (error) throw new Error(/invalid/i.test(error.message) ? "That username and password don't match." : error.message);
  await onSession(data.session);
}

export async function registerOwner(setupCode: string, username: string, password: string) {
  const { error } = await supabase.rpc('register_owner', { p_setup_code: setupCode, p_username: username, p_password: password });
  if (error) throw error;
  await signIn(username, password);
}

export async function joinWithInvite(code: string, username: string, password: string) {
  const { error } = await supabase.rpc('join_with_invite', { p_code: code, p_username: username, p_password: password });
  if (error) throw error;
  await signIn(username, password);
}

export async function changePassword(password: string) {
  if (password.length < 10) throw new Error('Use a password of at least 10 characters.');
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut() {
  await forgetKeys();
  await supabase.auth.signOut();
}

export async function createVault(opts: { name: string; passphrase: string; displayName: string; seeds: { title: string; kind: Kind; summary?: string; stage?: EntryData['stage'] }[]; remember: boolean }) {
  const kdf = newKdf();
  const k = await deriveKey(tidyPassphrase(opts.passphrase), kdf);
  const verifier = await makeVerifier(k);
  const { data: vaultId, error } = await supabase.rpc('create_vault', { p_name: opts.name, p_kdf: kdf, p_verifier: verifier, p_display_name: opts.displayName });
  if (error) throw error;
  key = k;
  if (opts.remember) await saveKey(vaultId as string, k);
  await findVaultAfterCreate(vaultId as string, kdf, verifier, opts.name);
  for (const s of opts.seeds) {
    await createEntry(s.kind, blankEntry({ title: s.title, summary: s.summary || '', stage: s.stage || 'planning', status: 'exploring' }), false, { silent: true });
  }
}

async function findVaultAfterCreate(id: string, kdf: Kdf, verifier: Sealed, name: string) {
  const { data: mem } = await supabase.from('members').select('vault_id, user_id, username, display_name, role, created_at').eq('vault_id', id).eq('user_id', state.userId!).single();
  set({ vault: { id, name, kdf, verifier }, me: mem ? memberFromRow(mem) : null });
  await loadAll();
}

export async function unlock(passphrase: string, remember: boolean): Promise<boolean> {
  const v = state.vault!;
  const k = await findKey(passphrase, v.kdf, v.verifier);
  if (!k) return false;
  key = k;
  if (remember) await saveKey(v.id, k);
  set({ notice: null });
  await loadAll();
  return true;
}

async function findKey(passphrase: string, kdf: Kdf, verifier: Sealed): Promise<CryptoKey | null> {
  for (const p of passphraseVariants(passphrase)) {
    const k = await deriveKey(p, kdf);
    if (await checkVerifier(k, verifier)) return k;
  }
  return null;
}

export async function lock() {
  key = null;
  await forgetKeys();
  teardown();
  set({ phase: 'locked', entries: {}, updates: {}, messages: {}, stickers: {}, reactions: {}, reads: {}, avatars: {} });
}

async function loadAll() {
  set({ phase: 'loading' });
  await refreshAll();
  subscribe();
  set({ phase: 'ready' });
}

async function refreshAll() {
  const vid = state.vault!.id;
  const [e, u, m, mem, inv, tok, st, rx, rd, av] = await Promise.all([
    supabase.from('entries').select('*').eq('vault_id', vid),
    supabase.from('updates').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(2000),
    supabase.from('messages').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(1500),
    supabase.from('members').select('user_id, username, display_name, role, created_at').eq('vault_id', vid),
    supabase.from('invites').select('id, label, role, created_at, expires_at').eq('vault_id', vid).gt('expires_at', new Date().toISOString()),
    supabase.from('connector_tokens').select('id, label, created_at, last_used_at').eq('vault_id', vid),
    supabase.from('stickers').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(500),
    supabase.from('reactions').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(5000),
    supabase.from('chat_reads').select('channel, user_id, delivered_upto, seen_upto').eq('vault_id', vid),
    supabase.from('avatars').select('*').eq('vault_id', vid),
  ]);
  const err = e.error || u.error || m.error || mem.error;
  if (err) {
    set({ error: err.message });
    return;
  }
  const entries: Record<string, Entry> = {};
  for (const x of await Promise.all((e.data as EntryRow[]).map(entryFromRow))) entries[x.id] = x;
  const updates: Record<string, UpdateNote> = {};
  for (const x of await Promise.all((u.data as UpdateRow[]).map(updateFromRow))) if (x) updates[x.id] = x;
  const messages: Record<string, Message> = {};
  for (const x of await Promise.all((m.data as MessageRow[]).map(messageFromRow))) messages[x.id] = x;
  const stickers: Record<string, Sticker> = {};
  for (const x of await Promise.all(((st.data || []) as StickerRow[]).map(stickerFromRow))) if (x) stickers[x.id] = x;
  const reactions: Record<string, Reaction> = {};
  for (const x of await Promise.all(((rx.data || []) as ReactionRow[]).map(reactionFromRow))) if (x && messages[x.messageId]) reactions[x.id] = x;
  const reads: Record<string, ReadMark> = {};
  for (const r of (rd.data || []) as ReadRow[]) reads[readKey(r.channel, r.user_id)] = readFromRow(r);
  const avatars: Record<string, Avatar> = {};
  for (const x of await Promise.all(((av.data || []) as AvatarRow[]).map(avatarFromRow))) if (x) avatars[x.userId] = x;
  const members = (mem.data || []).map(memberFromRow);
  const me = members.find((x) => x.userId === state.userId) || state.me;
  if (!me) {
    await lock();
    return set({ phase: 'notInvited' });
  }
  set({
    entries,
    updates,
    messages,
    stickers,
    reactions,
    reads,
    avatars,
    members,
    me,
    invites: (inv.data || []).map((r) => ({ id: r.id, label: r.label, role: r.role as Role, createdAt: r.created_at, expiresAt: r.expires_at })),
    tokens: (tok.data || []).map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at })),
    error: null,
  });
  queueDelivered();
}

const marks: Record<string, { d?: number; s?: number }> = {};
let deliverTimer: ReturnType<typeof setTimeout> | null = null;

function latestFromOthers(channel?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of Object.values(state.messages)) {
    if (m.sender === state.userId || m.pending || (channel && m.channel !== channel)) continue;
    if (!out[m.channel] || ts(m.createdAt) > ts(out[m.channel])) out[m.channel] = m.createdAt;
  }
  return out;
}

function queueDelivered() {
  if (deliverTimer) clearTimeout(deliverTimer);
  deliverTimer = setTimeout(() => {
    deliverTimer = null;
    flushMarks('d').catch(() => {});
  }, 400);
}

async function flushMarks(kind: 'd' | 's', channel?: string) {
  const v = state.vault;
  const me = state.userId;
  if (!v || !me || !key) return;
  for (const [c, at] of Object.entries(latestFromOthers(channel))) {
    const t = ts(at);
    const mine = state.reads[readKey(c, me)];
    const have = Math.max(ts(kind === 'd' ? mine?.delivered : mine?.seen) || 0, marks[c]?.[kind] || 0);
    if (have >= t) continue;
    marks[c] = { ...marks[c], [kind]: t };
    const { error } = await supabase.rpc('mark_chat', { p_vault: v.id, p_channel: c, ...(kind === 'd' ? { p_delivered: at } : { p_seen: at }) });
    if (error) marks[c] = { ...marks[c], [kind]: 0 };
  }
}

export function markSeen(channel: string) {
  if (document.visibilityState !== 'visible') return;
  flushMarks('s', channel).catch(() => {});
}

export function receiptOf(m: { sender: string; createdAt: string; channel: string; pending?: boolean }, s: Pick<State, 'members' | 'reads'>): Receipt {
  if (m.pending) return 'pending';
  const others = s.members.filter((x) => x.userId !== m.sender);
  if (!others.length) return 'sent';
  const t = ts(m.createdAt);
  const marks = others.map((x) => s.reads[readKey(m.channel, x.userId)]);
  if (marks.every((r) => r && ts(r.seen) >= t)) return 'seen';
  if (marks.every((r) => r && Math.max(ts(r.delivered) || 0, ts(r.seen) || 0) >= t)) return 'delivered';
  return 'sent';
}

export function receiptsByPerson(m: Message, s: Pick<State, 'members' | 'reads'>): { userId: string; state: 'seen' | 'delivered' | 'sent' }[] {
  const t = ts(m.createdAt);
  return s.members
    .filter((x) => x.userId !== m.sender)
    .map((x) => {
      const r = s.reads[readKey(m.channel, x.userId)];
      const st: 'seen' | 'delivered' | 'sent' = r && ts(r.seen) >= t ? 'seen' : r && Math.max(ts(r.delivered) || 0, ts(r.seen) || 0) >= t ? 'delivered' : 'sent';
      return { userId: x.userId, state: st };
    });
}

function teardown() {
  if (channel) supabase.removeChannel(channel);
  channel = null;
}

function subscribe() {
  teardown();
  const vid = state.vault!.id;
  channel = supabase
    .channel(`vault:${vid}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'entries', filter: `vault_id=eq.${vid}` }, async (p) => putEntry(await entryFromRow(p.new as EntryRow)))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'entries', filter: `vault_id=eq.${vid}` }, async (p) => putEntry(await entryFromRow(p.new as EntryRow)))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'entries' }, (p) => dropEntry((p.old as { id: string }).id))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'updates', filter: `vault_id=eq.${vid}` }, async (p) => {
      if (p.eventType === 'DELETE') return;
      const x = await updateFromRow(p.new as UpdateRow);
      if (x) set((s) => ({ updates: { ...s.updates, [x.id]: x } }));
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'updates' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        const updates = { ...s.updates };
        delete updates[id];
        return { updates };
      });
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `vault_id=eq.${vid}` }, async (p) => {
      const x = await messageFromRow(p.new as MessageRow);
      set((s) => ({ messages: { ...s.messages, [x.id]: x } }));
      if (x.sender !== state.userId) queueDelivered();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions', filter: `vault_id=eq.${vid}` }, async (p) => {
      if (p.eventType === 'DELETE') return;
      const x = await reactionFromRow(p.new as ReactionRow);
      if (x) set((s) => ({ reactions: { ...s.reactions, [x.id]: x } }));
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'reactions' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        if (!s.reactions[id]) return {};
        const reactions = { ...s.reactions };
        delete reactions[id];
        return { reactions };
      });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reads', filter: `vault_id=eq.${vid}` }, (p) => {
      if (p.eventType === 'DELETE') return;
      const r = readFromRow(p.new as ReadRow);
      set((s) => ({ reads: { ...s.reads, [readKey(r.channel, r.userId)]: r } }));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'avatars', filter: `vault_id=eq.${vid}` }, async (p) => {
      if (p.eventType === 'DELETE') return;
      const x = await avatarFromRow(p.new as AvatarRow);
      if (x) set((s) => ({ avatars: { ...s.avatars, [x.userId]: x } }));
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'avatars' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        const hit = Object.values(s.avatars).find((a) => a.id === id);
        if (!hit) return {};
        const avatars = { ...s.avatars };
        delete avatars[hit.userId];
        return { avatars };
      });
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        const messages = { ...s.messages };
        delete messages[id];
        return { messages };
      });
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stickers', filter: `vault_id=eq.${vid}` }, async (p) => {
      const x = await stickerFromRow(p.new as StickerRow);
      if (x) set((s) => ({ stickers: { ...s.stickers, [x.id]: x } }));
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'stickers' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        const stickers = { ...s.stickers };
        delete stickers[id];
        return { stickers };
      });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `vault_id=eq.${vid}` }, () => refreshAll().catch(() => {}))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'vaults', filter: `id=eq.${vid}` }, (p) => {
      const n = p.new as { kdf?: Kdf; verifier?: Sealed };
      if (n.kdf && n.verifier) relock({ kdf: n.kdf, verifier: n.verifier }).catch(() => {});
    })
    .subscribe();
}

function putEntry(x: Entry) {
  set((s) => ({ entries: { ...s.entries, [x.id]: x } }));
}
function dropEntry(id: string) {
  set((s) => {
    if (!s.entries[id]) return {};
    const entries = { ...s.entries };
    delete entries[id];
    return { entries };
  });
}

async function body(id: string, data: EntryData, openToClaude: boolean) {
  if (openToClaude) return { open: true, plain: data, iv: null, ct: null, kid: null };
  const s = await seal(key!, data, `entries:${id}`);
  return { open: false, plain: null, iv: s.iv, ct: s.ct, kid: kid() };
}

export async function createEntry(kind: Kind, data: EntryData, openToClaude = false, opts: { silent?: boolean } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const row: Record<string, unknown> = { id, vault_id: state.vault!.id, kind, ...(await body(id, data, openToClaude)) };
  putEntry({ id, kind, open: openToClaude, data, createdBy: state.userId!, updatedBy: state.userId!, createdAt: now, updatedAt: now });
  const { error } = await guard(await supabase.from('entries').insert(row));
  if (error) {
    dropEntry(id);
    throw error;
  }
  if (!opts.silent) notify('entry', id);
  return id;
}

export async function saveEntry(id: string, patch: Partial<EntryData>, kind?: Kind) {
  const cur = state.entries[id];
  if (!cur) return;
  const data = { ...cur.data, ...patch };
  const nextKind = kind || cur.kind;
  putEntry({ ...cur, data, kind: nextKind, updatedAt: new Date().toISOString(), updatedBy: state.userId });
  const { error } = await guard(await supabase.from('entries').update({ kind: nextKind, ...(await body(id, data, cur.open)) }).eq('id', id));
  if (error) {
    putEntry(cur);
    throw error;
  }
}

export async function deleteEntry(id: string) {
  const cur = state.entries[id];
  dropEntry(id);
  const { error } = await supabase.from('entries').delete().eq('id', id);
  if (error) {
    if (cur) putEntry(cur);
    throw error;
  }
}

export async function setOpen(id: string, openToClaude: boolean) {
  const cur = state.entries[id];
  if (!cur || cur.open === openToClaude) return;
  const { error } = await guard(await supabase.from('entries').update(await body(id, cur.data, openToClaude)).eq('id', id));
  if (error) throw error;
  putEntry({ ...cur, open: openToClaude });
  const notes = Object.values(state.updates).filter((u) => u.entryId === id);
  for (const n of notes) {
    const payload = { text: n.text, progress: n.progress, ...(n.viaConnector ? { via: n.viaConnector } : {}) };
    const patch = openToClaude ? { plain: payload, iv: null, ct: null, kid: null } : { plain: null, kid: kid(), ...(await seal(key!, payload, `updates:${n.id}`)) };
    await guard(await supabase.from('updates').update(patch).eq('id', n.id));
  }
}

export async function addUpdate(entryId: string, text: string, progress?: number) {
  const entry = state.entries[entryId];
  const id = crypto.randomUUID();
  const payload = { text, ...(progress !== undefined ? { progress } : {}) };
  const row: Record<string, unknown> = entry?.open
    ? { id, vault_id: state.vault!.id, entry_id: entryId, plain: payload }
    : { id, vault_id: state.vault!.id, entry_id: entryId, kid: kid(), ...(await seal(key!, payload, `updates:${id}`)) };
  const note: UpdateNote = { id, entryId, text, progress, createdBy: state.userId!, createdAt: new Date().toISOString() };
  set((s) => ({ updates: { ...s.updates, [id]: note } }));
  const { error } = await guard(await supabase.from('updates').insert(row));
  if (error) throw error;
  if (progress !== undefined && entry) await saveEntry(entryId, { progress });
}

export async function deleteUpdate(id: string) {
  set((s) => {
    const updates = { ...s.updates };
    delete updates[id];
    return { updates };
  });
  await supabase.from('updates').delete().eq('id', id);
}

async function commitMessage(row: Record<string, unknown>, msg: Message): Promise<unknown> {
  set((s) => ({ messages: { ...s.messages, [msg.id]: msg } }));
  try {
    const res = await guard(await supabase.from('messages').insert(row).select('created_at').single());
    if (res.error) return res.error;
    const at = (res.data as { created_at: string } | null)?.created_at;
    set((s) => {
      const cur = s.messages[msg.id];
      if (!cur || !cur.pending) return {};
      const next: Message = { ...cur, createdAt: at || cur.createdAt };
      delete next.pending;
      return { messages: { ...s.messages, [msg.id]: next } };
    });
    return null;
  } catch (x) {
    return x;
  }
}

export async function sendMessage(channelId: string, text: string, replyTo?: string, drafts: Draft[] = [], progress: (done: number, total: number) => void = () => {}) {
  const id = crypto.randomUUID();
  const vaultId = state.vault!.id;
  const sealKey = key!;
  const files: Attachment[] = [];
  try {
    for (const d of drafts) {
      progress(files.length, drafts.length);
      files.push(await uploadDraft(sealKey, vaultId, d));
    }
    progress(files.length, drafts.length);
  } catch (x) {
    await removeFiles(files.map((f) => f.path)).catch(() => {});
    throw x;
  }
  if (sealKey !== key) {
    await removeFiles(files.map((f) => f.path)).catch(() => {});
    throw new Error('The vault passphrase was changed. Unlock again and resend.');
  }
  const sealed = await seal(sealKey, { text, ...(replyTo ? { replyTo } : {}), ...(files.length ? { files } : {}) }, `messages:${id}`);
  const msg: Message = { id, channel: channelId, text, replyTo, ...(files.length ? { files } : {}), sender: state.userId!, createdAt: new Date().toISOString(), pending: true };
  const failed = await commitMessage({ id, vault_id: vaultId, channel: channelId, kid: kid(), ...sealed }, msg);
  if (failed) {
    set((s) => {
      const messages = { ...s.messages };
      delete messages[id];
      return { messages };
    });
    await removeFiles(files.map((f) => f.path)).catch(() => {});
    throw failed;
  }
  notify('message', id);
}

export async function sendSticker(channelId: string, sticker: StickerRef) {
  const id = crypto.randomUUID();
  const ref: StickerRef = sticker.builtin ? { builtin: sticker.builtin } : { path: sticker.path, iv: sticker.iv, type: sticker.type };
  const sealed = await seal(key!, { text: '', sticker: ref }, `messages:${id}`);
  const msg: Message = { id, channel: channelId, text: '', sticker: ref, sender: state.userId!, createdAt: new Date().toISOString(), pending: true };
  const error = await commitMessage({ id, vault_id: state.vault!.id, channel: channelId, kid: kid(), ...sealed }, msg);
  if (error) {
    set((s) => {
      const messages = { ...s.messages };
      delete messages[id];
      return { messages };
    });
    throw error;
  }
  notify('message', id);
}

export async function addSticker(d: Draft, h?: string): Promise<Sticker> {
  const vaultId = state.vault!.id;
  const sealKey = key!;
  const file = await uploadDraft(sealKey, vaultId, d);
  const id = crypto.randomUUID();
  const sealed = await seal(sealKey, { path: file.path, iv: file.iv, type: file.type, ...(h ? { h } : {}) }, `stickers:${id}`);
  const st: Sticker = { id, path: file.path, iv: file.iv, type: file.type, ...(h ? { h } : {}), createdBy: state.userId!, createdAt: new Date().toISOString() };
  let failed: unknown = null;
  try {
    const { error } = await guard(await supabase.from('stickers').insert({ id, vault_id: vaultId, kid: kid(), ...sealed }));
    failed = error;
  } catch (x) {
    failed = x;
  }
  if (failed) {
    await removeFiles([file.path]).catch(() => {});
    throw failed;
  }
  set((s) => ({ stickers: { ...s.stickers, [id]: st } }));
  return st;
}

export async function importStickers(files: { name: string; blob: Blob }[], progress: (done: number, total: number) => void = () => {}): Promise<{ added: number; dupes: number; failed: number }> {
  const seen = new Set(Object.values(state.stickers).map((x) => x.h).filter(Boolean) as string[]);
  let added = 0;
  let dupes = 0;
  let failed = 0;
  for (let i = 0; i < files.length; i++) {
    progress(i, files.length);
    try {
      const h = await bytesHash(files[i].blob);
      if (seen.has(h)) {
        dupes++;
        continue;
      }
      const d = await draftSticker(files[i].blob, files[i].name);
      await addSticker(d, h);
      seen.add(h);
      added++;
    } catch (x) {
      if (x instanceof Error && x.message.includes('passphrase')) throw x;
      failed++;
    }
  }
  progress(files.length, files.length);
  return { added, dupes, failed };
}

export async function removeSticker(id: string) {
  const cur = state.stickers[id];
  set((s) => {
    const stickers = { ...s.stickers };
    delete stickers[id];
    return { stickers };
  });
  const { error } = await supabase.from('stickers').delete().eq('id', id);
  if (error) {
    if (cur) set((s) => ({ stickers: { ...s.stickers, [id]: cur } }));
    throw error;
  }
}

export async function deleteMessage(id: string) {
  const paths = (state.messages[id]?.files || []).map((f) => f.path);
  set((s) => {
    const messages = { ...s.messages };
    delete messages[id];
    const reactions = { ...s.reactions };
    for (const r of Object.values(reactions)) if (r.messageId === id) delete reactions[r.id];
    return { messages, reactions };
  });
  await supabase.from('messages').delete().eq('id', id);
  await removeFiles(paths).catch(() => {});
}

export async function react(messageId: string, emoji: string | null, retry = true): Promise<void> {
  const me = state.userId!;
  const cur = Object.values(state.reactions).find((r) => r.messageId === messageId && r.userId === me);
  const drop = (id: string) =>
    set((s) => {
      const reactions = { ...s.reactions };
      delete reactions[id];
      return { reactions };
    });
  const put = (r: Reaction) => set((s) => ({ reactions: { ...s.reactions, [r.id]: r } }));
  if (!emoji || cur?.emoji === emoji) {
    if (!cur) return;
    drop(cur.id);
    const { error } = await supabase.from('reactions').delete().eq('id', cur.id);
    if (error) {
      put(cur);
      throw error;
    }
    return;
  }
  const e = emoji.slice(0, 16);
  if (cur) {
    const sealed = await seal(key!, { e, m: messageId }, `reactions:${cur.id}`);
    put({ ...cur, emoji: e });
    const { error } = await guard(await supabase.from('reactions').update({ kid: kid(), ...sealed }).eq('id', cur.id));
    if (error) {
      put(cur);
      throw error;
    }
    return;
  }
  const id = crypto.randomUUID();
  const sealed = await seal(key!, { e, m: messageId }, `reactions:${id}`);
  put({ id, messageId, userId: me, emoji: e, createdAt: new Date().toISOString() });
  const { error } = await guard(await supabase.from('reactions').insert({ id, vault_id: state.vault!.id, message_id: messageId, kid: kid(), ...sealed }));
  if (error) {
    drop(id);
    if (error.code === '23505' && retry) {
      await refreshAll();
      return react(messageId, emoji, false);
    }
    throw error;
  }
}

export async function setAvatar(d: Draft | null) {
  const v = state.vault!;
  const me = state.userId!;
  const cur = state.avatars[me];
  if (!d) {
    if (!cur) return;
    const { error } = await supabase.from('avatars').delete().eq('id', cur.id);
    if (error) throw error;
    set((s) => {
      const avatars = { ...s.avatars };
      delete avatars[me];
      return { avatars };
    });
    await removeFiles([cur.path]).catch(() => {});
    return;
  }
  const sealKey = key!;
  const file = await uploadDraft(sealKey, v.id, d);
  const id = cur?.id || crypto.randomUUID();
  const sealed = await seal(sealKey, { path: file.path, iv: file.iv, type: file.type }, `avatars:${id}`);
  const now = new Date().toISOString();
  let failed: unknown = null;
  try {
    const res = await guard(
      cur ? await supabase.from('avatars').update({ kid: kid(), updated_at: now, ...sealed }).eq('id', id) : await supabase.from('avatars').insert({ id, vault_id: v.id, kid: kid(), ...sealed }),
    );
    failed = res.error;
  } catch (x) {
    failed = x;
  }
  if (failed) {
    await removeFiles([file.path]).catch(() => {});
    throw failed;
  }
  set((s) => ({ avatars: { ...s.avatars, [me]: { id, userId: me, path: file.path, iv: file.iv, type: file.type, updatedAt: now } } }));
  if (cur) await removeFiles([cur.path]).catch(() => {});
}

export async function invite(label: string, role: Role = 'member'): Promise<string> {
  const { data, error } = await supabase.rpc('create_invite', { p_vault: state.vault!.id, p_label: label.trim().slice(0, 40), p_role: role });
  if (error) throw error;
  await refreshInvites();
  return data as string;
}

async function refreshInvites() {
  const { data } = await supabase.from('invites').select('id, label, role, created_at, expires_at').eq('vault_id', state.vault!.id).gt('expires_at', new Date().toISOString());
  set({ invites: (data || []).map((r) => ({ id: r.id, label: r.label, role: r.role as Role, createdAt: r.created_at, expiresAt: r.expires_at })) });
}

export async function cancelInvite(id: string) {
  await supabase.from('invites').delete().eq('id', id);
  set((s) => ({ invites: s.invites.filter((i) => i.id !== id) }));
}

export async function resetMemberPassword(userId: string, password: string) {
  const { error } = await supabase.rpc('reset_member_password', { p_vault: state.vault!.id, p_user: userId, p_password: password });
  if (error) throw error;
}

export async function removeMember(userId: string) {
  const { error } = await supabase.rpc('remove_member', { p_vault: state.vault!.id, p_user: userId });
  if (error) throw error;
  set((s) => ({ members: s.members.filter((m) => m.userId !== userId) }));
}

export async function setRole(userId: string, role: Role) {
  const { error } = await supabase.rpc('set_role', { p_vault: state.vault!.id, p_user: userId, p_role: role });
  if (error) throw error;
  set((s) => ({ members: s.members.map((m) => (m.userId === userId ? { ...m, role } : m)) }));
}

export async function setDisplayName(name: string) {
  const clean = name.trim().slice(0, 40);
  const { error } = await supabase.from('members').update({ display_name: clean || null }).eq('vault_id', state.vault!.id).eq('user_id', state.userId!);
  if (error) throw error;
  set((s) => ({ members: s.members.map((m) => (m.userId === s.userId ? { ...m, displayName: clean || null } : m)), me: s.me ? { ...s.me, displayName: clean || null } : s.me }));
}

export async function renameVault(name: string) {
  const clean = name.trim().slice(0, 80);
  if (!clean) return;
  const { error } = await supabase.from('vaults').update({ name: clean }).eq('id', state.vault!.id);
  if (error) throw error;
  set((s) => ({ vault: s.vault ? { ...s.vault, name: clean } : s.vault }));
}

export async function createConnectorKey(label: string): Promise<string> {
  const k = newConnectorKey();
  const hash = await sha256Hex(k);
  const { data, error } = await supabase
    .from('connector_tokens')
    .insert({ vault_id: state.vault!.id, label: label.trim().slice(0, 40) || 'Connector', token_hash: hash })
    .select('id, label, created_at, last_used_at')
    .single();
  if (error) throw error;
  set((s) => ({ tokens: [...s.tokens, { id: data.id, label: data.label, createdAt: data.created_at, lastUsedAt: data.last_used_at }] }));
  return k;
}

export async function revokeConnectorKey(id: string) {
  const { error } = await supabase.from('connector_tokens').delete().eq('id', id);
  if (error) throw error;
  set((s) => ({ tokens: s.tokens.filter((t) => t.id !== id) }));
}

export async function notify(kind: 'message' | 'entry', id: string) {
  try {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    if (!token) return;
    await fetch('/api/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind, id }),
      keepalive: true,
    });
  } catch {
  }
}

export function nameOf(userId: string | null | undefined, members: Member[]): string {
  if (!userId) return 'Someone';
  const m = members.find((x) => x.userId === userId);
  return m?.displayName || m?.username || 'Someone';
}

export function useCatalog() {
  const entries = useVault((s) => s.entries);
  return useMemo(() => {
    const m = new Map<string, string>();
    Object.values(entries)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .forEach((e, i) => m.set(e.id, String(i + 1).padStart(3, '0')));
    return m;
  }, [entries]);
}

export async function changePassphrase(current: string, next: string, remember: boolean, progress: (label: string) => void = () => {}) {
  const v = state.vault!;
  if (state.me?.role !== 'owner') throw new Error('Only an owner can change the vault passphrase.');
  const fresh = tidyPassphrase(next);
  if (passphraseBits(fresh) < 60) throw new Error('Pick a longer new passphrase. Six random words works well.');
  progress('Checking the current passphrase');
  const { data: live, error: liveErr } = await supabase.from('vaults').select('kdf, verifier').eq('id', v.id).single();
  if (liveErr || !live) throw liveErr || new Error('Vault missing');
  const oldKdf = live.kdf as Kdf;
  const oldVerifier = live.verifier as Sealed;
  const oldKey = await findKey(current, oldKdf, oldVerifier);
  if (!oldKey) throw new Error("The current passphrase isn't right.");
  const kdf = newKdf();
  const newKey = await deriveKey(fresh, kdf);
  const verifier = await makeVerifier(newKey);

  rekeying = true;
  try {
    await rekey(v, oldKdf, oldKey, kdf, newKey, verifier, remember, progress);
  } finally {
    rekeying = false;
  }
}

async function rekey(v: Vault, oldKdf: Kdf, oldKey: CryptoKey, kdf: Kdf, newKey: CryptoKey, verifier: Sealed, remember: boolean, progress: (label: string) => void) {
  progress('Reading everything in the vault');
  const [e, u, m, st, rx, av] = await Promise.all([
    supabase.from('entries').select('id, open, plain, iv, ct').eq('vault_id', v.id),
    supabase.from('updates').select('id, iv, ct').eq('vault_id', v.id).is('plain', null),
    supabase.from('messages').select('id, iv, ct').eq('vault_id', v.id),
    supabase.from('stickers').select('id, iv, ct').eq('vault_id', v.id),
    supabase.from('reactions').select('id, iv, ct').eq('vault_id', v.id),
    supabase.from('avatars').select('id, iv, ct').eq('vault_id', v.id),
  ]);
  const readErr = e.error || u.error || m.error || st.error || rx.error || av.error;
  if (readErr) throw readErr;
  const entryRows = (e.data || []) as { id: string; open: boolean; plain: Partial<EntryData> | null; iv: string | null; ct: string | null }[];
  const updateRows = (u.data || []) as { id: string; iv: string; ct: string }[];
  const messageRows = (m.data || []) as { id: string; iv: string; ct: string }[];
  const stickerRows = (st.data || []) as { id: string; iv: string; ct: string }[];
  const reactionRows = (rx.data || []) as { id: string; iv: string; ct: string }[];
  const avatarRows = (av.data || []) as { id: string; iv: string; ct: string }[];

  progress('Locking it all with the new passphrase');
  const fail = (what: string) => new Error(`${what} could not be unlocked with the current passphrase, so nothing was changed.`);
  const uploaded: string[] = [];
  const replaced: string[] = [];
  const moves = new Map<string, Promise<{ path: string; iv: string }>>();
  const move = (path: string, iv: string, what: string) => {
    let p = moves.get(path);
    if (!p) {
      p = moveSealed(oldKey, newKey, v.id, path, iv, what).then((r) => {
        uploaded.push(r.path);
        replaced.push(path);
        return r;
      });
      moves.set(path, p);
    }
    return p;
  };
  try {
    const entries: Record<string, unknown>[] = [];
    for (const r of entryRows) {
      let data: Partial<EntryData>;
      try {
        data = r.open ? r.plain || {} : await open<Partial<EntryData>>(oldKey, { iv: r.iv!, ct: r.ct! }, `entries:${r.id}`);
      } catch {
        throw fail('An idea or project');
      }
      const images = Array.isArray(data.images) ? (data.images as ImageRef[]) : [];
      let changed = false;
      const nextImages: ImageRef[] = [];
      for (const img of images) {
        if (!img?.iv) {
          nextImages.push(img);
          continue;
        }
        const got = await supabase.storage.from(BUCKET).download(img.path);
        if (got.error || !got.data) throw new Error('A photo could not be read, so nothing was changed.');
        let plain: ArrayBuffer;
        try {
          plain = await openBytes(oldKey, unb64(img.iv), await got.data.arrayBuffer(), `files:${img.path}`);
        } catch {
          throw fail('A photo');
        }
        const path = `${v.id}/${crypto.randomUUID()}`;
        const sealed = await sealBytes(newKey, new Uint8Array(plain), `files:${path}`);
        const put = await supabase.storage.from(BUCKET).upload(path, new Blob([sealed.ct], { type: 'application/octet-stream' }), { contentType: 'application/octet-stream', upsert: false });
        if (put.error) throw put.error;
        uploaded.push(path);
        replaced.push(img.path);
        nextImages.push({ ...img, path, iv: b64(sealed.iv) });
        changed = true;
      }
      const nextData = changed ? { ...data, images: nextImages } : data;
      if (r.open) {
        if (changed) entries.push({ id: r.id, open: true, plain: nextData, prev: r.plain });
      } else {
        const s = await seal(newKey, nextData, `entries:${r.id}`);
        entries.push({ id: r.id, open: false, iv: s.iv, ct: s.ct, prev: r.ct });
      }
    }
    const updates: Record<string, unknown>[] = [];
    for (const r of updateRows) {
      let body: unknown;
      try {
        body = await open(oldKey, r, `updates:${r.id}`);
      } catch {
        throw fail('A progress note');
      }
      updates.push({ id: r.id, prev: r.ct, ...(await seal(newKey, body, `updates:${r.id}`)) });
    }
    const messages: Record<string, unknown>[] = [];
    for (const r of messageRows) {
      let body: { files?: Attachment[]; sticker?: StickerRef } & Record<string, unknown>;
      try {
        body = await open(oldKey, r, `messages:${r.id}`);
      } catch {
        throw fail('A message');
      }
      if (Array.isArray(body.files) && body.files.length) {
        const files: Attachment[] = [];
        for (const f of body.files) {
          if (!f?.iv || typeof f.path !== 'string' || !f.path.startsWith(`${v.id}/`)) {
            files.push(f);
            continue;
          }
          files.push({ ...f, ...(await move(f.path, f.iv, 'A file in chat')) });
        }
        body = { ...body, files };
      }
      const sref = body.sticker;
      if (sref && typeof sref.path === 'string' && typeof sref.iv === 'string' && sref.path.startsWith(`${v.id}/`)) {
        body = { ...body, sticker: { ...sref, ...(await move(sref.path, sref.iv, 'A sticker')) } };
      }
      messages.push({ id: r.id, prev: r.ct, ...(await seal(newKey, body, `messages:${r.id}`)) });
    }

    const stickers: Record<string, unknown>[] = [];
    for (const r of stickerRows) {
      let body: { path: string; iv: string; type: string };
      try {
        body = await open(oldKey, r, `stickers:${r.id}`);
      } catch {
        throw fail('A sticker');
      }
      const next = typeof body.path === 'string' && body.path.startsWith(`${v.id}/`) ? { ...body, ...(await move(body.path, body.iv, 'A sticker')) } : body;
      stickers.push({ id: r.id, prev: r.ct, ...(await seal(newKey, next, `stickers:${r.id}`)) });
    }

    const reactions: Record<string, unknown>[] = [];
    for (const r of reactionRows) {
      let body: unknown;
      try {
        body = await open(oldKey, r, `reactions:${r.id}`);
      } catch {
        throw fail('A reaction');
      }
      reactions.push({ id: r.id, prev: r.ct, ...(await seal(newKey, body, `reactions:${r.id}`)) });
    }

    const avatars: Record<string, unknown>[] = [];
    for (const r of avatarRows) {
      let body: { path: string; iv: string; type: string };
      try {
        body = await open(oldKey, r, `avatars:${r.id}`);
      } catch {
        throw fail('A profile picture');
      }
      const next = typeof body.path === 'string' && body.path.startsWith(`${v.id}/`) ? { ...body, ...(await move(body.path, body.iv, 'A profile picture')) } : body;
      avatars.push({ id: r.id, prev: r.ct, ...(await seal(newKey, next, `avatars:${r.id}`)) });
    }

    progress('Saving');
    const { error } = await supabase.rpc('rekey_vault', {
      p_vault: v.id,
      p_old_salt: oldKdf.salt,
      p_kdf: kdf,
      p_verifier: verifier,
      p_entries: entries,
      p_updates: updates,
      p_messages: messages,
      p_stickers: stickers,
      p_reactions: reactions,
      p_avatars: avatars,
    });
    if (error) throw new Error(/changed_elsewhere/.test(error.message) ? 'Something was added or changed while this ran. Nothing was changed, so try again.' : error.message);
  } catch (x) {
    if (uploaded.length) await supabase.storage.from(BUCKET).remove(uploaded).catch(() => {});
    throw x;
  }

  if (replaced.length) await supabase.storage.from(BUCKET).remove(replaced).catch(() => {});
  key = newKey;
  await forgetKeys();
  if (remember) await saveKey(v.id, newKey);
  set({ vault: { ...v, kdf, verifier }, notice: null });
  await refreshAll();
}
