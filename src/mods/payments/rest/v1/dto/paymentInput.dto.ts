import { z } from 'zod';
import { ValidationError } from '../../../../../shared/errors/AppError.js';
import { fieldErrors } from '../../../../../core/middleware/validate.js';
import { PAYMENT_METHODS } from '../../../db/payment.model.js';
import type { StartPaymentInput } from '../../../service/index.js';

// A provider token (`tok_...` or `pm_...`): letters, digits and underscores. Card numbers, expiry
// and security codes never come to this server: any other field is refused, and so is a token that
// looks like one. `newsOptIn` is accepted and ignored (no ERD field); `simulate` is accepted and
// ignored, so the client mock's test switch has no effect on a real payment.
const Token = z
    .string('Invalid.')
    .trim()
    .min(1, 'Required.')
    .max(200, 'Invalid.')
    .regex(/^(tok|pm)_[A-Za-z0-9_]+$/, 'Invalid.');

const StartPaymentBody = z
    .object({
        method: z.enum(PAYMENT_METHODS, 'Invalid.'),
        token: Token.optional(),
        newsOptIn: z.boolean().optional(),
        simulate: z.unknown().optional(),
    })
    .strict();

// Body of POST /holds/:id/payments -> the input of the service. 422 { message, errors } on a bad
// body; an unknown field is named in `errors` and its value is never echoed.
export function parseStartPaymentBody(body: unknown): StartPaymentInput {
    const parsed = StartPaymentBody.safeParse(body ?? {});
    if (parsed.success) {
        return {
            method: parsed.data.method,
            ...(parsed.data.token ? { token: parsed.data.token } : {}),
        };
    }
    const errors = fieldErrors(parsed.error);
    for (const issue of parsed.error.issues) {
        if (issue.code === 'unrecognized_keys') {
            delete errors._;
            for (const key of issue.keys)
                errors[key] = 'Not accepted: card details never come to this server.';
        }
    }
    throw new ValidationError(
        errors,
        errors.method ? 'That way to pay is not available.' : 'Check the highlighted fields.',
    );
}
