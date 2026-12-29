import { useSyncExternalStore } from 'react';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { supabase, configured } from './supabase';
import { checkVerifier, deriveKey, makeVerifier, newKdf, open, seal, newConnectorKey, sha256Hex, type Kdf, type Sealed } from './crypto';
import { forgetKeys, loadKey, saveKey } from './keystore';
import { blankEntry, type Entry, type EntryData, type Invite, type Kind, type Member, type Message, type Role, type UpdateNote, type Vault } from './types';

export type Phase = 'boot' | 'unconfigured' | 'signedOut' | 'setup' | 'notInvited' | 'locked' | 'loading' | 'ready';

// Sign-in uses a username. Supabase wants an email shape, so each username maps to
// an address on a reserved domain that can never receive mail. Nobody sees it.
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
  tokens: ConnectorToken[];
  online: boolean;
  error: string | null;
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
  tokens: [],
  online: true,
  error: null,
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

// Rows --------------------------------------------------------------------

type EntryRow = { id: string; vault_id: string; kind: Kind; open: boolean; plain: Partial<EntryData> | null; iv: string | null; ct: string | null; created_by: string; updated_by: string | null; created_at: string; updated_at: string };
type UpdateRow = { id: string; vault_id: string; entry_id: string; plain: { text: string; progress?: number; via?: string } | null; iv: string | null; ct: string | null; created_by: string; created_at: string };
type MessageRow = { id: string; vault_id: string; channel: string; iv: string; ct: string; sender: string; created_at: string };

async function entryFromRow(r: EntryRow): Promise<Entry> {
  const base = { id: r.id, kind: r.kind, open: r.open, createdBy: r.created_by, updatedBy: r.updated_by, createdAt: r.created_at, updatedAt: r.updated_at };
  try {
    const raw = r.open ? r.plain || {} : await open<Partial<EntryData>>(key!, { iv: r.iv!, ct: r.ct! }, `entries:${r.id}`);
    return { ...base, data: normalize(raw) };
  } catch {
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

async function messageFromRow(r: MessageRow): Promise<Message> {
  try {
    const body = await open<{ text: string; replyTo?: string }>(key!, { iv: r.iv, ct: r.ct }, `messages:${r.id}`);
    return { id: r.id, channel: r.channel, text: String(body.text || ''), replyTo: body.replyTo, sender: r.sender, createdAt: r.created_at };
  } catch {
    return { id: r.id, channel: r.channel, text: 'This message could not be unlocked.', sender: r.sender, createdAt: r.created_at, broken: true };
  }
}

const memberFromRow = (r: { user_id: string; username: string; display_name: string | null; role: Role; created_at: string }): Member => ({
  userId: r.user_id,
  username: r.username,
  displayName: r.display_name,
  role: r.role,
  createdAt: r.created_at,
});

// Boot and auth -------------------------------------------------------------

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
    if (document.visibilityState === 'visible' && state.phase === 'ready') refreshAll().catch(() => {});
  });
}

