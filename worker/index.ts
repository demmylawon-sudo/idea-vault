import { serveMcp, type Json } from '../server/mcp';
import { Supa, type Env } from './supabase';
import { generateVapidKeys, sendPush } from './webpush';

type Target = { vapid_public: string | null; vapid_private: string | null; subs: { endpoint: string; p256dh: string; auth: string; user_id?: string }[] };

const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'cache-control': 'no-store', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
  });

const configured = (env: Env) => Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY);

async function vapid(env: Env) {
  if (!configured(env) || !env.IDEA_VAULT_SERVER_KEY) return json(503, { error: 'not configured' });
  const k = await generateVapidKeys();
  try {
    const key = await new Supa(env).rpc<string>('push_vapid', { p_key: env.IDEA_VAULT_SERVER_KEY, p_public: k.publicKey, p_private: k.privateKey });
    if (!key) throw new Error();
    return json(200, { publicKey: key });
  } catch {
    return json(500, { error: 'push keys unavailable' });
  }
}

async function notify(req: Request, env: Env) {
  if (req.method !== 'POST') return json(405);
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json(401);
  if (!configured(env) || !env.IDEA_VAULT_SERVER_KEY) return json(503, { error: 'not configured' });
  const asUser = new Supa(env, token);
  const server = new Supa(env);
  const user = await asUser.user();
  if (!user) return json(401);

  const { kind, id } = ((await req.json().catch(() => null)) as { kind?: string; id?: string } | null) || {};
  if (!kind || !['message', 'entry'].includes(kind) || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return json(400);

  const table = kind === 'message' ? 'messages' : 'entries';
  const actorCol = kind === 'message' ? 'sender' : 'created_by';
  const r = await asUser.one<Record<string, string>>(table, `vault_id,created_at,${actorCol},${kind === 'message' ? 'channel' : 'kind'}`, { id });
  if (!r || r[actorCol] !== user.id) return json(404);
  if (Date.now() - new Date(r.created_at).getTime() > 5 * 60 * 1000) return json(409);

  const me = await asUser.one<{ display_name: string | null; username: string }>('members', 'display_name,username', { vault_id: r.vault_id, user_id: user.id });
  if (!me) return json(403);
  const name = me.display_name || me.username;

  let target: Target | null = null;
  try {
    target = await server.rpc<Target>('push_targets', { p_key: env.IDEA_VAULT_SERVER_KEY, p_vault: r.vault_id, p_exclude: user.id });
  } catch {
    target = null;
  }
  if (!target?.vapid_public || !target.vapid_private) return json(200, { sent: 0 });
  const keys = { subject: new URL(req.url).origin, publicKey: target.vapid_public, privateKey: target.vapid_private };

  const payload =
    kind === 'message'
      ? { title: name, body: r.channel === 'general' ? 'New message' : 'New message in a project thread', url: `/chat/${r.channel}`, tag: `chat-${r.channel}` }
      : { title: name, body: r.kind === 'project' ? 'Added a new project' : 'Added a new idea', url: `/item/${id}`, tag: `entry-${id}` };

  let sent = 0;
  const reached = new Set<string>();
  await Promise.all(
    target.subs.map(async (s) => {
      try {
        const status = await sendPush(s, JSON.stringify(payload), keys, { ttl: 60 * 60 * 24, urgency: 'normal' });
        if (status >= 200 && status < 300) {
          sent++;
          if (s.user_id) reached.add(s.user_id);
        }
        else if (status === 404 || status === 410) await server.rpc('push_drop', { p_key: env.IDEA_VAULT_SERVER_KEY, p_endpoint: s.endpoint });
      } catch {
        return;
      }
    }),
  );
  if (kind === 'message' && reached.size) {
    await server.rpc('push_delivered', { p_key: env.IDEA_VAULT_SERVER_KEY, p_message: id, p_users: [...reached] }).catch(() => null);
  }
  return json(200, { sent });
}

async function mcp(req: Request, env: Env, pathKey: string) {
  if (req.method === 'GET' || req.method === 'DELETE') return json(405, undefined, { allow: 'POST' });
  if (req.method !== 'POST') return json(405);
  if (!configured(env)) return json(503, { error: 'not configured' });
  const key = pathKey || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const supa = new Supa(env);
  const rpc = (op: string, args: Json) => supa.rpc<Json>('mcp_call', { p_key: key, p_op: op, p_args: args });
  const out = await serveMcp(key, rpc, await req.text());
  return json(out.status, out.body);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/api/vapid') return vapid(env);
    if (pathname === '/api/notify') return notify(req, env);
    if (pathname === '/api/mcp') return mcp(req, env, '');
    const m = pathname.match(/^\/api\/mcp\/([^/]+)$/);
    if (m) return mcp(req, env, decodeURIComponent(m[1]));
    if (pathname.startsWith('/api/')) return json(404);
    return env.ASSETS.fetch(req);
  },
};
