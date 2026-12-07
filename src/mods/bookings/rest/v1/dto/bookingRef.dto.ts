import { z } from 'zod';

// HHB-YYMMDD-NNNN (4 digits or more). Anything else cannot name a booking, and the routes answer
// 404 (not 422), so a malformed reference is not told apart from an unknown one.
export const BookingRef = z.string().regex(/^HHB-\d{6}-\d{4,}$/);

export function parseBookingRef(value: unknown): string | null {
    const result = BookingRef.safeParse(value);
    return result.success ? result.data : null;
}
