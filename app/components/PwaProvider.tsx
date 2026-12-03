'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type NavigatorWithInstall = Navigator & {
  standalone?: boolean;
  install?: (options?: { manifest?: string; manifestId?: string }) => Promise<void>;
};

interface PwaState {
  installed: boolean;
  online: boolean;
  ios: boolean;
  canInstall: boolean;
  installing: boolean;
  install: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

const PwaContext = createContext<PwaState>({
  installed: false,
  online: true,
  ios: false,
  canInstall: false,
  installing: false,
  install: async () => 'unavailable',
});

export const usePwa = () => useContext(PwaContext);

let installedInDocument = false;

const supportsWebInstallApi = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  typeof (navigator as NavigatorWithInstall).install === 'function';

const browserSnapshot = () =>
  [
    installedInDocument ||
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as NavigatorWithInstall).standalone),
    navigator.onLine,
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    supportsWebInstallApi(),
  ]
    .map((value) => (value ? '1' : '0'))
    .join('');

const subscribeBrowser = (callback: () => void) => {
  const media = window.matchMedia('(display-mode: standalone)');
  const installed = () => {
    installedInDocument = true;
    callback();
  };
  media.addEventListener('change', callback);
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  window.addEventListener('appinstalled', installed);
  return () => {
    media.removeEventListener('change', callback);
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
    window.removeEventListener('appinstalled', installed);
  };
};

export function PwaProvider({ children }: { children: ReactNode }) {
  const browser = useSyncExternalStore(subscribeBrowser, browserSnapshot, () => '0100');
  const installed = browser[0] === '1';
  const online = browser[1] === '1';
  const ios = browser[2] === '1';
  const webInstallSupported = browser[3] === '1';
  const [hasDeferredPrompt, setHasDeferredPrompt] = useState(false);
  const [installing, setInstalling] = useState(false);
  const prompt = useRef<InstallPrompt | null>(null);
  const prompting = useRef(false);

  const canInstall = !installed && (webInstallSupported || hasDeferredPrompt);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      prompt.current = event as InstallPrompt;
      setHasDeferredPrompt(true);
    };
    const onInstalled = () => {
      prompt.current = null;
      setHasDeferredPrompt(false);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);

    // Only public fallback assets are cached; authenticated pages and APIs stay network-only.
    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.displayMode = installed ? 'standalone' : 'browser';
    if (!installed) {
      return () => {
        delete document.documentElement.dataset.displayMode;
      };
    }

    // Prevent accidental pinch-zoom and iOS Safari gesture zoom inside the installed standalone PWA
    // while keeping scrolling, typing, taps, and photo Lightbox zoom working normally.
    const isInsideLightbox = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('[aria-label="Visualização da imagem"]'));

    const onGesture = (event: Event) => {
      if (isInsideLightbox(event.target)) return;
      event.preventDefault();
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length <= 1 || isInsideLightbox(event.target)) return;
      event.preventDefault();
    };

    document.addEventListener('gesturestart', onGesture, { passive: false });
    document.addEventListener('gesturechange', onGesture, { passive: false });
    document.addEventListener('gestureend', onGesture, { passive: false });
    document.addEventListener('touchmove', onTouchMove, { passive: false });

    return () => {
      delete document.documentElement.dataset.displayMode;
      document.removeEventListener('gesturestart', onGesture);
      document.removeEventListener('gesturechange', onGesture);
      document.removeEventListener('gestureend', onGesture);
      document.removeEventListener('touchmove', onTouchMove);
    };
  }, [installed]);

  const install = useCallback(async () => {
    if (prompting.current || installed) return 'unavailable' as const;

    // Prefer the modern Web Install API (navigator.install()) directly inside the click handler
    // to preserve transient user activation, falling back to beforeinstallprompt when unavailable.
    const nav = navigator as NavigatorWithInstall;
    if (supportsWebInstallApi() && typeof nav.install === 'function') {
      prompting.current = true;
      setInstalling(true);
      try {
        await nav.install();
        installedInDocument = true;
        prompt.current = null;
        setHasDeferredPrompt(false);
        return 'accepted' as const;
      } catch (error) {
        if ((error as { name?: string })?.name === 'AbortError') {
          return 'dismissed' as const;
        }
        return 'unavailable' as const;
      } finally {
        prompting.current = false;
        setInstalling(false);
      }
    }

    const event = prompt.current;
    if (!event) return 'unavailable' as const;
    prompting.current = true;
    // Clear single-use deferred prompt before awaiting userChoice.
    prompt.current = null;
    setHasDeferredPrompt(false);
    setInstalling(true);
    try {
      await event.prompt();
      return (await event.userChoice).outcome;
    } catch {
      return 'unavailable' as const;
    } finally {
      prompting.current = false;
      setInstalling(false);
    }
  }, [installed]);

  const value = useMemo(
    () => ({ installed, online, ios, canInstall, installing, install }),
    [installed, online, ios, canInstall, installing, install]
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
