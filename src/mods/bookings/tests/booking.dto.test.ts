import { describe, expect, it } from 'vitest';
import { atManila, buildBooking, newId, type BookingDoc } from '../../../tests/fixtures/index.js';
import { buildRefund, buildPayment } from '../../../tests/fixtures/index.js';
import type { BookingRecord } from '../db/booking.types.js';
import {
    toAdminBookingDetail,
    toBookingDetail,
    toBookingListItem,
    type BookingDetailView,
} from '../rest/v1/dto/booking.dto.js';
import { gaLine, vipLine } from '../../holds/tests/holds.helpers.js';

const SECRET = 'K7M2QX';
const record = (overrides: Partial<BookingDoc> = {}): BookingRecord =>
    buildBooking({ qrSecret: SECRET, ...overrides }) as unknown as BookingRecord;

// The keys of present() in the client mock (hollow-hall-client src/mocks/bookings.js)
const CLIENT_KEYS = [
    'ref', 'status', 'event', 'tier', 'qty', 'total', 'items', 'payment', 'name', 'email',
    'createdAt', 'cancelledAt', 'refund', 'cancelUntil', 'cancellable', 'serverNow', 'qrCode',
]; // prettier-ignore
const EXTRA_KEYS = ['currency', 'confirmedAt'];
const CLIENT_EVENT_KEYS = [
    'id', 'title', 'acts', 'startsAt', 'doorsAt', 'venue', 'doorsLabel', 'organiserName',
]; // prettier-ignore
// The flat venue fields of the events API (AGENTS section 4)
const FLAT_VENUE_KEYS = ['venueName', 'venueAddress', 'venueDetail', 'city'];

