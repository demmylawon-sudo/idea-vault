import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import * as webpush from 'web-push';

// Hands the phone the public half of the push key. The key pair is made on
// first use and kept in the database, readable only with the server key.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) return res.status(503).json({ error: 'not configured' });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const read = async () => (await admin.from('app_secrets').select('key, value').in('key', ['vapid_public', 'vapid_private'])).data || [];
  let rows = await read();
  if (rows.length < 2) {
    const k = webpush.generateVAPIDKeys();
    await admin.from('app_secrets').upsert(
      [
        { key: 'vapid_public', value: k.publicKey },
        { key: 'vapid_private', value: k.privateKey },
      ],
      { onConflict: 'key', ignoreDuplicates: true },
    );
    rows = await read();
  }
  const publicKey = rows.find((r) => r.key === 'vapid_public')?.value;
  res.setHeader('cache-control', 'no-store');
  return res.status(200).json({ publicKey });
}
