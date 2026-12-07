import { centavosToPesos } from '../../../../../shared/money.js';
import type { PaymentRecord } from '../../../db/payment.types.js';

// The public payment, in the shape of the client mock's `present()` (src/mocks/payments.js):
// pesos, no owner, hold, provider ids or event ids. `failureCode` only when failed, `bookingRef`
// only when succeeded.
export interface PaymentView {
    id: string;
    method: PaymentRecord['method'];
    status: PaymentRecord['status'];
    amount: number;
    ref: string;
    failureCode?: string;
    bookingRef?: string;
}

export function toPaymentView(payment: PaymentRecord): PaymentView {
    return {
        id: String(payment._id),
        method: payment.method,
        status: payment.status,
        amount: centavosToPesos(payment.amountCentavos),
        ref: payment.ref,
        ...(payment.status === 'failed' && payment.failureCode
            ? { failureCode: payment.failureCode }
            : {}),
        ...(payment.status === 'succeeded' && payment.bookingRef
            ? { bookingRef: payment.bookingRef }
            : {}),
    };
}
