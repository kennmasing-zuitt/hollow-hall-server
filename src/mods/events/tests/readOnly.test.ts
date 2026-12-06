import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { atManila } from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { get, insertListed } from './events.helpers.js';

// Statechart rules 1 and 2 (stock is conserved, never oversold): this ticket only reads.
describe('the public event routes never write', () => {
    it('leave every event document exactly as it was', async () => {
        const open = await insertListed('Open', {
            startsAt: atManila('2027-01-20T20:00'),
            pick: true,
        });
        await insertListed('Draft', { status: 'draft' });
        await insertListed('Hidden', { visibility: 'unlisted' });
        const events = mongoose.connection.collection('events');
        const snapshot = async () =>
            JSON.stringify(await events.find({}).sort({ _id: 1 }).toArray());
        const before = await snapshot();
        const collections = (await mongoose.connection.db?.collections())?.length;

        await Promise.all([
            get(EVENTS_URLS.list).expect(200),
            get(EVENTS_URLS.search).expect(200),
            get(`${EVENTS_URLS.search}?q=open&sort=price&page=3`).expect(200),
            get(EVENTS_URLS.pick).expect(200),
            get(EVENTS_URLS.byId(String(open._id))).expect(200),
        ]);

        expect(await snapshot()).toBe(before);
        // no holds, payments or bookings appear either
        for (const name of ['holds', 'payments', 'bookings']) {
            expect(await mongoose.connection.collection(name).countDocuments()).toBe(0);
        }
        expect((await mongoose.connection.db?.collections())?.length).toBe(collections);
    });
});