describe('booking DTOs', () => {
    it('list rows have the client keys except the QR code, and none of the private ids', () => {
        const view = toBookingListItem(record());
        const keys = Object.keys(view);

        expect(keys.sort()).toEqual(
            [...CLIENT_KEYS.filter((k) => k !== 'qrCode'), ...EXTRA_KEYS].sort(),
        );
        expect(Object.keys(view.event).sort()).toEqual(
            [...CLIENT_EVENT_KEYS, ...FLAT_VENUE_KEYS].sort(),
        );
        for (const field of ['userId', 'holdId', 'paymentId', 'qrSecret', 'totalCentavos', '_id']) {
            expect(keys).not.toContain(field);
        }
    });

    it('never puts the secret or the QR text in a list row, even for the owner', () => {
        const row = toBookingListItem(record());
        const text = JSON.stringify(row);

        expect(row).not.toHaveProperty('qrCode');
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('HHB1:');
    });

    it('gives the owner of a confirmed booking the QR text HHB1:<ref>.<qrSecret>', () => {
        const booking = record();
        const view = toBookingDetail(booking, booking.userId);

        expect(view.qrCode).toBe(`HHB1:${booking.ref}.${SECRET}`);
        expect(Object.keys(view).sort()).toEqual([...CLIENT_KEYS, ...EXTRA_KEYS].sort());
        expect(view).not.toHaveProperty('qrSecret');
    });

    it('gives nobody else the QR text: another viewer, a pending, failed or cancelled booking', () => {
        const booking = record();
        expect(toBookingDetail(booking, newId())).not.toHaveProperty('qrCode');
        expect(toBookingDetail(booking, undefined)).not.toHaveProperty('qrCode');
        for (const status of ['pending', 'failed'] as const) {
            const other = record({ status });
            expect(toBookingDetail(other, other.userId)).not.toHaveProperty('qrCode');
        }
        const cancelled = record({ status: 'cancelled' });
        expect(JSON.stringify(toBookingDetail(cancelled, cancelled.userId))).not.toContain(SECRET);
    });

    it('has no QR text when the record was read without its secret', () => {
        const { qrSecret: _secret, ...withoutSecret } = buildBooking({ qrSecret: SECRET });
        const view: BookingDetailView = toBookingDetail(
            withoutSecret as unknown as BookingRecord,
            withoutSecret.userId,
        );
        expect(view).not.toHaveProperty('qrCode');
    });

    it('returns pesos, a flat venue, the first line as `tier`, and every line in `items`', () => {
        const items = [
            { ...gaLine(2), type: 'ga' as const },
            { ...vipLine(1), type: 'vip' as const },
        ];
        const view = toBookingListItem(record({ items, qty: 3, totalCentavos: 750_000 }));

        expect(view.total).toBe(7500);
        expect(view.qty).toBe(3);
        expect(view.tier).toEqual({
            id: 'ga',
            name: 'General Admission',
            vip: false,
            inclusions: [],
        });
        expect(view.items).toEqual([
            { tierId: 'ga', name: 'General Admission', type: 'ga', qty: 2, unitPrice: 1500, lineTotal: 3000, inclusions: [] },
            { tierId: 'vip', name: 'VIP', type: 'vip', qty: 1, unitPrice: 4500, lineTotal: 4500, inclusions: ['Lounge access', 'Meet and greet'] },
        ]); // prettier-ignore
        expect(view.event.venue).toBe('SMDC Festival Grounds, Parañaque');
        expect(view.event.city).toBe('Parañaque');
        expect(view.event.venueName).toBeNull();
        expect(view.payment.method).toBe('GCash');
        expect(view.refund).toBeNull();

        const vipFirst = toBookingListItem(
            record({ items: [items[1] as (typeof items)[number]], qty: 1, totalCentavos: 450_000 }),
        );
        expect(vipFirst.tier.vip).toBe(true);
    });

    it('shows a refund in pesos and never its provider details', () => {
        const payment = buildPayment({ status: 'succeeded' });
        const refund = {
            ...buildRefund(payment, { status: 'failed', attempts: 2 }),
            providerRefundId: 'rfnd_secret_1',
            idempotencyKey: 'key-secret',
        };
        const view = toBookingListItem(record({ status: 'cancelled', refund }));

        expect(view.refund).toEqual({
            status: 'failed',
            amount: 3000,
            reason: 'buyer_cancel',
            updatedAt: refund.updatedAt,
            attempts: 2,
        });
        const text = JSON.stringify(view);
        for (const hidden of ['rfnd_secret_1', 'key-secret', String(payment._id)]) {
            expect(text).not.toContain(hidden);
        }
    });

    it('works the cancel window out on the server: 24 hours before the start', () => {
        const startsAt = atManila('2026-12-20T20:00');
        const booking = record({ event: { ...buildBooking().event, startsAt } });
        const cutoff = atManila('2026-12-19T20:00');

        const open = toBookingListItem(booking, new Date(cutoff.getTime() - 1));
        expect(open.cancelUntil).toBe(cutoff.toISOString());
        expect(open.cancellable).toBe(true);
        expect(toBookingListItem(booking, cutoff).cancellable).toBe(false);
        expect(toBookingListItem(booking, new Date(cutoff.getTime() + 1)).serverNow).toBe(
            new Date(cutoff.getTime() + 1).toISOString(),
        );
        // only a confirmed booking can be cancelled
        const pending = record({ status: 'pending', event: { ...buildBooking().event, startsAt } });
        expect(toBookingListItem(pending, new Date(cutoff.getTime() - 1)).cancellable).toBe(false);
    });

    it('an administrator view never has the QR code or the secret, whatever the booking', () => {
        const booking = record();
        const view = toAdminBookingDetail(booking);
        const text = JSON.stringify(view);

        expect(view).not.toHaveProperty('qrCode');
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('HHB1:');
        expect(view.ref).toBe(booking.ref);
        expect(view.items[0]?.lineTotal).toBe(3000);
    });

    it('works a line total out of whole centavos, so a fraction of a peso keeps its centavos', () => {
        const items = [{ ...gaLine(3), type: 'ga' as const, unitPriceCentavos: 12_345 }];
        const view = toBookingListItem(record({ items, qty: 3, totalCentavos: 37_035 }));

        expect(view.items[0]).toMatchObject({ unitPrice: 123.45, lineTotal: 370.35, qty: 3 });
        expect(view.total).toBe(370.35);
    });
});
