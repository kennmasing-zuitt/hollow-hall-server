import type { ClientSession } from 'mongoose';
import { PaymentModel } from '../payment.model.js';
import type { PaymentRecord } from '../payment.types.js';

export type NewPayment = Pick<
    PaymentRecord,
    | 'holdId'
    | 'userId'
    | 'method'
    | 'amountCentavos'
    | 'currency'
    | 'ref'
    | 'provider'
    | 'idempotencyKey'
>;

// A new attempt, always `processing`. The unique index `holdId_1` (partial on processing) lets
// one attempt per hold in flight; a second insert fails with E11000.
export const insertPayment = async (
    fields: NewPayment,
    session: ClientSession,
): Promise<PaymentRecord> => {
    const [doc] = await PaymentModel.create([{ ...fields, status: 'processing' }], { session });
    return (doc as NonNullable<typeof doc>).toObject() as unknown as PaymentRecord;
};
