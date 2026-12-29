import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Check, CheckCheck, ChevronLeft, Clock3, Copy, Hash, Lock, MessageCircle, Mic, Plus, Reply, Smile, SmilePlus, Trash2, X } from 'lucide-react';
import { deleteMessage, markSeen, nameOf, react, receiptOf, receiptsByPerson, sendMessage, sendSticker, useVault } from '../lib/store';
import { draftFrom, type Draft } from '../lib/files';
import type { Attachment, Member, Message, Reaction, Receipt } from '../lib/types';
import { AttachMenu, Attachments, DraftStrip, msgPreview, PushNudge, Recorder, recordingPossible, StickerImg, StickerTray, Viewer } from './ChatParts';
import { Avatar, clock, copyText, dayLabel, Empty, errText, goBack, Linkify, navigate, Sheet, timeAgo, toast, useNow } from '../components/ui';

const QUICK = ['❤️', '👍', '😂', '😮', '😢', '🙏'];
const MORE = ['🔥', '🎉', '👏', '💯', '🤔', '😍', '🥹', '😅', '🙌', '👀', '✅', '❌', '💡', '🚀', '😭', '🤝', '💪', '😎', '🤯', '🫡', '🥳', '😤', '🙈', '✨'];

function Ticks({ r }: { r: Receipt }) {
  if (r === 'pending') return <Clock3 size={13} className="tick pending" aria-label="Sending" />;
  if (r === 'sent') return <Check size={15} className="tick" aria-label="Sent" />;
  return <CheckCheck size={15} className={`tick ${r === 'seen' ? 'seen' : ''}`} aria-label={r === 'seen' ? 'Seen' : 'Delivered'} />;
}

function Pills({ list, me, onToggle }: { list: Reaction[]; me: string | null; onToggle: (e: string) => void }) {
  const groups = new Map<string, { n: number; mine: boolean }>();
  for (const r of list) {
    const g = groups.get(r.emoji) || { n: 0, mine: false };
    g.n++;
    if (r.userId === me) g.mine = true;
    groups.set(r.emoji, g);
  }
  return (
    <>
      {[...groups.entries()].map(([e, g]) => (
        <button key={e} className={`react-pill ${g.mine ? 'mine' : ''}`} onClick={() => onToggle(e)} aria-label={`${e} ${g.n}${g.mine ? ', yours' : ''}`}>
          <span>{e}</span>
          {g.n > 1 && <b>{g.n}</b>}
        </button>
      ))}
    </>
  );
}

function useLongPress(onLong: () => void) {
  const t = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (t.current) clearTimeout(t.current);
    t.current = null;
  };
  return {
    onTouchStart: (e: React.TouchEvent) => {
      fired.current = false;
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      clear();
      t.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(10);
        onLong();
      }, 420);
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s0 = start.current;
      if (s0 && Math.hypot(e.touches[0].clientX - s0.x, e.touches[0].clientY - s0.y) > 10) clear();
    },
    onTouchEnd: (e: React.TouchEvent) => {
      clear();
      if (fired.current) e.preventDefault();
    },
    onTouchCancel: clear,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      clear();
      onLong();
    },
  };
}

function Bubble({ m, mine, children, onPick, className }: { m: Message; mine: boolean; children: React.ReactNode; onPick: (m: Message) => void; className: string }) {
  const lp = useLongPress(() => onPick(m));
  return (
    <div
      className={`${className} ${mine ? 'me' : 'them'}`}
      {...lp}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a,button,audio,video,img,.att')) return;
        onPick(m);
      }}
    >
      {children}
    </div>
  );
}

const RECEIPT_LABEL = { seen: 'Seen', delivered: 'Delivered', sent: 'Sent, not delivered yet' } as const;

