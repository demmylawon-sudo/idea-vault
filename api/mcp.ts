import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { db } from './_db.js';

// Idea Vault connector (Model Context Protocol, stateless HTTP).
// Works with Claude (custom connector URL with the key in the path) and
// Lovable (custom MCP server with a bearer token).
// It can only see projects and ideas someone switched to "Claude can read".
// Private items and all chat messages stay encrypted and out of reach.

type Ctx = { client: SupabaseClient; key: string; label: string };
type Json = Record<string, unknown>;

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const STAGES = ['planning', 'building', 'testing', 'live', 'paused'];
const STATUSES = ['spark', 'exploring', 'parked', 'dropped'];

const TOOLS = [
  {
    name: 'list_projects',
    description:
      'List the projects and ideas in the Idea Vault that are shared with Claude. Returns id, title, stage or status, progress, next step and live link for each. Items kept private on the phones are counted but not shown.',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: ['all', 'project', 'idea'], description: 'Filter by kind. Defaults to all.' } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_project',
    description: 'Get one shared project or idea in full: summary, notes, tags, links, progress, next step and its recent progress notes.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The item id from list_projects.' } }, required: ['id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_progress_note',
    description: 'Log progress on a shared project, optionally setting its progress percentage. Shows up in the app as a note from this connector.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        text: { type: 'string', description: 'What changed, in a sentence or two.' },
        progress: { type: 'number', minimum: 0, maximum: 100 },
      },
      required: ['id', 'text'],
    },
  },
  {
    name: 'update_project',
    description: 'Change fields on a shared project or idea. Only the fields you pass are changed.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        summary: { type: 'string' },
        next_step: { type: 'string' },
        stage: { type: 'string', enum: STAGES },
        status: { type: 'string', enum: STATUSES },
        progress: { type: 'number', minimum: 0, maximum: 100 },
        live_url: { type: 'string', description: 'https link to the live build.' },
        append_notes: { type: 'string', description: 'Text added to the end of the notes.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'add_idea',
    description: 'Save a new idea to the vault. It is shared with Claude so it stays readable here; either founder can make it private in the app.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        impact: { type: 'number', minimum: 1, maximum: 5 },
        effort: { type: 'number', minimum: 1, maximum: 5 },
      },
      required: ['title'],
    },
  },
];

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : undefined);
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

async function auth(req: VercelRequest, client: SupabaseClient): Promise<Ctx | null> {
  const fromPath = typeof req.query.key === 'string' ? req.query.key : '';
  const fromHeader = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const key = fromPath || fromHeader;
  if (!key || key.length < 20 || key.length > 200) return null;
  // The database checks the key, and that its owner is still in the vault.
  const { data, error } = await client.rpc('mcp_call', { p_key: key, p_op: 'whoami', p_args: {} });
  if (error || !data) return null;
  return { client, key, label: String((data as Json).label || 'Connector') };
}

async function call(ctx: Ctx, op: string, args: Json): Promise<Json> {
  const { data, error } = await ctx.client.rpc('mcp_call', { p_key: ctx.key, p_op: op, p_args: args });
  if (error) throw new Error(error.message);
  return data as Json;
}

type Row = { id: string; kind: string; plain: Json; updated_at: string; created_at: string };

async function loadOpen(ctx: Ctx, id: string): Promise<(Row & { notes: { at: string; plain: Json }[] }) | null> {
  try {
    return (await call(ctx, 'get', { id })) as unknown as Row & { notes: { at: string; plain: Json }[] };
  } catch {
    return null;
  }
}

function brief(e: { id: string; kind: string; plain: Json; updated_at: string }) {
  const p = e.plain || {};
  return {
    id: e.id,
    kind: e.kind,
    title: p.title,
    ...(e.kind === 'project' ? { stage: p.stage, progress: p.progress, next_step: p.nextStep || undefined, live_url: p.liveUrl || undefined } : { status: p.status }),
    focus: p.focus || undefined,
    impact: p.impact,
    effort: p.effort,
    tags: Array.isArray(p.tags) && p.tags.length ? p.tags : undefined,
    updated_at: e.updated_at,
  };
}

