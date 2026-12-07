import type { ClientSession, Types } from 'mongoose';
import { PaymentModel } from '../payment.model.js';

// Saves the provider's id right after the provider accepted the attempt. Conditional: only a
// payment that is still `processing` and has no id yet. Returns false when nothing matched.
export const setProviderRef = async (
    id: Types.ObjectId | string,
    providerPaymentId: string,
    session?: ClientSession,
): Promise<boolean> => {
    const result = await PaymentModel.updateOne(
        { _id: id, status: 'processing', providerPaymentId: { $exists: false } },
        { $set: { providerPaymentId } },
        { session },
    );
    return result.modifiedCount === 1;
};
