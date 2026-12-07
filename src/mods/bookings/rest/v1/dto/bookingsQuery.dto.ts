import { z } from 'zod';

// The client may send a paging value empty: an empty text means "not set".
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

export const BOOKINGS_DEFAULT_LIMIT = 50;
export const BOOKINGS_MAX_LIMIT = 100;

// GET /bookings: the client sends nothing, so both values have defaults. The page is additive to
// the mock's `{ bookings }` answer.
export const BookingsQuery = z.object({
    page: z.preprocess(
        emptyToUndefined,
        z.coerce
            .number('Page must be a whole number.')
            .int('Page must be a whole number.')
            .min(1, 'Page must be 1 or more.')
            .max(100_000, 'Page is too large.')
            .default(1),
    ),
    limit: z.preprocess(
        emptyToUndefined,
        z.coerce
            .number('Limit must be a whole number.')
            .int('Limit must be a whole number.')
            .min(1, 'Limit must be 1 or more.')
            .max(BOOKINGS_MAX_LIMIT, `Limit must be ${BOOKINGS_MAX_LIMIT} or less.`)
            .default(BOOKINGS_DEFAULT_LIMIT),
    ),
});

export type BookingsQueryInput = z.infer<typeof BookingsQuery>;
