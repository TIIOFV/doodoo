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
}) {
  let active = true, scanning = false, bootstrapped = false;
  const startedAt = serverNowMs();
  let since = new Date(startedAt - 3000).toISOString();
  const pendingHints = new Set<string>();

  const scan = async () => {
    if (!active || scanning || !navigator.onLine) return;
    scanning = true;
    try {
      const ids = await options.channelIds();
      if (!active) return;
      if (!ids) throw new Error('Conversation list unavailable.');
      if (!ids.length) { options.status(false); return; }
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
      if (active) options.status(false);
    } catch {
      if (active) options.status(true);
    } finally { scanning = false; }
  };

  const hint = async (id: unknown) => {
    if (!active || typeof id !== 'string' || !id || id.length > 128 || pendingHints.has(id)) return;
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
  const interval = window.setInterval(() => { void scan(); }, 8000);
  window.addEventListener('focus', onReturn);
  window.addEventListener('online', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  void scan();
  return {
    hint,
    scan,
    stop() {
      active = false; window.clearInterval(interval);
      window.removeEventListener('focus', onReturn); window.removeEventListener('online', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    },
  };
}
