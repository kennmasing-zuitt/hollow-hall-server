import { describe, expect, it } from 'vitest';
import { newId } from '../../../tests/fixtures/index.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    createPublished,
    eventOf,
    fullBody,
    stored,
} from './admin.helpers.js';
import mongoose from 'mongoose';

describe('PATCH /admin/events/:id', () => {
    it('saves a partial form and leaves a draft a draft', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({ title: 'Half done', city: 'Manila' })
            .expect(200);
        expect(eventOf(res)).toMatchObject({ title: 'Half done', city: 'Manila', status: 'draft' });
        expect(await stored(String(draft.id))).toMatchObject({
            title: 'Half done',
            status: 'draft',
            venue: { city: 'Manila' },
        });
    });

    it('stores the venue embedded (venue.label), with no venueId, and keeps other venue fields on a partial edit', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ venueDetail: 'Gate 5' }).expect(200);

        const doc = await stored(id);
        expect(doc?.venue).toEqual({
            label: 'Hall A, Manila',
            name: 'Hall A',
            address: '1 Main Street',
            detail: 'Gate 5',
            city: 'Manila',
        });
        expect(doc).not.toHaveProperty('venueId');
        expect(doc).not.toHaveProperty('venueName');
    });

    it('ignores fields the client may not set: status, sold, remaining, counts, capacity', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({
                title: 'Honest title',
                status: 'on_sale',
                sold: 999,
                remaining: 5,
                capacity: 1,
                gross: 1,
                bookingCount: 7,
                createdAt: '2000-01-01T00:00:00.000Z',
                _id: String(newId()),
                tiers: [
                    {
                        name: 'General admission',
                        type: 'ga',
                        price: 1500,
                        quantity: 100,
                        sold: 50,
                        booked: 3,
                        remaining: 0,
                        enquiries: 9,
                    },
                ],
            })
            .expect(200);

        const event = eventOf(res);
        expect(event).toMatchObject({
            title: 'Honest title',
            status: 'draft',
            sold: 0,
            capacity: 100,
            bookingCount: 0,
        });
        const doc = await stored(id);
        expect(doc?.status).toBe('draft');
        expect(String(doc?._id)).toBe(id);
        expect(doc?.tiers[0]).toMatchObject({ sold: 0, remaining: 100 });
        expect(doc?.tiers[0].booked).toBeUndefined();
        expect(doc).not.toHaveProperty('capacity');
    });

    it('clears an optional field with "" and keeps fields that were not sent', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ tagline: 'A tagline', headliner: 'Someone' }),
        );
        const id = String(draft.id);
        const res = await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ tagline: '' }).expect(200);
        expect(eventOf(res)).toMatchObject({
            tagline: '',
            headliner: 'Someone',
            title: 'Verify Night',
        });
        expect(await stored(id)).not.toHaveProperty('tagline');
    });

    it('an empty body changes nothing', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const before = await stored(String(draft.id));
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({})
            .expect(200);
        expect(await stored(String(draft.id))).toEqual(before);
    });

    it('a form that sends back an unchanged, already started time is not refused for it', async () => {
        const admin = await adminClient();
        const published = await createPublished(admin);
        const id = String(published.id);
        await mongoose.connection.collection('events').updateOne(
            { _id: new mongoose.Types.ObjectId(id) },
            {
                $set: {
                    startsAt: new Date(Date.now() - 60_000),
                    gatesAt: new Date(Date.now() - 3_600_000),
                },
            },
        );
        const current = eventOf(await admin.get(ADMIN_EVENTS_URLS.byId(id)).expect(200));
        expect(current.status).toBe('past');
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title: 'Renamed', startsAt: current.startsAt, gatesAt: current.gatesAt })
            .expect(200);
        expect(eventOf(res)).toMatchObject({ title: 'Renamed', status: 'past' });
    });

    it('an older event with a category outside the list can be edited without touching it', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { category: 'Rock' } });
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title: 'Still fine', category: 'Rock' })
            .expect(200);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ category: 'Jazz' }).expect(422);
    });

    it('answers 404 for an unknown or malformed id', async () => {
        const admin = await adminClient();
        for (const id of [String(newId()), 'not-an-id']) {
            const res = await admin
                .patch(ADMIN_EVENTS_URLS.byId(id))
                .send({ title: 'x' })
                .expect(404);
            expect(res.body).toEqual({ message: 'Event not found.' });
        }
    });

    it('answers 409 "A cancelled event cannot be changed." and changes nothing', async () => {
        const admin = await adminClient();
        const published = await createPublished(admin);
        const id = String(published.id);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { status: 'cancelled' } });
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title: 'Too late' })
            .expect(409);
        expect(res.body).toEqual({ message: 'A cancelled event cannot be changed.' });
        expect((await stored(id))?.title).toBe('Verify Night');
    });

    it('a published event can be edited and stays on sale', async () => {
        const admin = await adminClient();
        const published = await createPublished(admin);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(published.id)))
            .send({ title: 'Updated title' })
            .expect(200);
        expect(eventOf(res)).toMatchObject({ title: 'Updated title', status: 'on_sale' });
    });

    it('refuses to blank a published event title, venue or start (422) and keeps it as it was', async () => {
        const admin = await adminClient();
        const published = await createPublished(admin);
        const id = String(published.id);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ title: '', venue: '', city: '', startsAt: null })
            .expect(422);
        expect(Object.keys(res.body.errors).sort()).toEqual(['city', 'startsAt', 'title', 'venue']);
        expect(res.body.errors.startsAt).toBe('Set the start time.');
        expect(await stored(id)).toMatchObject({
            title: 'Verify Night',
            venue: { label: 'Hall A, Manila' },
        });
    });

    it('rejects a body that is not an object', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send([1, 2])
            .expect(422);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({ title: 5 })
            .expect(422);
    });

    describe('time rules on a published event', () => {
        const hours = (date: Date, n: number): string =>
            new Date(date.getTime() + n * 60 * 60 * 1000).toISOString();

        it('refuses a new start that is not after the doors, and keeps the stored event', async () => {
            const admin = await adminClient();
            const published = await createPublished(admin);
            const id = String(published.id);
            const before = await stored(id);
            const gatesAt = before?.gatesAt as Date;
            const res = await admin
                .patch(ADMIN_EVENTS_URLS.byId(id))
                .send({ startsAt: hours(gatesAt, -1) })
                .expect(422);
            expect(res.body.errors.gatesAt).toBe('Gates must open before the event starts.');
            expect(await stored(id)).toEqual(before);
        });

        it('refuses a new start that is before a tier sales end, and keeps the stored event', async () => {
            const admin = await adminClient();
            const published = await createPublished(admin);
            const id = String(published.id);
            const startsAt = (await stored(id))?.startsAt as Date;
            await admin
                .patch(ADMIN_EVENTS_URLS.byId(id))
                .send({
                    tiers: [
                        {
                            id: 'ga',
                            name: 'GA',
                            type: 'ga',
                            price: 1500,
                            quantity: 100,
                            salesEndAt: hours(startsAt, -1),
                        },
                    ],
                })
                .expect(200);
            const before = await stored(id);
            const res = await admin
                .patch(ADMIN_EVENTS_URLS.byId(id))
                .send({ startsAt: hours(startsAt, -90 / 60) })
                .expect(422);
            expect(res.body.errors['tiers.0.salesEndAt']).toBe(
                'Sales must end before the event starts.',
            );
            expect(await stored(id)).toEqual(before);
        });

        it('accepts a later start', async () => {
            const admin = await adminClient();
            const published = await createPublished(admin);
            const id = String(published.id);
            const startsAt = (await stored(id))?.startsAt as Date;
            await admin
                .patch(ADMIN_EVENTS_URLS.byId(id))
                .send({ startsAt: hours(startsAt, 5) })
                .expect(200);
        });
    });
});
