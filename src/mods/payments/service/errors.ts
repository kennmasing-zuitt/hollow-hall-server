import { AppError } from '../../../shared/errors/AppError.js';

// The payment provider is not set up (no test key) or did not answer a call that has to be
// answered now (the list of ways to pay). Nothing was charged. The provider's text never reaches
// the message.
export class PaymentsUnavailableError extends AppError {
    constructor(message = 'Payments are not available right now. Try again later.') {
        super(503, 'PAYMENTS_UNAVAILABLE', message);
    }
}

// One attempt per hold in flight (the unique index `holdId_1` is the last word)
export class PaymentInProgressError extends AppError {
    constructor(message = 'A payment is already in progress.') {
        super(409, 'PAYMENT_IN_PROGRESS', message);
    }
}

export class HoldPaidError extends AppError {
    constructor(message = 'These tickets are already paid for.') {
        super(409, 'HOLD_PAID', message);
    }
}

// The same Idempotency-Key was used for another hold
export class IdempotencyKeyReusedError extends AppError {
    constructor(message = 'That Idempotency-Key was used for another hold.') {
        super(409, 'IDEMPOTENCY_KEY_REUSED', message);
    }
}

// The provider made a payment but our save of its id matched nothing (the attempt changed in
// between). Internal: never sent to the client; the provider is stopped before it can charge.
export class ProviderIdNotSavedError extends Error {
    constructor() {
        super('The provider payment id was not saved.');
        this.name = 'ProviderIdNotSavedError';
    }
}
