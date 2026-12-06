import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ADMIN_EVENTS_URLS, adminClient } from '../../events/tests/admin.helpers.js';
import { gaLine, insertEventWithHeld, vipLine } from '../../holds/tests/holds.helpers.js';
import { bookingsService } from '../service/index.js';
import { convert } from './bookings.helpers.js';

// AC 8: an admin edit must not change what past sales earned. The admin gross and booking count
// come from the confirmed bookings' frozen totals, not from the tier prices.
const GA_TOTAL = 2 * 150_000;
const VIP_TOTAL = 3 * 450_000;

type AdminTier = { id: string; name: string; type: string; price: number; quantity: number };
type AdminBody = {
    event: { gross: number; bookingCount: number; sold: number; tiers: AdminTier[] };
};

describe('admin event sales from bookings', () => {
    it('a tier price edit after a sale leaves gross and bookingCount unchanged', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2), vipLine(3)]);
        await convert(hold);
        const admin = await adminClient();
        const url = ADMIN_EVENTS_URLS.byId(String(event._id));

        const before = (await admin.get(url).expect(200)).body as AdminBody;
        expect(before.event).toMatchObject({
            gross: (GA_TOTAL + VIP_TOTAL) / 100,
            bookingCount: 1,
            sold: 5,
        });

        const tiers = before.event.tiers.map(({ id, name, type, price, quantity }) => ({
            id,
            name,
            type,
            quantity,
            price: id === 'ga' ? 9_999 : price,
        }));
        const edited = (await admin.patch(url).send({ tiers }).expect(200)).body as AdminBody;
        expect(edited.event.tiers.find((t) => t.id === 'ga')?.price).toBe(9_999);
        expect(edited.event.gross).toBe((GA_TOTAL + VIP_TOTAL) / 100);
        expect(edited.event.bookingCount).toBe(1);

        const again = (await admin.get(url).expect(200)).body as AdminBody;
        expect(again.event.gross).toBe((GA_TOTAL + VIP_TOTAL) / 100);
    });

    it('the list gives each event its own totals, and 0 for an event with no booking', async () => {
        const sold = await insertEventWithHeld([gaLine(2)]);
        const quiet = await insertEventWithHeld([gaLine(1)]);
        await convert(sold.hold);
        const admin = await adminClient();

        const res = await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        const items = (res.body as { items: { id: string; gross: number; bookingCount: number }[] })
            .items;
        expect(items.find((e) => e.id === String(sold.event._id))).toMatchObject({
            gross: GA_TOTAL / 100,
            bookingCount: 1,
        });
        expect(items.find((e) => e.id === String(quiet.event._id))).toMatchObject({
            gross: 0,
            bookingCount: 0,
        });
    });

    it('counts only confirmed bookings', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        const booking = await convert(hold);
        await mongoose.connection
            .collection('bookings')
            .updateOne({ ref: booking.ref }, { $set: { status: 'cancelled' } });

        const totals = await bookingsService.eventTotals([event._id]);
        expect(totals.get(String(event._id))).toBeUndefined();
    });

    it('eventTotals takes ObjectIds or strings, and no ids gives an empty map', async () => {
        const { event, hold } = await insertEventWithHeld([gaLine(2)]);
        await convert(hold);
        const totals = await bookingsService.eventTotals([event._id, String(event._id)]);
        expect(totals.get(String(event._id))).toEqual({
            bookingCount: 1,
            grossCentavos: GA_TOTAL,
        });
        expect(await bookingsService.eventTotals([])).toEqual(new Map());
    });
});
