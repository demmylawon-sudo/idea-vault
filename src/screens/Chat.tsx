import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ChevronLeft, Hash, Lock, MessageCircle, Reply, Trash2, X } from 'lucide-react';
import { deleteMessage, nameOf, sendMessage, useVault } from '../lib/store';
import type { Message } from '../lib/types';
import { Avatar, clock, dayLabel, Empty, errText, goBack, Linkify, navigate, timeAgo, toast, useNow } from '../components/ui';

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
      <div className="banner" style={{ marginBottom: 16 }}>
        <Lock size={18} style={{ color: 'var(--accent)', flex: 'none', marginTop: 2 }} />
        <div className="small">Every message is encrypted on the sender's phone. Only people with the vault passphrase can read them, not the server and not Claude.</div>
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
                  {c.last ? `${c.last.sender === userId ? 'You' : nameOf(c.last.sender, members)}: ${c.last.text}` : 'Say hello'}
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
  const bodyRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const list = useMemo(() => Object.values(messages).filter((m) => m.channel === channel).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [messages, channel]);

  useEffect(() => {
    markRead(channel);
  }, [channel, list.length]);
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [list.length]);

  function grow() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  }

  async function send() {
    const t = text.trim();
    if (!t) return;
    setText('');
    const r = replyTo?.id;
    setReplyTo(null);
    requestAnimationFrame(grow);
    try {
      await sendMessage(channel, t, r);
    } catch (x) {
      setText(t);
      toast(errText(x));
    }
  }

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
              <div className={`bubble ${mine ? 'me' : 'them'} ${m.broken ? 'broken' : ''}`} onClick={() => setPicked(m)}>
                {quoted && <div className="reply-quote">{quoted.text.slice(0, 120)}</div>}
                <Linkify text={m.text} />
              </div>
            </div>
          );
        })}
      </div>
      {picked && (
        <div className="row" style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', background: 'var(--bg-raise)', gap: 8 }}>
          <span className="small muted grow ellipsis">{picked.text}</span>
          <button className="btn secondary sm" onClick={() => { setReplyTo(picked); setPicked(null); taRef.current?.focus(); }}>
            <Reply size={15} /> Reply
          </button>
          {picked.sender === userId && (
            <button className="btn danger sm" onClick={() => { deleteMessage(picked.id); setPicked(null); }}>
              <Trash2 size={15} />
            </button>
          )}
          <button className="icon-btn" style={{ width: 36, height: 36 }} onClick={() => setPicked(null)} aria-label="Close">
            <X size={16} />
          </button>
        </div>
      )}
      {replyTo && (
        <div className="row small" style={{ padding: '8px 14px', borderTop: '1px solid var(--line)', background: 'var(--bg-raise)', gap: 8 }}>
          <Reply size={14} style={{ color: 'var(--accent)' }} />
          <span className="grow ellipsis muted">Replying to {nameOf(replyTo.sender, members)}: {replyTo.text}</span>
          <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setReplyTo(null)} aria-label="Cancel reply">
            <X size={14} />
          </button>
        </div>
      )}
      <div className="chat-input">
        <textarea
          ref={taRef}
          rows={1}
          placeholder="Message"
          value={text}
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
        <button className="btn primary" style={{ width: 44, height: 44, padding: 0 }} onClick={send} disabled={!text.trim()} aria-label="Send">
          <ArrowUp size={20} />
        </button>
      </div>
    </div>
  );
}
