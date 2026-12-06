import { allocateRef } from '../../../core/db/counters/allocateRef.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import {
    ConflictError,
    UnauthorizedError,
    ValidationError,
} from '../../../shared/errors/AppError.js';
import { eventsService } from '../../events/service/index.js';
import { usersService } from '../../users/service/index.js';
import type { EnquiryRecord, Occasion } from '../db/enquiry.types.js';
import { enquiriesRepository } from '../db/repository/index.js';
import { DEFAULT_MAX_PARTY, NOT_BY_ENQUIRY } from './constants.js';

export interface EnquiryInputData {
    eventId: string;
    tierId: string;
    partySize: number;
    occasion: Occasion;
    // The stored mobile form (+639XXXXXXXXX): the DTO normalised it
    mobile: string;
    company?: string;
    notes?: string;
    newsOptIn: boolean;
}

// Records a request about an enquiry tier. It reads the event and writes one enquiry, and nothing
// else: no stock, hold, booking or payment is touched. The buyer's name and e-mail come from the
// signed-in user, never from the request. The reference is made in the same transaction as the
// insert, so an insert that fails gives the number back.
export const createEnquiry = async (
    input: EnquiryInputData,
    userId: string,
    now: Date = new Date(),
): Promise<EnquiryRecord> => {
    const event = await eventsService.getPublicEvent(input.eventId);

    const tier = event.tiers.find((t) => t.id === input.tierId);
    if (!tier || tier.type !== 'enquire') throw new ConflictError(NOT_BY_ENQUIRY);
    // TODO(EBS-68): the contract has no separate message for a cancelled or started event, so it
    // answers with the same 409 text. Kenneth decides whether it gets its own.
    if (eventsService.tierAvailability(tier, event, now) !== 'on_request') {
        throw new ConflictError(NOT_BY_ENQUIRY);
    }

    const maxParty = tier.maxParty ?? DEFAULT_MAX_PARTY;
    if (input.partySize > maxParty) {
        throw new ValidationError({ partySize: `Choose between 1 and ${maxParty} guests.` });
    }

    const user = await usersService.findById(userId);
    if (!user) throw new UnauthorizedError();
    const buyer = { name: usersService.fullName(user), email: user.email.toLowerCase() };

    return withTransaction(async (session) => {
        const ref = await allocateRef('HHE', session, now);
        return enquiriesRepository.insertEnquiry(
            {
                ref,
                eventId: event._id,
                tierId: tier.id,
                tierName: tier.name,
                userId: user._id,
                ...buyer,
                mobile: input.mobile,
                partySize: input.partySize,
                occasion: input.occasion,
                company: input.company,
                notes: input.notes,
                newsOptIn: input.newsOptIn,
            },
            session,
        );
    });
};
