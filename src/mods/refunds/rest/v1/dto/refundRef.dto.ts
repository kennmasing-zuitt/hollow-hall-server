import { z } from 'zod';

// HHB-YYMMDD-NNNN (4 digits or more). Anything else cannot name a booking, and the route answers
// 404 (not 422), as the client mock does for an unknown reference.
export const RefundRef = z.string().regex(/^HHB-\d{6}-\d{4,}$/);

export function parseRefundRef(value: unknown): string | null {
    const result = RefundRef.safeParse(value);
    return result.success ? result.data : null;
}
