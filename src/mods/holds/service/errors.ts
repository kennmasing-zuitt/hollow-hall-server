import { AppError } from '../../../shared/errors/AppError.js';

// The hold is not active any more: it expired, was released, or was already paid. The
// transaction that hit it aborts as a whole, so nothing is half written.
export class HoldNotActiveError extends AppError {
    constructor(message = 'This hold has ended.') {
        super(409, 'HOLD_NOT_ACTIVE', message);
    }
}

// A change to a hold that has ended (released, expired, overdue or paid): 410, as the client mock.
export class HoldEndedError extends AppError {
    constructor(message = 'This hold has ended.') {
        super(410, 'HOLD_ENDED', message);
    }
}

// The tickets cannot be held: unknown or enquiry tier, cancelled or started event, sales not open
// or over, sold out, or the last tickets went to someone else first.
export class TicketsUnavailableError extends AppError {
    constructor(message = 'Those tickets are not available any more.') {
        super(409, 'TICKETS_UNAVAILABLE', message);
    }
}

// The quantity is out of range (1 to 6 in total, or more than what is left): 422 with the field
// the client shows the message on (`qty`).
export class HoldQuantityError extends AppError {
    constructor(message: string, field = 'qty') {
        super(422, 'HOLD_QUANTITY', message, undefined, { [field]: message });
    }
}

// The hold cannot change while a payment for it is `processing`: the amount in flight is fixed.
export class HoldPaymentInProgressError extends AppError {
    constructor(message = 'A payment for this hold is in progress.') {
        super(409, 'PAYMENT_IN_PROGRESS', message);
    }
}
