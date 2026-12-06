import { z } from 'zod';

// The client sends every filter, empty when unused: an empty text means "not set".
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

export const ADMIN_STATUS_FILTERS = ['draft', 'on_sale', 'past', 'cancelled'] as const;

export const AdminListQuery = z.object({
    q: z.preprocess(
        emptyToUndefined,
        z.string().trim().max(100, 'Use 100 characters or fewer.').optional(),
    ),
    status: z.preprocess(
        emptyToUndefined,
        z.enum(ADMIN_STATUS_FILTERS, 'Choose a valid status.').optional(),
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

export type AdminListQueryInput = z.infer<typeof AdminListQuery>;
