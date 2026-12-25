// Supabase client for guest pages and actions, in the browser and on the
// server. Guests don't sign in; instead every request names the one table
// and/or order it is about, and the database only shows that
// (0028_lock_down_guest_access.sql). Never carries a staff sign-in, so
// guest pages behave the same on a staff member's phone.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

// Browser only: one client (one live connection) per table/order.
const browserClients = new Map<string, SupabaseClient<Database>>();

/** `table` is a normalized table label (M1); `order` an order id. */
export function createGuestClient({ table, order }: { table?: string; order?: string }): SupabaseClient<Database> {
  const key = `${table ?? ''}|${order ?? ''}`;
  const existing = browserClients.get(key);
  if (existing) return existing;

  const headers: Record<string, string> = {};
  // Labels are A-Z, 0-9 and dashes (0014); anything else can't be a header.
  if (table && /^[A-Z0-9-]{1,16}$/.test(table)) headers['x-guest-table'] = table;
  if (order && isUuid(order)) headers['x-guest-order'] = order;

  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `mitron-guest-${key}` },
      global: { headers },
    }
  );
  if (typeof window !== 'undefined') browserClients.set(key, client);
  return client;
}
