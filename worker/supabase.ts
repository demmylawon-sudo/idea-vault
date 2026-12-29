export type Env = {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  IDEA_VAULT_SERVER_KEY: string;
};

export class Supa {
  constructor(private env: Env, private token?: string) {}

  private headers(extra: Record<string, string> = {}) {
    return { apikey: this.env.SUPABASE_ANON_KEY, authorization: `Bearer ${this.token || this.env.SUPABASE_ANON_KEY}`, ...extra };
  }

  async rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(args),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error((data && data.message) || `rpc ${fn} failed`);
    return data as T;
  }

  async one<T = Record<string, unknown>>(table: string, select: string, filters: Record<string, string>): Promise<T | null> {
    const q = new URLSearchParams({ select });
    for (const [k, v] of Object.entries(filters)) q.set(k, `eq.${v}`);
    const res = await fetch(`${this.env.SUPABASE_URL}/rest/v1/${table}?${q}`, { headers: this.headers({ accept: 'application/vnd.pgrst.object+json' }) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  }

  async user(): Promise<{ id: string } | null> {
    if (!this.token) return null;
    const res = await fetch(`${this.env.SUPABASE_URL}/auth/v1/user`, { headers: this.headers() });
    if (!res.ok) return null;
    const u = (await res.json()) as { id?: string };
    return u.id ? { id: u.id } : null;
  }
}
