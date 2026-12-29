type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as InstallPrompt;
  listeners.forEach((l) => l());
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  listeners.forEach((l) => l());
});

export const onInstallPrompt = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const canPromptInstall = () => deferred !== null;
export async function promptInstall() {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  return outcome === 'accepted';
}

export function isStandalone() {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches ||
    matchMedia('(display-mode: minimal-ui)').matches
  );
}

export type Platform = 'ios-safari' | 'ios-other' | 'ios-inapp' | 'android' | 'desktop';

export function detectPlatform(): { platform: Platform; modernSafari: boolean } {
  const ua = navigator.userAgent;
  if (location.search.includes('as=ios')) return { platform: 'ios-safari', modernSafari: true };
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const inApp = /FBAN|FBAV|Instagram|WhatsApp|Snapchat|TikTok|musical_ly|Twitter|LinkedInApp|Line\/|GSA\/|MicroMessenger/.test(ua);
  if (ios) {
    if (inApp) return { platform: 'ios-inapp', modernSafari: false };
    if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser/.test(ua)) return { platform: 'ios-other', modernSafari: false };
    const v = Number(ua.match(/Version\/(\d+)/)?.[1] || 0);
    return { platform: 'ios-safari', modernSafari: v >= 26 };
  }
  if (/Android/.test(ua)) return { platform: 'android', modernSafari: false };
  return { platform: 'desktop', modernSafari: false };
}
