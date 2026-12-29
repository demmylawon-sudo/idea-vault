import { beforeAll, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = { vaults: [], members: [], entries: [], updates: [], messages: [], stickers: [], reactions: [], avatars: [], chat_reads: [], invites: [], connector_tokens: [] };
const rpcCalls: { fn: string; a: Row }[] = [];
const files = new Map<string, Uint8Array>();
const hooks: { beforeRpc?: () => void } = {};
const USER = '00000000-0000-4000-8000-000000000001';
const VAULT = '00000000-0000-4000-8000-0000000000aa';

class Query implements PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> {
  private filters: ((r: Row) => boolean)[] = [];
  private one = false;
  private patch: Row | null = null;
  private insertRows: Row[] | null = null;
  private del = false;
  constructor(private table: string) {}
  select() { return this; }
  order() { return this; }
  limit() { return this; }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
  is(k: string, v: unknown) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  gt(k: string, v: string) { this.filters.push((r) => String(r[k]) > v); return this; }
  single() { this.one = true; return this; }
  update(p: Row) { this.patch = p; return this; }
  insert(r: Row | Row[]) { this.insertRows = Array.isArray(r) ? r : [r]; return this; }
  delete() { this.del = true; return this; }
  then<A, B>(ok?: ((v: { data: unknown; error: { message: string; code?: string } | null }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve(this.run()).then(ok, bad);
  }
  private run() {
    const rows = db[this.table];
    if (this.insertRows) {
      for (const r of this.insertRows) {
        const err = kidError(this.table, r);
        if (err) return { data: null, error: { message: err } };
        if (this.table === 'reactions' && rows.some((x) => x.message_id === r.message_id && (x.user_id ?? USER) === (r.user_id ?? USER))) return { data: null, error: { message: 'duplicate', code: '23505' } };
      }
      const added = this.insertRows.map((r) => ({ created_at: '2026-01-05T10:00:00.123456+00:00', ...(['reactions', 'avatars'].includes(this.table) ? { user_id: USER } : {}), ...r }));
      rows.push(...added);
      const out = added.map((r) => structuredClone(r));
      return { data: this.one ? out[0] : out, error: null };
    }
    const hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.del) {
      db[this.table] = rows.filter((r) => !hit.includes(r));
      return { data: null, error: null };
    }
    if (this.patch) {
      for (const r of hit) {
        const err = kidError(this.table, { ...r, ...this.patch });
        if (err) return { data: null, error: { message: err } };
      }
      hit.forEach((r) => Object.assign(r, this.patch));
      return { data: null, error: null };
    }
    const data = hit.map((r) => structuredClone(r));
    return this.one ? { data: data[0] ?? null, error: data[0] ? null : { message: 'not found' } } : { data, error: null };
  }
}

function kidError(table: string, r: Row) {
  if (!['entries', 'updates', 'messages', 'stickers', 'reactions', 'avatars'].includes(table) || !r.ct) return null;
  const salt = (db.vaults[0].kdf as { salt: string }).salt;
  return r.kid === salt ? null : 'passphrase_changed: The vault passphrase was changed.';
}

function rekey(a: Row) {
  hooks.beforeRpc?.();
  const v = db.vaults[0];
  if ((v.kdf as { salt: string }).salt !== a.p_old_salt) return { message: 'changed_elsewhere' };
  const pe = a.p_entries as Row[];
  const pu = a.p_updates as Row[];
  const pm = a.p_messages as Row[];
  const ps = (a.p_stickers || []) as Row[];
  const pr = (a.p_reactions || []) as Row[];
  const pa = (a.p_avatars || []) as Row[];
  const covered = (rows: Row[], list: Row[]) => rows.every((r) => list.some((x) => x.id === r.id && x.prev === r.ct));
  if (!covered(db.entries.filter((r) => !r.open), pe.filter((x) => !x.open))) return { message: 'changed_elsewhere' };
  if (!covered(db.updates.filter((r) => r.plain == null), pu)) return { message: 'changed_elsewhere' };
  if (!covered(db.messages, pm)) return { message: 'changed_elsewhere' };
  if (!covered(db.stickers, ps)) return { message: 'changed_elsewhere' };
  if (!covered(db.reactions, pr)) return { message: 'changed_elsewhere' };
  if (!covered(db.avatars, pa)) return { message: 'changed_elsewhere' };
  const salt = (a.p_kdf as { salt: string }).salt;
  for (const x of pe) {
    const r = db.entries.find((e) => e.id === x.id)!;
    if (x.open) r.plain = x.plain;
    else Object.assign(r, { iv: x.iv, ct: x.ct, kid: salt });
  }
  for (const x of pu) Object.assign(db.updates.find((e) => e.id === x.id)!, { iv: x.iv, ct: x.ct, kid: salt });
  for (const x of pm) Object.assign(db.messages.find((e) => e.id === x.id)!, { iv: x.iv, ct: x.ct, kid: salt });
  for (const x of ps) Object.assign(db.stickers.find((e) => e.id === x.id)!, { iv: x.iv, ct: x.ct, kid: salt });
  for (const x of pr) Object.assign(db.reactions.find((e) => e.id === x.id)!, { iv: x.iv, ct: x.ct, kid: salt });
  for (const x of pa) Object.assign(db.avatars.find((e) => e.id === x.id)!, { iv: x.iv, ct: x.ct, kid: salt });
  Object.assign(v, { kdf: a.p_kdf, verifier: a.p_verifier });
  return null;
}

const channel = { on: () => channel, subscribe: () => channel };

vi.mock('../src/lib/supabase', () => ({
  configured: true,
  supabase: {
    from: (t: string) => new Query(t),
    rpc: async (fn: string, a: Row) => {
      rpcCalls.push({ fn, a });
      return fn === 'rekey_vault' ? { data: null, error: rekey(a) } : { data: true, error: null };
    },
    channel: () => channel,
    removeChannel: () => {},
    auth: {
      getSession: async () => ({ data: { session: { user: { id: USER, user_metadata: { username: 'lawon' } }, access_token: 't' } } }),
      onAuthStateChange: () => {},
    },
    storage: {
      from: () => ({
        download: async (p: string) => (files.has(p) ? { data: new Blob([files.get(p)!.slice()]), error: null } : { data: null, error: { message: 'missing' } }),
        upload: async (p: string, b: Blob) => {
          files.set(p, new Uint8Array(await b.arrayBuffer()));
          return { error: null };
        },
        remove: async (ps: string[]) => {
          ps.forEach((p) => files.delete(p));
          return { error: null };
        },
      }),
    },
  },
}));

vi.mock('../src/lib/keystore', () => ({ saveKey: async () => {}, loadKey: async () => null, forgetKeys: async () => {} }));

const g = globalThis as unknown as Record<string, unknown>;
g.window = { addEventListener: () => {} };
g.document = { addEventListener: () => {}, visibilityState: 'visible' };
g.fetch = async () => new Response(null);

const crypto = await import('../src/lib/crypto');
type Kdf = import('../src/lib/crypto').Kdf;
type Sealed = import('../src/lib/crypto').Sealed;
const store = await import('../src/lib/store');

const OLD = 'amber river stone cloud maple tiger';
const NEW = 'violet harbor pencil orbit meadow lantern';
const photo = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

async function seed() {
  const kdf = { ...crypto.newKdf(), iterations: 2000 };
  const k = await crypto.deriveKey(OLD, kdf);
  db.vaults.push({ id: VAULT, name: 'Test', kdf, verifier: await crypto.makeVerifier(k) });
  db.members.push({ vault_id: VAULT, user_id: USER, username: 'lawon', display_name: 'Lawon', role: 'owner', created_at: '2026-01-01' });
  const img = async (id: string) => {
    const path = `${VAULT}/${id}`;
    const s = await crypto.sealBytes(k, photo, `files:${path}`);
    files.set(path, new Uint8Array(s.ct));
    return { path, w: 1, h: 1, iv: crypto.b64(s.iv) };
  };
  const ids = ['10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003'];
  const base = { vault_id: VAULT, kind: 'project', created_by: USER, updated_by: USER, created_at: '2026-01-01', updated_at: '2026-01-02' };
  const e1 = await crypto.seal(k, { title: 'Yavo', images: [await img('p1')] }, `entries:${ids[0]}`);
  db.entries.push({ ...base, id: ids[0], open: false, plain: null, ...e1, kid: kdf.salt });
  const e2 = await crypto.seal(k, { title: 'Longday' }, `entries:${ids[1]}`);
  db.entries.push({ ...base, id: ids[1], open: false, plain: null, ...e2, kid: kdf.salt });
  db.entries.push({ ...base, id: ids[2], open: true, plain: { title: 'Exam Twin', images: [await img('p2')] }, iv: null, ct: null, kid: null });
  const u1 = await crypto.seal(k, { text: 'halfway' }, 'updates:u1');
  db.updates.push({ id: 'u1', vault_id: VAULT, entry_id: ids[0], plain: null, ...u1, kid: kdf.salt, created_by: USER, created_at: '2026-01-02' });
  const m1 = await crypto.seal(k, { text: 'hello' }, 'messages:m1');
  db.messages.push({ id: 'm1', vault_id: VAULT, channel: 'general', ...m1, kid: kdf.salt, sender: USER, created_at: '2026-01-02' });
  return ids;
}

let ids: string[] = [];
beforeAll(async () => {
  ids = await seed();
  await store.boot();
});

describe('vault passphrase', () => {
  it('cleans up what phones add to a typed passphrase', () => {
    expect(crypto.tidyPassphrase('  amber\u00A0river  stone\u2014cloud \u2018x\u2019 \u201Cy\u201D ')).toBe('amber river stone-cloud \'x\' "y"');
    expect(crypto.passphraseVariants('Amber river ')).toEqual(['Amber river ', 'Amber river', 'amber river']);
  });

  it('unlocks with spaces and a capital letter the keyboard added, and refuses a wrong one', async () => {
    expect(store.getState().phase).toBe('locked');
    expect(await store.unlock('nope nope nope', false)).toBe(false);
    expect(await store.unlock(` ${OLD[0].toUpperCase()}${OLD.slice(1)}  `, false)).toBe(true);
    expect(store.getState().phase).toBe('ready');
    expect(Object.values(store.getState().entries).map((e) => e.data.title).sort()).toEqual(['Exam Twin', 'Longday', 'Yavo']);
  }, 60000);

  it('sends photos, documents, voice notes and stickers encrypted, and deleting a message removes its files', async () => {
    const k = store.getKey()!;
    const doc = new Uint8Array([9, 8, 7, 6, 5]);
    const voice = new Uint8Array([4, 4, 4, 4]);
    const before = files.size;
    await store.sendMessage('general', 'look', undefined, [
      { blob: new Blob([doc], { type: 'application/pdf' }), name: 'plan.pdf', type: 'application/pdf', kind: 'file' },
      { blob: new Blob([voice], { type: 'audio/mp4' }), name: 'Voice note.m4a', type: 'audio/mp4', kind: 'audio', secs: 3 },
    ]);
    const row = db.messages[db.messages.length - 1];
    const body = await crypto.open<{ text: string; files: { path: string; iv: string; name: string; kind: string; size: number }[] }>(k, row as Sealed, `messages:${row.id}`);
    expect(body.text).toBe('look');
    expect(body.files.map((f) => [f.name, f.kind, f.size])).toEqual([['plan.pdf', 'file', 5], ['Voice note.m4a', 'audio', 4]]);
    for (const f of body.files) {
      expect(f.path.startsWith(`${VAULT}/`)).toBe(true);
      const stored = files.get(f.path)!;
      expect(stored.length).toBeGreaterThan(16);
      expect(Buffer.from(stored).includes(Buffer.from(doc))).toBe(false);
    }
    const pdf = await crypto.openBytes(k, crypto.unb64(body.files[0].iv), files.get(body.files[0].path)!.slice().buffer, `files:${body.files[0].path}`);
    expect(new Uint8Array(pdf)).toEqual(doc);
    expect(files.size).toBe(before + 2);
    await store.deleteMessage(row.id as string);
    expect(files.size).toBe(before);

    await expect(store.sendMessage('general', '', undefined, [{ blob: new Blob([new Uint8Array(26 * 1024 * 1024)]), name: 'big.mov', type: 'video/quicktime', kind: 'file' }])).rejects.toThrow(/25 MB/);
    expect(files.size).toBe(before);

    await store.sendMessage('general', 'keep', undefined, [{ blob: new Blob([doc], { type: 'application/pdf' }), name: 'keep.pdf', type: 'application/pdf', kind: 'file' }]);
    const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 1, 2, 3]);
    const st = await store.addSticker({ blob: new Blob([gif], { type: 'image/gif' }), name: 'sticker', type: 'image/gif', kind: 'image' });
    expect(db.stickers.length).toBe(1);
    expect(await crypto.open(k, db.stickers[0] as Sealed, `stickers:${st.id}`)).toEqual({ path: st.path, iv: st.iv, type: 'image/gif' });
    await store.sendSticker('general', { path: st.path, iv: st.iv, type: st.type });
    await store.sendSticker('general', { builtin: 'thumbs-up' });
    const sm = db.messages.slice(-2);
    expect(await crypto.open(k, sm[0] as Sealed, `messages:${sm[0].id}`)).toEqual({ text: '', sticker: { path: st.path, iv: st.iv, type: 'image/gif' } });
    expect(await crypto.open(k, sm[1] as Sealed, `messages:${sm[1].id}`)).toEqual({ text: '', sticker: { builtin: 'thumbs-up' } });
    await store.deleteMessage(sm[0].id as string);
    expect(files.has(st.path)).toBe(true);
    await store.sendSticker('general', { path: st.path, iv: st.iv, type: st.type });
  }, 60000);

  it('reacts once per person, switches and removes, and shows who has seen a message', async () => {
    const k = store.getKey()!;
    await store.sendMessage('general', 'react to me');
    const msg = Object.values(store.getState().messages).find((m) => m.text === 'react to me')!;
    expect(msg.pending).toBeUndefined();
    expect(msg.createdAt).toBe('2026-01-05T10:00:00.123456+00:00');
    await store.react(msg.id, '❤️');
    expect(db.reactions.length).toBe(1);
    const rid = db.reactions[0].id as string;
    expect(await crypto.open(k, db.reactions[0] as Sealed, `reactions:${rid}`)).toEqual({ e: '❤️', m: msg.id });
    await store.react(msg.id, '😂');
    expect(db.reactions.length).toBe(1);
    expect(db.reactions[0].id).toBe(rid);
    expect(await crypto.open(k, db.reactions[0] as Sealed, `reactions:${rid}`)).toEqual({ e: '😂', m: msg.id });
    expect(Object.values(store.getState().reactions).map((r) => r.emoji)).toEqual(['😂']);
    await store.react(msg.id, '😂');
    expect(db.reactions.length).toBe(0);
    expect(Object.values(store.getState().reactions).length).toBe(0);
    await store.react(msg.id, '👍');
    expect(db.reactions.length).toBe(1);

    const TANAKA = '00000000-0000-4000-8000-000000000002';
    const members = [...store.getState().members, { userId: TANAKA, username: 'tanaka', displayName: 'Tanaka', role: 'member' as const, createdAt: '2026-01-01' }];
    const at = msg.createdAt;
    const key = store.readKey('general', TANAKA);
    expect(store.receiptOf({ ...msg, pending: true }, { members, reads: {} })).toBe('pending');
    expect(store.receiptOf(msg, { members: store.getState().members, reads: {} })).toBe('sent');
    expect(store.receiptOf(msg, { members, reads: {} })).toBe('sent');
    expect(store.receiptOf(msg, { members, reads: { [key]: { channel: 'general', userId: TANAKA, delivered: '2026-01-05 10:00:00.123+00', seen: null } } })).toBe('delivered');
    expect(store.receiptOf(msg, { members, reads: { [key]: { channel: 'general', userId: TANAKA, delivered: at, seen: at } } })).toBe('seen');
    expect(store.receiptOf(msg, { members, reads: { [key]: { channel: 'general', userId: TANAKA, delivered: '2026-01-05T09:59:59Z', seen: '2026-01-05T09:59:59Z' } } })).toBe('sent');
    expect(store.receiptsByPerson(msg, { members, reads: { [key]: { channel: 'general', userId: TANAKA, delivered: at, seen: null } } })).toEqual([{ userId: TANAKA, state: 'delivered' }]);
  }, 60000);

  it('sets, replaces and removes a profile picture, encrypted', async () => {
    const k = store.getKey()!;
    const before = files.size;
    await store.setAvatar({ blob: new Blob([new Uint8Array([1, 1, 1])], { type: 'image/jpeg' }), name: 'me.jpg', type: 'image/jpeg', kind: 'image' });
    expect(db.avatars.length).toBe(1);
    const id = db.avatars[0].id as string;
    const first = await crypto.open<{ path: string; iv: string; type: string }>(k, db.avatars[0] as Sealed, `avatars:${id}`);
    expect(files.has(first.path)).toBe(true);
    await store.setAvatar({ blob: new Blob([new Uint8Array([2, 2, 2, 2])], { type: 'image/jpeg' }), name: 'me.jpg', type: 'image/jpeg', kind: 'image' });
    expect(db.avatars.length).toBe(1);
    expect(db.avatars[0].id).toBe(id);
    const second = await crypto.open<{ path: string; iv: string }>(k, db.avatars[0] as Sealed, `avatars:${id}`);
    expect(second.path).not.toBe(first.path);
    expect(files.has(first.path)).toBe(false);
    expect(new Uint8Array(await crypto.openBytes(k, crypto.unb64(second.iv), files.get(second.path)!.slice().buffer, `files:${second.path}`))).toEqual(new Uint8Array([2, 2, 2, 2]));
    expect(store.getState().avatars[USER].path).toBe(second.path);
    expect(files.size).toBe(before + 1);
    await store.setAvatar(null);
    expect(db.avatars.length).toBe(0);
    expect(files.size).toBe(before);
    await store.setAvatar({ blob: new Blob([new Uint8Array([3, 3, 3])], { type: 'image/jpeg' }), name: 'me.jpg', type: 'image/jpeg', kind: 'image' });
  }, 60000);

  it('changes nothing when the current passphrase is wrong', async () => {
    const before = JSON.stringify(db);
    await expect(store.changePassphrase('wrong words here', NEW, false)).rejects.toThrow(/current passphrase/);
    expect(JSON.stringify(db)).toBe(before);
  }, 60000);

  it('changes nothing and cleans up photos when something is added mid change', async () => {
    const before = JSON.stringify(db);
    const fileCount = files.size;
    hooks.beforeRpc = () => {
      hooks.beforeRpc = undefined;
      db.messages.push({ id: 'm2', vault_id: VAULT, channel: 'general', iv: 'x', ct: 'y', kid: 'z', sender: USER, created_at: '2026-01-03' });
    };
    await expect(store.changePassphrase(OLD, NEW, false)).rejects.toThrow(/try again/);
    db.messages = db.messages.filter((m) => m.id !== 'm2');
    expect(JSON.stringify(db)).toBe(before);
    expect(files.size).toBe(fileCount);
  }, 60000);

  it('locks everything with the new passphrase and keeps every item', async () => {
    const oldSalt = (db.vaults[0].kdf as { salt: string }).salt;
    await store.changePassphrase(OLD, `  ${NEW.replace(' ', '\u00A0')} `, false);
    const v = db.vaults[0] as { kdf: Kdf; verifier: Sealed };
    expect(v.kdf.salt).not.toBe(oldSalt);
    const nk = await crypto.deriveKey(NEW, v.kdf);
    expect(await crypto.checkVerifier(nk, v.verifier)).toBe(true);
    const e1 = await crypto.open<{ title: string; images: { path: string; iv: string }[] }>(nk, db.entries[0] as Sealed, `entries:${ids[0]}`);
    expect(e1.title).toBe('Yavo');
    const pic = await crypto.openBytes(nk, crypto.unb64(e1.images[0].iv), files.get(e1.images[0].path)!.slice().buffer, `files:${e1.images[0].path}`);
    expect(new Uint8Array(pic)).toEqual(photo);
    expect(files.has(`${VAULT}/p1`)).toBe(false);
    const openImg = (db.entries[2].plain as { images: { path: string; iv: string }[] }).images[0];
    expect(openImg.path).not.toBe(`${VAULT}/p2`);
    expect(new Uint8Array(await crypto.openBytes(nk, crypto.unb64(openImg.iv), files.get(openImg.path)!.slice().buffer, `files:${openImg.path}`))).toEqual(photo);
    expect(await crypto.open(nk, db.updates[0] as Sealed, 'updates:u1')).toEqual({ text: 'halfway' });
    expect(await crypto.open(nk, db.messages[0] as Sealed, 'messages:m1')).toEqual({ text: 'hello' });
    expect([...db.entries.slice(0, 2), ...db.updates, ...db.messages].every((r) => r.kid === v.kdf.salt)).toBe(true);
    expect(store.getState().phase).toBe('ready');
    expect(Object.values(store.getState().entries).every((e) => !e.broken)).toBe(true);
    const bodies = await Promise.all(db.messages.map((m) => crypto.open<{ text: string; files?: { path: string; iv: string }[]; sticker?: { path?: string; iv?: string; builtin?: string } }>(nk, m as Sealed, `messages:${m.id}`)));
    const keep = bodies.find((b) => b.text === 'keep')!;
    const kf = keep.files![0];
    expect(new Uint8Array(await crypto.openBytes(nk, crypto.unb64(kf.iv), files.get(kf.path)!.slice().buffer, `files:${kf.path}`))).toEqual(new Uint8Array([9, 8, 7, 6, 5]));
    const sticker = await crypto.open<{ path: string; iv: string }>(nk, db.stickers[0] as Sealed, `stickers:${db.stickers[0].id}`);
    const sent = bodies.filter((b) => b.sticker?.path);
    expect(sent.length).toBe(1);
    expect(sent[0].sticker!.path).toBe(sticker.path);
    expect(sent[0].sticker!.iv).toBe(sticker.iv);
    expect(new Uint8Array(await crypto.openBytes(nk, crypto.unb64(sticker.iv), files.get(sticker.path)!.slice().buffer, `files:${sticker.path}`))[0]).toBe(71);
    expect(bodies.some((b) => b.sticker?.builtin === 'thumbs-up')).toBe(true);
    expect([...files.keys()].filter((p) => p.startsWith(`${VAULT}/`)).length).toBe(5);
    expect(await crypto.open(nk, db.reactions[0] as Sealed, `reactions:${db.reactions[0].id}`)).toMatchObject({ e: '👍' });
    const av = await crypto.open<{ path: string; iv: string }>(nk, db.avatars[0] as Sealed, `avatars:${db.avatars[0].id}`);
    expect(new Uint8Array(await crypto.openBytes(nk, crypto.unb64(av.iv), files.get(av.path)!.slice().buffer, `files:${av.path}`))).toEqual(new Uint8Array([3, 3, 3]));
    expect([...db.reactions, ...db.avatars].every((r) => r.kid === v.kdf.salt)).toBe(true);
    expect(Object.values(store.getState().reactions).length).toBe(1);
    expect(store.getState().avatars[USER].path).toBe(av.path);
    expect(db.stickers.every((r) => r.kid === v.kdf.salt)).toBe(true);
    expect(Object.values(store.getState().stickers).length).toBe(1);
    await store.sendMessage('general', 'after the change');
    const last = db.messages[db.messages.length - 1];
    expect(await crypto.open(nk, last as Sealed, `messages:${last.id}`)).toEqual({ text: 'after the change' });
  }, 60000);

  it('asks for the new passphrase on a phone still using the old key', async () => {
    const v = db.vaults[0] as { kdf: Kdf };
    db.vaults[0].kdf = { ...v.kdf, salt: 'someoneelse' };
    await expect(store.sendMessage('general', 'stale')).rejects.toThrow(/just changed/);
    expect(store.getState().phase).toBe('locked');
    expect(store.getState().notice).toMatch(/changed/);
  }, 60000);
});
