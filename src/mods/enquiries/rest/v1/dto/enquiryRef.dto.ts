import { z } from 'zod';

// HHE-YYMMDD-NNNN (4 digits or more). Anything else cannot name an enquiry, and the route
// answers 404 (not 422), as the client mock does for an unknown reference.
export const EnquiryRef = z.string().regex(/^HHE-\d{6}-\d{4,}$/);

export function parseEnquiryRef(value: unknown): string | null {
    const result = EnquiryRef.safeParse(value);
    return result.success ? result.data : null;
}
