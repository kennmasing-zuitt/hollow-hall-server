export class AppError extends Error {
    constructor(
        public status: number,
        public code: string,
        message: string,
        public details?: unknown,
        public errors?: Record<string, string>,
    ) {
        super(message);
    }
}

export class BadRequestError extends AppError {
    constructor(message = 'Bad request.') {
        super(400, 'BAD_REQUEST', message);
    }
}

export class UnauthorizedError extends AppError {
    constructor(message = 'Sign in required.') {
        super(401, 'UNAUTHORIZED', message);
    }
}

export class ForbiddenError extends AppError {
    constructor(message = 'Forbidden.') {
        super(403, 'FORBIDDEN', message);
    }
}

// The X-CSRF-Token header is missing or does not match the session's token.
export class CsrfError extends AppError {
    constructor(message = 'Invalid CSRF token.') {
        super(403, 'CSRF_INVALID', message);
    }
}

export class NotFoundError extends AppError {
    constructor(message = 'Not found.') {
        super(404, 'NOT_FOUND', message);
    }
}

export class ConflictError extends AppError {
    constructor(message = 'Conflict.', errors?: Record<string, string>) {
        super(409, 'CONFLICT', message, undefined, errors);
    }
}

// A refusal the client tells apart by a short code in the body (`{ code, message }`), as the client
// mocks do for a refund that cannot be retried. The status is 409. `clientCode` is a stable word,
// never provider or database text.
export class CodedConflictError extends AppError {
    constructor(
        public clientCode: string,
        message: string,
    ) {
        super(409, 'CONFLICT', message);
    }
}

// The thing was there but is no longer usable (a reset link that expired or was already used).
export class GoneError extends AppError {
    constructor(message = 'Gone.') {
        super(410, 'GONE', message);
    }
}

// Input rules failed. `errors` maps a field name to one message the client can show.
export class ValidationError extends AppError {
    constructor(errors: Record<string, string>, message = 'Check the highlighted fields.') {
        super(422, 'VALIDATION_ERROR', message, undefined, errors);
    }
}

// An event (or other thing) cannot go live yet. `problems` lists, in plain words, what is missing.
export class NotReadyError extends AppError {
    constructor(
        public problems: string[],
        message = 'This event is not ready to publish.',
    ) {
        super(422, 'NOT_READY', message);
    }
}

// The reply is saved but the mail server did not accept the e-mail. The client may send the same
// text again. Provider text never reaches the message.
export class EmailNotSentError extends AppError {
    constructor(message = 'The reply is saved but the email was not sent. Try again.') {
        super(502, 'EMAIL_NOT_SENT', message);
    }
}