async function onSession(session: Session | null) {
  if (!session) {
    teardown();
    key = null;
    return set({ phase: 'signedOut', session: null, userId: null, username: null, vault: null, me: null, entries: {}, updates: {}, messages: {}, members: [] });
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

// Vault creation and unlocking ----------------------------------------------

export async function createVault(opts: { name: string; passphrase: string; displayName: string; seeds: { title: string; kind: Kind; summary?: string; stage?: EntryData['stage'] }[]; remember: boolean }) {
  const kdf = newKdf();
  const k = await deriveKey(opts.passphrase, kdf);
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
  const k = await deriveKey(passphrase, v.kdf);
  if (!(await checkVerifier(k, v.verifier))) return false;
  key = k;
  if (remember) await saveKey(v.id, k);
  await loadAll();
  return true;
}

export async function lock() {
  key = null;
  await forgetKeys();
  teardown();
  set({ phase: 'locked', entries: {}, updates: {}, messages: {} });
}

// Loading -------------------------------------------------------------------

async function loadAll() {
  set({ phase: 'loading' });
  await refreshAll();
  subscribe();
  set({ phase: 'ready' });
}

async function refreshAll() {
  const vid = state.vault!.id;
  const [e, u, m, mem, inv, tok] = await Promise.all([
    supabase.from('entries').select('*').eq('vault_id', vid),
    supabase.from('updates').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(2000),
    supabase.from('messages').select('*').eq('vault_id', vid).order('created_at', { ascending: false }).limit(1500),
    supabase.from('members').select('user_id, username, display_name, role, created_at').eq('vault_id', vid),
    supabase.from('invites').select('id, label, role, created_at, expires_at').eq('vault_id', vid).gt('expires_at', new Date().toISOString()),
    supabase.from('connector_tokens').select('id, label, created_at, last_used_at').eq('vault_id', vid),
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
  const members = (mem.data || []).map(memberFromRow);
  const me = members.find((x) => x.userId === state.userId) || state.me;
  if (!me) {
    // We were removed from the vault.
    await lock();
    return set({ phase: 'notInvited' });
  }
  set({
    entries,
    updates,
    messages,
    members,
    me,
    invites: (inv.data || []).map((r) => ({ id: r.id, label: r.label, role: r.role as Role, createdAt: r.created_at, expiresAt: r.expires_at })),
    tokens: (tok.data || []).map((r) => ({ id: r.id, label: r.label, createdAt: r.created_at, lastUsedAt: r.last_used_at })),
    error: null,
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
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => {
      const id = (p.old as { id: string }).id;
      set((s) => {
        const messages = { ...s.messages };
        delete messages[id];
        return { messages };
      });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `vault_id=eq.${vid}` }, () => refreshAll().catch(() => {}))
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

// Writes --------------------------------------------------------------------

async function body(id: string, data: EntryData, openToClaude: boolean) {
  if (openToClaude) return { open: true, plain: data, iv: null, ct: null };
  const s = await seal(key!, data, `entries:${id}`);
  return { open: false, plain: null, iv: s.iv, ct: s.ct };
}

export async function createEntry(kind: Kind, data: EntryData, openToClaude = false, opts: { silent?: boolean } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const row: Record<string, unknown> = { id, vault_id: state.vault!.id, kind, ...(await body(id, data, openToClaude)) };
  putEntry({ id, kind, open: openToClaude, data, createdBy: state.userId!, updatedBy: state.userId!, createdAt: now, updatedAt: now });
  const { error } = await supabase.from('entries').insert(row);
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
  const { error } = await supabase.from('entries').update({ kind: nextKind, ...(await body(id, data, cur.open)) }).eq('id', id);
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

// Switch "Claude can read" on or off. Progress notes move with the project.
export async function setOpen(id: string, openToClaude: boolean) {
  const cur = state.entries[id];
  if (!cur || cur.open === openToClaude) return;
  const { error } = await supabase.from('entries').update(await body(id, cur.data, openToClaude)).eq('id', id);
  if (error) throw error;
  putEntry({ ...cur, open: openToClaude });
  const notes = Object.values(state.updates).filter((u) => u.entryId === id);
  for (const n of notes) {
    const payload = { text: n.text, progress: n.progress, ...(n.viaConnector ? { via: n.viaConnector } : {}) };
    const patch = openToClaude ? { plain: payload, iv: null, ct: null } : { plain: null, ...(await seal(key!, payload, `updates:${n.id}`)) };
    await supabase.from('updates').update(patch).eq('id', n.id);
  }
}

export async function addUpdate(entryId: string, text: string, progress?: number) {
  const entry = state.entries[entryId];
  const id = crypto.randomUUID();
  const payload = { text, ...(progress !== undefined ? { progress } : {}) };
  const row: Record<string, unknown> = entry?.open
    ? { id, vault_id: state.vault!.id, entry_id: entryId, plain: payload }
    : { id, vault_id: state.vault!.id, entry_id: entryId, ...(await seal(key!, payload, `updates:${id}`)) };
  const note: UpdateNote = { id, entryId, text, progress, createdBy: state.userId!, createdAt: new Date().toISOString() };
  set((s) => ({ updates: { ...s.updates, [id]: note } }));
  const { error } = await supabase.from('updates').insert(row);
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

export async function sendMessage(channelId: string, text: string, replyTo?: string) {
  const id = crypto.randomUUID();
  const sealed = await seal(key!, { text, ...(replyTo ? { replyTo } : {}) }, `messages:${id}`);
  const msg: Message = { id, channel: channelId, text, replyTo, sender: state.userId!, createdAt: new Date().toISOString() };
  set((s) => ({ messages: { ...s.messages, [id]: msg } }));
  const { error } = await supabase.from('messages').insert({ id, vault_id: state.vault!.id, channel: channelId, ...sealed });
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

export async function deleteMessage(id: string) {
  set((s) => {
    const messages = { ...s.messages };
    delete messages[id];
    return { messages };
  });
  await supabase.from('messages').delete().eq('id', id);
}

// People --------------------------------------------------------------------

// Makes a one-time invite code. Only its hash is kept, so show it once.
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

// Connectors (Claude, Lovable) ---------------------------------------------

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

// Notifications ---------------------------------------------------------------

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
    /* notifications are best effort */
  }
}

// Helpers for screens ---------------------------------------------------------

export function nameOf(userId: string | null | undefined, members: Member[]): string {
  if (!userId) return 'Someone';
  const m = members.find((x) => x.userId === userId);
  return m?.displayName || m?.username || 'Someone';
}
