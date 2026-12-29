import { useEffect, useRef, useState } from 'react';
import { Bell, Bot, Camera, Copy, Crown, Loader2, KeyRound, Lock, LockKeyhole, LogOut, Plus, Share, ShieldCheck, Smartphone, Sparkles, Trash2, UserPlus, X } from 'lucide-react';
import { setAvatar, cancelInvite, changePassphrase, changePassword, createConnectorKey, invite, lock, removeMember, renameVault, resetMemberPassword, revokeConnectorKey, setDisplayName, setRole, signOut, useVault } from '../lib/store';
import type { Member } from '../lib/types';
import { disablePush, enablePush, isIOS, isStandalone, pushState } from '../lib/push';
import { Avatar, copyText, errText, PassphraseField, Sheet, timeAgo, toast, Toggle } from '../components/ui';
import { avatarDraft } from '../lib/files';
import { passphraseBits, suggestPassphrase, tidyPassphrase } from '../lib/crypto';

export function TeamScreen() {
  const me = useVault((s) => s.me);
  const members = useVault((s) => s.members);
  const invites = useVault((s) => s.invites);
  const vault = useVault((s) => s.vault);
  const tokens = useVault((s) => s.tokens);
  const isOwner = me?.role === 'owner';
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [resetFor, setResetFor] = useState<Member | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<'member' | 'owner'>('member');
  const [name, setName] = useState(me?.displayName || '');
  const [vname, setVname] = useState(vault?.name || '');
  const [push, setPush] = useState<Awaited<ReturnType<typeof pushState>>>('off');
  const [pushBusy, setPushBusy] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [phraseOpen, setPhraseOpen] = useState(false);
  const [picBusy, setPicBusy] = useState(false);
  const hasPic = useVault((s) => !!(s.userId && s.avatars[s.userId]));
  const picRef = useRef<HTMLInputElement>(null);

  async function changePic(f: File | null) {
    setPicBusy(true);
    try {
      await setAvatar(f ? await avatarDraft(f) : null);
      toast(f ? 'Picture updated for everyone' : 'Picture removed');
    } catch (x) {
      toast(errText(x));
    } finally {
      setPicBusy(false);
    }
  }

  useEffect(() => {
    pushState().then(setPush).catch(() => setPush('unsupported'));
  }, []);

  async function makeInvite() {
    try {
      setInviteCode(await invite(inviteName, inviteRole));
    } catch (x) {
      toast(errText(x));
    }
  }

  function closeInvite() {
    setInviteOpen(false);
    setInviteCode('');
    setInviteName('');
  }

  async function togglePush(on: boolean) {
    setPushBusy(true);
    try {
      if (on) await enablePush();
      else await disablePush();
      setPush(await pushState());
    } catch (x) {
      toast(errText(x));
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <div className="screen">
      <div className="topbar">
        <div>
          <div className="eyebrow">Team</div>
          <h1>{vault?.name}</h1>
        </div>
      </div>

      {isIOS() && !isStandalone() && (
        <button className="banner" style={{ width: '100%', textAlign: 'left', marginBottom: 16, cursor: 'pointer' }} onClick={() => setInstallOpen(true)}>
          <Smartphone size={20} style={{ color: 'var(--accent)', flex: 'none' }} />
          <div className="small">
            <b>Add this to your Home Screen</b>
            <div className="sub">It opens like a normal app and can send you notifications.</div>
          </div>
        </button>
      )}

      <div className="section-head">
        <h2>People</h2>
        {isOwner && (
          <button className="btn secondary sm" onClick={() => setInviteOpen(true)}>
            <UserPlus size={16} /> Invite
          </button>
        )}
      </div>
      <div className="card" style={{ padding: '2px 14px' }}>
        {members.map((m) => (
          <div className="setting" key={m.userId}>
            <Avatar member={m} size="lg" />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 6 }}>
                <b className="ellipsis">{m.displayName || m.username}</b>
                {m.userId === me?.userId && <span className="tiny muted">you</span>}
                {m.role === 'owner' && <Crown size={14} style={{ color: 'var(--accent)' }} />}
              </div>
              <div className="small muted ellipsis">@{m.username}</div>
            </div>
            {isOwner && m.userId !== me?.userId && (
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn ghost sm"
                  onClick={async () => {
                    try {
                      await setRole(m.userId, m.role === 'owner' ? 'member' : 'owner');
                    } catch (x) {
                      toast(errText(x));
                    }
                  }}
                >
                  {m.role === 'owner' ? 'Make member' : 'Make owner'}
                </button>
                <button className="icon-btn" aria-label={`Set a new password for ${m.displayName || m.username}`} onClick={() => setResetFor(m)}>
                  <KeyRound size={16} />
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Remove ${m.displayName || m.username}`}
                  onClick={async () => {
                    if (!confirm(`Remove ${m.displayName || m.username} from the vault? They lose access straight away.`)) return;
                    try {
                      await removeMember(m.userId);
                      toast('Removed');
                    } catch (x) {
                      toast(errText(x));
                    }
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            )}
          </div>
        ))}
        {invites.map((i) => (
          <div className="setting" key={i.id}>
            <span className="avatar lg" style={{ background: 'var(--card-2)', color: 'var(--muted)' }}>
              <UserPlus size={18} />
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <b className="ellipsis">{i.label || 'Invite code'}</b>
              <div className="small muted">Made {timeAgo(i.createdAt)}, not used yet</div>
            </div>
            {isOwner && (
              <button className="icon-btn" onClick={() => cancelInvite(i.id)} aria-label="Cancel invite">
                <X size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="small muted">
        New people join with a one time invite code and pick their own username and password. Then they unlock with the vault passphrase. Give the code and the passphrase in person or on a call, never in a text or email.
      </p>

      <div className="section">
        <div className="section-head">
          <h2>You</h2>
        </div>
        <div className="card stack">
          <div className="avatar-edit">
            <Avatar member={me} size="xl" />
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn secondary sm" disabled={picBusy} onClick={() => picRef.current?.click()}>
                {picBusy ? <Loader2 size={15} className="spin" /> : <Camera size={15} />} {hasPic ? 'Change picture' : 'Add a picture'}
              </button>
              {hasPic && (
                <button className="btn ghost sm" disabled={picBusy} onClick={() => confirm('Remove your picture?') && changePic(null)}>
                  <Trash2 size={15} /> Remove
                </button>
              )}
            </div>
            <input ref={picRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0] || null; e.target.value = ''; if (f) changePic(f); }} />
          </div>
          <div className="tiny muted">Encrypted like everything else. Shows in chat and on this page for both of you.</div>
          <label className="field">
            <span>Your name</span>
            <div className="row">
              <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn secondary sm" disabled={!name.trim() || name === me?.displayName} onClick={() => setDisplayName(name).then(() => toast('Saved')).catch((x) => toast(errText(x)))}>
                Save
              </button>
            </div>
          </label>
          <div className="setting" style={{ paddingBottom: 0 }}>
            <Bell size={20} style={{ color: 'var(--accent)', flex: 'none' }} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Notifications</div>
              <div className="small muted">
                {push === 'needsInstall'
                  ? 'Add the app to your Home Screen first, then switch this on.'
                  : push === 'denied'
                    ? 'Blocked. Turn them on in iPhone Settings, Notifications, Vault.'
                    : push === 'unsupported'
                      ? "This browser can't receive them."
                      : 'New messages and ideas. They never show what was written.'}
              </div>
            </div>
            <Toggle checked={push === 'on'} onChange={(v) => !pushBusy && (push === 'on' || push === 'off') && togglePush(v)} label="Notifications" />
          </div>
        </div>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Claude and Lovable</h2>
          <button className="btn secondary sm" onClick={() => setKeyOpen(true)}>
            <Plus size={16} /> New key
          </button>
        </div>
        <div className="card stack tight">
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <Bot size={20} style={{ color: 'var(--sky)', flex: 'none', marginTop: 2 }} />
            <div className="small sub">
              A connector key lets your Claude or Lovable read and update only the projects and ideas switched to Claude can read. Everything else, and all chat, stays encrypted.
            </div>
          </div>
          {tokens.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>No keys yet.</p>
          ) : (
            tokens.map((t) => (
              <div className="setting" key={t.id}>
                <KeyRound size={18} style={{ color: 'var(--muted)', flex: 'none' }} />
                <div className="grow">
                  <b>{t.label}</b>
                  <div className="small muted">Made {timeAgo(t.createdAt)}{t.lastUsedAt ? `, used ${timeAgo(t.lastUsedAt)}` : ', not used yet'}</div>
                </div>
                <button
                  className="btn danger sm"
                  onClick={async () => {
                    if (!confirm(`Turn off the ${t.label} key? Anything using it stops working.`)) return;
                    await revokeConnectorKey(t.id).catch((x) => toast(errText(x)));
                  }}
                >
                  Turn off
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="section">
        <div className="section-head">
          <h2>Security</h2>
        </div>
        <div className="card" style={{ padding: '2px 14px' }}>
          <div className="setting">
            <ShieldCheck size={20} style={{ color: 'var(--leaf)', flex: 'none' }} />
            <div className="grow small sub">
              Ideas, notes, progress, photos and messages are locked with AES 256 on your phone before they're saved. The database only holds scrambled text, and access rules stop anyone outside this list from even fetching that.
            </div>
          </div>
          <button className="setting" style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left' }} onClick={() => lock()}>
            <Lock size={20} style={{ color: 'var(--accent)', flex: 'none' }} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Lock now</div>
              <div className="small muted">Forget the key on this phone until the passphrase is entered again.</div>
            </div>
          </button>
          <button className="setting" style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left' }} onClick={() => setInstallOpen(true)}>
            <Smartphone size={20} style={{ color: 'var(--accent)', flex: 'none' }} />
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Install on iPhone</div>
              <div className="small muted">How to add it to your Home Screen.</div>
            </div>
          </button>
          <button className="setting" style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left' }} onClick={() => setPwOpen(true)}>
            <KeyRound size={20} style={{ flex: 'none', color: 'var(--accent)' }} />
            <div className="grow" style={{ fontWeight: 600 }}>Change my password</div>
          </button>
          <button className="setting" style={{ width: '100%', background: 'none', border: 0, color: 'var(--danger)', textAlign: 'left' }} onClick={() => confirm('Sign out on this phone?') && signOut()}>
            <LogOut size={20} style={{ flex: 'none' }} />
            <div className="grow" style={{ fontWeight: 600 }}>Sign out</div>
          </button>
        </div>
      </div>

      {isOwner && (
        <div className="section">
          <div className="section-head">
            <h2>Vault</h2>
          </div>
          <div className="card">
            <label className="field">
              <span>Vault name</span>
              <div className="row">
                <input className="input grow" value={vname} onChange={(e) => setVname(e.target.value)} />
                <button className="btn secondary sm" disabled={!vname.trim() || vname === vault?.name} onClick={() => renameVault(vname).then(() => toast('Renamed')).catch((x) => toast(errText(x)))}>
                  Save
                </button>
              </div>
            </label>
            <button className="setting" style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left', marginTop: 6 }} onClick={() => setPhraseOpen(true)}>
              <LockKeyhole size={20} style={{ flex: 'none', color: 'var(--accent)' }} />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>Change vault passphrase</div>
                <div className="small muted">Locks everything again with a new one. Everyone else is asked for it next time they open the app.</div>
              </div>
            </button>
          </div>
        </div>
      )}

      <Sheet open={inviteOpen} onClose={closeInvite}>
        {inviteCode ? (
          <div className="stack">
            <h2>Their invite code</h2>
            <p className="sub small" style={{ margin: 0 }}>It works once, for 14 days. You won't see it again, so give it to them now, with the vault passphrase, in person or on a call.</p>
            <div className="codebox">{inviteCode.replace(/-/g, ' ')}</div>
            <button className="btn secondary block" onClick={() => copyText(inviteCode.replace(/-/g, ' ')).then(() => toast('Copied'))}>
              <Copy size={16} /> Copy code
            </button>
            <p className="tiny muted" style={{ margin: 0 }}>They open the app, tap I have an invite code, and pick their own username and password.</p>
            <button className="btn primary block" onClick={closeInvite}>Done</button>
          </div>
        ) : (
        <div className="stack">
          <h2>Invite someone</h2>
          <p className="sub small" style={{ margin: 0 }}>You get a one time code to give them. They pick their own username and password, then need the vault passphrase from you to read anything.</p>
          <input className="input" placeholder="Their name, for example Tanaka" value={inviteName} onChange={(e) => setInviteName(e.target.value)} autoFocus />
          <div className="seg">
            <button className={inviteRole === 'member' ? 'on' : ''} onClick={() => setInviteRole('member')}>Member</button>
            <button className={inviteRole === 'owner' ? 'on' : ''} onClick={() => setInviteRole('owner')}>Owner</button>
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>Owners can invite and remove people. Members can do everything else.</p>
          <button className="btn primary block" disabled={!inviteName.trim()} onClick={makeInvite}>
            Make an invite code
          </button>
        </div>
        )}
      </Sheet>

      <PasswordSheet
        open={pwOpen || !!resetFor}
        who={resetFor}
        onClose={() => {
          setPwOpen(false);
          setResetFor(null);
        }}
      />

      <ConnectorSheet open={keyOpen} onClose={() => setKeyOpen(false)} />
      <InstallSheet open={installOpen} onClose={() => setInstallOpen(false)} />
      <PassphraseSheet open={phraseOpen} onClose={() => setPhraseOpen(false)} />
    </div>
  );
}

function ConnectorSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [label, setLabel] = useState('Claude');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `${location.origin}/api/mcp`;
  useEffect(() => {
    if (!open) {
      setKey('');
      setLabel('Claude');
    }
  }, [open]);

  async function make() {
    setBusy(true);
    try {
      setKey(await createConnectorKey(label));
    } catch (x) {
      toast(errText(x));
    } finally {
      setBusy(false);
    }
  }
  const copy = async (t: string) => toast((await copyText(t)) ? 'Copied' : "Couldn't copy");

  return (
    <Sheet open={open} onClose={onClose}>
      {!key ? (
        <div className="stack">
          <h2>New connector key</h2>
          <p className="sub small" style={{ margin: 0 }}>Make one key per tool, so you can turn each off on its own.</p>
          <div className="seg">
            {['Claude', 'Lovable'].map((l) => (
              <button key={l} className={label === l ? 'on' : ''} onClick={() => setLabel(l)}>{l}</button>
            ))}
          </div>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name, for example Claude on my laptop" />
          <button className="btn primary block" onClick={make} disabled={busy || !label.trim()}>
            {busy ? 'Making' : 'Make the key'}
          </button>
        </div>
      ) : (
        <div className="stack">
          <h2>Your {label} key</h2>
          <div className="banner clay small">This shows once. Anyone with it can read the projects you share with Claude, so keep it private.</div>
          {label.toLowerCase().includes('lovable') ? (
            <>
              <div className="field">
                <span>Server URL</span>
                <div className="keybox">{base}</div>
                <button className="btn secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => copy(base)}><Copy size={15} /> Copy URL</button>
              </div>
              <div className="field">
                <span>Bearer token</span>
                <div className="keybox">{key}</div>
                <button className="btn secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => copy(key)}><Copy size={15} /> Copy token</button>
              </div>
              <ol className="small sub" style={{ paddingLeft: 18, margin: 0 }}>
                <li>In Lovable, open Connectors, Add custom, MCP server.</li>
                <li>Name it Idea Vault and paste the server URL.</li>
                <li>Choose Bearer token as the authentication and paste the token.</li>
              </ol>
            </>
          ) : (
            <>
              <div className="field">
                <span>Connector URL</span>
                <div className="keybox">{`${base}/${key}`}</div>
                <button className="btn secondary sm" style={{ alignSelf: 'flex-start' }} onClick={() => copy(`${base}/${key}`)}><Copy size={15} /> Copy URL</button>
              </div>
              <ol className="small sub" style={{ paddingLeft: 18, margin: 0 }}>
                <li>In Claude, open Settings, Connectors, Add custom connector.</li>
                <li>Name it Idea Vault and paste the URL. Leave the advanced settings empty.</li>
                <li>Ask Claude something like "what's next on Longday in my vault?"</li>
              </ol>
            </>
          )}
          <button className="btn primary block" onClick={onClose}>Done</button>
        </div>
      )}
    </Sheet>
  );
}

export function InstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <div className="stack">
        <h2>Install on iPhone</h2>
        <ol className="sub" style={{ paddingLeft: 20, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <li>Open this page in Safari.</li>
          <li>
            Tap the Share button <Share size={15} style={{ verticalAlign: '-2px' }} /> at the bottom of the screen.
          </li>
          <li>Scroll down and tap Add to Home Screen, then Add.</li>
          <li>Open Vault from your Home Screen and sign in there. It keeps its own sign in, separate from Safari.</li>
          <li>Under Team, switch on notifications.</li>
        </ol>
        <button className="btn primary block" onClick={onClose}>Got it</button>
      </div>
    </Sheet>
  );
}

function PasswordSheet({ open, who, onClose }: { open: boolean; who: Member | null; onClose: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) {
      setPw('');
      setPw2('');
    }
  }, [open]);
  async function save() {
    setBusy(true);
    try {
      if (who) await resetMemberPassword(who.userId, pw);
      else await changePassword(pw);
      toast(who ? `New password set for ${who.displayName || who.username}` : 'Password changed');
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
        <h2>{who ? `New password for ${who.displayName || who.username}` : 'Change my password'}</h2>
        <p className="sub small" style={{ margin: 0 }}>
          {who ? 'Use this if they forgot theirs. Tell them the new one in person, and they can change it after signing in.' : 'At least 10 characters. This is the password you sign in with, not the vault passphrase.'}
        </p>
        <input className="input" type="password" autoComplete="new-password" placeholder="New password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <input className="input" type="password" autoComplete="new-password" placeholder="Type it again" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        <button className="btn primary block" disabled={busy || pw.length < 10 || pw !== pw2} onClick={save}>
          {busy ? 'Saving' : 'Save password'}
        </button>
      </div>
    </Sheet>
  );
}

function PassphraseSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!open) {
      setCur('');
      setNext('');
      setNext2('');
      setErr('');
      setBusy('');
      setDone(false);
    }
  }, [open]);
  const bits = passphraseBits(tidyPassphrase(next));
  const strong = bits >= 60;
  const same = tidyPassphrase(next) === tidyPassphrase(next2);
  async function save() {
    setErr('');
    setBusy('Starting');
    try {
      await changePassphrase(cur, next, remember, setBusy);
      setDone(true);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy('');
    }
  }
  return (
    <Sheet open={open} onClose={() => !busy && onClose()}>
      {done ? (
        <div className="stack">
          <h2>Passphrase changed</h2>
          <p className="sub small" style={{ margin: 0 }}>Everything is locked with the new passphrase. Tell the others in person or on a call. Their phones will ask for it the next time they open the app.</p>
          <button className="btn primary block" onClick={onClose}>Done</button>
        </div>
      ) : (
        <div className="stack">
          <h2>Change vault passphrase</h2>
          <p className="sub small" style={{ margin: 0 }}>Keep the app open until it finishes. If anything goes wrong, nothing changes and the current passphrase keeps working.</p>
          <label className="field">
            <span>Current passphrase</span>
            <PassphraseField value={cur} onChange={setCur} />
          </label>
          <label className="field">
            <span>New passphrase</span>
            <PassphraseField value={next} onChange={setNext} reveal placeholder="Six random words works well" />
          </label>
          <div className="meter">
            <i style={{ width: `${Math.min(100, (bits / 80) * 100)}%`, background: strong ? 'var(--leaf)' : bits > 40 ? 'var(--accent)' : 'var(--clay)' }} />
          </div>
          <div className="row between">
            <span className="small muted">{!next ? 'Aim for something long' : strong ? 'Strong' : bits > 40 ? 'Getting there, add a few more words' : 'Too short'}</span>
            <button type="button" className="btn ghost sm" onClick={() => { setNext(suggestPassphrase(6)); setNext2(''); }}>
              <Sparkles size={15} /> Suggest one
            </button>
          </div>
          <label className="field">
            <span>New passphrase again</span>
            <PassphraseField value={next2} onChange={setNext2} reveal />
          </label>
          {next2 && !same && <p className="err">The two new passphrases are different.</p>}
          <div className="setting">
            <div className="grow small">Keep unlocked on this phone</div>
            <Toggle checked={remember} onChange={setRemember} label="Keep unlocked on this phone" />
          </div>
          <button className="btn primary block" disabled={!!busy || !cur.trim() || !strong || !same || tidyPassphrase(next) === tidyPassphrase(cur)} onClick={save}>
            {busy || 'Change passphrase'} <LockKeyhole size={18} />
          </button>
          {err && <p className="err">{err}</p>}
        </div>
      )}
    </Sheet>
  );
}
