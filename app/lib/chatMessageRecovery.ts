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
  let realtimeConnected = false, everConnected = false, rescanAfterReconnect = false, failures = 0, lastScanAt = 0;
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
    const interval = realtimeConnected ? (hidden ? 300_000 : 180_000) : (hidden ? 60_000 : 15_000);
    timer = window.setTimeout(() => { void scan(); }, Math.min(300_000, interval * 2 ** Math.min(failures, 3)));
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
        const sevenDaysAgo = serverNowDate(); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7); sevenDaysAgo.setMinutes(0, 0, 0);
        const { data, error } = await options.client.from('doodoo_mensagens').select('*')
          .in('canal_id', ids).neq('sender_id', options.userId).gte('created_at', sevenDaysAgo.toISOString())
          .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(30);
        if (error) throw error;
        for (const row of ((data || []) as MessageRow[]).toReversed()) {
          if (!active) return;
          if (!row.metadata?.lidoPor?.includes(options.userName)) await options.receive(row, Date.parse(row.created_at) >= startedAt);
        }
        bootstrapped = true;
      }
      // A composite cursor is stable when earlier rows are deleted between pages.
      // Never advance this cursor from Realtime: older missing events must still recover.
      let newest = since;
      let cursor: { created_at: string; id: string } | undefined;
      while (active) {
        let query = options.client.from('doodoo_mensagens').select('*')
          .in('canal_id', ids).neq('sender_id', options.userId).gte('created_at', since)
          .order('created_at', { ascending: true }).order('id', { ascending: true }).range(0, 199);
        if (cursor) query = query.or(`created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`);
        const { data, error } = await query;
        if (error) throw error;
        for (const row of (data || []) as MessageRow[]) {
          if (!active) return;
          await options.receive(row, Date.parse(row.created_at) >= startedAt);
          if (row.created_at > newest) newest = row.created_at;
        }
        if (!data || data.length < 200) break;
        const last = data[data.length - 1] as MessageRow;
        if (cursor?.id === last.id) throw new Error('Recovery cursor did not advance');
        cursor = last;
      }
      // A small overlap tolerates equal timestamps; the receiver deduplicates IDs.
      since = new Date(Math.max(Date.parse(since), Date.parse(newest) - 1000)).toISOString();
      failures = 0;
      if (active) options.status(false);
    } catch {
      failures++;
      if (active) options.status(true);
    } finally {
      scanning = false;
      schedule();
      if (rescanAfterReconnect && active && failures === 0) {
        rescanAfterReconnect = false;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { void scan(); }, Math.max(0, 2000 - (Date.now() - lastScanAt)));
      }
    }
  };

  const hint = async (id: unknown) => {
    if (!active || !navigator.onLine || typeof id !== 'string' || !id || id.length > 128 || pendingHints.has(id) || options.hasReceived?.(id)) return;
    pendingHints.add(id);
    try {
      // Fetch with the recipient's authenticated session and normal RLS; never
      // trust sender/content supplied over a public Broadcast channel.
      const { data, error } = await options.client.from('doodoo_mensagens').select('*').eq('id', id).maybeSingle();
      if (active && !error && data && !options.hasReceived?.(id)) await options.receive(data as MessageRow, true);
    } catch { /* The periodic scan retries failed lookups. */ }
    finally { pendingHints.delete(id); }
  };

  const onReturn = () => {
    if (document.visibilityState !== 'visible') return;
    if (realtimeConnected && bootstrapped && Date.now() - lastScanAt < 30_000) return;
    void scan();
  };
  const onOnline = () => { if (document.visibilityState === 'visible') void scan(); };
  window.addEventListener('focus', onReturn);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onReturn);
  void scan();
  return {
    hint,
    scan,
    setRealtimeConnected(connected: boolean) {
      if (!active || connected === realtimeConnected) return;
      const reconnected = connected && everConnected;
      if (connected) everConnected = true;
      realtimeConnected = connected;
      if (reconnected && scanning) rescanAfterReconnect = true;
      else if (connected) void scan();
      else schedule();
    },
    stop() {
      active = false; window.clearTimeout(timer);
      window.removeEventListener('focus', onReturn); window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onReturn);
    },
  };
}
