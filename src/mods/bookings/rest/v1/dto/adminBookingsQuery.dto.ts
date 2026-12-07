import { z } from 'zod';
import { BOOKING_STATUSES } from '../../../db/booking.model.js';
import { DATE_FILTERS } from '../../../service/dateRange.js';

// The client sends every filter, empty when unused: an empty text means "not set". `q` (the
// client's search box) is not a filter of this ticket: Zod drops keys it does not know, so it is
// ignored. TODO(EBS-64): a text search needs its own ticket.
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

// The list and the export take the same filters; the export has no page.
export const AdminBookingsFilter = z.object({
    event: z.preprocess(
        emptyToUndefined,
        z.string().regex(OBJECT_ID, 'Choose a valid event.').optional(),
    ),
    status: z.preprocess(
        emptyToUndefined,
        z.enum(BOOKING_STATUSES, 'Choose a valid status.').optional(),
    ),
    date: z.preprocess(
        emptyToUndefined,
        z.enum(DATE_FILTERS, 'Choose a valid date range.').default('all'),
    ),
});

export const AdminBookingsQuery = AdminBookingsFilter.extend({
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

export type AdminBookingsFilterInput = z.infer<typeof AdminBookingsFilter>;
export type AdminBookingsQueryInput = z.infer<typeof AdminBookingsQuery>;
