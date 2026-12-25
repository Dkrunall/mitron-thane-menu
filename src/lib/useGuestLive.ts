'use client';

import { useEffect } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/**
 * Keeps a guest screen live. The database pings `topic` when something
 * changed (0027_guest_access_functions.sql); the ping carries no data, so
 * the screen re-reads what it's allowed to see. Also checks every `pollMs`
 * while the page is visible, in case pings don't get through.
 * `topic` null = not ready yet.
 */
export function useGuestLive(
  supabase: SupabaseClient<Database>,
  topic: string | null,
  refetch: () => void,
  pollMs: number | null
) {
  useEffect(() => {
    if (!topic) return;
    const channel = supabase
      .channel(topic)
      .on('broadcast', { event: 'changed' }, () => refetch())
      .subscribe((status) => {
        // (Re)connected: catch up on anything missed meanwhile.
        if (status === 'SUBSCRIBED') refetch();
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, topic, refetch]);

  useEffect(() => {
    if (!topic || pollMs === null) return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refetch();
    }, pollMs);
    return () => clearInterval(interval);
  }, [topic, refetch, pollMs]);
}
