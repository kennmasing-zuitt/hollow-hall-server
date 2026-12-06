import { z } from 'zod';

// A stored id is a 24-character hex ObjectId. Anything else cannot name an event, and the route
// answers 404 (not 422): the client treats a bad link like a missing event.
export const EventId = z.string().regex(/^[0-9a-fA-F]{24}$/);

export function parseEventId(value: unknown): string | null {
    const result = EventId.safeParse(value);
    return result.success ? result.data : null;
}