function MessageSheet({ m, onClose, onReply, members, me, reactions }: { m: Message | null; onClose: () => void; onReply: (m: Message) => void; members: Member[]; me: string | null; reactions: Reaction[] }) {
  const reads = useVault((s) => s.reads);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [m?.id]);
  if (!m) return <Sheet open={false} onClose={onClose}>{null}</Sheet>;
  const mine = m.sender === me;
  const myEmoji = reactions.find((r) => r.userId === me)?.emoji;
  const pick = (e: string) => {
    onClose();
    react(m.id, e).catch((x) => toast(errText(x)));
  };
  const people = mine && !m.pending ? receiptsByPerson(m, { members, reads }) : [];
  return (
    <Sheet open onClose={onClose}>
      <div className="small muted ellipsis" style={{ marginBottom: 12 }}>
        {mine ? 'You' : nameOf(m.sender, members)} · {clock(m.createdAt)}: {msgPreview(m).slice(0, 80)}
      </div>
      {!m.pending && (
        <div className="react-row">
          {QUICK.map((e) => (
            <button key={e} className={`react-btn ${myEmoji === e ? 'on' : ''}`} onClick={() => pick(e)} aria-label={`React ${e}`}>
              {e}
            </button>
          ))}
          <button className={`react-btn more ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-label="More reactions">
            <SmilePlus size={20} />
          </button>
        </div>
      )}
      {more && (
        <div className="react-grid">
          {MORE.map((e) => (
            <button key={e} className={`react-btn ${myEmoji === e ? 'on' : ''}`} onClick={() => pick(e)} aria-label={`React ${e}`}>
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="stack" style={{ gap: 8, marginTop: 14 }}>
        <button className="btn secondary" onClick={() => { onReply(m); onClose(); }}>
          <Reply size={16} /> Reply
        </button>
        {m.text && (
          <button className="btn secondary" onClick={() => { copyText(m.text!); onClose(); }}>
            <Copy size={16} /> Copy text
          </button>
        )}
        {mine && (
          <button className="btn danger" onClick={() => { if (confirm('Delete this message for everyone?')) { deleteMessage(m.id); onClose(); } }}>
            <Trash2 size={16} /> Delete for everyone
          </button>
        )}
      </div>
      {reactions.length > 0 && (
        <>
          <div className="eyebrow" style={{ margin: '16px 0 6px' }}>Reactions</div>
          {reactions.map((r) => (
            <div key={r.id} className="row small" style={{ gap: 10, padding: '5px 0' }}>
              <Avatar userId={r.userId} member={members.find((x) => x.userId === r.userId)} />
              <span className="grow">{r.userId === me ? 'You' : nameOf(r.userId, members)}</span>
              <span style={{ fontSize: 20 }}>{r.emoji}</span>
            </div>
          ))}
        </>
      )}
      {people.length > 0 && (
        <>
          <div className="eyebrow" style={{ margin: '16px 0 6px' }}>Message info</div>
          {people.map((p) => (
            <div key={p.userId} className="row small" style={{ gap: 10, padding: '5px 0' }}>
              <Avatar userId={p.userId} member={members.find((x) => x.userId === p.userId)} />
              <span className="grow">{nameOf(p.userId, members)}</span>
              <span className="row muted" style={{ gap: 4 }}>
                <Ticks r={p.state} /> {RECEIPT_LABEL[p.state]}
              </span>
            </div>
          ))}
        </>
      )}
    </Sheet>
  );
}

const READ_KEY = 'idea-vault-read';
export function lastRead(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(READ_KEY) || '{}');
  } catch {
    return {};
  }
}
function markRead(channel: string) {
  const r = lastRead();
  r[channel] = new Date().toISOString();
  localStorage.setItem(READ_KEY, JSON.stringify(r));
  window.dispatchEvent(new Event('idea-vault-read'));
}
export function useUnread(): number {
  const messages = useVault((s) => s.messages);
  const userId = useVault((s) => s.userId);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    window.addEventListener('idea-vault-read', f);
    return () => window.removeEventListener('idea-vault-read', f);
  }, []);
  return useMemo(() => {
    const r = lastRead();
    return Object.values(messages).filter((m) => m.sender !== userId && (!r[m.channel] || m.createdAt > r[m.channel])).length;
  }, [messages, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function ChatList() {
  useNow();
  const messages = useVault((s) => s.messages);
  const entries = useVault((s) => s.entries);
  const members = useVault((s) => s.members);
  const userId = useVault((s) => s.userId);
  useUnread();
  const read = lastRead();

  const channels = useMemo(() => {
    const by: Record<string, Message[]> = { general: [] };
    for (const m of Object.values(messages)) (by[m.channel] ||= []).push(m);
    return Object.entries(by)
      .map(([id, list]) => {
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const last = list[list.length - 1];
        const unread = list.filter((m) => m.sender !== userId && (!read[id] || m.createdAt > read[id])).length;
        return { id, last, unread, title: id === 'general' ? 'Everyone' : entries[id]?.data.title || 'Old thread' };
      })
      .sort((a, b) => (a.id === 'general' ? -1 : b.id === 'general' ? 1 : (b.last?.createdAt || '').localeCompare(a.last?.createdAt || '')));
  }, [messages, entries, userId, read]);

  return (
    <div className="screen">
      <div className="topbar">
        <div>
          <div className="eyebrow">Chat</div>
          <h1>Between <em>us.</em></h1>
        </div>
      </div>
      <PushNudge />
      <div className="banner" style={{ marginBottom: 16 }}>
        <Lock size={18} style={{ color: 'var(--accent)', flex: 'none', marginTop: 2 }} />
        <div className="small">Every message, photo, file, voice note and sticker is encrypted on the sender's phone. Only people with the vault passphrase can read them, not the server and not Claude.</div>
      </div>
      <div className="list">
        {channels.map((c) => (
          <button key={c.id} className="card tap row" style={{ gap: 12 }} onClick={() => navigate(`/chat/${c.id}`)}>
            <span className="avatar lg" style={{ background: c.id === 'general' ? 'var(--accent)' : 'var(--card-2)', color: c.id === 'general' ? 'var(--accent-ink)' : 'var(--text-2)' }}>
              {c.id === 'general' ? <MessageCircle size={20} /> : <Hash size={18} />}
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row between">
                <div className="ellipsis" style={{ fontWeight: 650 }}>{c.title}</div>
                {c.last && <span className="tiny muted">{timeAgo(c.last.createdAt)}</span>}
              </div>
              <div className="row between">
                <div className="small muted ellipsis">
                  {c.last ? `${c.last.sender === userId ? 'You' : nameOf(c.last.sender, members)}: ${msgPreview(c.last)}` : 'Say hello'}
                </div>
                {c.unread > 0 && <span className="badge clay" style={{ height: 20 }}>{c.unread}</span>}
              </div>
            </div>
          </button>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 16 }}>Each project gets its own thread. Open a project and tap Talk about this.</p>
    </div>
  );
}

export function ChatThread({ channel }: { channel: string }) {
  const messages = useVault((s) => s.messages);
  const members = useVault((s) => s.members);
  const userId = useVault((s) => s.userId);
  const entry = useVault((s) => (channel === 'general' ? null : s.entries[channel]));
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [picked, setPicked] = useState<Message | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [tray, setTray] = useState(false);
  const [recording, setRecording] = useState(false);
  const [view, setView] = useState<{ url: string; a: Attachment } | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const reactions = useVault((s) => s.reactions);
  const reads = useVault((s) => s.reads);
  const list = useMemo(() => Object.values(messages).filter((m) => m.channel === channel).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [messages, channel]);
  const byMsg = useMemo(() => {
    const out: Record<string, Reaction[]> = {};
    for (const r of Object.values(reactions)) (out[r.messageId] ||= []).push(r);
    for (const k in out) out[k].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return out;
  }, [reactions]);
  const lastMine = useMemo(() => [...list].reverse().find((m) => m.sender === userId)?.id, [list, userId]);

  useEffect(() => {
    markRead(channel);
    markSeen(channel);
  }, [channel, list.length]);
  useEffect(() => {
    const f = () => {
      if (document.visibilityState === 'visible') {
        markRead(channel);
        markSeen(channel);
      }
    };
    document.addEventListener('visibilitychange', f);
    window.addEventListener('focus', f);
    return () => {
      document.removeEventListener('visibilitychange', f);
      window.removeEventListener('focus', f);
    };
  }, [channel]);
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [list.length]);

  function grow() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  }

  async function addFiles(list: File[], asPhoto: boolean) {
    const out: Draft[] = [];
    for (const f of list.slice(0, 10)) {
      try {
        out.push(await draftFrom(f, asPhoto));
      } catch (x) {
        toast(errText(x));
      }
    }
    if (list.length > 10) toast('Up to 10 at a time.');
    if (out.length) setDrafts((d) => [...d, ...out].slice(0, 10));
  }

  async function send(extra: Draft[] = []) {
    if (sending) return;
    const t = text.trim();
    const files = [...drafts, ...extra];
    if (!t && !files.length) return;
    setText('');
    setDrafts([]);
    const r = replyTo?.id;
    setReplyTo(null);
    requestAnimationFrame(grow);
    if (files.length) setSending(files.length === 1 ? 'Encrypting and sending' : `Encrypting and sending 1 of ${files.length}`);
    try {
      await sendMessage(channel, t, r, files, (done, total) => total > 1 && done < total && setSending(`Encrypting and sending ${done + 1} of ${total}`));
    } catch (x) {
      setText(t);
      setDrafts(files.filter((f) => !extra.includes(f)));
      toast(errText(x));
    } finally {
      setSending(null);
    }
  }

  async function pickSticker(s: Parameters<typeof sendSticker>[1]) {
    try {
      await sendSticker(channel, s);
    } catch (x) {
      toast(errText(x));
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    addFiles(files, true);
  }

  const canSend = !!text.trim() || drafts.length > 0;

  const title = channel === 'general' ? 'Everyone' : entry?.data.title || 'Thread';
  let lastDay = '';
  let lastSender = '';
  let lastAt = 0;

  return (
    <div className="chat-screen">
      <div className="chat-head">
        <button className="back" onClick={() => goBack('/chat')} aria-label="Back">
          <ChevronLeft size={22} />
        </button>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis" style={{ fontWeight: 650 }}>{title}</div>
          <div className="tiny muted row" style={{ gap: 4 }}>
            <Lock size={11} /> {members.length} {members.length === 1 ? 'person' : 'people'}, encrypted
          </div>
        </div>
        {entry && (
          <button className="btn secondary sm" onClick={() => navigate(`/item/${entry.id}`)}>
            Open
          </button>
        )}
      </div>
      <div className="chat-nudge"><PushNudge /></div>
      <div className="chat-body" ref={bodyRef}>
        {list.length === 0 && (
          <Empty title="No messages yet" icon={<MessageCircle size={26} />}>
            {channel === 'general' ? 'Anything on your mind?' : `Start talking about ${title}.`}
          </Empty>
        )}
        {list.map((m) => {
          const day = dayLabel(m.createdAt);
          const showDay = day !== lastDay;
          const at = new Date(m.createdAt).getTime();
          const showMeta = showDay || m.sender !== lastSender || at - lastAt > 10 * 60 * 1000;
          lastDay = day;
          lastSender = m.sender;
          lastAt = at;
          const mine = m.sender === userId;
          const quoted = m.replyTo ? messages[m.replyTo] : null;
          const rx = byMsg[m.id] || [];
          const receipt = mine ? receiptOf(m, { members, reads }) : null;
          const showTicks = mine && (m.id === lastMine || receipt !== 'seen');
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {showDay && <div className="day-sep">{day}</div>}
              {showMeta && (
                <div className={`msg-meta row ${mine ? 'me' : ''}`} style={{ gap: 6 }}>
                  {!mine && <Avatar member={members.find((x) => x.userId === m.sender)} userId={m.sender} />}
                  {mine ? '' : nameOf(m.sender, members) + ' · '}
                  {clock(m.createdAt)}
                </div>
              )}
              {m.sticker ? (
                <Bubble m={m} mine={mine} onPick={setPicked} className={`bubble sticker-msg ${m.pending ? 'pending' : ''}`}>
                  <StickerImg sticker={m.sticker} />
                </Bubble>
              ) : (
                <Bubble m={m} mine={mine} onPick={setPicked} className={`bubble ${m.broken ? 'broken' : ''} ${m.files?.length ? 'media' : ''} ${m.pending ? 'pending' : ''}`}>
                  {quoted && <div className={`reply-quote ${m.files?.length ? 'att-text' : ''}`}>{msgPreview(quoted).slice(0, 120)}</div>}
                  {m.files?.length ? <Attachments files={m.files} onOpenImage={(url, a) => setView({ url, a })} /> : null}
                  {m.text && (m.files?.length ? <div className="att-text"><Linkify text={m.text} /></div> : <Linkify text={m.text} />)}
                </Bubble>
              )}
              {(rx.length > 0 || showTicks) && (
                <div className={`msg-foot ${mine ? 'me' : ''}`}>
                  <Pills list={rx} me={userId} onToggle={(e) => react(m.id, e).catch((x) => toast(errText(x)))} />
                  {showTicks && receipt && <Ticks r={receipt} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {replyTo && (
        <div className="row small" style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', background: 'var(--bg-raise)', gap: 8 }}>
          <Reply size={14} style={{ color: 'var(--accent)' }} />
          <span className="grow ellipsis muted">Replying to {nameOf(replyTo.sender, members)}: {msgPreview(replyTo)}</span>
          <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setReplyTo(null)} aria-label="Cancel reply">
            <X size={14} />
          </button>
        </div>
      )}
      <DraftStrip drafts={drafts} onRemove={(i) => setDrafts((d) => d.filter((_, k) => k !== i))} />
      {sending && <div className="send-note tiny muted">{sending}</div>}
      {recording ? (
        <Recorder
          onCancel={() => setRecording(false)}
          onDone={(d) => {
            setRecording(false);
            send([d]);
          }}
        />
      ) : (
        <div className="chat-input">
          <button className="icon-btn" style={{ width: 44, height: 44 }} onClick={() => setMenu(true)} aria-label="Add a photo, file or sticker">
            <Plus size={20} />
          </button>
          <textarea
            ref={taRef}
            rows={1}
            placeholder="Message"
            value={text}
            onPaste={onPaste}
            onChange={(e) => {
              setText(e.target.value);
              grow();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) {
                e.preventDefault();
                send();
              }
            }}
          />
          {!canSend && (
            <button className="icon-btn" style={{ width: 44, height: 44 }} onClick={() => setTray(true)} aria-label="Stickers">
              <Smile size={20} />
            </button>
          )}
          {canSend || !recordingPossible() ? (
            <button className="btn primary" style={{ width: 44, height: 44, padding: 0 }} onClick={() => send()} disabled={!canSend || !!sending} aria-label="Send">
              <ArrowUp size={20} />
            </button>
          ) : (
            <button className="btn primary" style={{ width: 44, height: 44, padding: 0 }} onClick={() => setRecording(true)} disabled={!!sending} aria-label="Record a voice note">
              <Mic size={20} />
            </button>
          )}
        </div>
      )}
      <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; addFiles(f, true); }} />
      <input ref={docRef} type="file" multiple hidden onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; addFiles(f, false); }} />
      <AttachMenu open={menu} onClose={() => setMenu(false)} onPhotos={() => photoRef.current?.click()} onFiles={() => docRef.current?.click()} onStickers={() => setTray(true)} />
      <StickerTray open={tray} onClose={() => setTray(false)} onPick={pickSticker} />
      <Viewer open={view} onClose={() => setView(null)} />
      <MessageSheet m={picked ? messages[picked.id] || null : null} onClose={() => setPicked(null)} onReply={(m) => { setReplyTo(m); taRef.current?.focus(); }} members={members} me={userId} reactions={picked ? byMsg[picked.id] || [] : []} />
    </div>
  );
}
