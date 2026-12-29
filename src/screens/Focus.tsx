import { useMemo } from 'react';
import { ArrowUpRight, Lightbulb, MessageCircle, Plus, Star, TrendingUp } from 'lucide-react';
import { nameOf, useVault } from '../lib/store';
import { MAX_FOCUS, score, STAGES, type Entry } from '../lib/types';
import { Avatar, Dots, Empty, navigate, Ring, timeAgo, useNow, safeUrl } from '../components/ui';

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

  return (
    <div className="screen">
      <div className="topbar">
        <div>
          <div className="eyebrow">{vault?.name}</div>
          <h1>
            {greeting()}
            {firstName ? `, ${firstName}` : ''}
          </h1>
        </div>
        <button className="icon-btn" onClick={onNew} aria-label="New idea">
          <Plus size={20} />
        </button>
      </div>

      <div className="kv" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <button className="card tap" onClick={() => navigate('/building')}>
          <div className="label tiny muted">Building</div>
          <div className="display" style={{ fontSize: 26 }}>{building.length}</div>
        </button>
        <button className="card tap" onClick={() => navigate('/ideas')}>
          <div className="label tiny muted">Live ideas</div>
          <div className="display" style={{ fontSize: 26 }}>{ideas.length}</div>
        </button>
        <button className="card tap" onClick={() => navigate('/building')}>
          <div className="label tiny muted">Shipped</div>
          <div className="display" style={{ fontSize: 26 }}>{all.filter((e) => e.kind === 'project' && e.data.stage === 'live').length}</div>
        </button>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Right now</h2>
          <span className="small muted">
            {focus.length} of {MAX_FOCUS}
          </span>
        </div>
        {focus.length === 0 ? (
          <div className="card">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <Star size={20} style={{ color: 'var(--accent)', flex: 'none', marginTop: 2 }} />
              <div className="small sub">
                Too many ideas at once is the enemy. Star up to {MAX_FOCUS} projects to make them what the two of you work on right now. Open a project and tap the star.
              </div>
            </div>
            <button className="btn secondary sm" style={{ marginTop: 12 }} onClick={() => navigate('/building')}>
              Pick from projects
            </button>
          </div>
        ) : (
          <div className="list">
            {focus.map((e) => (
              <FocusCard key={e.id} e={e} />
            ))}
          </div>
        )}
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
                <div className="row between">
                  <div className="card-title grow ellipsis">{e.data.title}</div>
                  <span className="badge accent">
                    <TrendingUp size={13} /> {score(e.data)}
                  </span>
                </div>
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
                <span className="pin" style={{ width: 30, height: 30, borderRadius: 9, background: 'var(--card-2)', display: 'grid', placeItems: 'center', color: 'var(--accent)', flex: 'none' }}>
                  {a.icon === 'msg' ? <MessageCircle size={15} /> : a.icon === 'update' ? <TrendingUp size={15} /> : <Lightbulb size={15} />}
                </span>
                <div className="grow small">
                  <b>{a.who}</b> <span className="sub">{a.text}</span>
                </div>
                <span className="tiny muted">{timeAgo(a.at)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function FocusCard({ e }: { e: Entry }) {
  const members = useVault((s) => s.members);
  const owners = e.data.owners.map((id) => members.find((m) => m.userId === id)).filter(Boolean);
  const live = safeUrl(e.data.liveUrl);
  return (
    <div className={`card focus stage-${e.data.stage}`} onClick={() => navigate(`/item/${e.id}`)} style={{ cursor: 'pointer' }}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
        <Ring value={e.data.progress} />
        <div className="grow">
          <div className="row between">
            <div className="card-title ellipsis">{e.data.title}</div>
            {owners.length > 0 && (
              <span className="avatars">
                {owners.map((m) => (
                  <Avatar key={m!.userId} member={m} />
                ))}
              </span>
            )}
          </div>
          <div className="small muted" style={{ marginTop: 2 }}>
            {STAGES.find((s) => s.id === e.data.stage)?.label}
          </div>
          {e.data.nextStep && (
            <div className="small" style={{ marginTop: 8 }}>
              <span className="muted">Next: </span>
              {e.data.nextStep}
            </div>
          )}
        </div>
      </div>
      {live && (
        <a className="btn secondary sm" style={{ marginTop: 12 }} href={live} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}>
          Open it <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  );
}
