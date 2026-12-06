import { z } from 'zod';
import { PhMobile } from '../../../../users/db/mobile.js';
import { COMPANY_MAX, NOTES_MAX, OCCASIONS } from '../../../db/enquiry.model.js';

const TOO_LONG = (max: number): string => `Use ${max} characters or fewer.`;

// A whole number sent as a number or as digits ("4"); anything else is left for the number rule
const wholeNumber = (value: unknown): unknown =>
    typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;

// Text that may be blank: trimmed, and a blank value is "not given"
const optionalText = (max: number) =>
    z
        .string('Use text.')
        .trim()
        .max(max, TOO_LONG(max))
        .transform((value) => (value === '' ? undefined : value))
        .nullish()
        .transform((value) => value ?? undefined);

// What the client sends (src/services/enquiries.js). The buyer's name, e-mail and id are not in
// this list: they come from the session, and any such field in the body is dropped. The upper
// limit of the party size is the tier's `maxParty` (the service checks it); 100 here only stops
// absurd numbers. `eventId` is checked as an id by the controller (a bad id is 404, not 422).
export const EnquiryInput = z.object({
    eventId: z.string('Choose an event.').trim().min(1, 'Choose an event.'),
    tierId: z.string('Choose a ticket type.').trim().min(1, 'Choose a ticket type.').max(40),
    partySize: z.preprocess(
        wholeNumber,
        z
            .number('Choose the number of guests.')
            .int('Choose a whole number of guests.')
            .min(1, 'Choose at least 1 guest.')
            .max(100, 'Choose fewer guests.'),
    ),
    occasion: z.enum(OCCASIONS, 'Choose who the box is for.'),
    company: optionalText(COMPANY_MAX),
    mobile: z
        .string('Enter a mobile number so we can reach you.')
        .trim()
        .min(1, 'Enter a mobile number so we can reach you.')
        .pipe(PhMobile),
    notes: optionalText(NOTES_MAX),
    newsOptIn: z
        .boolean('Use true or false.')
        .nullish()
        .transform((value) => value ?? false),
});

// A stored id is a 24-character hex ObjectId. Anything else cannot name an event.
export const isEventId = (value: string): boolean => /^[0-9a-fA-F]{24}$/.test(value);

export type EnquiryInputBody = z.infer<typeof EnquiryInput>;
