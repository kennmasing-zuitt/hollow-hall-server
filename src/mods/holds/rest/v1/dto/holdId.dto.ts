import { z } from 'zod';

// A stored id is a 24-character hex ObjectId. Anything else cannot name a hold: the route answers
// 404 (not 422), the same as a hold that does not exist.
const HoldId = z.string().regex(/^[0-9a-fA-F]{24}$/);

export function parseHoldId(value: unknown): string | null {
    const result = HoldId.safeParse(value);
    return result.success ? result.data : null;
}
