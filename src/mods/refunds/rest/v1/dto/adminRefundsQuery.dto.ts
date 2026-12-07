import { z } from 'zod';
import { REFUND_STATUSES } from '../../../../bookings/db/booking.model.js';

// The client sends every filter, empty when unused: an empty text means "not set".
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

export const AdminRefundsQuery = z.object({
    status: z.preprocess(
        emptyToUndefined,
        z.enum(REFUND_STATUSES, 'Choose a valid status.').optional(),
    ),
    page: z.preprocess(
        emptyToUndefined,
        z.coerce
            .number('Page must be a whole number.')
            .int('Page must be a whole number.')
            .min(1, 'Page must be 1 or more.')
            .max(100_000, 'Page is too large.')
            .default(1),
    ),
});

export type AdminRefundsQueryInput = z.infer<typeof AdminRefundsQuery>;
