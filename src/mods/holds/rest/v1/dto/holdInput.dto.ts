import type { Request } from 'express';
import { z, type ZodError, type ZodType } from 'zod';
import { ValidationError } from '../../../../../shared/errors/AppError.js';
import { MAX_ORDER_QTY, MIN_ORDER_QTY } from '../../../../../shared/orders.js';

const QTY_MESSAGE = `Choose between ${MIN_ORDER_QTY} and ${MAX_ORDER_QTY} tickets.`;

// Shape only: the quantity is a whole number from 0 (a line of 0 is dropped). Whether the order
// has 1 to 6 tickets in total is the service's rule, checked after duplicate tiers are added
// together. A string ("2"), null, a fraction or a missing quantity fails here.
const Line = z.object({
    tierId: z.string('Choose a ticket type.').trim().min(1, 'Choose a ticket type.').max(40),
    qty: z.number(QTY_MESSAGE).int(QTY_MESSAGE).min(0, QTY_MESSAGE).max(1000, QTY_MESSAGE),
});

// 50 lines is far above any real order (the rule is 1 to 5 tiers once duplicates are merged);
// it only stops a huge body.
const Lines = z.array(Line, 'Choose your tickets.').max(50, 'Choose your tickets.');

// The client mock sends `{ eventId, lines }` or, older, `{ eventId, tierId, qty }`. The single
// form becomes one line. Any `price`, `total` or owner in the body is dropped.
const asLines = (body: unknown): unknown => {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
    const { lines, tierId, qty } = body as Record<string, unknown>;
    return { ...body, lines: lines === undefined ? [{ tierId, qty }] : lines };
};

export const CreateHoldInput = z.preprocess(
    asLines,
    z.object({
        eventId: z.string('Choose an event.').trim().min(1, 'Choose an event.'),
        lines: Lines,
    }),
);

export const UpdateHoldInput = z.object({ lines: Lines });

export type CreateHoldBody = z.infer<typeof CreateHoldInput>;
export type UpdateHoldBody = z.infer<typeof UpdateHoldInput>;

// Field errors in the shape the mock gives: a bad quantity on any line is `errors.qty`, with the
// quantity message as the main message too.
export function holdInputError(error: ZodError): ValidationError {
    const errors: Record<string, string> = {};
    for (const issue of error.issues) {
        const last = issue.path[issue.path.length - 1];
        const key = last === 'qty' ? 'qty' : issue.path.map(String).join('.') || '_';
        if (!(key in errors)) errors[key] = issue.message;
    }
    return errors.qty ? new ValidationError(errors, errors.qty) : new ValidationError(errors);
}

// Parses a request body or throws the 422 above.
export function parseHoldBody<T>(schema: ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) throw holdInputError(result.error);
    return result.data;
}

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
const IdempotencyKey = z
    .string()
    .trim()
    .min(1, 'Use 1 to 100 characters.')
    .max(100, 'Use 1 to 100 characters.');

// Optional. A blank or over-long key is 422 rather than ignored, so a retry never silently loses
// its protection. The value is never logged.
export function idempotencyKeyOf(req: Request): string | undefined {
    const raw = req.get(IDEMPOTENCY_HEADER);
    if (raw === undefined) return undefined;
    const result = IdempotencyKey.safeParse(raw);
    if (!result.success)
        throw new ValidationError({
            [IDEMPOTENCY_HEADER]: result.error.issues[0]?.message ?? 'Invalid.',
        });
    return result.data;
}
