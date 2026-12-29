import type { VercelRequest, VercelResponse } from '@vercel/node';
import { db } from './_db.js';
import { serveMcp, type Json } from '../server/mcp.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'GET' || req.method === 'DELETE') return res.status(405).setHeader('allow', 'POST').end();
  if (req.method !== 'POST') return res.status(405).end();
  const client = db();
  if (!client) return res.status(503).json({ error: 'not configured' });
  const fromPath = typeof req.query.key === 'string' ? req.query.key : '';
  const key = fromPath || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const rpc = async (op: string, args: Json) => {
    const { data, error } = await client.rpc('mcp_call', { p_key: key, p_op: op, p_args: args });
    if (error) throw new Error(error.message);
    return data as Json;
  };
  const out = await serveMcp(key, rpc, req.body);
  if (out.body === undefined) return res.status(out.status).end();
  return res.status(out.status).json(out.body);
}
