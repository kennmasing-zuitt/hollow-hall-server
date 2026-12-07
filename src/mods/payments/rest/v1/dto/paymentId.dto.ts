import { z } from 'zod';

// A stored id is a 24-character hex ObjectId. Anything else cannot name a hold or a payment: the
// route answers 404 (not 422), the same as one that does not exist.
const ObjectIdText = z.string().regex(/^[0-9a-fA-F]{24}$/);

export function parseObjectId(value: unknown): string | null {
    const result = ObjectIdText.safeParse(value);
    return result.success ? result.data : null;
}
