'use client';

import { normalizeTableLabel } from '@/lib/tableLabel';

// A guest who added the app to their home screen must not land back on an
// old table when they open it on another visit (an iPhone reopens the page
// it was saved from, e.g. /order?table=M1). So when the home-screen app
// starts fresh, it asks for a scan of the QR on the table they're at now,
// unless that table was scanned recently (same visit).

const SCAN_KEY = 'mitron-last-scan';
const SESSION_KEY = 'mitron-table-confirmed';
/** A scan counts for this long: one visit to the restaurant. */
const SCAN_VALID_MS = 3 * 60 * 60 * 1000;

export function isStandaloneApp(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Call when the guest has just scanned this table's QR (in the app or with the camera). */
export function recordTableScan(table: string) {
  try {
    window.localStorage.setItem(SCAN_KEY, JSON.stringify({ table, at: Date.now() }));
    window.sessionStorage.setItem(SESSION_KEY, '1');
  } catch {
    // Private mode / storage full: the guest just gets asked to scan again.
  }
}

function hasRecentScan(table: string): boolean {
  try {
    const raw = window.localStorage.getItem(SCAN_KEY);
    if (!raw) return false;
    const last = JSON.parse(raw) as { table?: string; at?: number };
    return last.table === table && typeof last.at === 'number' && Date.now() - last.at < SCAN_VALID_MS;
  } catch {
    return false;
  }
}

/**
 * True when this page must send the guest to the scanner first: the
 * home-screen app was just opened, and this table wasn't scanned during
 * this visit. In a normal browser tab (opened by scanning the QR with the
 * phone camera) it never asks, and it records that scan instead.
 */
export function needsTableScan(): boolean {
  const table = normalizeTableLabel(new URLSearchParams(window.location.search).get('table'));
  if (!isStandaloneApp()) {
    if (table) recordTableScan(table);
    return false;
  }
  if (window.sessionStorage.getItem(SESSION_KEY) === '1') return false;
  if (table && hasRecentScan(table)) {
    window.sessionStorage.setItem(SESSION_KEY, '1');
    return false;
  }
  return true;
}

/** Reads the table label out of a scanned Mitron table QR (…/order?table=M4). */
export function tableFromQrText(text: string): string | null {
  try {
    const url = new URL(text.trim(), window.location.origin);
    if (url.pathname !== '/order' && url.pathname !== '/') return null;
    return normalizeTableLabel(url.searchParams.get('table'));
  } catch {
    return null;
  }
}
