import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Copy, Ellipsis, Plus, Share, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { canPromptInstall, detectPlatform, onInstallPrompt, promptInstall } from '../lib/platform';
import { toast } from '../components/ui';

type Scene = 'page' | 'menu' | 'share' | 'add' | 'home';
type Step = { scene: Scene; title: string; detail: string };

const MODERN: Step[] = [
  { scene: 'page', title: 'Tap the three dots', detail: 'They sit at the right end of the address bar at the bottom of Safari.' },
  { scene: 'menu', title: 'Tap Share', detail: 'It is near the top of the menu that opens.' },
  { scene: 'share', title: 'Tap Add to Home Screen', detail: 'Scroll down the list a little if you do not see it.' },
  { scene: 'add', title: 'Keep Open as Web App on, tap Add', detail: 'Leave the name as Vault so you can find it.' },
  { scene: 'home', title: 'Open Vault from your Home Screen', detail: 'Sign in there. This Safari tab can be closed.' },
];

const CLASSIC: Step[] = [
  { scene: 'page', title: 'Tap the Share button', detail: 'The square with an arrow, in the bar at the bottom of Safari.' },
  { scene: 'share', title: 'Tap Add to Home Screen', detail: 'Scroll down the list a little if you do not see it.' },
  { scene: 'add', title: 'Tap Add', detail: 'Leave the name as Vault so you can find it.' },
  { scene: 'home', title: 'Open Vault from your Home Screen', detail: 'Sign in there. This Safari tab can be closed.' },
];

const url = () => location.origin;

async function copyLink() {
  try {
    await navigator.clipboard.writeText(url());
    toast('Link copied');
  } catch {
    toast(url());
  }
}

export function InstallScreen() {
  const { platform, modernSafari } = useMemo(detectPlatform, []);
  return (
    <div className="install">
      <div className="install-top">
        <b>Idea Vault</b>
        <span>Private · Invite only</span>
      </div>
      {platform === 'ios-safari' ? (
        <IosGuide steps={modernSafari ? MODERN : CLASSIC} modern={modernSafari} />
      ) : platform === 'android' ? (
        <AndroidGuide />
      ) : platform === 'desktop' ? (
        <DesktopGuide />
      ) : (
        <OtherBrowser inApp={platform === 'ios-inapp'} />
      )}
    </div>
  );
}

