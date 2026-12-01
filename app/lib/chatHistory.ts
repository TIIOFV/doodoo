import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageRow } from './models';

export interface HistoryCursor { created_at: string; id: string; }
const PAGE_SIZE = 200;

export async function readHistoryPage(client: SupabaseClient, channelId: string, since: string, before?: HistoryCursor | null) {
  let query = client.from('doodoo_mensagens').select('*').eq('canal_id', channelId).gte('created_at', since);
  // Both fields are database values. The ID resolves timestamp ties without
  // dropping messages sent within the same millisecond.
  if (before) query = query.or(`created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`);
  const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE_SIZE + 1);
  if (error) throw error;
  if (!data) throw new Error('History response unavailable');
  const descending = data.slice(0, PAGE_SIZE) as MessageRow[];
  const oldest = descending.at(-1);
  return { rows: descending.reverse(), next: data.length > PAGE_SIZE && oldest ? { created_at: oldest.created_at, id: oldest.id } : null };
}

export async function readInitialHistory(client: SupabaseClient, channelId: string, since: string, focusedId?: string | null) {
  let page = await readHistoryPage(client, channelId, since);
  if (!focusedId || page.rows.some(row => row.id === focusedId) || !page.next) return page;
  // A notification may target an older message. Only fetch further pages when
  // that exact message is accessible in this conversation and time window.
  const target = await client.from('doodoo_mensagens').select('id').eq('id', focusedId).eq('canal_id', channelId).gte('created_at', since).maybeSingle();
  if (target.error) throw target.error;
  if (!target.data) return page;
  const rows = [...page.rows];
  while (page.next && !rows.some(row => row.id === focusedId)) {
    page = await readHistoryPage(client, channelId, since, page.next);
    rows.unshift(...page.rows);
  }
  return { rows, next: page.next };
}
