'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
interface PwaState {
  installed: boolean;
  online: boolean;
  ios: boolean;
  canInstall: boolean;
  installing: boolean;
  install: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}
const PwaContext = createContext<PwaState>({ installed: false, online: true, ios: false, canInstall: false, installing: false, install: async () => 'unavailable' });
export const usePwa = () => useContext(PwaContext);
let installedInDocument = false;
const browserSnapshot = () => [
  installedInDocument || window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
  navigator.onLine,
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
].map(value => value ? '1' : '0').join('');
const subscribeBrowser = (callback: () => void) => {
  const media = window.matchMedia('(display-mode: standalone)');
  const installed = () => { installedInDocument = true; callback(); };
  media.addEventListener('change', callback);
  window.addEventListener('online', callback); window.addEventListener('offline', callback); window.addEventListener('appinstalled', installed);
  return () => { media.removeEventListener('change', callback); window.removeEventListener('online', callback); window.removeEventListener('offline', callback); window.removeEventListener('appinstalled', installed); };
};

export function PwaProvider({ children }: { children: ReactNode }) {
  const browser = useSyncExternalStore(subscribeBrowser, browserSnapshot, () => '010');
  const installed = browser[0] === '1', online = browser[1] === '1', ios = browser[2] === '1';
  const [canInstall, setCanInstall] = useState(false);
  const [installing, setInstalling] = useState(false);
  const prompt = useRef<InstallPrompt | null>(null);
  const prompting = useRef(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      prompt.current = event as InstallPrompt;
      setCanInstall(true);
    };
    const onInstalled = () => { prompt.current = null; setCanInstall(false); };
    window.addEventListener('beforeinstallprompt', onPrompt); window.addEventListener('appinstalled', onInstalled);

    // Only public fallback assets are cached; authenticated pages and APIs stay network-only.
    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  useEffect(() => { document.documentElement.dataset.displayMode = installed ? 'standalone' : 'browser'; return () => { delete document.documentElement.dataset.displayMode; }; }, [installed]);

  const install = useCallback(async () => {
    const event = prompt.current;
    if (!event || prompting.current) return 'unavailable' as const;
    prompting.current = true; setInstalling(true);
    try {
      await event.prompt();
      return (await event.userChoice).outcome;
    } catch { return 'unavailable' as const; }
    finally { prompting.current = false; prompt.current = null; setInstalling(false); setCanInstall(false); }
  }, []);
  const value = useMemo(() => ({ installed, online, ios, canInstall, installing, install }), [installed, online, ios, canInstall, installing, install]);
  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