function IosGuide({ steps, modern }: { steps: Step[]; modern: boolean }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const t = window.setTimeout(() => setI((n) => (n + 1) % steps.length), 2800);
    return () => clearTimeout(t);
  }, [i, auto, steps.length]);
  const pick = (n: number) => {
    setAuto(false);
    setI(n);
  };
  return (
    <>
      <h1>
        Install it <em>first.</em>
      </h1>
      <p className="lede">Vault only runs from your Home Screen, never in a browser tab. That keeps your sign in and your passphrase on the phone. It takes about twenty seconds.</p>
      <div className="stage-wrap" onClick={() => pick((i + 1) % steps.length)}>
        <Phone scene={steps[i].scene} modern={modern} />
      </div>
      <div className="step-list">
        {steps.map((s, n) => (
          <button key={s.title} className={n === i ? 'on' : n < i ? 'done' : ''} onClick={() => pick(n)}>
            <span className="n">{String(n + 1).padStart(2, '0')}</span>
            <span>
              <b>{s.title}</b>
              {n === i && <div className="small sub" style={{ marginTop: 3 }}>{s.detail}</div>}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

function Phone({ scene, modern }: { scene: Scene; modern: boolean }) {
  const host = location.host;
  return (
    <div className="phone" aria-hidden>
      <div className="island" />
      <div className="page">
        <div className="ph-line" style={{ width: '36%' }} />
        <div className="ph-title">
          Install it <em>first.</em>
        </div>
        <div className="ph-line" />
        <div className="ph-line" style={{ width: '82%' }} />
        <div className="ph-line" style={{ width: '64%' }} />
      </div>
      <div className="bar-safari">
        {!modern && <span className={`btn-ic ${scene === 'page' ? 'target' : ''}`}><Share size={14} /></span>}
        <span className="url">{host}</span>
        {modern && <span className={`btn-ic ${scene === 'page' ? 'target' : ''}`}><Ellipsis size={15} /></span>}
      </div>
      {scene === 'menu' && (
        <div className="menu">
          <div className="target">
            Share <Share size={12} />
          </div>
          <div>Add to Bookmarks</div>
          <div>New Tab</div>
          <div>Find on Page</div>
        </div>
      )}
      {scene === 'share' && (
        <div className="sheet-ios">
          <div className="hdr">
            <img src="/icons/icon-192.png" alt="" />
            <span>
              Idea Vault
              <br />
              {host}
            </span>
          </div>
          <div className="rowi dim">Copy</div>
          <div className="rowi dim">Add to Reading List</div>
          <div className="rowi dim">Add Bookmark</div>
          <div className="rowi target">
            Add to Home Screen <Plus size={12} />
          </div>
          <div className="rowi dim">Find on Page</div>
        </div>
      )}
      {scene === 'add' && (
        <div className="addsheet">
          <div className="nav">
            <span>Cancel</span>
            <span>Add to Home Screen</span>
            <b className="target">Add</b>
          </div>
          <div className="appcard">
            <img src="/icons/icon-192.png" alt="" />
            <span>Vault</span>
          </div>
          {modern && (
            <div className="sw">
              Open as Web App <i />
            </div>
          )}
        </div>
      )}
      {scene === 'home' && (
        <div className="home">
          {Array.from({ length: 7 }, (_, n) => (
            <div key={n} className="ic" />
          ))}
          <div className="ic vault">
            <img className="target" src="/icons/icon-192.png" alt="" />
            <span>Vault</span>
          </div>
        </div>
      )}
    </div>
  );
}

function OtherBrowser({ inApp }: { inApp: boolean }) {
  return (
    <>
      <h1>
        Open this in <em>Safari.</em>
      </h1>
      <p className="lede">
        {inApp
          ? 'You opened the link inside another app, and it cannot put Vault on your Home Screen. Tap the menu in this app and choose Open in Safari, or copy the link and paste it into Safari.'
          : 'Vault installs most reliably from Safari. Copy the link, open Safari, paste it in the address bar, and the steps will show there.'}
      </p>
      <button className="btn primary block" onClick={copyLink}>
        <Copy size={18} /> Copy the link
      </button>
      {!inApp && (
        <div className="card" style={{ marginTop: 18 }}>
          <div className="card-head">Or stay in this browser</div>
          <div className="small sub">Tap the Share button beside the address bar, then Add to Home Screen, then Add. Open Vault from your Home Screen afterwards.</div>
        </div>
      )}
    </>
  );
}

function AndroidGuide() {
  const can = useSyncExternalStore(onInstallPrompt, canPromptInstall);
  const [done, setDone] = useState(false);
  return (
    <>
      <h1>
        Install it <em>first.</em>
      </h1>
      <p className="lede">Vault only runs as an app on your phone, never in a browser tab. That keeps your sign in and your passphrase on the device.</p>
      {done ? (
        <div className="banner leaf">
          <Smartphone size={20} style={{ flex: 'none' }} />
          <div className="small">Installed. Open Vault from your apps or Home Screen and sign in there.</div>
        </div>
      ) : can ? (
        <button className="btn primary block" onClick={async () => setDone(await promptInstall())}>
          <Plus size={18} /> Install Vault
        </button>
      ) : (
        <div className="step-list">
          {['Tap the menu with three dots at the top right of Chrome', 'Tap Add to Home screen or Install app', 'Tap Install, then open Vault from your Home Screen'].map((t, n) => (
            <button key={t} className="on">
              <span className="n">{String(n + 1).padStart(2, '0')}</span>
              <b>{t}</b>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function DesktopGuide() {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(url(), { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0b0e0cff', light: '#ede6d4ff' } }).then(setSvg).catch(() => {});
  }, []);
  return (
    <>
      <h1>
        Open it on your <em>phone.</em>
      </h1>
      <p className="lede">Vault is a phone app. Point your iPhone camera at this code, open the link in Safari, and it walks you through putting Vault on your Home Screen.</p>
      <div className="card" style={{ padding: 22, textAlign: 'center' }}>
        <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="catno" style={{ marginTop: 16 }}>{location.host}</div>
      </div>
      <button className="btn secondary block" style={{ marginTop: 14 }} onClick={copyLink}>
        <Copy size={17} /> Copy the link
      </button>
    </>
  );
}
