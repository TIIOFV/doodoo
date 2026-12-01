import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageRow } from './models';
import { serverNowDate, serverNowMs } from './serverClock';

/** Read-only recovery for missing/late database events. Broadcast contains IDs only. */
export function startChatMessageRecovery(options: {
  client: SupabaseClient;
  userId: string;
  userName: string;
  channelIds: () => Promise<string[] | undefined>;
  receive: (message: MessageRow, announce: boolean) => Promise<void>;
  status: (failed: boolean) => void;
  hasReceived?: (id: string) => boolean;
}) {
  let active = true, scanning = false, bootstrapped = false;
  let realtimeConnected = false, failures = 0, lastScanAt = 0;
  let timer: number | undefined;
  const startedAt = serverNowMs();
  let since = new Date(startedAt - 3000).toISOString();
  const pendingHints = new Set<string>();

  const schedule = () => {
    window.clearTimeout(timer);
    if (!active) return;
    const hidden = document.visibilityState !== 'visible';
    // Realtime delivers immediately. HTTP is a safety net, with a faster
    // fallback when disconnected and backoff when the API itself is failing.
    const interval = realtimeConnected ? (hidden ? 120_000 : 60_000) : (hidden ? 60_000 : 15_000);
    timer = window.setTimeout(() => { void scan(); }, Math.min(120_000, interval * 2 ** Math.min(failures, 3)));
  };

  const scan = async () => {
    if (!active || scanning) return;
    if (!navigator.onLine || (bootstrapped && Date.now() - lastScanAt < 2000)) { schedule(); return; }
    scanning = true;
    lastScanAt = Date.now();
    window.clearTimeout(timer);
    try {
      const ids = await options.channelIds();
      if (!active) return;
      if (!ids) throw new Error('Conversation list unavailable.');
      if (!ids.length) { failures = 0; options.status(false); return; }
      if (!bootstrapped) {
        const sevenDaysAgo = serverNowDate(); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        const { data, error } = await options.client.from('doodoo_mensagens').select('*')
          .in('canal_id', ids).neq('sender_id', options.userId).gte('created_at', sevenDaysAgo.toISOString())
          .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(30);
        if (error) throw error;
        for (const row of [...(data || [])].reverse() as MessageRow[]) {
          if (!active) return;
          if (!row.metadata?.lidoPor?.includes(options.userName)) await options.receive(row, Date.parse(row.created_at) >= startedAt);
        }
        bootstrapped = true;
      }
      // Page forward to avoid silently dropping bursts above the API row limit.
      let newest = since;
      for (let offset = 0; active; offset += 200) {
        const { data, error } = await options.client.from('doodoo_mensagens').select('*')
          .in('canal_id', ids).neq('sender_id', options.userId).gte('created_at', since)
          .order('created_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + 199);
        if (error) throw error;
        for (const row of (data || []) as MessageRow[]) {
          if (!active) return;
          await options.receive(row, Date.parse(row.created_at) >= startedAt);
          if (row.created_at > newest) newest = row.created_at;
        }
        if (!data || data.length < 200) break;
      }
      // A small overlap tolerates equal timestamps; the receiver deduplicates IDs.
      since = new Date(Math.max(Date.parse(since), Date.parse(newest) - 1000)).toISOString();
      failures = 0;
      if (active) options.status(false);
    } catch {
      failures++;
      if (active) options.status(true);
    } finally { scanning = false; schedule(); }
  };

  const hint = async (id: unknown) => {
    if (!active || typeof id !== 'string' || !id || id.length > 128 || pendingHints.has(id) || options.hasReceived?.(id)) return;
    pendingHints.add(id);
    try {
      // Fetch with the recipient's authenticated session and normal RLS; never
      // trust sender/content supplied over a public Broadcast channel.
      const { data, error } = await options.client.from('doodoo_mensagens').select('*').eq('id', id).maybeSingle();
      if (active && !error && data) await options.receive(data as MessageRow, true);
    } catch { /* The periodic scan retries failed lookups. */ }
    finally { pendingHints.delete(id); }
  };

  const onReturn = () => { if (document.visibilityState === 'visible') void scan(); };
  window.addEventListener('focus', onReturn);
  window.addEventListener('online', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  void scan();
  return {
    hint,
    scan,
    setRealtimeConnected(connected: boolean) {
      if (!active || connected === realtimeConnected) return;
      realtimeConnected = connected;
      if (connected) void scan();
      else schedule();
    },
    stop() {
      active = false; window.clearTimeout(timer);
      window.removeEventListener('focus', onReturn); window.removeEventListener('online', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    },
  };
}
