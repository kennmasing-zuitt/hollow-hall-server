import { AppError } from '../../../shared/errors/AppError.js';

// The hold is not active any more: it expired, was released, or was already paid. The
// transaction that hit it aborts as a whole, so nothing is half written.
export class HoldNotActiveError extends AppError {
    constructor(message = 'This hold has ended.') {
        super(409, 'HOLD_NOT_ACTIVE', message);
    }
}
