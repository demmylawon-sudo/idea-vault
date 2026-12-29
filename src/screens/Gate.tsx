import { useEffect, useState } from 'react';
import { ArrowRight, Check, KeyRound, LockKeyhole, RefreshCw, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';
import { cleanUsername, createVault, joinWithInvite, registerOwner, signIn, signOut, unlock, usernameOk, useVault, vaultExists } from '../lib/store';
import { passphraseBits, suggestPassphrase } from '../lib/crypto';
import type { Kind, Stage } from '../lib/types';
import { errText, Toggle } from '../components/ui';

const Mark = () => (
  <div className="hero-mark">
    <img src="/icons/icon-192.png" alt="" />
  </div>
);

// Sign in with a username and password ---------------------------------------
type Mode = 'signin' | 'join' | 'setup';

export function SignIn() {
  const [mode, setMode] = useState<Mode>('signin');
  const [fresh, setFresh] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    vaultExists()
      .then((exists) => {
        setFresh(!exists);
        if (!exists) setMode('setup');
      })
      .catch(() => {});
  }, []);

  const creating = mode !== 'signin';
  const ready = usernameOk(username) && (creating ? password.length >= 10 && password === password2 && code.trim().length >= 8 : password.length > 0);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (mode === 'signin') await signIn(username, password);
      else if (mode === 'join') await joinWithInvite(code, username, password);
      else await registerOwner(code, username, password);
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  }

  const title = mode === 'signin' ? 'Our ideas, kept close.' : mode === 'join' ? 'Join the vault' : 'Set up the vault';
  const sub =
    mode === 'signin'
      ? 'This vault is invite only. Sign in with your username.'
      : mode === 'join'
        ? 'Enter the invite code you were given, then pick a username and password.'
        : 'Enter the one-time setup code, then pick your username and password. You will be the owner.';

  return (
    <div className="center-screen">
      <Mark />
      <div className="eyebrow">Idea Vault</div>
      <h1 style={{ marginBottom: 10 }}>{title}</h1>
      <p className="sub" style={{ marginTop: 0, marginBottom: 26 }}>{sub}</p>
      <form className="stack" onSubmit={go}>
        {creating && (
          <label className="field">
            <span>{mode === 'join' ? 'Invite code' : 'Setup code'}</span>
            <input className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" placeholder="XXXX-XXXX-XXXX" />
          </label>
        )}
        <label className="field">
          <span>Username</span>
          <input className="input" value={username} onChange={(e) => setUsername(cleanUsername(e.target.value))} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" placeholder="lowercase, no spaces" />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={creating ? 'new-password' : 'current-password'} placeholder={creating ? 'At least 10 characters' : ''} />
        </label>
        {creating && (
          <label className="field">
            <span>Password again</span>
            <input className="input" type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" />
          </label>
        )}
        {creating && password2 && password !== password2 && <p className="err">The two passwords are different.</p>}
        <button className="btn primary block" disabled={busy || !ready}>
          {busy ? 'One moment' : mode === 'signin' ? 'Sign in' : mode === 'join' ? 'Join' : 'Create my account'} <ArrowRight size={18} />
        </button>
        <div className="row between">
          {mode === 'signin' ? (
            <button type="button" className="btn ghost sm" onClick={() => { setMode('join'); setErr(''); }}>
              <UserPlus size={15} /> I have an invite code
            </button>
          ) : (
            <button type="button" className="btn ghost sm" onClick={() => { setMode('signin'); setErr(''); }}>
              I already have an account
            </button>
          )}
          {fresh && mode === 'join' && (
            <button type="button" className="btn ghost sm" onClick={() => setMode('setup')}>
              I have a setup code
            </button>
          )}
        </div>
      </form>
      {err && <p className="err">{err}</p>}
      <p className="tiny muted" style={{ marginTop: 18 }}>Forgot your password? An owner can set a new one for you from the Team screen.</p>
    </div>
  );
}

