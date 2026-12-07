import { describe, expect, it } from 'vitest';
import { atManila, buildEvent, buildTier } from '../../../tests/fixtures/index.js';
import type { EventRecord } from '../db/event.types.js';
import { toAdminEvent } from '../rest/v1/dto/admin/adminEvent.dto.js';
import { EventPatch } from '../rest/v1/dto/admin/eventPatch.dto.js';

const NOW = atManila('2026-12-06T10:00');
const record = (overrides: Parameters<typeof buildEvent>[0] = {}): EventRecord =>
    buildEvent({ startsAt: atManila('2026-12-20T20:00'), ...overrides }) as unknown as EventRecord;

describe('toAdminEvent', () => {
    it('maps the embedded venue to the five flat client fields, with no `venue` object', () => {
        const dto = toAdminEvent(record(), NOW);
        expect(dto).toMatchObject({
            venue: 'SMDC Festival Grounds, Parañaque',
            venueName: 'SMDC Festival Grounds',
            venueAddress: 'Parañaque City',
            venueDetail: 'Shuttle from the mall',
            city: 'Parañaque',
        });
        expect(typeof dto.venue).toBe('string');
    });

    it('sends pesos, never centavos, and works out capacity and sold; gross is the booked total', () => {
        const dto = toAdminEvent(
            record({
                tiers: [
                    buildTier({ id: 'ga', priceCentavos: 150_050, quantity: 100, sold: 10 }),
                    buildTier({
                        id: 'vip',
                        priceCentavos: 500_000,
                        quantity: 20,
                        sold: 2,
                        sortOrder: 2,
                    }),
                    {
                        id: 'box',
                        name: 'Skybox',
                        type: 'enquire',
                        priceCentavos: null,
                        quantity: null,
                        sold: 0,
                        remaining: null,
                        sortOrder: 3,
                        inclusions: [],
                    },
                ],
            }),
            NOW,
            { bookingCount: 3, grossCentavos: 10 * 150_050 + 2 * 500_000 },
        );
        expect(dto.tiers.map((t) => t.price)).toEqual([1500.5, 5000, null]);
        expect(dto).toMatchObject({
            capacity: 120,
            sold: 12,
            gross: 10 * 1500.5 + 2 * 5000,
            bookingCount: 3,
        });
        expect(JSON.stringify(dto)).not.toMatch(/priceCentavos|remaining|"_id"/);
    });

    it('derives `past` from an on-sale event that has started; drafts and cancelled keep their status', () => {
        const started = record({ startsAt: atManila('2026-12-01T20:00') });
        expect(toAdminEvent(started, NOW).status).toBe('past');
        expect(toAdminEvent(record(), NOW).status).toBe('on_sale');
        expect(toAdminEvent(record({ status: 'draft' }), NOW).status).toBe('draft');
        expect(toAdminEvent(record({ status: 'cancelled' }), NOW).status).toBe('cancelled');
    });

    it('`pick` is true only for a stored pick that is on sale, listed and not started', () => {
        const pick = (overrides: Parameters<typeof buildEvent>[0]) =>
            toAdminEvent(record({ pick: true, ...overrides }), NOW).pick;
        expect(pick({})).toBe(true);
        expect(pick({ visibility: 'unlisted' })).toBe(false);
        expect(pick({ status: 'draft' })).toBe(false);
        expect(pick({ status: 'cancelled' })).toBe(false);
        expect(pick({ startsAt: atManila('2026-12-01T20:00') })).toBe(false);
        expect(toAdminEvent(record({ pick: false }), NOW).pick).toBe(false);
    });

    it('shows a draft with no title, date or venue as blanks', () => {
        const draft = {
            _id: record()._id,
            status: 'draft',
            visibility: 'public',
            tiers: [],
        } as unknown as EventRecord;
        expect(toAdminEvent(draft, NOW)).toMatchObject({
            title: '',
            startsAt: '',
            gatesAt: '',
            venue: '',
            city: '',
            goLive: 'now',
            salesStartAt: null,
            capacity: 0,
            tiers: [],
        });
    });

    it('gross is not the tier price x sold: an edited price leaves the booked gross as it was', () => {
        const tiers = [buildTier({ id: 'ga', priceCentavos: 999_900, quantity: 100, sold: 10 })];
        const dto = toAdminEvent(record({ tiers }), NOW, {
            bookingCount: 2,
            grossCentavos: 1_500_000,
        });
        expect(dto.gross).toBe(15_000);
        expect(toAdminEvent(record({ tiers }), NOW).gross).toBe(0);
    });

    it('an event that is not cancelled shows refundedCount 0 and refunded false, and a tier enquiries of 0', () => {
        const dto = toAdminEvent(record(), NOW);
        expect(dto).toMatchObject({ bookingCount: 0, refundedCount: 0, refunded: false });
        expect(dto.tiers[0]?.enquiries).toBe(0);
        // refund totals never make an event that is on sale "refunded"
        const onSale = toAdminEvent(record(), NOW, undefined, { startedCount: 2, openCount: 0 });
        expect(onSale.refunded).toBe(false);
    });

    it('a cancelled event: refundedCount = refunds started; refunded only with no confirmed booking and no open refund (EBS-67, 4A)', () => {
        const cancelled = record({ status: 'cancelled' });
        const sales = { bookingCount: 0, grossCentavos: 0 };
        // the status flip alone: nothing started, nothing open, nothing confirmed left (no bookings at all)
        expect(toAdminEvent(cancelled, NOW, sales)).toMatchObject({
            refundedCount: 0,
            refunded: true,
        });
        // refunds started but one still pending or failed
        expect(
            toAdminEvent(cancelled, NOW, sales, { startedCount: 3, openCount: 1 }),
        ).toMatchObject({ refundedCount: 3, refunded: false });
        // all confirmed by the provider
        expect(
            toAdminEvent(cancelled, NOW, sales, { startedCount: 3, openCount: 0 }),
        ).toMatchObject({ refundedCount: 3, refunded: true });
        // a booking is still confirmed (the cancel is not finished)
        expect(
            toAdminEvent(
                cancelled,
                NOW,
                { bookingCount: 1, grossCentavos: 150_000 },
                {
                    startedCount: 2,
                    openCount: 0,
                },
            ),
        ).toMatchObject({ refundedCount: 2, refunded: false });
    });
});

describe('EventPatch', () => {
    it('maps the flat venue fields to one venue object, only the ones sent', () => {
        const parsed = EventPatch.parse({ venue: ' Hall ', city: 'Manila', title: 'T' });
        expect(parsed).toEqual({ title: 'T', venue: { label: 'Hall', city: 'Manila' } });
    });

    it('drops fields the client may not set', () => {
        const parsed = EventPatch.parse({
            title: 'T',
            status: 'on_sale',
            sold: 5,
            capacity: 9,
            tiers: [
                {
                    name: 'GA',
                    type: 'ga',
                    price: 10.5,
                    quantity: 3,
                    sold: 9,
                    remaining: 9,
                    booked: 4,
                },
            ],
        });
        expect(parsed).toEqual({
            title: 'T',
            tiers: [{ name: 'GA', type: 'ga', quantity: 3, priceCentavos: 1050 }],
        });
    });
});
