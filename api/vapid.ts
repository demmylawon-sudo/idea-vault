import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as webpush from 'web-push';
import { db, serverKey } from './_db.js';

// Hands the phone the public half of the push key. The key pair is made on
// first use and kept in the database, where only the server key can reach it.
export default async function handler(_req: VercelRequest, res: VercelResponse) {
  const client = db();
  if (!client || !serverKey()) return res.status(503).json({ error: 'not configured' });
  const k = webpush.generateVAPIDKeys();
  const { data, error } = await client.rpc('push_vapid', { p_key: serverKey(), p_public: k.publicKey, p_private: k.privateKey });
  if (error || !data) return res.status(500).json({ error: 'push keys unavailable' });
  res.setHeader('cache-control', 'no-store');
  return res.status(200).json({ publicKey: data });
}
