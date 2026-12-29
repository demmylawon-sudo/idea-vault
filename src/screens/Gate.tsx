import { useState } from 'react';
import { ArrowRight, Check, KeyRound, LockKeyhole, Mail, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { createVault, sendCode, signOut, unlock, useVault, verifyCode } from '../lib/store';
import { passphraseBits, suggestPassphrase } from '../lib/crypto';
import type { Kind, Stage } from '../lib/types';
import { errText, Toggle } from '../components/ui';

const Mark = () => (
  <div className="hero-mark">
    <img src="/icons/icon-192.png" alt="" />
  </div>
);

// Sign in with a code sent by email -------------------------------------------
export function SignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await sendCode(email);
      setSent(true);
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await verifyCode(email, code);
    } catch (x) {
      setErr(errText(x));
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <Mark />
      <div className="eyebrow">Idea Vault</div>
      <h1 style={{ marginBottom: 10 }}>{sent ? 'Check your email' : 'Our ideas, kept close.'}</h1>
      <p className="sub" style={{ marginTop: 0, marginBottom: 26 }}>
        {sent ? `We sent a sign in code to ${email}. It works for a few minutes.` : 'This vault is invite only. Sign in with the email you were invited with.'}
      </p>
      {!sent ? (
        <form className="stack" onSubmit={send}>
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          <button className="btn primary block" disabled={busy || !email.includes('@')}>
            {busy ? 'Sending' : 'Send me a code'} <Mail size={18} />
          </button>
        </form>
      ) : (
        <form className="stack" onSubmit={verify}>
          <input className="input code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" autoFocus />
          <button className="btn primary block" disabled={busy || code.length < 6}>
            {busy ? 'Checking' : 'Sign in'} <ArrowRight size={18} />
          </button>
          <div className="row between">
            <button type="button" className="btn ghost sm" onClick={() => { setSent(false); setCode(''); }}>
              Use another email
            </button>
            <button type="button" className="btn ghost sm" onClick={() => send()} disabled={busy}>
              <RefreshCw size={15} /> Send again
            </button>
          </div>
        </form>
      )}
      {err && <p className="err">{err}</p>}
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
  const email = useVault((s) => s.email);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [vaultName, setVaultName] = useState('Our Vault');
  const [setupCode, setSetupCode] = useState('');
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
        setupCode,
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
          <p className="sub" style={{ margin: 0 }}>You are the first one here, so you will be its owner. Signed in as {email}.</p>
          <label className="field">
            <span>Your name, as the others will see it</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Lawon" autoComplete="given-name" />
          </label>
          <label className="field">
            <span>Vault name</span>
            <input className="input" value={vaultName} onChange={(e) => setVaultName(e.target.value)} />
          </label>
          <label className="field">
            <span>Setup code</span>
            <input className="input" value={setupCode} onChange={(e) => setSetupCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="The one-time code you were given" />
          </label>
          <button className="btn primary block" disabled={!name.trim() || !setupCode.trim()} onClick={() => setStep(1)}>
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
  const email = useVault((s) => s.email);
  return (
    <div className="center-screen">
      <Mark />
      <h1 style={{ marginBottom: 10 }}>Not on the list yet</h1>
      <p className="sub" style={{ marginTop: 0 }}>
        {email} hasn't been invited to this vault. Ask an owner to add this email, then sign in again.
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
