import { z } from 'zod';
import { ENQUIRY_STATUSES } from '../../../db/enquiry.model.js';

// The client sends every filter, empty when unused: an empty text means "not set".
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

export const AdminEnquiriesQuery = z.object({
    status: z.preprocess(
        emptyToUndefined,
        z.enum(ENQUIRY_STATUSES, 'Choose a valid status.').optional(),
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

export type AdminEnquiriesQueryInput = z.infer<typeof AdminEnquiriesQuery>;
