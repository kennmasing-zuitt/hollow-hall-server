import { z } from 'zod';
import type { Types } from 'mongoose';

const name = z.string().trim().min(1, 'Required.').max(50, 'Use 50 characters or fewer.');

export const ExampleIdParams = z.object({
    id: z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid ID.'),
});

export const ExampleInput = z.object({
    firstName: name,
    lastName: name,
});

// Any subset of the fields, but not an empty body.
export const ExampleUpdateInput = ExampleInput.partial().refine(
    (data) => Object.keys(data).length > 0,
    { message: 'Send at least one field to change.' },
);

export type ExampleIdParams = z.infer<typeof ExampleIdParams>;
export type ExampleInput = z.infer<typeof ExampleInput>;
export type ExampleUpdateInput = z.infer<typeof ExampleUpdateInput>;

// Public shape: never return a raw document.
export type ExampleDto = { id: string; firstName: string; lastName: string };

export const toExampleDto = (doc: {
    _id: Types.ObjectId;
    firstName: string;
    lastName: string;
}): ExampleDto => ({
    id: doc._id.toString(),
    firstName: doc.firstName,
    lastName: doc.lastName,
});
