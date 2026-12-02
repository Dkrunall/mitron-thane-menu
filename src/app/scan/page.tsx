import type { Metadata } from 'next';
import { TableQrScanner } from '@/components/order/TableQrScanner';

export const metadata: Metadata = { title: 'Scan your table — Mitron Thane' };

export default function ScanPage() {
  return <TableQrScanner />;
}
