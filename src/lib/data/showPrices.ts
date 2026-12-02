import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/**
 * The admin "Show prices to customers" switch (app_settings.show_prices,
 * 0020_show_prices.sql). Defaults to showing prices if the setting can't
 * be read (e.g. before that migration is run), so the menu never breaks.
 */
export async function getShowPrices(supabase: SupabaseClient<Database>): Promise<boolean> {
  // select('*'), not 'show_prices', so this still works before 0020 adds the column.
  const { data, error } = await supabase.from('app_settings').select('*').eq('id', true).maybeSingle();
  if (error) {
    console.error('getShowPrices failed:', error);
    return true;
  }
  return (data as { show_prices?: boolean } | null)?.show_prices !== false;
}
