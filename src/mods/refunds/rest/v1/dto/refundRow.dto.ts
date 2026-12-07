import { centavosToPesos } from '../../../../../shared/money.js';
import type { RefundListRecord } from '../../../../bookings/db/booking.types.js';

// One row of the admin refunds page, in the shape of the client mock's `toRefundRow`
// (src/mocks/refunds.js): pesos, the event as `{ id, title }`. `paid` is what the booking cost.
// Never sent: the provider refund id, the idempotency key, the payment id, the buyer's e-mail
// and the ticket code.
export interface RefundRowView {
    ref: string;
    name: string;
    event: { id: string; title: string };
    amount: number;
    paid: number;
    reason: string;
    status: string;
    updatedAt: string;
    attempts: number;
}

export const toRefundRow = (record: RefundListRecord): RefundRowView => ({
    ref: record.ref,
    name: record.name,
    event: { id: String(record.event.id), title: record.event.title },
    amount: centavosToPesos(record.refund.amountCentavos),
    paid: centavosToPesos(record.totalCentavos),
    reason: record.refund.reason,
    status: record.refund.status,
    updatedAt: record.refund.updatedAt.toISOString(),
    attempts: record.refund.attempts,
});
