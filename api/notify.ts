import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import * as webpush from 'web-push';

// Sends a push to everyone else in the vault after a message or a new idea.
// The server can't read the content (it's encrypted), so the notification
// only says who did what.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end();
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) return res.status(503).json({ error: 'not configured' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).end();

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { data: who } = await admin.auth.getUser(token);
  const user = who?.user;
  if (!user) return res.status(401).end();

  const { kind, id } = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
  if (!['message', 'entry'].includes(kind) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).end();

  const table = kind === 'message' ? 'messages' : 'entries';
  const actorCol = kind === 'message' ? 'sender' : 'created_by';
  const { data: row } = await admin.from(table).select(`vault_id, created_at, ${actorCol}, ${kind === 'message' ? 'channel' : 'kind'}`).eq('id', id).single();
  const r = row as Record<string, string> | null;
  if (!r || r[actorCol] !== user.id) return res.status(404).end();
  if (Date.now() - new Date(r.created_at).getTime() > 5 * 60 * 1000) return res.status(409).end();

  const { data: me } = await admin.from('members').select('display_name, email').eq('vault_id', r.vault_id).eq('user_id', user.id).single();
  if (!me) return res.status(403).end();
  const name = me.display_name || String(me.email).split('@')[0];

  const { data: secrets } = await admin.from('app_secrets').select('key, value').in('key', ['vapid_public', 'vapid_private']);
  const pub = secrets?.find((s) => s.key === 'vapid_public')?.value;
  const priv = secrets?.find((s) => s.key === 'vapid_private')?.value;
  if (!pub || !priv) return res.status(200).json({ sent: 0 });
  const origin = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  webpush.setVapidDetails(origin, pub, priv);

  const payload =
    kind === 'message'
      ? { title: name, body: r.channel === 'general' ? 'New message' : 'New message in a project thread', url: `/chat/${r.channel}`, tag: `chat-${r.channel}` }
      : { title: name, body: r.kind === 'project' ? 'Added a new project' : 'Added a new idea', url: `/item/${id}`, tag: `entry-${id}` };

  const { data: subs } = await admin.from('push_subscriptions').select('endpoint, p256dh, auth, user_id').eq('vault_id', r.vault_id).neq('user_id', user.id);
  let sent = 0;
  await Promise.all(
    (subs || []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 60 * 60 * 24, urgency: 'normal' });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      }
    }),
  );
  return res.status(200).json({ sent });
}
