import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Bot, ChevronLeft, ClipboardCopy, Hammer, ImagePlus, Link2, MessageCircle, MoreHorizontal, Pencil, Star, Trash2, TrendingUp, X } from 'lucide-react';
import { addUpdate, deleteEntry, deleteUpdate, getKey, getState, nameOf, saveEntry, setOpen, useCatalog, useVault } from '../lib/store';
import { MAX_FOCUS, score, STAGES, STATUSES, type Entry, type EntryData, type ImageRef, type Link, type UpdateNote } from '../lib/types';
import { imageUrl, removeImage, uploadImage } from '../lib/images';
import { Avatar, copyText, Empty, errText, goBack, hostOf, Linkify, navigate, Ring, safeUrl, Sheet, timeAgo, toast, Toggle } from '../components/ui';
import { RatingPicker } from './Lists';
import { claudeText } from '../lib/export';

export function ItemScreen({ id }: { id: string }) {
  const e = useVault((s) => s.entries[id]);
  const cat = useCatalog();
  const members = useVault((s) => s.members);
  const allUpdates = useVault((s) => s.updates);
  const messages = useVault((s) => s.messages);
  const entries = useVault((s) => s.entries);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [claudeInfo, setClaudeInfo] = useState(false);

  const notes = useMemo(() => Object.values(allUpdates).filter((u) => u.entryId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [allUpdates, id]);
  const threadCount = useMemo(() => Object.values(messages).filter((m) => m.channel === id).length, [messages, id]);

  if (!e) {
    return (
      <div className="screen">
        <button className="back" onClick={() => goBack()}>
          <ChevronLeft size={20} /> Back
        </button>
        <Empty title="Not found">It may have been deleted.</Empty>
      </div>
    );
  }
  const d = e.data;
  const isProject = e.kind === 'project';
  const live = safeUrl(d.liveUrl);

  const patch = async (p: Partial<EntryData>, kind?: Entry['kind']) => {
    try {
      await saveEntry(id, p, kind);
    } catch (x) {
      toast(errText(x));
    }
  };

  const toggleFocus = () => {
    if (!d.focus) {
      const n = Object.values(entries).filter((x) => x.kind === 'project' && x.data.focus).length;
      if (n >= MAX_FOCUS) return toast(`Already ${MAX_FOCUS} in focus. Unstar one first.`);
    }
    patch({ focus: !d.focus });
    toast(d.focus ? 'Out of focus' : 'Now in focus');
  };

  const copyForClaude = async () => {
    const ok = await copyText(claudeText(e, notes, members));
    toast(ok ? 'Copied. Paste it into Claude.' : "Couldn't copy on this phone");
  };

  return (
    <div className="screen">
      <div className="row between" style={{ marginBottom: 14 }}>
        <button className="back" onClick={() => goBack(isProject ? '/building' : '/ideas')}>
          <ChevronLeft size={20} /> {isProject ? 'Building' : 'Ideas'}
        </button>
        <div className="row" style={{ gap: 8 }}>
          {isProject && (
            <button className={`icon-btn ${d.focus ? 'on' : ''}`} onClick={toggleFocus} aria-label={d.focus ? 'Remove from focus' : 'Add to focus'}>
              <Star size={19} fill={d.focus ? 'var(--accent)' : 'none'} />
            </button>
          )}
          <button className="icon-btn" onClick={copyForClaude} aria-label="Copy for Claude">
            <ClipboardCopy size={18} />
          </button>
          <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit">
            <Pencil size={18} />
          </button>
          <button className="icon-btn" onClick={() => setMenu(true)} aria-label="More">
            <MoreHorizontal size={19} />
          </button>
        </div>
      </div>

      <div className="eyebrow">
        {isProject ? 'Project' : 'Idea'} · Nº {cat.get(e.id)}
      </div>
      <h1 style={{ fontSize: 40 }}>{d.title}</h1>
      {d.summary && (
        <p className="sub" style={{ marginTop: 8, marginBottom: 0 }}>
          {d.summary}
        </p>
      )}
      <div className="row wrap" style={{ marginTop: 12, gap: 6 }}>
        {e.open ? (
          <button className="badge sky" onClick={() => setClaudeInfo(true)}>
            <Bot size={13} /> Claude can read
          </button>
        ) : (
          <button className="badge plain" onClick={() => setClaudeInfo(true)}>
            Encrypted
          </button>
        )}
        {d.tags.map((t) => (
          <span key={t} className="tag">#{t}</span>
        ))}
      </div>

      {isProject ? (
        <ProjectControls e={e} patch={patch} />
      ) : (
        <div className="section stack">
          <div className="field">
            <span>Where it stands</span>
            <div className="seg">
              {STATUSES.map((s) => (
                <button key={s.id} className={d.status === s.id ? 'on' : ''} onClick={() => patch({ status: s.id })}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid2">
            <RatingPicker label="Impact" value={d.impact} onChange={(n) => patch({ impact: n })} />
            <RatingPicker label="Effort" value={d.effort} onChange={(n) => patch({ effort: n })} color="var(--clay)" />
          </div>
          <div className="row small muted" style={{ gap: 6 }}>
            <TrendingUp size={15} style={{ color: 'var(--accent)' }} /> Score {score(d)}. Higher means more payoff for less work.
          </div>
          <button
            className="btn primary block"
            onClick={async () => {
              await patch({ stage: 'planning', status: 'exploring' }, 'project');
              toast('Moved to Building');
            }}
          >
            <Hammer size={18} /> Start building this
          </button>
        </div>
      )}

      {(live || d.links.length > 0) && (
        <div className="section">
          <div className="section-head">
            <h2>Links</h2>
          </div>
          <div className="stack tight">
            {live && (
              <a className="card tap row" href={live} target="_blank" rel="noopener noreferrer" style={{ gap: 12 }}>
                <span className="avatar" style={{ background: 'var(--leaf)' }}>
                  <ArrowUpRight size={16} />
                </span>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>Open the live build</div>
                  <div className="small muted ellipsis">{hostOf(live)}</div>
                </div>
              </a>
            )}
            {d.links.map((l, i) => {
              const u = safeUrl(l.url);
              return u ? (
                <a key={i} className="card tap row" href={u} target="_blank" rel="noopener noreferrer" style={{ gap: 12 }}>
                  <span className="avatar" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }}>
                    <Link2 size={15} />
                  </span>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{l.label || hostOf(u)}</div>
                    <div className="small muted ellipsis">{hostOf(u)}</div>
                  </div>
                </a>
              ) : null;
            })}
          </div>
        </div>
      )}

      <button className="card tap row section" onClick={() => navigate(`/chat/${id}`)} style={{ gap: 12 }}>
        <span className="avatar" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          <MessageCircle size={16} />
        </span>
        <div className="grow">
          <div style={{ fontWeight: 600 }}>Talk about this</div>
          <div className="small muted">{threadCount ? `${threadCount} message${threadCount === 1 ? '' : 's'} in this thread` : 'Start a private thread on it'}</div>
        </div>
      </button>

      {d.notes && (
        <div className="section">
          <div className="section-head">
            <h2>Notes</h2>
            <button className="btn ghost sm" onClick={() => setEditing(true)}>Edit</button>
          </div>
          <div className="card notes-view">
            <Linkify text={d.notes} />
          </div>
        </div>
      )}

      <Photos e={e} />

      <ProgressLog e={e} notes={notes} />

      <p className="tiny muted" style={{ marginTop: 26 }}>
        Added by {nameOf(e.createdBy, members)} {timeAgo(e.createdAt)}. Last change {e.updatedBy ? `by ${nameOf(e.updatedBy, members)} ` : ''}
        {timeAgo(e.updatedAt)}.
      </p>

      <EditSheet e={e} open={editing} onClose={() => setEditing(false)} />

      <Sheet open={menu} onClose={() => setMenu(false)}>
        <div className="stack">
          <h3>{d.title}</h3>
          {isProject ? (
            <button className="btn secondary block" onClick={() => { patch({ focus: false }, 'idea'); setMenu(false); toast('Moved back to Ideas'); }}>
              Move back to ideas
            </button>
          ) : (
            <button className="btn secondary block" onClick={() => { patch({ status: 'parked' }); setMenu(false); }}>
              Park it for later
            </button>
          )}
          <button className="btn secondary block" onClick={() => { setMenu(false); setClaudeInfo(true); }}>
            <Bot size={17} /> {e.open ? 'Stop sharing with Claude' : 'Share with Claude'}
          </button>
          <button
            className="btn danger block"
            onClick={async () => {
              if (!confirm(`Delete ${d.title} for everyone? This can't be undone.`)) return;
              setMenu(false);
              try {
                await Promise.all(d.images.map(removeImage));
                await deleteEntry(id);
                goBack(isProject ? '/building' : '/ideas');
              } catch (x) {
                toast(errText(x));
              }
            }}
          >
            <Trash2 size={17} /> Delete
          </button>
        </div>
      </Sheet>

      <ClaudeSheet e={e} open={claudeInfo} onClose={() => setClaudeInfo(false)} />
    </div>
  );
}

function ProjectControls({ e, patch }: { e: Entry; patch: (p: Partial<EntryData>) => Promise<void> }) {
  const d = e.data;
  const members = useVault((s) => s.members);
  const [progress, setProgress] = useState(d.progress);
  const [next, setNext] = useState(d.nextStep);
  const [editingNext, setEditingNext] = useState(false);
  useEffect(() => setProgress(d.progress), [d.progress]);
  useEffect(() => setNext(d.nextStep), [d.nextStep]);

  return (
    <div className={`section stack stage-${d.stage}`}>
      <div className="card row" style={{ gap: 16 }}>
        <Ring value={progress} size={64} />
        <div className="grow">
          <div className="small muted" style={{ marginBottom: 2 }}>Progress</div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={progress}
            onChange={(ev) => setProgress(Number(ev.target.value))}
            onPointerUp={() => progress !== d.progress && patch({ progress })}
            onTouchEnd={() => progress !== d.progress && patch({ progress })}
            onKeyUp={() => progress !== d.progress && patch({ progress })}
            aria-label="Progress"
          />
        </div>
      </div>
      <div className="field">
        <span>Stage</span>
        <div className="chips">
          {STAGES.map((s) => (
            <button key={s.id} className={`chip ${d.stage === s.id ? 'on' : ''}`} onClick={() => patch({ stage: s.id })}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>Next step</span>
        {editingNext || !d.nextStep ? (
          <form
            className="quick"
            onSubmit={(ev) => {
              ev.preventDefault();
              patch({ nextStep: next.trim() });
              setEditingNext(false);
            }}
          >
            <input placeholder="The one thing that moves this forward" value={next} onChange={(ev) => setNext(ev.target.value)} onBlur={() => { if (next.trim() !== d.nextStep) patch({ nextStep: next.trim() }); setEditingNext(false); }} />
          </form>
        ) : (
          <button className="card tap" onClick={() => setEditingNext(true)} style={{ fontWeight: 550 }}>
            {d.nextStep}
          </button>
        )}
      </div>
      {members.length > 1 && (
        <div className="field">
          <span>Who's on it</span>
          <div className="row wrap">
            {members.map((m) => {
              const on = d.owners.includes(m.userId);
              return (
                <button
                  key={m.userId}
                  className={`chip ${on ? 'on' : ''}`}
                  onClick={() => patch({ owners: on ? d.owners.filter((x) => x !== m.userId) : [...d.owners, m.userId] })}
                >
                  <Avatar member={m} /> {m.displayName || m.username}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function ProgressLog({ e, notes }: { e: Entry; notes: UpdateNote[] }) {
  const members = useVault((s) => s.members);
  const userId = useVault((s) => s.userId);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function add(ev: React.FormEvent) {
    ev.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await addUpdate(e.id, text.trim());
      setText('');
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="section">
      <div className="section-head">
        <h2>{e.kind === 'project' ? 'Progress' : 'Thinking'}</h2>
      </div>
      <form className="quick" onSubmit={add} style={{ marginBottom: 14 }}>
        <input placeholder={e.kind === 'project' ? 'What moved today?' : 'Add a thought'} value={text} onChange={(ev) => setText(ev.target.value)} />
        <button className="btn primary sm" disabled={busy || !text.trim()}>Log</button>
      </form>
      {notes.length === 0 ? (
        <p className="small muted">Nothing logged yet. Small notes add up to a clear story of how this came together.</p>
      ) : (
        <div className="timeline">
          {notes.map((n) => (
            <div className="item" key={n.id}>
              <span className="pin">{n.viaConnector ? <Bot size={14} /> : <TrendingUp size={14} />}</span>
              <div>
                <div className="small">
                  <b>{n.viaConnector || nameOf(n.createdBy, members)}</b> <span className="muted">· {timeAgo(n.createdAt)}</span>
                  {n.progress !== undefined && <span className="badge accent" style={{ marginLeft: 6, height: 20 }}>{n.progress}%</span>}
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>
                  <Linkify text={n.text} />
                </div>
                {n.createdBy === userId && (
                  <button className="btn ghost sm" style={{ height: 26, padding: 0, fontSize: 12.5 }} onClick={() => deleteUpdate(n.id)}>
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Photo({ img, onRemove }: { img: ImageRef; onRemove: () => void }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    imageUrl(getKey(), img).then((u) => alive && setSrc(u)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [img]);
  return (
    <div className="ph">
      {src ? (
        <a href={src} target="_blank" rel="noopener noreferrer">
          <img src={src} alt="" />
        </a>
      ) : (
        <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
          <div className="spinner" />
        </div>
      )}
      <button className="icon-btn" style={{ position: 'absolute', top: 4, right: 4, width: 28, height: 28 }} onClick={onRemove} aria-label="Remove photo">
        <X size={14} />
      </button>
    </div>
  );
}

function Photos({ e }: { e: Entry }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const added: ImageRef[] = [];
      for (const f of Array.from(files).slice(0, 6)) added.push(await uploadImage(getKey(), getState().vault!.id, f));
      const cur = getState().entries[e.id];
      await saveEntry(e.id, { images: [...(cur?.data.images || []), ...added] });
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }
  return (
    <div className="section">
      <div className="section-head">
        <h2>Photos</h2>
        <button className="btn ghost sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          <ImagePlus size={16} /> {busy ? 'Locking photo' : 'Add'}
        </button>
      </div>
      <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(ev) => onFiles(ev.target.files)} />
      {e.data.images.length === 0 ? (
        <p className="small muted">Sketches, whiteboards, screenshots. Photos are encrypted on your phone too.</p>
      ) : (
        <div className="photo-grid">
          {e.data.images.map((img) => (
            <Photo
              key={img.path}
              img={img}
              onRemove={async () => {
                if (!confirm('Remove this photo?')) return;
                await saveEntry(e.id, { images: e.data.images.filter((x) => x.path !== img.path) });
                removeImage(img).catch(() => {});
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function EditSheet({ e, open, onClose }: { e: Entry; open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(e.data.title);
  const [summary, setSummary] = useState(e.data.summary);
  const [notes, setNotes] = useState(e.data.notes);
  const [tags, setTags] = useState(e.data.tags.join(', '));
  const [liveUrl, setLiveUrl] = useState(e.data.liveUrl);
  const [links, setLinks] = useState<Link[]>(e.data.links);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setTitle(e.data.title);
      setSummary(e.data.summary);
      setNotes(e.data.notes);
      setTags(e.data.tags.join(', '));
      setLiveUrl(e.data.liveUrl);
      setLinks(e.data.links);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setBusy(true);
    try {
      await saveEntry(e.id, {
        title: title.trim() || e.data.title,
        summary: summary.trim(),
        notes,
        tags: tags
          .split(',')
          .map((t) => t.trim().replace(/^#/, ''))
          .filter(Boolean)
          .slice(0, 12),
        liveUrl: safeUrl(liveUrl),
        links: links.map((l) => ({ label: l.label.trim(), url: safeUrl(l.url) })).filter((l) => l.url),
      });
      onClose();
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <div className="stack">
        <div className="row between">
          <h2>Edit</h2>
          <button className="btn primary sm" onClick={save} disabled={busy}>
            {busy ? 'Saving' : 'Save'}
          </button>
        </div>
        <input className="input big" value={title} onChange={(ev) => setTitle(ev.target.value)} />
        <label className="field">
          <span>Summary</span>
          <textarea className="textarea" rows={2} style={{ minHeight: 64 }} value={summary} onChange={(ev) => setSummary(ev.target.value)} />
        </label>
        <label className="field">
          <span>Notes</span>
          <textarea className="textarea" rows={8} style={{ minHeight: 180 }} value={notes} onChange={(ev) => setNotes(ev.target.value)} placeholder="Problem, who it's for, how it makes money, open questions" />
        </label>
        <label className="field">
          <span>Tags, separated by commas</span>
          <input className="input" value={tags} onChange={(ev) => setTags(ev.target.value)} autoCapitalize="none" placeholder="fintech, agents, zambia" />
        </label>
        {e.kind === 'project' && (
          <label className="field">
            <span>Live build link</span>
            <input className="input" inputMode="url" autoCapitalize="none" value={liveUrl} onChange={(ev) => setLiveUrl(ev.target.value)} placeholder="yourapp.vercel.app" />
          </label>
        )}
        <div className="field">
          <span>Other links (repo, Lovable, docs, designs)</span>
          {links.map((l, i) => (
            <div className="row" key={i}>
              <input className="input" style={{ flex: '0 0 34%' }} placeholder="Label" value={l.label} onChange={(ev) => setLinks(links.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)))} />
              <input className="input grow" inputMode="url" autoCapitalize="none" placeholder="Link" value={l.url} onChange={(ev) => setLinks(links.map((x, j) => (j === i ? { ...x, url: ev.target.value } : x)))} />
              <button className="icon-btn" onClick={() => setLinks(links.filter((_, j) => j !== i))} aria-label="Remove link">
                <X size={16} />
              </button>
            </div>
          ))}
          <button className="btn secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => setLinks([...links, { label: '', url: '' }])}>
            Add a link
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function ClaudeSheet({ e, open, onClose }: { e: Entry; open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  async function flip(v: boolean) {
    setBusy(true);
    try {
      await setOpen(e.id, v);
      toast(v ? 'Claude can read this now' : 'Encrypted again');
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open={open} onClose={onClose}>
      <div className="stack">
        <div className="row">
          <Bot size={24} style={{ color: 'var(--sky)' }} />
          <h2 className="grow">Claude can read</h2>
          <Toggle checked={e.open} onChange={(v) => !busy && flip(v)} label="Claude can read" />
        </div>
        <p className="sub" style={{ margin: 0 }}>
          {e.open
            ? `${e.data.title} is readable by your Claude and Lovable connectors, and by the server that stores it. Chat messages and photos stay encrypted either way.`
            : `${e.data.title} is encrypted on your phones, so only people with the vault passphrase can read it.`}
        </p>
        <p className="small muted" style={{ margin: 0 }}>
          Turn it on when you want Claude to plan, review or log progress on it. You can turn it off any time and it gets locked again. Connector keys live under Team.
        </p>
        <button className="btn secondary block" onClick={onClose}>Done</button>
      </div>
    </Sheet>
  );
}
