import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as webpush from 'web-push';
import { db, serverKey } from './_db.js';

type Target = { vapid_public: string | null; vapid_private: string | null; subs: { endpoint: string; p256dh: string; auth: string }[] };

// Sends a push to everyone else in the vault after a message or a new idea.
// The server can't read the content (it's encrypted), so the notification
// only says who did what.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).end();
  const asUser = db(token);
  const server = db();
  if (!asUser || !server || !serverKey()) return res.status(503).json({ error: 'not configured' });

  const { data: who } = await asUser.auth.getUser(token);
  const user = who?.user;
  if (!user) return res.status(401).end();

  const { kind, id } = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
  if (!['message', 'entry'].includes(kind) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).end();

  // Read as the person, so the access rules decide what they can see.
  const table = kind === 'message' ? 'messages' : 'entries';
  const actorCol = kind === 'message' ? 'sender' : 'created_by';
  const { data: row } = await asUser.from(table).select(`vault_id, created_at, ${actorCol}, ${kind === 'message' ? 'channel' : 'kind'}`).eq('id', id).single();
  const r = row as Record<string, string> | null;
  if (!r || r[actorCol] !== user.id) return res.status(404).end();
  if (Date.now() - new Date(r.created_at).getTime() > 5 * 60 * 1000) return res.status(409).end();

  const { data: me } = await asUser.from('members').select('display_name, username').eq('vault_id', r.vault_id).eq('user_id', user.id).single();
  if (!me) return res.status(403).end();
  const name = me.display_name || me.username;

  const { data: t, error } = await server.rpc('push_targets', { p_key: serverKey(), p_vault: r.vault_id, p_exclude: user.id });
  const target = t as Target | null;
  if (error || !target?.vapid_public || !target.vapid_private) return res.status(200).json({ sent: 0 });
  const origin = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  webpush.setVapidDetails(origin, target.vapid_public, target.vapid_private);

  const payload =
    kind === 'message'
      ? { title: name, body: r.channel === 'general' ? 'New message' : 'New message in a project thread', url: `/chat/${r.channel}`, tag: `chat-${r.channel}` }
      : { title: name, body: r.kind === 'project' ? 'Added a new project' : 'Added a new idea', url: `/item/${id}`, tag: `entry-${id}` };

  let sent = 0;
  await Promise.all(
    target.subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'normal' });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await server.rpc('push_drop', { p_key: serverKey(), p_endpoint: s.endpoint });
      }
    }),
  );
  return res.status(200).json({ sent });
}
