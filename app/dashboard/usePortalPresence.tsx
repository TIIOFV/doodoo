'use client';

import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { ensureServerClockSynced, serverNowIso, serverNowMs } from '../lib/serverClock';
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_HIDDEN_GRACE_MS,
  PRESENCE_IDLE_MS,
  PRESENCE_TTL_MS,
  validPresence,
  type UserStatusType,
} from '../lib/chatPresence';

interface Profile {
  user_id: string;
  status_presenca?: UserStatusType;
}

interface PresenceValue {
  status: UserStatusType;
  preference: UserStatusType;
  sync: 'saving' | 'saved' | 'error';
  choose: (status: UserStatusType) => void;
  retry: () => void;
}

export const PortalPresenceContext = createContext<PresenceValue>({
  status: 'offline',
  preference: 'online',
  sync: 'saving',
  choose: () => {},
  retry: () => {},
});

/** One writer per user/browser; tab leases preserve activity and manual choices. */
export function usePortalPresence(profile: Profile | null, enabled: boolean): PresenceValue {
  const [status, setStatus] = useState<UserStatusType>('offline');
  const [preference, setPreference] = useState<UserStatusType>('online');
  const [sync, setSync] = useState<PresenceValue['sync']>('saving');
  const controller = useRef<{ choose: (v: UserStatusType) => void; retry: () => void } | null>(null);
  const userId = enabled ? profile?.user_id : undefined;
  const initialStatus = useRef(profile?.status_presenca);

  useEffect(() => {
    initialStatus.current = profile?.status_presenca;
  }, [profile?.status_presenca]);

  // Expose live presence on <html> so sound, desktop pop-up, and buzz respect "Não incomodar" (ocupado) globally.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.userPresence = status;
    return () => {
      delete document.documentElement.dataset.userPresence;
    };
  }, [status]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    let writing = false;
    let pending = false;
    let departing = false;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    let hiddenSince: number | null = document.visibilityState === 'visible' ? null : Date.now();
    let writeAbort: AbortController | null = null;
    let lastWrite = 0;
    let lastLeaseAt = 0;
    let lastStatus: UserStatusType | undefined;
    let lastActivity = Date.now();

    const key = 'doodoo:presence:' + userId;
    const confirmedKey = key + ':confirmed';
    const requestKey = key + ':request';
    const errorKey = key + ':error';
    const prefix = key + ':tab:';
    const tabKey = prefix + crypto.randomUUID();
    let coordinated = !!navigator.locks;
    let ownsWriter = false;
    let writerAbort: AbortController | null = null;
    let releaseWriter: (() => void) | null = null;

    let manual: UserStatusType = initialStatus.current && validPresence(initialStatus.current) ? initialStatus.current : 'online';
    try {
      const saved = localStorage.getItem(key);
      if (validPresence(saved)) manual = saved;
    } catch {
      coordinated = false;
    }
    setPreference(manual);

    const hasOtherActiveTab = () => {
      try {
        const now = Date.now();
        for (let i = 0; i < localStorage.length; i++) {
          const name = localStorage.key(i);
          if (!name?.startsWith(prefix) || name === tabKey) continue;
          const tab = JSON.parse(localStorage.getItem(name) || 'null');
          if (tab?.visible && now - tab.updatedAt < PRESENCE_TTL_MS && now - tab.lastActivity < PRESENCE_IDLE_MS) {
            return true;
          }
        }
      } catch {
        /* Ignore storage read failures. */
      }
      return false;
    };

    const effective = (): UserStatusType => {
      if (manual !== 'online') return manual;
      const now = Date.now();
      const visibleNow = document.visibilityState === 'visible';
      if (visibleNow && now - lastActivity < PRESENCE_IDLE_MS) return 'online';
      if (hasOtherActiveTab()) return 'online';
      // Give a short grace window when briefly switching tabs before flipping to Ausente.
      if (!visibleNow && hiddenSince !== null && now - hiddenSince < PRESENCE_HIDDEN_GRACE_MS && now - lastActivity < PRESENCE_IDLE_MS) {
        return 'online';
      }
      return 'ausente';
    };

    const lastActivityServerIso = () => {
      const idleElapsedMs = Math.max(0, Date.now() - lastActivity);
      return new Date(serverNowMs() - idleElapsedMs).toISOString();
    };

    const lease = () => {
      lastLeaseAt = Date.now();
      try {
        localStorage.setItem(
          tabKey,
          JSON.stringify({
            visible: document.visibilityState === 'visible',
            updatedAt: Date.now(),
            lastActivity,
          })
        );
      } catch {
        coordinated = false;
        writerAbort?.abort(); writerAbort = null;
        releaseWriter?.(); releaseWriter = null;
        ownsWriter = false;
      }
    };

    const publish = async (force = false) => {
      if (!active || departing) return;
      setStatus(effective());
      if (coordinated && !ownsWriter) {
        // A storage acknowledgement can arrive after another renderer acquires
        // a short lock. Hold writer ownership instead of relying on that ordering.
        try {
          const confirmed = JSON.parse(localStorage.getItem(confirmedKey) || 'null');
          setSync(confirmed?.status === effective() && Date.now() - confirmed.at < PRESENCE_HEARTBEAT_MS ? 'saved' : 'saving');
          if (force) localStorage.setItem(requestKey, crypto.randomUUID());
        } catch { /* Storage restrictions use the independent fallback. */ }
        return;
      }
      if (writing) {
        pending = true;
        return;
      }
      writing = true;
      writeAbort = new AbortController();
      const signal = writeAbort.signal;
      let failed = false;
      let attemptedStatus = effective();
      try {
        const write = async () => {
          if (!active || departing || signal.aborted) return;
          // Re-read inside the lock: a queued heartbeat cannot overwrite a newer
          // manual choice from another tab while its storage event is in flight.
          try {
            const saved = localStorage.getItem(key);
            if (validPresence(saved)) { manual = saved; setPreference(manual); }
            const confirmed = JSON.parse(localStorage.getItem(confirmedKey) || 'null');
            if (validPresence(confirmed?.status) && Number.isFinite(confirmed?.at) && confirmed.at <= Date.now() + 2000) {
              lastStatus = confirmed.status; lastWrite = confirmed.at;
            }
          } catch { /* In-memory acknowledgement remains usable without storage. */ }
          const next = effective();
          attemptedStatus = next;
          setStatus(next);
          // Never re-stamp last_seen during idle/away heartbeats: once a user becomes "ausente"
          // (or "offline"), keep their exact last real interaction timestamp intact until they return.
          const isStaticAwayOrOffline = next === 'offline' || next === 'ausente';
          if (
            next === lastStatus &&
            ((!force && isStaticAwayOrOffline) || (!isStaticAwayOrOffline && Date.now() - lastWrite < PRESENCE_HEARTBEAT_MS))
          ) {
            setSync('saved');
            return;
          }
          if (!navigator.onLine) throw new Error('Presence offline');
          setSync('saving');
          await ensureServerClockSynced();
          if (!active || departing || signal.aborted) return;
          const patch: { status_presenca: UserStatusType; last_seen?: string } =
            isStaticAwayOrOffline && lastStatus === next
              ? { status_presenca: next }
              : next === 'ausente' || next === 'offline'
                ? { status_presenca: next, last_seen: lastActivityServerIso() }
                : { status_presenca: next, last_seen: serverNowIso() };
          const { data, error } = await supabase.from('doodoo_perfis').update(patch)
            .eq('user_id', userId).select('user_id').abortSignal(signal).maybeSingle();
          if (error || !data) throw error || new Error('Presence update not confirmed');
          if (active && !departing && !signal.aborted) {
            lastWrite = Date.now(); lastStatus = next;
            try { localStorage.setItem(confirmedKey, JSON.stringify({ status: next, at: lastWrite })); } catch { /* Optional coordination. */ }
            setSync('saved');
          }
        };
        // Web Locks are per origin and release automatically on tab termination.
        // Without them, shared acknowledgements still coalesce sequential writes;
        // simultaneous writes are best effort, preserving presence availability.
        if (coordinated) await navigator.locks.request(key + ':write', { signal }, write);
        else await write();
      } catch {
        failed = true;
        if (active && !departing && !signal.aborted) {
          setSync('error');
          try { localStorage.setItem(errorKey, JSON.stringify({ status: effective(), at: Date.now(), id: crypto.randomUUID() })); } catch { /* Optional coordination. */ }
        }
      } finally {
        writing = false;
        if (pending && active && !departing) {
          pending = false;
          if (!failed || effective() !== attemptedStatus) void publish();
        }
      }
    };

    const acquireWriter = () => {
      if (!coordinated || writerAbort || !active || departing) return;
      const abort = new AbortController();
      writerAbort = abort;
      void navigator.locks.request(key + ':writer', { signal: abort.signal }, () => new Promise<void>(resolve => {
        if (!active || departing || abort.signal.aborted) { resolve(); return; }
        if (document.visibilityState !== 'visible' && hasOtherActiveTab()) {
          if (writerAbort === abort) writerAbort = null;
          resolve();
          return;
        }
        ownsWriter = true;
        releaseWriter = resolve;
        lease();
        void publish(true);
      })).catch(() => {
        if (active && !departing && !abort.signal.aborted) {
          coordinated = false;
          void publish(true);
        }
      });
    };

    const yieldToVisibleTab = () => {
      if (!ownsWriter || document.visibilityState === 'visible' || !hasOtherActiveTab()) return;
      writeAbort?.abort();
      writerAbort?.abort(); writerAbort = null;
      releaseWriter?.(); releaseWriter = null;
      ownsWriter = false;
    };

    controller.current = {
      choose: (value) => {
        manual = value;
        setPreference(value);
        if (value === 'online') {
          lastActivity = Date.now();
          hiddenSince = document.visibilityState === 'visible' ? null : Date.now();
        }
        try {
          localStorage.setItem(key, value);
        } catch {
          /* Ignore storage restrictions. */
        }
        lease();
        acquireWriter();
        void publish();
      },
      retry: () => {
        lease();
        acquireWriter();
        void publish(true);
      },
    };

    const onActivity = () => {
      const now = Date.now();
      const wasIdle = now - lastActivity >= PRESENCE_IDLE_MS;
      lastActivity = now;
      if (document.visibilityState === 'visible') hiddenSince = null;
      if (wasIdle || now - lastLeaseAt > 10_000) {
        lease();
        void publish();
      }
    };

    const onVisibility = () => {
      clearTimeout(hiddenTimer);
      if (document.visibilityState === 'visible') {
        departing = false;
        acquireWriter();
        hiddenSince = null;
        // Only count as human activity when the window actually has focus (not a locked screen or unfocused window).
        if (document.hasFocus()) lastActivity = Date.now();
        lease();
        void publish();
      } else {
        hiddenSince = Date.now();
        lease();
        yieldToVisibleTab();
        // Wait grace period before transitioning an "online" user to "ausente" when hidden,
        // so brief tab switches don't cause false Ausente flickering.
        hiddenTimer = setTimeout(() => {
          if (!departing && document.visibilityState !== 'visible') {
            lease();
            void publish();
          }
        }, PRESENCE_HIDDEN_GRACE_MS + 100);
      }
    };

    // Network reconnect on an idle/locked PC is NOT human activity — never reset lastActivity.
    const onNetworkOnline = () => {
      if (departing || manual === 'offline') return;
      acquireWriter();
      void publish();
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === key && validPresence(e.newValue)) {
        manual = e.newValue;
        setPreference(manual);
        void publish();
      } else if (e.key === requestKey) {
        if (ownsWriter) void publish(true);
      } else if (e.key === errorKey) {
        try { if (JSON.parse(e.newValue || 'null')?.status === effective()) setSync('error'); } catch { /* Optional coordination. */ }
      } else if (e.key === confirmedKey) {
        // Acknowledgements never trigger another write or count as user activity.
        try {
          const confirmed = JSON.parse(e.newValue || 'null');
          if (confirmed?.status === effective() && Date.now() - confirmed.at < PRESENCE_HEARTBEAT_MS) setSync('saved');
        } catch { /* Ignore invalid optional storage. */ }
      } else if (e.key?.startsWith(prefix)) {
        yieldToVisibleTab();
        acquireWriter();
        void publish();
      }
    };

    const onUnload = () => {
      departing = true;
      writerAbort?.abort();
      writerAbort = null;
      releaseWriter?.();
      releaseWriter = null;
      ownsWriter = false;
      clearTimeout(hiddenTimer);
      writeAbort?.abort();
      try {
        localStorage.removeItem(tabKey);
      } catch {
        /* Ignore */
      }
    };

    lease();
    acquireWriter();
    void publish(true);

    // Keep heartbeat active for active/manual busy statuses; once auto-away or offline,
    // avoid overwriting last_seen so "Visto hoje às HH:MM" reflects actual last user activity.
    const heartbeat = window.setInterval(() => {
      if (manual === 'offline') return;
      lease();
      acquireWriter();
      if (effective() === 'ausente' && lastStatus === 'ausente') return;
      void publish();
    }, PRESENCE_HEARTBEAT_MS);

    const idleCheck = window.setInterval(() => {
      if (manual === 'online') void publish();
    }, 5000);

    const onClockSynced = () => {
      if (manual !== 'offline') void publish();
    };

    const events = ['pointerdown', 'pointermove', 'keydown', 'touchstart'];
    for (const event of events) window.addEventListener(event, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onNetworkOnline);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('pageshow', onVisibility);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('storage', onStorage);
    window.addEventListener('doodoo:clock_synced', onClockSynced);

    return () => {
      active = false;
      controller.current = null;
      onUnload();
      clearInterval(heartbeat);
      clearInterval(idleCheck);
      for (const event of events) window.removeEventListener(event, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onNetworkOnline);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('pageshow', onVisibility);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('doodoo:clock_synced', onClockSynced);
    };
  }, [userId]);

  const choose = useCallback((v: UserStatusType) => controller.current?.choose(v), []);
  const retry = useCallback(() => controller.current?.retry(), []);

  return useMemo(() => ({ status, preference, sync, choose, retry }), [status, preference, sync, choose, retry]);
}