// First run: create the vault -------------------------------------------------
const SEEDS: { title: string; summary: string; building: boolean }[] = [
  { title: 'Yavo', summary: '', building: true },
  { title: 'Longday', summary: 'Yearly planner', building: true },
  { title: 'Trading bot', summary: '', building: true },
  { title: 'Million Kwacha', summary: 'Agent', building: false },
  { title: 'Health navigator', summary: '', building: false },
  { title: 'Visa and scholarship agent', summary: '', building: false },
  { title: 'Exam Twin', summary: '', building: false },
  { title: 'AI phone receptionist', summary: '', building: false },
];

export function Setup() {
  const username = useVault((s) => s.username);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [vaultName, setVaultName] = useState('Our Vault');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [remember, setRemember] = useState(true);
  const [seeds, setSeeds] = useState(SEEDS.map((s) => ({ ...s, keep: true })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const bits = passphraseBits(pass);
  const strong = bits >= 60;

  async function finish() {
    setBusy(true);
    setErr('');
    try {
      await createVault({
        name: vaultName.trim() || 'Our Vault',
        passphrase: pass,
        displayName: name,
        remember,
        seeds: seeds
          .filter((s) => s.keep)
          .map((s) => ({ title: s.title, summary: s.summary, kind: (s.building ? 'project' : 'idea') as Kind, stage: (s.building ? 'building' : 'planning') as Stage })),
      });
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  }

  return (
    <div className="center-screen" style={{ justifyContent: 'flex-start' }}>
      <div className="steps">
        {[0, 1, 2].map((i) => (
          <i key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>

      {step === 0 && (
        <div className="stack">
          <div className="eyebrow">Step 1 of 3</div>
          <h1>Set up your vault</h1>
          <p className="sub" style={{ margin: 0 }}>You are the first one here, so you will be its owner. Signed in as {username}.</p>
          <label className="field">
            <span>Your name, as the others will see it</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Lawon" autoComplete="given-name" />
          </label>
          <label className="field">
            <span>Vault name</span>
            <input className="input" value={vaultName} onChange={(e) => setVaultName(e.target.value)} />
          </label>
          <button className="btn primary block" disabled={!name.trim()} onClick={() => setStep(1)}>
            Continue <ArrowRight size={18} />
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="stack">
          <div className="eyebrow">Step 2 of 3</div>
          <h1>Choose the vault passphrase</h1>
          <div className="banner">
            <ShieldCheck size={22} style={{ flex: 'none', color: 'var(--accent)' }} />
            <div className="small">
              Everything you write is locked on your phone with this passphrase before it is saved. The server never sees it, so nobody can reset it. Write it down somewhere safe and share it with Tanaka in person or on a call, never by text.
            </div>
          </div>
          <label className="field">
            <span>Passphrase</span>
            <input className="input" value={pass} onChange={(e) => setPass(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Six random words works well" />
          </label>
          <div className="meter">
            <i style={{ width: `${Math.min(100, (bits / 80) * 100)}%`, background: strong ? 'var(--leaf)' : bits > 40 ? 'var(--accent)' : 'var(--clay)' }} />
          </div>
          <div className="row between">
            <span className="small muted">{!pass ? 'Aim for something long' : strong ? 'Strong' : bits > 40 ? 'Getting there, add a few more words' : 'Too short'}</span>
            <button className="btn ghost sm" onClick={() => { const s = suggestPassphrase(6); setPass(s); setPass2(''); }}>
              <Sparkles size={15} /> Suggest one
            </button>
          </div>
          <label className="field">
            <span>Type it again</span>
            <input className="input" value={pass2} onChange={(e) => setPass2(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </label>
          <div className="setting">
            <div className="grow">
              <div style={{ fontWeight: 600 }}>Keep unlocked on this phone</div>
              <div className="small muted">Skip typing it every time you open the app.</div>
            </div>
            <Toggle checked={remember} onChange={setRemember} label="Keep unlocked on this phone" />
          </div>
          <div className="row">
            <button className="btn secondary" onClick={() => setStep(0)}>Back</button>
            <button className="btn primary grow" disabled={!strong || pass !== pass2} onClick={() => setStep(2)}>
              Continue <ArrowRight size={18} />
            </button>
          </div>
          {pass2 && pass !== pass2 && <p className="err">The two passphrases are different.</p>}
        </div>
      )}

      {step === 2 && (
        <div className="stack">
          <div className="eyebrow">Step 3 of 3</div>
          <h1>Bring in what you have</h1>
          <p className="sub" style={{ margin: 0 }}>Untick anything you don't want yet. Switch on the ones you are already building; the rest start as ideas.</p>
          <div className="card" style={{ padding: '4px 14px' }}>
            {seeds.map((s, i) => (
              <div className="setting" key={s.title}>
                <button
                  className={`icon-btn ${s.keep ? 'on' : ''}`}
                  style={{ width: 32, height: 32 }}
                  aria-label={s.keep ? `Skip ${s.title}` : `Add ${s.title}`}
                  onClick={() => setSeeds(seeds.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))}
                >
                  {s.keep && <Check size={17} />}
                </button>
                <div className="grow" style={{ opacity: s.keep ? 1 : 0.45 }}>
                  <div style={{ fontWeight: 600 }}>{s.title}</div>
                  <div className="small muted">{s.building ? 'Building now' : 'Idea'}</div>
                </div>
                <Toggle checked={s.building} onChange={(v) => setSeeds(seeds.map((x, j) => (j === i ? { ...x, building: v } : x)))} label={`${s.title} is being built`} />
              </div>
            ))}
          </div>
          <div className="row">
            <button className="btn secondary" onClick={() => setStep(1)} disabled={busy}>Back</button>
            <button className="btn primary grow" disabled={busy} onClick={finish}>
              {busy ? 'Locking it all up' : 'Open the vault'} <LockKeyhole size={18} />
            </button>
          </div>
          {err && <p className="err">{err}</p>}
        </div>
      )}
    </div>
  );
}

// Unlock ----------------------------------------------------------------------
export function Unlock() {
  const vault = useVault((s) => s.vault);
  const me = useVault((s) => s.me);
  const [pass, setPass] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const needsName = !me?.displayName;

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const ok = await unlock(pass, remember);
      if (!ok) setErr("That passphrase doesn't open this vault.");
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <Mark />
      <div className="eyebrow">{vault?.name}</div>
      <h1 style={{ marginBottom: 10 }}>{needsName ? "You're in" : 'Welcome back'}</h1>
      <p className="sub" style={{ marginTop: 0, marginBottom: 24 }}>
        {needsName ? 'Enter the vault passphrase you were given in person to unlock everything.' : 'Enter the vault passphrase to unlock.'}
      </p>
      <form className="stack" onSubmit={go}>
        <label className="field">
          <span>Vault passphrase</span>
          <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus autoComplete="current-password" />
        </label>
        <div className="setting" style={{ paddingTop: 4 }}>
          <div className="grow small">Keep unlocked on this phone</div>
          <Toggle checked={remember} onChange={setRemember} label="Keep unlocked on this phone" />
        </div>
        <button className="btn primary block" disabled={busy || !pass}>
          {busy ? 'Unlocking' : 'Unlock'} <KeyRound size={18} />
        </button>
        {err && <p className="err">{err}</p>}
        <button type="button" className="btn ghost sm" onClick={() => signOut()}>
          Sign out
        </button>
      </form>
    </div>
  );
}

export function NotInvited() {
  const username = useVault((s) => s.username);
  return (
    <div className="center-screen">
      <Mark />
      <h1 style={{ marginBottom: 10 }}>Not in the vault</h1>
      <p className="sub" style={{ marginTop: 0 }}>
        {username} isn't a member of this vault anymore. Ask an owner for a new invite code.
      </p>
      <div className="row" style={{ marginTop: 18 }}>
        <button className="btn secondary" onClick={() => location.reload()}>
          <RefreshCw size={16} /> Check again
        </button>
        <button className="btn ghost" onClick={() => signOut()}>Sign out</button>
      </div>
    </div>
  );
}

export function Unconfigured() {
  return (
    <div className="center-screen">
      <Mark />
      <h1 style={{ marginBottom: 10 }}>Almost there</h1>
      <p className="sub">This copy of Idea Vault isn't connected to its database yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel, then redeploy. The README has every step.</p>
    </div>
  );
}

export function Loading({ label = 'Unlocking the vault' }: { label?: string }) {
  return (
    <div className="center-screen" style={{ alignItems: 'center' }}>
      <div className="spinner" />
      <p className="muted small">{label}</p>
    </div>
  );
}
