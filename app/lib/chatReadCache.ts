import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChannelRow, MessageRow } from './models';
import { serverNowDate } from './serverClock';

const TTL_MS = 180_000;
const PAGE_SIZE = 200;
interface Entry { version: number; at: number; value?: unknown; pending?: Promise<unknown> }
interface Scope { active: boolean; entries: Map<string, Entry> }
const clients = new WeakMap<SupabaseClient, Map<string, Scope>>();

// Browser memory only. Never cache credentials or share authorized rows between users.
async function read<T>(client: SupabaseClient, userId: string, key: string, load: () => Promise<T>): Promise<T> {
  let users = clients.get(client);
  if (!users) { users = new Map(); clients.set(client, users); }
  let scope = users.get(userId);
  if (!scope) { scope = { active: true, entries: new Map() }; users.set(userId, scope); }
  let entry = scope.entries.get(key);
  const now = Date.now();
  for (const [oldKey, oldEntry] of scope.entries) {
    if (oldKey !== key && !oldEntry.pending && oldEntry.value !== undefined && now - oldEntry.at >= TTL_MS) {
      oldEntry.value = undefined;
      scope.entries.delete(oldKey);
    }
  }
  if (!entry) {
    // Bound combinations left behind by membership changes during a long session.
    if (scope.entries.size >= 8) {
      for (const [oldKey, oldEntry] of scope.entries) {
        if (!oldEntry.pending) { oldEntry.value = undefined; scope.entries.delete(oldKey); break; }
      }
    }
    entry = { version: 0, at: 0 }; scope.entries.set(key, entry);
  }
  const current = entry, owner = scope;
  if (current.value !== undefined && now - current.at < TTL_MS) return structuredClone(current.value) as T;
  if (!current.pending) {
    current.pending = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const version = current.version;
        const value = await load();
        if (!owner.active) throw new Error('Chat session changed');
        // A change arriving during a request must not refill the cache with stale rows.
        if (version !== current.version) continue;
        current.value = value; current.at = Date.now();
        return value;
      }
      throw new Error('Chat changed during refresh; retry later');
    })().finally(() => { current.pending = undefined; });
  }
  return structuredClone(await current.pending) as T;
}

export function clearChatReadCache(client: SupabaseClient) {
  const users = clients.get(client);
  if (users) for (const scope of users.values()) scope.active = false;
  clients.delete(client);
}

export function invalidateChatReads(client: SupabaseClient, userId: string, table: 'channels' | 'messages' = 'channels') {
  const scope = clients.get(client)?.get(userId);
  if (!scope) return;
  for (const [key, entry] of scope.entries) {
    if (table === 'messages' && key === 'channels') continue;
    entry.version++; entry.value = undefined;
    if (!entry.pending) scope.entries.delete(key);
  }
}

export function readChatChannels(client: SupabaseClient, userId: string): Promise<ChannelRow[]> {
  return read(client, userId, 'channels', async () => {
    const rows: ChannelRow[] = [];
    // Explicit pages also avoid silently truncating the directory at the API limit.
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client.from('doodoo_canais').select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE_SIZE - 1);
      if (error || !data) throw error || new Error('Conversation list unavailable');
      rows.push(...data as ChannelRow[]);
      if (data.length < PAGE_SIZE) return rows;
    }
  });
}

// The sidebar needs metadata only. Keep a separate projection rather than
// downloading message bodies/media just to share a cache with the chat previews.
export function readChatRecentMessages(client: SupabaseClient, userId: string, channelIds: string[], unreadOnly = false): Promise<MessageRow[]> {
  const ids = [...new Set(channelIds)].sort();
  const key = JSON.stringify([unreadOnly ? 'unread' : 'recent', ids]);
  return read(client, userId, key, async () => {
    const rows: MessageRow[] = [];
    const sevenDaysAgo = serverNowDate(); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7); sevenDaysAgo.setMinutes(0, 0, 0);
    // Bound IN lists too; exact counts do not depend on a server-wide row limit.
    for (let start = 0; start < ids.length; start += 100) {
      let cursor: { created_at: string; id: string } | undefined;
      for (;;) {
        let query = client.from('doodoo_mensagens')
          .select(unreadOnly ? 'id,canal_id,sender_id,metadata,created_at' : '*')
          .in('canal_id', ids.slice(start, start + 100)).gte('created_at', sevenDaysAgo.toISOString())
          .order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, PAGE_SIZE - 1);
        if (unreadOnly) query = query.neq('sender_id', userId);
        if (cursor) query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
        const { data, error } = await query;
        if (error || !data) throw error || new Error('Recent messages unavailable');
        const page = data as unknown as MessageRow[];
        rows.push(...page);
        if (page.length < PAGE_SIZE) break;
        const last = page[page.length - 1];
        if (cursor?.id === last.id) throw new Error('Message cursor did not advance');
        cursor = last;
      }
    }
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  });
}
