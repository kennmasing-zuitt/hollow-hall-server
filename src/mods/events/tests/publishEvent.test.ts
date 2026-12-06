import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { newId } from '../../../tests/fixtures/index.js';
import { inDays } from './events.helpers.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    eventOf,
    fullBody,
    stored,
    type EventBody,
} from './admin.helpers.js';

const oid = (id: string) => new mongoose.Types.ObjectId(id);
const tierBody = (overrides: EventBody = {}): EventBody => ({
    name: 'GA',
    type: 'ga',
    price: 100,
    quantity: 10,
    ...overrides,
});

describe('POST /admin/events/:id/publish', () => {
    it('puts a complete draft on sale: 200 { event } and the public routes see it', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(200);
        expect(eventOf(res)).toMatchObject({ id, status: 'on_sale' });
        expect(await stored(id)).toMatchObject({ status: 'on_sale' });

        const publicRead = await admin.get(`/api/v1/events/${id}`).expect(200);
        expect(publicRead.body).toMatchObject({ id, title: 'Verify Night', status: 'scheduled' });
        const list = await admin.get('/api/v1/events').expect(200);
        expect(list.body.map((e: { id: string }) => e.id)).toEqual([id]);
    });

    it('lists every missing thing of an empty draft: 422 { message, problems }', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(String(draft.id))).expect(422);
        expect(res.body.message).toBe('This event is not ready to publish.');
        expect(res.body.problems).toEqual([
            'Add a title.',
            'Add the venue.',
            'Add the city.',
            'Set the start time.',
            'Add at least one ticket tier.',
        ]);
        expect((await stored(String(draft.id)))?.status).toBe('draft');
    });

    it.each([
        ['no tiers', { tiers: [] }, 'Add at least one ticket tier.'],
        ['no title', { title: '' }, 'Add a title.'],
        ['no venue', { venue: '' }, 'Add the venue.'],
        ['no city', { city: '' }, 'Add the city.'],
    ])('does not publish with %s', async (_label, overrides, problem) => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send(overrides)
            .expect(200);
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(String(draft.id))).expect(422);
        expect(res.body.problems).toEqual([problem]);
    });

    it('does not publish when the start time has passed since the draft was saved', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection.collection('events').updateOne(
            { _id: oid(id) },
            {
                $set: {
                    startsAt: new Date(Date.now() - 1000),
                    gatesAt: new Date(Date.now() - 7_200_000),
                },
            },
        );
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(res.body.problems).toEqual(['The start time must be in the future.']);
    });

    it('does not publish when gates open at or after the start, or sales end after the start', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ startsAt: inDays(10).toISOString(), gatesAt: inDays(9).toISOString() }),
        );
        const id = String(draft.id);
        // written straight to the database: the PATCH rules would refuse these
        await mongoose.connection.collection('events').updateOne(
            { _id: oid(id) },
            {
                $set: {
                    gatesAt: inDays(11),
                    'tiers.0.salesStartAt': inDays(5),
                    'tiers.0.salesEndAt': inDays(11),
                },
            },
        );
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(res.body.problems).toEqual([
            'Gates must open before the event starts.',
            'Tier "General admission": sales must end before the event starts.',
        ]);

        await mongoose.connection
            .collection('events')
            .updateOne(
                { _id: oid(id) },
                { $set: { gatesAt: inDays(9), 'tiers.0.salesEndAt': inDays(4) } },
            );
        const backwards = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(backwards.body.problems).toEqual([
            'Tier "General admission": sales must end after they start.',
        ]);
    });

    it('does not publish a tier saved with a quantity of 0 or no price (older data)', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody({ tiers: [tierBody()] }));
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne(
                { _id: oid(id) },
                { $set: { 'tiers.0.quantity': 0, 'tiers.0.priceCentavos': null } },
            );
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(res.body.problems).toEqual([
            'Tier "GA": set a price above 0.',
            'Tier "GA": set a quantity from 1 to 100,000.',
        ]);
    });

    it('does not publish an older event whose category is not in the list', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: oid(id) }, { $set: { category: 'Rock' } });
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(res.body.problems[0]).toContain('Choose one of');
    });

    it('publishing an event that is already on sale is 200 and changes nothing', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(200);
        const before = await stored(id);
        const again = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(200);
        expect(eventOf(again).status).toBe('on_sale');
        expect(await stored(id)).toEqual(before);
    });

    it('answers 409 for a cancelled event and keeps it cancelled', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: oid(id) }, { $set: { status: 'cancelled' } });
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(409);
        expect(res.body).toEqual({ message: 'A cancelled event cannot be published.' });
        expect((await stored(id))?.status).toBe('cancelled');
    });

    it('answers 404 for an unknown or malformed id', async () => {
        const admin = await adminClient();
        for (const id of [String(newId()), 'nope']) {
            const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(404);
            expect(res.body).toEqual({ message: 'Event not found.' });
        }
    });

    it('two publishes at once both answer 200 and the event is on sale once', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        const results = await Promise.all(
            Array.from({ length: 6 }, () => admin.copy().post(ADMIN_EVENTS_URLS.publish(id))),
        );
        expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
        expect((await stored(id))?.status).toBe('on_sale');
    });

    it('does not touch holds, payments, bookings or refunds', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        await admin.post(ADMIN_EVENTS_URLS.publish(String(draft.id))).expect(200);
        for (const name of ['holds', 'payments', 'bookings', 'enquiries', 'counters']) {
            expect(await mongoose.connection.collection(name).countDocuments()).toBe(0);
        }
    });
});
