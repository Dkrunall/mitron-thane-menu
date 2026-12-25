import { normalizeTableLabel } from '@/lib/tableLabel';
import { OrderFrame } from '@/components/order/OrderShell';
import { OrderMessage } from '@/components/order/OrderMessage';
import { OrderStatusView } from '@/components/order/OrderStatusView';
import { getOrderForTable } from '@/lib/data/orders';
import { getTableRunningTotal } from '@/lib/data/tableRunningTotal';
import { getFeedbackForOrder } from '@/lib/data/feedback';
import { createGuestClient } from '@/lib/supabase/guest';

export default async function OrderStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ table?: string; order?: string }>;
}) {
  const { table, order: orderId } = await searchParams;
  const tableNumber = normalizeTableLabel(table);

  if (!tableNumber || !orderId) {
    return (
      <OrderMessage
        title="Scan the QR code at your table"
        body="This link is missing your order details. Please scan the QR code on your table to start ordering."
      />
    );
  }

  const order = await getOrderForTable(orderId, tableNumber);
  if (!order) {
    return (
      <OrderMessage
        title="Order not found"
        body="We couldn't find that order for this table. If you just placed it, ask a staff member to check."
      />
    );
  }

  const feedback = order.status === 'served' ? await getFeedbackForOrder(order.id) : null;
  // An extra: the order itself must show even if this can't be loaded.
  const runningTotal = await getTableRunningTotal(order.id, createGuestClient({ order: order.id })).catch((err) => {
    console.error('Failed to load table running total:', err);
    return { totalAmount: 0, orderCount: 0 };
  });

  return (
    <OrderFrame tableNumber={tableNumber} showCartBar={false}>
      <OrderStatusView initialOrder={order} hasFeedback={feedback !== null} runningTotal={runningTotal} />
    </OrderFrame>
  );
}

