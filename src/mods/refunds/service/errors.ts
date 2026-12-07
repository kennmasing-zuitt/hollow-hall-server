import { CodedConflictError, NotFoundError } from '../../../shared/errors/AppError.js';

// Unknown reference, a reference that cannot name a booking, or a booking without a refund: all
// the same answer (the client mock's message)
export class RefundNotFoundError extends NotFoundError {
    constructor(message = 'Refund not found.') {
        super(message);
    }
}

export type RetryRefusal = 'not_failed' | 'over_paid';

const RETRY_MESSAGES: Record<RetryRefusal, string> = {
    not_failed: 'Only a failed refund can be retried.',
    over_paid: 'This refund is more than the amount paid, so it cannot be retried.',
};

// 409 with `{ code, message }`, as the client mock answers
export class RefundRetryConflictError extends CodedConflictError {
    constructor(public reason: RetryRefusal) {
        super(reason, RETRY_MESSAGES[reason]);
    }
}
