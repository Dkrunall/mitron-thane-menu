'use client';

import { createContext, useContext } from 'react';

// Whether customer screens show prices (admin switch, see lib/data/showPrices.ts).
const PricesVisibleContext = createContext(true);

export function PricesVisibleProvider({ visible, children }: { visible: boolean; children: React.ReactNode }) {
  return <PricesVisibleContext.Provider value={visible}>{children}</PricesVisibleContext.Provider>;
}

export function usePricesVisible(): boolean {
  return useContext(PricesVisibleContext);
}
