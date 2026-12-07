import { NotFoundError } from '../../../shared/errors/AppError.js';
import { holdsService } from '../../holds/service/index.js';
import type { PaymentMethod } from '../db/payment.types.js';
import { availableMethods, providerLabel, requireProvider } from './provider.js';

export interface PaymentOptions {
    provider: string;
    providerLabel: string;
    testMode: boolean;
    methods: PaymentMethod[];
}

// GET /holds/:id/payment-options: which provider and which ways to pay, from the provider's own
// verified configuration (not a constant). Someone else's hold, or none, is 404.
export async function getPaymentOptions(userId: string, holdId: string): Promise<PaymentOptions> {
    const hold = await holdsService.findOwnedHold(holdId, userId);
    if (!hold) throw new NotFoundError('Hold not found.');
    const provider = requireProvider();
    return {
        provider: provider.name,
        providerLabel: providerLabel(provider),
        testMode: provider.testMode,
        methods: await availableMethods(provider),
    };
}
