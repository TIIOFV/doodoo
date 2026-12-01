import type { Session, SupabaseClient } from '@supabase/supabase-js';

/** Auth events win over older reads. Network failures never mean signed out. */
export function observePortalSession(client: SupabaseClient, receive: (session: Session | null) => void, issue: (failed: boolean) => void) {
  let active = true, reading = false, failed = false, version = 0, attempts = 0, lastAttempt = 0;
  let timer: number | undefined;
  const retry = async () => {
    if (!active || reading) return;
    reading = true;
    lastAttempt = Date.now();
    const startedVersion = version;
    window.clearTimeout(timer);
    try {
      const { data, error } = await client.auth.getSession();
      if (!active || startedVersion !== version) return;
      if (error) throw error;
      failed = false; attempts = 0;
      issue(false);
      receive(data.session);
    } catch {
      if (!active || startedVersion !== version) return;
      failed = true;
      issue(true);
      timer = window.setTimeout(() => { void retry(); }, Math.min(60_000, 4000 * 2 ** Math.min(attempts++, 4)));
    } finally { reading = false; }
  };
  const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
    if (!active) return;
    // The SDK also emits INITIAL_SESSION(null) after a transient read failure.
    // Our explicit read can distinguish that failure from a missing session.
    if (event === 'INITIAL_SESSION' && (!session || version > 0)) return;
    if (event !== 'SIGNED_OUT' && !session) return;
    version++;
    failed = false; attempts = 0;
    window.clearTimeout(timer);
    issue(false);
    receive(event === 'SIGNED_OUT' ? null : session);
  });
  const onReturn = () => {
    if (failed && document.visibilityState === 'visible' && Date.now() - lastAttempt >= 1000) void retry();
  };
  window.addEventListener('online', onReturn);
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  void retry();
  return {
    retry,
    stop() {
      active = false;
      window.clearTimeout(timer);
      subscription.unsubscribe();
      window.removeEventListener('online', onReturn);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    },
  };
}
