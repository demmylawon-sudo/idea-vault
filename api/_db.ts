import { createClient } from '@supabase/supabase-js';

// The functions talk to the database with the public key only. Anything
// privileged goes through database functions that check a key themselves:
// the connector key for Claude and Lovable, or IDEA_VAULT_SERVER_KEY for push.
export function db(userToken?: string) {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anon = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: userToken ? { headers: { Authorization: `Bearer ${userToken}` } } : undefined,
  });
}

export const serverKey = () => process.env.IDEA_VAULT_SERVER_KEY || '';
