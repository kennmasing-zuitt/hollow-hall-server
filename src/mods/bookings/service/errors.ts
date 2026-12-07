import { CodedConflictError } from '../../../shared/errors/AppError.js';

export type CancelRefusal = 'not_cancellable' | 'cancel_closed';

const CANCEL_MESSAGES: Record<CancelRefusal, string> = {
    not_cancellable: 'This booking cannot be cancelled.',
    cancel_closed: 'Cancel is not available. The event starts in 24 hours or less.',
};

// 409 with `{ code, message }`, as the client mock answers
export class BookingCancelConflictError extends CodedConflictError {
    constructor(public reason: CancelRefusal) {
        super(reason, CANCEL_MESSAGES[reason]);
    }
}
