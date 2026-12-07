import type { Types } from 'mongoose';
import { NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import type { BookingRecord, BookingStatus, BookingWithSecret } from '../db/booking.types.js';
import { bookingsRepository, type AdminBookingFilter } from '../db/repository/index.js';
import { dateRange, type DateFilter } from './dateRange.js';

// The customer's history: a booking that was never confirmed (pending, failed) is not history.
// A pending booking can still be opened by its reference (`getMine`).
const HISTORY_STATUSES: readonly BookingStatus[] = ['confirmed', 'cancelled'];

// The admin Bookings page shows 12 rows, like the other admin lists
export const ADMIN_BOOKINGS_PAGE_SIZE = 12;

// The most bookings one export may hold. TODO(EBS-64): Kenneth confirms the bound.
export const EXPORT_MAX_BOOKINGS = 10_000;

const notFound = (): NotFoundError => new NotFoundError('Booking not found.');
const totalPagesOf = (total: number, pageSize: number): number =>
    Math.max(1, Math.ceil(total / pageSize));

export interface BookingsPage {
    items: BookingRecord[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
}

// One page of the user's confirmed and cancelled bookings, newest first
export async function listMine(
    userId: Types.ObjectId | string,
    { page, limit }: { page: number; limit: number },
): Promise<BookingsPage> {
    const [items, total] = await Promise.all([
        bookingsRepository.listOwned(userId, {
            skip: (page - 1) * limit,
            limit,
            statuses: HISTORY_STATUSES,
        }),
        bookingsRepository.countOwned(userId, HISTORY_STATUSES),
    ]);
    return { items, page, pageSize: limit, total, totalPages: totalPagesOf(total, limit) };
}

// The owner's booking in any status. The owner is part of the query, so another user's booking
// is the same 404 as one that does not exist. The only read that carries `qrSecret`.
export async function getMine(
    ref: string,
    userId: Types.ObjectId | string,
): Promise<BookingWithSecret> {
    const booking = await bookingsRepository.findOwnedByRefWithSecret(ref, userId);
    if (!booking) throw notFound();
    return booking;
}

export interface AdminFilterInput {
    event?: string | undefined;
    status?: BookingStatus | undefined;
    date: DateFilter;
}

function filterOf(input: AdminFilterInput, now: Date): AdminBookingFilter {
    const range = dateRange(input.date, now);
    return {
        ...(input.event ? { eventId: input.event } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(range ?? {}),
    };
}

export interface AdminBookingsPage extends BookingsPage {
    // Every event that has a booking, and every booking ever made: real reads, whatever the filters say
    events: { id: string; title: string }[];
    allTotal: number;
}

// One page of every customer's bookings. A page past the end gives the last page, as the refunds
// page does.
export async function listAdmin(
    input: AdminFilterInput & { page: number },
    now: Date = new Date(),
): Promise<AdminBookingsPage> {
    const filter = filterOf(input, now);
    const pageSize = ADMIN_BOOKINGS_PAGE_SIZE;
    const [total, events, allTotal] = await Promise.all([
        bookingsRepository.countAdmin(filter),
        bookingsRepository.distinctEvents(),
        bookingsRepository.countAllBookings(),
    ]);
    const totalPages = totalPagesOf(total, pageSize);
    const page = Math.min(input.page, totalPages);
    const items = await bookingsRepository.listAdmin(filter, {
        skip: (page - 1) * pageSize,
        limit: pageSize,
    });
    return { items, page, pageSize, total, totalPages, events, allTotal };
}

export async function getAdmin(ref: string): Promise<BookingRecord> {
    const booking = await bookingsRepository.findByRef(ref);
    if (!booking) throw notFound();
    return booking;
}

export interface BookingExport {
    rows: AsyncIterable<BookingRecord> & { close(): Promise<void> };
    total: number;
}

// The whole set the list filters match, as a cursor (never a page, never all in memory). A set
// above `max` is refused before anything is sent, so the client gets a normal 422 and not half a file.
export async function exportAdmin(
    input: AdminFilterInput,
    max: number = EXPORT_MAX_BOOKINGS,
    now: Date = new Date(),
): Promise<BookingExport> {
    const filter = filterOf(input, now);
    const total = await bookingsRepository.countAdmin(filter);
    if (total > max) {
        const message = 'Too many bookings to export. Narrow the filters.';
        throw new ValidationError({ _: message }, message);
    }
    return { rows: bookingsRepository.cursorAdmin(filter), total };
}
