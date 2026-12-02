'use client';

import { useEffect, useState } from 'react';
import { needsTableScan } from '@/lib/tableScan';

/**
 * Wraps every /order page. When the home-screen app is opened fresh and
 * this table wasn't scanned during this visit, covers the page and sends
 * the guest to the in-app QR scanner, so they order for the table they're
 * actually sitting at (see lib/tableScan.ts).
 */
export function TableScanGate({ children }: { children: React.ReactNode }) {
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    if (needsTableScan()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to browser-only state (display mode, storage) on mount
      setRedirecting(true);
      window.location.replace('/scan');
    }
  }, []);

  return (
    <>
      {children}
      {redirecting ? <div className="fixed inset-0 z-[100] bg-[#09090b]" aria-hidden="true" /> : null}
    </>
  );
}
