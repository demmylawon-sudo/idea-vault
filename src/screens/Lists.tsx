import { useMemo, useState } from 'react';
import { ArrowUpRight, Bot, Hammer, Lightbulb, Plus, Search, Star, TrendingUp } from 'lucide-react';
import { createEntry, nameOf, useVault } from '../lib/store';
import { blankEntry, score, STAGES, STATUSES, type Entry, type IdeaStatus, type Kind, type Stage } from '../lib/types';
import { Avatar, Bar, Empty, errText, navigate, Sheet, timeAgo, toast, Toggle, safeUrl, hostOf } from '../components/ui';

function matches(e: Entry, q: string) {
  if (!q) return true;
  const s = q.toLowerCase();
  return [e.data.title, e.data.summary, e.data.notes, e.data.nextStep, ...e.data.tags].some((t) => t.toLowerCase().includes(s));
}

// Ideas ------------------------------------------------------------------------
export function IdeasScreen() {
  const entries = useVault((s) => s.entries);
  const members = useVault((s) => s.members);
  const [filter, setFilter] = useState<IdeaStatus | 'all'>('all');
  const [sort, setSort] = useState<'score' | 'new'>('score');
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState('');
  const [searching, setSearching] = useState(false);

  const ideas = useMemo(() => Object.values(entries).filter((e) => e.kind === 'idea' && !e.broken), [entries]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0 };
    for (const e of ideas) {
      c[e.data.status] = (c[e.data.status] || 0) + 1;
      if (e.data.status !== 'dropped') c.all++;
    }
    return c;
  }, [ideas]);
  const list = ideas
    .filter((e) => (filter === 'all' ? e.data.status !== 'dropped' : e.data.status === filter))
    .filter((e) => matches(e, q))
    .sort((a, b) => (sort === 'score' ? score(b.data) - score(a.data) || b.createdAt.localeCompare(a.createdAt) : b.createdAt.localeCompare(a.createdAt)));

  async function capture(e: React.FormEvent) {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    setQuick('');
    try {
      await createEntry('idea', blankEntry({ title }));
      toast('Saved to the vault');
    } catch (x) {
      setQuick(title);
      toast(errText(x));
    }
  }

  return (
    <div className="screen">
      <div className="topbar">
        <div>
          <div className="eyebrow">Ideas</div>
          <h1>Everything we thought of</h1>
        </div>
        <button className={`icon-btn ${searching ? 'on' : ''}`} onClick={() => { setSearching(!searching); setQ(''); }} aria-label="Search">
          <Search size={19} />
        </button>
      </div>

      {searching ? (
        <input className="input" placeholder="Search titles, notes, tags" value={q} onChange={(e) => setQ(e.target.value)} autoFocus style={{ marginBottom: 14 }} />
      ) : (
        <form className="quick" onSubmit={capture} style={{ marginBottom: 14 }}>
          <Lightbulb size={18} style={{ color: 'var(--accent)', flex: 'none' }} />
          <input placeholder="Catch an idea before it's gone" value={quick} onChange={(e) => setQuick(e.target.value)} enterKeyHint="done" />
          <button className="btn primary sm" disabled={!quick.trim()}>Save</button>
        </form>
      )}

      <div className="chips" style={{ marginBottom: 10 }}>
        <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
          All <span className="count">{counts.all || 0}</span>
        </button>
        {STATUSES.map((s) => (
          <button key={s.id} className={`chip ${filter === s.id ? 'on' : ''}`} onClick={() => setFilter(s.id)}>
            {s.label} <span className="count">{counts[s.id] || 0}</span>
          </button>
        ))}
      </div>
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="small muted">{list.length} shown</span>
        <div className="seg" style={{ width: 190 }}>
          <button className={sort === 'score' ? 'on' : ''} onClick={() => setSort('score')}>Best first</button>
          <button className={sort === 'new' ? 'on' : ''} onClick={() => setSort('new')}>Newest</button>
        </div>
      </div>

      {list.length === 0 ? (
        <Empty title={q ? 'No matches' : 'No ideas here'} icon={<Lightbulb size={26} />}>
          {q ? 'Try another word.' : 'Type one above. Rough is fine, you can shape it later.'}
        </Empty>
      ) : (
        <div className="list">
          {list.map((e) => (
            <button key={e.id} className="card tap" onClick={() => navigate(`/item/${e.id}`)}>
              <div className="row between" style={{ alignItems: 'flex-start' }}>
                <div className="card-title grow">{e.data.title}</div>
                <span className="badge accent" title="Impact versus effort">
                  <TrendingUp size={13} /> {score(e.data)}
                </span>
              </div>
              {e.data.summary && <div className="summary">{e.data.summary}</div>}
              <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
                <span className="badge plain">{STATUSES.find((s) => s.id === e.data.status)?.label}</span>
                {e.open && (
                  <span className="badge sky">
                    <Bot size={13} /> Claude
                  </span>
                )}
                {e.data.tags.slice(0, 3).map((t) => (
                  <span key={t} className="tag">#{t}</span>
                ))}
                <span className="grow" />
                <span className="row tiny muted" style={{ gap: 6 }}>
                  <Avatar userId={e.createdBy} member={members.find((m) => m.userId === e.createdBy)} />
                  {nameOf(e.createdBy, members)} · {timeAgo(e.createdAt)}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Building ---------------------------------------------------------------------
export function BuildingScreen({ onNew }: { onNew: () => void }) {
  const entries = useVault((s) => s.entries);
  const members = useVault((s) => s.members);
  const [stage, setStage] = useState<Stage | 'active'>('active');
  const projects = useMemo(() => Object.values(entries).filter((e) => e.kind === 'project' && !e.broken), [entries]);
  const list = projects
    .filter((e) => (stage === 'active' ? e.data.stage !== 'paused' && e.data.stage !== 'live' : e.data.stage === stage))
    .sort((a, b) => Number(b.data.focus) - Number(a.data.focus) || b.updatedAt.localeCompare(a.updatedAt));
  const count = (s: Stage | 'active') => projects.filter((e) => (s === 'active' ? e.data.stage !== 'paused' && e.data.stage !== 'live' : e.data.stage === s)).length;

  return (
    <div className="screen">
      <div className="topbar">
        <div>
          <div className="eyebrow">Building</div>
          <h1>What we're making</h1>
        </div>
        <button className="icon-btn" onClick={onNew} aria-label="New project">
          <Plus size={20} />
        </button>
      </div>
      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={`chip ${stage === 'active' ? 'on' : ''}`} onClick={() => setStage('active')}>
          In progress <span className="count">{count('active')}</span>
        </button>
        {STAGES.map((s) => (
          <button key={s.id} className={`chip ${stage === s.id ? 'on' : ''}`} onClick={() => setStage(s.id)}>
            {s.label} <span className="count">{count(s.id)}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <Empty title="Nothing in this stage" icon={<Hammer size={26} />}>
          Turn an idea into a project from its page, or add one with the plus button.
        </Empty>
      ) : (
        <div className="list">
          {list.map((e) => {
            const live = safeUrl(e.data.liveUrl);
            const owners = e.data.owners.map((id) => members.find((m) => m.userId === id)).filter(Boolean);
            return (
              <div key={e.id} className={`card tap stage-${e.data.stage} ${e.data.focus ? 'focus' : ''}`} onClick={() => navigate(`/item/${e.id}`)}>
                <div className="row between" style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div className="row" style={{ gap: 8 }}>
                      {e.data.focus && <Star size={15} fill="var(--accent)" style={{ color: 'var(--accent)', flex: 'none' }} />}
                      <div className="card-title ellipsis">{e.data.title}</div>
                    </div>
                    {e.data.summary && <div className="summary">{e.data.summary}</div>}
                  </div>
                  {owners.length > 0 && (
                    <span className="avatars">
                      {owners.map((m) => (
                        <Avatar key={m!.userId} member={m} />
                      ))}
                    </span>
                  )}
                </div>
                <div className="row" style={{ marginTop: 12, gap: 10 }}>
                  <div className="grow">
                    <Bar value={e.data.progress} />
                  </div>
                  <span className="small" style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{e.data.progress}%</span>
                </div>
                {e.data.nextStep && (
                  <div className="small" style={{ marginTop: 8 }}>
                    <span className="muted">Next: </span>
                    {e.data.nextStep}
                  </div>
                )}
                <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>
                  <span className="badge" style={{ background: 'color-mix(in srgb, var(--c) 15%, transparent)', color: 'var(--c)' }}>
                    {STAGES.find((s) => s.id === e.data.stage)?.label}
                  </span>
                  {e.open && (
                    <span className="badge sky">
                      <Bot size={13} /> Claude
                    </span>
                  )}
                  <span className="grow" />
                  {live && (
                    <a className="btn secondary sm" href={live} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}>
                      {hostOf(live)} <ArrowUpRight size={14} />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// New item sheet ---------------------------------------------------------------
export function NewEntrySheet({ open, onClose, kind: initialKind }: { open: boolean; onClose: () => void; kind: Kind }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [impact, setImpact] = useState(3);
  const [effort, setEffort] = useState(3);
  const [stage, setStage] = useState<Stage>('planning');
  const [liveUrl, setLiveUrl] = useState('');
  const [openToClaude, setOpenToClaude] = useState(false);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setTitle('');
    setSummary('');
    setImpact(3);
    setEffort(3);
    setStage('planning');
    setLiveUrl('');
    setOpenToClaude(false);
  };

  async function save() {
    setBusy(true);
    try {
      const id = await createEntry(kind, blankEntry({ title: title.trim(), summary: summary.trim(), impact, effort, stage, liveUrl: safeUrl(liveUrl) }), openToClaude);
      reset();
      onClose();
      navigate(`/item/${id}`);
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <div className="stack">
        <div className="seg">
          <button className={kind === 'idea' ? 'on' : ''} onClick={() => setKind('idea')}>
            Idea
          </button>
          <button className={kind === 'project' ? 'on' : ''} onClick={() => setKind('project')}>
            Project
          </button>
        </div>
        <input className="input big" placeholder={kind === 'idea' ? 'What if we…' : 'Project name'} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <textarea className="textarea" placeholder="A line or two on what it is and who it's for" value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} />
        {kind === 'idea' ? (
          <div className="grid2">
            <RatingPicker label="Impact" value={impact} onChange={setImpact} />
            <RatingPicker label="Effort" value={effort} onChange={setEffort} color="var(--clay)" />
          </div>
        ) : (
          <>
            <label className="field">
              <span>Stage</span>
              <select className="select" value={stage} onChange={(e) => setStage(e.target.value as Stage)}>
                {STAGES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Link to the live build (optional)</span>
              <input className="input" inputMode="url" autoCapitalize="none" placeholder="longday.vercel.app" value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} />
            </label>
          </>
        )}
        <div className="setting">
          <Bot size={20} style={{ color: 'var(--sky)', flex: 'none' }} />
          <div className="grow">
            <div style={{ fontWeight: 600 }}>Claude can read</div>
            <div className="small muted">Off keeps it encrypted on your phones. On lets your Claude and Lovable connectors see it.</div>
          </div>
          <Toggle checked={openToClaude} onChange={setOpenToClaude} label="Claude can read" />
        </div>
        <button className="btn primary block" disabled={!title.trim() || busy} onClick={save}>
          {busy ? 'Saving' : kind === 'idea' ? 'Save idea' : 'Start project'}
        </button>
      </div>
    </Sheet>
  );
}

export function RatingPicker({ label, value, onChange, color }: { label: string; value: number; onChange: (n: number) => void; color?: string }) {
  return (
    <div className="field">
      <span>{label}</span>
      <div className="seg" style={{ ['--c' as string]: color || 'var(--accent)' }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className={value === n ? 'on' : ''} onClick={() => onChange(n)} aria-label={`${label} ${n}`}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

