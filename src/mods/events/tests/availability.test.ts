import { describe, expect, it } from 'vitest';
import { atManila, buildEvent, buildTier } from '../../../tests/fixtures/index.js';
import type { EventRecord } from '../db/event.types.js';
import { isTierSoldOut, tierAvailability } from '../service/availability.js';

const NOW = atManila('2026-12-06T10:00');
const event = (overrides = {}) =>
    buildEvent({ startsAt: atManila('2026-12-20T20:00'), ...overrides }) as unknown as EventRecord;
const tier = (overrides = {}) => buildTier(overrides) as unknown as EventRecord['tiers'][number];

describe('tierAvailability', () => {
    it('on_sale: a tier with stock and no window', () => {
        expect(tierAvailability(tier(), event(), NOW)).toBe('on_sale');
    });

    it('sold_out: nothing remaining', () => {
        const soldOut = tier({ quantity: 10, sold: 10 });
        expect(tierAvailability(soldOut, event(), NOW)).toBe('sold_out');
        expect(isTierSoldOut(soldOut)).toBe(true);
    });

    it('not_yet and ended follow the sales window with the server clock', () => {
        const window = tier({
            salesStartAt: atManila('2026-12-07T09:00'),
            salesEndAt: atManila('2026-12-10T09:00'),
        });
        expect(tierAvailability(window, event(), NOW)).toBe('not_yet');
        expect(tierAvailability(window, event(), atManila('2026-12-07T09:00'))).toBe('on_sale');
        expect(tierAvailability(window, event(), atManila('2026-12-10T08:59'))).toBe('on_sale');
        expect(tierAvailability(window, event(), atManila('2026-12-10T09:00'))).toBe('ended');
    });

    it('on_request: an enquiry tier is never bought online and never sold out', () => {
        const enquire = tier({
            type: 'enquire',
            priceCentavos: null,
            quantity: null,
            remaining: null,
        });
        expect(tierAvailability(enquire, event(), NOW)).toBe('on_request');
        expect(isTierSoldOut(enquire)).toBe(false);
    });

    it('event_closed: a cancelled or started event wins over every tier rule', () => {
        const cancelled = event({ status: 'cancelled' });
        const started = event({ startsAt: atManila('2026-12-06T09:59') });
        for (const closed of [cancelled, started]) {
            expect(tierAvailability(tier(), closed, NOW)).toBe('event_closed');
            expect(tierAvailability(tier({ quantity: 5, sold: 5 }), closed, NOW)).toBe(
                'event_closed',
            );
        }
        // a draft is not for sale either
        expect(tierAvailability(tier(), event({ status: 'draft' }), NOW)).toBe('event_closed');
    });
});
