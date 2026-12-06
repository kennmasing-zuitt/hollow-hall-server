import type { ClientSession, Types } from 'mongoose';
import { NotFoundError } from '../../../shared/errors/AppError.js';
import { eventsRepository } from '../db/repository/index.js';

export interface VenueSnapshot {
    label: string;
    name?: string;
    address?: string;
    detail?: string;
    city: string;
}

// The event as a booking freezes it (ERD v7 `bookings.event`): later edits to the event never
// change a booking.
export interface EventSnapshot {
    id: Types.ObjectId;
    title: string;
    acts: string[];
    startsAt: Date;
    doorsAt?: Date;
    doorsLabel?: string;
    organiserName?: string;
    venue: VenueSnapshot;
}

export interface BookingSnapshot {
    event: EventSnapshot;
    // tier id -> the type a booking line stores (an enquiry tier cannot be held or sold)
    tierTypes: Map<string, 'ga' | 'vip'>;
}

const defined = <T extends Record<string, unknown>>(value: T): T =>
    Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

// Reads the event inside the caller's transaction, so the snapshot and the booking agree.
export async function bookingSnapshot(
    eventId: unknown,
    session: ClientSession,
): Promise<BookingSnapshot> {
    const event = await eventsRepository.findById(String(eventId), session);
    if (!event) throw new NotFoundError('Event not found.');

    const tierTypes = new Map<string, 'ga' | 'vip'>();
    for (const tier of event.tiers) {
        if (tier.type === 'ga' || tier.type === 'vip') tierTypes.set(tier.id, tier.type);
    }
    return {
        event: defined({
            id: event._id,
            title: event.title,
            acts: [...(event.acts ?? [])],
            startsAt: event.startsAt,
            doorsAt: event.gatesAt ?? undefined,
            doorsLabel: event.doorsLabel ?? undefined,
            organiserName: event.organiserName ?? undefined,
            venue: defined({
                label: event.venue.label ?? '',
                name: event.venue.name ?? undefined,
                address: event.venue.address ?? undefined,
                detail: event.venue.detail ?? undefined,
                city: event.venue.city ?? '',
            }),
        }),
        tierTypes,
    };
}
