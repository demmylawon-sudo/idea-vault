import { useState } from 'react';
import { Hammer, Lightbulb, MessagesSquare, Sparkles, Users } from 'lucide-react';
import { setDisplayName, useVault } from './lib/store';
import type { Kind } from './lib/types';
import { errText, navigate, Sheet, toast, Toaster, usePath } from './components/ui';
import { Loading, NotInvited, Setup, SignIn, Unconfigured, Unlock } from './screens/Gate';
import { FocusScreen } from './screens/Focus';
import { BuildingScreen, IdeasScreen, NewEntrySheet } from './screens/Lists';
import { ItemScreen } from './screens/Item';
import { ChatList, ChatThread, useUnread } from './screens/Chat';
import { TeamScreen } from './screens/Team';
import { InstallScreen } from './screens/Install';
import { isStandalone } from './lib/platform';

const installed = import.meta.env.DEV || isStandalone();

const TABS = [
  { path: '/', label: 'Focus', icon: Sparkles },
  { path: '/ideas', label: 'Ideas', icon: Lightbulb },
  { path: '/building', label: 'Building', icon: Hammer },
  { path: '/chat', label: 'Chat', icon: MessagesSquare },
  { path: '/team', label: 'Team', icon: Users },
];

export default function App() {
  const phase = useVault((s) => s.phase);
  if (!installed) return (
    <div className="app">
      <InstallScreen />
      <Toaster />
    </div>
  );
  return (
    <div className="app">
      {phase === 'boot' ? (
        <Loading label="Opening" />
      ) : phase === 'unconfigured' ? (
        <Unconfigured />
      ) : phase === 'signedOut' ? (
        <SignIn />
      ) : phase === 'setup' ? (
        <Setup />
      ) : phase === 'notInvited' ? (
        <NotInvited />
      ) : phase === 'locked' ? (
        <Unlock />
      ) : phase === 'loading' ? (
        <Loading />
      ) : (
        <Shell />
      )}
      <Toaster />
    </div>
  );
}

function Shell() {
  const path = usePath();
  const unread = useUnread();
  const me = useVault((s) => s.me);
  const [newKind, setNewKind] = useState<Kind | null>(null);

  const item = path.match(/^\/item\/([^/]+)$/);
  const thread = path.match(/^\/chat\/([^/]+)$/);
  const tab = TABS.find((t) => t.path === path)?.path;

  let body;
  if (item) body = <ItemScreen key={item[1]} id={decodeURIComponent(item[1])} />;
  else if (thread) body = <ChatThread key={thread[1]} channel={decodeURIComponent(thread[1])} />;
  else if (path === '/ideas') body = <IdeasScreen />;
  else if (path === '/building') body = <BuildingScreen onNew={() => setNewKind('project')} />;
  else if (path === '/chat') body = <ChatList />;
  else if (path === '/team') body = <TeamScreen />;
  else body = <FocusScreen onNew={() => setNewKind('idea')} />;

  return (
    <>
      {body}
      {!thread && !item && (
        <nav className="tabbar" aria-label="Sections">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = (tab || '/') === t.path;
            return (
              <button key={t.path} className={`tab${on ? ' on' : ''}`} onClick={() => navigate(t.path, true)} aria-current={on ? 'page' : undefined}>
                <Icon size={22} strokeWidth={on ? 2.2 : 1.8} />
                {t.label}
                {t.path === '/chat' && unread > 0 && <span className="dot" aria-label={`${unread} unread`} />}
              </button>
            );
          })}
        </nav>
      )}
      <NewEntrySheet open={newKind !== null} kind={newKind || 'idea'} onClose={() => setNewKind(null)} />
      {me && !me.displayName && <NamePrompt />}
    </>
  );
}

function NamePrompt() {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open onClose={() => {}}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await setDisplayName(name);
          } catch (x) {
            toast(errText(x));
            setBusy(false);
          }
        }}
      >
        <h2>What should everyone call you?</h2>
        <p className="sub small" style={{ margin: 0 }}>This shows next to your messages and progress notes.</p>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your first name" autoFocus />
        <button className="btn primary block" disabled={!name.trim() || busy}>Continue</button>
      </form>
    </Sheet>
  );
}
