import { z } from 'zod';
import { dayFromIso } from '../../../service/time/manila.js';

const TOO_LONG = (max: number): string => `Use ${max} characters or fewer.`;

// The client sends every filter, empty when unused: an empty text means "not set".
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const Text = (max: number) =>
    z.preprocess(emptyToUndefined, z.string().trim().max(max, TOO_LONG(max)).optional());

// Unknown keys (the client also sends `area`) are dropped, as the client's mock does.
export const SearchQuery = z.object({
    q: Text(100),
    when: z.preprocess(
        emptyToUndefined,
        z
            .enum(['any', 'today', 'week', 'month', 'date'], 'Choose a valid time filter.')
            .default('any'),
    ),
    date: z.preprocess(
        emptyToUndefined,
        z
            .string('Enter a date as YYYY-MM-DD.')
            .refine((value) => dayFromIso(value) !== null, 'Enter a real date as YYYY-MM-DD.')
            .optional(),
    ),
    venue: Text(120),
    price: z.preprocess(
        emptyToUndefined,
        z
            .enum(['free', 'under-1000', '1000-3000', '3000-plus'], 'Choose a valid price.')
            .optional(),
    ),
    category: Text(60),
    sort: z.preprocess(
        emptyToUndefined,
        z.enum(['soonest', 'latest', 'price'], 'Choose a valid sort.').default('soonest'),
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

export type SearchQueryInput = z.infer<typeof SearchQuery>;