async function callTool(ctx: Ctx, name: string, args: Json): Promise<unknown> {
  if (name === 'list_projects') {
    const kind = args.kind === 'project' || args.kind === 'idea' ? args.kind : '';
    const out = await call(ctx, 'list', { kind });
    return { shared: ((out.shared as Row[]) || []).map(brief), private_items_not_shown: Number(out.private_count) || 0 };
  }
  if (!isId(args.id) && name !== 'add_idea') throw new Error('Pass the id from list_projects.');

  if (name === 'get_project') {
    const e = await loadOpen(ctx, args.id as string);
    if (!e) throw new Error('No shared item with that id. It may be private.');
    const p = e.plain || {};
    return {
      ...brief(e),
      summary: p.summary,
      notes: p.notes,
      links: p.links,
      created_at: e.created_at,
      progress_notes: (e.notes || []).map((n) => ({ at: n.at, ...(n.plain || {}) })),
    };
  }

  if (name === 'add_progress_note') {
    const e = await loadOpen(ctx, args.id as string);
    if (!e) throw new Error('No shared item with that id. It may be private.');
    const text = str(args.text);
    if (!text) throw new Error('text is required');
    const progress = num(args.progress, 0, 100);
    const plain: Json = { text, via: ctx.label, ...(progress !== undefined ? { progress } : {}) };
    await call(ctx, 'add_note', { id: e.id, plain });
    if (progress !== undefined) await call(ctx, 'set_plain', { id: e.id, plain: { ...e.plain, progress } });
    return { ok: true };
  }

  if (name === 'update_project') {
    const e = await loadOpen(ctx, args.id as string);
    if (!e) throw new Error('No shared item with that id. It may be private.');
    const p: Json = { ...e.plain };
    const summary = str(args.summary, 600);
    const next = str(args.next_step, 300);
    const live = str(args.live_url, 500);
    const notes = str(args.append_notes);
    const progress = num(args.progress, 0, 100);
    if (summary !== undefined) p.summary = summary;
    if (next !== undefined) p.nextStep = next;
    if (typeof args.stage === 'string' && STAGES.includes(args.stage)) p.stage = args.stage;
    if (typeof args.status === 'string' && STATUSES.includes(args.status)) p.status = args.status;
    if (progress !== undefined) p.progress = progress;
    if (live !== undefined) {
      if (live && !/^https:\/\//i.test(live)) throw new Error('live_url must start with https://');
      p.liveUrl = live;
    }
    if (notes) p.notes = [String(p.notes || ''), notes].filter(Boolean).join('\n\n').slice(0, 20000);
    await call(ctx, 'set_plain', { id: e.id, plain: p });
    return { ok: true, item: brief({ ...e, plain: p }) };
  }

  if (name === 'add_idea') {
    const title = str(args.title, 140);
    if (!title) throw new Error('title is required');
    const plain = {
      title,
      summary: str(args.summary, 600) || '',
      notes: '',
      tags: Array.isArray(args.tags) ? args.tags.map(String).slice(0, 8) : [],
      status: 'spark',
      stage: 'planning',
      impact: num(args.impact, 1, 5) ?? 3,
      effort: num(args.effort, 1, 5) ?? 3,
      focus: false,
      progress: 0,
      nextStep: '',
      liveUrl: '',
      links: [],
      owners: [],
      images: [],
    };
    const id = randomUUID();
    await call(ctx, 'add_idea', { id, plain });
    return { ok: true, id };
  }
  throw new Error(`Unknown tool ${name}`);
}

async function handleOne(ctx: Ctx, msg: Json): Promise<Json | null> {
  const id = msg.id as string | number | undefined;
  const method = msg.method as string;
  const params = (msg.params as Json) || {};
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null; // notification

  switch (method) {
    case 'initialize': {
      const asked = String(params.protocolVersion || '');
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'idea-vault', title: 'Idea Vault', version: '1.0.0' },
        instructions:
          'Idea Vault holds the founders\' ideas and projects. Only items they marked "Claude can read" are visible. Use list_projects first, then get_project. Log real progress with add_progress_note.',
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(params.name || '');
      try {
        const out = await callTool(ctx, name, (params.arguments as Json) || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out as Json });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'GET' || req.method === 'DELETE') return res.status(405).setHeader('allow', 'POST').end();
  if (req.method !== 'POST') return res.status(405).end();
  const client = db();
  if (!client) return res.status(503).json({ error: 'not configured' });
  const ctx = await auth(req, client);
  if (!ctx) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown or revoked connector key' } });

  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleOne(ctx, m as Json)))).filter(Boolean);
    return out.length ? res.status(200).json(out) : res.status(202).end();
  }
  const out = await handleOne(ctx, (body as Json) || {});
  if (!out) return res.status(202).end();
  return res.status(200).json(out);
}
