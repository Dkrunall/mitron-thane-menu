import { createClient } from '@/lib/supabase/server';
import { getShowPrices } from '@/lib/data/showPrices';
import { PricesVisibleProvider } from '@/lib/prices/PricesContext';
import { TableScanGate } from '@/components/order/TableScanGate';

export default async function OrderLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const showPrices = await getShowPrices(supabase);
  return (
    <PricesVisibleProvider visible={showPrices}>
      <TableScanGate>{children}</TableScanGate>
    </PricesVisibleProvider>
  );
}
