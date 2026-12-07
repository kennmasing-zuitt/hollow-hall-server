import { setPaymentLeaseCheck } from '../../holds/service/index.js';
import { paymentsRepository } from '../db/repository/index.js';

// Tells the holds module whether a hold has a payment attempt in flight (the 3A payment lease).
// Called once, when the payments module loads; holds never imports payments.
export function registerPaymentLease(): void {
    setPaymentLeaseCheck(
        async (holdId, session) =>
            (await paymentsRepository.findProcessingByHold(holdId, session)) !== null,
    );
}
