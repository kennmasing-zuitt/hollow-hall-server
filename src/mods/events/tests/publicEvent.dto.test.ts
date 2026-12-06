import { describe, expect, it } from 'vitest';
import { atManila, buildEvent, buildTier, type TierDoc } from '../../../tests/fixtures/index.js';
import type { EventRecord } from '../db/event.types.js';
import { toPublicEvent } from '../rest/v1/dto/publicEvent.dto.js';

const NOW = atManila('2026-12-06T10:00');
const STARTS = atManila('2026-12-20T20:00');
// Overrides come after buildEvent's checks, so a broken tier (remaining below 0) can be built on purpose
const asRecord = (overrides = {}): EventRecord =>
    ({ ...buildEvent({ startsAt: STARTS }), ...overrides }) as unknown as EventRecord;

const enquireTier = (): TierDoc => ({
    id: 'skybox',
    name: 'Skybox',
    type: 'enquire',
    priceCentavos: null,
    quantity: null,
    sold: 0,
    remaining: null,
    sortOrder: 3,
    inclusions: [],
});

describe('toPublicEvent', () => {
    it('flattens the venue, renames gatesAt to doorsAt, sends pesos and ISO instants', () => {
        const dto = toPublicEvent(asRecord({ category: 'P-Pop', photoId: 'sb19' }), NOW);

        expect(dto).toMatchObject({
            title: 'Hollow Hall Live',
            acts: ['The Hollows'],
            venue: 'SMDC Festival Grounds, Parañaque',
            venueName: 'SMDC Festival Grounds',
            venueAddress: 'Parañaque City',
            venueDetail: 'Shuttle from the mall',
            city: 'Parañaque',
            category: 'P-Pop',
            photoId: 'sb19',
            startsAt: STARTS.toISOString(),
            doorsAt: new Date(STARTS.getTime() - 2 * 3_600_000).toISOString(),
            status: 'scheduled',
        });
        expect(dto.tiers[0]).toMatchObject({ id: 'ga', type: 'ga', vip: false, price: 1500 });
    });

    it('shows an enquiry tier as a VIP tier on request with no price', () => {
        const dto = toPublicEvent(asRecord({ tiers: [buildTier(), enquireTier()] }), NOW);
        const skybox = dto.tiers.find((t) => t.id === 'skybox');

        expect(skybox).toMatchObject({
            type: 'vip',
            vip: true,
            onRequest: true,
            price: null,
            remaining: null,
            soldOut: false,
        });
    });

    it('never sends private or storage-only fields', () => {
        const dto = toPublicEvent(
            asRecord({ tiers: [buildTier({ quantity: 50, sold: 20, boxes: 10, booked: 4 })] }),
            NOW,
        );
        const text = JSON.stringify(dto);

        for (const key of [
            'quantity',
            '"sold"',
            'booked',
            'visibility',
            'goLive',
            'createdAt',
            'updatedAt',
            '_id',
            'priceCentavos',
            'gatesAt',
            'goodToKnow',
        ]) {
            expect(text).not.toContain(key);
        }
        expect(dto.status).not.toBe('on_sale');
        expect(dto.tiers[0]).toMatchObject({ boxesTotal: 10, boxesLeft: 6 });
    });

    it('passes the admin waitlist flag through as a boolean, false by default', () => {
        const dto = toPublicEvent(
            asRecord({
                tiers: [
                    buildTier({ id: 'a', waitlist: true }),
                    buildTier({ id: 'b', sortOrder: 2 }),
                ],
            }),
            NOW,
        );
        expect(dto.tiers.map((t) => t.waitlist)).toEqual([true, false]);
    });

    it('keeps remaining inside 0..quantity and soldOut true only at 0', () => {
        const dto = toPublicEvent(
            asRecord({
                tiers: [
                    { ...buildTier({ id: 'low' }), remaining: -3 },
                    { ...buildTier({ id: 'high', quantity: 10, sortOrder: 2 }), remaining: 99 },
                    buildTier({ id: 'some', quantity: 10, sold: 4, sortOrder: 3 }),
                ],
            }),
            NOW,
        );
        const byId = Object.fromEntries(dto.tiers.map((t) => [t.id, t]));

        expect(byId.low).toMatchObject({ remaining: 0, soldOut: true });
        expect(byId.high).toMatchObject({ remaining: 10, soldOut: false });
        expect(byId.some).toMatchObject({ remaining: 6, soldOut: false });
    });

    it('soldOut for the event needs every purchasable tier sold out; enquiry tiers do not count', () => {
        const sold = (id: string, sortOrder: number) =>
            buildTier({ id, quantity: 5, sold: 5, sortOrder });
        expect(
            toPublicEvent(asRecord({ tiers: [sold('a', 1), sold('b', 2), enquireTier()] }), NOW)
                .soldOut,
        ).toBe(true);
        expect(
            toPublicEvent(
                asRecord({ tiers: [sold('a', 1), buildTier({ id: 'b', sortOrder: 2 })] }),
                NOW,
            ).soldOut,
        ).toBe(false);
        expect(toPublicEvent(asRecord({ tiers: [enquireTier()] }), NOW).soldOut).toBe(false);
    });

    it('sorts tiers by sortOrder', () => {
        const dto = toPublicEvent(
            asRecord({
                tiers: [
                    buildTier({ id: 'vip', type: 'vip', sortOrder: 2 }),
                    buildTier({ id: 'ga', sortOrder: 1 }),
                ],
            }),
            NOW,
        );
        expect(dto.tiers.map((t) => t.id)).toEqual(['ga', 'vip']);
    });

    it('computes status: scheduled, past (started) and cancelled (also when past)', () => {
        expect(toPublicEvent(asRecord(), NOW).status).toBe('scheduled');
        expect(
            toPublicEvent(asRecord({ startsAt: atManila('2026-12-05T20:00') }), NOW).status,
        ).toBe('past');
        expect(toPublicEvent(asRecord({ status: 'cancelled' }), NOW).status).toBe('cancelled');
        expect(
            toPublicEvent(
                asRecord({ status: 'cancelled', startsAt: atManila('2026-12-05T20:00') }),
                NOW,
            ).status,
        ).toBe('cancelled');
    });

    it('pick is true only for a stored pick that is still eligible', () => {
        expect(toPublicEvent(asRecord({ pick: true }), NOW).pick).toBe(true);
        expect(toPublicEvent(asRecord({ pick: false }), NOW).pick).toBe(false);
        expect(toPublicEvent(asRecord({ pick: true, status: 'cancelled' }), NOW).pick).toBe(false);
        expect(toPublicEvent(asRecord({ pick: true, visibility: 'unlisted' }), NOW).pick).toBe(
            false,
        );
        expect(
            toPublicEvent(asRecord({ pick: true, startsAt: atManila('2026-12-05T20:00') }), NOW)
                .pick,
        ).toBe(false);
    });
});
