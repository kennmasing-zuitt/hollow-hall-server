import { describe, expect, it } from 'vitest';
import { buildHold } from '../../../tests/fixtures/index.js';
import type { HoldRecord } from '../db/hold.types.js';
import { holdStatusAt, toHoldView } from '../rest/v1/dto/hold.dto.js';
import { gaLine, vipLine } from './holds.helpers.js';

const record = (overrides: Parameters<typeof buildHold>[0] = {}): HoldRecord =>
    buildHold(overrides) as unknown as HoldRecord;

// The keys of present() in the client mock (hollow-hall-client src/mocks/holds.js)
const CLIENT_KEYS = [
    'id', 'eventId', 'status', 'expiresAt', 'holdMinutes', 'event', 'purchaser', 'items', 'qty',
    'total', 'lines', 'tierId', 'tier', 'serverNow',
]; // prettier-ignore
// Not stored on the hold, so the route adds them (EBS-61): the live event and the first tier
const ROUTE_KEYS = ['tierId', 'tier'];
const EXTRA_KEYS = ['currency', 'createdAt'];

describe('toHoldView', () => {
    it('has the client keys, less the route-time ones, and never the owner', () => {
        const view = toHoldView(record());
        const keys = Object.keys(view);

        expect(keys).not.toContain('userId');
        expect(keys).not.toContain('totalCentavos');
        expect(keys.sort()).toEqual(
            [...CLIENT_KEYS.filter((k) => !ROUTE_KEYS.includes(k)), ...EXTRA_KEYS].sort(),
        );
    });

    it('returns pesos and string ids', () => {
        const hold = record({ items: [gaLine(2), vipLine(1)] });
        const view = toHoldView(hold);

        expect(view.id).toBe(String(hold._id));
        expect(view.eventId).toBe(String(hold.eventId));
        expect(view.total).toBe(7500);
        expect(view.qty).toBe(3);
        expect(view.items[0]).toMatchObject({ tierId: 'ga', qty: 2, unitPrice: 1500 });
        expect(view.lines).toEqual([
            { label: '2 × General Admission', amount: 3000 },
            { label: '1 × VIP', amount: 4500 },
            { label: 'Delivery · e-ticket', amount: 0 },
        ]);
        expect(view.event.venue).toBe('SMDC Festival Grounds, Parañaque');
    });

    it('works the line amounts out in centavos', () => {
        const hold = record({
            items: [{ ...gaLine(3), unitPriceCentavos: 1010 }],
        });
        expect(toHoldView(hold).lines[0]?.amount).toBe(30.3);
    });

    it('reads as expired once the deadline has passed, even before the timer ran', () => {
        const hold = record({ expiresAt: new Date('2026-12-06T10:00:00Z') });
        const before = new Date('2026-12-06T09:59:59Z');
        const at = new Date('2026-12-06T10:00:00Z');

        expect(toHoldView(hold, before).status).toBe('active');
        expect(toHoldView(hold, at).status).toBe('expired');
        expect(toHoldView(hold, at).serverNow).toBe(at.toISOString());
    });

    it('never shows a paid, released or already expired hold as anything else', () => {
        const late = new Date(Date.now() + 90 * 60_000);
        expect(holdStatusAt(record({ status: 'paid' }), late)).toBe('paid');
        expect(holdStatusAt(record({ status: 'released' }), late)).toBe('released');
        expect(holdStatusAt(record({ status: 'expired' }), late)).toBe('expired');
    });
});
