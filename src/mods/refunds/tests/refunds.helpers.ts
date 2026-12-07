import mongoose from 'mongoose';
import {
    seedPaidBooking,
    type PaidBooking,
    type RefundDoc,
} from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { adminClient, customerClient } from '../../events/tests/admin.helpers.js';
import { usePaymentKit, type PaymentKit } from '../../payments/tests/payments.helpers.js';
import { ADMIN_REFUNDS_URLS } from '../rest/v1/adminPaths.js';
import { refundKey } from '../service/refundKey.js';
import { waitForRefundSends } from '../service/index.js';
import { afterEach } from 'vitest';

export { ADMIN_REFUNDS_URLS, adminClient, customerClient };

// The fake provider and mailbox (a fresh pair per test) and every background refund step finished
// before the test ends
export function useRefundKit(): PaymentKit {
    const kit = usePaymentKit();
    afterEach(async () => {
        await waitForRefundSends();
    });
    return kit;
}

export interface RefundCase extends PaidBooking {
    ref: string;
    paymentRef: string;
}

export interface RefundCaseOptions {
    status?: RefundDoc['status'];
    attempts?: number;
    reason?: RefundDoc['reason'];
    amountCentavos?: number;
    providerRefundId?: string;
    // The key saved with the refund; by default the one attempt `attempts` would have
    idempotencyKey?: string;
    updatedAt?: Date;
    qty?: number;
    // 'confirmed': the booking stays confirmed (a late payment is `failed`, a cancel `cancelled`)
    bookingStatus?: 'cancelled' | 'failed';
    // Teach the provider about the payment so it can be refunded (default true)
    knownToProvider?: boolean;
}

// A booking with a succeeded payment and a refund in the state the test asks for, written straight
// into the database (the shape the refund functions find it in)
export async function refundCase(
    kit: PaymentKit,
    options: RefundCaseOptions = {},
): Promise<RefundCase> {
    const seeded = await seedPaidBooking({ qty: options.qty ?? 2, cancelled: true });
    const { booking, payment } = seeded;
    const attempts = options.attempts ?? 1;
    const refund = {
        status: options.status ?? 'pending',
        amountCentavos: options.amountCentavos ?? payment.amountCentavos,
        reason: options.reason ?? 'buyer_cancel',
        updatedAt: options.updatedAt ?? new Date(),
        attempts,
        paymentId: payment._id,
        idempotencyKey:
            options.idempotencyKey ??
            (attempts === 0 ? `refund-${payment.ref}` : refundKey(payment.ref, attempts)),
        ...(options.providerRefundId ? { providerRefundId: options.providerRefundId } : {}),
    };
    await mongoose.connection.collection('bookings').updateOne(
        { ref: booking.ref },
        {
            $set: {
                refund,
                status: options.bookingStatus ?? 'cancelled',
            },
        },
    );
    if (options.knownToProvider !== false && payment.providerPaymentId) {
        kit.fake.adopt(payment.providerPaymentId, payment.amountCentavos);
    }
    return { ...seeded, ref: booking.ref, paymentRef: payment.ref };
}

export const bookingOf = (ref: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('bookings').findOne({ ref });

export const refundOf = async (ref: string): Promise<Record<string, unknown>> => {
    const doc = await bookingOf(ref);
    return (doc?.refund ?? {}) as Record<string, unknown>;
};

export interface RefundRowBody {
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

export interface RefundPageBody {
    items: RefundRowBody[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    counts: { all: number; pending: number; refunded: number; failed: number };
}

export const postRetry = (client: SessionClient, ref: string): ReturnType<SessionClient['post']> =>
    client.post(ADMIN_REFUNDS_URLS.retry(ref)).send({});
