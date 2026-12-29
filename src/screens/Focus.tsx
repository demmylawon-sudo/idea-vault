import { useMemo } from 'react';
import { ArrowUpRight, Lightbulb, MessageCircle, Plus, TrendingUp } from 'lucide-react';
import { nameOf, useCatalog, useVault } from '../lib/store';
import { MAX_FOCUS, score, STAGES, type Entry } from '../lib/types';
import { Avatar, Bar, Dots, Empty, navigate, timeAgo, useNow, safeUrl } from '../components/ui';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function FocusScreen({ onNew }: { onNew: () => void }) {
  useNow();
  const entries = useVault((s) => s.entries);
  const updates = useVault((s) => s.updates);
  const messages = useVault((s) => s.messages);
  const members = useVault((s) => s.members);
  const me = useVault((s) => s.me);
  const vault = useVault((s) => s.vault);

  const all = useMemo(() => Object.values(entries).filter((e) => !e.broken), [entries]);
  const focus = all.filter((e) => e.kind === 'project' && e.data.focus).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_FOCUS);
  const building = all.filter((e) => e.kind === 'project' && e.data.stage !== 'paused');
  const ideas = all.filter((e) => e.kind === 'idea' && (e.data.status === 'spark' || e.data.status === 'exploring'));
  const topIdeas = [...ideas].sort((a, b) => score(b.data) - score(a.data)).slice(0, 3);

  const activity = useMemo(() => {
    type A = { id: string; at: string; who: string; text: string; to: string; icon: 'update' | 'idea' | 'msg' };
    const out: A[] = [];
    for (const u of Object.values(updates)) {
      const e = entries[u.entryId];
      if (e) out.push({ id: u.id, at: u.createdAt, who: u.viaConnector ? u.viaConnector : nameOf(u.createdBy, members), text: `logged progress on ${e.data.title}`, to: `/item/${e.id}`, icon: 'update' });
    }
    for (const e of all) out.push({ id: e.id, at: e.createdAt, who: nameOf(e.createdBy, members), text: `added ${e.kind === 'idea' ? 'the idea' : 'the project'} ${e.data.title}`, to: `/item/${e.id}`, icon: 'idea' });
    const lastMsg = Object.values(messages).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (lastMsg) out.push({ id: lastMsg.id, at: lastMsg.createdAt, who: nameOf(lastMsg.sender, members), text: 'sent a message', to: `/chat/${lastMsg.channel}`, icon: 'msg' });
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  }, [updates, entries, messages, members, all]);

  const firstName = (me?.displayName || '').split(' ')[0];
  const cat = useCatalog();

  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <div className="screen">
      <header className="masthead">
        <div className="mast-top">
          <b>{vault?.name}</b>
          <span>{today}</span>
        </div>
        <div className="row between" style={{ alignItems: 'flex-end' }}>
          <h1>
            {greeting()}
            {firstName ? ',' : '.'}
            {firstName && <em>{firstName}.</em>}
          </h1>
          <button className="icon-btn" onClick={onNew} aria-label="New idea">
            <Plus size={20} />
          </button>
        </div>
        <div className="ledger">
          <button onClick={() => navigate('/building')}>
            <b>{String(building.length).padStart(2, '0')}</b>
            <span>Building</span>
          </button>
          <button onClick={() => navigate('/ideas')}>
            <b>{String(ideas.length).padStart(2, '0')}</b>
            <span>Live ideas</span>
          </button>
          <button onClick={() => navigate('/building')}>
            <b>{String(all.filter((e) => e.kind === 'project' && e.data.stage === 'live').length).padStart(2, '0')}</b>
            <span>Shipped</span>
          </button>
        </div>
      </header>

      <div className="section">
        <div className="section-head">
          <h2>Right now</h2>
          <span className="small muted">
            {focus.length} of {MAX_FOCUS}
          </span>
        </div>
        <div className="list">
          {focus.map((e, n) => (
            <FocusCard key={e.id} e={e} n={n + 1} />
          ))}
          {Array.from({ length: MAX_FOCUS - focus.length }, (_, n) => (
            <button key={n} className="slot" onClick={() => navigate('/building')}>
              <span className="num">{focus.length + n + 1}</span>
              <span className="small">
                {focus.length === 0 && n === 0 ? `Open slot. Star up to ${MAX_FOCUS} projects to make them what you both work on right now.` : 'Open slot. Star a project to fill it.'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {topIdeas.length > 0 && (
        <div className="section">
          <div className="section-head">
            <h2>Worth a look next</h2>
            <button className="btn ghost sm" onClick={() => navigate('/ideas')}>All ideas</button>
          </div>
          <div className="list">
            {topIdeas.map((e) => (
              <button key={e.id} className="card tap" onClick={() => navigate(`/item/${e.id}`)}>
                <div className="card-head">
                  <span className="catno">Nº <b>{cat.get(e.id)}</b></span>
                  <span className="badge accent">
                    <TrendingUp size={12} /> {score(e.data)}
                  </span>
                </div>
                <div className="card-title">{e.data.title}</div>
                {e.data.summary && <div className="summary">{e.data.summary}</div>}
                <div className="row small muted" style={{ marginTop: 10, gap: 14 }}>
                  <span className="row" style={{ gap: 6 }}>Impact <Dots n={e.data.impact} /></span>
                  <span className="row" style={{ gap: 6, ['--c' as string]: 'var(--clay)' }}>Effort <Dots n={e.data.effort} /></span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="section">
        <div className="section-head">
          <h2>Lately</h2>
        </div>
        {activity.length === 0 ? (
          <Empty title="Nothing yet" icon={<Lightbulb size={26} />}>
            Add your first idea and it shows up here.
          </Empty>
        ) : (
          <div className="card" style={{ padding: '4px 14px' }}>
            {activity.map((a) => (
              <button key={a.id + a.icon} className="setting" style={{ width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--line)', textAlign: 'left', color: 'inherit' }} onClick={() => navigate(a.to)}>
                <span className="pin" style={{ width: 30, height: 30, borderRadius: 4, border: '1px solid var(--line-2)', display: 'grid', placeItems: 'center', color: 'var(--accent)', flex: 'none' }}>
                  {a.icon === 'msg' ? <MessageCircle size={15} /> : a.icon === 'update' ? <TrendingUp size={15} /> : <Lightbulb size={15} />}
                </span>
                <div className="grow small">
                  <b>{a.who}</b> <span className="sub">{a.text}</span>
                </div>
                <span className="catno">{timeAgo(a.at)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function FocusCard({ e, n }: { e: Entry; n: number }) {
  const members = useVault((s) => s.members);
  const cat = useCatalog();
  const owners = e.data.owners.map((id) => members.find((m) => m.userId === id)).filter(Boolean);
  const live = safeUrl(e.data.liveUrl);
  return (
    <div className={`card focus stage-${e.data.stage}`} onClick={() => navigate(`/item/${e.id}`)} style={{ cursor: 'pointer' }}>
      <div className="card-head">
        <span className="catno">Nº <b>{cat.get(e.id)}</b></span>
        <span className="badge" style={{ color: 'var(--c)' }}>{STAGES.find((s) => s.id === e.data.stage)?.label}</span>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
        <span className="slotnum">{n}</span>
        <div className="grow">
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div className="card-title">{e.data.title}</div>
            {owners.length > 0 && (
              <span className="avatars">
                {owners.map((m) => (
                  <Avatar key={m!.userId} member={m} />
                ))}
              </span>
            )}
          </div>
          {e.data.nextStep && (
            <div className="small" style={{ marginTop: 8 }}>
              <span className="catno">NEXT </span>
              {e.data.nextStep}
            </div>
          )}
          <div className="row" style={{ marginTop: 12, gap: 10 }}>
            <div className="grow">
              <Bar value={e.data.progress} />
            </div>
            <span className="catno"><b>{e.data.progress}%</b></span>
          </div>
        </div>
      </div>
      {live && (
        <a className="btn secondary sm" style={{ marginTop: 14 }} href={live} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}>
          Open it <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  );
}
